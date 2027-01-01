mod backup;
mod csv;
mod logs;
mod snapshots;
mod tyre_sets;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{NaiveDate, NaiveTime};
use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::common::{MAX_ATM_BAR, MAX_TEMP_C, MAX_TYRE_PRESSURE_BAR, MIN_ATM_BAR, MIN_TEMP_C};
use crate::physics::FourWheelValues;
use crate::presets::seed_builtin_presets;
use crate::storage::atomic_write_bytes;
use crate::AppState;

pub use backup::{backup_database_to_path, restore_database_with_paths};
pub(crate) use csv::{csv_escape, csv_escape_text, fmt_num, validate_csv_export_path};
pub use csv::{export_logs_csv_to_path, import_logs_csv_from_path};
pub use logs::{
    delete_measurement_log_db, delete_measurement_logs_batch_db, list_log_filter_options_db,
    query_measurement_logs_db, query_measurement_logs_paged_db, save_measurement_log_db,
    update_measurement_log_db,
};
pub use snapshots::{delete_setup_snapshot_db, list_setup_snapshots_db, save_setup_snapshot_db};
pub use tyre_sets::{delete_tyre_set_db, get_tyre_sets_summary_db, update_tyre_set_db};

const SCHEMA_VERSION: i64 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum MeasurementStage {
    ColdSet,
    HotPitIn,
    PostBleed,
}

impl MeasurementStage {
    pub fn as_str(&self) -> &'static str {
        match self {
            MeasurementStage::ColdSet => "COLD_SET",
            MeasurementStage::HotPitIn => "HOT_PIT_IN",
            MeasurementStage::PostBleed => "POST_BLEED",
        }
    }

    pub fn from_db_str(s: &str) -> Result<Self, String> {
        match s {
            "COLD_SET" => Ok(MeasurementStage::ColdSet),
            "HOT_PIT_IN" => Ok(MeasurementStage::HotPitIn),
            "POST_BLEED" => Ok(MeasurementStage::PostBleed),
            other => Err(format!("未知测量阶段: {other}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WheelMeasurement {
    pub cold_bar: f64,
    pub hot_target_bar: f64,
    pub hot_actual_bar: Option<f64>,
    pub temp_i: Option<f64>,
    pub temp_m: Option<f64>,
    pub temp_o: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewMeasurementLog {
    pub log_date: String,
    pub log_time: String,
    pub track_name: String,
    pub session_name: String,
    pub stage: MeasurementStage,
    pub tyre_set_code: String,
    pub tyre_compound: String,
    #[serde(default)]
    pub preset_id: Option<String>,
    pub ambient_temp_c: f64,
    pub track_temp_c: f64,
    pub atm_pressure_bar: f64,
    pub fl: WheelMeasurement,
    pub fr: WheelMeasurement,
    pub rl: WheelMeasurement,
    pub rr: WheelMeasurement,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MeasurementLog {
    pub id: i64,
    pub log_date: String,
    pub log_time: String,
    pub track_name: String,
    pub session_name: String,
    pub stage: MeasurementStage,
    pub tyre_set_code: String,
    pub tyre_compound: String,
    #[serde(default)]
    pub preset_id: Option<String>,
    pub ambient_temp_c: f64,
    pub track_temp_c: f64,
    pub atm_pressure_bar: f64,
    pub fl: WheelMeasurement,
    pub fr: WheelMeasurement,
    pub rl: WheelMeasurement,
    pub rr: WheelMeasurement,
    pub notes: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogQueryFilter {
    pub session_name: Option<String>,
    pub tyre_set_code: Option<String>,
    pub track_name: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub keyword: Option<String>,
    #[serde(default)]
    pub locale: Option<String>,
    #[serde(default)]
    pub stage: Option<MeasurementStage>,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub offset: Option<u32>,
    #[serde(default)]
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PagedMeasurementLogs {
    pub items: Vec<MeasurementLog>,
    pub total: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogFilterOptions {
    pub tracks: Vec<String>,
    pub sessions: Vec<String>,
    pub tyre_set_codes: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportLogsCsvResult {
    pub imported: usize,
    pub skipped: usize,
    pub failed: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TyreSetSummary {
    pub id: i64,
    pub set_code: String,
    pub compound: String,
    pub created_date: String,
    pub notes: String,
    pub heat_cycles: i64,
    pub total_logs: i64,
    pub last_used_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetupSnapshotWheel {
    pub cold_bar: f64,
    pub hot_target_bar: f64,
    pub hot_temp_c: f64,
    pub k_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SetupSnapshot {
    pub id: i64,
    pub name: String,
    pub preset_id: String,
    pub track_name: String,
    pub tyre_set_code: String,
    pub calc_direction: String,
    pub atm_pressure_bar: f64,
    pub ambient_temp_c: f64,
    pub track_temp_c: f64,
    pub base_ambient_temp_c: f64,
    pub target_ambient_temp_c: f64,
    pub temp_comp_k_factor: f64,
    pub cold_temp_c: f64,
    pub hot_temp_c: f64,
    pub wheels: FourWheelValues<SetupSnapshotWheel>,
    pub notes: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewSetupSnapshot {
    pub name: String,
    pub preset_id: String,
    pub track_name: String,
    pub tyre_set_code: String,
    pub calc_direction: String,
    pub atm_pressure_bar: f64,
    pub ambient_temp_c: f64,
    pub track_temp_c: f64,
    pub base_ambient_temp_c: f64,
    pub target_ambient_temp_c: f64,
    pub temp_comp_k_factor: f64,
    pub cold_temp_c: f64,
    pub hot_temp_c: f64,
    pub wheels: FourWheelValues<SetupSnapshotWheel>,
    pub notes: String,
}

pub fn init_db(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;
        PRAGMA busy_timeout = 5000;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS tyre_presets (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            hot_target_bar REAL NOT NULL,
            hot_min_bar REAL NOT NULL,
            hot_max_bar REAL NOT NULL,
            cold_ref_bar REAL NOT NULL,
            temp_min_c REAL NOT NULL,
            temp_max_c REAL NOT NULL,
            k_factor REAL NOT NULL,
            is_builtin INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS tyre_sets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            set_code TEXT NOT NULL UNIQUE,
            compound TEXT NOT NULL,
            created_date TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS measurement_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            log_date TEXT NOT NULL,
            log_time TEXT NOT NULL,
            track_name TEXT NOT NULL,
            session_name TEXT NOT NULL,
            stage TEXT NOT NULL,
            tyre_set_code TEXT NOT NULL,
            tyre_compound TEXT NOT NULL,
            ambient_temp_c REAL NOT NULL,
            track_temp_c REAL NOT NULL,
            atm_pressure_bar REAL NOT NULL,
            fl_cold_bar REAL NOT NULL,
            fl_hot_target_bar REAL NOT NULL,
            fl_hot_actual_bar REAL,
            fl_temp_i REAL,
            fl_temp_m REAL,
            fl_temp_o REAL,
            fr_cold_bar REAL NOT NULL,
            fr_hot_target_bar REAL NOT NULL,
            fr_hot_actual_bar REAL,
            fr_temp_i REAL,
            fr_temp_m REAL,
            fr_temp_o REAL,
            rl_cold_bar REAL NOT NULL,
            rl_hot_target_bar REAL NOT NULL,
            rl_hot_actual_bar REAL,
            rl_temp_i REAL,
            rl_temp_m REAL,
            rl_temp_o REAL,
            rr_cold_bar REAL NOT NULL,
            rr_hot_target_bar REAL NOT NULL,
            rr_hot_actual_bar REAL,
            rr_temp_i REAL,
            rr_temp_m REAL,
            rr_temp_o REAL,
            notes TEXT NOT NULL DEFAULT '',
            preset_id TEXT,
            FOREIGN KEY (tyre_set_code) REFERENCES tyre_sets(set_code)
                ON UPDATE CASCADE
                ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_logs_date_time ON measurement_logs(log_date, log_time);
        CREATE INDEX IF NOT EXISTS idx_logs_tyre_set ON measurement_logs(tyre_set_code);
        CREATE INDEX IF NOT EXISTS idx_logs_track ON measurement_logs(track_name);
        CREATE INDEX IF NOT EXISTS idx_logs_session ON measurement_logs(session_name);
        CREATE INDEX IF NOT EXISTS idx_logs_set_date_time ON measurement_logs(tyre_set_code, log_date, log_time, id);
        CREATE INDEX IF NOT EXISTS idx_logs_set_stage ON measurement_logs(tyre_set_code, stage);
        ",
    )
    .map_err(|e| format!("初始化 SQLite 表结构失败: {e}"))?;

    let user_version: i64 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .map_err(|e| format!("读取数据库版本失败: {e}"))?;
    if user_version > 0 && user_version < SCHEMA_VERSION {
        run_pre_migration_backup(conn);
    }
    if user_version < 1 {
        migrate_v1(conn)?;
    }
    if user_version < 2 {
        migrate_v2(conn)?;
    }
    if user_version < 3 {
        migrate_v3(conn)?;
    }

    seed_builtin_presets(conn)?;
    conn.execute_batch("PRAGMA optimize;")
        .map_err(|e| format!("执行 PRAGMA optimize 失败: {e}"))?;
    Ok(())
}

fn migrate_v1(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        SAVEPOINT sp_schema_v1;
        INSERT OR IGNORE INTO tyre_sets (set_code, compound, created_date, notes)
        SELECT tyre_set_code, COALESCE(MAX(tyre_compound), ''), MIN(log_date), ''
        FROM measurement_logs
        WHERE TRIM(tyre_set_code) <> ''
        GROUP BY tyre_set_code;
        PRAGMA user_version = 1;
        RELEASE SAVEPOINT sp_schema_v1;
        ",
    )
    .map_err(|e| {
        let _ = conn
            .execute_batch("ROLLBACK TO SAVEPOINT sp_schema_v1; RELEASE SAVEPOINT sp_schema_v1;");
        format!("执行数据库迁移 v1 失败: {e}")
    })
}

fn migrate_v2(conn: &Connection) -> Result<(), String> {
    let sql = "
        SAVEPOINT sp_schema_v2;
        CREATE TABLE IF NOT EXISTS setup_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            preset_id TEXT NOT NULL,
            track_name TEXT NOT NULL,
            tyre_set_code TEXT NOT NULL,
            calc_direction TEXT NOT NULL,
            atm_pressure_bar REAL NOT NULL,
            ambient_temp_c REAL NOT NULL,
            track_temp_c REAL NOT NULL,
            base_ambient_temp_c REAL NOT NULL,
            target_ambient_temp_c REAL NOT NULL,
            temp_comp_k_factor REAL NOT NULL,
            cold_temp_c REAL NOT NULL,
            hot_temp_c REAL NOT NULL,
            fl_cold_bar REAL NOT NULL,
            fl_hot_target_bar REAL NOT NULL,
            fl_hot_temp_c REAL NOT NULL,
            fl_k_factor REAL NOT NULL,
            fr_cold_bar REAL NOT NULL,
            fr_hot_target_bar REAL NOT NULL,
            fr_hot_temp_c REAL NOT NULL,
            fr_k_factor REAL NOT NULL,
            rl_cold_bar REAL NOT NULL,
            rl_hot_target_bar REAL NOT NULL,
            rl_hot_temp_c REAL NOT NULL,
            rl_k_factor REAL NOT NULL,
            rr_cold_bar REAL NOT NULL,
            rr_hot_target_bar REAL NOT NULL,
            rr_hot_temp_c REAL NOT NULL,
            rr_k_factor REAL NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_logs_date_time_id ON measurement_logs(log_date, log_time, id);
        CREATE INDEX IF NOT EXISTS idx_logs_stage_date_time ON measurement_logs(stage, log_date, log_time, id);
        PRAGMA user_version = 2;
        RELEASE SAVEPOINT sp_schema_v2;
        ";
    conn.execute_batch(sql).map_err(|e| {
        let _ = conn
            .execute_batch("ROLLBACK TO SAVEPOINT sp_schema_v2; RELEASE SAVEPOINT sp_schema_v2;");
        format!("执行数据库迁移 v2 失败: {e}")
    })
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let sql = format!("PRAGMA table_info({table});");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("查询表结构失败 ({table}): {e}"))?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("读取表结构列失败 ({table}): {e}"))?;
    for r in rows {
        if r.map_err(|e| format!("解析表结构列失败 ({table}): {e}"))? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

fn migrate_v3(conn: &Connection) -> Result<(), String> {
    let has_preset_id = table_has_column(conn, "measurement_logs", "preset_id")?;
    let alter_sql = if has_preset_id {
        ""
    } else {
        "ALTER TABLE measurement_logs ADD COLUMN preset_id TEXT;"
    };
    let sql = format!(
        "
        SAVEPOINT sp_schema_v3;
        {alter_sql}
        PRAGMA user_version = {SCHEMA_VERSION};
        RELEASE SAVEPOINT sp_schema_v3;
        "
    );
    conn.execute_batch(&sql).map_err(|e| {
        let _ = conn
            .execute_batch("ROLLBACK TO SAVEPOINT sp_schema_v3; RELEASE SAVEPOINT sp_schema_v3;");
        format!("执行数据库迁移 v3 失败: {e}")
    })
}

fn main_database_file(conn: &Connection) -> Option<PathBuf> {
    let mut stmt = conn.prepare("PRAGMA database_list;").ok()?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(1)?, row.get::<_, String>(2)?))
        })
        .ok()?;
    for row in rows.flatten() {
        if row.0 == "main" && !row.1.trim().is_empty() {
            return Some(PathBuf::from(row.1));
        }
    }
    None
}

/// Best-effort snapshot of an older database before applying pending schema migrations.
/// In-memory and brand-new (user_version 0) databases are skipped.
fn run_pre_migration_backup(conn: &Connection) {
    let Some(db_file) = main_database_file(conn) else {
        return;
    };
    let dir = db_file
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let backup_path = dir.join("pitwall_telemetry.pre-migrate.bak");
    match backup::vacuum_into_path(conn, &backup_path) {
        Ok(()) => crate::storage::append_log(
            dir,
            "INFO",
            &format!("数据库迁移前自动备份完成: {}", backup_path.display()),
        ),
        Err(e) => {
            crate::storage::append_log(dir, "WARN", &format!("数据库迁移前自动备份失败: {e}"))
        }
    }
}

/// Runs `PRAGMA quick_check` and logs the outcome without aborting startup.
/// Returns `true` only when SQLite reports `ok`.
pub fn run_startup_health_check(conn: &Connection, app_dir: &Path) -> bool {
    let check = || -> Result<Vec<String>, String> {
        let mut stmt = conn
            .prepare("PRAGMA quick_check;")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut results = Vec::new();
        for row in rows {
            results.push(row.map_err(|e| e.to_string())?);
        }
        Ok(results)
    };

    match check() {
        Ok(results) if results.len() == 1 && results[0].trim().eq_ignore_ascii_case("ok") => {
            crate::storage::append_log(app_dir, "INFO", "数据库健康检查通过: ok");
            true
        }
        Ok(results) => {
            let detail = if results.is_empty() {
                "无检查结果".to_string()
            } else {
                results.join("; ")
            };
            crate::storage::append_log(app_dir, "WARN", &format!("数据库健康检查未通过: {detail}"));
            false
        }
        Err(e) => {
            crate::storage::append_log(app_dir, "ERROR", &format!("数据库健康检查失败: {e}"));
            false
        }
    }
}

fn ensure_no_nul(label: &str, value: &str) -> Result<(), String> {
    if value.contains('\0') {
        return Err(format!("{label} 包含非法空字符"));
    }
    Ok(())
}

fn is_valid_iso_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

fn is_valid_iso_time(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() == 5 && b[2] == b':' {
        NaiveTime::parse_from_str(s, "%H:%M").is_ok()
    } else if b.len() == 8 && b[2] == b':' && b[5] == b':' {
        NaiveTime::parse_from_str(s, "%H:%M:%S").is_ok()
    } else {
        false
    }
}

fn validate_wheel_measurement(label: &str, w: &WheelMeasurement) -> Result<(), String> {
    if !w.cold_bar.is_finite() || !w.hot_target_bar.is_finite() {
        return Err(format!("{label} 冷态或目标热态胎压包含无效数字"));
    }
    if w.cold_bar <= 0.0
        || w.cold_bar > MAX_TYRE_PRESSURE_BAR
        || w.hot_target_bar <= 0.0
        || w.hot_target_bar > MAX_TYRE_PRESSURE_BAR
    {
        return Err(format!(
            "{label} 冷态和目标热态胎压必须在 (0, {MAX_TYRE_PRESSURE_BAR}] bar 范围内"
        ));
    }
    if let Some(v) = w.hot_actual_bar {
        if !v.is_finite() {
            return Err(format!("{label} 实际热胎压包含无效数字"));
        }
        if !(0.0..=MAX_TYRE_PRESSURE_BAR).contains(&v) {
            return Err(format!(
                "{label} 实际热胎压必须在 [0, {MAX_TYRE_PRESSURE_BAR}] bar 范围内"
            ));
        }
    }
    for (name, opt) in [("内温", w.temp_i), ("中温", w.temp_m), ("外温", w.temp_o)] {
        if let Some(v) = opt {
            if !v.is_finite() {
                return Err(format!("{label} {name} 包含无效数字"));
            }
            if !(MIN_TEMP_C..=MAX_TEMP_C).contains(&v) {
                return Err(format!(
                    "{label} {name} 超出合理温度范围 ({MIN_TEMP_C} ~ {MAX_TEMP_C} °C)"
                ));
            }
        }
    }
    Ok(())
}

fn validate_new_log(log: &NewMeasurementLog) -> Result<(), String> {
    ensure_no_nul("测量日期", &log.log_date)?;
    ensure_no_nul("测量时间", &log.log_time)?;
    ensure_no_nul("赛道名称", &log.track_name)?;
    ensure_no_nul("节次名称", &log.session_name)?;
    ensure_no_nul("轮胎编号", &log.tyre_set_code)?;
    ensure_no_nul("轮胎配方", &log.tyre_compound)?;
    if let Some(ref pid) = log.preset_id {
        ensure_no_nul("预设编号", pid)?;
    }
    ensure_no_nul("备注", &log.notes)?;

    if log.log_date.trim().is_empty() {
        return Err("测量日期不能为空".to_string());
    }
    if !is_valid_iso_date(&log.log_date) {
        return Err(format!(
            "测量日期格式无效，应为 YYYY-MM-DD: {}",
            log.log_date
        ));
    }
    if log.log_time.trim().is_empty() {
        return Err("测量时间不能为空".to_string());
    }
    if !is_valid_iso_time(&log.log_time) {
        return Err(format!(
            "测量时间格式无效，应为 HH:MM 或 HH:MM:SS: {}",
            log.log_time
        ));
    }
    if log.track_name.trim().is_empty() {
        return Err("赛道名称不能为空".to_string());
    }
    if log.session_name.trim().is_empty() {
        return Err("节次名称不能为空".to_string());
    }
    if log.tyre_set_code.trim().is_empty() {
        return Err("轮胎编号 (Tyre Set Code) 不能为空".to_string());
    }
    if !log.ambient_temp_c.is_finite()
        || !log.track_temp_c.is_finite()
        || !log.atm_pressure_bar.is_finite()
    {
        return Err("环境参数包含无效浮点数".to_string());
    }
    if !(MIN_TEMP_C..=MAX_TEMP_C).contains(&log.ambient_temp_c)
        || !(MIN_TEMP_C..=MAX_TEMP_C).contains(&log.track_temp_c)
    {
        return Err(format!(
            "环境温度或赛道温度超出合理范围 ({MIN_TEMP_C} ~ {MAX_TEMP_C} °C)"
        ));
    }
    if !(MIN_ATM_BAR..=MAX_ATM_BAR).contains(&log.atm_pressure_bar) {
        return Err(format!(
            "当地大气压必须在 {MIN_ATM_BAR} ~ {MAX_ATM_BAR} bar 范围内"
        ));
    }

    validate_wheel_measurement("FL", &log.fl)?;
    validate_wheel_measurement("FR", &log.fr)?;
    validate_wheel_measurement("RL", &log.rl)?;
    validate_wheel_measurement("RR", &log.rr)?;
    Ok(())
}

fn validate_snapshot_temp(label: &str, value: f64) -> Result<(), String> {
    if !value.is_finite() {
        return Err(format!("{label}包含无效数字"));
    }
    if !(MIN_TEMP_C..=MAX_TEMP_C).contains(&value) {
        return Err(format!(
            "{label}超出合理温度范围 ({MIN_TEMP_C} ~ {MAX_TEMP_C} °C)"
        ));
    }
    Ok(())
}

fn validate_snapshot_pressure(label: &str, value: f64) -> Result<(), String> {
    if !value.is_finite() {
        return Err(format!("{label}包含无效数字"));
    }
    if !(0.0..=MAX_TYRE_PRESSURE_BAR).contains(&value) {
        return Err(format!(
            "{label}必须在 [0, {MAX_TYRE_PRESSURE_BAR}] bar 范围内"
        ));
    }
    Ok(())
}

fn validate_snapshot_atm(value: f64) -> Result<(), String> {
    if !value.is_finite() {
        return Err("大气压包含无效数字".to_string());
    }
    if !(MIN_ATM_BAR..=MAX_ATM_BAR).contains(&value) {
        return Err(format!(
            "当地大气压必须在 {MIN_ATM_BAR} ~ {MAX_ATM_BAR} bar 范围内"
        ));
    }
    Ok(())
}

fn validate_snapshot_k_factor(label: &str, value: f64) -> Result<(), String> {
    if !value.is_finite() {
        return Err(format!("{label}包含无效数字"));
    }
    if value <= 0.0 {
        return Err(format!("{label}必须大于 0"));
    }
    Ok(())
}

fn validate_new_setup_snapshot(snapshot: &NewSetupSnapshot) -> Result<(), String> {
    ensure_no_nul("方案名称", &snapshot.name)?;
    ensure_no_nul("预设 ID", &snapshot.preset_id)?;
    ensure_no_nul("赛道名称", &snapshot.track_name)?;
    ensure_no_nul("轮胎编号", &snapshot.tyre_set_code)?;
    ensure_no_nul("计算方向", &snapshot.calc_direction)?;
    ensure_no_nul("备注", &snapshot.notes)?;

    if snapshot.name.is_empty() {
        return Err("方案名称不能为空".to_string());
    }
    if snapshot.name.chars().count() > 80 {
        return Err("方案名称长度不能超过 80 个字符".to_string());
    }
    if snapshot.preset_id.is_empty() {
        return Err("预设 ID 不能为空".to_string());
    }
    if snapshot.track_name.is_empty() {
        return Err("赛道名称不能为空".to_string());
    }
    if snapshot.tyre_set_code.is_empty() {
        return Err("轮胎编号 (Tyre Set Code) 不能为空".to_string());
    }
    if snapshot.calc_direction != "HotToCold" && snapshot.calc_direction != "ColdToHot" {
        return Err(format!(
            "计算方向无效，应为 HotToCold 或 ColdToHot: {}",
            snapshot.calc_direction
        ));
    }

    validate_snapshot_temp("环境温度", snapshot.ambient_temp_c)?;
    validate_snapshot_temp("赛道温度", snapshot.track_temp_c)?;
    validate_snapshot_temp("基准环境温度", snapshot.base_ambient_temp_c)?;
    validate_snapshot_temp("目标环境温度", snapshot.target_ambient_temp_c)?;
    validate_snapshot_temp("冷态温度", snapshot.cold_temp_c)?;
    validate_snapshot_temp("热态温度", snapshot.hot_temp_c)?;
    validate_snapshot_atm(snapshot.atm_pressure_bar)?;
    validate_snapshot_k_factor("温度补偿 K 系数", snapshot.temp_comp_k_factor)?;

    for (label, wheel) in [
        ("FL", &snapshot.wheels.fl),
        ("FR", &snapshot.wheels.fr),
        ("RL", &snapshot.wheels.rl),
        ("RR", &snapshot.wheels.rr),
    ] {
        validate_snapshot_pressure(&format!("{label} 冷压"), wheel.cold_bar)?;
        validate_snapshot_pressure(&format!("{label} 目标热压"), wheel.hot_target_bar)?;
        validate_snapshot_temp(&format!("{label} 热态温度"), wheel.hot_temp_c)?;
        validate_snapshot_k_factor(&format!("{label} K 系数"), wheel.k_factor)?;
    }
    Ok(())
}

pub fn row_to_measurement_log(row: &Row<'_>) -> rusqlite::Result<MeasurementLog> {
    let stage_str: String = row.get(5)?;
    let stage = MeasurementStage::from_db_str(&stage_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            5,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, e)),
        )
    })?;

    Ok(MeasurementLog {
        id: row.get(0)?,
        log_date: row.get(1)?,
        log_time: row.get(2)?,
        track_name: row.get(3)?,
        session_name: row.get(4)?,
        stage,
        tyre_set_code: row.get(6)?,
        tyre_compound: row.get(7)?,
        ambient_temp_c: row.get(8)?,
        track_temp_c: row.get(9)?,
        atm_pressure_bar: row.get(10)?,
        fl: WheelMeasurement {
            cold_bar: row.get(11)?,
            hot_target_bar: row.get(12)?,
            hot_actual_bar: row.get(13)?,
            temp_i: row.get(14)?,
            temp_m: row.get(15)?,
            temp_o: row.get(16)?,
        },
        fr: WheelMeasurement {
            cold_bar: row.get(17)?,
            hot_target_bar: row.get(18)?,
            hot_actual_bar: row.get(19)?,
            temp_i: row.get(20)?,
            temp_m: row.get(21)?,
            temp_o: row.get(22)?,
        },
        rl: WheelMeasurement {
            cold_bar: row.get(23)?,
            hot_target_bar: row.get(24)?,
            hot_actual_bar: row.get(25)?,
            temp_i: row.get(26)?,
            temp_m: row.get(27)?,
            temp_o: row.get(28)?,
        },
        rr: WheelMeasurement {
            cold_bar: row.get(29)?,
            hot_target_bar: row.get(30)?,
            hot_actual_bar: row.get(31)?,
            temp_i: row.get(32)?,
            temp_m: row.get(33)?,
            temp_o: row.get(34)?,
        },
        notes: row.get(35)?,
        preset_id: row.get(36)?,
    })
}

pub const LOG_SELECT_COLUMNS: &str = "
    id, log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
    ambient_temp_c, track_temp_c, atm_pressure_bar,
    fl_cold_bar, fl_hot_target_bar, fl_hot_actual_bar, fl_temp_i, fl_temp_m, fl_temp_o,
    fr_cold_bar, fr_hot_target_bar, fr_hot_actual_bar, fr_temp_i, fr_temp_m, fr_temp_o,
    rl_cold_bar, rl_hot_target_bar, rl_hot_actual_bar, rl_temp_i, rl_temp_m, rl_temp_o,
    rr_cold_bar, rr_hot_target_bar, rr_hot_actual_bar, rr_temp_i, rr_temp_m, rr_temp_o,
    notes, preset_id
";

#[tauri::command]
pub fn save_measurement_log(
    app_state: State<'_, AppState>,
    log: NewMeasurementLog,
) -> Result<MeasurementLog, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    save_measurement_log_db(&conn, log)
}

#[tauri::command]
pub fn query_measurement_logs(
    app_state: State<'_, AppState>,
    filter: LogQueryFilter,
) -> Result<Vec<MeasurementLog>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    query_measurement_logs_db(&conn, &filter)
}

#[tauri::command]
pub fn update_measurement_log(
    app_state: State<'_, AppState>,
    id: i64,
    log: NewMeasurementLog,
) -> Result<MeasurementLog, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    update_measurement_log_db(&conn, id, log)
}

#[tauri::command]
pub fn delete_measurement_log(app_state: State<'_, AppState>, id: i64) -> Result<(), String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    delete_measurement_log_db(&conn, id)
}

#[tauri::command]
pub fn delete_measurement_logs_batch(
    app_state: State<'_, AppState>,
    ids: Vec<i64>,
) -> Result<usize, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    delete_measurement_logs_batch_db(&conn, &ids)
}

#[tauri::command]
pub fn get_tyre_sets_summary(
    app_state: State<'_, AppState>,
) -> Result<Vec<TyreSetSummary>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    get_tyre_sets_summary_db(&conn)
}

#[tauri::command]
pub fn update_tyre_set(
    app_state: State<'_, AppState>,
    id: i64,
    set_code: String,
    compound: String,
    notes: String,
) -> Result<TyreSetSummary, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    update_tyre_set_db(&conn, id, &set_code, &compound, &notes)
}

#[tauri::command]
pub fn delete_tyre_set(app_state: State<'_, AppState>, id: i64, force: bool) -> Result<(), String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    delete_tyre_set_db(&conn, id, force)
}

#[tauri::command]
pub async fn backup_database(
    app_state: State<'_, AppState>,
    file_path: String,
) -> Result<(), String> {
    let db = Arc::clone(&app_state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| format!("获取数据库锁失败: {e}"))?;
        backup_database_to_path(&conn, Path::new(&file_path))
    })
    .await
    .map_err(|e| format!("数据库备份任务失败: {e}"))?
}

#[tauri::command]
pub async fn restore_database(
    app_state: State<'_, AppState>,
    file_path: String,
    locale: Option<String>,
) -> Result<(), String> {
    let db = Arc::clone(&app_state.db);
    let db_path = app_state.db_path.clone();
    let pre_restore_backup = match db_path.parent() {
        Some(dir) if !dir.as_os_str().is_empty() => dir.join("pitwall_telemetry.pre-restore.bak"),
        _ => PathBuf::from("pitwall_telemetry.pre-restore.bak"),
    };
    tauri::async_runtime::spawn_blocking(move || {
        backup::restore_database_with_paths_localized(
            &db,
            &db_path,
            Path::new(&file_path),
            &pre_restore_backup,
            locale.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("数据库恢复任务失败: {e}"))?
}

#[tauri::command]
pub fn query_measurement_logs_paged(
    app_state: State<'_, AppState>,
    filter: LogQueryFilter,
) -> Result<PagedMeasurementLogs, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    query_measurement_logs_paged_db(&conn, &filter)
}

#[tauri::command]
pub fn list_log_filter_options(app_state: State<'_, AppState>) -> Result<LogFilterOptions, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    list_log_filter_options_db(&conn)
}

#[tauri::command]
pub async fn import_logs_csv(
    app_state: State<'_, AppState>,
    file_path: String,
    locale: Option<String>,
) -> Result<ImportLogsCsvResult, String> {
    let db = Arc::clone(&app_state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| format!("获取数据库锁失败: {e}"))?;
        csv::import_logs_csv_from_path_localized(&conn, Path::new(&file_path), locale.as_deref())
    })
    .await
    .map_err(|e| format!("CSV 导入任务失败: {e}"))?
}

#[tauri::command]
pub async fn export_logs_csv(
    app_state: State<'_, AppState>,
    filter: LogQueryFilter,
    file_path: String,
) -> Result<usize, String> {
    let db = Arc::clone(&app_state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(file_path);
        validate_csv_export_path(&path)?;
        let logs = {
            let conn = db.lock().map_err(|e| format!("获取数据库锁失败: {e}"))?;
            let logs = query_measurement_logs_db(&conn, &filter)?;
            drop(conn);
            logs
        };
        let out = csv::render_logs_csv(&logs, filter.locale.as_deref());
        atomic_write_bytes(&path, out.as_bytes())?;
        Ok(logs.len())
    })
    .await
    .map_err(|e| format!("CSV 导出任务失败: {e}"))?
}

#[tauri::command]
pub fn list_setup_snapshots(app_state: State<'_, AppState>) -> Result<Vec<SetupSnapshot>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    list_setup_snapshots_db(&conn)
}

#[tauri::command]
pub fn save_setup_snapshot(
    app_state: State<'_, AppState>,
    snapshot: NewSetupSnapshot,
) -> Result<SetupSnapshot, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    save_setup_snapshot_db(&conn, snapshot)
}

#[tauri::command]
pub fn delete_setup_snapshot(app_state: State<'_, AppState>, id: i64) -> Result<(), String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    delete_setup_snapshot_db(&conn, id)
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::{MeasurementStage, NewMeasurementLog, WheelMeasurement};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    pub struct TempDirGuard(pub PathBuf);

    impl TempDirGuard {
        pub fn new(prefix: &str) -> Self {
            let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("{prefix}_{}_{}", std::process::id(), seq));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    pub fn parse_rfc4180(input: &str) -> Vec<Vec<String>> {
        let mut rows = Vec::new();
        let mut row = Vec::new();
        let mut field = String::new();
        let mut chars = input.chars().peekable();
        let mut in_quotes = false;

        while let Some(c) = chars.next() {
            if in_quotes {
                if c == '"' {
                    if chars.peek() == Some(&'"') {
                        chars.next();
                        field.push('"');
                    } else {
                        in_quotes = false;
                    }
                } else {
                    field.push(c);
                }
            } else {
                match c {
                    '"' => in_quotes = true,
                    ',' => {
                        row.push(std::mem::take(&mut field));
                    }
                    '\r' => {
                        if chars.peek() == Some(&'\n') {
                            chars.next();
                        }
                        row.push(std::mem::take(&mut field));
                        rows.push(std::mem::take(&mut row));
                    }
                    '\n' => {
                        row.push(std::mem::take(&mut field));
                        rows.push(std::mem::take(&mut row));
                    }
                    other => field.push(other),
                }
            }
        }
        if !field.is_empty() || !row.is_empty() {
            row.push(field);
            rows.push(row);
        }
        rows
    }

    pub fn sample_wheel(cold: f64, hot_actual: Option<f64>) -> WheelMeasurement {
        WheelMeasurement {
            cold_bar: cold,
            hot_target_bar: 1.85,
            hot_actual_bar: hot_actual,
            temp_i: Some(91.0),
            temp_m: Some(86.0),
            temp_o: Some(82.0),
        }
    }

    pub fn sample_log(
        date: &str,
        time: &str,
        session: &str,
        stage: MeasurementStage,
        set_code: &str,
        notes: &str,
    ) -> NewMeasurementLog {
        NewMeasurementLog {
            log_date: date.to_string(),
            log_time: time.to_string(),
            track_name: "上海国际赛车场".to_string(),
            session_name: session.to_string(),
            stage,
            tyre_set_code: set_code.to_string(),
            tyre_compound: "Pirelli P Zero DHF (GT3 光头胎)".to_string(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 24.0,
            track_temp_c: 34.0,
            atm_pressure_bar: 1.013,
            fl: sample_wheel(1.44, Some(1.86)),
            fr: sample_wheel(1.46, Some(1.84)),
            rl: sample_wheel(1.45, Some(1.85)),
            rr: sample_wheel(1.46, Some(1.83)),
            notes: notes.to_string(),
        }
    }

    pub fn test_csv_row(
        date: &str,
        time: &str,
        track: &str,
        session: &str,
        stage: &str,
        set_code: &str,
        notes: &str,
    ) -> String {
        format!(
            "1,{date},{time},{track},{session},{stage},{set_code},Compound,24.0,34.0,1.013,1.440,1.850,1.860,91.0,86.0,82.0,1.440,1.850,1.860,91.0,86.0,82.0,1.440,1.850,1.860,91.0,86.0,82.0,1.440,1.850,1.860,91.0,86.0,82.0,{notes}"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::TempDirGuard;
    use super::*;
    use rusqlite::OptionalExtension;
    use std::fs;

    #[test]
    fn test_schema_foreign_keys_indexes_and_legacy_migration() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let fk_on: i64 = conn
            .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk_on, 1);

        // Direct insert without tyre_set must fail FK constraint
        let orphan_insert = conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
            ) VALUES (
                '2026-05-01', '10:00', 'Spa', 'FP1', 'COLD_SET', 'ORPHAN', 'Slick',
                20.0, 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, ''
            )",
            [],
        );
        assert!(orphan_insert.is_err());

        save_measurement_log_db(
            &conn,
            test_support::sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-FK",
                "",
            ),
        )
        .unwrap();
        // Deleting a referenced tyre_set must fail (ON DELETE RESTRICT)
        assert!(conn
            .execute("DELETE FROM tyre_sets WHERE set_code = 'SET-FK'", [])
            .is_err());

        let indexes: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'measurement_logs'")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for expected in [
            "idx_logs_date_time",
            "idx_logs_tyre_set",
            "idx_logs_track",
            "idx_logs_session",
            "idx_logs_set_date_time",
            "idx_logs_set_stage",
            "idx_logs_date_time_id",
            "idx_logs_stage_date_time",
        ] {
            assert!(
                indexes.iter().any(|idx| idx == expected),
                "missing {expected}"
            );
        }

        // Legacy DB without FK and with orphan row gets backfilled on init_db
        let legacy = Connection::open_in_memory().unwrap();
        legacy
            .execute_batch(
                "
                CREATE TABLE tyre_sets (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    set_code TEXT NOT NULL UNIQUE,
                    compound TEXT NOT NULL,
                    created_date TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE measurement_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    log_date TEXT NOT NULL, log_time TEXT NOT NULL,
                    track_name TEXT NOT NULL, session_name TEXT NOT NULL,
                    stage TEXT NOT NULL, tyre_set_code TEXT NOT NULL, tyre_compound TEXT NOT NULL,
                    ambient_temp_c REAL NOT NULL, track_temp_c REAL NOT NULL, atm_pressure_bar REAL NOT NULL,
                    fl_cold_bar REAL NOT NULL, fl_hot_target_bar REAL NOT NULL, fl_hot_actual_bar REAL, fl_temp_i REAL, fl_temp_m REAL, fl_temp_o REAL,
                    fr_cold_bar REAL NOT NULL, fr_hot_target_bar REAL NOT NULL, fr_hot_actual_bar REAL, fr_temp_i REAL, fr_temp_m REAL, fr_temp_o REAL,
                    rl_cold_bar REAL NOT NULL, rl_hot_target_bar REAL NOT NULL, rl_hot_actual_bar REAL, rl_temp_i REAL, rl_temp_m REAL, rl_temp_o REAL,
                    rr_cold_bar REAL NOT NULL, rr_hot_target_bar REAL NOT NULL, rr_hot_actual_bar REAL, rr_temp_i REAL, rr_temp_m REAL, rr_temp_o REAL,
                    notes TEXT NOT NULL DEFAULT ''
                );
                INSERT INTO measurement_logs (
                    log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                    ambient_temp_c, track_temp_c, atm_pressure_bar,
                    fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                    rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
                ) VALUES (
                    '2025-10-01', '09:00', 'Monza', 'FP1', 'COLD_SET', 'LEGACY-01', 'Legacy Slick',
                    20.0, 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, ''
                );
                ",
            )
            .unwrap();

        init_db(&legacy).expect("migrate legacy db");
        init_db(&legacy).expect("idempotent re-init");
        let uv: i64 = legacy
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(uv, 3);
        let sets = get_tyre_sets_summary_db(&legacy).unwrap();
        assert_eq!(sets.len(), 1);
        assert_eq!(sets[0].set_code, "LEGACY-01");
        assert_eq!(sets[0].compound, "Legacy Slick");
        assert_eq!(sets[0].total_logs, 1);
    }

    #[test]
    fn test_init_db_pragmas() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        let synchronous: i64 = conn
            .query_row("PRAGMA synchronous;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(synchronous, 1, "synchronous should be NORMAL (1)");
        let temp_store: i64 = conn
            .query_row("PRAGMA temp_store;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(temp_store, 2, "temp_store should be MEMORY (2)");
    }

    fn create_v1_database(path: &Path) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "
            CREATE TABLE tyre_presets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                hot_target_bar REAL NOT NULL,
                hot_min_bar REAL NOT NULL,
                hot_max_bar REAL NOT NULL,
                cold_ref_bar REAL NOT NULL,
                temp_min_c REAL NOT NULL,
                temp_max_c REAL NOT NULL,
                k_factor REAL NOT NULL,
                is_builtin INTEGER NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE tyre_sets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                set_code TEXT NOT NULL UNIQUE,
                compound TEXT NOT NULL,
                created_date TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE measurement_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                log_date TEXT NOT NULL, log_time TEXT NOT NULL,
                track_name TEXT NOT NULL, session_name TEXT NOT NULL,
                stage TEXT NOT NULL, tyre_set_code TEXT NOT NULL, tyre_compound TEXT NOT NULL,
                ambient_temp_c REAL NOT NULL, track_temp_c REAL NOT NULL, atm_pressure_bar REAL NOT NULL,
                fl_cold_bar REAL NOT NULL, fl_hot_target_bar REAL NOT NULL, fl_hot_actual_bar REAL, fl_temp_i REAL, fl_temp_m REAL, fl_temp_o REAL,
                fr_cold_bar REAL NOT NULL, fr_hot_target_bar REAL NOT NULL, fr_hot_actual_bar REAL, fr_temp_i REAL, fr_temp_m REAL, fr_temp_o REAL,
                rl_cold_bar REAL NOT NULL, rl_hot_target_bar REAL NOT NULL, rl_hot_actual_bar REAL, rl_temp_i REAL, rl_temp_m REAL, rl_temp_o REAL,
                rr_cold_bar REAL NOT NULL, rr_hot_target_bar REAL NOT NULL, rr_hot_actual_bar REAL, rr_temp_i REAL, rr_temp_m REAL, rr_temp_o REAL,
                notes TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (tyre_set_code) REFERENCES tyre_sets(set_code)
                    ON UPDATE CASCADE ON DELETE RESTRICT
            );
            INSERT INTO tyre_sets (set_code, compound, created_date, notes)
            VALUES ('SET-V1', 'Pirelli P Zero DHF', '2026-05-01', '');
            INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
            ) VALUES (
                '2026-05-01', '09:00', 'Spa', 'FP1', 'COLD_SET', 'SET-V1', 'Pirelli P Zero DHF',
                20.0, 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 'v1 row'
            );
            PRAGMA user_version = 1;
            ",
        )
        .unwrap();
    }

    #[test]
    fn test_migration_v2_creates_snapshot_table_indexes_and_pre_migration_backup() {
        let dir = TempDirGuard::new("pitwall_migrate_v2");
        let db_path = dir.0.join("pitwall_telemetry.db");
        create_v1_database(&db_path);

        let conn = Connection::open(&db_path).unwrap();
        init_db(&conn).expect("migrate v1 -> v2");

        let uv: i64 = conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(uv, 3);
        assert!(table_has_column(&conn, "measurement_logs", "preset_id").unwrap());

        let table_found: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'setup_snapshots'",
                [],
                |r| r.get(0),
            )
            .optional()
            .unwrap();
        assert_eq!(table_found, Some(1));

        let indexes: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'measurement_logs'")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for expected in ["idx_logs_date_time_id", "idx_logs_stage_date_time"] {
            assert!(
                indexes.iter().any(|idx| idx == expected),
                "missing {expected}"
            );
        }

        // Pre-migration backup is created next to the DB and preserves v1 data
        let backup_path = dir.0.join("pitwall_telemetry.pre-migrate.bak");
        assert!(backup_path.is_file(), "pre-migrate backup missing");
        let backup = Connection::open(&backup_path).unwrap();
        let backup_uv: i64 = backup
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(backup_uv, 1);
        let backup_logs: i64 = backup
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(backup_logs, 1);
        drop(backup);

        // Main database keeps its data after migration
        let logs = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].notes, "v1 row");
        assert_eq!(logs[0].preset_id, None);

        // Re-running init_db is idempotent and does not rewrite the backup
        let backup_mtime = fs::metadata(&backup_path).unwrap().modified().unwrap();
        init_db(&conn).unwrap();
        assert_eq!(
            fs::metadata(&backup_path).unwrap().modified().unwrap(),
            backup_mtime
        );
    }

    #[test]
    fn test_migration_v2_to_v3_adds_nullable_preset_id_and_backs_up() {
        let dir = TempDirGuard::new("pitwall_migrate_v3");
        let db_path = dir.0.join("pitwall_telemetry.db");
        create_v1_database(&db_path);
        {
            let conn = Connection::open(&db_path).unwrap();
            migrate_v2(&conn).expect("prepare v2 db");
        }
        let conn = Connection::open(&db_path).unwrap();
        assert!(!table_has_column(&conn, "measurement_logs", "preset_id").unwrap());

        init_db(&conn).expect("migrate v2 -> v3");
        let uv: i64 = conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(uv, 3);
        assert!(table_has_column(&conn, "measurement_logs", "preset_id").unwrap());

        // Pre-migrate backup preserves v2 snapshot
        let backup_path = dir.0.join("pitwall_telemetry.pre-migrate.bak");
        assert!(backup_path.is_file());
        let backup = Connection::open(&backup_path).unwrap();
        let backup_uv: i64 = backup
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(backup_uv, 2);
        drop(backup);

        // Existing v2 rows read back with preset_id = None
        let logs = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].preset_id, None);
    }

    #[test]
    fn test_fresh_database_skips_pre_migration_backup() {
        let dir = TempDirGuard::new("pitwall_fresh_no_backup");
        let db_path = dir.0.join("pitwall_telemetry.db");
        let conn = Connection::open(&db_path).unwrap();
        init_db(&conn).unwrap();

        let uv: i64 = conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(uv, 3);
        assert!(!dir.0.join("pitwall_telemetry.pre-migrate.bak").exists());
    }

    #[test]
    fn test_startup_health_check_logs_ok_and_failure() {
        let dir = TempDirGuard::new("pitwall_health_check");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        assert!(run_startup_health_check(&conn, &dir.0));
        let ok_log = fs::read_to_string(crate::storage::log_file_path(&dir.0)).unwrap();
        assert!(ok_log.contains("INFO 数据库健康检查通过: ok"));

        // A file that is not a SQLite database makes quick_check fail without panicking
        let bad_dir = TempDirGuard::new("pitwall_health_check_bad");
        let bad_path = bad_dir.0.join("broken.db");
        fs::write(&bad_path, b"not a sqlite database at all").unwrap();
        let bad_conn = Connection::open(&bad_path).unwrap();
        assert!(!run_startup_health_check(&bad_conn, &bad_dir.0));
        let bad_log = fs::read_to_string(crate::storage::log_file_path(&bad_dir.0)).unwrap();
        assert!(bad_log.contains("ERROR 数据库健康检查失败"));
    }
}
