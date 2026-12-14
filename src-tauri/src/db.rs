use std::fs;
use std::path::Path;

use rusqlite::{params, params_from_iter, types::Value, Connection, Row};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::presets::seed_builtin_presets;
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
            notes TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_logs_date_time ON measurement_logs(log_date, log_time);
        CREATE INDEX IF NOT EXISTS idx_logs_tyre_set ON measurement_logs(tyre_set_code);
        CREATE INDEX IF NOT EXISTS idx_logs_track ON measurement_logs(track_name);
        ",
    )
    .map_err(|e| format!("初始化 SQLite 表结构失败: {e}"))?;

    seed_builtin_presets(conn)?;
    Ok(())
}

fn validate_wheel_measurement(label: &str, w: &WheelMeasurement) -> Result<(), String> {
    if !w.cold_bar.is_finite() || !w.hot_target_bar.is_finite() {
        return Err(format!("{label} 冷态或目标热态胎压包含无效数字"));
    }
    if w.cold_bar <= 0.0 || w.hot_target_bar <= 0.0 {
        return Err(format!("{label} 冷态和目标热态胎压必须大于 0 bar"));
    }
    if let Some(v) = w.hot_actual_bar {
        if !v.is_finite() {
            return Err(format!("{label} 实际热胎压包含无效数字"));
        }
    }
    for (name, opt) in [("内温", w.temp_i), ("中温", w.temp_m), ("外温", w.temp_o)] {
        if let Some(v) = opt {
            if !v.is_finite() {
                return Err(format!("{label} {name} 包含无效数字"));
            }
        }
    }
    Ok(())
}

fn validate_new_log(log: &NewMeasurementLog) -> Result<(), String> {
    if log.log_date.trim().is_empty() {
        return Err("测量日期不能为空".to_string());
    }
    if log.log_time.trim().is_empty() {
        return Err("测量时间不能为空".to_string());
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
    if log.atm_pressure_bar <= 0.0 {
        return Err("当地大气压必须大于 0 bar".to_string());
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

    conn.execute(
        "INSERT OR IGNORE INTO tyre_sets (set_code, compound, created_date, notes)
         VALUES (?1, ?2, ?3, '')",
        params![log.tyre_set_code, log.tyre_compound, log.log_date],
    )
    .map_err(|e| format!("自动登记轮胎编号失败: {e}"))?;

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

    let id = conn.last_insert_rowid();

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

pub fn query_measurement_logs_db(
    conn: &Connection,
    filter: &LogQueryFilter,
) -> Result<Vec<MeasurementLog>, String> {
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

    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };

    let sql = format!(
        "SELECT {LOG_SELECT_COLUMNS} FROM measurement_logs {where_clause} ORDER BY log_date DESC, log_time DESC, id DESC"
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

pub fn delete_measurement_log_db(conn: &Connection, id: i64) -> Result<(), String> {
    let affected = conn
        .execute("DELETE FROM measurement_logs WHERE id = ?1", params![id])
        .map_err(|e| format!("删除测量记录失败: {e}"))?;
    if affected == 0 {
        return Err(format!("未找到 ID 为 {id} 的测量记录"));
    }
    Ok(())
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

fn csv_escape(field: &str) -> String {
    if field.contains(',') || field.contains('"') || field.contains('\n') || field.contains('\r') {
        let escaped = field.replace('"', "\"\"");
        format!("\"{escaped}\"")
    } else {
        field.to_string()
    }
}

fn fmt_opt_num(v: Option<f64>, decimals: usize) -> String {
    match v {
        Some(n) => format!("{n:.decimals$}"),
        None => String::new(),
    }
}

fn push_wheel_csv_cells(cells: &mut Vec<String>, w: &WheelMeasurement) {
    cells.push(format!("{:.3}", w.cold_bar));
    cells.push(format!("{:.3}", w.hot_target_bar));
    cells.push(fmt_opt_num(w.hot_actual_bar, 3));
    cells.push(fmt_opt_num(w.temp_i, 1));
    cells.push(fmt_opt_num(w.temp_m, 1));
    cells.push(fmt_opt_num(w.temp_o, 1));
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CsvLocale {
    ZhCn,
    EnUs,
    JaJp,
    DeDe,
}

impl CsvLocale {
    fn from_opt(locale: Option<&str>) -> Self {
        let lower = locale.unwrap_or("").trim().to_ascii_lowercase();
        if lower.starts_with("en") {
            Self::EnUs
        } else if lower.starts_with("ja") {
            Self::JaJp
        } else if lower.starts_with("de") {
            Self::DeDe
        } else {
            Self::ZhCn
        }
    }

    fn headers(self) -> Vec<String> {
        let mut h: Vec<String> = match self {
            Self::ZhCn => vec![
                "ID",
                "日期",
                "时间",
                "赛道",
                "节次",
                "阶段",
                "轮胎编号",
                "轮胎配方",
                "环境温度(°C)",
                "赛道温度(°C)",
                "大气压(bar)",
            ],
            Self::EnUs => vec![
                "ID",
                "Date",
                "Time",
                "Track",
                "Session",
                "Stage",
                "Tyre Set Code",
                "Compound",
                "Ambient Temp (°C)",
                "Track Temp (°C)",
                "Atm Pressure (bar)",
            ],
            Self::JaJp => vec![
                "ID",
                "日付",
                "時刻",
                "サーキット",
                "セッション",
                "ステージ",
                "タイヤセット番号",
                "コンパウンド",
                "外気温(°C)",
                "路面温度(°C)",
                "大気圧(bar)",
            ],
            Self::DeDe => vec![
                "ID",
                "Datum",
                "Uhrzeit",
                "Strecke",
                "Session",
                "Phase",
                "Reifensatz-Code",
                "Mischung",
                "Umgebungstemp. (°C)",
                "Streckentemp. (°C)",
                "Luftdruck (bar)",
            ],
        }
        .into_iter()
        .map(str::to_string)
        .collect();

        for wheel in ["FL", "FR", "RL", "RR"] {
            match self {
                Self::ZhCn => {
                    h.push(format!("{wheel}冷压(bar)"));
                    h.push(format!("{wheel}目标热压(bar)"));
                    h.push(format!("{wheel}实际热压(bar)"));
                    h.push(format!("{wheel}内温(°C)"));
                    h.push(format!("{wheel}中温(°C)"));
                    h.push(format!("{wheel}外温(°C)"));
                }
                Self::EnUs => {
                    h.push(format!("{wheel} Cold (bar)"));
                    h.push(format!("{wheel} Hot Target (bar)"));
                    h.push(format!("{wheel} Hot Actual (bar)"));
                    h.push(format!("{wheel} Temp I (°C)"));
                    h.push(format!("{wheel} Temp M (°C)"));
                    h.push(format!("{wheel} Temp O (°C)"));
                }
                Self::JaJp => {
                    h.push(format!("{wheel}冷間圧(bar)"));
                    h.push(format!("{wheel}目標温間圧(bar)"));
                    h.push(format!("{wheel}実測温間圧(bar)"));
                    h.push(format!("{wheel}内温(°C)"));
                    h.push(format!("{wheel}中温(°C)"));
                    h.push(format!("{wheel}外温(°C)"));
                }
                Self::DeDe => {
                    h.push(format!("{wheel} Kalt (bar)"));
                    h.push(format!("{wheel} Ziel Heiß (bar)"));
                    h.push(format!("{wheel} Ist Heiß (bar)"));
                    h.push(format!("{wheel} Temp I (°C)"));
                    h.push(format!("{wheel} Temp M (°C)"));
                    h.push(format!("{wheel} Temp O (°C)"));
                }
            }
        }

        h.push(
            match self {
                Self::ZhCn => "备注",
                Self::EnUs => "Notes",
                Self::JaJp => "備考",
                Self::DeDe => "Notizen",
            }
            .to_string(),
        );
        h
    }
}

pub fn export_logs_csv_to_path(
    conn: &Connection,
    filter: &LogQueryFilter,
    file_path: &Path,
) -> Result<usize, String> {
    let logs = query_measurement_logs_db(conn, filter)?;
    let locale = CsvLocale::from_opt(filter.locale.as_deref());

    let mut out = String::from("\u{FEFF}");
    let headers = locale.headers();
    out.push_str(&headers.join(","));
    out.push_str("\r\n");

    for log in &logs {
        let mut cells: Vec<String> = Vec::with_capacity(36);
        cells.push(log.id.to_string());
        cells.push(csv_escape(&log.log_date));
        cells.push(csv_escape(&log.log_time));
        cells.push(csv_escape(&log.track_name));
        cells.push(csv_escape(&log.session_name));
        cells.push(csv_escape(log.stage.as_str()));
        cells.push(csv_escape(&log.tyre_set_code));
        cells.push(csv_escape(&log.tyre_compound));
        cells.push(format!("{:.1}", log.ambient_temp_c));
        cells.push(format!("{:.1}", log.track_temp_c));
        cells.push(format!("{:.3}", log.atm_pressure_bar));
        push_wheel_csv_cells(&mut cells, &log.fl);
        push_wheel_csv_cells(&mut cells, &log.fr);
        push_wheel_csv_cells(&mut cells, &log.rl);
        push_wheel_csv_cells(&mut cells, &log.rr);
        cells.push(csv_escape(&log.notes));
        out.push_str(&cells.join(","));
        out.push_str("\r\n");
    }

    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建 CSV 导出目录失败: {e}"))?;
        }
    }
    fs::write(file_path, out.as_bytes()).map_err(|e| format!("写入 CSV 文件失败: {e}"))?;

    Ok(logs.len())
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
pub fn delete_measurement_log(app_state: State<'_, AppState>, id: i64) -> Result<(), String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    delete_measurement_log_db(&conn, id)
}

#[tauri::command]
pub fn get_tyre_sets_summary(app_state: State<'_, AppState>) -> Result<Vec<TyreSetSummary>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    get_tyre_sets_summary_db(&conn)
}

#[tauri::command]
pub fn export_logs_csv(
    app_state: State<'_, AppState>,
    filter: LogQueryFilter,
    file_path: String,
) -> Result<usize, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    export_logs_csv_to_path(&conn, &filter, Path::new(&file_path))
}

#[cfg(test)]
mod tests {
    use super::*;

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

        let csv_path = std::env::temp_dir()
            .join(format!("pitwall_export_i18n_test_{}.csv", std::process::id()));

        let en_filter = LogQueryFilter {
            locale: Some("en-US".to_string()),
            ..Default::default()
        };
        let count = export_logs_csv_to_path(&conn, &en_filter, &csv_path).expect("export en-US csv");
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
}
