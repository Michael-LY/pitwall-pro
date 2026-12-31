use rusqlite::{params, Connection, OptionalExtension};

use crate::physics::FourWheelValues;

use super::{validate_new_setup_snapshot, NewSetupSnapshot, SetupSnapshot, SetupSnapshotWheel};

const SNAPSHOT_SELECT_COLUMNS: &str = "
    id, name, preset_id, track_name, tyre_set_code, calc_direction,
    atm_pressure_bar, ambient_temp_c, track_temp_c, base_ambient_temp_c, target_ambient_temp_c,
    temp_comp_k_factor, cold_temp_c, hot_temp_c,
    fl_cold_bar, fl_hot_target_bar, fl_hot_temp_c, fl_k_factor,
    fr_cold_bar, fr_hot_target_bar, fr_hot_temp_c, fr_k_factor,
    rl_cold_bar, rl_hot_target_bar, rl_hot_temp_c, rl_k_factor,
    rr_cold_bar, rr_hot_target_bar, rr_hot_temp_c, rr_k_factor,
    notes, created_at, updated_at
";

fn current_timestamp() -> String {
    chrono::Local::now()
        .format("%Y-%m-%dT%H:%M:%S%.3f")
        .to_string()
}

fn row_to_setup_snapshot(row: &rusqlite::Row<'_>) -> rusqlite::Result<SetupSnapshot> {
    Ok(SetupSnapshot {
        id: row.get(0)?,
        name: row.get(1)?,
        preset_id: row.get(2)?,
        track_name: row.get(3)?,
        tyre_set_code: row.get(4)?,
        calc_direction: row.get(5)?,
        atm_pressure_bar: row.get(6)?,
        ambient_temp_c: row.get(7)?,
        track_temp_c: row.get(8)?,
        base_ambient_temp_c: row.get(9)?,
        target_ambient_temp_c: row.get(10)?,
        temp_comp_k_factor: row.get(11)?,
        cold_temp_c: row.get(12)?,
        hot_temp_c: row.get(13)?,
        wheels: FourWheelValues {
            fl: SetupSnapshotWheel {
                cold_bar: row.get(14)?,
                hot_target_bar: row.get(15)?,
                hot_temp_c: row.get(16)?,
                k_factor: row.get(17)?,
            },
            fr: SetupSnapshotWheel {
                cold_bar: row.get(18)?,
                hot_target_bar: row.get(19)?,
                hot_temp_c: row.get(20)?,
                k_factor: row.get(21)?,
            },
            rl: SetupSnapshotWheel {
                cold_bar: row.get(22)?,
                hot_target_bar: row.get(23)?,
                hot_temp_c: row.get(24)?,
                k_factor: row.get(25)?,
            },
            rr: SetupSnapshotWheel {
                cold_bar: row.get(26)?,
                hot_target_bar: row.get(27)?,
                hot_temp_c: row.get(28)?,
                k_factor: row.get(29)?,
            },
        },
        notes: row.get(30)?,
        created_at: row.get(31)?,
        updated_at: row.get(32)?,
    })
}

fn trim_snapshot(mut snapshot: NewSetupSnapshot) -> NewSetupSnapshot {
    snapshot.name = snapshot.name.trim().to_string();
    snapshot.preset_id = snapshot.preset_id.trim().to_string();
    snapshot.track_name = snapshot.track_name.trim().to_string();
    snapshot.tyre_set_code = snapshot.tyre_set_code.trim().to_string();
    snapshot.calc_direction = snapshot.calc_direction.trim().to_string();
    snapshot.notes = snapshot.notes.trim().to_string();
    snapshot
}

pub fn save_setup_snapshot_db(
    conn: &Connection,
    snapshot: NewSetupSnapshot,
) -> Result<SetupSnapshot, String> {
    let snapshot = trim_snapshot(snapshot);
    validate_new_setup_snapshot(&snapshot)?;

    let now = current_timestamp();
    let existing: Option<(i64, String)> = conn
        .query_row(
            "SELECT id, created_at FROM setup_snapshots WHERE name = ?1",
            params![snapshot.name],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("查询保存方案失败: {e}"))?;

    let (id, created_at) = match existing {
        Some((id, created_at)) => {
            conn.execute(
                "UPDATE setup_snapshots SET
                    preset_id = ?2, track_name = ?3, tyre_set_code = ?4, calc_direction = ?5,
                    atm_pressure_bar = ?6, ambient_temp_c = ?7, track_temp_c = ?8,
                    base_ambient_temp_c = ?9, target_ambient_temp_c = ?10,
                    temp_comp_k_factor = ?11, cold_temp_c = ?12, hot_temp_c = ?13,
                    fl_cold_bar = ?14, fl_hot_target_bar = ?15, fl_hot_temp_c = ?16, fl_k_factor = ?17,
                    fr_cold_bar = ?18, fr_hot_target_bar = ?19, fr_hot_temp_c = ?20, fr_k_factor = ?21,
                    rl_cold_bar = ?22, rl_hot_target_bar = ?23, rl_hot_temp_c = ?24, rl_k_factor = ?25,
                    rr_cold_bar = ?26, rr_hot_target_bar = ?27, rr_hot_temp_c = ?28, rr_k_factor = ?29,
                    notes = ?30, updated_at = ?31
                 WHERE id = ?1",
                params![
                    id,
                    snapshot.preset_id,
                    snapshot.track_name,
                    snapshot.tyre_set_code,
                    snapshot.calc_direction,
                    snapshot.atm_pressure_bar,
                    snapshot.ambient_temp_c,
                    snapshot.track_temp_c,
                    snapshot.base_ambient_temp_c,
                    snapshot.target_ambient_temp_c,
                    snapshot.temp_comp_k_factor,
                    snapshot.cold_temp_c,
                    snapshot.hot_temp_c,
                    snapshot.wheels.fl.cold_bar,
                    snapshot.wheels.fl.hot_target_bar,
                    snapshot.wheels.fl.hot_temp_c,
                    snapshot.wheels.fl.k_factor,
                    snapshot.wheels.fr.cold_bar,
                    snapshot.wheels.fr.hot_target_bar,
                    snapshot.wheels.fr.hot_temp_c,
                    snapshot.wheels.fr.k_factor,
                    snapshot.wheels.rl.cold_bar,
                    snapshot.wheels.rl.hot_target_bar,
                    snapshot.wheels.rl.hot_temp_c,
                    snapshot.wheels.rl.k_factor,
                    snapshot.wheels.rr.cold_bar,
                    snapshot.wheels.rr.hot_target_bar,
                    snapshot.wheels.rr.hot_temp_c,
                    snapshot.wheels.rr.k_factor,
                    snapshot.notes,
                    now,
                ],
            )
            .map_err(|e| format!("更新保存方案失败: {e}"))?;
            (id, created_at)
        }
        None => {
            conn.execute(
                "INSERT INTO setup_snapshots (
                    name, preset_id, track_name, tyre_set_code, calc_direction,
                    atm_pressure_bar, ambient_temp_c, track_temp_c, base_ambient_temp_c,
                    target_ambient_temp_c, temp_comp_k_factor, cold_temp_c, hot_temp_c,
                    fl_cold_bar, fl_hot_target_bar, fl_hot_temp_c, fl_k_factor,
                    fr_cold_bar, fr_hot_target_bar, fr_hot_temp_c, fr_k_factor,
                    rl_cold_bar, rl_hot_target_bar, rl_hot_temp_c, rl_k_factor,
                    rr_cold_bar, rr_hot_target_bar, rr_hot_temp_c, rr_k_factor,
                    notes, created_at, updated_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                    ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25,
                    ?26, ?27, ?28, ?29, ?30, ?31, ?32
                )",
                params![
                    snapshot.name,
                    snapshot.preset_id,
                    snapshot.track_name,
                    snapshot.tyre_set_code,
                    snapshot.calc_direction,
                    snapshot.atm_pressure_bar,
                    snapshot.ambient_temp_c,
                    snapshot.track_temp_c,
                    snapshot.base_ambient_temp_c,
                    snapshot.target_ambient_temp_c,
                    snapshot.temp_comp_k_factor,
                    snapshot.cold_temp_c,
                    snapshot.hot_temp_c,
                    snapshot.wheels.fl.cold_bar,
                    snapshot.wheels.fl.hot_target_bar,
                    snapshot.wheels.fl.hot_temp_c,
                    snapshot.wheels.fl.k_factor,
                    snapshot.wheels.fr.cold_bar,
                    snapshot.wheels.fr.hot_target_bar,
                    snapshot.wheels.fr.hot_temp_c,
                    snapshot.wheels.fr.k_factor,
                    snapshot.wheels.rl.cold_bar,
                    snapshot.wheels.rl.hot_target_bar,
                    snapshot.wheels.rl.hot_temp_c,
                    snapshot.wheels.rl.k_factor,
                    snapshot.wheels.rr.cold_bar,
                    snapshot.wheels.rr.hot_target_bar,
                    snapshot.wheels.rr.hot_temp_c,
                    snapshot.wheels.rr.k_factor,
                    snapshot.notes,
                    now,
                    now,
                ],
            )
            .map_err(|e| format!("保存方案失败: {e}"))?;
            (conn.last_insert_rowid(), now.clone())
        }
    };

    Ok(SetupSnapshot {
        id,
        name: snapshot.name,
        preset_id: snapshot.preset_id,
        track_name: snapshot.track_name,
        tyre_set_code: snapshot.tyre_set_code,
        calc_direction: snapshot.calc_direction,
        atm_pressure_bar: snapshot.atm_pressure_bar,
        ambient_temp_c: snapshot.ambient_temp_c,
        track_temp_c: snapshot.track_temp_c,
        base_ambient_temp_c: snapshot.base_ambient_temp_c,
        target_ambient_temp_c: snapshot.target_ambient_temp_c,
        temp_comp_k_factor: snapshot.temp_comp_k_factor,
        cold_temp_c: snapshot.cold_temp_c,
        hot_temp_c: snapshot.hot_temp_c,
        wheels: snapshot.wheels,
        notes: snapshot.notes,
        created_at,
        updated_at: now,
    })
}

pub fn list_setup_snapshots_db(conn: &Connection) -> Result<Vec<SetupSnapshot>, String> {
    let sql = format!(
        "SELECT {SNAPSHOT_SELECT_COLUMNS} FROM setup_snapshots ORDER BY updated_at DESC, id DESC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("查询保存方案列表失败: {e}"))?;
    let rows = stmt
        .query_map([], row_to_setup_snapshot)
        .map_err(|e| format!("查询保存方案列表失败: {e}"))?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row.map_err(|e| format!("读取保存方案失败: {e}"))?);
    }
    Ok(result)
}

pub fn delete_setup_snapshot_db(conn: &Connection, id: i64) -> Result<(), String> {
    if id <= 0 {
        return Err(format!("无效的方案 ID: {id}"));
    }
    let affected = conn
        .execute("DELETE FROM setup_snapshots WHERE id = ?1", params![id])
        .map_err(|e| format!("删除保存方案失败: {e}"))?;
    if affected == 0 {
        return Err(format!("未找到 ID 为 {id} 的保存方案"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_db;

    fn wheel(cold: f64) -> SetupSnapshotWheel {
        SetupSnapshotWheel {
            cold_bar: cold,
            hot_target_bar: 1.85,
            hot_temp_c: 90.0,
            k_factor: 0.0065,
        }
    }

    fn sample_snapshot(name: &str) -> NewSetupSnapshot {
        NewSetupSnapshot {
            name: name.to_string(),
            preset_id: "pirelli_dhf_gt3".to_string(),
            track_name: "上海国际赛车场".to_string(),
            tyre_set_code: "SET-S1".to_string(),
            calc_direction: "HotToCold".to_string(),
            atm_pressure_bar: 1.013,
            ambient_temp_c: 24.0,
            track_temp_c: 34.0,
            base_ambient_temp_c: 20.0,
            target_ambient_temp_c: 28.0,
            temp_comp_k_factor: 0.0065,
            cold_temp_c: 22.0,
            hot_temp_c: 88.0,
            wheels: FourWheelValues {
                fl: wheel(1.44),
                fr: wheel(1.46),
                rl: wheel(1.45),
                rr: wheel(1.46),
            },
            notes: "baseline".to_string(),
        }
    }

    #[test]
    fn test_save_list_update_by_name_and_delete() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let a = save_setup_snapshot_db(&conn, sample_snapshot("  Spa Q1  ")).unwrap();
        assert_eq!(a.name, "Spa Q1");
        assert!(a.id > 0);
        assert!(!a.created_at.is_empty());
        assert_eq!(a.created_at, a.updated_at);
        assert_eq!(a.wheels.fl.cold_bar, 1.44);

        // Force deterministic timestamps to test update refresh + ordering
        conn.execute(
            "UPDATE setup_snapshots SET created_at = '2026-01-01T00:00:00.000', updated_at = '2026-01-01T00:00:00.000' WHERE id = ?1",
            params![a.id],
        )
        .unwrap();
        let b = save_setup_snapshot_db(&conn, sample_snapshot("Monza Race")).unwrap();
        conn.execute(
            "UPDATE setup_snapshots SET created_at = '2026-01-02T00:00:00.000', updated_at = '2026-01-02T00:00:00.000' WHERE id = ?1",
            params![b.id],
        )
        .unwrap();

        let listed = list_setup_snapshots_db(&conn).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].name, "Monza Race");
        assert_eq!(listed[1].name, "Spa Q1");

        // Upsert by name keeps the id and created_at, refreshes fields and updated_at
        let mut updated_input = sample_snapshot("Spa Q1");
        updated_input.notes = "updated".to_string();
        updated_input.calc_direction = "ColdToHot".to_string();
        updated_input.wheels.rr.cold_bar = 1.50;
        let updated = save_setup_snapshot_db(&conn, updated_input).unwrap();
        assert_eq!(updated.id, a.id);
        assert_eq!(updated.created_at, "2026-01-01T00:00:00.000");
        assert_ne!(updated.updated_at, updated.created_at);
        assert_eq!(updated.notes, "updated");
        assert_eq!(updated.calc_direction, "ColdToHot");
        assert_eq!(updated.wheels.rr.cold_bar, 1.50);
        assert_eq!(list_setup_snapshots_db(&conn).unwrap().len(), 2);

        delete_setup_snapshot_db(&conn, b.id).unwrap();
        let listed = list_setup_snapshots_db(&conn).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, a.id);

        assert!(delete_setup_snapshot_db(&conn, b.id).is_err());
        assert!(delete_setup_snapshot_db(&conn, 0).is_err());
        assert!(delete_setup_snapshot_db(&conn, -1).is_err());
    }

    #[test]
    fn test_list_ordering_updated_at_desc_then_id_desc() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let first = save_setup_snapshot_db(&conn, sample_snapshot("A")).unwrap();
        let second = save_setup_snapshot_db(&conn, sample_snapshot("B")).unwrap();
        let third = save_setup_snapshot_db(&conn, sample_snapshot("C")).unwrap();

        conn.execute(
            "UPDATE setup_snapshots SET updated_at = '2026-03-01T10:00:00.000' WHERE id = ?1",
            params![first.id],
        )
        .unwrap();
        conn.execute(
            "UPDATE setup_snapshots SET updated_at = '2026-03-02T10:00:00.000' WHERE id = ?1",
            params![second.id],
        )
        .unwrap();
        conn.execute(
            "UPDATE setup_snapshots SET updated_at = '2026-03-02T10:00:00.000' WHERE id = ?1",
            params![third.id],
        )
        .unwrap();

        let names: Vec<String> = list_setup_snapshots_db(&conn)
            .unwrap()
            .into_iter()
            .map(|s| s.name)
            .collect();
        assert_eq!(names, vec!["C", "B", "A"]);
    }

    #[test]
    fn test_snapshot_validation_rejections() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let base = sample_snapshot("Valid");

        let mut cases: Vec<(&str, NewSetupSnapshot)> = Vec::new();
        let mut s = base.clone();
        s.name = "   ".to_string();
        cases.push(("empty name", s));
        let mut s = base.clone();
        s.name = "x".repeat(81);
        cases.push(("name too long", s));
        let mut s = base.clone();
        s.name = "bad\0name".to_string();
        cases.push(("name NUL", s));
        let mut s = base.clone();
        s.preset_id = "  ".to_string();
        cases.push(("empty preset", s));
        let mut s = base.clone();
        s.track_name = "".to_string();
        cases.push(("empty track", s));
        let mut s = base.clone();
        s.tyre_set_code = " ".to_string();
        cases.push(("empty set code", s));
        let mut s = base.clone();
        s.tyre_set_code = "SET\0BAD".to_string();
        cases.push(("set code NUL", s));
        let mut s = base.clone();
        s.calc_direction = "Sideways".to_string();
        cases.push(("bad direction", s));
        let mut s = base.clone();
        s.ambient_temp_c = f64::NAN;
        cases.push(("NaN ambient", s));
        let mut s = base.clone();
        s.track_temp_c = 501.0;
        cases.push(("track temp high", s));
        let mut s = base.clone();
        s.base_ambient_temp_c = -300.0;
        cases.push(("base ambient low", s));
        let mut s = base.clone();
        s.target_ambient_temp_c = f64::INFINITY;
        cases.push(("target ambient inf", s));
        let mut s = base.clone();
        s.cold_temp_c = -274.0;
        cases.push(("cold temp low", s));
        let mut s = base.clone();
        s.hot_temp_c = f64::NAN;
        cases.push(("hot temp NaN", s));
        let mut s = base.clone();
        s.atm_pressure_bar = 0.0;
        cases.push(("atm low", s));
        let mut s = base.clone();
        s.atm_pressure_bar = 5.0;
        cases.push(("atm high", s));
        let mut s = base.clone();
        s.temp_comp_k_factor = 0.0;
        cases.push(("k factor zero", s));
        let mut s = base.clone();
        s.temp_comp_k_factor = f64::NAN;
        cases.push(("k factor NaN", s));
        let mut s = base.clone();
        s.wheels.fl.cold_bar = -0.1;
        cases.push(("wheel cold negative", s));
        let mut s = base.clone();
        s.wheels.fr.hot_target_bar = 25.0;
        cases.push(("wheel hot high", s));
        let mut s = base.clone();
        s.wheels.rl.hot_temp_c = 501.0;
        cases.push(("wheel temp high", s));
        let mut s = base.clone();
        s.wheels.rr.k_factor = -1.0;
        cases.push(("wheel k negative", s));
        let mut s = base.clone();
        s.notes = "bad\0notes".to_string();
        cases.push(("notes NUL", s));

        for (label, bad) in cases {
            assert!(
                save_setup_snapshot_db(&conn, bad).is_err(),
                "case {label} should be rejected"
            );
        }
        assert!(list_setup_snapshots_db(&conn).unwrap().is_empty());

        // Boundary values accepted: max name length 80, zero cold pressure, k factor > 0
        let mut ok = base;
        ok.name = "n".repeat(80);
        ok.wheels.fl.cold_bar = 0.0;
        ok.temp_comp_k_factor = 0.0001;
        assert!(save_setup_snapshot_db(&conn, ok).is_ok());
    }
}
