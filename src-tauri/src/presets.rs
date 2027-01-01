use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::common::normalize_zero;
use crate::AppState;

const BUILTIN_PRESETS_JSON: &str = include_str!("../assets/tyre_presets.json");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TyrePreset {
    pub id: String,
    pub name: String,
    pub category: String,
    pub hot_target_bar: f64,
    pub hot_min_bar: f64,
    pub hot_max_bar: f64,
    pub cold_ref_bar: f64,
    pub temp_min_c: f64,
    pub temp_max_c: f64,
    pub k_factor: f64,
    pub is_builtin: bool,
    pub notes: String,
}

pub fn parse_builtin_presets() -> Result<Vec<TyrePreset>, String> {
    serde_json::from_str::<Vec<TyrePreset>>(BUILTIN_PRESETS_JSON)
        .map_err(|e| format!("解析内置轮胎配方 JSON 失败: {e}"))
}

pub fn seed_builtin_presets(conn: &Connection) -> Result<(), String> {
    let presets = parse_builtin_presets()?;
    for p in presets {
        conn.execute(
            "INSERT OR IGNORE INTO tyre_presets (
                id, name, category, hot_target_bar, hot_min_bar, hot_max_bar,
                cold_ref_bar, temp_min_c, temp_max_c, k_factor, is_builtin, notes
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11)",
            params![
                p.id,
                p.name,
                p.category,
                p.hot_target_bar,
                p.hot_min_bar,
                p.hot_max_bar,
                p.cold_ref_bar,
                p.temp_min_c,
                p.temp_max_c,
                p.k_factor,
                p.notes,
            ],
        )
        .map_err(|e| format!("写入内置轮胎配方失败: {e}"))?;
    }
    Ok(())
}

pub fn list_presets_db(conn: &Connection) -> Result<Vec<TyrePreset>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, category, hot_target_bar, hot_min_bar, hot_max_bar,
                    cold_ref_bar, temp_min_c, temp_max_c, k_factor, is_builtin, notes
             FROM tyre_presets
             ORDER BY is_builtin DESC, rowid ASC",
        )
        .map_err(|e| format!("查询轮胎配方失败: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            let builtin_int: i64 = row.get(10)?;
            Ok(TyrePreset {
                id: row.get(0)?,
                name: row.get(1)?,
                category: row.get(2)?,
                hot_target_bar: row.get(3)?,
                hot_min_bar: row.get(4)?,
                hot_max_bar: row.get(5)?,
                cold_ref_bar: row.get(6)?,
                temp_min_c: row.get(7)?,
                temp_max_c: row.get(8)?,
                k_factor: row.get(9)?,
                is_builtin: builtin_int != 0,
                notes: row.get(11)?,
            })
        })
        .map_err(|e| format!("映射轮胎配方行失败: {e}"))?;

    let mut result = Vec::new();
    for r in rows {
        result.push(r.map_err(|e| format!("读取轮胎配方行失败: {e}"))?);
    }
    Ok(result)
}

pub fn upsert_custom_preset_db(
    conn: &Connection,
    mut preset: TyrePreset,
) -> Result<Vec<TyrePreset>, String> {
    preset.id = preset.id.trim().to_string();
    preset.name = preset.name.trim().to_string();
    preset.category = preset.category.trim().to_string();

    if preset.id.is_empty() {
        return Err("配方 ID 不能为空".to_string());
    }
    if preset.name.is_empty() {
        return Err("配方名称不能为空".to_string());
    }
    if preset.category.is_empty() {
        preset.category = "Custom".to_string();
    }

    if !preset.hot_min_bar.is_finite()
        || !preset.hot_target_bar.is_finite()
        || !preset.hot_max_bar.is_finite()
        || !preset.cold_ref_bar.is_finite()
        || !preset.temp_min_c.is_finite()
        || !preset.temp_max_c.is_finite()
        || !preset.k_factor.is_finite()
    {
        return Err("配方参数包含无效浮点数".to_string());
    }

    if preset.hot_min_bar <= 0.0 || preset.cold_ref_bar <= 0.0 {
        return Err("胎压参数必须大于 0 bar".to_string());
    }
    if preset.hot_max_bar > 15.0 || preset.cold_ref_bar > 15.0 {
        return Err("胎压参数超出合理范围（≤ 15.0 bar）".to_string());
    }
    if !(preset.hot_min_bar <= preset.hot_target_bar && preset.hot_target_bar <= preset.hot_max_bar)
    {
        return Err("热态胎压窗口需满足：最低热压 <= 目标热压 <= 最高热压".to_string());
    }
    if preset.temp_min_c < -50.0 || preset.temp_max_c > 300.0 {
        return Err("胎温窗口超出合理范围（-50 ~ 300 °C）".to_string());
    }
    if preset.temp_min_c >= preset.temp_max_c {
        return Err("胎温窗口需满足：最低工作温度 < 最高工作温度".to_string());
    }
    if preset.k_factor < 0.0 || preset.k_factor > 0.05 {
        return Err("温度补偿系数 K 需在 0.000 ~ 0.050 bar/°C 范围内".to_string());
    }
    preset.k_factor = normalize_zero(preset.k_factor);

    let existing_builtin: Option<i64> = conn
        .query_row(
            "SELECT is_builtin FROM tyre_presets WHERE id = ?1",
            params![preset.id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("检查配方存在性失败: {e}"))?;

    if existing_builtin == Some(1) {
        return Err("内置轮胎配方不可覆盖修改，请使用新的自定义 ID".to_string());
    }

    // Force custom presets to have is_builtin = false
    preset.is_builtin = false;

    conn.execute(
        "INSERT INTO tyre_presets (
            id, name, category, hot_target_bar, hot_min_bar, hot_max_bar,
            cold_ref_bar, temp_min_c, temp_max_c, k_factor, is_builtin, notes
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11)
        ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            category = excluded.category,
            hot_target_bar = excluded.hot_target_bar,
            hot_min_bar = excluded.hot_min_bar,
            hot_max_bar = excluded.hot_max_bar,
            cold_ref_bar = excluded.cold_ref_bar,
            temp_min_c = excluded.temp_min_c,
            temp_max_c = excluded.temp_max_c,
            k_factor = excluded.k_factor,
            is_builtin = 0,
            notes = excluded.notes
        WHERE tyre_presets.is_builtin = 0",
        params![
            preset.id,
            preset.name,
            preset.category,
            preset.hot_target_bar,
            preset.hot_min_bar,
            preset.hot_max_bar,
            preset.cold_ref_bar,
            preset.temp_min_c,
            preset.temp_max_c,
            preset.k_factor,
            preset.notes,
        ],
    )
    .map_err(|e| format!("保存自定义轮胎配方失败: {e}"))?;

    list_presets_db(conn)
}

pub fn delete_custom_preset_db(conn: &Connection, id: &str) -> Result<Vec<TyrePreset>, String> {
    let id = id.trim();
    if id.is_empty() {
        return Err("配方 ID 不能为空".to_string());
    }

    let existing_builtin: Option<i64> = conn
        .query_row(
            "SELECT is_builtin FROM tyre_presets WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("查询待删除配方失败: {e}"))?;

    match existing_builtin {
        None => return Err(format!("未找到 ID 为 '{id}' 的配方")),
        Some(1) => return Err("内置轮胎配方受保护，不允许删除".to_string()),
        Some(_) => {}
    }

    conn.execute(
        "DELETE FROM tyre_presets WHERE id = ?1 AND is_builtin = 0",
        params![id],
    )
    .map_err(|e| format!("删除自定义配方失败: {e}"))?;

    list_presets_db(conn)
}

#[tauri::command]
pub fn list_tyre_presets(app_state: State<'_, AppState>) -> Result<Vec<TyrePreset>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    list_presets_db(&conn)
}

/// Match a logged compound string against known presets (exact, then substring).
pub fn match_preset<'a>(presets: &'a [TyrePreset], compound: &str) -> Option<&'a TyrePreset> {
    let trimmed = compound.trim();
    if trimmed.is_empty() {
        return None;
    }
    presets
        .iter()
        .find(|p| p.name.eq_ignore_ascii_case(trimmed))
        .or_else(|| {
            presets
                .iter()
                .find(|p| trimmed.contains(&p.name) || p.name.contains(trimmed))
        })
}

/// Match a preset by immutable `preset_id` first, falling back to compound name
/// matching for legacy records that lack a `preset_id`.
pub fn match_preset_by_id_or_name<'a>(
    presets: &'a [TyrePreset],
    preset_id: Option<&str>,
    compound: &str,
) -> Option<&'a TyrePreset> {
    if let Some(pid) = preset_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(found) = presets.iter().find(|p| p.id == pid) {
            return Some(found);
        }
    }
    match_preset(presets, compound)
}

fn validate_json_path(file_path: &Path, label: &str) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err(format!("{label}不能为空"));
    }
    if raw.contains('\0') {
        return Err(format!("{label}包含非法空字符"));
    }
    if file_path.is_dir() {
        return Err(format!("{label}是目录: {}", file_path.display()));
    }
    let is_json = file_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("json"));
    if !is_json {
        return Err(format!("{label}必须以 .json 结尾"));
    }
    Ok(())
}

pub fn export_custom_presets_json_to_path(
    conn: &Connection,
    file_path: &Path,
) -> Result<usize, String> {
    validate_json_path(file_path, "配方导出路径")?;
    let custom: Vec<TyrePreset> = list_presets_db(conn)?
        .into_iter()
        .filter(|p| !p.is_builtin)
        .collect();
    let json = serde_json::to_string_pretty(&custom)
        .map_err(|e| format!("序列化自定义轮胎配方失败: {e}"))?;
    crate::storage::atomic_write_bytes(file_path, json.as_bytes())?;
    Ok(custom.len())
}

pub fn import_custom_presets_json_from_path(
    conn: &Connection,
    file_path: &Path,
) -> Result<Vec<TyrePreset>, String> {
    validate_json_path(file_path, "配方导入路径")?;
    if !file_path.is_file() {
        return Err(format!("配方导入文件不存在: {}", file_path.display()));
    }
    let bytes = std::fs::read(file_path).map_err(|e| format!("读取配方导入文件失败: {e}"))?;
    let raw = std::str::from_utf8(&bytes)
        .map_err(|e| format!("配方导入文件不是有效的 UTF-8 文本: {e}"))?;
    let contents = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let presets: Vec<TyrePreset> =
        serde_json::from_str(contents).map_err(|e| format!("解析配方导入 JSON 失败: {e}"))?;
    if presets.is_empty() {
        return list_presets_db(conn);
    }

    conn.execute_batch("SAVEPOINT sp_import_custom_presets;")
        .map_err(|e| format!("开启导入事务失败: {e}"))?;
    let result = (|| -> Result<(), String> {
        for preset in presets {
            upsert_custom_preset_db(conn, preset)?;
        }
        Ok(())
    })();
    match result {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT sp_import_custom_presets;")
                .map_err(|e| format!("提交导入事务失败: {e}"))?;
            list_presets_db(conn)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_import_custom_presets; RELEASE SAVEPOINT sp_import_custom_presets;",
            );
            Err(err)
        }
    }
}

#[tauri::command]
pub fn export_custom_presets_json(
    app_state: State<'_, AppState>,
    file_path: String,
) -> Result<usize, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    export_custom_presets_json_to_path(&conn, Path::new(&file_path))
}

#[tauri::command]
pub fn import_custom_presets_json(
    app_state: State<'_, AppState>,
    file_path: String,
) -> Result<Vec<TyrePreset>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    import_custom_presets_json_from_path(&conn, Path::new(&file_path))
}

#[tauri::command]
pub fn upsert_custom_tyre_preset(
    app_state: State<'_, AppState>,
    preset: TyrePreset,
) -> Result<Vec<TyrePreset>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    upsert_custom_preset_db(&conn, preset)
}

#[tauri::command]
pub fn delete_custom_tyre_preset(
    app_state: State<'_, AppState>,
    id: String,
) -> Result<Vec<TyrePreset>, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    delete_custom_preset_db(&conn, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_db;

    fn setup_mem_db() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        init_db(&conn).expect("init_db");
        conn
    }

    #[test]
    fn test_builtin_presets_count_and_idempotent_seeding() {
        let builtins = parse_builtin_presets().expect("parse builtin presets");
        assert_eq!(builtins.len(), 10);
        assert_eq!(builtins[0].id, "pirelli_gt3_dhf");
        assert!(builtins.iter().all(|p| p.is_builtin));

        let conn = setup_mem_db();
        seed_builtin_presets(&conn).expect("second seed should be idempotent");
        let list = list_presets_db(&conn).expect("list presets");
        assert_eq!(list.len(), 10);
    }

    #[test]
    fn test_custom_preset_upsert_validation_and_delete_protection() {
        let conn = setup_mem_db();

        let custom = TyrePreset {
            id: "custom_hoosier_r7".to_string(),
            name: "Hoosier R7 (Custom)".to_string(),
            category: "Slick".to_string(),
            hot_target_bar: 2.05,
            hot_min_bar: 1.98,
            hot_max_bar: 2.12,
            cold_ref_bar: 1.65,
            temp_min_c: 75.0,
            temp_max_c: 95.0,
            k_factor: 0.007,
            is_builtin: true, // Should be forced to false
            notes: "测试自定义配方".to_string(),
        };

        let after_insert = upsert_custom_preset_db(&conn, custom).expect("upsert custom");
        assert_eq!(after_insert.len(), 11);
        let saved = after_insert
            .iter()
            .find(|p| p.id == "custom_hoosier_r7")
            .expect("custom preset exists");
        assert!(!saved.is_builtin);

        // Reject overwriting builtin
        let mut hijack = saved.clone();
        hijack.id = "pirelli_gt3_dhf".to_string();
        assert!(upsert_custom_preset_db(&conn, hijack).is_err());

        // Reject invalid window
        let mut bad_window = saved.clone();
        bad_window.hot_target_bar = 2.50;
        assert!(upsert_custom_preset_db(&conn, bad_window).is_err());

        // Reject deleting builtin
        assert!(delete_custom_preset_db(&conn, "pirelli_gt3_dhf").is_err());

        // Delete custom succeeds
        let after_delete =
            delete_custom_preset_db(&conn, "custom_hoosier_r7").expect("delete custom");
        assert_eq!(after_delete.len(), 10);
    }

    #[test]
    fn test_all_builtin_presets_sanity_and_metrology() {
        use std::collections::HashSet;

        let builtins = parse_builtin_presets().expect("parse builtin presets");
        assert_eq!(builtins.len(), 10);

        let mut ids = HashSet::new();
        for p in &builtins {
            assert!(!p.id.trim().is_empty());
            assert!(ids.insert(p.id.as_str()), "duplicate preset id: {}", p.id);
            assert!(!p.name.trim().is_empty());
            assert!(!p.category.trim().is_empty());
            assert!(p.is_builtin);

            // Strict SI bounds and realistic motorsport windows
            assert!(p.cold_ref_bar.is_finite() && p.cold_ref_bar > 0.3 && p.cold_ref_bar < 3.0);
            assert!(p.hot_min_bar.is_finite() && p.hot_min_bar > p.cold_ref_bar);
            assert!(p.hot_target_bar >= p.hot_min_bar && p.hot_target_bar <= p.hot_max_bar);
            assert!(p.hot_max_bar < 3.5);
            assert!(p.temp_min_c > 0.0 && p.temp_min_c < p.temp_max_c && p.temp_max_c <= 150.0);
            assert!(p.k_factor > 0.0 && p.k_factor <= 0.02);

            // Strictly bar & °C (never psi / °F)
            let combined = format!("{} {} {}", p.name, p.category, p.notes);
            assert!(!combined.to_ascii_lowercase().contains("psi"));
            assert!(!combined.contains("°F"));
        }
    }

    #[test]
    fn test_custom_preset_validation_edges_trim_and_update() {
        let conn = setup_mem_db();

        let base = TyrePreset {
            id: "  custom_edge  ".to_string(),
            name: "  Custom Edge  ".to_string(),
            category: "   ".to_string(), // defaults to "Custom"
            hot_target_bar: 2.00,
            hot_min_bar: 1.95,
            hot_max_bar: 2.05,
            cold_ref_bar: 1.60,
            temp_min_c: 70.0,
            temp_max_c: 90.0,
            k_factor: 0.0, // allowed zero compensation
            is_builtin: true,
            notes: "edge test".to_string(),
        };

        let list = upsert_custom_preset_db(&conn, base.clone()).expect("valid custom");
        let saved = list.iter().find(|p| p.id == "custom_edge").unwrap();
        assert_eq!(saved.name, "Custom Edge");
        assert_eq!(saved.category, "Custom");
        assert!(!saved.is_builtin);

        // Updating existing custom preset works and keeps is_builtin = false
        let mut updated = saved.clone();
        updated.notes = "updated notes".to_string();
        updated.is_builtin = true;
        let list2 = upsert_custom_preset_db(&conn, updated).expect("update custom");
        assert_eq!(list2.len(), 11);
        let resaved = list2.iter().find(|p| p.id == "custom_edge").unwrap();
        assert_eq!(resaved.notes, "updated notes");
        assert!(!resaved.is_builtin);

        // Validation error cases
        let invalid_cases: Vec<TyrePreset> = vec![
            TyrePreset {
                id: "   ".to_string(),
                ..base.clone()
            },
            TyrePreset {
                name: "".to_string(),
                ..base.clone()
            },
            TyrePreset {
                hot_min_bar: 0.0,
                ..base.clone()
            },
            TyrePreset {
                cold_ref_bar: -1.0,
                ..base.clone()
            },
            TyrePreset {
                hot_max_bar: 16.0,
                ..base.clone()
            },
            TyrePreset {
                cold_ref_bar: 16.0,
                ..base.clone()
            },
            TyrePreset {
                hot_min_bar: 2.10,
                hot_target_bar: 2.00,
                hot_max_bar: 2.20,
                ..base.clone()
            },
            TyrePreset {
                temp_min_c: 90.0,
                temp_max_c: 90.0,
                ..base.clone()
            },
            TyrePreset {
                temp_min_c: 95.0,
                temp_max_c: 90.0,
                ..base.clone()
            },
            TyrePreset {
                temp_min_c: -60.0,
                ..base.clone()
            },
            TyrePreset {
                temp_max_c: 350.0,
                ..base.clone()
            },
            TyrePreset {
                k_factor: -0.001,
                ..base.clone()
            },
            TyrePreset {
                k_factor: 0.06,
                ..base.clone()
            },
            TyrePreset {
                hot_target_bar: f64::NAN,
                ..base.clone()
            },
            TyrePreset {
                k_factor: f64::INFINITY,
                ..base.clone()
            },
        ];
        for case in invalid_cases {
            assert!(upsert_custom_preset_db(&conn, case).is_err());
        }

        // Delete trims whitespace, protects built-ins with whitespace, rejects empty/missing
        assert!(delete_custom_preset_db(&conn, "   ").is_err());
        assert!(delete_custom_preset_db(&conn, "  pirelli_gt3_dhf  ").is_err());
        assert!(delete_custom_preset_db(&conn, "does_not_exist").is_err());
        let after_del = delete_custom_preset_db(&conn, "  custom_edge  ").expect("trimmed delete");
        assert_eq!(after_del.len(), 10);
    }

    #[test]
    fn test_custom_presets_json_export_import_roundtrip_and_protection() {
        use std::fs;

        let dir = std::env::temp_dir().join(format!("pitwall_presets_json_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let json_path = dir.join("custom_presets.json");

        let conn = setup_mem_db();
        let custom = |id: &str, target: f64| TyrePreset {
            id: id.to_string(),
            name: format!("Custom {id}"),
            category: "Slick".to_string(),
            hot_target_bar: target,
            hot_min_bar: target - 0.05,
            hot_max_bar: target + 0.05,
            cold_ref_bar: 1.60,
            temp_min_c: 70.0,
            temp_max_c: 90.0,
            k_factor: 0.007,
            is_builtin: false,
            notes: "custom".to_string(),
        };
        upsert_custom_preset_db(&conn, custom("custom_a", 2.00)).unwrap();
        upsert_custom_preset_db(&conn, custom("custom_b", 2.10)).unwrap();

        let exported = export_custom_presets_json_to_path(&conn, &json_path).unwrap();
        assert_eq!(exported, 2);
        let raw = fs::read_to_string(&json_path).unwrap();
        let parsed: Vec<TyrePreset> = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.len(), 2);
        assert!(parsed.iter().all(|p| !p.is_builtin));
        assert!(!raw.contains("pirelli_gt3_dhf"));

        // Import into a fresh database restores custom presets alongside built-ins
        let fresh = setup_mem_db();
        let after_import = import_custom_presets_json_from_path(&fresh, &json_path).unwrap();
        assert_eq!(after_import.len(), 12);
        assert!(after_import
            .iter()
            .any(|p| p.id == "custom_a" && !p.is_builtin));
        assert!(after_import
            .iter()
            .any(|p| p.id == "custom_b" && !p.is_builtin));

        // Import containing a built-in id is rejected atomically and never overwrites built-in
        let hijack_path = dir.join("hijack.json");
        let hijack = vec![
            custom("custom_should_not_persist", 2.20),
            TyrePreset {
                id: "pirelli_gt3_dhf".to_string(),
                name: "Hijacked".to_string(),
                category: "Slick".to_string(),
                hot_target_bar: 9.0,
                hot_min_bar: 8.0,
                hot_max_bar: 10.0,
                cold_ref_bar: 5.0,
                temp_min_c: 10.0,
                temp_max_c: 20.0,
                k_factor: 0.01,
                is_builtin: true,
                notes: "hijack".to_string(),
            },
        ];
        fs::write(&hijack_path, serde_json::to_string_pretty(&hijack).unwrap()).unwrap();
        assert!(import_custom_presets_json_from_path(&fresh, &hijack_path).is_err());
        let list = list_presets_db(&fresh).unwrap();
        let builtin = list.iter().find(|p| p.id == "pirelli_gt3_dhf").unwrap();
        assert_eq!(builtin.name, "Pirelli P Zero DHF (GT3 光头胎)");
        assert!((builtin.hot_target_bar - 1.85).abs() < 1e-9);
        assert!(builtin.is_builtin);
        assert!(!list.iter().any(|p| p.id == "custom_should_not_persist"));

        // Empty array is a no-op returning the current preset list
        let empty_path = dir.join("empty.json");
        fs::write(&empty_path, "[]").unwrap();
        assert_eq!(
            import_custom_presets_json_from_path(&fresh, &empty_path)
                .unwrap()
                .len(),
            12
        );

        // Invalid JSON and missing files rejected
        let bad_path = dir.join("bad.json");
        fs::write(&bad_path, "{ not json").unwrap();
        assert!(import_custom_presets_json_from_path(&fresh, &bad_path).is_err());
        assert!(import_custom_presets_json_from_path(&fresh, &dir.join("missing.json")).is_err());

        // Path validation
        assert!(export_custom_presets_json_to_path(&conn, Path::new("")).is_err());
        assert!(export_custom_presets_json_to_path(&conn, Path::new("   ")).is_err());
        assert!(export_custom_presets_json_to_path(&conn, Path::new("bad\0.json")).is_err());
        assert!(export_custom_presets_json_to_path(&conn, &dir).is_err());
        assert!(export_custom_presets_json_to_path(&conn, &dir.join("out.txt")).is_err());
        assert!(import_custom_presets_json_from_path(&fresh, Path::new("")).is_err());
        assert!(import_custom_presets_json_from_path(&fresh, &dir.join("in.txt")).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_match_preset_by_id_or_name_prefers_id_and_falls_back_to_name() {
        let builtins = parse_builtin_presets().expect("parse builtin presets");
        let by_id = match_preset_by_id_or_name(
            &builtins,
            Some("pirelli_gt3_dhf"),
            "Completely Different English Label",
        )
        .expect("should match by preset_id even with localized/english name");
        assert_eq!(by_id.id, "pirelli_gt3_dhf");

        let by_name_fallback =
            match_preset_by_id_or_name(&builtins, None, "Pirelli P Zero DHF (GT3 光头胎)")
                .expect("legacy record without preset_id falls back to name");
        assert_eq!(by_name_fallback.id, "pirelli_gt3_dhf");

        assert!(match_preset_by_id_or_name(&builtins, None, "Unknown English Tire").is_none());
    }
}
