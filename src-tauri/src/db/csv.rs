use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};

use crate::common::AppLocale;
use crate::storage::atomic_write_bytes;

use super::logs::{query_measurement_logs_db, save_measurement_log_db};
use super::{
    validate_new_log, ImportLogsCsvResult, LogQueryFilter, MeasurementLog, MeasurementStage,
    NewMeasurementLog, WheelMeasurement,
};

fn is_plain_signed_decimal(s: &str) -> bool {
    let Some(rest) = s.strip_prefix('+').or_else(|| s.strip_prefix('-')) else {
        return false;
    };
    if rest.is_empty() {
        return false;
    }
    let mut has_digit = false;
    let mut has_dot = false;
    for b in rest.bytes() {
        match b {
            b'0'..=b'9' => has_digit = true,
            b'.' if !has_dot => has_dot = true,
            _ => return false,
        }
    }
    has_digit
}

fn needs_csv_formula_guard(field: &str) -> bool {
    let Some(first) = field.chars().next() else {
        return false;
    };
    match first {
        '=' | '@' | '\t' | '\r' => true,
        '+' | '-' => !is_plain_signed_decimal(field),
        ' ' => {
            let trimmed = field.trim_start_matches(' ');
            match trimmed.chars().next() {
                Some('=' | '@') => true,
                Some('+' | '-') => !is_plain_signed_decimal(trimmed),
                _ => false,
            }
        }
        _ => false,
    }
}

pub(crate) fn csv_escape(field: &str) -> String {
    if field.contains(',') || field.contains('"') || field.contains('\n') || field.contains('\r') {
        let escaped = field.replace('"', "\"\"");
        format!("\"{escaped}\"")
    } else {
        field.to_string()
    }
}

pub(crate) fn csv_escape_text(field: &str) -> String {
    if needs_csv_formula_guard(field) {
        let guarded = format!("'{field}");
        csv_escape(&guarded)
    } else {
        csv_escape(field)
    }
}

pub(crate) fn fmt_num(n: f64, decimals: usize) -> String {
    if !n.is_finite() {
        return String::new();
    }
    let normalized = if n == 0.0 { 0.0 } else { n };
    format!("{normalized:.decimals$}")
}

fn fmt_opt_num(v: Option<f64>, decimals: usize) -> String {
    match v {
        Some(n) => fmt_num(n, decimals),
        None => String::new(),
    }
}

fn push_wheel_csv_cells(cells: &mut Vec<String>, w: &WheelMeasurement) {
    cells.push(fmt_num(w.cold_bar, 3));
    cells.push(fmt_num(w.hot_target_bar, 3));
    cells.push(fmt_opt_num(w.hot_actual_bar, 3));
    cells.push(fmt_opt_num(w.temp_i, 1));
    cells.push(fmt_opt_num(w.temp_m, 1));
    cells.push(fmt_opt_num(w.temp_o, 1));
}

pub(crate) fn validate_csv_export_path(file_path: &Path) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("CSV 导出路径不能为空".to_string());
    }
    if raw.contains('\0') {
        return Err("CSV 导出路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err(format!("CSV 导出路径是目录: {}", file_path.display()));
    }
    let is_csv = file_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("csv"));
    if !is_csv {
        return Err("CSV 导出文件路径必须以 .csv 结尾".to_string());
    }
    Ok(())
}

pub(super) fn render_logs_csv(logs: &[MeasurementLog], locale: Option<&str>) -> String {
    let locale = AppLocale::from_opt(locale);

    let mut out = String::with_capacity(3 + 512 + logs.len() * 256);
    out.push('\u{FEFF}');
    let headers: Vec<String> = locale
        .csv_headers()
        .into_iter()
        .map(|h| csv_escape(&h))
        .collect();
    out.push_str(&headers.join(","));
    out.push_str("\r\n");

    let mut cells: Vec<String> = Vec::with_capacity(37);
    for log in logs {
        cells.clear();
        cells.push(log.id.to_string());
        cells.push(csv_escape_text(&log.log_date));
        cells.push(csv_escape_text(&log.log_time));
        cells.push(csv_escape_text(&log.track_name));
        cells.push(csv_escape_text(&log.session_name));
        cells.push(csv_escape_text(log.stage.as_str()));
        cells.push(csv_escape_text(&log.tyre_set_code));
        cells.push(csv_escape_text(&log.tyre_compound));
        cells.push(fmt_num(log.ambient_temp_c, 1));
        cells.push(fmt_num(log.track_temp_c, 1));
        cells.push(fmt_num(log.atm_pressure_bar, 3));
        push_wheel_csv_cells(&mut cells, &log.fl);
        push_wheel_csv_cells(&mut cells, &log.fr);
        push_wheel_csv_cells(&mut cells, &log.rl);
        push_wheel_csv_cells(&mut cells, &log.rr);
        cells.push(csv_escape_text(&log.notes));
        cells.push(csv_escape_text(log.preset_id.as_deref().unwrap_or("")));
        out.push_str(&cells.join(","));
        out.push_str("\r\n");
    }
    out
}

pub fn export_logs_csv_to_path(
    conn: &Connection,
    filter: &LogQueryFilter,
    file_path: &Path,
) -> Result<usize, String> {
    validate_csv_export_path(file_path)?;

    let logs = query_measurement_logs_db(conn, filter)?;
    let out = render_logs_csv(&logs, filter.locale.as_deref());
    atomic_write_bytes(file_path, out.as_bytes())?;

    Ok(logs.len())
}

const MAX_IMPORT_ERROR_DETAILS: usize = 20;

fn parse_csv_records(input: &str) -> Vec<Vec<String>> {
    let mut records = Vec::new();
    let mut record = Vec::new();
    let mut field = String::new();
    let mut chars = input.chars().peekable();
    let mut in_quotes = false;

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else {
            match c {
                '"' => in_quotes = true,
                ',' => record.push(std::mem::take(&mut field)),
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                }
                '\n' => {
                    record.push(std::mem::take(&mut field));
                    records.push(std::mem::take(&mut record));
                }
                other => field.push(other),
            }
        }
    }
    if !field.is_empty() || !record.is_empty() {
        record.push(field);
        records.push(record);
    }
    records
}

fn restore_csv_text(field: &str) -> String {
    if let Some(rest) = field.strip_prefix('\'') {
        if needs_csv_formula_guard(rest) {
            return rest.to_string();
        }
    }
    field.to_string()
}

fn detect_csv_header_locale(header: &[String]) -> Option<(AppLocale, usize)> {
    let normalized: Vec<String> = header.iter().map(|h| h.trim().to_string()).collect();
    for locale in [
        AppLocale::ZhCn,
        AppLocale::EnUs,
        AppLocale::JaJp,
        AppLocale::DeDe,
    ] {
        if locale.csv_headers() == normalized {
            return Some((locale, 37));
        }
        if locale.csv_headers_v1() == normalized {
            return Some((locale, 36));
        }
    }
    None
}

fn parse_required_f64(label: &str, cell: &str) -> Result<f64, String> {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} 不能为空"));
    }
    trimmed
        .parse::<f64>()
        .map_err(|_| format!("{label} 不是有效数字: {trimmed}"))
}

fn parse_optional_f64(label: &str, cell: &str) -> Result<Option<f64>, String> {
    let trimmed = cell.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    trimmed
        .parse::<f64>()
        .map(Some)
        .map_err(|_| format!("{label} 不是有效数字: {trimmed}"))
}

fn parse_wheel_from_cells(
    cells: &[String],
    start: usize,
    wheel: &str,
) -> Result<WheelMeasurement, String> {
    Ok(WheelMeasurement {
        cold_bar: parse_required_f64(&format!("{wheel} 冷态胎压"), &cells[start])?,
        hot_target_bar: parse_required_f64(&format!("{wheel} 目标热态胎压"), &cells[start + 1])?,
        hot_actual_bar: parse_optional_f64(&format!("{wheel} 实际热态胎压"), &cells[start + 2])?,
        temp_i: parse_optional_f64(&format!("{wheel} 内温"), &cells[start + 3])?,
        temp_m: parse_optional_f64(&format!("{wheel} 中温"), &cells[start + 4])?,
        temp_o: parse_optional_f64(&format!("{wheel} 外温"), &cells[start + 5])?,
    })
}

fn parse_log_csv_row(cells: &[String], expected_cols: usize) -> Result<NewMeasurementLog, String> {
    if cells.len() != expected_cols {
        return Err(format!("列数应为 {expected_cols}，实际为 {}", cells.len()));
    }
    let stage_str = restore_csv_text(&cells[5]);
    let stage = MeasurementStage::from_db_str(stage_str.trim())?;
    let preset_id = if expected_cols == 37 {
        let raw = restore_csv_text(&cells[36]).trim().to_string();
        (!raw.is_empty()).then_some(raw)
    } else {
        None
    };
    Ok(NewMeasurementLog {
        log_date: restore_csv_text(&cells[1]).trim().to_string(),
        log_time: restore_csv_text(&cells[2]).trim().to_string(),
        track_name: restore_csv_text(&cells[3]).trim().to_string(),
        session_name: restore_csv_text(&cells[4]).trim().to_string(),
        stage,
        tyre_set_code: restore_csv_text(&cells[6]).trim().to_string(),
        tyre_compound: restore_csv_text(&cells[7]).trim().to_string(),
        preset_id,
        ambient_temp_c: parse_required_f64("环境温度", &cells[8])?,
        track_temp_c: parse_required_f64("赛道温度", &cells[9])?,
        atm_pressure_bar: parse_required_f64("大气压", &cells[10])?,
        fl: parse_wheel_from_cells(cells, 11, "FL")?,
        fr: parse_wheel_from_cells(cells, 17, "FR")?,
        rl: parse_wheel_from_cells(cells, 23, "RL")?,
        rr: parse_wheel_from_cells(cells, 29, "RR")?,
        notes: restore_csv_text(&cells[35]),
    })
}

fn log_key_exists(conn: &Connection, log: &NewMeasurementLog) -> Result<bool, String> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM measurement_logs
             WHERE log_date = ?1 AND log_time = ?2 AND track_name = ?3
               AND session_name = ?4 AND stage = ?5 AND tyre_set_code = ?6
             LIMIT 1",
            params![
                &log.log_date,
                &log.log_time,
                &log.track_name,
                &log.session_name,
                log.stage.as_str(),
                &log.tyre_set_code,
            ],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("检查重复测量记录失败: {e}"))?;
    Ok(found.is_some())
}

fn push_import_error(result: &mut ImportLogsCsvResult, message: String) {
    if result.errors.len() < MAX_IMPORT_ERROR_DETAILS {
        result.errors.push(message);
    }
}

pub fn import_logs_csv_from_path(
    conn: &Connection,
    file_path: &Path,
) -> Result<ImportLogsCsvResult, String> {
    import_logs_csv_from_path_localized(conn, file_path, None)
}

/// Localized variant of [`import_logs_csv_from_path`]; `locale` falls back to `zh-CN`.
pub fn import_logs_csv_from_path_localized(
    conn: &Connection,
    file_path: &Path,
    locale: Option<&str>,
) -> Result<ImportLogsCsvResult, String> {
    let locale = AppLocale::from_opt(locale);
    let raw_path = file_path.to_string_lossy();
    if raw_path.trim().is_empty() {
        return Err(locale
            .pick(
                "CSV 导入路径不能为空",
                "CSV import path cannot be empty",
                "CSV インポートパスを空にできません",
                "Der CSV-Importpfad darf nicht leer sein",
            )
            .to_string());
    }
    if raw_path.contains('\0') {
        return Err(locale
            .pick(
                "CSV 导入路径包含非法空字符",
                "CSV import path contains an illegal NUL character",
                "CSV インポートパスに不正な NUL 文字が含まれています",
                "Der CSV-Importpfad enthält ein ungültiges NUL-Zeichen",
            )
            .to_string());
    }
    if file_path.is_dir() {
        return Err(format!(
            "{}: {}",
            locale.pick(
                "CSV 导入路径是目录",
                "CSV import path is a directory",
                "CSV インポートパスはディレクトリです",
                "Der CSV-Importpfad ist ein Verzeichnis",
            ),
            file_path.display()
        ));
    }
    let bytes = std::fs::read(file_path).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "读取 CSV 导入文件失败",
                "Failed to read CSV import file",
                "CSV インポートファイルの読み取りに失敗しました",
                "Die CSV-Importdatei konnte nicht gelesen werden",
            )
        )
    })?;
    let raw = std::str::from_utf8(&bytes).map_err(|e| {
        format!(
            "{}: {e}",
            locale.pick(
                "CSV 导入文件不是有效的 UTF-8 文本",
                "CSV import file is not valid UTF-8 text",
                "CSV インポートファイルは有効な UTF-8 テキストではありません",
                "Die CSV-Importdatei ist kein gültiger UTF-8-Text",
            )
        )
    })?;
    let contents = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let records = parse_csv_records(contents);
    let Some(header) = records.first() else {
        return Err(locale
            .pick(
                "CSV 导入文件为空",
                "CSV import file is empty",
                "CSV インポートファイルが空です",
                "Die CSV-Importdatei ist leer",
            )
            .to_string());
    };
    let Some((_, expected_cols)) = detect_csv_header_locale(header) else {
        return Err(locale
            .pick(
                "CSV 表头无法识别，请导入 PitWall Pro 导出的 36/37 列日志 CSV",
                "Unrecognized CSV header; please import a 36/37-column log CSV exported by PitWall Pro",
                "CSV ヘッダーを認識できません。PitWall Pro がエクスポートした 36/37 列のログ CSV をインポートしてください",
                "CSV-Kopfzeile nicht erkannt; bitte eine von PitWall Pro exportierte 36/37-spaltige Protokoll-CSV importieren",
            )
            .to_string());
    };

    let row_prefix = |line_no: usize| match locale {
        AppLocale::ZhCn => format!("第 {line_no} 行: "),
        AppLocale::EnUs => format!("Line {line_no}: "),
        AppLocale::JaJp => format!("{line_no} 行: "),
        AppLocale::DeDe => format!("Zeile {line_no}: "),
    };
    let row_err = |line_no: usize, message: &str| format!("{}{message}", row_prefix(line_no));

    let mut result = ImportLogsCsvResult::default();
    conn.execute_batch("SAVEPOINT sp_import_logs_csv;")
        .map_err(|e| {
            format!(
                "{}: {e}",
                locale.pick(
                    "开启 CSV 导入事务失败",
                    "Failed to start CSV import transaction",
                    "CSV インポートトランザクションの開始に失敗しました",
                    "Die CSV-Importtransaktion konnte nicht gestartet werden",
                )
            )
        })?;

    let import_res: Result<(), String> = (|| {
        for (idx, cells) in records.iter().enumerate().skip(1) {
            let line_no = idx + 1;
            if cells.len() == 1 && cells[0].trim().is_empty() {
                continue;
            }
            if cells.len() != expected_cols {
                result.failed += 1;
                let message = match locale {
                    AppLocale::ZhCn => {
                        format!("列数应为 {expected_cols}，实际为 {}", cells.len())
                    }
                    AppLocale::EnUs => {
                        format!("expected {expected_cols} columns, got {}", cells.len())
                    }
                    AppLocale::JaJp => {
                        format!(
                            "列数は {expected_cols} である必要がありますが、実際は {} です",
                            cells.len()
                        )
                    }
                    AppLocale::DeDe => {
                        format!("{expected_cols} Spalten erwartet, erhalten {}", cells.len())
                    }
                };
                push_import_error(&mut result, row_err(line_no, &message));
                continue;
            }
            let log = match parse_log_csv_row(cells, expected_cols) {
                Ok(log) => log,
                Err(err) => {
                    result.failed += 1;
                    push_import_error(&mut result, row_err(line_no, &err));
                    continue;
                }
            };
            if let Err(err) = validate_new_log(&log) {
                result.failed += 1;
                push_import_error(&mut result, row_err(line_no, &err));
                continue;
            }
            if log_key_exists(conn, &log)? {
                result.skipped += 1;
                continue;
            }
            match save_measurement_log_db(conn, log) {
                Ok(_) => result.imported += 1,
                Err(err) => {
                    result.failed += 1;
                    push_import_error(&mut result, row_err(line_no, &err));
                }
            }
        }
        Ok(())
    })();

    match import_res {
        Ok(()) => {
            if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT sp_import_logs_csv;") {
                let _ = conn.execute_batch(
                    "ROLLBACK TO SAVEPOINT sp_import_logs_csv; RELEASE SAVEPOINT sp_import_logs_csv;",
                );
                return Err(format!(
                    "{}: {e}",
                    locale.pick(
                        "提交 CSV 导入事务失败",
                        "Failed to commit CSV import transaction",
                        "CSV インポートトランザクションのコミットに失敗しました",
                        "Die CSV-Importtransaktion konnte nicht übernommen werden",
                    )
                ));
            }
            Ok(result)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_import_logs_csv; RELEASE SAVEPOINT sp_import_logs_csv;",
            );
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::{parse_rfc4180, sample_log, test_csv_row, TempDirGuard};
    use crate::db::{init_db, LogQueryFilter, MeasurementStage};
    use std::fs;

    #[test]
    fn test_csv_export_localized_headers_bom_and_si_units() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        save_measurement_log_db(
            &conn,
            sample_log(
                "2026-05-01",
                "09:00",
                "FP1",
                MeasurementStage::ColdSet,
                "Set #I18N",
                "SI units check",
            ),
        )
        .expect("save log");

        let csv_path = std::env::temp_dir().join(format!(
            "pitwall_export_i18n_test_{}.csv",
            std::process::id()
        ));

        let en_filter = LogQueryFilter {
            locale: Some("en-US".to_string()),
            ..Default::default()
        };
        let count =
            export_logs_csv_to_path(&conn, &en_filter, &csv_path).expect("export en-US csv");
        assert_eq!(count, 1);

        let bytes = fs::read(&csv_path).expect("read en-US csv");
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let content = std::str::from_utf8(&bytes[3..]).expect("utf8 csv");
        let header_line = content.lines().next().expect("header line");
        assert!(header_line.contains("Tyre Set Code"));
        assert!(header_line.contains("Ambient Temp (°C)"));
        assert!(header_line.contains("FL Cold (bar)"));
        assert!(header_line.contains("Notes"));
        assert!(header_line.contains("Preset ID"));
        assert_eq!(header_line.split(',').count(), 37);

        let lower = content.to_ascii_lowercase();
        assert!(!lower.contains("psi"));
        assert!(!content.contains("°F"));

        for (loc, expected_col) in [
            ("ja-JP", "サーキット"),
            ("de-DE", "Reifensatz-Code"),
            ("zh-CN", "轮胎编号"),
        ] {
            let filter = LogQueryFilter {
                locale: Some(loc.to_string()),
                ..Default::default()
            };
            export_logs_csv_to_path(&conn, &filter, &csv_path).expect("export localized csv");
            let loc_bytes = fs::read(&csv_path).expect("read localized csv");
            assert_eq!(&loc_bytes[..3], &[0xEF, 0xBB, 0xBF]);
            let loc_text = std::str::from_utf8(&loc_bytes[3..]).expect("utf8");
            let loc_header = loc_text.lines().next().expect("header");
            assert!(loc_header.contains(expected_col));
            assert_eq!(loc_header.split(',').count(), 37);
            assert!(!loc_text.to_ascii_lowercase().contains("psi"));
            assert!(!loc_text.contains("°F"));
        }

        let _ = fs::remove_file(&csv_path);
    }

    #[test]
    fn test_csv_formula_injection_rfc4180_numeric_safety_and_4_locale_alignment() {
        let dir = TempDirGuard::new("pitwall_csv_security");
        let csv_path = dir.0.join("export.csv");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let notes_cases = [
            ("=CMD|' /C calc'!A0", "'=CMD|' /C calc'!A0"),
            ("+1+1", "'+1+1"),
            ("-1+1", "'-1+1"),
            ("-0.05", "-0.05"),
            ("+0.05", "+0.05"),
            ("@SUM(1,2)", "'@SUM(1,2)"),
            ("\t=1+1", "'\t=1+1"),
            ("\r=1+1", "'\r=1+1"),
            ("  =1+1", "'  =1+1"),
            ("line1\nline2, \"quoted\"", "line1\nline2, \"quoted\""),
        ];

        for (i, (note, _)) in notes_cases.iter().enumerate() {
            let mut l = sample_log(
                "2026-05-01",
                &format!("09:{i:02}"),
                "FP1",
                MeasurementStage::HotPitIn,
                "SEC",
                note,
            );
            l.ambient_temp_c = -5.5;
            l.track_name = "Nürburgring 🏁 鈴鹿".to_string();
            save_measurement_log_db(&conn, l).unwrap();
        }

        for locale in ["zh-CN", "en-US", "ja-JP", "de-DE"] {
            let count = export_logs_csv_to_path(
                &conn,
                &LogQueryFilter {
                    locale: Some(locale.to_string()),
                    ..Default::default()
                },
                &csv_path,
            )
            .unwrap();
            assert_eq!(count, notes_cases.len());

            let bytes = fs::read(&csv_path).unwrap();
            assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
            let text = std::str::from_utf8(&bytes[3..]).unwrap();
            assert!(text.ends_with("\r\n"));
            assert!(!text.to_ascii_lowercase().contains("psi"));
            assert!(!text.contains("°F"));

            let rows = parse_rfc4180(text);
            assert_eq!(rows.len(), notes_cases.len() + 1);
            assert_eq!(rows[0].len(), 37);
            for (row_idx, row) in rows[1..].iter().enumerate() {
                assert_eq!(row.len(), 37, "locale {locale} row {row_idx} col mismatch");
                assert_eq!(row[8], "-5.5", "numeric negative temp must not be prefixed");
                assert_eq!(row[3], "Nürburgring 🏁 鈴鹿");
                assert_eq!(row[36], "pirelli_gt3_dhf");
            }

            // Query returns DESC by time so reverse to align with notes_cases order
            for (idx, (_, expected)) in notes_cases.iter().enumerate() {
                let row = &rows[rows.len() - 1 - idx];
                assert_eq!(&row[35], expected, "locale {locale} case {idx}");
            }
        }

        // Reject invalid export paths
        assert!(export_logs_csv_to_path(&conn, &LogQueryFilter::default(), Path::new("")).is_err());
        assert!(
            export_logs_csv_to_path(&conn, &LogQueryFilter::default(), Path::new("   ")).is_err()
        );
        assert!(
            export_logs_csv_to_path(&conn, &LogQueryFilter::default(), Path::new("a\0b.csv"))
                .is_err()
        );
        assert!(export_logs_csv_to_path(&conn, &LogQueryFilter::default(), &dir.0).is_err());
        assert!(
            export_logs_csv_to_path(&conn, &LogQueryFilter::default(), &dir.0.join("bad.txt"))
                .is_err()
        );

        // No leftover .tmp files in dir
        let files: Vec<String> = fs::read_dir(&dir.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec!["export.csv".to_string()]);

        // Numeric formatting safety
        assert_eq!(fmt_num(-0.0, 3), "0.000");
        assert_eq!(fmt_num(f64::NAN, 3), "");
        assert_eq!(fmt_num(f64::INFINITY, 1), "");
    }

    #[test]
    fn test_import_logs_csv_four_locales_bom_formula_and_roundtrip() {
        let dir = TempDirGuard::new("pitwall_csv_import_roundtrip");
        let source = Connection::open_in_memory().unwrap();
        init_db(&source).unwrap();

        let mut tricky = sample_log(
            "2026-05-01",
            "09:30:15",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-IMP",
            "=CMD|' /C calc'!A0",
        );
        tricky.track_name = "Nürburgring 🏁 鈴鹿".to_string();
        tricky.tyre_compound = "+1+1".to_string();
        tricky.ambient_temp_c = -5.5;
        tricky.fl.hot_actual_bar = None;
        tricky.fr.temp_i = None;
        save_measurement_log_db(&source, tricky).unwrap();

        let mut second = sample_log(
            "2026-05-02",
            "10:00",
            "FP2",
            MeasurementStage::PostBleed,
            "SET-IMP2",
            "line1\nline2, \"quoted\"",
        );
        second.ambient_temp_c = 21.5;
        save_measurement_log_db(&source, second).unwrap();

        for locale in ["zh-CN", "en-US", "ja-JP", "de-DE"] {
            let csv_path = dir.0.join(format!("export_{locale}.csv"));
            export_logs_csv_to_path(
                &source,
                &LogQueryFilter {
                    locale: Some(locale.to_string()),
                    ..Default::default()
                },
                &csv_path,
            )
            .unwrap();
            let bytes = fs::read(&csv_path).unwrap();
            assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);

            let target = Connection::open_in_memory().unwrap();
            init_db(&target).unwrap();
            let result = import_logs_csv_from_path(&target, &csv_path).unwrap();
            assert_eq!(result.imported, 2, "locale {locale}");
            assert_eq!(result.skipped, 0, "locale {locale}");
            assert_eq!(
                result.failed, 0,
                "locale {locale} errors: {:?}",
                result.errors
            );
            assert!(result.errors.is_empty());

            let logs = query_measurement_logs_db(&target, &LogQueryFilter::default()).unwrap();
            assert_eq!(logs.len(), 2);
            let imported_second = logs.iter().find(|l| l.tyre_set_code == "SET-IMP2").unwrap();
            assert_eq!(imported_second.notes, "line1\nline2, \"quoted\"");
            assert_eq!(imported_second.ambient_temp_c, 21.5);
            let imported_first = logs.iter().find(|l| l.tyre_set_code == "SET-IMP").unwrap();
            assert_eq!(imported_first.notes, "=CMD|' /C calc'!A0");
            assert_eq!(imported_first.tyre_compound, "+1+1");
            assert_eq!(imported_first.track_name, "Nürburgring 🏁 鈴鹿");
            assert_eq!(imported_first.ambient_temp_c, -5.5);
            assert_eq!(imported_first.fl.hot_actual_bar, None);
            assert_eq!(imported_first.fr.temp_i, None);
            assert_eq!(imported_first.stage, MeasurementStage::HotPitIn);

            // Re-importing the same file skips every existing row
            let again = import_logs_csv_from_path(&target, &csv_path).unwrap();
            assert_eq!(again.imported, 0);
            assert_eq!(again.skipped, 2);
            assert_eq!(again.failed, 0);
        }
    }

    #[test]
    fn test_import_logs_csv_malformed_rows_dedup_and_error_cap() {
        let dir = TempDirGuard::new("pitwall_csv_import_malformed");
        let csv_path = dir.0.join("mixed.csv");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let mut lines = vec![AppLocale::EnUs.csv_headers_v1().join(",")];
        lines.push(test_csv_row(
            "2026-05-01",
            "09:00",
            "Spa",
            "FP1",
            "COLD_SET",
            "SET-1",
            "'=1+1",
        ));
        lines.push(test_csv_row(
            "2026-05-01",
            "09:00",
            "Spa",
            "FP1",
            "COLD_SET",
            "SET-1",
            "duplicate",
        ));
        lines.push("1,2,3".to_string());
        lines.push(test_csv_row(
            "2026-05-01",
            "09:10",
            "Spa",
            "FP1",
            "INVALID_STAGE",
            "SET-2",
            "x",
        ));
        lines.push(test_csv_row(
            "2026-13-99",
            "09:20",
            "Spa",
            "FP1",
            "COLD_SET",
            "SET-2",
            "x",
        ));
        lines.push(
            test_csv_row(
                "2026-05-01",
                "09:30",
                "Spa",
                "FP1",
                "COLD_SET",
                "SET-2",
                "x",
            )
            .replace("24.0", "not-a-number"),
        );
        lines.push(String::new());
        for i in 0..25 {
            lines.push(
                test_csv_row(
                    "2026-05-03",
                    &format!("10:{i:02}"),
                    "Spa",
                    "FP1",
                    "COLD_SET",
                    "SET-ERR",
                    "x",
                )
                .replace("24.0", "bad"),
            );
        }
        fs::write(&csv_path, lines.join("\r\n")).unwrap();

        let result = import_logs_csv_from_path(&conn, &csv_path).unwrap();
        assert_eq!(result.imported, 1);
        assert_eq!(result.skipped, 1);
        assert_eq!(result.failed, 4 + 25);
        assert_eq!(result.errors.len(), 20);
        assert!(result.errors.iter().any(|e| e.contains("第 4 行")));
        assert!(result.errors.iter().all(|e| e.contains("第 ")));

        let logs = query_measurement_logs_db(&conn, &LogQueryFilter::default()).unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].notes, "=1+1");
        assert_eq!(logs[0].tyre_set_code, "SET-1");
        assert_eq!(logs[0].preset_id, None);

        // Unknown headers are rejected at file level
        let bad_header_path = dir.0.join("bad_header.csv");
        fs::write(&bad_header_path, "a,b,c\r\n1,2,3\r\n").unwrap();
        assert!(import_logs_csv_from_path(&conn, &bad_header_path).is_err());

        // Missing path is rejected
        assert!(import_logs_csv_from_path(&conn, &dir.0.join("missing.csv")).is_err());
    }

    #[test]
    fn test_import_csv_errors_localized() {
        let dir = TempDirGuard::new("pitwall_csv_import_i18n");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let missing = dir.0.join("missing.csv");
        let empty = dir.0.join("empty.csv");
        fs::write(&empty, "").unwrap();
        let bad_header = dir.0.join("bad_header.csv");
        fs::write(&bad_header, "a,b,c\r\n1,2,3\r\n").unwrap();
        let malformed = dir.0.join("malformed.csv");
        let mut lines = vec![AppLocale::EnUs.csv_headers().join(",")];
        lines.push("1,2,3".to_string());
        fs::write(&malformed, lines.join("\r\n")).unwrap();

        let err = import_logs_csv_from_path_localized(&conn, &missing, Some("en-US")).unwrap_err();
        assert!(err.contains("Failed to read CSV import file"), "{err}");
        let err =
            import_logs_csv_from_path_localized(&conn, &bad_header, Some("en-US")).unwrap_err();
        assert!(err.contains("Unrecognized CSV header"), "{err}");
        let err = import_logs_csv_from_path_localized(&conn, &empty, Some("ja-JP")).unwrap_err();
        assert!(err.contains("空です"), "{err}");
        let err =
            import_logs_csv_from_path_localized(&conn, &bad_header, Some("de-DE")).unwrap_err();
        assert!(err.contains("CSV-Kopfzeile nicht erkannt"), "{err}");
        let err = import_logs_csv_from_path_localized(&conn, &bad_header, None).unwrap_err();
        assert!(err.contains("CSV 表头无法识别"), "{err}");
        let err = import_logs_csv_from_path_localized(&conn, &dir.0, Some("en-US")).unwrap_err();
        assert!(err.contains("CSV import path is a directory"), "{err}");

        let result = import_logs_csv_from_path_localized(&conn, &malformed, Some("en-US")).unwrap();
        assert_eq!(result.failed, 1);
        assert_eq!(
            result.errors,
            vec!["Line 2: expected 37 columns, got 3".to_string()]
        );
    }

    #[test]
    fn test_import_logs_csv_preserves_preset_id_and_legacy_36_col() {
        let dir = TempDirGuard::new("pitwall_csv_preset_id");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();

        let mut log = sample_log(
            "2026-09-01",
            "10:00",
            "FP1",
            MeasurementStage::HotPitIn,
            "SET-PID",
            "with preset id",
        );
        log.tyre_compound = "English DHF Slick".to_string();
        log.preset_id = Some("pirelli_gt3_dhf".to_string());
        save_measurement_log_db(&conn, log).unwrap();

        let csv_path = dir.0.join("v3_export.csv");
        export_logs_csv_to_path(&conn, &LogQueryFilter::default(), &csv_path).unwrap();

        let fresh = Connection::open_in_memory().unwrap();
        init_db(&fresh).unwrap();
        let imported = import_logs_csv_from_path(&fresh, &csv_path).unwrap();
        assert_eq!(imported.imported, 1);
        let rows = query_measurement_logs_db(&fresh, &LogQueryFilter::default()).unwrap();
        assert_eq!(rows[0].preset_id.as_deref(), Some("pirelli_gt3_dhf"));
    }
}
