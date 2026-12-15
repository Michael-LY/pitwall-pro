use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::physics::{CalcDirection, FourWheelValues, WheelId};
use crate::AppState;

fn default_wheel_hot_temp_c() -> f64 {
    85.0
}

fn default_wheel_k_factor() -> f64 {
    0.0065
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WheelWorkbenchState {
    pub cold_bar: f64,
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
#[serde(rename_all = "camelCase")]
pub struct WorkbenchState {
    #[serde(default = "default_locale")]
    pub locale: String,
    pub preset_id: String,
    pub atm_pressure_bar: f64,
    pub track_name: String,
    pub tyre_set_code: String,
    pub calc_direction: CalcDirection,
    pub ambient_temp_c: f64,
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

pub fn load_state_from_path(path: &Path) -> WorkbenchState {
    let Ok(contents) = fs::read_to_string(path) else {
        return WorkbenchState::default();
    };
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&contents) else {
        return WorkbenchState::default();
    };

    let top_hot_temp_c = value
        .get("hotTempC")
        .and_then(|v| v.as_f64())
        .unwrap_or_else(default_wheel_hot_temp_c);
    let top_k_factor = value
        .get("tempCompKFactor")
        .and_then(|v| v.as_f64())
        .unwrap_or_else(default_wheel_k_factor);

    if let Some(wheels) = value.get_mut("wheels").and_then(|w| w.as_object_mut()) {
        for key in ["fl", "fr", "rl", "rr"] {
            if let Some(wheel) = wheels.get_mut(key).and_then(|w| w.as_object_mut()) {
                if matches!(wheel.get("hotTempC"), None | Some(serde_json::Value::Null)) {
                    wheel.insert("hotTempC".to_string(), serde_json::json!(top_hot_temp_c));
                }
                if matches!(wheel.get("kFactor"), None | Some(serde_json::Value::Null)) {
                    wheel.insert("kFactor".to_string(), serde_json::json!(top_k_factor));
                }
            }
        }
    }

    serde_json::from_value::<WorkbenchState>(value).unwrap_or_default()
}

pub fn save_state_to_path(path: &Path, state: &WorkbenchState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建状态目录失败: {e}"))?;
    }
    let json =
        serde_json::to_string_pretty(state).map_err(|e| format!("序列化工作台状态失败: {e}"))?;
    fs::write(path, json).map_err(|e| format!("写入工作台状态文件失败: {e}"))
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
    save_state_to_path(&app_state.state_path, &state)
}

#[tauri::command]
pub fn get_db_info(app_state: State<'_, AppState>) -> Result<DbInfo, String> {
    Ok(DbInfo {
        db_path: app_state.db_path.to_string_lossy().into_owned(),
        state_path: app_state.state_path.to_string_lossy().into_owned(),
    })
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
        let temp_dir = std::env::temp_dir()
            .join(format!("pitwall_storage_locale_test_{}", std::process::id()));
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
        let temp_dir = std::env::temp_dir()
            .join(format!("pitwall_storage_v020_migration_{}", std::process::id()));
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
        let temp_dir = std::env::temp_dir()
            .join(format!("pitwall_storage_per_wheel_roundtrip_{}", std::process::id()));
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
}
