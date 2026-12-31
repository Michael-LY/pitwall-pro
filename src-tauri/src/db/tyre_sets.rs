use rusqlite::{params, Connection, OptionalExtension};

use super::{ensure_no_nul, TyreSetSummary};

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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::sample_log;
    use crate::db::{
        init_db, query_measurement_logs_db, save_measurement_log_db, LogQueryFilter,
        MeasurementStage,
    };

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
}
