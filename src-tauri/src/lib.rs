pub mod analytics;
pub mod common;
pub mod db;
pub mod physics;
pub mod presets;
pub mod report;
pub mod storage;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use rusqlite::Connection;
use tauri::Manager;

pub struct AppState {
    pub db: Arc<Mutex<Connection>>,
    pub db_path: PathBuf,
    pub state_path: PathBuf,
    pub state_lock: Mutex<()>,
}

/// Explicit cdylib export anchor. With an empty export list GNU ld on
/// `windows-gnu` auto-exports every linked symbol (~95k for a Tauri app),
/// which exceeds the 65535 export-ordinal limit on newer binutils.
#[no_mangle]
pub extern "C" fn pitwall_pro_export_anchor() {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup_log_dir: Arc<Mutex<Option<PathBuf>>> = Arc::new(Mutex::new(None));
    let setup_log_dir = Arc::clone(&startup_log_dir);
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let app_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
            if let Ok(mut guard) = setup_log_dir.lock() {
                *guard = Some(app_dir.clone());
            }
            std::fs::create_dir_all(&app_dir).map_err(|e| {
                std::io::Error::other(format!("无法创建应用数据目录 ({}): {e}", app_dir.display()))
            })?;

            let db_path = app_dir.join("pitwall_telemetry.db");
            let state_path = app_dir.join("workbench_state.json");

            let conn = match Connection::open(&db_path) {
                Ok(conn) => conn,
                Err(e) => {
                    let message = format!("无法打开 SQLite 数据库 ({}): {e}", db_path.display());
                    storage::append_log(&app_dir, "ERROR", &message);
                    return Err(std::io::Error::other(message).into());
                }
            };
            if let Err(e) = db::init_db(&conn) {
                storage::append_log(&app_dir, "ERROR", &format!("数据库初始化失败: {e}"));
                return Err(std::io::Error::other(e).into());
            }
            db::run_startup_health_check(&conn, &app_dir);

            app.manage(AppState {
                db: Arc::new(Mutex::new(conn)),
                db_path,
                state_path,
                state_lock: Mutex::new(()),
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
            presets::export_custom_presets_json,
            presets::import_custom_presets_json,
            storage::load_workbench_state,
            storage::save_workbench_state,
            storage::get_db_info,
            storage::open_data_dir,
            db::save_measurement_log,
            db::update_measurement_log,
            db::query_measurement_logs,
            db::query_measurement_logs_paged,
            db::list_log_filter_options,
            db::delete_measurement_log,
            db::delete_measurement_logs_batch,
            db::get_tyre_sets_summary,
            db::update_tyre_set,
            db::delete_tyre_set,
            db::backup_database,
            db::restore_database,
            db::export_logs_csv,
            db::import_logs_csv,
            db::list_setup_snapshots,
            db::save_setup_snapshot,
            db::delete_setup_snapshot,
            analytics::get_tyre_set_trend_report,
            analytics::seed_demo_trend_logs,
            analytics::export_trend_csv,
            report::preview_event_report,
            report::export_event_report_html,
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        eprintln!("PitWall Pro 启动失败: {err}");
        if let Some(dir) = startup_log_dir.lock().ok().and_then(|guard| guard.clone()) {
            storage::append_log(&dir, "ERROR", &format!("应用启动失败: {err}"));
        }
        std::process::exit(1);
    }
}
