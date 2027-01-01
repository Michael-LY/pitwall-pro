use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::common::{MAX_ATM_BAR, MAX_TEMP_C, MAX_TYRE_PRESSURE_BAR, MIN_ATM_BAR, MIN_TEMP_C};
use crate::physics::{CalcDirection, FourWheelValues, WheelId};
use crate::AppState;

static TMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);
const MAX_CORRUPT_BACKUP_BYTES: usize = 10 * 1024 * 1024;
const MAX_K_FACTOR: f64 = 1.0;
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

pub fn log_file_path(app_dir: &Path) -> PathBuf {
    app_dir.join("logs").join("pitwall.log")
}

fn app_dir_for_path(path: &Path) -> PathBuf {
    path.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn append_log_line(path: &Path, level: &str, message: &str, max_bytes: u64) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    if fs::metadata(path)
        .map(|m| m.len() >= max_bytes)
        .unwrap_or(false)
    {
        let mut backup_os = path.as_os_str().to_os_string();
        backup_os.push(".1");
        let backup_path = PathBuf::from(backup_os);
        let _ = fs::remove_file(&backup_path);
        let _ = fs::rename(path, &backup_path);
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    let timestamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    let single_line: String = message
        .chars()
        .map(|c| if c == '\n' || c == '\r' { ' ' } else { c })
        .collect();
    writeln!(file, "[{timestamp}] {level} {single_line}")
}

pub fn append_log(app_dir: &Path, level: &str, message: &str) {
    let _ = append_log_line(&log_file_path(app_dir), level, message, MAX_LOG_BYTES);
}

pub(crate) fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("目标文件路径不能为空".to_string());
    }
    if path.to_string_lossy().contains('\0') {
        return Err("目标文件路径包含非法空字符".to_string());
    }
    if path.is_dir() {
        return Err(format!("目标路径是目录，无法写入: {}", path.display()));
    }

    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    if parent != Path::new(".") {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {e}"))?;
    }

    let base_name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_else(|| "tmp".into());

    let mut tmp_path = None;
    let mut file = None;
    for _ in 0..16 {
        let seq = TMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".{base_name}.{}.{}.tmp", std::process::id(), seq));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(f) => {
                tmp_path = Some(candidate);
                file = Some(f);
                break;
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("创建临时文件失败: {e}")),
        }
    }

    let (Some(tmp_path), Some(mut file)) = (tmp_path, file) else {
        return Err("无法创建唯一的临时文件".to_string());
    };

    let write_res = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);

    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("写入临时文件失败: {e}"));
    }

    let mut last_err = None;
    let max_attempts = if cfg!(windows) { 4 } else { 1 };
    for attempt in 0..max_attempts {
        match fs::rename(&tmp_path, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                let retryable = cfg!(windows)
                    && e.kind() == io::ErrorKind::PermissionDenied
                    && attempt + 1 < max_attempts;
                last_err = Some(e);
                if retryable {
                    std::thread::sleep(Duration::from_millis(15));
                } else {
                    break;
                }
            }
        }
    }

    let _ = fs::remove_file(&tmp_path);
    Err(format!(
        "原子替换目标文件失败: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "unknown error".to_string())
    ))
}

fn preserve_corrupt_backup(path: &Path, bytes: &[u8], reason: &str) {
    let app_dir = app_dir_for_path(path);
    let message = format!("工作台状态文件异常 ({}): {reason}", path.display());
    eprintln!("{message}");
    append_log(&app_dir, "WARN", &message);
    if bytes.is_empty() || bytes.len() > MAX_CORRUPT_BACKUP_BYTES {
        return;
    }
    let Some(file_name) = path.file_name() else {
        return;
    };
    let backup_name = format!("{}.corrupt", file_name.to_string_lossy());
    let backup_path = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.join(backup_name),
        _ => Path::new(&backup_name).to_path_buf(),
    };
    if let Err(e) = atomic_write_bytes(&backup_path, bytes) {
        let err_message = format!("备份异常状态文件失败 ({}): {e}", backup_path.display());
        eprintln!("{err_message}");
        append_log(&app_dir, "ERROR", &err_message);
    }
}

fn default_wheel_hot_temp_c() -> f64 {
    85.0
}

fn default_wheel_k_factor() -> f64 {
    0.0065
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WheelWorkbenchState {
    pub cold_bar: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planned_cold_bar: Option<f64>,
    pub hot_target_bar: f64,
    pub hot_predicted_bar: f64,
    pub hot_actual_bar: f64,
    pub temp_i: f64,
    pub temp_m: f64,
    pub temp_o: f64,
    #[serde(default = "default_wheel_hot_temp_c")]
    pub hot_temp_c: f64,
    #[serde(default = "default_wheel_k_factor")]
    pub k_factor: f64,
}

impl Default for WheelWorkbenchState {
    fn default() -> Self {
        Self {
            cold_bar: 1.44,
            planned_cold_bar: None,
            hot_target_bar: 1.85,
            hot_predicted_bar: 1.85,
            hot_actual_bar: 1.85,
            temp_i: 92.0,
            temp_m: 86.0,
            temp_o: 82.0,
            hot_temp_c: default_wheel_hot_temp_c(),
            k_factor: default_wheel_k_factor(),
        }
    }
}

fn default_locale() -> String {
    "zh-CN".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkbenchState {
    #[serde(default = "default_locale")]
    pub locale: String,
    pub preset_id: String,
    pub atm_pressure_bar: f64,
    pub track_name: String,
    pub tyre_set_code: String,
    pub calc_direction: CalcDirection,
    pub ambient_temp_c: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planned_ambient_temp_c: Option<f64>,
    pub track_temp_c: f64,
    pub base_ambient_temp_c: f64,
    pub target_ambient_temp_c: f64,
    pub temp_comp_k_factor: f64,
    pub cold_temp_c: f64,
    pub hot_temp_c: f64,
    pub selected_wheel: WheelId,
    pub wheels: FourWheelValues<WheelWorkbenchState>,
}

impl Default for WorkbenchState {
    fn default() -> Self {
        Self {
            locale: default_locale(),
            preset_id: "pirelli_gt3_dhf".to_string(),
            atm_pressure_bar: 1.013,
            track_name: "上海国际赛车场".to_string(),
            tyre_set_code: "Set #01".to_string(),
            calc_direction: CalcDirection::HotToCold,
            ambient_temp_c: 24.0,
            planned_ambient_temp_c: None,
            track_temp_c: 34.0,
            base_ambient_temp_c: 20.0,
            target_ambient_temp_c: 28.0,
            temp_comp_k_factor: 0.0065,
            cold_temp_c: 22.0,
            hot_temp_c: 85.0,
            selected_wheel: WheelId::Fl,
            wheels: FourWheelValues {
                fl: WheelWorkbenchState::default(),
                fr: WheelWorkbenchState::default(),
                rl: WheelWorkbenchState::default(),
                rr: WheelWorkbenchState::default(),
            },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    pub db_path: String,
    pub state_path: String,
}

fn validate_temp(label: &str, v: f64) -> Result<(), String> {
    if !v.is_finite() {
        return Err(format!("{label} 包含无效浮点数"));
    }
    if !(MIN_TEMP_C..=MAX_TEMP_C).contains(&v) {
        return Err(format!(
            "{label} 超出合理温度范围 ({MIN_TEMP_C} ~ {MAX_TEMP_C} °C)"
        ));
    }
    Ok(())
}

fn validate_wheel_state(label: &str, w: &WheelWorkbenchState) -> Result<(), String> {
    for (name, val) in [
        ("冷胎压", w.cold_bar),
        ("目标热胎压", w.hot_target_bar),
        ("预测热胎压", w.hot_predicted_bar),
        ("实际热胎压", w.hot_actual_bar),
    ] {
        if !val.is_finite() {
            return Err(format!("{label} {name} 包含无效浮点数"));
        }
        if !(0.0..=MAX_TYRE_PRESSURE_BAR).contains(&val) {
            return Err(format!(
                "{label} {name} 超出合理范围 (0 ~ {MAX_TYRE_PRESSURE_BAR} bar)"
            ));
        }
    }
    if let Some(planned) = w.planned_cold_bar {
        if !planned.is_finite() || !(0.0..=MAX_TYRE_PRESSURE_BAR).contains(&planned) {
            return Err(format!(
                "{label} 计划冷胎压超出合理范围 (0 ~ {MAX_TYRE_PRESSURE_BAR} bar)"
            ));
        }
    }
    validate_temp(&format!("{label} 内温"), w.temp_i)?;
    validate_temp(&format!("{label} 中温"), w.temp_m)?;
    validate_temp(&format!("{label} 外温"), w.temp_o)?;
    validate_temp(&format!("{label} 热胎温"), w.hot_temp_c)?;
    if !w.k_factor.is_finite() || !(0.0..=MAX_K_FACTOR).contains(&w.k_factor) {
        return Err(format!(
            "{label} 温度补偿系数 K 必须在 0 ~ {MAX_K_FACTOR} 之间"
        ));
    }
    Ok(())
}

pub fn validate_workbench_state(state: &WorkbenchState) -> Result<(), String> {
    if !state.atm_pressure_bar.is_finite()
        || !(MIN_ATM_BAR..=MAX_ATM_BAR).contains(&state.atm_pressure_bar)
    {
        return Err(format!(
            "当地大气压必须为有效数值且位于 {MIN_ATM_BAR} ~ {MAX_ATM_BAR} bar 之间"
        ));
    }
    validate_temp("环境温度", state.ambient_temp_c)?;
    if let Some(planned_amb) = state.planned_ambient_temp_c {
        validate_temp("计划环境温度", planned_amb)?;
    }
    validate_temp("赛道温度", state.track_temp_c)?;
    validate_temp("基准环境温度", state.base_ambient_temp_c)?;
    validate_temp("目标环境温度", state.target_ambient_temp_c)?;
    validate_temp("冷胎温度", state.cold_temp_c)?;
    validate_temp("热胎温度", state.hot_temp_c)?;
    if !state.temp_comp_k_factor.is_finite()
        || !(0.0..=MAX_K_FACTOR).contains(&state.temp_comp_k_factor)
    {
        return Err(format!("温度补偿系数 K 必须在 0 ~ {MAX_K_FACTOR} 之间"));
    }
    validate_wheel_state("FL", &state.wheels.fl)?;
    validate_wheel_state("FR", &state.wheels.fr)?;
    validate_wheel_state("RL", &state.wheels.rl)?;
    validate_wheel_state("RR", &state.wheels.rr)?;
    Ok(())
}

fn sanitize_wheel_state(w: &mut WheelWorkbenchState, fallback_hot_temp: f64, fallback_k: f64) {
    let def = WheelWorkbenchState::default();
    if !w.cold_bar.is_finite() || w.cold_bar <= 0.0 || w.cold_bar > MAX_TYRE_PRESSURE_BAR {
        w.cold_bar = def.cold_bar;
    }
    if let Some(planned) = w.planned_cold_bar {
        if !planned.is_finite() || planned <= 0.0 || planned > MAX_TYRE_PRESSURE_BAR {
            w.planned_cold_bar = None;
        }
    }
    if !w.hot_target_bar.is_finite()
        || w.hot_target_bar <= 0.0
        || w.hot_target_bar > MAX_TYRE_PRESSURE_BAR
    {
        w.hot_target_bar = def.hot_target_bar;
    }
    if !w.hot_predicted_bar.is_finite()
        || w.hot_predicted_bar < 0.0
        || w.hot_predicted_bar > MAX_TYRE_PRESSURE_BAR
    {
        w.hot_predicted_bar = def.hot_predicted_bar;
    }
    if !w.hot_actual_bar.is_finite()
        || w.hot_actual_bar < 0.0
        || w.hot_actual_bar > MAX_TYRE_PRESSURE_BAR
    {
        w.hot_actual_bar = def.hot_actual_bar;
    }
    for (temp, default_val) in [
        (&mut w.temp_i, def.temp_i),
        (&mut w.temp_m, def.temp_m),
        (&mut w.temp_o, def.temp_o),
    ] {
        if !temp.is_finite() || !(MIN_TEMP_C..=MAX_TEMP_C).contains(temp) {
            *temp = default_val;
        }
    }
    if !w.hot_temp_c.is_finite() || !(MIN_TEMP_C..=MAX_TEMP_C).contains(&w.hot_temp_c) {
        w.hot_temp_c = fallback_hot_temp;
    }
    if !w.k_factor.is_finite() || !(0.0..=MAX_K_FACTOR).contains(&w.k_factor) {
        w.k_factor = fallback_k;
    }
}

fn sanitize_loaded_state(state: &mut WorkbenchState) {
    let def = WorkbenchState::default();
    if state.locale.trim().is_empty() {
        state.locale = def.locale;
    }
    if !state.atm_pressure_bar.is_finite()
        || !(MIN_ATM_BAR..=MAX_ATM_BAR).contains(&state.atm_pressure_bar)
    {
        state.atm_pressure_bar = def.atm_pressure_bar;
    }
    if let Some(planned_amb) = state.planned_ambient_temp_c {
        if !planned_amb.is_finite() || !(MIN_TEMP_C..=MAX_TEMP_C).contains(&planned_amb) {
            state.planned_ambient_temp_c = None;
        }
    }
    for (temp, default_val) in [
        (&mut state.ambient_temp_c, def.ambient_temp_c),
        (&mut state.track_temp_c, def.track_temp_c),
        (&mut state.base_ambient_temp_c, def.base_ambient_temp_c),
        (&mut state.target_ambient_temp_c, def.target_ambient_temp_c),
        (&mut state.cold_temp_c, def.cold_temp_c),
        (&mut state.hot_temp_c, def.hot_temp_c),
    ] {
        if !temp.is_finite() || !(MIN_TEMP_C..=MAX_TEMP_C).contains(temp) {
            *temp = default_val;
        }
    }
    if !state.temp_comp_k_factor.is_finite()
        || !(0.0..=MAX_K_FACTOR).contains(&state.temp_comp_k_factor)
    {
        state.temp_comp_k_factor = def.temp_comp_k_factor;
    }
    sanitize_wheel_state(
        &mut state.wheels.fl,
        state.hot_temp_c,
        state.temp_comp_k_factor,
    );
    sanitize_wheel_state(
        &mut state.wheels.fr,
        state.hot_temp_c,
        state.temp_comp_k_factor,
    );
    sanitize_wheel_state(
        &mut state.wheels.rl,
        state.hot_temp_c,
        state.temp_comp_k_factor,
    );
    sanitize_wheel_state(
        &mut state.wheels.rr,
        state.hot_temp_c,
        state.temp_comp_k_factor,
    );
}

fn strip_null_object_keys(map: &mut serde_json::Map<String, serde_json::Value>) {
    map.retain(|_, v| !v.is_null());
}

pub fn load_state_from_path(path: &Path) -> WorkbenchState {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return WorkbenchState::default(),
        Err(e) => {
            let message = format!("读取工作台状态文件失败 ({}): {e}", path.display());
            eprintln!("{message}");
            append_log(&app_dir_for_path(path), "ERROR", &message);
            return WorkbenchState::default();
        }
    };

    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return WorkbenchState::default();
    }

    let raw_str = match std::str::from_utf8(&bytes) {
        Ok(s) => s,
        Err(e) => {
            preserve_corrupt_backup(path, &bytes, &format!("无效 UTF-8: {e}"));
            return WorkbenchState::default();
        }
    };
    let contents = raw_str.strip_prefix('\u{FEFF}').unwrap_or(raw_str);

    let mut value = match serde_json::from_str::<serde_json::Value>(contents) {
        Ok(v) => v,
        Err(e) => {
            preserve_corrupt_backup(path, &bytes, &format!("JSON 解析失败: {e}"));
            return WorkbenchState::default();
        }
    };

    let Some(root_obj) = value.as_object_mut() else {
        preserve_corrupt_backup(path, &bytes, "根节点不是 JSON 对象");
        return WorkbenchState::default();
    };
    strip_null_object_keys(root_obj);

    let top_hot_temp_c = root_obj
        .get("hotTempC")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite() && (MIN_TEMP_C..=MAX_TEMP_C).contains(v))
        .unwrap_or_else(default_wheel_hot_temp_c);
    let top_k_factor = root_obj
        .get("tempCompKFactor")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite() && (0.0..=MAX_K_FACTOR).contains(v))
        .unwrap_or_else(default_wheel_k_factor);

    if let Some(wheels_val) = root_obj.get_mut("wheels") {
        if let Some(wheels) = wheels_val.as_object_mut() {
            let default_wheel_val =
                serde_json::to_value(WheelWorkbenchState::default()).unwrap_or_default();
            for key in ["fl", "fr", "rl", "rr"] {
                if !matches!(wheels.get(key), Some(serde_json::Value::Object(_))) {
                    let mut fallback_wheel = default_wheel_val.clone();
                    if let Some(obj) = fallback_wheel.as_object_mut() {
                        obj.insert("hotTempC".to_string(), serde_json::json!(top_hot_temp_c));
                        obj.insert("kFactor".to_string(), serde_json::json!(top_k_factor));
                    }
                    wheels.insert(key.to_string(), fallback_wheel);
                    continue;
                }
                if let Some(wheel) = wheels.get_mut(key).and_then(|w| w.as_object_mut()) {
                    strip_null_object_keys(wheel);
                    if !wheel.contains_key("hotTempC") {
                        wheel.insert("hotTempC".to_string(), serde_json::json!(top_hot_temp_c));
                    }
                    if !wheel.contains_key("kFactor") {
                        wheel.insert("kFactor".to_string(), serde_json::json!(top_k_factor));
                    }
                }
            }
        } else {
            root_obj.remove("wheels");
        }
    }

    match serde_json::from_value::<WorkbenchState>(value) {
        Ok(mut state) => {
            sanitize_loaded_state(&mut state);
            state
        }
        Err(e) => {
            preserve_corrupt_backup(path, &bytes, &format!("反序列化工作台状态失败: {e}"));
            WorkbenchState::default()
        }
    }
}

pub fn save_state_to_path(path: &Path, state: &WorkbenchState) -> Result<(), String> {
    validate_workbench_state(state)?;
    let json =
        serde_json::to_string_pretty(state).map_err(|e| format!("序列化工作台状态失败: {e}"))?;
    atomic_write_bytes(path, json.as_bytes())
}

#[tauri::command]
pub fn load_workbench_state(app_state: State<'_, AppState>) -> Result<WorkbenchState, String> {
    Ok(load_state_from_path(&app_state.state_path))
}

#[tauri::command]
pub fn save_workbench_state(
    app_state: State<'_, AppState>,
    state: WorkbenchState,
) -> Result<(), String> {
    let _guard = app_state
        .state_lock
        .lock()
        .map_err(|e| format!("获取状态文件锁失败: {e}"))?;
    save_state_to_path(&app_state.state_path, &state)
}

#[tauri::command]
pub fn get_db_info(app_state: State<'_, AppState>) -> Result<DbInfo, String> {
    Ok(DbInfo {
        db_path: app_state.db_path.to_string_lossy().into_owned(),
        state_path: app_state.state_path.to_string_lossy().into_owned(),
    })
}

#[cfg(target_os = "windows")]
fn launch_dir_opener(dir: &Path) -> Result<(), String> {
    std::process::Command::new("explorer.exe")
        .arg(dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开数据目录失败: {e}"))
}

#[cfg(target_os = "macos")]
fn launch_dir_opener(dir: &Path) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开数据目录失败: {e}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn launch_dir_opener(dir: &Path) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开数据目录失败: {e}"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
fn launch_dir_opener(_dir: &Path) -> Result<(), String> {
    Err("当前平台不支持打开数据目录".to_string())
}

fn open_dir_in_file_manager(dir: &Path) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!("数据目录不存在: {}", dir.display()));
    }
    launch_dir_opener(dir)
}

#[tauri::command]
pub fn open_data_dir(app_state: State<'_, AppState>) -> Result<(), String> {
    let dir = app_state
        .db_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .or_else(|| {
            app_state
                .state_path
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
        })
        .map(Path::to_path_buf)
        .ok_or_else(|| "无法确定应用数据目录".to_string())?;
    open_dir_in_file_manager(&dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_missing_file_returns_default_and_roundtrip_persists() {
        let temp_dir =
            std::env::temp_dir().join(format!("pitwall_storage_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&temp_dir);
        let state_file = temp_dir.join("workbench_state.json");

        let fallback = load_state_from_path(&state_file);
        assert_eq!(fallback, WorkbenchState::default());
        assert_eq!(fallback.preset_id, "pirelli_gt3_dhf");
        assert!((fallback.atm_pressure_bar - 1.013).abs() < 1e-6);

        let custom = WorkbenchState {
            track_name: "宁波国际赛道".to_string(),
            atm_pressure_bar: 0.998,
            selected_wheel: WheelId::Rr,
            wheels: FourWheelValues {
                fl: WheelWorkbenchState {
                    cold_bar: 1.48,
                    ..WheelWorkbenchState::default()
                },
                ..WorkbenchState::default().wheels
            },
            ..WorkbenchState::default()
        };

        save_state_to_path(&state_file, &custom).expect("save state");
        let loaded = load_state_from_path(&state_file);
        assert_eq!(loaded, custom);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_legacy_state_defaults_locale_and_roundtrips_all_locales() {
        let temp_dir = std::env::temp_dir().join(format!(
            "pitwall_storage_locale_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).expect("create temp dir");
        let state_file = temp_dir.join("workbench_state.json");

        // Legacy JSON missing the "locale" key
        let mut legacy_val =
            serde_json::to_value(WorkbenchState::default()).expect("serialize default");
        legacy_val
            .as_object_mut()
            .expect("json object")
            .remove("locale");
        let legacy_json = serde_json::to_string_pretty(&legacy_val).expect("legacy json");
        assert!(!legacy_json.contains("\"locale\""));
        fs::write(&state_file, legacy_json).expect("write legacy state");

        let loaded_legacy = load_state_from_path(&state_file);
        assert_eq!(loaded_legacy.locale, "zh-CN");
        assert_eq!(loaded_legacy, WorkbenchState::default());

        for locale in ["en-US", "ja-JP", "de-DE"] {
            let state = WorkbenchState {
                locale: locale.to_string(),
                ..WorkbenchState::default()
            };
            save_state_to_path(&state_file, &state).expect("save localized state");
            let loaded = load_state_from_path(&state_file);
            assert_eq!(loaded.locale, locale);
        }

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_legacy_v020_migrates_top_level_hot_temp_and_k_factor_to_all_wheels() {
        let temp_dir = std::env::temp_dir().join(format!(
            "pitwall_storage_v020_migration_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).expect("create temp dir");
        let state_file = temp_dir.join("workbench_state.json");

        let mut legacy_val = serde_json::to_value(WorkbenchState {
            hot_temp_c: 83.0,
            temp_comp_k_factor: 0.0075,
            ..WorkbenchState::default()
        })
        .expect("serialize state");

        let wheels_obj = legacy_val
            .get_mut("wheels")
            .and_then(|w| w.as_object_mut())
            .expect("wheels object");
        for key in ["fl", "fr", "rl", "rr"] {
            let wheel_obj = wheels_obj
                .get_mut(key)
                .and_then(|w| w.as_object_mut())
                .expect("wheel object");
            wheel_obj.remove("hotTempC");
            wheel_obj.remove("kFactor");
        }

        let legacy_json = serde_json::to_string_pretty(&legacy_val).expect("legacy json");
        fs::write(&state_file, legacy_json).expect("write legacy state");

        let migrated = load_state_from_path(&state_file);
        assert!((migrated.hot_temp_c - 83.0).abs() < 1e-9);
        assert!((migrated.temp_comp_k_factor - 0.0075).abs() < 1e-9);
        for wheel in [
            &migrated.wheels.fl,
            &migrated.wheels.fr,
            &migrated.wheels.rl,
            &migrated.wheels.rr,
        ] {
            assert!((wheel.hot_temp_c - 83.0).abs() < 1e-9);
            assert!((wheel.k_factor - 0.0075).abs() < 1e-9);
        }

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_asymmetric_per_wheel_hot_temp_and_k_factor_roundtrip() {
        let temp_dir = std::env::temp_dir().join(format!(
            "pitwall_storage_per_wheel_roundtrip_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_dir);
        let state_file = temp_dir.join("workbench_state.json");

        let state = WorkbenchState {
            wheels: FourWheelValues {
                fl: WheelWorkbenchState {
                    hot_temp_c: 92.0,
                    k_factor: 0.0075,
                    ..WheelWorkbenchState::default()
                },
                fr: WheelWorkbenchState {
                    hot_temp_c: 84.0,
                    k_factor: 0.0065,
                    ..WheelWorkbenchState::default()
                },
                rl: WheelWorkbenchState {
                    hot_temp_c: 96.0,
                    k_factor: 0.0085,
                    ..WheelWorkbenchState::default()
                },
                rr: WheelWorkbenchState {
                    hot_temp_c: 88.0,
                    k_factor: 0.0070,
                    ..WheelWorkbenchState::default()
                },
            },
            ..WorkbenchState::default()
        };

        save_state_to_path(&state_file, &state).expect("save per-wheel state");
        let loaded = load_state_from_path(&state_file);
        assert_eq!(loaded, state);
        assert!((loaded.wheels.fl.hot_temp_c - 92.0).abs() < 1e-9);
        assert!((loaded.wheels.fr.hot_temp_c - 84.0).abs() < 1e-9);
        assert!((loaded.wheels.rl.hot_temp_c - 96.0).abs() < 1e-9);
        assert!((loaded.wheels.rr.hot_temp_c - 88.0).abs() < 1e-9);
        assert!((loaded.wheels.fl.k_factor - 0.0075).abs() < 1e-9);
        assert!((loaded.wheels.fr.k_factor - 0.0065).abs() < 1e-9);
        assert!((loaded.wheels.rl.k_factor - 0.0085).abs() < 1e-9);
        assert!((loaded.wheels.rr.k_factor - 0.0070).abs() < 1e-9);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    struct TempDirGuard(std::path::PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let seq = TMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!("{prefix}_{}_{}", std::process::id(), seq));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create isolated temp dir");
            Self(dir)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn test_atomic_write_overwrites_nested_dir_and_cleans_tmp() {
        let dir = TempDirGuard::new("pitwall_atomic_write");
        let nested_file = dir.0.join("a").join("b").join("workbench_state.json");

        let s1 = WorkbenchState {
            track_name: "Spa-Francorchamps".to_string(),
            ..WorkbenchState::default()
        };
        save_state_to_path(&nested_file, &s1).expect("initial save");

        let s2 = WorkbenchState {
            track_name: "Suzuka".to_string(),
            atm_pressure_bar: 1.005,
            ..WorkbenchState::default()
        };
        save_state_to_path(&nested_file, &s2).expect("overwrite save");
        assert_eq!(load_state_from_path(&nested_file), s2);

        let entries: Vec<String> = fs::read_dir(nested_file.parent().unwrap())
            .expect("read dir")
            .filter_map(|e| e.ok().map(|x| x.file_name().to_string_lossy().into_owned()))
            .collect();
        assert_eq!(entries, vec!["workbench_state.json".to_string()]);

        assert!(atomic_write_bytes(Path::new(""), b"x").is_err());
        assert!(atomic_write_bytes(Path::new("bad\0name.json"), b"x").is_err());
        assert!(atomic_write_bytes(&dir.0, b"x").is_err());
    }

    #[test]
    fn test_load_empty_whitespace_and_utf8_bom_json() {
        let dir = TempDirGuard::new("pitwall_bom_empty");
        let state_file = dir.0.join("workbench_state.json");
        let backup_file = dir.0.join("workbench_state.json.corrupt");

        fs::write(&state_file, "").expect("write empty");
        assert_eq!(load_state_from_path(&state_file), WorkbenchState::default());
        assert!(!backup_file.exists());

        fs::write(&state_file, "  \r\n\t ").expect("write whitespace");
        assert_eq!(load_state_from_path(&state_file), WorkbenchState::default());
        assert!(!backup_file.exists());

        let expected = WorkbenchState {
            locale: "de-DE".to_string(),
            track_name: "Nürburgring".to_string(),
            ..WorkbenchState::default()
        };
        let bom_json = format!("\u{FEFF}{}", serde_json::to_string(&expected).unwrap());
        fs::write(&state_file, bom_json.as_bytes()).expect("write bom json");
        assert_eq!(load_state_from_path(&state_file), expected);
        assert!(!backup_file.exists());
    }

    #[test]
    fn test_load_corrupt_truncated_non_object_and_invalid_utf8_preserves_backup() {
        let dir = TempDirGuard::new("pitwall_corrupt_backup");
        let state_file = dir.0.join("workbench_state.json");
        let backup_file = dir.0.join("workbench_state.json.corrupt");

        let cases: &[&[u8]] = &[
            br#"{"locale": "en-US""#,
            b"[1, 2, 3]",
            &[0xFF, 0xFE, 0xFD, 0x80],
            br#"{"atmPressureBar": "not-a-number"}"#,
        ];

        for payload in cases {
            let _ = fs::remove_file(&backup_file);
            fs::write(&state_file, payload).expect("write corrupt payload");
            assert_eq!(load_state_from_path(&state_file), WorkbenchState::default());
            assert_eq!(
                fs::read(&backup_file).expect("backup should be preserved"),
                *payload
            );
        }
    }

    #[test]
    fn test_partial_and_null_schema_backward_compatibility() {
        let dir = TempDirGuard::new("pitwall_partial_schema");
        let state_file = dir.0.join("workbench_state.json");

        // Minimal partial schema
        fs::write(
            &state_file,
            r#"{"locale": "ja-JP", "atmPressureBar": 0.985}"#,
        )
        .unwrap();
        let minimal = load_state_from_path(&state_file);
        assert_eq!(minimal.locale, "ja-JP");
        assert!((minimal.atm_pressure_bar - 0.985).abs() < 1e-9);
        assert_eq!(minimal.preset_id, WorkbenchState::default().preset_id);

        // Partial wheels + null fields + legacy migration
        fs::write(
            &state_file,
            r#"{
                "locale": null,
                "hotTempC": 91.5,
                "tempCompKFactor": 0.008,
                "wheels": {
                    "fl": { "coldBar": 1.52, "hotTempC": null, "kFactor": null }
                }
            }"#,
        )
        .unwrap();
        let partial_wheels = load_state_from_path(&state_file);
        assert_eq!(partial_wheels.locale, "zh-CN");
        assert!((partial_wheels.wheels.fl.cold_bar - 1.52).abs() < 1e-9);
        assert!((partial_wheels.wheels.fl.hot_temp_c - 91.5).abs() < 1e-9);
        assert!((partial_wheels.wheels.fl.k_factor - 0.008).abs() < 1e-9);
        assert!((partial_wheels.wheels.rr.hot_temp_c - 91.5).abs() < 1e-9);
        assert!((partial_wheels.wheels.rr.k_factor - 0.008).abs() < 1e-9);

        // Non-object wheels falls back to default wheels without losing top-level trackName
        fs::write(
            &state_file,
            r#"{"trackName": "Monza", "wheels": "invalid"}"#,
        )
        .unwrap();
        let bad_wheels = load_state_from_path(&state_file);
        assert_eq!(bad_wheels.track_name, "Monza");
        assert_eq!(bad_wheels.wheels, WorkbenchState::default().wheels);
    }

    #[test]
    fn test_append_log_creates_file_rotates_and_keeps_one_backup() {
        let dir = TempDirGuard::new("pitwall_log_rotation");
        let log_path = log_file_path(&dir.0);
        assert_eq!(log_path, dir.0.join("logs").join("pitwall.log"));

        append_log_line(&log_path, "INFO", "first line", 128).expect("write first log line");
        let content = fs::read_to_string(&log_path).expect("read log");
        assert!(content.contains("INFO first line"));
        assert!(content.ends_with('\n'));

        // Exceed the limit -> next write rotates to pitwall.log.1 and starts a fresh file
        let mut big = "x".repeat(200);
        big.push('\n');
        append_log_line(&log_path, "ERROR", &big, 128).expect("write big log line");
        let backup_path = dir.0.join("logs").join("pitwall.log.1");

        append_log_line(&log_path, "WARN", "after rotation", 128).expect("write after rotation");
        assert!(backup_path.is_file());
        assert!(fs::read_to_string(&backup_path)
            .unwrap()
            .contains("INFO first line"));
        let fresh = fs::read_to_string(&log_path).unwrap();
        assert!(fresh.contains("WARN after rotation"));
        assert!(!fresh.contains("first line"));

        // Second rotation replaces the single .1 backup
        append_log_line(&log_path, "ERROR", &big, 128).expect("exceed limit again");
        append_log_line(&log_path, "INFO", "trigger second rotation", 128)
            .expect("trigger second rotation");
        let backup_again = fs::read_to_string(&backup_path).unwrap();
        assert!(backup_again.contains("WARN after rotation"));
        let fresh_again = fs::read_to_string(&log_path).unwrap();
        assert!(fresh_again.contains("INFO trigger second rotation"));
        assert_eq!(
            fs::read_dir(dir.0.join("logs"))
                .unwrap()
                .filter_map(|e| e.ok().map(|x| x.file_name().to_string_lossy().into_owned()))
                .filter(|n| n.starts_with("pitwall.log"))
                .count(),
            2
        );

        // Public helper creates the logs directory and swallows nothing
        let other_dir = TempDirGuard::new("pitwall_log_public");
        append_log(&other_dir.0, "ERROR", "startup failure");
        let written = fs::read_to_string(log_file_path(&other_dir.0)).unwrap();
        assert!(written.contains("ERROR startup failure"));
    }

    #[test]
    fn test_open_dir_in_file_manager_rejects_missing_directory() {
        let dir = TempDirGuard::new("pitwall_open_dir");
        assert!(open_dir_in_file_manager(&dir.0.join("missing")).is_err());
    }

    #[test]
    fn test_save_rejects_invalid_and_preserves_existing_while_load_sanitizes() {
        let dir = TempDirGuard::new("pitwall_validate_sanitize");
        let state_file = dir.0.join("workbench_state.json");

        let valid = WorkbenchState {
            track_name: "Valid Track".to_string(),
            ..WorkbenchState::default()
        };
        save_state_to_path(&state_file, &valid).expect("save valid");

        let mut bad_nan = valid.clone();
        bad_nan.atm_pressure_bar = f64::NAN;
        assert!(save_state_to_path(&state_file, &bad_nan).is_err());

        let mut bad_inf = valid.clone();
        bad_inf.wheels.fl.cold_bar = f64::INFINITY;
        assert!(save_state_to_path(&state_file, &bad_inf).is_err());

        let mut bad_atm = valid.clone();
        bad_atm.atm_pressure_bar = 1013.0;
        assert!(save_state_to_path(&state_file, &bad_atm).is_err());

        let mut bad_temp = valid.clone();
        bad_temp.wheels.rr.temp_i = -300.0;
        assert!(save_state_to_path(&state_file, &bad_temp).is_err());

        let mut bad_k = valid.clone();
        bad_k.temp_comp_k_factor = -0.01;
        assert!(save_state_to_path(&state_file, &bad_k).is_err());

        // Existing valid file must remain intact after failed saves
        assert_eq!(load_state_from_path(&state_file), valid);

        // Out-of-range persisted fields get sanitized individually on load
        fs::write(
            &state_file,
            r#"{
                "trackName": "Imola",
                "atmPressureBar": 0.0,
                "tempCompKFactor": -1.0,
                "wheels": {
                    "fl": { "coldBar": -5.0, "hotTempC": -400.0, "kFactor": 99.0 }
                }
            }"#,
        )
        .unwrap();
        let sanitized = load_state_from_path(&state_file);
        assert_eq!(sanitized.track_name, "Imola");
        assert!((sanitized.atm_pressure_bar - 1.013).abs() < 1e-9);
        assert!((sanitized.temp_comp_k_factor - 0.0065).abs() < 1e-9);
        assert!((sanitized.wheels.fl.cold_bar - 1.44).abs() < 1e-9);
        assert!((sanitized.wheels.fl.hot_temp_c - 85.0).abs() < 1e-9);
        assert!((sanitized.wheels.fl.k_factor - 0.0065).abs() < 1e-9);
    }

    #[test]
    fn test_planned_fields_roundtrip_and_sanitize() {
        let dir = TempDirGuard::new("pitwall_planned_fields");
        let state_file = dir.0.join("workbench_state.json");

        let state = WorkbenchState {
            planned_ambient_temp_c: Some(30.5),
            wheels: FourWheelValues {
                fl: WheelWorkbenchState {
                    cold_bar: 1.44,
                    planned_cold_bar: Some(1.33),
                    hot_actual_bar: 1.98,
                    ..WheelWorkbenchState::default()
                },
                ..WorkbenchState::default().wheels
            },
            ..WorkbenchState::default()
        };
        save_state_to_path(&state_file, &state).expect("save with planned fields");
        let loaded = load_state_from_path(&state_file);
        assert_eq!(loaded.planned_ambient_temp_c, Some(30.5));
        assert_eq!(loaded.wheels.fl.planned_cold_bar, Some(1.33));
        assert!((loaded.wheels.fl.cold_bar - 1.44).abs() < 1e-9);
        assert_eq!(loaded.wheels.fr.planned_cold_bar, None);
    }
}
