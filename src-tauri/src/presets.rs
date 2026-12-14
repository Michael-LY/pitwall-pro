use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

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
    if !(preset.hot_min_bar <= preset.hot_target_bar && preset.hot_target_bar <= preset.hot_max_bar)
    {
        return Err("热态胎压窗口需满足：最低热压 <= 目标热压 <= 最高热压".to_string());
    }
    if preset.temp_min_c > preset.temp_max_c {
        return Err("胎温窗口需满足：最低工作温度 <= 最高工作温度".to_string());
    }
    if preset.k_factor < 0.0 {
        return Err("温度补偿系数 K 不能为负数".to_string());
    }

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
}
