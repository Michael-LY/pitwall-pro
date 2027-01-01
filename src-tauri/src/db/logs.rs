use rusqlite::{params, params_from_iter, types::Value, Connection, OptionalExtension};

use super::{
    row_to_measurement_log, validate_new_log, LogFilterOptions, LogQueryFilter, MeasurementLog,
    NewMeasurementLog, PagedMeasurementLogs, LOG_SELECT_COLUMNS,
};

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
    log.preset_id = log
        .preset_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    validate_new_log(&log)?;

    conn.execute_batch("SAVEPOINT sp_save_measurement_log;")
        .map_err(|e| format!("开启数据库事务失败: {e}"))?;

    let insert_res: Result<i64, String> = (|| {
        conn.execute(
            "INSERT OR IGNORE INTO tyre_sets (set_code, compound, created_date, notes)
             VALUES (?1, ?2, ?3, '')",
            params![log.tyre_set_code, log.tyre_compound, log.log_date],
        )
        .map_err(|e| format!("自动登记轮胎编号失败: {e}"))?;

        if !log.tyre_compound.is_empty() {
            conn.execute(
                "UPDATE tyre_sets
                 SET compound = ?2
                 WHERE set_code = ?1 AND TRIM(compound) = ''",
                params![log.tyre_set_code, log.tyre_compound],
            )
            .map_err(|e| format!("补全轮胎配方信息失败: {e}"))?;
        }

        conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fl_hot_actual_bar, fl_temp_i, fl_temp_m, fl_temp_o,
                fr_cold_bar, fr_hot_target_bar, fr_hot_actual_bar, fr_temp_i, fr_temp_m, fr_temp_o,
                rl_cold_bar, rl_hot_target_bar, rl_hot_actual_bar, rl_temp_i, rl_temp_m, rl_temp_o,
                rr_cold_bar, rr_hot_target_bar, rr_hot_actual_bar, rr_temp_i, rr_temp_m, rr_temp_o,
                notes, preset_id
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10,
                ?11, ?12, ?13, ?14, ?15, ?16,
                ?17, ?18, ?19, ?20, ?21, ?22,
                ?23, ?24, ?25, ?26, ?27, ?28,
                ?29, ?30, ?31, ?32, ?33, ?34,
                ?35, ?36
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
                log.preset_id,
            ],
        )
        .map_err(|e| format!("保存测量记录失败: {e}"))?;

        Ok(conn.last_insert_rowid())
    })();

    let id = match insert_res {
        Ok(id) => {
            if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_save_measurement_log;") {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_save_measurement_log; RELEASE SAVEPOINT sp_save_measurement_log;",
                );
                return Err(format!("提交数据库事务失败: {e}"));
            }
            id
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_save_measurement_log; RELEASE SAVEPOINT sp_save_measurement_log;",
            );
            return Err(err);
        }
    };

    Ok(MeasurementLog {
        id,
        log_date: log.log_date,
        log_time: log.log_time,
        track_name: log.track_name,
        session_name: log.session_name,
        stage: log.stage,
        tyre_set_code: log.tyre_set_code,
        tyre_compound: log.tyre_compound,
        preset_id: log.preset_id,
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

pub(super) fn build_log_filter_clause(filter: &LogQueryFilter) -> (String, Vec<Value>) {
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
    if let Some(stage) = filter.stage {
        conditions.push("stage = ?".to_string());
        values.push(Value::Text(stage.as_str().to_string()));
    }

    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", conditions.join(" AND "))
    };

    (where_clause, values)
}

/// Builds the `ORDER BY` clause from a strict column whitelist. Any unknown
/// `sort_by` falls back to `dateTime`; only `asc` is honored for `sort_dir`,
/// everything else defaults to `desc`. Raw user input is never interpolated.
fn build_order_by_clause(filter: &LogQueryFilter) -> String {
    let dir = match filter.sort_dir.as_deref() {
        Some("asc") => "ASC",
        _ => "DESC",
    };
    match filter.sort_by.as_deref() {
        Some("trackName") => format!("ORDER BY track_name {dir}, id {dir}"),
        Some("sessionName") => format!("ORDER BY session_name {dir}, id {dir}"),
        Some("tyreSetCode") => format!("ORDER BY tyre_set_code {dir}, id {dir}"),
        Some("ambientTempC") => format!("ORDER BY ambient_temp_c {dir}, id {dir}"),
        Some("trackTempC") => format!("ORDER BY track_temp_c {dir}, id {dir}"),
        // "dateTime" and any invalid value fall back to chronological order
        _ => format!("ORDER BY log_date {dir}, log_time {dir}, id {dir}"),
    }
}

fn query_measurement_logs_with_where(
    conn: &Connection,
    filter: &LogQueryFilter,
    where_clause: &str,
    mut values: Vec<Value>,
) -> Result<Vec<MeasurementLog>, String> {
    let limit_clause = match (filter.limit, filter.offset) {
        (Some(limit), Some(offset)) => {
            values.push(Value::Integer(i64::from(limit)));
            values.push(Value::Integer(i64::from(offset)));
            " LIMIT ? OFFSET ?".to_string()
        }
        (Some(limit), None) => {
            values.push(Value::Integer(i64::from(limit)));
            " LIMIT ?".to_string()
        }
        (None, Some(offset)) => {
            values.push(Value::Integer(i64::from(offset)));
            " LIMIT -1 OFFSET ?".to_string()
        }
        (None, None) => String::new(),
    };

    let order_by = build_order_by_clause(filter);
    let sql = format!(
        "SELECT {LOG_SELECT_COLUMNS} FROM measurement_logs {where_clause} {order_by}{limit_clause}"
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

pub fn query_measurement_logs_db(
    conn: &Connection,
    filter: &LogQueryFilter,
) -> Result<Vec<MeasurementLog>, String> {
    let (where_clause, values) = build_log_filter_clause(filter);
    query_measurement_logs_with_where(conn, filter, &where_clause, values)
}

pub fn query_measurement_logs_paged_db(
    conn: &Connection,
    filter: &LogQueryFilter,
) -> Result<PagedMeasurementLogs, String> {
    let (where_clause, values) = build_log_filter_clause(filter);
    let count_sql = format!("SELECT COUNT(*) FROM measurement_logs {where_clause}");
    let total: i64 = conn
        .query_row(&count_sql, params_from_iter(values.iter()), |row| {
            row.get(0)
        })
        .map_err(|e| format!("统计测量记录失败: {e}"))?;
    let items = query_measurement_logs_with_where(conn, filter, &where_clause, values)?;
    Ok(PagedMeasurementLogs {
        items,
        total: total.max(0) as usize,
    })
}

fn distinct_log_column(conn: &Connection, column: &str) -> Result<Vec<String>, String> {
    let sql = format!(
        "SELECT DISTINCT {column} FROM measurement_logs WHERE TRIM({column}) <> '' ORDER BY {column} ASC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("查询筛选项失败: {e}"))?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| format!("查询筛选项失败: {e}"))?;
    let mut options = Vec::new();
    for row in rows {
        options.push(row.map_err(|e| format!("读取筛选项失败: {e}"))?);
    }
    Ok(options)
}

pub fn list_log_filter_options_db(conn: &Connection) -> Result<LogFilterOptions, String> {
    Ok(LogFilterOptions {
        tracks: distinct_log_column(conn, "track_name")?,
        sessions: distinct_log_column(conn, "session_name")?,
        tyre_set_codes: distinct_log_column(conn, "tyre_set_code")?,
    })
}

pub fn delete_measurement_log_db(conn: &Connection, id: i64) -> Result<(), String> {
    if id <= 0 {
        return Err(format!("无效的测量记录 ID: {id}"));
    }
    let affected = conn
        .execute("DELETE FROM measurement_logs WHERE id = ?1", params![id])
        .map_err(|e| format!("删除测量记录失败: {e}"))?;
    if affected == 0 {
        return Err(format!("未找到 ID 为 {id} 的测量记录"));
    }
    Ok(())
}

pub fn delete_measurement_logs_batch_db(conn: &Connection, ids: &[i64]) -> Result<usize, String> {
    if ids.is_empty() {
        return Ok(0);
    }
    let mut unique_ids: Vec<i64> = Vec::with_capacity(ids.len());
    for &id in ids {
        if id <= 0 {
            return Err(format!("无效的测量记录 ID: {id}"));
        }
        if !unique_ids.contains(&id) {
            unique_ids.push(id);
        }
    }

    conn.execute_batch("SAVEPOINT sp_delete_measurement_logs_batch;")
        .map_err(|e| format!("开启数据库事务失败: {e}"))?;

    let result = (|| -> Result<usize, String> {
        let mut deleted = 0usize;
        for id in &unique_ids {
            let affected = conn
                .execute("DELETE FROM measurement_logs WHERE id = ?1", params![id])
                .map_err(|e| format!("删除测量记录失败: {e}"))?;
            if affected == 0 {
                return Err(format!("未找到 ID 为 {id} 的测量记录"));
            }
            deleted += affected;
        }
        Ok(deleted)
    })();

    match result {
        Ok(count) => {
            if let Err(e) =
                conn.execute_batch("RELEASE SAVEPOINT sp_delete_measurement_logs_batch;")
            {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_delete_measurement_logs_batch; RELEASE SAVEPOINT sp_delete_measurement_logs_batch;",
                );
                return Err(format!("提交数据库事务失败: {e}"));
            }
            Ok(count)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_delete_measurement_logs_batch; RELEASE SAVEPOINT sp_delete_measurement_logs_batch;",
            );
            Err(err)
        }
    }
}

pub fn update_measurement_log_db(
    conn: &Connection,
    id: i64,
    mut log: NewMeasurementLog,
) -> Result<MeasurementLog, String> {
    if id <= 0 {
        return Err(format!("无效的测量记录 ID: {id}"));
    }
    log.log_date = log.log_date.trim().to_string();
    log.log_time = log.log_time.trim().to_string();
    log.track_name = log.track_name.trim().to_string();
    log.session_name = log.session_name.trim().to_string();
    log.tyre_set_code = log.tyre_set_code.trim().to_string();
    log.tyre_compound = log.tyre_compound.trim().to_string();
    log.preset_id = log
        .preset_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    validate_new_log(&log)?;

    let exists: Option<i64> = conn
        .query_row(
            "SELECT id FROM measurement_logs WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("查询测量记录失败: {e}"))?;
    if exists.is_none() {
        return Err(format!("未找到 ID 为 {id} 的测量记录"));
    }

    conn.execute_batch("SAVEPOINT sp_update_measurement_log;")
        .map_err(|e| format!("开启数据库事务失败: {e}"))?;

    let update_res: Result<(), String> = (|| {
        conn.execute(
            "INSERT OR IGNORE INTO tyre_sets (set_code, compound, created_date, notes)
             VALUES (?1, ?2, ?3, '')",
            params![log.tyre_set_code, log.tyre_compound, log.log_date],
        )
        .map_err(|e| format!("自动登记轮胎编号失败: {e}"))?;

        if !log.tyre_compound.is_empty() {
            conn.execute(
                "UPDATE tyre_sets
                 SET compound = ?2
                 WHERE set_code = ?1 AND TRIM(compound) = ''",
                params![log.tyre_set_code, log.tyre_compound],
            )
            .map_err(|e| format!("补全轮胎配方信息失败: {e}"))?;
        }

        conn.execute(
            "UPDATE measurement_logs SET
                log_date = ?2, log_time = ?3, track_name = ?4, session_name = ?5, stage = ?6,
                tyre_set_code = ?7, tyre_compound = ?8,
                ambient_temp_c = ?9, track_temp_c = ?10, atm_pressure_bar = ?11,
                fl_cold_bar = ?12, fl_hot_target_bar = ?13, fl_hot_actual_bar = ?14, fl_temp_i = ?15, fl_temp_m = ?16, fl_temp_o = ?17,
                fr_cold_bar = ?18, fr_hot_target_bar = ?19, fr_hot_actual_bar = ?20, fr_temp_i = ?21, fr_temp_m = ?22, fr_temp_o = ?23,
                rl_cold_bar = ?24, rl_hot_target_bar = ?25, rl_hot_actual_bar = ?26, rl_temp_i = ?27, rl_temp_m = ?28, rl_temp_o = ?29,
                rr_cold_bar = ?30, rr_hot_target_bar = ?31, rr_hot_actual_bar = ?32, rr_temp_i = ?33, rr_temp_m = ?34, rr_temp_o = ?35,
                notes = ?36, preset_id = ?37
             WHERE id = ?1",
            params![
                id,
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
                log.preset_id,
            ],
        )
        .map_err(|e| format!("更新测量记录失败: {e}"))?;

        Ok(())
    })();

    match update_res {
        Ok(()) => {
            if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_update_measurement_log;") {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_update_measurement_log; RELEASE SAVEPOINT sp_update_measurement_log;",
                );
                return Err(format!("提交数据库事务失败: {e}"));
            }
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_update_measurement_log; RELEASE SAVEPOINT sp_update_measurement_log;",
            );
            return Err(err);
        }
    }

    Ok(MeasurementLog {
        id,
        log_date: log.log_date,
        log_time: log.log_time,
        track_name: log.track_name,
        session_name: log.session_name,
        stage: log.stage,
        tyre_set_code: log.tyre_set_code,
        tyre_compound: log.tyre_compound,
        preset_id: log.preset_id,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::sample_log;
    use crate::db::{export_logs_csv_to_path, get_tyre_sets_summary_db, init_db, MeasurementStage};
    use std::fs;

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
    fn test_save_transaction_atomicity_and_compound_backfill() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        conn.execute_batch(
            "CREATE TRIGGER fail_log_insert
             BEFORE INSERT ON measurement_logs
             BEGIN
                 SELECT RAISE(ABORT, 'simulated failure');
             END;",
        )
        .unwrap();

        let res = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-ROLLBACK",
                "",
            ),
        );
        assert!(res.is_err());

        // Savepoint rollback must leave zero orphan rows in tyre_sets
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tyre_sets WHERE set_code = 'SET-ROLLBACK'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);

        conn.execute_batch("DROP TRIGGER fail_log_insert;").unwrap();

        let mut l1 = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::ColdSet,
            "SET-BF",
            "",
        );
        l1.tyre_compound = "   ".to_string();
        save_measurement_log_db(&conn, l1).unwrap();

        let mut l2 = sample_log(
            "2026-05-01",
            "10:00",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-BF",
            "",
        );
        l2.tyre_compound = "Michelin Cup 2 R".to_string();
        save_measurement_log_db(&conn, l2).unwrap();

        let mut l3 = sample_log(
            "2026-05-01",
            "11:00",
            "FP2",
            MeasurementStage::HotPitIn,
            "SET-BF",
            "",
        );
        l3.tyre_compound = "Should Not Overwrite".to_string();
        save_measurement_log_db(&conn, l3).unwrap();

        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(sets[0].compound, "Michelin Cup 2 R");
    }

    #[test]
    fn test_validation_dates_times_bounds_and_nul() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        // Leap year + HH:MM:SS accepted, hot_actual = 0.0 (flat tyre) accepted
        let mut ok_log = sample_log(
            "2024-02-29",
            "09:30:45",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-OK",
            "",
        );
        ok_log.fl.hot_actual_bar = Some(0.0);
        assert!(save_measurement_log_db(&conn, ok_log).is_ok());

        let base = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-V",
            "",
        );

        for bad_date in ["", "2026-13-45", "2026-5-1", "2026-02-29", "not-a-date"] {
            let mut l = base.clone();
            l.log_date = bad_date.to_string();
            assert!(
                save_measurement_log_db(&conn, l).is_err(),
                "date {bad_date} should fail"
            );
        }
        for bad_time in ["", "25:00", "9:30", "12:60", "12:30:99"] {
            let mut l = base.clone();
            l.log_time = bad_time.to_string();
            assert!(
                save_measurement_log_db(&conn, l).is_err(),
                "time {bad_time} should fail"
            );
        }

        let mut bad_nan = base.clone();
        bad_nan.ambient_temp_c = f64::NAN;
        assert!(save_measurement_log_db(&conn, bad_nan).is_err());

        let mut bad_inf = base.clone();
        bad_inf.fr.temp_m = Some(f64::INFINITY);
        assert!(save_measurement_log_db(&conn, bad_inf).is_err());

        for bad_atm in [0.0, -1.0, 1013.0, f64::NEG_INFINITY] {
            let mut l = base.clone();
            l.atm_pressure_bar = bad_atm;
            assert!(save_measurement_log_db(&conn, l).is_err());
        }

        let mut below_abs_zero = base.clone();
        below_abs_zero.track_temp_c = -274.0;
        assert!(save_measurement_log_db(&conn, below_abs_zero).is_err());

        let mut too_hot = base.clone();
        too_hot.fl.temp_i = Some(501.0);
        assert!(save_measurement_log_db(&conn, too_hot).is_err());

        let mut neg_hot = base.clone();
        neg_hot.rl.hot_actual_bar = Some(-0.1);
        assert!(save_measurement_log_db(&conn, neg_hot).is_err());

        let mut over_press = base.clone();
        over_press.rr.cold_bar = 25.0;
        assert!(save_measurement_log_db(&conn, over_press).is_err());

        let mut nul_notes = base.clone();
        nul_notes.notes = "hello\0world".to_string();
        assert!(save_measurement_log_db(&conn, nul_notes).is_err());

        assert!(delete_measurement_log_db(&conn, 0).is_err());
        assert!(delete_measurement_log_db(&conn, -5).is_err());
        assert!(delete_measurement_log_db(&conn, 99999).is_err());
    }

    #[test]
    fn test_query_parameterization_wildcards_unicode_and_sorting() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let sqli = "' OR '1'='1; DROP TABLE measurement_logs; --";
        let mut l1 = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::ColdSet,
            "S1",
            sqli,
        );
        l1.track_name = "Nürburgring 🏎️ 鈴鹿".to_string();
        save_measurement_log_db(&conn, l1).unwrap();

        let l2 = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::HotPitIn,
            "S2",
            "100%_wet\\line",
        );
        save_measurement_log_db(&conn, l2).unwrap();

        let l3 = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::PostBleed,
            "S2",
            "plain note",
        );
        save_measurement_log_db(&conn, l3).unwrap();

        // Empty / whitespace filter returns all in DESC order (date, time, id)
        let all = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("   ".to_string()),
                track_name: Some("".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].stage, MeasurementStage::PostBleed);
        assert_eq!(all[1].stage, MeasurementStage::HotPitIn);
        assert_eq!(all[2].stage, MeasurementStage::ColdSet);

        // SQLi payload is treated literally
        let sqli_res = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some(sqli.to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(sqli_res.len(), 1);
        assert_eq!(sqli_res[0].track_name, "Nürburgring 🏎️ 鈴鹿");

        // Wildcards %, _, \ match only literal characters (note l1's sqli contains '_' in measurement_logs)
        for (wc, expected_count) in [("%", 1), ("_", 2), ("\\", 1), ("100%_wet\\line", 1)] {
            let wc_res = query_measurement_logs_db(
                &conn,
                &LogQueryFilter {
                    keyword: Some(wc.to_string()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(
                wc_res.len(),
                expected_count,
                "wildcard {wc} should only match rows with literal character"
            );
            assert!(
                wc_res.iter().all(|r| r.notes != "plain note"),
                "wildcard {wc} must not match unrelated plain note"
            );
        }

        // Unicode / emoji search
        let uni_res = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("🏎️".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(uni_res.len(), 1);

        // Reversed date range & invalid date string return empty cleanly
        assert!(query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                start_date: Some("2026-06-01".to_string()),
                end_date: Some("2026-05-01".to_string()),
                ..Default::default()
            },
        )
        .unwrap()
        .is_empty());
        assert!(query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                start_date: Some("invalid-date".to_string()),
                ..Default::default()
            },
        )
        .unwrap()
        .is_empty());
    }

    #[test]
    fn test_corrupt_rows_return_err_without_panicking() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        conn.execute(
            "INSERT INTO tyre_sets (set_code, compound, created_date, notes) VALUES ('BAD', 'X', '2026-05-01', '')",
            [],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
            ) VALUES (
                '2026-05-01', '09:00', 'Spa', 'FP1', 'BOGUS_STAGE', 'BAD', 'X',
                20.0, 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, ''
            )",
            [],
        )
        .unwrap();
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default()).is_err());

        conn.execute("DELETE FROM measurement_logs", []).unwrap();
        conn.execute(
            "INSERT INTO measurement_logs (
                log_date, log_time, track_name, session_name, stage, tyre_set_code, tyre_compound,
                ambient_temp_c, track_temp_c, atm_pressure_bar,
                fl_cold_bar, fl_hot_target_bar, fr_cold_bar, fr_hot_target_bar,
                rl_cold_bar, rl_hot_target_bar, rr_cold_bar, rr_hot_target_bar, notes
            ) VALUES (
                '2026-05-01', '09:00', 'Spa', 'FP1', 'COLD_SET', 'BAD', 'X',
                'corrupt-text', 28.0, 1.013, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, 1.4, 1.8, ''
            )",
            [],
        )
        .unwrap();
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default()).is_err());
    }

    #[test]
    fn test_heat_cycle_ledger_and_delete_behavior() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let l_cold = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "LEDGER",
                "",
            ),
        )
        .unwrap();
        let l_bleed = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:30",
                "FP1",
                MeasurementStage::PostBleed,
                "LEDGER",
                "",
            ),
        )
        .unwrap();
        let l_hot = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "LEDGER",
                "",
            ),
        )
        .unwrap();

        let s = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(s[0].heat_cycles, 1);
        assert_eq!(s[0].total_logs, 3);
        assert_eq!(s[0].last_used_date.as_deref(), Some("2026-05-01"));

        delete_measurement_log_db(&conn, l_hot.id).unwrap();
        let s = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(s[0].heat_cycles, 0);
        assert_eq!(s[0].total_logs, 2);

        delete_measurement_log_db(&conn, l_cold.id).unwrap();
        delete_measurement_log_db(&conn, l_bleed.id).unwrap();
        let s = get_tyre_sets_summary_db(&conn).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].heat_cycles, 0);
        assert_eq!(s[0].total_logs, 0);
        assert_eq!(s[0].last_used_date, None);
    }

    #[test]
    fn test_update_measurement_log_success_trim_and_validation_bounds() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let saved = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-UP",
                "old",
            ),
        )
        .unwrap();

        let mut updated_input = sample_log(
            "2026-05-02",
            "14:30:15",
            "FP2",
            MeasurementStage::HotPitIn,
            "  SET-UP-NEW  ",
            "updated note",
        );
        updated_input.track_name = "  Spa-Francorchamps  ".to_string();
        updated_input.tyre_compound = "  Michelin Cup 2 R  ".to_string();
        updated_input.ambient_temp_c = 21.5;
        updated_input.track_temp_c = 31.5;
        updated_input.fl.hot_actual_bar = Some(1.90);

        let updated = update_measurement_log_db(&conn, saved.id, updated_input).unwrap();
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.log_date, "2026-05-02");
        assert_eq!(updated.log_time, "14:30:15");
        assert_eq!(updated.track_name, "Spa-Francorchamps");
        assert_eq!(updated.session_name, "FP2");
        assert_eq!(updated.stage, MeasurementStage::HotPitIn);
        assert_eq!(updated.tyre_set_code, "SET-UP-NEW");
        assert_eq!(updated.tyre_compound, "Michelin Cup 2 R");
        assert_eq!(updated.notes, "updated note");
        assert_eq!(updated.fl.hot_actual_bar, Some(1.90));

        let fetched = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(fetched.len(), 1);
        assert_eq!(fetched[0], updated);

        // Auto-registered new tyre set with compound
        let sets = get_tyre_sets_summary_db(&conn).unwrap();
        let new_set = sets.iter().find(|s| s.set_code == "SET-UP-NEW").unwrap();
        assert_eq!(new_set.compound, "Michelin Cup 2 R");
        assert_eq!(new_set.total_logs, 1);

        let base = sample_log(
            "2026-05-02",
            "14:30",
            "FP2",
            MeasurementStage::HotPitIn,
            "SET-UP-NEW",
            "",
        );
        let mut bad_temp = base.clone();
        bad_temp.ambient_temp_c = -300.0;
        assert!(update_measurement_log_db(&conn, saved.id, bad_temp).is_err());
        let mut bad_pressure = base.clone();
        bad_pressure.rr.cold_bar = 25.0;
        assert!(update_measurement_log_db(&conn, saved.id, bad_pressure).is_err());
        let mut bad_tyre_temp = base.clone();
        bad_tyre_temp.fl.temp_i = Some(501.0);
        assert!(update_measurement_log_db(&conn, saved.id, bad_tyre_temp).is_err());
        let mut bad_atm = base.clone();
        bad_atm.atm_pressure_bar = 1013.0;
        assert!(update_measurement_log_db(&conn, saved.id, bad_atm).is_err());
        let mut bad_date = base.clone();
        bad_date.log_date = "2026-02-30".to_string();
        assert!(update_measurement_log_db(&conn, saved.id, bad_date).is_err());
        let mut bad_nul = base.clone();
        bad_nul.notes = "bad\0note".to_string();
        assert!(update_measurement_log_db(&conn, saved.id, bad_nul).is_err());

        // Failed updates leave the persisted row untouched
        let after_fail = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(after_fail[0], updated);

        // Invalid and missing ids rejected without creating orphan tyre sets
        assert!(update_measurement_log_db(&conn, 0, base.clone()).is_err());
        assert!(update_measurement_log_db(&conn, -3, base.clone()).is_err());
        let mut missing = base;
        missing.tyre_set_code = "NO-ORPHAN".to_string();
        assert!(update_measurement_log_db(&conn, 99999, missing).is_err());
        let orphan_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tyre_sets WHERE set_code = 'NO-ORPHAN'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(orphan_count, 0);
    }

    #[test]
    fn test_delete_measurement_logs_batch_atomic_and_validation() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let l1 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-B1",
                "",
            ),
        )
        .unwrap();
        let l2 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-B1",
                "",
            ),
        )
        .unwrap();
        let l3 = save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "11:00",
                "FP1",
                MeasurementStage::PostBleed,
                "SET-B1",
                "",
            ),
        )
        .unwrap();

        // Empty list is a no-op
        assert_eq!(delete_measurement_logs_batch_db(&conn, &[]).unwrap(), 0);

        // Invalid ids rejected before deleting anything
        assert!(delete_measurement_logs_batch_db(&conn, &[l1.id, 0]).is_err());
        assert!(delete_measurement_logs_batch_db(&conn, &[l1.id, -2]).is_err());
        assert_eq!(
            query_measurement_logs_db(&conn, &LogQueryFilter::default())
                .unwrap()
                .len(),
            3
        );

        // Missing id anywhere in the batch rolls back the whole batch (atomic)
        assert!(delete_measurement_logs_batch_db(&conn, &[l1.id, 99999]).is_err());
        assert_eq!(
            query_measurement_logs_db(&conn, &LogQueryFilter::default())
                .unwrap()
                .len(),
            3
        );

        // Duplicate ids are deduplicated
        assert_eq!(
            delete_measurement_logs_batch_db(&conn, &[l1.id, l1.id]).unwrap(),
            1
        );
        let remaining = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(remaining.len(), 2);

        // Mid-batch SQLite failure rolls back earlier deletions in the same batch
        conn.execute_batch(&format!(
            "CREATE TRIGGER fail_batch_delete BEFORE DELETE ON measurement_logs
             WHEN OLD.id = {}
             BEGIN SELECT RAISE(ABORT, 'simulated batch failure'); END;",
            l3.id
        ))
        .unwrap();
        assert!(delete_measurement_logs_batch_db(&conn, &[l2.id, l3.id]).is_err());
        let after_trigger = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(after_trigger.len(), 2);
        assert!(after_trigger.iter().any(|l| l.id == l2.id));
        assert!(after_trigger.iter().any(|l| l.id == l3.id));

        conn.execute_batch("DROP TRIGGER fail_batch_delete;")
            .unwrap();
        assert_eq!(
            delete_measurement_logs_batch_db(&conn, &[l2.id, l3.id]).unwrap(),
            2
        );
        assert!(query_measurement_logs_db(&conn, &LogQueryFilter::default())
            .unwrap()
            .is_empty());
    }

    #[test]
    fn test_query_filter_stage_limit_offset_and_serde_defaults() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-Q",
                "",
            ),
        )
        .unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "10:00",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-Q",
                "",
            ),
        )
        .unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "11:00",
                "FP1",
                MeasurementStage::PostBleed,
                "SET-Q",
                "",
            ),
        )
        .unwrap();

        let hot_only = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                stage: Some(MeasurementStage::HotPitIn),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(hot_only.len(), 1);
        assert_eq!(hot_only[0].stage, MeasurementStage::HotPitIn);

        let limited = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                limit: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(limited.len(), 1);
        assert_eq!(limited[0].stage, MeasurementStage::PostBleed);

        let page = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                limit: Some(1),
                offset: Some(1),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].stage, MeasurementStage::HotPitIn);

        let offset_only = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                offset: Some(2),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(offset_only.len(), 1);
        assert_eq!(offset_only[0].stage, MeasurementStage::ColdSet);

        let zero_limit = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                limit: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(zero_limit.is_empty());

        // Serde accepts optional new fields and defaults them when missing
        let parsed: LogQueryFilter =
            serde_json::from_str(r#"{"stage":"HOT_PIT_IN","limit":2,"offset":1}"#).unwrap();
        assert_eq!(parsed.stage, Some(MeasurementStage::HotPitIn));
        assert_eq!(parsed.limit, Some(2));
        assert_eq!(parsed.offset, Some(1));
        let legacy: LogQueryFilter = serde_json::from_str("{}").unwrap();
        assert!(legacy.stage.is_none());
        assert!(legacy.limit.is_none());
        assert!(legacy.offset.is_none());
    }

    #[test]
    fn test_query_measurement_logs_paged_and_filter_options() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let entries = [
            (
                "2026-05-01",
                "09:00",
                "上海国际赛车场",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-A",
            ),
            (
                "2026-05-01",
                "10:00",
                "上海国际赛车场",
                "FP1",
                MeasurementStage::HotPitIn,
                "SET-A",
            ),
            (
                "2026-05-01",
                "11:00",
                "上海国际赛车场",
                "FP2",
                MeasurementStage::HotPitIn,
                "SET-A",
            ),
            (
                "2026-05-02",
                "09:00",
                "Monza",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-B",
            ),
            (
                "2026-05-02",
                "10:00",
                "Spa",
                "FP3",
                MeasurementStage::PostBleed,
                "SET-C",
            ),
        ];
        for (date, time, track, session, stage, set_code) in entries {
            let mut log = sample_log(date, time, session, stage, set_code, "");
            log.track_name = track.to_string();
            save_measurement_log_db(&conn, log).unwrap();
        }

        let empty_conn = Connection::open_in_memory().unwrap();
        init_db(&empty_conn).unwrap();
        let empty_options = list_log_filter_options_db(&empty_conn).unwrap();
        assert!(empty_options.tracks.is_empty() && empty_options.sessions.is_empty());
        assert!(empty_options.tyre_set_codes.is_empty());

        let first_filter = LogQueryFilter {
            limit: Some(2),
            offset: Some(0),
            ..Default::default()
        };
        let first_page = query_measurement_logs_paged_db(&conn, &first_filter).unwrap();
        assert_eq!(first_page.total, 5);
        assert_eq!(first_page.items.len(), 2);
        assert_eq!(
            first_page.items,
            query_measurement_logs_db(&conn, &first_filter).unwrap()
        );

        let second_page = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(2),
                offset: Some(2),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(second_page.total, 5);
        assert_eq!(second_page.items.len(), 2);
        assert_ne!(first_page.items, second_page.items);

        let last_page = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(2),
                offset: Some(4),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(last_page.total, 5);
        assert_eq!(last_page.items.len(), 1);

        let beyond = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(2),
                offset: Some(50),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(beyond.total, 5);
        assert!(beyond.items.is_empty());

        let filtered_filter = LogQueryFilter {
            track_name: Some("上海国际赛车场".to_string()),
            stage: Some(MeasurementStage::HotPitIn),
            limit: Some(1),
            ..Default::default()
        };
        let filtered = query_measurement_logs_paged_db(&conn, &filtered_filter).unwrap();
        assert_eq!(filtered.total, 2);
        assert_eq!(filtered.items.len(), 1);
        assert_eq!(filtered.items[0].stage, MeasurementStage::HotPitIn);
        assert_eq!(
            query_measurement_logs_db(
                &conn,
                &LogQueryFilter {
                    track_name: Some("上海国际赛车场".to_string()),
                    stage: Some(MeasurementStage::HotPitIn),
                    ..Default::default()
                }
            )
            .unwrap()
            .len(),
            2
        );

        let keyword_paged = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                keyword: Some("Monza".to_string()),
                limit: Some(10),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(keyword_paged.total, 1);
        assert_eq!(keyword_paged.items.len(), 1);

        let zero_limit = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                limit: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(zero_limit.total, 5);
        assert!(zero_limit.items.is_empty());

        let options = list_log_filter_options_db(&conn).unwrap();
        let mut expected_tracks = vec![
            "Monza".to_string(),
            "Spa".to_string(),
            "上海国际赛车场".to_string(),
        ];
        expected_tracks.sort();
        assert_eq!(options.tracks, expected_tracks);
        let mut expected_sessions = vec!["FP1".to_string(), "FP2".to_string(), "FP3".to_string()];
        expected_sessions.sort();
        assert_eq!(options.sessions, expected_sessions);
        assert_eq!(
            options.tyre_set_codes,
            vec![
                "SET-A".to_string(),
                "SET-B".to_string(),
                "SET-C".to_string()
            ]
        );
    }

    #[test]
    fn test_query_sort_whitelist_direction_and_tiebreak() {
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let mut a = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::HotPitIn,
            "SET-2",
            "A",
        );
        a.track_name = "B".to_string();
        a.ambient_temp_c = 30.0;
        a.track_temp_c = 40.0;
        let a = save_measurement_log_db(&conn, a).unwrap();

        let mut b = sample_log(
            "2026-05-01",
            "09:00",
            "FP1",
            MeasurementStage::ColdSet,
            "SET-1",
            "B",
        );
        b.track_name = "A".to_string();
        b.ambient_temp_c = 20.0;
        b.track_temp_c = 30.0;
        let b = save_measurement_log_db(&conn, b).unwrap();

        let mut c = sample_log(
            "2026-05-01",
            "11:00",
            "FP3",
            MeasurementStage::PostBleed,
            "SET-3",
            "C",
        );
        c.track_name = "C".to_string();
        c.ambient_temp_c = 25.0;
        c.track_temp_c = 35.0;
        let c = save_measurement_log_db(&conn, c).unwrap();

        let mut d = sample_log(
            "2026-05-01",
            "11:00",
            "FP3",
            MeasurementStage::PostBleed,
            "SET-3",
            "D",
        );
        d.track_name = "C".to_string();
        d.ambient_temp_c = 25.0;
        d.track_temp_c = 35.0;
        let d = save_measurement_log_db(&conn, d).unwrap();

        let ids_for = |filter: &LogQueryFilter| -> Vec<i64> {
            query_measurement_logs_db(&conn, filter)
                .unwrap()
                .into_iter()
                .map(|l| l.id)
                .collect()
        };
        let filter = |sort_by: &str, sort_dir: &str| LogQueryFilter {
            sort_by: Some(sort_by.to_string()),
            sort_dir: Some(sort_dir.to_string()),
            ..Default::default()
        };

        // dateTime sorts by (log_date, log_time) with id as tie-break
        assert_eq!(
            ids_for(&filter("dateTime", "asc")),
            vec![b.id, c.id, d.id, a.id]
        );
        assert_eq!(
            ids_for(&filter("dateTime", "desc")),
            vec![a.id, d.id, c.id, b.id]
        );

        for (sort_by, asc, desc) in [
            (
                "trackName",
                vec![b.id, a.id, c.id, d.id],
                vec![d.id, c.id, a.id, b.id],
            ),
            (
                "sessionName",
                vec![b.id, a.id, c.id, d.id],
                vec![d.id, c.id, a.id, b.id],
            ),
            (
                "tyreSetCode",
                vec![b.id, a.id, c.id, d.id],
                vec![d.id, c.id, a.id, b.id],
            ),
            (
                "ambientTempC",
                vec![b.id, c.id, d.id, a.id],
                vec![a.id, d.id, c.id, b.id],
            ),
            (
                "trackTempC",
                vec![b.id, c.id, d.id, a.id],
                vec![a.id, d.id, c.id, b.id],
            ),
        ] {
            assert_eq!(
                ids_for(&filter(sort_by, "asc")),
                asc,
                "sort_by {sort_by} asc"
            );
            assert_eq!(
                ids_for(&filter(sort_by, "desc")),
                desc,
                "sort_by {sort_by} desc"
            );
        }

        // Invalid sort_by falls back to dateTime; invalid sort_dir falls back to desc
        assert_eq!(
            ids_for(&filter("notes; DROP TABLE measurement_logs; --", "asc")),
            vec![b.id, c.id, d.id, a.id]
        );
        assert_eq!(
            ids_for(&filter("trackName", "sideways")),
            vec![d.id, c.id, a.id, b.id]
        );

        // Paged query uses the same ordering
        let paged = query_measurement_logs_paged_db(
            &conn,
            &LogQueryFilter {
                sort_by: Some("trackName".to_string()),
                sort_dir: Some("asc".to_string()),
                limit: Some(2),
                offset: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(paged.total, 4);
        assert_eq!(
            paged.items.iter().map(|l| l.id).collect::<Vec<_>>(),
            vec![b.id, a.id]
        );

        // Serde accepts sort fields and defaults them when missing
        let parsed: LogQueryFilter =
            serde_json::from_str(r#"{"sortBy":"trackName","sortDir":"asc"}"#).unwrap();
        assert_eq!(parsed.sort_by.as_deref(), Some("trackName"));
        assert_eq!(parsed.sort_dir.as_deref(), Some("asc"));
        let legacy: LogQueryFilter = serde_json::from_str("{}").unwrap();
        assert!(legacy.sort_by.is_none());
        assert!(legacy.sort_dir.is_none());
    }
}
