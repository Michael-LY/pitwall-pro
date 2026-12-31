use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

use crate::common::AppLocale;

use super::init_db;

static BACKUP_TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn validate_backup_path(file_path: &Path) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("数据库备份路径不能为空".to_string());
    }
    if raw.contains('\0') {
        return Err("数据库备份路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err(format!("数据库备份路径是目录: {}", file_path.display()));
    }
    let is_db = file_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("db"));
    if !is_db {
        return Err("数据库备份文件路径必须以 .db 结尾".to_string());
    }
    if file_path.to_str().is_none() {
        return Err("数据库备份路径不是有效的 UTF-8 字符串".to_string());
    }
    Ok(())
}

pub(super) fn vacuum_into_path(conn: &Connection, file_path: &Path) -> Result<(), String> {
    let parent = match file_path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    if parent != Path::new(".") {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建备份目录失败: {e}"))?;
    }

    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("backup.db");
    let seq = BACKUP_TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{file_name}.{}.{seq}.tmp", std::process::id()));
    let _ = std::fs::remove_file(&tmp_path);
    let tmp_str = tmp_path
        .to_str()
        .ok_or_else(|| "数据库备份临时路径无效".to_string())?;

    if let Err(e) = conn.execute("VACUUM INTO ?1", params![tmp_str]) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("执行数据库备份失败: {e}"));
    }

    if let Err(e) = std::fs::rename(&tmp_path, file_path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("保存数据库备份失败: {e}"));
    }
    Ok(())
}

/// Safe single-file backup even under WAL: `VACUUM INTO` produces a consistent
/// snapshot without touching the live connection's journal.
pub fn backup_database_to_path(conn: &Connection, file_path: &Path) -> Result<(), String> {
    validate_backup_path(file_path)?;
    vacuum_into_path(conn, file_path)
}

const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";
const REQUIRED_CORE_TABLES: [&str; 3] = ["tyre_presets", "tyre_sets", "measurement_logs"];

fn validate_restore_source(file_path: &Path, locale: AppLocale) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err(locale
            .pick(
                "数据库恢复文件路径不能为空",
                "Database restore file path cannot be empty",
                "データベース復元ファイルのパスを空にできません",
                "Der Pfad der Datenbank-Wiederherstellungsdatei darf nicht leer sein",
            )
            .to_string());
    }
    if raw.contains('\0') {
        return Err(locale
            .pick(
                "数据库恢复文件路径包含非法空字符",
                "Database restore file path contains an illegal NUL character",
                "データベース復元ファイルのパスに不正な NUL 文字が含まれています",
                "Der Pfad der Datenbank-Wiederherstellungsdatei enthält ein ungültiges NUL-Zeichen",
            )
            .to_string());
    }
    if file_path.is_dir() {
        return Err(format!(
            "{}: {}",
            locale.pick(
                "数据库恢复路径是目录",
                "Database restore path is a directory",
                "データベース復元パスはディレクトリです",
                "Der Wiederherstellungspfad ist ein Verzeichnis",
            ),
            file_path.display()
        ));
    }
    let meta = std::fs::metadata(file_path).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "无法访问数据库恢复文件",
                "Cannot access database restore file",
                "データベース復元ファイルにアクセスできません",
                "Auf die Datenbank-Wiederherstellungsdatei kann nicht zugegriffen werden",
            )
        )
    })?;
    if !meta.is_file() {
        return Err(format!(
            "{}: {}",
            locale.pick(
                "数据库恢复路径不是文件",
                "Database restore path is not a file",
                "データベース復元パスはファイルではありません",
                "Der Wiederherstellungspfad ist keine Datei",
            ),
            file_path.display()
        ));
    }
    if meta.len() == 0 {
        return Err(locale
            .pick(
                "数据库恢复文件为空",
                "Database restore file is empty",
                "データベース復元ファイルが空です",
                "Die Datenbank-Wiederherstellungsdatei ist leer",
            )
            .to_string());
    }

    let mut header = [0u8; 16];
    let mut file = File::open(file_path).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "无法打开数据库恢复文件",
                "Cannot open database restore file",
                "データベース復元ファイルを開けません",
                "Die Datenbank-Wiederherstellungsdatei kann nicht geöffnet werden",
            )
        )
    })?;
    file.read_exact(&mut header).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "读取数据库恢复文件头失败",
                "Failed to read database restore file header",
                "データベース復元ファイルのヘッダーを読み取れません",
                "Der Header der Datenbank-Wiederherstellungsdatei konnte nicht gelesen werden",
            )
        )
    })?;
    if &header != SQLITE_HEADER {
        return Err(locale
            .pick(
                "恢复文件不是有效的 SQLite 数据库文件",
                "Restore file is not a valid SQLite database file",
                "復元ファイルは有効な SQLite データベースファイルではありません",
                "Die Wiederherstellungsdatei ist keine gültige SQLite-Datenbankdatei",
            )
            .to_string());
    }

    let conn = Connection::open_with_flags(file_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(
        |e| {
            format!(
                "{}: {e}",
                locale.pick(
                    "无法以只读方式打开数据库恢复文件",
                    "Cannot open database restore file read-only",
                    "データベース復元ファイルを読み取り専用で開けません",
                    "Die Datenbank-Wiederherstellungsdatei kann nicht schreibgeschützt geöffnet werden",
                )
            )
        },
    )?;

    let integrity_err = |e: &dyn std::fmt::Display| {
        format!(
            "{}: {e}",
            locale.pick(
                "数据库完整性检查失败",
                "Database integrity check failed",
                "データベースの整合性チェックに失敗しました",
                "Die Datenbank-Integritätsprüfung ist fehlgeschlagen",
            )
        )
    };
    let mut stmt = conn
        .prepare("PRAGMA integrity_check;")
        .map_err(|e| integrity_err(&e))?;
    let check_rows: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| integrity_err(&e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| integrity_err(&e))?;
    drop(stmt);
    if check_rows.len() != 1 || check_rows[0].trim() != "ok" {
        let detail = if check_rows.is_empty() {
            locale
                .pick(
                    "无检查结果",
                    "no check result",
                    "チェック結果なし",
                    "kein Prüfergebnis",
                )
                .to_string()
        } else {
            check_rows.join("; ")
        };
        return Err(format!(
            "{}: {detail}",
            locale.pick(
                "数据库完整性检查未通过",
                "Database integrity check did not pass",
                "データベースの整合性チェックに合格しませんでした",
                "Die Datenbank-Integritätsprüfung wurde nicht bestanden",
            )
        ));
    }

    for table in REQUIRED_CORE_TABLES {
        let found: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
                params![table],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| {
                format!(
                    "{}: {e}",
                    locale.pick(
                        "检查数据库核心数据表失败",
                        "Failed to check core database tables",
                        "データベースのコアテーブルの確認に失敗しました",
                        "Die Kern-Datenbanktabellen konnten nicht geprüft werden",
                    )
                )
            })?;
        if found.is_none() {
            return Err(format!(
                "{}: {table}",
                locale.pick(
                    "恢复文件缺少核心数据表",
                    "Restore file is missing a core table",
                    "復元ファイルにコアテーブルがありません",
                    "In der Wiederherstellungsdatei fehlt eine Kerntabelle",
                )
            ));
        }
    }
    Ok(())
}

fn sqlite_sidecar_path(db_path: &Path, suffix: &str) -> PathBuf {
    let mut os = db_path.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

fn remove_sqlite_sidecars(db_path: &Path, locale: AppLocale) -> Result<(), String> {
    for suffix in ["-wal", "-shm"] {
        let path = sqlite_sidecar_path(db_path, suffix);
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(format!(
                    "{} ({}): {e}",
                    locale.pick(
                        "删除数据库临时文件失败",
                        "Failed to remove temporary database file",
                        "データベースの一時ファイルの削除に失敗しました",
                        "Die temporäre Datenbankdatei konnte nicht entfernt werden",
                    ),
                    path.display()
                ));
            }
        }
    }
    Ok(())
}

fn reconnect_after_file_replace(
    db_path: &Path,
    source_file: &Path,
    locale: AppLocale,
) -> Result<Connection, String> {
    remove_sqlite_sidecars(db_path, locale)?;
    std::fs::copy(source_file, db_path).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "替换数据库文件失败",
                "Failed to replace database file",
                "データベースファイルの置き換えに失敗しました",
                "Die Datenbankdatei konnte nicht ersetzt werden",
            )
        )
    })?;
    let conn = Connection::open(db_path).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "重新打开数据库失败",
                "Failed to reopen database",
                "データベースの再オープンに失敗しました",
                "Die Datenbank konnte nicht erneut geöffnet werden",
            )
        )
    })?;
    init_db(&conn)?;
    Ok(conn)
}

/// Restore the database from a validated backup file while holding `db_slot`.
/// The current database is snapshotted to `pre_restore_backup_path` first so a
/// failed replacement can roll back. Exposed for unit tests without Tauri state.
pub fn restore_database_with_paths(
    db_slot: &Mutex<Connection>,
    db_path: &Path,
    restore_path: &Path,
    pre_restore_backup_path: &Path,
) -> Result<(), String> {
    restore_database_with_paths_localized(
        db_slot,
        db_path,
        restore_path,
        pre_restore_backup_path,
        None,
    )
}

/// Localized variant of [`restore_database_with_paths`]; `locale` falls back to `zh-CN`.
pub fn restore_database_with_paths_localized(
    db_slot: &Mutex<Connection>,
    db_path: &Path,
    restore_path: &Path,
    pre_restore_backup_path: &Path,
    locale: Option<&str>,
) -> Result<(), String> {
    let locale = AppLocale::from_opt(locale);
    validate_restore_source(restore_path, locale)?;

    if let (Ok(db_canon), Ok(restore_canon)) = (
        std::fs::canonicalize(db_path),
        std::fs::canonicalize(restore_path),
    ) {
        if db_canon == restore_canon {
            return Err(locale
                .pick(
                    "不能使用当前正在使用的数据库文件进行恢复",
                    "Cannot restore from the database file currently in use",
                    "現在使用中のデータベースファイルからは復元できません",
                    "Es kann nicht aus der aktuell verwendeten Datenbankdatei wiederhergestellt werden",
                )
                .to_string());
        }
    }

    let mut guard = db_slot.lock().map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "获取数据库锁失败",
                "Failed to acquire database lock",
                "データベースロックの取得に失敗しました",
                "Die Datenbanksperre konnte nicht erworben werden",
            )
        )
    })?;

    guard
        .query_row("PRAGMA wal_checkpoint(TRUNCATE);", [], |_| Ok(()))
        .map_err(|e| {
            format!(
                "{}: {e}",
                locale.pick(
                    "执行 WAL checkpoint 失败",
                    "WAL checkpoint failed",
                    "WAL チェックポイントに失敗しました",
                    "WAL-Checkpoint ist fehlgeschlagen",
                )
            )
        })?;

    vacuum_into_path(&guard, pre_restore_backup_path).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "创建恢复前自动备份失败",
                "Failed to create pre-restore backup",
                "復元前の自動バックアップの作成に失敗しました",
                "Die automatische Sicherung vor der Wiederherstellung konnte nicht erstellt werden",
            )
        )
    })?;

    let placeholder = Connection::open_in_memory().map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "创建临时数据库连接失败",
                "Failed to create temporary database connection",
                "一時データベース接続の作成に失敗しました",
                "Die temporäre Datenbankverbindung konnte nicht erstellt werden",
            )
        )
    })?;
    let old_conn = std::mem::replace(&mut *guard, placeholder);
    drop(old_conn);

    match reconnect_after_file_replace(db_path, restore_path, locale) {
        Ok(new_conn) => {
            *guard = new_conn;
            Ok(())
        }
        Err(restore_err) => {
            match reconnect_after_file_replace(db_path, pre_restore_backup_path, locale) {
                Ok(rolled_back) => {
                    *guard = rolled_back;
                    Err(format!(
                        "{}: {restore_err}",
                        locale.pick(
                            "恢复数据库失败，已回滚到恢复前状态",
                            "Database restore failed; rolled back to the pre-restore state",
                            "データベースの復元に失敗し、復元前の状態にロールバックしました",
                            "Die Datenbankwiederherstellung ist fehlgeschlagen; auf den Zustand vor der Wiederherstellung zurückgerollt",
                        )
                    ))
                }
                Err(rollback_err) => {
                    if let Ok(fallback) = Connection::open(db_path) {
                        if init_db(&fallback).is_ok() {
                            *guard = fallback;
                        }
                    }
                    Err(format!(
                        "{} ({restore_err}) / {} ({rollback_err})",
                        locale.pick(
                            "恢复数据库失败",
                            "Database restore failed",
                            "データベースの復元に失敗しました",
                            "Die Datenbankwiederherstellung ist fehlgeschlagen",
                        ),
                        locale.pick(
                            "回滚失败",
                            "rollback failed",
                            "ロールバックに失敗しました",
                            "Zurückrollen fehlgeschlagen",
                        )
                    ))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::{sample_log, TempDirGuard};
    use crate::db::{
        init_db, query_measurement_logs_db, save_measurement_log_db, LogQueryFilter,
        MeasurementStage,
    };
    use std::fs;

    #[test]
    fn test_backup_database_validation_and_snapshot() {
        let dir = TempDirGuard::new("pitwall_db_backup");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-BK",
                "backup",
            ),
        )
        .unwrap();

        // Invalid paths rejected
        assert!(backup_database_to_path(&conn, Path::new("")).is_err());
        assert!(backup_database_to_path(&conn, Path::new("   ")).is_err());
        assert!(backup_database_to_path(&conn, Path::new("bad\0name.db")).is_err());
        assert!(backup_database_to_path(&conn, &dir.0).is_err());
        assert!(backup_database_to_path(&conn, &dir.0.join("backup.txt")).is_err());
        assert!(backup_database_to_path(&conn, &dir.0.join("backup.sqlite")).is_err());

        // Valid backup creates a standalone readable SQLite database
        let backup_path = dir.0.join("nested").join("pitwall_backup.db");
        backup_database_to_path(&conn, &backup_path).unwrap();
        assert!(backup_path.is_file());

        let restored = Connection::open(&backup_path).unwrap();
        let count: i64 = restored
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let set_code: String = restored
            .query_row("SELECT set_code FROM tyre_sets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(set_code, "SET-BK");
        drop(restored);

        // Overwrite existing backup atomically and leave no temp files behind
        backup_database_to_path(&conn, &backup_path).unwrap();
        let entries: Vec<String> = fs::read_dir(backup_path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["pitwall_backup.db".to_string()]);
    }

    #[test]
    fn test_restore_database_rejects_corrupt_and_restores_valid_backup() {
        let dir = TempDirGuard::new("pitwall_restore_db");
        let db_path = dir.0.join("pitwall_telemetry.db");
        let backup_path = dir.0.join("valid_backup.db");
        let pre_restore_path = dir.0.join("pitwall_telemetry.pre-restore.bak");

        let conn = Connection::open(&db_path).unwrap();
        init_db(&conn).unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "SET-A",
                "keep",
            ),
        )
        .unwrap();
        backup_database_to_path(&conn, &backup_path).unwrap();
        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-02",
                "10:00",
                "FP2",
                MeasurementStage::HotPitIn,
                "SET-B",
                "later",
            ),
        )
        .unwrap();
        let slot = Mutex::new(conn);

        let corrupt_path = dir.0.join("corrupt.db");
        fs::write(&corrupt_path, b"this is not a sqlite database").unwrap();
        assert!(
            restore_database_with_paths(&slot, &db_path, &corrupt_path, &pre_restore_path).is_err()
        );

        let empty_path = dir.0.join("empty.db");
        fs::write(&empty_path, b"").unwrap();
        assert!(
            restore_database_with_paths(&slot, &db_path, &empty_path, &pre_restore_path).is_err()
        );

        let truncated_path = dir.0.join("truncated.db");
        fs::write(&truncated_path, b"SQLite format 3\0garbage-not-a-real-db").unwrap();
        assert!(
            restore_database_with_paths(&slot, &db_path, &truncated_path, &pre_restore_path)
                .is_err()
        );

        let missing_tables_path = dir.0.join("missing_tables.db");
        {
            let other = Connection::open(&missing_tables_path).unwrap();
            other
                .execute_batch("CREATE TABLE only_one (id INTEGER PRIMARY KEY);")
                .unwrap();
        }
        assert!(restore_database_with_paths(
            &slot,
            &db_path,
            &missing_tables_path,
            &pre_restore_path
        )
        .is_err());

        // Current database stays untouched after rejected restores
        {
            let guard = slot.lock().unwrap();
            let logs = query_measurement_logs_db(&guard, &LogQueryFilter::default()).unwrap();
            assert_eq!(logs.len(), 2);
        }

        // Valid restore succeeds and snapshots the previous state first
        restore_database_with_paths(&slot, &db_path, &backup_path, &pre_restore_path).unwrap();
        {
            let guard = slot.lock().unwrap();
            let logs = query_measurement_logs_db(&guard, &LogQueryFilter::default()).unwrap();
            assert_eq!(logs.len(), 1);
            assert_eq!(logs[0].tyre_set_code, "SET-A");
            assert_eq!(logs[0].notes, "keep");
        }

        let pre_restore = Connection::open(&pre_restore_path).unwrap();
        let pre_count: i64 = pre_restore
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pre_count, 2);
        drop(pre_restore);

        // Restored data is persisted on disk, not only in the live connection
        let reopened = Connection::open(&db_path).unwrap();
        let persisted: i64 = reopened
            .query_row("SELECT COUNT(*) FROM measurement_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(persisted, 1);
    }

    #[test]
    fn test_restore_errors_localized() {
        let dir = TempDirGuard::new("pitwall_restore_i18n");
        let db_path = dir.0.join("pitwall_telemetry.db");
        let pre_restore_path = dir.0.join("pre-restore.bak");
        let conn = Connection::open(&db_path).unwrap();
        init_db(&conn).unwrap();
        let slot = Mutex::new(conn);

        let missing_path = dir.0.join("missing.db");
        let corrupt_path = dir.0.join("corrupt.db");
        fs::write(&corrupt_path, b"this is not a sqlite database").unwrap();
        let empty_path = dir.0.join("empty.db");
        fs::write(&empty_path, b"").unwrap();
        let missing_tables_path = dir.0.join("missing_tables.db");
        {
            let other = Connection::open(&missing_tables_path).unwrap();
            other
                .execute_batch("CREATE TABLE only_one (id INTEGER PRIMARY KEY);")
                .unwrap();
        }

        let err_en = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &missing_path,
            &pre_restore_path,
            Some("en-US"),
        )
        .unwrap_err();
        assert!(
            err_en.contains("Cannot access database restore file"),
            "{err_en}"
        );

        let err_en = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &corrupt_path,
            &pre_restore_path,
            Some("en-US"),
        )
        .unwrap_err();
        assert!(
            err_en.contains("not a valid SQLite database file"),
            "{err_en}"
        );

        let err_en = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &missing_tables_path,
            &pre_restore_path,
            Some("en-US"),
        )
        .unwrap_err();
        assert!(err_en.contains("missing a core table"), "{err_en}");

        let truncated_path = dir.0.join("truncated.db");
        fs::write(&truncated_path, b"SQLite format 3\0garbage-not-a-real-db").unwrap();
        let err_en = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &truncated_path,
            &pre_restore_path,
            Some("en-US"),
        )
        .unwrap_err();
        assert!(err_en.contains("integrity check"), "{err_en}");

        let err_ja = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &empty_path,
            &pre_restore_path,
            Some("ja-JP"),
        )
        .unwrap_err();
        assert!(err_ja.contains("空です"), "{err_ja}");

        let err_ja = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &corrupt_path,
            &pre_restore_path,
            Some("ja"),
        )
        .unwrap_err();
        assert!(err_ja.contains("有効な SQLite"), "{err_ja}");

        let err_de = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &missing_tables_path,
            &pre_restore_path,
            Some("de-DE"),
        )
        .unwrap_err();
        assert!(err_de.contains("fehlt eine Kerntabelle"), "{err_de}");

        // Missing locale falls back to zh-CN
        let err_zh = restore_database_with_paths_localized(
            &slot,
            &db_path,
            &corrupt_path,
            &pre_restore_path,
            None,
        )
        .unwrap_err();
        assert!(err_zh.contains("恢复文件不是有效的 SQLite"), "{err_zh}");
    }
}
