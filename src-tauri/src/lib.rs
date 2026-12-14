pub mod analytics;
pub mod db;
pub mod physics;
pub mod presets;
pub mod report;
pub mod storage;

use std::path::PathBuf;
use std::sync::Mutex;

use rusqlite::Connection;
use tauri::Manager;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub db_path: PathBuf,
    pub state_path: PathBuf,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
            std::fs::create_dir_all(&app_dir)?;

            let db_path = app_dir.join("pitwall_telemetry.db");
            let state_path = app_dir.join("workbench_state.json");

            let conn = Connection::open(&db_path)?;
            db::init_db(&conn).map_err(std::io::Error::other)?;

            app.manage(AppState {
                db: Mutex::new(conn),
                db_path,
                state_path,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            physics::calc_ideal_gas,
            physics::calc_four_wheel_ideal_gas,
            physics::calc_trial_correction,
            physics::calc_temp_compensation,
            physics::calc_omi_diagnosis,
            presets::list_tyre_presets,
            presets::upsert_custom_tyre_preset,
            presets::delete_custom_tyre_preset,
            storage::load_workbench_state,
            storage::save_workbench_state,
            storage::get_db_info,
            db::save_measurement_log,
            db::query_measurement_logs,
            db::delete_measurement_log,
            db::get_tyre_sets_summary,
            db::export_logs_csv,
            analytics::get_tyre_set_trend_report,
            analytics::seed_demo_trend_logs,
            report::preview_event_report,
            report::export_event_report_html,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
