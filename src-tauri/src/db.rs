use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use chrono::{NaiveDate, NaiveTime};
use rusqlite::{
    params, params_from_iter, types::Value, Connection, OpenFlags, OptionalExtension, Row,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::common::{
    AppLocale as CsvLocale, MAX_ATM_BAR, MAX_TEMP_C, MAX_TYRE_PRESSURE_BAR, MIN_ATM_BAR, MIN_TEMP_C,
};
use crate::presets::seed_builtin_presets;
use crate::storage::atomic_write_bytes;
use crate::AppState;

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
    if user_version < 1 {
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
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_schema_v1; RELEASE SAVEPOINT sp_schema_v1;",
            );
            format!("执行数据库迁移 v1 失败: {e}")
        })?;
    }

    seed_builtin_presets(conn)?;
    Ok(())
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
    })
}

pub const LOG_SELECT_COLUMNS: &str = "
    id, log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
    ambient_temp_c, track_temp_c, atm_pressure_bar,
    fl_cold_bar, fl_hot_target_bar, fl_hot_actual_bar, fl_temp_i, fl_temp_m, fl_temp_o,
    fr_cold_bar, fr_hot_target_bar, fr_hot_actual_bar, fr_temp_i, fr_temp_m, fr_temp_o,
    rl_cold_bar, rl_hot_target_bar, rl_hot_actual_bar, rl_temp_i, rl_temp_m, rl_temp_o,
    rr_cold_bar, rr_hot_target_bar, rr_hot_actual_bar, rr_temp_i, rr_temp_m, rr_temp_o,
    notes
";

pub fn save_measurement_log_db(
    conn: &Connection,
    mut log: NewMeasurementLog,
) -> Result<MeasurementLog, String> {
    log.log_date = log.log_date.trim().to_string();
    log.log_time = log.log_time.trim().to_string();
    log.track_name = log.track_name.trim().to_string();
    log.session_name = log.session_name.trim().to_string();
    log.tyre_set_code = log.tyre_set_code.trim().to_string();
    log.tyre_compound = log.tyre_compound.trim().to_string();

    validate_new_log(&log)?;

    conn.execute_batch("SAVEPOINT sp_save_measurement_log;")
        .map_err(|e| format!("开启数据库事务失败: {e}"))?;

    let insert_res: Result<i64, String> = (|| {
        conn.execute(
            "INSERT OR IGNORE INTO tyre_sets (set_code, compound, created_date, notes)
             VALUES (?1, ?2, ?3, '')",
            params![log.tyre_set_code, log.tyre_compound, log.log_date],
        )
        .map_err(|e| format!("自动登记轮胎编号失败: {e}"))?;

        if !log.tyre_compound.is_empty() {
            conn.execute(
                "UPDATE tyre_sets
                 SET compound = ?2
                 WHERE set_code = ?1 AND TRIM(compound) = ''",
                params![log.tyre_set_code, log.tyre_compound],
            )
            .map_err(|e| format!("补全轮胎配方信息失败: {e}"))?;
        }

        conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fl_hot_actual_bar, fl_temp_i, fl_temp_m, fl_temp_o,
                fr_cold_bar, fr_hot_target_bar, fr_hot_actual_bar, fr_temp_i, fr_temp_m, fr_temp_o,
                rl_cold_bar, rl_hot_target_bar, rl_hot_actual_bar, rl_temp_i, rl_temp_m, rl_temp_o,
                rr_cold_bar, rr_hot_target_bar, rr_hot_actual_bar, rr_temp_i, rr_temp_m, rr_temp_o,
                notes
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15, ?16,
                ?17, ?18, ?19, ?20, ?21, ?22,
                ?23, ?24, ?25, ?26, ?27, ?28,
                ?29, ?30, ?31, ?32, ?33, ?34,
                ?35
            )",
            params![
                log.log_date,
                log.log_time,
                log.track_name,
                log.session_name,
                log.stage.as_str(),
                log.tyre_set_code,
                log.tyre_compound,
                log.ambient_temp_c,
                log.track_temp_c,
                log.atm_pressure_bar,
                log.fl.cold_bar,
                log.fl.hot_target_bar,
                log.fl.hot_actual_bar,
                log.fl.temp_i,
                log.fl.temp_m,
                log.fl.temp_o,
                log.fr.cold_bar,
                log.fr.hot_target_bar,
                log.fr.hot_actual_bar,
                log.fr.temp_i,
                log.fr.temp_m,
                log.fr.temp_o,
                log.rl.cold_bar,
                log.rl.hot_target_bar,
                log.rl.hot_actual_bar,
                log.rl.temp_i,
                log.rl.temp_m,
                log.rl.temp_o,
                log.rr.cold_bar,
                log.rr.hot_target_bar,
                log.rr.hot_actual_bar,
                log.rr.temp_i,
                log.rr.temp_m,
                log.rr.temp_o,
                log.notes,
            ],
        )
        .map_err(|e| format!("保存测量记录失败: {e}"))?;

        Ok(conn.last_insert_rowid())
    })();

    let id = match insert_res {
        Ok(id) => {
            if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_save_measurement_log;") {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_save_measurement_log; RELEASE SAVEPOINT sp_save_measurement_log;",
                );
                return Err(format!("提交数据库事务失败: {e}"));
            }
            id
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_save_measurement_log; RELEASE SAVEPOINT sp_save_measurement_log;",
            );
            return Err(err);
        }
    };

    Ok(MeasurementLog {
        id,
        log_date: log.log_date,
        log_time: log.log_time,
        track_name: log.track_name,
        session_name: log.session_name,
        stage: log.stage,
        tyre_set_code: log.tyre_set_code,
        tyre_compound: log.tyre_compound,
        ambient_temp_c: log.ambient_temp_c,
        track_temp_c: log.track_temp_c,
        atm_pressure_bar: log.atm_pressure_bar,
        fl: log.fl,
        fr: log.fr,
        rl: log.rl,
        rr: log.rr,
        notes: log.notes,
    })
}

fn non_empty_trimmed(opt: &Option<String>) -> Option<String> {
    opt.as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn build_log_filter_clause(filter: &LogQueryFilter) -> (String, Vec<Value>) {
    let mut conditions: Vec<String> = Vec::new();
    let mut values: Vec<Value> = Vec::new();

    if let Some(session) = non_empty_trimmed(&filter.session_name) {
        conditions.push("session_name = ?".to_string());
        values.push(Value::Text(session));
    }
    if let Some(set_code) = non_empty_trimmed(&filter.tyre_set_code) {
        conditions.push("tyre_set_code = ?".to_string());
        values.push(Value::Text(set_code));
    }
    if let Some(track) = non_empty_trimmed(&filter.track_name) {
        conditions.push("track_name = ?".to_string());
        values.push(Value::Text(track));
    }
    if let Some(start) = non_empty_trimmed(&filter.start_date) {
        conditions.push("log_date >= ?".to_string());
        values.push(Value::Text(start));
    }
    if let Some(end) = non_empty_trimmed(&filter.end_date) {
        conditions.push("log_date <= ?".to_string());
        values.push(Value::Text(end));
    }
    if let Some(kw) = non_empty_trimmed(&filter.keyword) {
        let escaped = kw
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let pattern = format!("%{escaped}%");
        conditions.push(
            "(track_name LIKE ? ESCAPE '\\' OR session_name LIKE ? ESCAPE '\\' OR tyre_set_code LIKE ? ESCAPE '\\' OR tyre_compound LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\')"
                .to_string(),
        );
        for _ in 0..5 {
            values.push(Value::Text(pattern.clone()));
        }
    }
    if let Some(stage) = filter.stage {
        conditions.push("stage = ?".to_string());
        values.push(Value::Text(stage.as_str().to_string()));
    }

    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };

    (where_clause, values)
}

fn query_measurement_logs_with_where(
    conn: &Connection,
    filter: &LogQueryFilter,
    where_clause: &str,
    mut values: Vec<Value>,
) -> Result<Vec<MeasurementLog>, String> {
    let limit_clause = match (filter.limit, filter.offset) {
        (Some(limit), Some(offset)) => {
            values.push(Value::Integer(i64::from(limit)));
            values.push(Value::Integer(i64::from(offset)));
            " LIMIT ? OFFSET ?".to_string()
        }
        (Some(limit), None) => {
            values.push(Value::Integer(i64::from(limit)));
            " LIMIT ?".to_string()
        }
        (None, Some(offset)) => {
            values.push(Value::Integer(i64::from(offset)));
            " LIMIT -1 OFFSET ?".to_string()
        }
        (None, None) => String::new(),
    };

    let sql = format!(
        "SELECT {LOG_SELECT_COLUMNS} FROM measurement_logs {where_clause} ORDER BY log_date DESC, log_time DESC, id DESC{limit_clause}"
    );

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("预编译测量记录查询失败: {e}"))?;
    let rows = stmt
        .query_map(params_from_iter(values), row_to_measurement_log)
        .map_err(|e| format!("查询测量记录失败: {e}"))?;

    let mut logs = Vec::new();
    for r in rows {
        logs.push(r.map_err(|e| format!("读取测量记录行失败: {e}"))?);
    }
    Ok(logs)
}

pub fn query_measurement_logs_db(
    conn: &Connection,
    filter: &LogQueryFilter,
) -> Result<Vec<MeasurementLog>, String> {
    let (where_clause, values) = build_log_filter_clause(filter);
    query_measurement_logs_with_where(conn, filter, &where_clause, values)
}

pub fn query_measurement_logs_paged_db(
    conn: &Connection,
    filter: &LogQueryFilter,
) -> Result<PagedMeasurementLogs, String> {
    let (where_clause, values) = build_log_filter_clause(filter);
    let count_sql = format!("SELECT COUNT(*) FROM measurement_logs {where_clause}");
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(values.iter()), |row| {
            row.get(0)
        })
        .map_err(|e| format!("统计测量记录失败: {e}"))?;
    let items = query_measurement_logs_with_where(conn, filter, &where_clause, values)?;
    Ok(PagedMeasurementLogs {
        items,
        total: total.max(0) as usize,
    })
}

fn distinct_log_column(conn: &Connection, column: &str) -> Result<Vec<String>, String> {
    let sql = format!(
        "SELECT DISTINCT {column} FROM measurement_logs WHERE TRIM({column}) <> '' ORDER BY {column} ASC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("查询筛选项失败: {e}"))?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("查询筛选项失败: {e}"))?;
    let mut options = Vec::new();
    for row in rows {
        options.push(row.map_err(|e| format!("读取筛选项失败: {e}"))?);
    }
    Ok(options)
}

pub fn list_log_filter_options_db(conn: &Connection) -> Result<LogFilterOptions, String> {
    Ok(LogFilterOptions {
        tracks: distinct_log_column(conn, "track_name")?,
        sessions: distinct_log_column(conn, "session_name")?,
        tyre_set_codes: distinct_log_column(conn, "tyre_set_code")?,
    })
}

pub fn delete_measurement_log_db(conn: &Connection, id: i64) -> Result<(), String> {
    if id <= 0 {
        return Err(format!("无效的测量记录 ID: {id}"));
    }
    let affected = conn
        .execute("DELETE FROM measurement_logs WHERE id = ?1", params![id])
        .map_err(|e| format!("删除测量记录失败: {e}"))?;
    if affected == 0 {
        return Err(format!("未找到 ID 为 {id} 的测量记录"));
    }
    Ok(())
}

pub fn delete_measurement_logs_batch_db(conn: &Connection, ids: &[i64]) -> Result<usize, String> {
    if ids.is_empty() {
        return Ok(0);
    }
    let mut unique_ids: Vec<i64> = Vec::with_capacity(ids.len());
    for &id in ids {
        if id <= 0 {
            return Err(format!("无效的测量记录 ID: {id}"));
        }
        if !unique_ids.contains(&id) {
            unique_ids.push(id);
        }
    }

    conn.execute_batch("SAVEPOINT sp_delete_measurement_logs_batch;")
        .map_err(|e| format!("开启数据库事务失败: {e}"))?;

    let result = (|| -> Result<usize, String> {
        let mut deleted = 0usize;
        for id in &unique_ids {
            let affected = conn
                .execute("DELETE FROM measurement_logs WHERE id = ?1", params![id])
                .map_err(|e| format!("删除测量记录失败: {e}"))?;
            if affected == 0 {
                return Err(format!("未找到 ID 为 {id} 的测量记录"));
            }
            deleted += affected;
        }
        Ok(deleted)
    })();

    match result {
        Ok(count) => {
            if let Err(e) =
                conn.execute_batch("RELEASE SAVEPOINT sp_delete_measurement_logs_batch;")
            {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_delete_measurement_logs_batch; RELEASE SAVEPOINT sp_delete_measurement_logs_batch;",
                );
                return Err(format!("提交数据库事务失败: {e}"));
            }
            Ok(count)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_delete_measurement_logs_batch; RELEASE SAVEPOINT sp_delete_measurement_logs_batch;",
            );
            Err(err)
        }
    }
}

pub fn update_measurement_log_db(
    conn: &Connection,
    id: i64,
    mut log: NewMeasurementLog,
) -> Result<MeasurementLog, String> {
    if id <= 0 {
        return Err(format!("无效的测量记录 ID: {id}"));
    }
    log.log_date = log.log_date.trim().to_string();
    log.log_time = log.log_time.trim().to_string();
    log.track_name = log.track_name.trim().to_string();
    log.session_name = log.session_name.trim().to_string();
    log.tyre_set_code = log.tyre_set_code.trim().to_string();
    log.tyre_compound = log.tyre_compound.trim().to_string();

    validate_new_log(&log)?;

    let exists: Option<i64> = conn
        .query_row(
            "SELECT id FROM measurement_logs WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("查询测量记录失败: {e}"))?;
    if exists.is_none() {
        return Err(format!("未找到 ID 为 {id} 的测量记录"));
    }

    conn.execute_batch("SAVEPOINT sp_update_measurement_log;")
        .map_err(|e| format!("开启数据库事务失败: {e}"))?;

    let update_res: Result<(), String> = (|| {
        conn.execute(
            "INSERT OR IGNORE INTO tyre_sets (set_code, compound, created_date, notes)
             VALUES (?1, ?2, ?3, '')",
            params![log.tyre_set_code, log.tyre_compound, log.log_date],
        )
        .map_err(|e| format!("自动登记轮胎编号失败: {e}"))?;

        if !log.tyre_compound.is_empty() {
            conn.execute(
                "UPDATE tyre_sets
                 SET compound = ?2
                 WHERE set_code = ?1 AND TRIM(compound) = ''",
                params![log.tyre_set_code, log.tyre_compound],
            )
            .map_err(|e| format!("补全轮胎配方信息失败: {e}"))?;
        }

        conn.execute(
            "UPDATE measurement_logs SET
                log_date = ?2, log_time = ?3, track_name = ?4, session_name = ?5, stage = ?6,
                tyre_set_code = ?7, tyre_compound = ?8,
                ambient_temp_c = ?9, track_temp_c = ?10, atm_pressure_bar = ?11,
                fl_cold_bar = ?12, fl_hot_target_bar = ?13, fl_hot_actual_bar = ?14, fl_temp_i = ?15, fl_temp_m = ?16, fl_temp_o = ?17,
                fr_cold_bar = ?18, fr_hot_target_bar = ?19, fr_hot_actual_bar = ?20, fr_temp_i = ?21, fr_temp_m = ?22, fr_temp_o = ?23,
                rl_cold_bar = ?24, rl_hot_target_bar = ?25, rl_hot_actual_bar = ?26, rl_temp_i = ?27, rl_temp_m = ?28, rl_temp_o = ?29,
                rr_cold_bar = ?30, rr_hot_target_bar = ?31, rr_hot_actual_bar = ?32, rr_temp_i = ?33, rr_temp_m = ?34, rr_temp_o = ?35,
                notes = ?36
             WHERE id = ?1",
            params![
                id,
                log.log_date,
                log.log_time,
                log.track_name,
                log.session_name,
                log.stage.as_str(),
                log.tyre_set_code,
                log.tyre_compound,
                log.ambient_temp_c,
                log.track_temp_c,
                log.atm_pressure_bar,
                log.fl.cold_bar,
                log.fl.hot_target_bar,
                log.fl.hot_actual_bar,
                log.fl.temp_i,
                log.fl.temp_m,
                log.fl.temp_o,
                log.fr.cold_bar,
                log.fr.hot_target_bar,
                log.fr.hot_actual_bar,
                log.fr.temp_i,
                log.fr.temp_m,
                log.fr.temp_o,
                log.rl.cold_bar,
                log.rl.hot_target_bar,
                log.rl.hot_actual_bar,
                log.rl.temp_i,
                log.rl.temp_m,
                log.rl.temp_o,
                log.rr.cold_bar,
                log.rr.hot_target_bar,
                log.rr.hot_actual_bar,
                log.rr.temp_i,
                log.rr.temp_m,
                log.rr.temp_o,
                log.notes,
            ],
        )
        .map_err(|e| format!("更新测量记录失败: {e}"))?;

        Ok(())
    })();

    match update_res {
        Ok(()) => {
            if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_update_measurement_log;") {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_update_measurement_log; RELEASE SAVEPOINT sp_update_measurement_log;",
                );
                return Err(format!("提交数据库事务失败: {e}"));
            }
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_update_measurement_log; RELEASE SAVEPOINT sp_update_measurement_log;",
            );
            return Err(err);
        }
    }

    Ok(MeasurementLog {
        id,
        log_date: log.log_date,
        log_time: log.log_time,
        track_name: log.track_name,
        session_name: log.session_name,
        stage: log.stage,
        tyre_set_code: log.tyre_set_code,
        tyre_compound: log.tyre_compound,
        ambient_temp_c: log.ambient_temp_c,
        track_temp_c: log.track_temp_c,
        atm_pressure_bar: log.atm_pressure_bar,
        fl: log.fl,
        fr: log.fr,
        rl: log.rl,
        rr: log.rr,
        notes: log.notes,
    })
}

pub fn get_tyre_sets_summary_db(conn: &Connection) -> Result<Vec<TyreSetSummary>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT ts.id, ts.set_code, ts.compound, ts.created_date, ts.notes,
                    COUNT(CASE WHEN m.stage = 'HOT_PIT_IN' THEN 1 END) AS heat_cycles,
                    COUNT(m.id) AS total_logs,
                    MAX(m.log_date) AS last_used_date
             FROM tyre_sets ts
             LEFT JOIN measurement_logs m ON m.tyre_set_code = ts.set_code
             GROUP BY ts.id, ts.set_code, ts.compound, ts.created_date, ts.notes
             ORDER BY COALESCE(MAX(m.log_date), ts.created_date) DESC, ts.id DESC",
        )
        .map_err(|e| format!("查询轮胎汇总统计失败: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(TyreSetSummary {
                id: row.get(0)?,
                set_code: row.get(1)?,
                compound: row.get(2)?,
                created_date: row.get(3)?,
                notes: row.get(4)?,
                heat_cycles: row.get(5)?,
                total_logs: row.get(6)?,
                last_used_date: row.get(7)?,
            })
        })
        .map_err(|e| format!("映射轮胎汇总行失败: {e}"))?;

    let mut result = Vec::new();
    for r in rows {
        result.push(r.map_err(|e| format!("读取轮胎汇总行失败: {e}"))?);
    }
    Ok(result)
}

pub fn update_tyre_set_db(
    conn: &Connection,
    id: i64,
    set_code: &str,
    compound: &str,
    notes: &str,
) -> Result<TyreSetSummary, String> {
    if id <= 0 {
        return Err(format!("无效的轮胎编号 ID: {id}"));
    }
    let set_code = set_code.trim();
    let compound = compound.trim();
    let notes = notes.trim();
    ensure_no_nul("轮胎编号", set_code)?;
    ensure_no_nul("轮胎配方", compound)?;
    ensure_no_nul("备注", notes)?;
    if set_code.is_empty() {
        return Err("轮胎编号 (Tyre Set Code) 不能为空".to_string());
    }

    let existing: Option<String> = conn
        .query_row(
            "SELECT set_code FROM tyre_sets WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("查询轮胎编号失败: {e}"))?;
    if existing.is_none() {
        return Err(format!("未找到 ID 为 {id} 的轮胎编号"));
    }

    let duplicate: Option<i64> = conn
        .query_row(
            "SELECT id FROM tyre_sets WHERE set_code = ?1 AND id <> ?2",
            params![set_code, id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("检查轮胎编号冲突失败: {e}"))?;
    if duplicate.is_some() {
        return Err(format!("轮胎编号 '{set_code}' 已存在"));
    }

    // FK ON UPDATE CASCADE updates measurement_logs.tyre_set_code automatically
    conn.execute(
        "UPDATE tyre_sets SET set_code = ?2, compound = ?3, notes = ?4 WHERE id = ?1",
        params![id, set_code, compound, notes],
    )
    .map_err(|e| format!("更新轮胎编号失败: {e}"))?;

    get_tyre_sets_summary_db(conn)?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| format!("未找到 ID 为 {id} 的轮胎编号"))
}

pub fn delete_tyre_set_db(conn: &Connection, id: i64, force: bool) -> Result<(), String> {
    if id <= 0 {
        return Err(format!("无效的轮胎编号 ID: {id}"));
    }
    let set_code: Option<String> = conn
        .query_row(
            "SELECT set_code FROM tyre_sets WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("查询轮胎编号失败: {e}"))?;
    let Some(set_code) = set_code else {
        return Err(format!("未找到 ID 为 {id} 的轮胎编号"));
    };

    let log_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM measurement_logs WHERE tyre_set_code = ?1",
            params![set_code],
            |row| row.get(0),
        )
        .map_err(|e| format!("统计关联测量记录失败: {e}"))?;
    if !force && log_count > 0 {
        return Err(format!(
            "轮胎编号 '{set_code}' 仍有 {log_count} 条关联测量记录，无法删除（需使用强制删除）"
        ));
    }

    if force {
        conn.execute_batch("SAVEPOINT sp_delete_tyre_set_force;")
            .map_err(|e| format!("开启数据库事务失败: {e}"))?;
        let result = (|| -> Result<(), String> {
            conn.execute(
                "DELETE FROM measurement_logs WHERE tyre_set_code = ?1",
                params![set_code],
            )
            .map_err(|e| format!("删除关联测量记录失败: {e}"))?;
            let affected = conn
                .execute("DELETE FROM tyre_sets WHERE id = ?1", params![id])
                .map_err(|e| format!("删除轮胎编号失败: {e}"))?;
            if affected == 0 {
                return Err(format!("未找到 ID 为 {id} 的轮胎编号"));
            }
            Ok(())
        })();
        match result {
            Ok(()) => {
                if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_delete_tyre_set_force;") {
                    let _ = conn.execute_batch(
                        "ROLLBACK TO SAVEPOINT sp_delete_tyre_set_force; RELEASE SAVEPOINT sp_delete_tyre_set_force;",
                    );
                    return Err(format!("提交数据库事务失败: {e}"));
                }
                Ok(())
            }
            Err(err) => {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_delete_tyre_set_force; RELEASE SAVEPOINT sp_delete_tyre_set_force;",
                );
                Err(err)
            }
        }
    } else {
        let affected = conn
            .execute("DELETE FROM tyre_sets WHERE id = ?1", params![id])
            .map_err(|e| format!("删除轮胎编号失败: {e}"))?;
        if affected == 0 {
            return Err(format!("未找到 ID 为 {id} 的轮胎编号"));
        }
        Ok(())
    }
}

fn is_plain_signed_decimal(s: &str) -> bool {
    let Some(rest) = s.strip_prefix('+').or_else(|| s.strip_prefix('-')) else {
        return false;
    };
    if rest.is_empty() {
        return false;
    }
    let mut has_digit = false;
    let mut has_dot = false;
    for b in rest.bytes() {
        match b {
            b'0'..=b'9' => has_digit = true,
            b'.' if !has_dot => has_dot = true,
            _ => return false,
        }
    }
    has_digit
}

fn needs_csv_formula_guard(field: &str) -> bool {
    let Some(first) = field.chars().next() else {
        return false;
    };
    match first {
        '=' | '@' | '\t' | '\r' => true,
        '+' | '-' => !is_plain_signed_decimal(field),
        ' ' => {
            let trimmed = field.trim_start_matches(' ');
            match trimmed.chars().next() {
                Some('=' | '@') => true,
                Some('+' | '-') => !is_plain_signed_decimal(trimmed),
                _ => false,
            }
        }
        _ => false,
    }
}

fn csv_escape(field: &str) -> String {
    if field.contains(',') || field.contains('"') || field.contains('\n') || field.contains('\r') {
        let escaped = field.replace('"', "\"\"");
        format!("\"{escaped}\"")
    } else {
        field.to_string()
    }
}

fn csv_escape_text(field: &str) -> String {
    if needs_csv_formula_guard(field) {
        let guarded = format!("'{field}");
        csv_escape(&guarded)
    } else {
        csv_escape(field)
    }
}

fn fmt_num(n: f64, decimals: usize) -> String {
    if !n.is_finite() {
        return String::new();
    }
    let normalized = if n == 0.0 { 0.0 } else { n };
    format!("{normalized:.decimals$}")
}

fn fmt_opt_num(v: Option<f64>, decimals: usize) -> String {
    match v {
        Some(n) => fmt_num(n, decimals),
        None => String::new(),
    }
}

fn push_wheel_csv_cells(cells: &mut Vec<String>, w: &WheelMeasurement) {
    cells.push(fmt_num(w.cold_bar, 3));
    cells.push(fmt_num(w.hot_target_bar, 3));
    cells.push(fmt_opt_num(w.hot_actual_bar, 3));
    cells.push(fmt_opt_num(w.temp_i, 1));
    cells.push(fmt_opt_num(w.temp_m, 1));
    cells.push(fmt_opt_num(w.temp_o, 1));
}

fn validate_csv_export_path(file_path: &Path) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("CSV 导出路径不能为空".to_string());
    }
    if raw.contains('\0') {
        return Err("CSV 导出路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err(format!("CSV 导出路径是目录: {}", file_path.display()));
    }
    let is_csv = file_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("csv"));
    if !is_csv {
        return Err("CSV 导出文件路径必须以 .csv 结尾".to_string());
    }
    Ok(())
}

fn render_logs_csv(logs: &[MeasurementLog], locale: Option<&str>) -> String {
    let locale = CsvLocale::from_opt(locale);

    let mut out = String::with_capacity(3 + 512 + logs.len() * 256);
    out.push('\u{FEFF}');
    let headers: Vec<String> = locale
        .csv_headers()
        .into_iter()
        .map(|h| csv_escape(&h))
        .collect();
    out.push_str(&headers.join(","));
    out.push_str("\r\n");

    let mut cells: Vec<String> = Vec::with_capacity(36);
    for log in logs {
        cells.clear();
        cells.push(log.id.to_string());
        cells.push(csv_escape_text(&log.log_date));
        cells.push(csv_escape_text(&log.log_time));
        cells.push(csv_escape_text(&log.track_name));
        cells.push(csv_escape_text(&log.session_name));
        cells.push(csv_escape_text(log.stage.as_str()));
        cells.push(csv_escape_text(&log.tyre_set_code));
        cells.push(csv_escape_text(&log.tyre_compound));
        cells.push(fmt_num(log.ambient_temp_c, 1));
        cells.push(fmt_num(log.track_temp_c, 1));
        cells.push(fmt_num(log.atm_pressure_bar, 3));
        push_wheel_csv_cells(&mut cells, &log.fl);
        push_wheel_csv_cells(&mut cells, &log.fr);
        push_wheel_csv_cells(&mut cells, &log.rl);
        push_wheel_csv_cells(&mut cells, &log.rr);
        cells.push(csv_escape_text(&log.notes));
        out.push_str(&cells.join(","));
        out.push_str("\r\n");
    }
    out
}

pub fn export_logs_csv_to_path(
    conn: &Connection,
    filter: &LogQueryFilter,
    file_path: &Path,
) -> Result<usize, String> {
    validate_csv_export_path(file_path)?;

    let logs = query_measurement_logs_db(conn, filter)?;
    let out = render_logs_csv(&logs, filter.locale.as_deref());
    atomic_write_bytes(file_path, out.as_bytes())?;

    Ok(logs.len())
}

static BACKUP_TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn validate_backup_path(file_path: &Path) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("数据库备份路径不能为空".to_string());
    }
    if raw.contains('\0') {
        return Err("数据库备份路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err(format!("数据库备份路径是目录: {}", file_path.display()));
    }
    let is_db = file_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("db"));
    if !is_db {
        return Err("数据库备份文件路径必须以 .db 结尾".to_string());
    }
    if file_path.to_str().is_none() {
        return Err("数据库备份路径不是有效的 UTF-8 字符串".to_string());
    }
    Ok(())
}

fn vacuum_into_path(conn: &Connection, file_path: &Path) -> Result<(), String> {
    let parent = match file_path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    if parent != Path::new(".") {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建备份目录失败: {e}"))?;
    }

    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("backup.db");
    let seq = BACKUP_TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{file_name}.{}.{seq}.tmp", std::process::id()));
    let _ = std::fs::remove_file(&tmp_path);
    let tmp_str = tmp_path
        .to_str()
        .ok_or_else(|| "数据库备份临时路径无效".to_string())?;

    if let Err(e) = conn.execute("VACUUM INTO ?1", params![tmp_str]) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("执行数据库备份失败: {e}"));
    }

    if let Err(e) = std::fs::rename(&tmp_path, file_path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("保存数据库备份失败: {e}"));
    }
    Ok(())
}

/// Safe single-file backup even under WAL: `VACUUM INTO` produces a consistent
/// snapshot without touching the live connection's journal.
pub fn backup_database_to_path(conn: &Connection, file_path: &Path) -> Result<(), String> {
    validate_backup_path(file_path)?;
    vacuum_into_path(conn, file_path)
}

const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";
const REQUIRED_CORE_TABLES: [&str; 3] = ["tyre_presets", "tyre_sets", "measurement_logs"];
const MAX_IMPORT_ERROR_DETAILS: usize = 20;

fn validate_restore_source(file_path: &Path) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("数据库恢复文件路径不能为空".to_string());
    }
    if raw.contains('\0') {
        return Err("数据库恢复文件路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err(format!("数据库恢复路径是目录: {}", file_path.display()));
    }
    let meta = std::fs::metadata(file_path).map_err(|e| format!("无法访问数据库恢复文件: {e}"))?;
    if !meta.is_file() {
        return Err(format!("数据库恢复路径不是文件: {}", file_path.display()));
    }
    if meta.len() == 0 {
        return Err("数据库恢复文件为空".to_string());
    }

    let mut header = [0u8; 16];
    let mut file = File::open(file_path).map_err(|e| format!("无法打开数据库恢复文件: {e}"))?;
    file.read_exact(&mut header)
        .map_err(|e| format!("读取数据库恢复文件头失败: {e}"))?;
    if &header != SQLITE_HEADER {
        return Err("恢复文件不是有效的 SQLite 数据库文件".to_string());
    }

    let conn = Connection::open_with_flags(file_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("无法以只读方式打开数据库恢复文件: {e}"))?;

    let mut stmt = conn
        .prepare("PRAGMA integrity_check;")
        .map_err(|e| format!("数据库完整性检查失败: {e}"))?;
    let check_rows: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("数据库完整性检查失败: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("数据库完整性检查失败: {e}"))?;
    drop(stmt);
    if check_rows.len() != 1 || check_rows[0].trim() != "ok" {
        let detail = if check_rows.is_empty() {
            "无检查结果".to_string()
        } else {
            check_rows.join("; ")
        };
        return Err(format!("数据库完整性检查未通过: {detail}"));
    }

    for table in REQUIRED_CORE_TABLES {
        let found: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
                params![table],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("检查数据库核心数据表失败: {e}"))?;
        if found.is_none() {
            return Err(format!("恢复文件缺少核心数据表: {table}"));
        }
    }
    Ok(())
}

fn sqlite_sidecar_path(db_path: &Path, suffix: &str) -> PathBuf {
    let mut os = db_path.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

fn remove_sqlite_sidecars(db_path: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm"] {
        let path = sqlite_sidecar_path(db_path, suffix);
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(format!("删除数据库临时文件失败 ({}): {e}", path.display()));
            }
        }
    }
    Ok(())
}

fn reconnect_after_file_replace(db_path: &Path, source_file: &Path) -> Result<Connection, String> {
    remove_sqlite_sidecars(db_path)?;
    std::fs::copy(source_file, db_path).map_err(|e| format!("替换数据库文件失败: {e}"))?;
    let conn = Connection::open(db_path).map_err(|e| format!("重新打开数据库失败: {e}"))?;
    init_db(&conn)?;
    Ok(conn)
}

/// Restore the database from a validated backup file while holding `db_slot`.
/// The current database is snapshotted to `pre_restore_backup_path` first so a
/// failed replacement can roll back. Exposed for unit tests without Tauri state.
pub fn restore_database_with_paths(
    db_slot: &Mutex<Connection>,
    db_path: &Path,
    restore_path: &Path,
    pre_restore_backup_path: &Path,
) -> Result<(), String> {
    validate_restore_source(restore_path)?;

    if let (Ok(db_canon), Ok(restore_canon)) = (
        std::fs::canonicalize(db_path),
        std::fs::canonicalize(restore_path),
    ) {
        if db_canon == restore_canon {
            return Err("不能使用当前正在使用的数据库文件进行恢复".to_string());
        }
    }

    let mut guard = db_slot
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;

    guard
        .query_row("PRAGMA wal_checkpoint(TRUNCATE);", [], |_| Ok(()))
        .map_err(|e| format!("执行 WAL checkpoint 失败: {e}"))?;

    vacuum_into_path(&guard, pre_restore_backup_path)
        .map_err(|e| format!("创建恢复前自动备份失败: {e}"))?;

    let placeholder =
        Connection::open_in_memory().map_err(|e| format!("创建临时数据库连接失败: {e}"))?;
    let old_conn = std::mem::replace(&mut *guard, placeholder);
    drop(old_conn);

    match reconnect_after_file_replace(db_path, restore_path) {
        Ok(new_conn) => {
            *guard = new_conn;
            Ok(())
        }
        Err(restore_err) => match reconnect_after_file_replace(db_path, pre_restore_backup_path) {
            Ok(rolled_back) => {
                *guard = rolled_back;
                Err(format!("恢复数据库失败，已回滚到恢复前状态: {restore_err}"))
            }
            Err(rollback_err) => {
                if let Ok(fallback) = Connection::open(db_path) {
                    if init_db(&fallback).is_ok() {
                        *guard = fallback;
                    }
                }
                Err(format!(
                    "恢复数据库失败 ({restore_err})，且回滚失败 ({rollback_err})"
                ))
            }
        },
    }
}

fn parse_csv_records(input: &str) -> Vec<Vec<String>> {
    let mut records = Vec::new();
    let mut record = Vec::new();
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
                ',' => record.push(std::mem::take(&mut field)),
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                }
                '\n' => {
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                }
                other => field.push(other),
            }
        }
    }
    if !field.is_empty() || !record.is_empty() {
        record.push(field);
        records.push(record);
    }
    records
}

fn restore_csv_text(field: &str) -> String {
    if let Some(rest) = field.strip_prefix('\'') {
        if needs_csv_formula_guard(rest) {
            return rest.to_string();
        }
    }
    field.to_string()
}

fn detect_csv_header_locale(header: &[String]) -> Option<CsvLocale> {
    let normalized: Vec<String> = header.iter().map(|h| h.trim().to_string()).collect();
    [
        CsvLocale::ZhCn,
        CsvLocale::EnUs,
        CsvLocale::JaJp,
        CsvLocale::DeDe,
    ]
    .into_iter()
    .find(|locale| locale.csv_headers() == normalized)
}

fn parse_required_f64(label: &str, cell: &str) -> Result<f64, String> {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} 不能为空"));
    }
    trimmed
        .parse::<f64>()
        .map_err(|_| format!("{label} 不是有效数字: {trimmed}"))
}

fn parse_optional_f64(label: &str, cell: &str) -> Result<Option<f64>, String> {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    trimmed
        .parse::<f64>()
        .map(Some)
        .map_err(|_| format!("{label} 不是有效数字: {trimmed}"))
}

fn parse_wheel_from_cells(
    cells: &[String],
    start: usize,
    wheel: &str,
) -> Result<WheelMeasurement, String> {
    Ok(WheelMeasurement {
        cold_bar: parse_required_f64(&format!("{wheel} 冷态胎压"), &cells[start])?,
        hot_target_bar: parse_required_f64(&format!("{wheel} 目标热态胎压"), &cells[start + 1])?,
        hot_actual_bar: parse_optional_f64(&format!("{wheel} 实际热态胎压"), &cells[start + 2])?,
        temp_i: parse_optional_f64(&format!("{wheel} 内温"), &cells[start + 3])?,
        temp_m: parse_optional_f64(&format!("{wheel} 中温"), &cells[start + 4])?,
        temp_o: parse_optional_f64(&format!("{wheel} 外温"), &cells[start + 5])?,
    })
}

fn parse_log_csv_row(cells: &[String]) -> Result<NewMeasurementLog, String> {
    if cells.len() != 36 {
        return Err(format!("列数应为 36，实际为 {}", cells.len()));
    }
    let stage_str = restore_csv_text(&cells[5]);
    let stage = MeasurementStage::from_db_str(stage_str.trim())?;
    Ok(NewMeasurementLog {
        log_date: restore_csv_text(&cells[1]).trim().to_string(),
        log_time: restore_csv_text(&cells[2]).trim().to_string(),
        track_name: restore_csv_text(&cells[3]).trim().to_string(),
        session_name: restore_csv_text(&cells[4]).trim().to_string(),
        stage,
        tyre_set_code: restore_csv_text(&cells[6]).trim().to_string(),
        tyre_compound: restore_csv_text(&cells[7]).trim().to_string(),
        ambient_temp_c: parse_required_f64("环境温度", &cells[8])?,
        track_temp_c: parse_required_f64("赛道温度", &cells[9])?,
        atm_pressure_bar: parse_required_f64("大气压", &cells[10])?,
        fl: parse_wheel_from_cells(cells, 11, "FL")?,
        fr: parse_wheel_from_cells(cells, 17, "FR")?,
        rl: parse_wheel_from_cells(cells, 23, "RL")?,
        rr: parse_wheel_from_cells(cells, 29, "RR")?,
        notes: restore_csv_text(&cells[35]),
    })
}

fn log_key_exists(conn: &Connection, log: &NewMeasurementLog) -> Result<bool, String> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM measurement_logs
             WHERE log_date = ?1 AND log_time = ?2 AND track_name = ?3
               AND session_name = ?4 AND stage = ?5 AND tyre_set_code = ?6
             LIMIT 1",
            params![
                &log.log_date,
                &log.log_time,
                &log.track_name,
                &log.session_name,
                log.stage.as_str(),
                &log.tyre_set_code,
            ],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("检查重复测量记录失败: {e}"))?;
    Ok(found.is_some())
}

fn push_import_error(result: &mut ImportLogsCsvResult, message: String) {
    if result.errors.len() < MAX_IMPORT_ERROR_DETAILS {
        result.errors.push(message);
    }
}

pub fn import_logs_csv_from_path(
    conn: &Connection,
    file_path: &Path,
) -> Result<ImportLogsCsvResult, String> {
    let raw_path = file_path.to_string_lossy();
    if raw_path.trim().is_empty() {
        return Err("CSV 导入路径不能为空".to_string());
    }
    if raw_path.contains('\0') {
        return Err("CSV 导入路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err(format!("CSV 导入路径是目录: {}", file_path.display()));
    }
    let bytes = std::fs::read(file_path).map_err(|e| format!("读取 CSV 导入文件失败: {e}"))?;
    let raw = std::str::from_utf8(&bytes)
        .map_err(|e| format!("CSV 导入文件不是有效的 UTF-8 文本: {e}"))?;
    let contents = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let records = parse_csv_records(contents);
    let Some(header) = records.first() else {
        return Err("CSV 导入文件为空".to_string());
    };
    if detect_csv_header_locale(header).is_none() {
        return Err("CSV 表头无法识别，请导入 PitWall Pro 导出的 36 列日志 CSV".to_string());
    }

    let mut result = ImportLogsCsvResult::default();
    conn.execute_batch("SAVEPOINT sp_import_logs_csv;")
        .map_err(|e| format!("开启 CSV 导入事务失败: {e}"))?;

    let import_res: Result<(), String> = (|| {
        for (idx, cells) in records.iter().enumerate().skip(1) {
            let line_no = idx + 1;
            if cells.len() == 1 && cells[0].trim().is_empty() {
                continue;
            }
            if cells.len() != 36 {
                result.failed += 1;
                push_import_error(
                    &mut result,
                    format!("第 {line_no} 行: 列数应为 36，实际为 {}", cells.len()),
                );
                continue;
            }
            let log = match parse_log_csv_row(cells) {
                Ok(log) => log,
                Err(err) => {
                    result.failed += 1;
                    push_import_error(&mut result, format!("第 {line_no} 行: {err}"));
                    continue;
                }
            };
            if let Err(err) = validate_new_log(&log) {
                result.failed += 1;
                push_import_error(&mut result, format!("第 {line_no} 行: {err}"));
                continue;
            }
            if log_key_exists(conn, &log)? {
                result.skipped += 1;
                continue;
            }
            match save_measurement_log_db(conn, log) {
                Ok(_) => result.imported += 1,
                Err(err) => {
                    result.failed += 1;
                    push_import_error(&mut result, format!("第 {line_no} 行: {err}"));
                }
            }
        }
        Ok(())
    })();

    match import_res {
        Ok(()) => {
            if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_import_logs_csv;") {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_import_logs_csv; RELEASE SAVEPOINT sp_import_logs_csv;",
                );
                return Err(format!("提交 CSV 导入事务失败: {e}"));
            }
            Ok(result)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_import_logs_csv; RELEASE SAVEPOINT sp_import_logs_csv;",
            );
            Err(err)
        }
    }
}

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
) -> Result<(), String> {
    let db = Arc::clone(&app_state.db);
    let db_path = app_state.db_path.clone();
    let pre_restore_backup = match db_path.parent() {
        Some(dir) if !dir.as_os_str().is_empty() => dir.join("pitwall_telemetry.pre-restore.bak"),
        _ => PathBuf::from("pitwall_telemetry.pre-restore.bak"),
    };
    tauri::async_runtime::spawn_blocking(move || {
        restore_database_with_paths(&db, &db_path, Path::new(&file_path), &pre_restore_backup)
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
) -> Result<ImportLogsCsvResult, String> {
    let db = Arc::clone(&app_state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| format!("获取数据库锁失败: {e}"))?;
        import_logs_csv_from_path(&conn, Path::new(&file_path))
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
        let out = render_logs_csv(&logs, filter.locale.as_deref());
        atomic_write_bytes(&path, out.as_bytes())?;
        Ok(logs.len())
    })
    .await
    .map_err(|e| format!("CSV 导出任务失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TempDirGuard(std::path::PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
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

    fn parse_rfc4180(input: &str) -> Vec<Vec<String>> {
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

    fn sample_wheel(cold: f64, hot_actual: Option<f64>) -> WheelMeasurement {
        WheelMeasurement {
            cold_bar: cold,
            hot_target_bar: 1.85,
            hot_actual_bar: hot_actual,
            temp_i: Some(91.0),
            temp_m: Some(86.0),
            temp_o: Some(82.0),
        }
    }

    fn sample_log(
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

    #[test]
    fn test_crud_tyre_set_summary_filtering_and_csv_bom() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let log1 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "Set #A1",
                "冷态初始设置",
            ),
        )
        .expect("save log1");
        assert!(log1.id > 0);

        let log2 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:45",
                "FP1",
                MeasurementStage::HotPitIn,
                "Set #A1",
                "热态进站, 带逗号\"引号\"",
            ),
        )
        .expect("save log2");

        let sets = get_tyre_sets_summary_db(&conn).expect("tyre sets summary");
        assert_eq!(sets.len(), 1);
        assert_eq!(sets[0].set_code, "Set #A1");
        assert_eq!(sets[0].heat_cycles, 1);
        assert_eq!(sets[0].total_logs, 2);
        assert_eq!(sets[0].last_used_date.as_deref(), Some("2026-05-01"));

        let filtered = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("引号".to_string()),
                ..Default::default()
            },
        )
        .expect("query keyword");
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, log2.id);

        let csv_path =
            std::env::temp_dir().join(format!("pitwall_export_test_{}.csv", std::process::id()));
        let count = export_logs_csv_to_path(&conn, &LogQueryFilter::default(), &csv_path)
            .expect("export csv");
        assert_eq!(count, 2);

        let bytes = fs::read(&csv_path).expect("read csv bytes");
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let content = std::str::from_utf8(&bytes[3..]).expect("utf8 csv");
        assert!(content.contains("\"热态进站, 带逗号\"\"引号\"\"\""));
        let _ = fs::remove_file(&csv_path);

        delete_measurement_log_db(&conn, log1.id).expect("delete log1");
        let remaining = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(remaining.len(), 1);
    }

    #[test]
    fn test_csv_export_localized_headers_bom_and_si_units() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "Set #I18N",
                "SI units check",
            ),
        )
        .expect("save log");

        let csv_path = std::env::temp_dir().join(format!(
            "pitwall_export_i18n_test_{}.csv",
            std::process::id()
        ));

        let en_filter = LogQueryFilter {
            locale: Some("en-US".to_string()),
            ..Default::default()
        };
        let count =
            export_logs_csv_to_path(&conn, &en_filter, &csv_path).expect("export en-US csv");
        assert_eq!(count, 1);

        let bytes = fs::read(&csv_path).expect("read en-US csv");
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let content = std::str::from_utf8(&bytes[3..]).expect("utf8 csv");
        let header_line = content.lines().next().expect("header line");
        assert!(header_line.contains("Tyre Set Code"));
        assert!(header_line.contains("Ambient Temp (°C)"));
        assert!(header_line.contains("FL Cold (bar)"));
        assert!(header_line.contains("Notes"));
        assert_eq!(header_line.split(',').count(), 36);

        let lower = content.to_ascii_lowercase();
        assert!(!lower.contains("psi"));
        assert!(!content.contains("°F"));

        for (loc, expected_col) in [
            ("ja-JP", "サーキット"),
            ("de-DE", "Reifensatz-Code"),
            ("zh-CN", "轮胎编号"),
        ] {
            let filter = LogQueryFilter {
                locale: Some(loc.to_string()),
                ..Default::default()
            };
            export_logs_csv_to_path(&conn, &filter, &csv_path).expect("export localized csv");
            let loc_bytes = fs::read(&csv_path).expect("read localized csv");
            assert_eq!(&loc_bytes[..3], &[0xEF, 0xBB, 0xBF]);
            let loc_text = std::str::from_utf8(&loc_bytes[3..]).expect("utf8");
            let loc_header = loc_text.lines().next().expect("header");
            assert!(loc_header.contains(expected_col));
            assert_eq!(loc_header.split(',').count(), 36);
            assert!(!loc_text.to_ascii_lowercase().contains("psi"));
            assert!(!loc_text.contains("°F"));
        }

        let _ = fs::remove_file(&csv_path);
    }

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
            sample_log(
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
        assert_eq!(uv, 1);
        let sets = get_tyre_sets_summary_db(&legacy).unwrap();
        assert_eq!(sets.len(), 1);
        assert_eq!(sets[0].set_code, "LEGACY-01");
        assert_eq!(sets[0].compound, "Legacy Slick");
        assert_eq!(sets[0].total_logs, 1);
    }

    #[test]
    fn test_save_transaction_atomicity_and_compound_backfill() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        conn.execute_batch(
            "CREATE TRIGGER fail_log_insert
             BEFORE INSERT ON measurement_logs
             BEGIN
                 SELECT RAISE(ABORT, 'simulated failure');
             END;",
        )
        .unwrap();

        let res = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-ROLLBACK",
                "",
            ),
        );
        assert!(res.is_err());

        // Savepoint rollback must leave zero orphan rows in tyre_sets
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tyre_sets WHERE set_code = 'SET-ROLLBACK'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);

        conn.execute_batch("DROP TRIGGER fail_log_insert;").unwrap();

        let mut l1 = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::ColdSet,
            "SET-BF",
            "",
        );
        l1.tyre_compound = "   ".to_string();
        save_measurement_log_db(&conn, l1).unwrap();

        let mut l2 = sample_log(
            "2026-05-01",
            "10:00",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-BF",
            "",
        );
        l2.tyre_compound = "Michelin Cup 2 R".to_string();
        save_measurement_log_db(&conn, l2).unwrap();

        let mut l3 = sample_log(
            "2026-05-01",
            "11:00",
            "FP2",
            MeasurementStage::HotPitIn,
            "SET-BF",
            "",
        );
        l3.tyre_compound = "Should Not Overwrite".to_string();
        save_measurement_log_db(&conn, l3).unwrap();

        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(sets[0].compound, "Michelin Cup 2 R");
    }

    #[test]
    fn test_validation_dates_times_bounds_and_nul() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        // Leap year + HH:MM:SS accepted, hot_actual = 0.0 (flat tyre) accepted
        let mut ok_log = sample_log(
            "2024-02-29",
            "09:30:45",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-OK",
            "",
        );
        ok_log.fl.hot_actual_bar = Some(0.0);
        assert!(save_measurement_log_db(&conn, ok_log).is_ok());

        let base = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-V",
            "",
        );

        for bad_date in ["", "2026-13-45", "2026-5-1", "2026-02-29", "not-a-date"] {
            let mut l = base.clone();
            l.log_date = bad_date.to_string();
            assert!(
                save_measurement_log_db(&conn, l).is_err(),
                "date {bad_date} should fail"
            );
        }
        for bad_time in ["", "25:00", "9:30", "12:60", "12:30:99"] {
            let mut l = base.clone();
            l.log_time = bad_time.to_string();
            assert!(
                save_measurement_log_db(&conn, l).is_err(),
                "time {bad_time} should fail"
            );
        }

        let mut bad_nan = base.clone();
        bad_nan.ambient_temp_c = f64::NAN;
        assert!(save_measurement_log_db(&conn, bad_nan).is_err());

        let mut bad_inf = base.clone();
        bad_inf.fr.temp_m = Some(f64::INFINITY);
        assert!(save_measurement_log_db(&conn, bad_inf).is_err());

        for bad_atm in [0.0, -1.0, 1013.0, f64::NEG_INFINITY] {
            let mut l = base.clone();
            l.atm_pressure_bar = bad_atm;
            assert!(save_measurement_log_db(&conn, l).is_err());
        }

        let mut below_abs_zero = base.clone();
        below_abs_zero.track_temp_c = -274.0;
        assert!(save_measurement_log_db(&conn, below_abs_zero).is_err());

        let mut too_hot = base.clone();
        too_hot.fl.temp_i = Some(501.0);
        assert!(save_measurement_log_db(&conn, too_hot).is_err());

        let mut neg_hot = base.clone();
        neg_hot.rl.hot_actual_bar = Some(-0.1);
        assert!(save_measurement_log_db(&conn, neg_hot).is_err());

        let mut over_press = base.clone();
        over_press.rr.cold_bar = 25.0;
        assert!(save_measurement_log_db(&conn, over_press).is_err());

        let mut nul_notes = base.clone();
        nul_notes.notes = "hello\0world".to_string();
        assert!(save_measurement_log_db(&conn, nul_notes).is_err());

        assert!(delete_measurement_log_db(&conn, 0).is_err());
        assert!(delete_measurement_log_db(&conn, -5).is_err());
        assert!(delete_measurement_log_db(&conn, 99999).is_err());
    }

    #[test]
    fn test_query_parameterization_wildcards_unicode_and_sorting() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let sqli = "' OR '1'='1; DROP TABLE measurement_logs; --";
        let mut l1 = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::ColdSet,
            "S1",
            sqli,
        );
        l1.track_name = "Nürburgring 🏎️ 鈴鹿".to_string();
        save_measurement_log_db(&conn, l1).unwrap();

        let l2 = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::HotPitIn,
            "S2",
            "100%_wet\\line",
        );
        save_measurement_log_db(&conn, l2).unwrap();

        let l3 = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::PostBleed,
            "S2",
            "plain note",
        );
        save_measurement_log_db(&conn, l3).unwrap();

        // Empty / whitespace filter returns all in DESC order (date, time, id)
        let all = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("   ".to_string()),
                track_name: Some("".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].stage, MeasurementStage::PostBleed);
        assert_eq!(all[1].stage, MeasurementStage::HotPitIn);
        assert_eq!(all[2].stage, MeasurementStage::ColdSet);

        // SQLi payload is treated literally
        let sqli_res = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some(sqli.to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(sqli_res.len(), 1);
        assert_eq!(sqli_res[0].track_name, "Nürburgring 🏎️ 鈴鹿");

        // Wildcards %, _, \ match only literal characters (note l1's sqli contains '_' in measurement_logs)
        for (wc, expected_count) in [("%", 1), ("_", 2), ("\\", 1), ("100%_wet\\line", 1)] {
            let wc_res = query_measurement_logs_db(
                &conn,
                &LogQueryFilter {
                    keyword: Some(wc.to_string()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(
                wc_res.len(),
                expected_count,
                "wildcard {wc} should only match rows with literal character"
            );
            assert!(
                wc_res.iter().all(|r| r.notes != "plain note"),
                "wildcard {wc} must not match unrelated plain note"
            );
        }

        // Unicode / emoji search
        let uni_res = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("🏎️".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(uni_res.len(), 1);

        // Reversed date range & invalid date string return empty cleanly
        assert!(query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                start_date: Some("2026-06-01".to_string()),
                end_date: Some("2026-05-01".to_string()),
                ..Default::default()
            },
        )
        .unwrap()
        .is_empty());
        assert!(query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                start_date: Some("invalid-date".to_string()),
                ..Default::default()
            },
        )
        .unwrap()
        .is_empty());
    }

    #[test]
    fn test_corrupt_rows_return_err_without_panicking() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        conn.execute(
            "INSERT INTO tyre_sets (set_code, compound, created_date, notes) VALUES ('BAD', 'X', '2026-05-01', '')",
            [],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
            ) VALUES (
                '2026-05-01', '09:00', 'Spa', 'FP1', 'BOGUS_STAGE', 'BAD', 'X',
                20.0, 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, ''
            )",
            [],
        )
        .unwrap();
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default()).is_err());

        conn.execute("DELETE FROM measurement_logs", []).unwrap();
        conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
            ) VALUES (
                '2026-05-01', '09:00', 'Spa', 'FP1', 'COLD_SET', 'BAD', 'X',
                'corrupt-text', 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, ''
            )",
            [],
        )
        .unwrap();
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default()).is_err());
    }

    #[test]
    fn test_heat_cycle_ledger_and_delete_behavior() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let l_cold = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "LEDGER",
                "",
            ),
        )
        .unwrap();
        let l_bleed = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:30",
                "FP1",
                MeasurementStage::PostBleed,
                "LEDGER",
                "",
            ),
        )
        .unwrap();
        let l_hot = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "LEDGER",
                "",
            ),
        )
        .unwrap();

        let s = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(s[0].heat_cycles, 1);
        assert_eq!(s[0].total_logs, 3);
        assert_eq!(s[0].last_used_date.as_deref(), Some("2026-05-01"));

        delete_measurement_log_db(&conn, l_hot.id).unwrap();
        let s = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(s[0].heat_cycles, 0);
        assert_eq!(s[0].total_logs, 2);

        delete_measurement_log_db(&conn, l_cold.id).unwrap();
        delete_measurement_log_db(&conn, l_bleed.id).unwrap();
        let s = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].heat_cycles, 0);
        assert_eq!(s[0].total_logs, 0);
        assert_eq!(s[0].last_used_date, None);
    }

    #[test]
    fn test_csv_formula_injection_rfc4180_numeric_safety_and_4_locale_alignment() {
        let dir = TempDirGuard::new("pitwall_csv_security");
        let csv_path = dir.0.join("export.csv");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let notes_cases = [
            ("=CMD|' /C calc'!A0", "'=CMD|' /C calc'!A0"),
            ("+1+1", "'+1+1"),
            ("-1+1", "'-1+1"),
            ("-0.05", "-0.05"),
            ("+0.05", "+0.05"),
            ("@SUM(1,2)", "'@SUM(1,2)"),
            ("\t=1+1", "'\t=1+1"),
            ("\r=1+1", "'\r=1+1"),
            ("  =1+1", "'  =1+1"),
            ("line1\nline2, \"quoted\"", "line1\nline2, \"quoted\""),
        ];

        for (i, (note, _)) in notes_cases.iter().enumerate() {
            let mut l = sample_log(
                "2026-05-01",
                &format!("09:{i:02}"),
                "FP1",
                MeasurementStage::HotPitIn,
                "SEC",
                note,
            );
            l.ambient_temp_c = -5.5;
            l.track_name = "Nürburgring 🏁 鈴鹿".to_string();
            save_measurement_log_db(&conn, l).unwrap();
        }

        for locale in ["zh-CN", "en-US", "ja-JP", "de-DE"] {
            let count = export_logs_csv_to_path(
                &conn,
                &LogQueryFilter {
                    locale: Some(locale.to_string()),
                    ..Default::default()
                },
                &csv_path,
            )
            .unwrap();
            assert_eq!(count, notes_cases.len());

            let bytes = fs::read(&csv_path).unwrap();
            assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
            let text = std::str::from_utf8(&bytes[3..]).unwrap();
            assert!(text.ends_with("\r\n"));
            assert!(!text.to_ascii_lowercase().contains("psi"));
            assert!(!text.contains("°F"));

            let rows = parse_rfc4180(text);
            assert_eq!(rows.len(), notes_cases.len() + 1);
            assert_eq!(rows[0].len(), 36);
            for (row_idx, row) in rows[1..].iter().enumerate() {
                assert_eq!(row.len(), 36, "locale {locale} row {row_idx} col mismatch");
                assert_eq!(row[8], "-5.5", "numeric negative temp must not be prefixed");
                assert_eq!(row[3], "Nürburgring 🏁 鈴鹿");
            }

            // Query returns DESC by time so reverse to align with notes_cases order
            for (idx, (_, expected)) in notes_cases.iter().enumerate() {
                let row = &rows[rows.len() - 1 - idx];
                assert_eq!(&row[35], expected, "locale {locale} case {idx}");
            }
        }

        // Reject invalid export paths
        assert!(export_logs_csv_to_path(&conn, &LogQueryFilter::default(), Path::new("")).is_err());
        assert!(
            export_logs_csv_to_path(&conn, &LogQueryFilter::default(), Path::new("   ")).is_err()
        );
        assert!(
            export_logs_csv_to_path(&conn, &LogQueryFilter::default(), Path::new("a\0b.csv"))
                .is_err()
        );
        assert!(export_logs_csv_to_path(&conn, &LogQueryFilter::default(), &dir.0).is_err());
        assert!(
            export_logs_csv_to_path(&conn, &LogQueryFilter::default(), &dir.0.join("bad.txt"))
                .is_err()
        );

        // No leftover .tmp files in dir
        let files: Vec<String> = fs::read_dir(&dir.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec!["export.csv".to_string()]);

        // Numeric formatting safety
        assert_eq!(fmt_num(-0.0, 3), "0.000");
        assert_eq!(fmt_num(f64::NAN, 3), "");
        assert_eq!(fmt_num(f64::INFINITY, 1), "");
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

    #[test]
    fn test_update_measurement_log_success_trim_and_validation_bounds() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let saved = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-UP",
                "old",
            ),
        )
        .unwrap();

        let mut updated_input = sample_log(
            "2026-05-02",
            "14:30:15",
            "FP2",
            MeasurementStage::HotPitIn,
            "  SET-UP-NEW  ",
            "updated note",
        );
        updated_input.track_name = "  Spa-Francorchamps  ".to_string();
        updated_input.tyre_compound = "  Michelin Cup 2 R  ".to_string();
        updated_input.ambient_temp_c = 21.5;
        updated_input.track_temp_c = 31.5;
        updated_input.fl.hot_actual_bar = Some(1.90);

        let updated = update_measurement_log_db(&conn, saved.id, updated_input).unwrap();
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.log_date, "2026-05-02");
        assert_eq!(updated.log_time, "14:30:15");
        assert_eq!(updated.track_name, "Spa-Francorchamps");
        assert_eq!(updated.session_name, "FP2");
        assert_eq!(updated.stage, MeasurementStage::HotPitIn);
        assert_eq!(updated.tyre_set_code, "SET-UP-NEW");
        assert_eq!(updated.tyre_compound, "Michelin Cup 2 R");
        assert_eq!(updated.notes, "updated note");
        assert_eq!(updated.fl.hot_actual_bar, Some(1.90));

        let fetched = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(fetched.len(), 1);
        assert_eq!(fetched[0], updated);

        // Auto-registered new tyre set with compound
        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        let new_set = sets.iter().find(|s| s.set_code == "SET-UP-NEW").unwrap();
        assert_eq!(new_set.compound, "Michelin Cup 2 R");
        assert_eq!(new_set.total_logs, 1);

        let base = sample_log(
            "2026-05-02",
            "14:30",
            "FP2",
            MeasurementStage::HotPitIn,
            "SET-UP-NEW",
            "",
        );
        let mut bad_temp = base.clone();
        bad_temp.ambient_temp_c = -300.0;
        assert!(update_measurement_log_db(&conn, saved.id, bad_temp).is_err());
        let mut bad_pressure = base.clone();
        bad_pressure.rr.cold_bar = 25.0;
        assert!(update_measurement_log_db(&conn, saved.id, bad_pressure).is_err());
        let mut bad_tyre_temp = base.clone();
        bad_tyre_temp.fl.temp_i = Some(501.0);
        assert!(update_measurement_log_db(&conn, saved.id, bad_tyre_temp).is_err());
        let mut bad_atm = base.clone();
        bad_atm.atm_pressure_bar = 1013.0;
        assert!(update_measurement_log_db(&conn, saved.id, bad_atm).is_err());
        let mut bad_date = base.clone();
        bad_date.log_date = "2026-02-30".to_string();
        assert!(update_measurement_log_db(&conn, saved.id, bad_date).is_err());
        let mut bad_nul = base.clone();
        bad_nul.notes = "bad\0note".to_string();
        assert!(update_measurement_log_db(&conn, saved.id, bad_nul).is_err());

        // Failed updates leave the persisted row untouched
        let after_fail = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(after_fail[0], updated);

        // Invalid and missing ids rejected without creating orphan tyre sets
        assert!(update_measurement_log_db(&conn, 0, base.clone()).is_err());
        assert!(update_measurement_log_db(&conn, -3, base.clone()).is_err());
        let mut missing = base;
        missing.tyre_set_code = "NO-ORPHAN".to_string();
        assert!(update_measurement_log_db(&conn, 99999, missing).is_err());
        let orphan_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tyre_sets WHERE set_code = 'NO-ORPHAN'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(orphan_count, 0);
    }

    #[test]
    fn test_delete_measurement_logs_batch_atomic_and_validation() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let l1 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-B1",
                "",
            ),
        )
        .unwrap();
        let l2 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-B1",
                "",
            ),
        )
        .unwrap();
        let l3 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "11:00",
                "FP1",
                MeasurementStage::PostBleed,
                "SET-B1",
                "",
            ),
        )
        .unwrap();

        // Empty list is a no-op
        assert_eq!(delete_measurement_logs_batch_db(&conn, &[]).unwrap(), 0);

        // Invalid ids rejected before deleting anything
        assert!(delete_measurement_logs_batch_db(&conn, &[l1.id, 0]).is_err());
        assert!(delete_measurement_logs_batch_db(&conn, &[l1.id, -2]).is_err());
        assert_eq!(
            query_measurement_logs_db(&conn, &LogQueryFilter::default())
                .unwrap()
                .len(),
            3
        );

        // Missing id anywhere in the batch rolls back the whole batch (atomic)
        assert!(delete_measurement_logs_batch_db(&conn, &[l1.id, 99999]).is_err());
        assert_eq!(
            query_measurement_logs_db(&conn, &LogQueryFilter::default())
                .unwrap()
                .len(),
            3
        );

        // Duplicate ids are deduplicated
        assert_eq!(
            delete_measurement_logs_batch_db(&conn, &[l1.id, l1.id]).unwrap(),
            1
        );
        let remaining = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(remaining.len(), 2);

        // Mid-batch SQLite failure rolls back earlier deletions in the same batch
        conn.execute_batch(&format!(
            "CREATE TRIGGER fail_batch_delete BEFORE DELETE ON measurement_logs
             WHEN OLD.id = {}
             BEGIN SELECT RAISE(ABORT, 'simulated batch failure'); END;",
            l3.id
        ))
        .unwrap();
        assert!(delete_measurement_logs_batch_db(&conn, &[l2.id, l3.id]).is_err());
        let after_trigger = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(after_trigger.len(), 2);
        assert!(after_trigger.iter().any(|l| l.id == l2.id));
        assert!(after_trigger.iter().any(|l| l.id == l3.id));

        conn.execute_batch("DROP TRIGGER fail_batch_delete;")
            .unwrap();
        assert_eq!(
            delete_measurement_logs_batch_db(&conn, &[l2.id, l3.id]).unwrap(),
            2
        );
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default())
            .unwrap()
            .is_empty());
    }

    #[test]
    fn test_query_filter_stage_limit_offset_and_serde_defaults() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-Q",
                "",
            ),
        )
        .unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-Q",
                "",
            ),
        )
        .unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "11:00",
                "FP1",
                MeasurementStage::PostBleed,
                "SET-Q",
                "",
            ),
        )
        .unwrap();

        let hot_only = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                stage: Some(MeasurementStage::HotPitIn),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(hot_only.len(), 1);
        assert_eq!(hot_only[0].stage, MeasurementStage::HotPitIn);

        let limited = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                limit: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(limited.len(), 1);
        assert_eq!(limited[0].stage, MeasurementStage::PostBleed);

        let page = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                limit: Some(1),
                offset: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].stage, MeasurementStage::HotPitIn);

        let offset_only = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                offset: Some(2),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(offset_only.len(), 1);
        assert_eq!(offset_only[0].stage, MeasurementStage::ColdSet);

        let zero_limit = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                limit: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(zero_limit.is_empty());

        // Serde accepts optional new fields and defaults them when missing
        let parsed: LogQueryFilter =
            serde_json::from_str(r#"{"stage":"HOT_PIT_IN","limit":2,"offset":1}"#).unwrap();
        assert_eq!(parsed.stage, Some(MeasurementStage::HotPitIn));
        assert_eq!(parsed.limit, Some(2));
        assert_eq!(parsed.offset, Some(1));
        let legacy: LogQueryFilter = serde_json::from_str("{}").unwrap();
        assert!(legacy.stage.is_none());
        assert!(legacy.limit.is_none());
        assert!(legacy.offset.is_none());
    }

    #[test]
    fn test_update_tyre_set_cascades_logs_and_validates() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-OLD",
                "",
            ),
        )
        .unwrap();
        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        let id = sets[0].id;

        let updated = update_tyre_set_db(
            &conn,
            id,
            "  SET-NEW  ",
            "  New Compound  ",
            "  new notes  ",
        )
        .unwrap();
        assert_eq!(updated.id, id);
        assert_eq!(updated.set_code, "SET-NEW");
        assert_eq!(updated.compound, "New Compound");
        assert_eq!(updated.notes, "new notes");
        assert_eq!(updated.total_logs, 1);
        assert_eq!(updated.heat_cycles, 0);

        // FK ON UPDATE CASCADE keeps measurement_logs in sync
        let logs = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].tyre_set_code, "SET-NEW");
        let summaries = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].set_code, "SET-NEW");

        // Duplicate set code rejected
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-OTHER",
                "",
            ),
        )
        .unwrap();
        assert!(update_tyre_set_db(&conn, id, "SET-OTHER", "X", "").is_err());

        // Validation errors
        assert!(update_tyre_set_db(&conn, 0, "SET-X", "X", "").is_err());
        assert!(update_tyre_set_db(&conn, -1, "SET-X", "X", "").is_err());
        assert!(update_tyre_set_db(&conn, 99999, "SET-X", "X", "").is_err());
        assert!(update_tyre_set_db(&conn, id, "   ", "X", "").is_err());
        assert!(update_tyre_set_db(&conn, id, "SET\0BAD", "X", "").is_err());
        assert!(update_tyre_set_db(&conn, id, "SET-X", "C\0BAD", "").is_err());
        assert!(update_tyre_set_db(&conn, id, "SET-X", "X", "N\0BAD").is_err());

        let after_fail = get_tyre_sets_summary_db(&conn).unwrap();
        assert!(after_fail.iter().any(|s| s.set_code == "SET-NEW"));
        assert!(!after_fail.iter().any(|s| s.set_code == "SET-X"));
    }

    #[test]
    fn test_delete_tyre_set_empty_only_and_force_cascade() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-FULL",
                "",
            ),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO tyre_sets (set_code, compound, created_date, notes) VALUES ('SET-EMPTY', 'Comp', '2026-05-01', '')",
            [],
        )
        .unwrap();

        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        let full_id = sets.iter().find(|s| s.set_code == "SET-FULL").unwrap().id;
        let empty_id = sets.iter().find(|s| s.set_code == "SET-EMPTY").unwrap().id;

        // Non-empty set without force is rejected and data stays intact
        assert!(delete_tyre_set_db(&conn, full_id, false).is_err());
        assert_eq!(get_tyre_sets_summary_db(&conn).unwrap().len(), 2);
        assert_eq!(
            query_measurement_logs_db(&conn, &LogQueryFilter::default())
                .unwrap()
                .len(),
            1
        );

        // Empty set deletes without force
        delete_tyre_set_db(&conn, empty_id, false).unwrap();
        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(sets.len(), 1);
        assert_eq!(sets[0].set_code, "SET-FULL");

        // Forced delete removes related logs and the set atomically
        delete_tyre_set_db(&conn, full_id, true).unwrap();
        assert!(get_tyre_sets_summary_db(&conn).unwrap().is_empty());
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default())
            .unwrap()
            .is_empty());

        // Validation errors
        assert!(delete_tyre_set_db(&conn, 0, false).is_err());
        assert!(delete_tyre_set_db(&conn, -1, true).is_err());
        assert!(delete_tyre_set_db(&conn, 99999, true).is_err());

        // Forced delete rollback on mid-transaction failure
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-RB",
                "",
            ),
        )
        .unwrap();
        let rb_id = get_tyre_sets_summary_db(&conn).unwrap()[0].id;
        conn.execute_batch(
            "CREATE TRIGGER fail_force_delete BEFORE DELETE ON tyre_sets
             BEGIN SELECT RAISE(ABORT, 'simulated force failure'); END;",
        )
        .unwrap();
        assert!(delete_tyre_set_db(&conn, rb_id, true).is_err());
        assert_eq!(
            query_measurement_logs_db(&conn, &LogQueryFilter::default())
                .unwrap()
                .len(),
            1,
            "log deletion must roll back when set deletion fails"
        );
        assert_eq!(get_tyre_sets_summary_db(&conn).unwrap().len(), 1);
        conn.execute_batch("DROP TRIGGER fail_force_delete;")
            .unwrap();
        delete_tyre_set_db(&conn, rb_id, true).unwrap();
        assert!(get_tyre_sets_summary_db(&conn).unwrap().is_empty());
    }

    #[test]
    fn test_backup_database_validation_and_snapshot() {
        let dir = TempDirGuard::new("pitwall_db_backup");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-BK",
                "backup",
            ),
        )
        .unwrap();

        // Invalid paths rejected
        assert!(backup_database_to_path(&conn, Path::new("")).is_err());
        assert!(backup_database_to_path(&conn, Path::new("   ")).is_err());
        assert!(backup_database_to_path(&conn, Path::new("bad\0name.db")).is_err());
        assert!(backup_database_to_path(&conn, &dir.0).is_err());
        assert!(backup_database_to_path(&conn, &dir.0.join("backup.txt")).is_err());
        assert!(backup_database_to_path(&conn, &dir.0.join("backup.sqlite")).is_err());

        // Valid backup creates a standalone readable SQLite database
        let backup_path = dir.0.join("nested").join("pitwall_backup.db");
        backup_database_to_path(&conn, &backup_path).unwrap();
        assert!(backup_path.is_file());

        let restored = Connection::open(&backup_path).unwrap();
        let count: i64 = restored
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let set_code: String = restored
            .query_row("SELECT set_code FROM tyre_sets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(set_code, "SET-BK");
        drop(restored);

        // Overwrite existing backup atomically and leave no temp files behind
        backup_database_to_path(&conn, &backup_path).unwrap();
        let entries: Vec<String> = fs::read_dir(backup_path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["pitwall_backup.db".to_string()]);
    }

    #[test]
    fn test_restore_database_rejects_corrupt_and_restores_valid_backup() {
        let dir = TempDirGuard::new("pitwall_restore_db");
        let db_path = dir.0.join("pitwall_telemetry.db");
        let backup_path = dir.0.join("valid_backup.db");
        let pre_restore_path = dir.0.join("pitwall_telemetry.pre-restore.bak");

        let conn = Connection::open(&db_path).unwrap();
        init_db(&conn).unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-A",
                "keep",
            ),
        )
        .unwrap();
        backup_database_to_path(&conn, &backup_path).unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-02",
                "10:00",
                "FP2",
                MeasurementStage::HotPitIn,
                "SET-B",
                "later",
            ),
        )
        .unwrap();
        let slot = Mutex::new(conn);

        let corrupt_path = dir.0.join("corrupt.db");
        fs::write(&corrupt_path, b"this is not a sqlite database").unwrap();
        assert!(
            restore_database_with_paths(&slot, &db_path, &corrupt_path, &pre_restore_path).is_err()
        );

        let empty_path = dir.0.join("empty.db");
        fs::write(&empty_path, b"").unwrap();
        assert!(
            restore_database_with_paths(&slot, &db_path, &empty_path, &pre_restore_path).is_err()
        );

        let truncated_path = dir.0.join("truncated.db");
        fs::write(&truncated_path, b"SQLite format 3\0garbage-not-a-real-db").unwrap();
        assert!(
            restore_database_with_paths(&slot, &db_path, &truncated_path, &pre_restore_path)
                .is_err()
        );

        let missing_tables_path = dir.0.join("missing_tables.db");
        {
            let other = Connection::open(&missing_tables_path).unwrap();
            other
                .execute_batch("CREATE TABLE only_one (id INTEGER PRIMARY KEY);")
                .unwrap();
        }
        assert!(restore_database_with_paths(
            &slot,
            &db_path,
            &missing_tables_path,
            &pre_restore_path
        )
        .is_err());

        // Current database stays untouched after rejected restores
        {
            let guard = slot.lock().unwrap();
            let logs = query_measurement_logs_db(&guard, &LogQueryFilter::default()).unwrap();
            assert_eq!(logs.len(), 2);
        }

        // Valid restore succeeds and snapshots the previous state first
        restore_database_with_paths(&slot, &db_path, &backup_path, &pre_restore_path).unwrap();
        {
            let guard = slot.lock().unwrap();
            let logs = query_measurement_logs_db(&guard, &LogQueryFilter::default()).unwrap();
            assert_eq!(logs.len(), 1);
            assert_eq!(logs[0].tyre_set_code, "SET-A");
            assert_eq!(logs[0].notes, "keep");
        }

        let pre_restore = Connection::open(&pre_restore_path).unwrap();
        let pre_count: i64 = pre_restore
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pre_count, 2);
        drop(pre_restore);

        // Restored data is persisted on disk, not only in the live connection
        let reopened = Connection::open(&db_path).unwrap();
        let persisted: i64 = reopened
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(persisted, 1);
    }

    fn test_csv_row(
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

    #[test]
    fn test_import_logs_csv_four_locales_bom_formula_and_roundtrip() {
        let dir = TempDirGuard::new("pitwall_csv_import_roundtrip");
        let source = Connection::open_in_memory().unwrap();
        init_db(&source).unwrap();

        let mut tricky = sample_log(
            "2026-05-01",
            "09:30:15",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-IMP",
            "=CMD|' /C calc'!A0",
        );
        tricky.track_name = "Nürburgring 🏁 鈴鹿".to_string();
        tricky.tyre_compound = "+1+1".to_string();
        tricky.ambient_temp_c = -5.5;
        tricky.fl.hot_actual_bar = None;
        tricky.fr.temp_i = None;
        save_measurement_log_db(&source, tricky).unwrap();

        let mut second = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::PostBleed,
            "SET-IMP2",
            "line1\nline2, \"quoted\"",
        );
        second.ambient_temp_c = 21.5;
        save_measurement_log_db(&source, second).unwrap();

        for locale in ["zh-CN", "en-US", "ja-JP", "de-DE"] {
            let csv_path = dir.0.join(format!("export_{locale}.csv"));
            export_logs_csv_to_path(
                &source,
                &LogQueryFilter {
                    locale: Some(locale.to_string()),
                    ..Default::default()
                },
                &csv_path,
            )
            .unwrap();
            let bytes = fs::read(&csv_path).unwrap();
            assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);

            let target = Connection::open_in_memory().unwrap();
            init_db(&target).unwrap();
            let result = import_logs_csv_from_path(&target, &csv_path).unwrap();
            assert_eq!(result.imported, 2, "locale {locale}");
            assert_eq!(result.skipped, 0, "locale {locale}");
            assert_eq!(
                result.failed, 0,
                "locale {locale} errors: {:?}",
                result.errors
            );
            assert!(result.errors.is_empty());

            let logs = query_measurement_logs_db(&target, &LogQueryFilter::default()).unwrap();
            assert_eq!(logs.len(), 2);
            let imported_second = logs.iter().find(|l| l.tyre_set_code == "SET-IMP2").unwrap();
            assert_eq!(imported_second.notes, "line1\nline2, \"quoted\"");
            assert_eq!(imported_second.ambient_temp_c, 21.5);
            let imported_first = logs.iter().find(|l| l.tyre_set_code == "SET-IMP").unwrap();
            assert_eq!(imported_first.notes, "=CMD|' /C calc'!A0");
            assert_eq!(imported_first.tyre_compound, "+1+1");
            assert_eq!(imported_first.track_name, "Nürburgring 🏁 鈴鹿");
            assert_eq!(imported_first.ambient_temp_c, -5.5);
            assert_eq!(imported_first.fl.hot_actual_bar, None);
            assert_eq!(imported_first.fr.temp_i, None);
            assert_eq!(imported_first.stage, MeasurementStage::HotPitIn);

            // Re-importing the same file skips every existing row
            let again = import_logs_csv_from_path(&target, &csv_path).unwrap();
            assert_eq!(again.imported, 0);
            assert_eq!(again.skipped, 2);
            assert_eq!(again.failed, 0);
        }
    }

    #[test]
    fn test_import_logs_csv_malformed_rows_dedup_and_error_cap() {
        let dir = TempDirGuard::new("pitwall_csv_import_malformed");
        let csv_path = dir.0.join("mixed.csv");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let mut lines = vec![CsvLocale::EnUs.csv_headers().join(",")];
        lines.push(test_csv_row(
            "2026-05-01",
            "09:00",
            "Spa",
            "FP1",
            "COLD_SET",
            "SET-1",
            "'=1+1",
        ));
        lines.push(test_csv_row(
            "2026-05-01",
            "09:00",
            "Spa",
            "FP1",
            "COLD_SET",
            "SET-1",
            "duplicate",
        ));
        lines.push("1,2,3".to_string());
        lines.push(test_csv_row(
            "2026-05-01",
            "09:10",
            "Spa",
            "FP1",
            "INVALID_STAGE",
            "SET-2",
            "x",
        ));
        lines.push(test_csv_row(
            "2026-13-99",
            "09:20",
            "Spa",
            "FP1",
            "COLD_SET",
            "SET-2",
            "x",
        ));
        lines.push(
            test_csv_row(
                "2026-05-01",
                "09:30",
                "Spa",
                "FP1",
                "COLD_SET",
                "SET-2",
                "x",
            )
            .replace("24.0", "not-a-number"),
        );
        lines.push(String::new());
        for i in 0..25 {
            lines.push(
                test_csv_row(
                    "2026-05-03",
                    &format!("10:{i:02}"),
                    "Spa",
                    "FP1",
                    "COLD_SET",
                    "SET-ERR",
                    "x",
                )
                .replace("24.0", "bad"),
            );
        }
        fs::write(&csv_path, lines.join("\r\n")).unwrap();

        let result = import_logs_csv_from_path(&conn, &csv_path).unwrap();
        assert_eq!(result.imported, 1);
        assert_eq!(result.skipped, 1);
        assert_eq!(result.failed, 4 + 25);
        assert_eq!(result.errors.len(), 20);
        assert!(result.errors.iter().any(|e| e.contains("第 4 行")));
        assert!(result.errors.iter().all(|e| e.contains("第 ")));

        let logs = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].notes, "=1+1");
        assert_eq!(logs[0].tyre_set_code, "SET-1");

        // Unknown headers are rejected at file level
        let bad_header_path = dir.0.join("bad_header.csv");
        fs::write(&bad_header_path, "a,b,c\r\n1,2,3\r\n").unwrap();
        assert!(import_logs_csv_from_path(&conn, &bad_header_path).is_err());

        // Missing path is rejected
        assert!(import_logs_csv_from_path(&conn, &dir.0.join("missing.csv")).is_err());
    }

    #[test]
    fn test_query_measurement_logs_paged_and_filter_options() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let entries = [
            (
                "2026-05-01",
                "09:00",
                "上海国际赛车场",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-A",
            ),
            (
                "2026-05-01",
                "10:00",
                "上海国际赛车场",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-A",
            ),
            (
                "2026-05-01",
                "11:00",
                "上海国际赛车场",
                "FP2",
                MeasurementStage::HotPitIn,
                "SET-A",
            ),
            (
                "2026-05-02",
                "09:00",
                "Monza",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-B",
            ),
            (
                "2026-05-02",
                "10:00",
                "Spa",
                "FP3",
                MeasurementStage::PostBleed,
                "SET-C",
            ),
        ];
        for (date, time, track, session, stage, set_code) in entries {
            let mut log = sample_log(date, time, session, stage, set_code, "");
            log.track_name = track.to_string();
            save_measurement_log_db(&conn, log).unwrap();
        }

        let empty_conn = Connection::open_in_memory().unwrap();
        init_db(&empty_conn).unwrap();
        let empty_options = list_log_filter_options_db(&empty_conn).unwrap();
        assert!(empty_options.tracks.is_empty() && empty_options.sessions.is_empty());
        assert!(empty_options.tyre_set_codes.is_empty());

        let first_filter = LogQueryFilter {
            limit: Some(2),
            offset: Some(0),
            ..Default::default()
        };
        let first_page = query_measurement_logs_paged_db(&conn, &first_filter).unwrap();
        assert_eq!(first_page.total, 5);
        assert_eq!(first_page.items.len(), 2);
        assert_eq!(
            first_page.items,
            query_measurement_logs_db(&conn, &first_filter).unwrap()
        );

        let second_page = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(2),
                offset: Some(2),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(second_page.total, 5);
        assert_eq!(second_page.items.len(), 2);
        assert_ne!(first_page.items, second_page.items);

        let last_page = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(2),
                offset: Some(4),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(last_page.total, 5);
        assert_eq!(last_page.items.len(), 1);

        let beyond = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(2),
                offset: Some(50),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(beyond.total, 5);
        assert!(beyond.items.is_empty());

        let filtered_filter = LogQueryFilter {
            track_name: Some("上海国际赛车场".to_string()),
            stage: Some(MeasurementStage::HotPitIn),
            limit: Some(1),
            ..Default::default()
        };
        let filtered = query_measurement_logs_paged_db(&conn, &filtered_filter).unwrap();
        assert_eq!(filtered.total, 2);
        assert_eq!(filtered.items.len(), 1);
        assert_eq!(filtered.items[0].stage, MeasurementStage::HotPitIn);
        assert_eq!(
            query_measurement_logs_db(
                &conn,
                &LogQueryFilter {
                    track_name: Some("上海国际赛车场".to_string()),
                    stage: Some(MeasurementStage::HotPitIn),
                    ..Default::default()
                }
            )
            .unwrap()
            .len(),
            2
        );

        let keyword_paged = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("Monza".to_string()),
                limit: Some(10),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(keyword_paged.total, 1);
        assert_eq!(keyword_paged.items.len(), 1);

        let zero_limit = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(zero_limit.total, 5);
        assert!(zero_limit.items.is_empty());

        let options = list_log_filter_options_db(&conn).unwrap();
        let mut expected_tracks = vec![
            "Monza".to_string(),
            "Spa".to_string(),
            "上海国际赛车场".to_string(),
        ];
        expected_tracks.sort();
        assert_eq!(options.tracks, expected_tracks);
        let mut expected_sessions = vec!["FP1".to_string(), "FP2".to_string(), "FP3".to_string()];
        expected_sessions.sort();
        assert_eq!(options.sessions, expected_sessions);
        assert_eq!(
            options.tyre_set_codes,
            vec![
                "SET-A".to_string(),
                "SET-B".to_string(),
                "SET-C".to_string()
            ]
        );
    }
}
