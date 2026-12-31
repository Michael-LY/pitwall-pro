mod demo;
mod trend;

use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::validate_csv_export_path;
use crate::storage::atomic_write_bytes;
use crate::AppState;

pub use demo::{seed_demo_trend_logs_db, seed_demo_trend_logs_db_with_locale};
pub use trend::{
    build_trend_report_from_logs, build_trend_report_from_logs_with_preset,
    get_tyre_set_trend_report_db,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrendWheelPoint {
    pub cold_bar: f64,
    pub hot_target_bar: f64,
    pub hot_actual_bar: f64,
    pub delta_p_bar: f64,
    pub avg_tyre_temp_c: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrendNode {
    pub index: usize,
    pub heat_cycle_label: String,
    pub log_date: String,
    pub log_time: String,
    pub track_name: String,
    pub session_name: String,
    pub ambient_temp_c: f64,
    pub track_temp_c: f64,
    pub atm_pressure_bar: f64,
    pub fl: TrendWheelPoint,
    pub fr: TrendWheelPoint,
    pub rl: TrendWheelPoint,
    pub rr: TrendWheelPoint,
    pub avg: TrendWheelPoint,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TyreSetTrendReport {
    pub tyre_set_code: String,
    pub tyre_compound: String,
    pub total_heat_cycles: usize,
    pub avg_delta_p_bar: f64,
    pub window_hit_rate_pct: f64,
    pub slope_bar_per_c: Option<f64>,
    #[serde(rename = "slopePer10CBar")]
    pub slope_per_10c_bar: Option<f64>,
    pub r_squared: Option<f64>,
    pub track_temp_slope_bar_per_c: Option<f64>,
    pub nodes: Vec<TrendNode>,
}

#[tauri::command]
pub fn get_tyre_set_trend_report(
    app_state: State<'_, AppState>,
    tyre_set_code: String,
    track_name: Option<String>,
) -> Result<TyreSetTrendReport, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    get_tyre_set_trend_report_db(&conn, &tyre_set_code, track_name.as_deref())
}

#[tauri::command]
pub fn seed_demo_trend_logs(
    app_state: State<'_, AppState>,
    tyre_set_code: String,
    locale: Option<String>,
) -> Result<usize, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    seed_demo_trend_logs_db_with_locale(&conn, &tyre_set_code, locale.as_deref())
}

#[tauri::command]
pub async fn export_trend_csv(
    app_state: State<'_, AppState>,
    file_path: String,
    tyre_set_code: String,
    track_name: Option<String>,
    locale: Option<String>,
) -> Result<usize, String> {
    let db = Arc::clone(&app_state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(file_path);
        validate_csv_export_path(&path)?;
        let (report, preset_window) = {
            let conn = db.lock().map_err(|e| format!("获取数据库锁失败: {e}"))?;
            let data = trend::query_trend_csv_source(&conn, &tyre_set_code, track_name.as_deref())?;
            drop(conn);
            data
        };
        let out = trend::render_trend_csv(&report, preset_window, locale.as_deref());
        atomic_write_bytes(&path, out.as_bytes())?;
        Ok(report.nodes.len())
    })
    .await
    .map_err(|e| format!("趋势 CSV 导出任务失败: {e}"))?
}
