mod diagnostics;
mod html;
mod i18n;
mod stats;
mod svg;

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::Arc;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::analytics::build_trend_report_from_logs_with_preset;
use crate::db::{query_measurement_logs_db, LogQueryFilter, MeasurementLog, MeasurementStage};
use crate::physics::WheelId;
use crate::presets::{list_presets_db, match_preset_by_id_or_name, TyrePreset};
use crate::storage::atomic_write_bytes;
use crate::AppState;

use diagnostics::build_diagnostics;
pub use html::ReportWindowThresholds;
pub use html::{export_event_report_html_to_path, html_escape, render_report_html};
use stats::{compute_wheel_stats, mean_finite_iter};

pub use crate::common::AppLocale as ReportLocale;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportFilter {
    pub event_title: String,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub track_name: Option<String>,
    pub tyre_set_code: String,
    pub ref_ambient_temp_c: f64,
    pub engineer_summary: String,
    #[serde(default)]
    pub locale: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WheelReportStats {
    pub wheel: WheelId,
    pub avg_cold_bar: f64,
    pub hot_min_bar: f64,
    pub hot_avg_bar: f64,
    pub hot_max_bar: f64,
    pub avg_target_error_bar: f64,
    pub mae_bar: f64,
    pub session_spread_bar: f64,
    pub avg_delta_p_bar: f64,
    pub max_delta_p_bar: f64,
    pub avg_temp_i: Option<f64>,
    pub avg_temp_m: Option<f64>,
    pub avg_temp_o: Option<f64>,
    pub avg_delta_tm_c: Option<f64>,
    pub avg_delta_tio_c: Option<f64>,
    pub window_hit_rate_pct: f64,
    pub recommended_next_cold_bar: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EventReportSummary {
    pub event_title: String,
    pub track_name: String,
    pub tyre_set_code: String,
    pub tyre_compound: String,
    pub date_range: String,
    pub ref_ambient_temp_c: f64,
    pub session_count: usize,
    pub heat_cycles: usize,
    pub overall_hit_rate_pct: f64,
    pub avg_ambient_temp_c: f64,
    pub avg_track_temp_c: f64,
    pub avg_delta_p_bar: f64,
    pub wheels: Vec<WheelReportStats>,
    pub diagnostics: Vec<String>,
    pub engineer_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventReportPreview {
    pub summary: EventReportSummary,
    pub html: String,
}

struct ReportInputs {
    logs: Vec<MeasurementLog>,
    presets: Vec<TyrePreset>,
}

fn validate_report_filter(filter: &ReportFilter) -> Result<(), String> {
    let locale = ReportLocale::from_opt(filter.locale.as_deref());
    let set_code = filter.tyre_set_code.trim();
    if set_code.is_empty() {
        return Err(i18n::missing_set_code_error(locale));
    }
    if !filter.ref_ambient_temp_c.is_finite()
        || !(-273.15..=150.0).contains(&filter.ref_ambient_temp_c)
    {
        return Err(i18n::invalid_ref_temp_error(locale));
    }
    Ok(())
}

fn query_report_inputs(conn: &Connection, filter: &ReportFilter) -> Result<ReportInputs, String> {
    let query_filter = LogQueryFilter {
        session_name: None,
        tyre_set_code: Some(filter.tyre_set_code.trim().to_string()),
        track_name: filter.track_name.clone(),
        start_date: filter.start_date.clone(),
        end_date: filter.end_date.clone(),
        keyword: None,
        locale: filter.locale.clone(),
        stage: None,
        limit: None,
        offset: None,
        sort_by: None,
        sort_dir: None,
    };

    // query_measurement_logs_db returns DESC; reverse to ASC for chronological pairing and report tables
    let mut logs = query_measurement_logs_db(conn, &query_filter)?;
    logs.reverse();
    let presets = list_presets_db(conn)?;
    Ok(ReportInputs { logs, presets })
}

fn render_event_report(
    filter: &ReportFilter,
    inputs: ReportInputs,
) -> Result<EventReportPreview, String> {
    let locale = ReportLocale::from_opt(filter.locale.as_deref());
    let set_code = filter.tyre_set_code.trim();
    let logs = inputs.logs;
    let presets = inputs.presets;

    let tyre_compound = logs
        .iter()
        .find_map(|l| (!l.tyre_compound.trim().is_empty()).then(|| l.tyre_compound.clone()))
        .unwrap_or_else(|| i18n::unspecified_compound_label(locale).to_string());

    let preset_id = logs.iter().find_map(|l| {
        l.preset_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    });
    let matched_preset = match_preset_by_id_or_name(&presets, preset_id, &tyre_compound);
    let trend = build_trend_report_from_logs_with_preset(set_code, &logs, matched_preset);

    let k_factor = matched_preset.map(|p| p.k_factor).unwrap_or(0.0065);
    let hot_min_bar = matched_preset.map(|p| p.hot_min_bar).unwrap_or_else(|| {
        trend
            .nodes
            .first()
            .map(|n| (n.avg.hot_target_bar - 0.04).max(0.0))
            .unwrap_or(1.80)
    });
    let hot_max_bar = matched_preset.map(|p| p.hot_max_bar).unwrap_or_else(|| {
        trend
            .nodes
            .first()
            .map(|n| n.avg.hot_target_bar + 0.04)
            .unwrap_or(1.88)
    });
    let temp_min_c = matched_preset.map(|p| p.temp_min_c).unwrap_or(75.0);
    let temp_max_c = matched_preset.map(|p| p.temp_max_c).unwrap_or(100.0);
    let hit_window = matched_preset.map(|p| (p.hot_min_bar, p.hot_max_bar));

    let track_name = filter
        .track_name
        .as_ref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let tracks: BTreeSet<String> = logs.iter().map(|l| l.track_name.clone()).collect();
            if tracks.is_empty() {
                None
            } else {
                Some(tracks.into_iter().collect::<Vec<_>>().join(" / "))
            }
        })
        .unwrap_or_else(|| i18n::all_tracks_label(locale).to_string());

    let date_range = match (logs.first(), logs.last()) {
        (Some(first), Some(last)) => {
            if first.log_date == last.log_date {
                first.log_date.clone()
            } else {
                format!("{} ~ {}", first.log_date, last.log_date)
            }
        }
        _ => match (&filter.start_date, &filter.end_date) {
            (Some(s), Some(e)) if !s.trim().is_empty() && !e.trim().is_empty() => {
                format!("{s} ~ {e}")
            }
            _ => i18n::no_records_label(locale).to_string(),
        },
    };

    let unique_sessions: BTreeSet<(&str, &str, &str)> = logs
        .iter()
        .map(|l| {
            (
                l.log_date.as_str(),
                l.track_name.as_str(),
                l.session_name.as_str(),
            )
        })
        .collect();
    let session_count = unique_sessions.len();

    let (avg_ambient_temp_c, avg_track_temp_c) = if !trend.nodes.is_empty() {
        (
            mean_finite_iter(
                trend.nodes.iter().map(|node| node.ambient_temp_c),
                filter.ref_ambient_temp_c,
            ),
            mean_finite_iter(
                trend.nodes.iter().map(|node| node.track_temp_c),
                filter.ref_ambient_temp_c,
            ),
        )
    } else if !logs.is_empty() {
        (
            mean_finite_iter(
                logs.iter().map(|l| l.ambient_temp_c),
                filter.ref_ambient_temp_c,
            ),
            mean_finite_iter(
                logs.iter().map(|l| l.track_temp_c),
                filter.ref_ambient_temp_c,
            ),
        )
    } else {
        (filter.ref_ambient_temp_c, filter.ref_ambient_temp_c)
    };

    let hot_logs: Vec<MeasurementLog> = logs
        .iter()
        .filter(|l| l.stage == MeasurementStage::HotPitIn)
        .cloned()
        .collect();
    let omi_source = if hot_logs.is_empty() {
        &logs
    } else {
        &hot_logs
    };

    let wheels = vec![
        compute_wheel_stats(
            WheelId::Fl,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
            hit_window,
        ),
        compute_wheel_stats(
            WheelId::Fr,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
            hit_window,
        ),
        compute_wheel_stats(
            WheelId::Rl,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
            hit_window,
        ),
        compute_wheel_stats(
            WheelId::Rr,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
            hit_window,
        ),
    ];

    let diagnostics = build_diagnostics(
        &wheels,
        &trend.nodes,
        temp_min_c,
        temp_max_c,
        hit_window,
        locale,
    );

    let event_title = if filter.event_title.trim().is_empty() {
        i18n::default_event_title(locale, set_code)
    } else {
        filter.event_title.trim().to_string()
    };

    let summary = EventReportSummary {
        event_title,
        track_name,
        tyre_set_code: set_code.to_string(),
        tyre_compound,
        date_range,
        ref_ambient_temp_c: filter.ref_ambient_temp_c,
        session_count,
        heat_cycles: trend.total_heat_cycles,
        overall_hit_rate_pct: trend.window_hit_rate_pct,
        avg_ambient_temp_c,
        avg_track_temp_c,
        avg_delta_p_bar: trend.avg_delta_p_bar,
        wheels,
        diagnostics,
        engineer_summary: filter.engineer_summary.clone(),
    };

    let html = render_report_html(
        &summary,
        &trend.nodes,
        &logs,
        ReportWindowThresholds {
            hot_min_bar,
            hot_max_bar,
            temp_min_c,
            temp_max_c,
        },
        locale,
    );

    Ok(EventReportPreview { summary, html })
}

pub fn generate_event_report_db(
    conn: &Connection,
    filter: &ReportFilter,
) -> Result<EventReportPreview, String> {
    validate_report_filter(filter)?;
    let inputs = query_report_inputs(conn, filter)?;
    render_event_report(filter, inputs)
}

#[tauri::command]
pub fn preview_event_report(
    app_state: State<'_, AppState>,
    filter: ReportFilter,
) -> Result<EventReportPreview, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    generate_event_report_db(&conn, &filter)
}

#[tauri::command]
pub async fn export_event_report_html(
    app_state: State<'_, AppState>,
    filter: ReportFilter,
    file_path: String,
) -> Result<(), String> {
    let db = Arc::clone(&app_state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(file_path);
        html::validate_html_export_path(&path)?;
        validate_report_filter(&filter)?;
        let inputs = {
            let conn = db.lock().map_err(|e| format!("获取数据库锁失败: {e}"))?;
            let inputs = query_report_inputs(&conn, &filter)?;
            drop(conn);
            inputs
        };
        let preview = render_event_report(&filter, inputs)?;
        atomic_write_bytes(&path, preview.html.as_bytes())
    })
    .await
    .map_err(|e| format!("报告导出任务失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analytics::{get_tyre_set_trend_report_db, seed_demo_trend_logs_db};
    use crate::db::{
        export_logs_csv_to_path, get_tyre_sets_summary_db, init_db, save_measurement_log_db,
        NewMeasurementLog, WheelMeasurement,
    };
    use std::fs;

    #[test]
    fn test_event_report_stats_asymmetry_escaping_and_svg() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        seed_demo_trend_logs_db(&conn, "Set #Report").expect("seed demo");

        let preview = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "SIC GT3 <Round 1> & \"Test\"".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #Report".to_string(),
                ref_ambient_temp_c: 28.0,
                engineer_summary: "需关注 <script>alert(1)</script> 前左负荷".to_string(),
                locale: None,
            },
        )
        .expect("generate event report");

        assert_eq!(preview.summary.heat_cycles, 6);
        assert_eq!(preview.summary.session_count, 6);
        assert_eq!(preview.summary.wheels.len(), 4);

        // Clockwise Shanghai: FL has higher avg_delta_p than FR, and lower recommended cold bar
        let fl = &preview.summary.wheels[0];
        let fr = &preview.summary.wheels[1];
        assert!(fl.avg_delta_p_bar > fr.avg_delta_p_bar);
        assert!(fl.recommended_next_cold_bar < fr.recommended_next_cold_bar);

        // Front axle asymmetry diagnostic should trigger
        assert!(preview
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("前轴左右压升不对称") && d.contains("FL 左前")));

        // HTML escaping and A4 print CSS + both inline SVGs
        assert!(preview.html.contains("@page"));
        assert!(preview
            .html
            .contains("SIC GT3 &lt;Round 1&gt; &amp; &quot;Test&quot;"));
        assert!(!preview.html.contains("<script>alert(1)</script>"));
        assert!(preview
            .html
            .contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        let svg_count = preview.html.matches("<svg ").count();
        assert_eq!(svg_count, 2);

        let html_path =
            std::env::temp_dir().join(format!("pitwall_report_test_{}.html", std::process::id()));
        export_event_report_html_to_path(
            &conn,
            &ReportFilter {
                event_title: "Export Test".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #Report".to_string(),
                ref_ambient_temp_c: 25.0,
                engineer_summary: "ok".to_string(),
                locale: None,
            },
            &html_path,
        )
        .expect("export html");
        assert!(html_path.exists());
        let _ = fs::remove_file(&html_path);
    }

    #[test]
    fn test_golden_path_end_to_end_pipeline() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let set_code = "Set #Golden";
        let seeded = seed_demo_trend_logs_db(&conn, set_code).expect("seed demo trend logs");
        assert_eq!(seeded, 8);

        let summaries = get_tyre_sets_summary_db(&conn).expect("get tyre sets summary");
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].set_code, set_code);
        assert_eq!(summaries[0].heat_cycles, 6);
        assert_eq!(summaries[0].total_logs, 8);

        let trend = get_tyre_set_trend_report_db(&conn, set_code, None).expect("get trend report");
        assert_eq!(trend.total_heat_cycles, 6);
        assert_eq!(trend.nodes.len(), 6);
        assert_eq!(trend.nodes[0].heat_cycle_label, "HC #1");
        assert_eq!(trend.nodes[5].heat_cycle_label, "HC #6");
        assert!(trend.slope_bar_per_c.expect("OLS slope") > 0.0);

        let filter = ReportFilter {
            event_title: "Golden Path 赛事复盘".to_string(),
            start_date: None,
            end_date: None,
            track_name: None,
            tyre_set_code: set_code.to_string(),
            ref_ambient_temp_c: 26.0,
            engineer_summary: "全链路验证通过".to_string(),
            locale: None,
        };

        let preview = generate_event_report_db(&conn, &filter).expect("preview event report");
        assert_eq!(preview.summary.heat_cycles, 6);
        assert_eq!(preview.summary.wheels.len(), 4);
        assert_eq!(preview.html.matches("<svg ").count(), 2);

        let temp_dir =
            std::env::temp_dir().join(format!("pitwall_golden_{}_{}", std::process::id(), "e2e"));
        let html_path = temp_dir.join("golden_report.html");
        let csv_path = temp_dir.join("golden_logs.csv");

        export_event_report_html_to_path(&conn, &filter, &html_path)
            .expect("export event report html");
        let html_text = fs::read_to_string(&html_path).expect("read exported html");
        assert!(html_text.contains("@page"));
        assert_eq!(html_text.matches("<svg ").count(), 2);
        assert!(html_text.contains("Golden Path 赛事复盘"));

        let csv_filter = LogQueryFilter {
            tyre_set_code: Some(set_code.to_string()),
            ..Default::default()
        };
        let csv_rows =
            export_logs_csv_to_path(&conn, &csv_filter, &csv_path).expect("export logs csv");
        assert_eq!(csv_rows, 8);

        let csv_bytes = fs::read(&csv_path).expect("read exported csv");
        assert!(csv_bytes.len() > 3);
        assert_eq!(&csv_bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let csv_utf8 = std::str::from_utf8(&csv_bytes[3..]).expect("valid utf8 after BOM");
        assert!(csv_utf8.contains(set_code));

        let _ = fs::remove_file(&html_path);
        let _ = fs::remove_file(&csv_path);
        let _ = fs::remove_dir(&temp_dir);
    }

    #[test]
    fn test_report_generation_and_html_svg_across_all_locales() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        seed_demo_trend_logs_db(&conn, "Set #Locale").expect("seed demo");

        let cases = [
            (
                "zh-CN",
                r#"<html lang="zh-CN">"#,
                "工程自动诊断结论",
                "前轴左右压升不对称",
                "FL (左前)",
                "胎压 (bar)",
                "胎温 (°C)",
                "赛事轮胎工程报告",
            ),
            (
                "en-US",
                r#"<html lang="en-US">"#,
                "Automated Engineering Diagnostics",
                "Front axle pressure-gain asymmetry",
                "FL (Front Left)",
                "Pressure (bar)",
                "Tyre Temp (°C)",
                "Motorsport Tyre Engineering Report",
            ),
            (
                "ja-JP",
                r#"<html lang="ja-JP">"#,
                "エンジニアリング自動診断",
                "フロントアクスル左右の昇圧非対称",
                "FL (左フロント)",
                "内圧 (bar)",
                "タイヤ温度 (°C)",
                "モータースポーツ タイヤエンジニアリングレポート",
            ),
            (
                "de-DE",
                r#"<html lang="de-DE">"#,
                "Automatisierte Ingenieursdiagnose",
                "Asymmetrie beim Druckaufbau der Vorderachse",
                "FL (Vorne Links)",
                "Druck (bar)",
                "Reifentemp. (°C)",
                "Motorsport-Reifen-Ingenieursbericht",
            ),
        ];

        for (
            locale,
            expected_lang,
            expected_diag_heading,
            expected_diag_text,
            expected_wheel,
            expected_y_pressure,
            expected_y_temp,
            expected_default_title,
        ) in cases
        {
            let preview = generate_event_report_db(
                &conn,
                &ReportFilter {
                    event_title: "".to_string(),
                    start_date: None,
                    end_date: None,
                    track_name: None,
                    tyre_set_code: "Set #Locale".to_string(),
                    ref_ambient_temp_c: 26.0,
                    engineer_summary: "".to_string(),
                    locale: Some(locale.to_string()),
                },
            )
            .expect("generate localized report");

            assert!(preview.summary.event_title.contains(expected_default_title));
            assert!(preview
                .summary
                .diagnostics
                .iter()
                .any(|d| d.contains(expected_diag_text)));

            assert!(preview.html.contains(expected_lang));
            assert!(preview.html.contains("@page"));
            assert_eq!(preview.html.matches("<svg ").count(), 2);
            assert!(preview.html.contains(expected_diag_heading));
            assert!(preview.html.contains(expected_wheel));
            assert!(preview.html.contains(expected_y_pressure));
            assert!(preview.html.contains(expected_y_temp));

            assert!(!preview.html.to_ascii_lowercase().contains("psi"));
            assert!(!preview.html.contains("°F"));
            for d in &preview.summary.diagnostics {
                assert!(!d.to_ascii_lowercase().contains("psi"));
                assert!(!d.contains("°F"));
            }
        }

        // Empty filter fallback localization check in en-US
        let empty_en = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #NonExistent".to_string(),
                ref_ambient_temp_c: 25.0,
                engineer_summary: "".to_string(),
                locale: Some("en-US".to_string()),
            },
        )
        .expect("empty en-US report");
        assert_eq!(empty_en.summary.track_name, "All Tracks");
        assert_eq!(empty_en.summary.date_range, "No Records");
        assert_eq!(empty_en.summary.tyre_compound, "Unspecified Compound");
        assert!(empty_en
            .html
            .contains("No heat cycle pressure trend data available"));
        assert!(empty_en
            .html
            .contains("No O-M-I tread temperature records available"));
    }

    #[test]
    fn test_negative_delta_p_formatting_and_next_cold_math_and_a4_css() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        // Cooling/pressure-loss run: cold 1.60 -> hot 1.55 => delta_p = -0.050 bar
        let w = WheelMeasurement {
            cold_bar: 1.60,
            hot_target_bar: 1.85,
            hot_actual_bar: Some(1.55),
            temp_i: Some(60.0),
            temp_m: Some(60.0),
            temp_o: Some(60.0),
        };
        save_measurement_log_db(
            &conn,
            NewMeasurementLog {
                log_date: "2026-08-01".to_string(),
                log_time: "09:00".to_string(),
                track_name: "Ice Ring".to_string(),
                session_name: "FP1".to_string(),
                stage: MeasurementStage::HotPitIn,
                tyre_set_code: "Set #Neg".to_string(),
                tyre_compound: "Pirelli P Zero DHF (GT3 光头胎)".to_string(),
                preset_id: Some("pirelli_gt3_dhf".to_string()),
                ambient_temp_c: 20.0,
                track_temp_c: 18.0,
                atm_pressure_bar: 1.013,
                fl: w.clone(),
                fr: w.clone(),
                rl: w.clone(),
                rr: w,
                notes: "cooling test".to_string(),
            },
        )
        .unwrap();

        let cold_ref = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "Neg ΔP Test".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #Neg".to_string(),
                ref_ambient_temp_c: 10.0, // 10 °C colder than run -> higher cold recommendation
                engineer_summary: String::new(),
                locale: Some("en-US".to_string()),
            },
        )
        .expect("neg dp report");

        let hot_ref = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "Neg ΔP Test".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #Neg".to_string(),
                ref_ambient_temp_c: 30.0, // 10 °C hotter than run -> lower cold recommendation
                engineer_summary: String::new(),
                locale: Some("en-US".to_string()),
            },
        )
        .expect("hot ref report");

        assert!(!cold_ref.html.contains("+-"));
        assert!(cold_ref.html.contains("-0.050 bar"));
        assert!(cold_ref.html.contains("-0.050 (max -0.050)"));
        assert!(cold_ref.html.contains("size: A4 portrait;"));
        assert!(cold_ref.html.contains("table-header-group"));
        assert!(cold_ref.html.contains("overflow-wrap: anywhere;"));

        let expected_after_trial = (1.60 + 1.013) * (1.85 + 1.013) / (1.55 + 1.013) - 1.013;
        let k = 0.0065; // Pirelli DHF preset k_factor
        assert!(
            (cold_ref.summary.wheels[0].recommended_next_cold_bar
                - (expected_after_trial + k * 10.0))
                .abs()
                < 1e-9
        );
        assert!(
            (hot_ref.summary.wheels[0].recommended_next_cold_bar
                - (expected_after_trial - k * 10.0))
                .abs()
                < 1e-9
        );
        assert!(
            cold_ref.summary.wheels[0].recommended_next_cold_bar
                > hot_ref.summary.wheels[0].recommended_next_cold_bar
        );
    }

    #[test]
    fn test_report_hit_rate_prefers_preset_window_over_default_fallback() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        // Pirelli DHF window is 1.80–1.88 bar. With target 1.85, actual 1.81 is:
        // - a hit inside the preset window
        // - a miss under the target ±0.03 bar fallback (diff 0.04)
        let w = WheelMeasurement {
            cold_bar: 1.40,
            hot_target_bar: 1.85,
            hot_actual_bar: Some(1.81),
            temp_i: Some(90.0),
            temp_m: Some(86.0),
            temp_o: Some(82.0),
        };
        let make_log = |set_code: &str, compound: &str| NewMeasurementLog {
            log_date: "2026-08-02".to_string(),
            log_time: "10:00".to_string(),
            track_name: "Spa".to_string(),
            session_name: "FP1".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: set_code.to_string(),
            tyre_compound: compound.to_string(),
            preset_id: None,
            ambient_temp_c: 22.0,
            track_temp_c: 30.0,
            atm_pressure_bar: 1.013,
            fl: w.clone(),
            fr: w.clone(),
            rl: w.clone(),
            rr: w.clone(),
            notes: String::new(),
        };

        save_measurement_log_db(
            &conn,
            make_log("Set #PresetHit", "Pirelli P Zero DHF (GT3 光头胎)"),
        )
        .unwrap();
        save_measurement_log_db(&conn, make_log("Set #Fallback", "Unknown Tyre")).unwrap();

        let preset_report = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "Hit".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #PresetHit".to_string(),
                ref_ambient_temp_c: 22.0,
                engineer_summary: String::new(),
                locale: None,
            },
        )
        .expect("preset report");
        assert!((preset_report.summary.overall_hit_rate_pct - 100.0).abs() < 1e-9);
        assert!((preset_report.summary.wheels[0].window_hit_rate_pct - 100.0).abs() < 1e-9);

        let fallback_report = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "Fallback".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #Fallback".to_string(),
                ref_ambient_temp_c: 22.0,
                engineer_summary: String::new(),
                locale: None,
            },
        )
        .expect("fallback report");
        assert_eq!(fallback_report.summary.overall_hit_rate_pct, 0.0);
        assert_eq!(fallback_report.summary.wheels[0].window_hit_rate_pct, 0.0);
    }

    #[test]
    fn test_english_compound_name_matches_window_via_preset_id() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let w = WheelMeasurement {
            cold_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: Some(1.81), // inside DHF 1.80-1.88, outside fallback ±0.03
            temp_i: Some(90.0),
            temp_m: Some(86.0),
            temp_o: Some(82.0),
        };
        save_measurement_log_db(
            &conn,
            NewMeasurementLog {
                log_date: "2026-09-01".to_string(),
                log_time: "10:00".to_string(),
                track_name: "Spa".to_string(),
                session_name: "FP1".to_string(),
                stage: MeasurementStage::HotPitIn,
                tyre_set_code: "Set #EN".to_string(),
                tyre_compound: "DHF Slick (English Label)".to_string(),
                preset_id: Some("pirelli_gt3_dhf".to_string()),
                ambient_temp_c: 22.0,
                track_temp_c: 30.0,
                atm_pressure_bar: 1.013,
                fl: w.clone(),
                fr: w.clone(),
                rl: w.clone(),
                rr: w,
                notes: String::new(),
            },
        )
        .unwrap();

        let trend = get_tyre_set_trend_report_db(&conn, "Set #EN", None).unwrap();
        assert!((trend.window_hit_rate_pct - 100.0).abs() < 1e-9);

        let report = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "EN Compound".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #EN".to_string(),
                ref_ambient_temp_c: 22.0,
                engineer_summary: String::new(),
                locale: Some("en-US".to_string()),
            },
        )
        .unwrap();
        assert!((report.summary.overall_hit_rate_pct - 100.0).abs() < 1e-9);
    }

    #[test]
    fn test_positive_negative_cancellation_reports_instability_not_stable() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let make_run = |time: &str, session: &str, hot: f64| {
            let w = WheelMeasurement {
                cold_bar: 1.44,
                hot_target_bar: 1.85,
                hot_actual_bar: Some(hot),
                temp_i: Some(90.0),
                temp_m: Some(86.0),
                temp_o: Some(82.0),
            };
            NewMeasurementLog {
                log_date: "2026-09-02".to_string(),
                log_time: time.to_string(),
                track_name: "Spa".to_string(),
                session_name: session.to_string(),
                stage: MeasurementStage::HotPitIn,
                tyre_set_code: "Set #Cancel".to_string(),
                tyre_compound: "DHF English".to_string(),
                preset_id: Some("pirelli_gt3_dhf".to_string()),
                ambient_temp_c: 22.0,
                track_temp_c: 30.0,
                atm_pressure_bar: 1.013,
                fl: w.clone(),
                fr: w.clone(),
                rl: w.clone(),
                rr: w,
                notes: String::new(),
            }
        };

        save_measurement_log_db(&conn, make_run("09:00", "FP1", 1.70)).unwrap();
        save_measurement_log_db(&conn, make_run("11:00", "FP2", 2.00)).unwrap();

        let zh = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: "Volatility".to_string(),
                start_date: None,
                end_date: None,
                track_name: None,
                tyre_set_code: "Set #Cancel".to_string(),
                ref_ambient_temp_c: 22.0,
                engineer_summary: String::new(),
                locale: Some("zh-CN".to_string()),
            },
        )
        .unwrap();

        let fl = &zh.summary.wheels[0];
        assert!(fl.avg_target_error_bar.abs() < 1e-9);
        assert!((fl.window_hit_rate_pct - 0.0).abs() < 1e-9);
        assert!((fl.mae_bar - 0.15).abs() < 1e-9);
        assert!((fl.session_spread_bar - 0.30).abs() < 1e-9);
        assert!(zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("达标率不足") && d.contains("波动偏大")));
        assert!(!zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("均处于理想窗口")));
        assert!(zh.html.contains("MAE / 波动 (Max−Min)"));
        assert!(zh.html.contains("0.150 / 0.300"));
    }

    #[test]
    fn test_report_missing_and_cold_temps_defer_advice_never_ideal() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let save_case = |set_code: &str, temps: (Option<f64>, Option<f64>, Option<f64>)| {
            let w = WheelMeasurement {
                cold_bar: 1.44,
                hot_target_bar: 1.85,
                hot_actual_bar: Some(1.85),
                temp_i: temps.0,
                temp_m: temps.1,
                temp_o: temps.2,
            };
            save_measurement_log_db(
                &conn,
                NewMeasurementLog {
                    log_date: "2026-09-03".to_string(),
                    log_time: "09:00".to_string(),
                    track_name: "Spa".to_string(),
                    session_name: "FP1".to_string(),
                    stage: MeasurementStage::HotPitIn,
                    tyre_set_code: set_code.to_string(),
                    tyre_compound: "DHF".to_string(),
                    preset_id: Some("pirelli_gt3_dhf".to_string()),
                    ambient_temp_c: 22.0,
                    track_temp_c: 30.0,
                    atm_pressure_bar: 1.013,
                    fl: w.clone(),
                    fr: w.clone(),
                    rl: w.clone(),
                    rr: w,
                    notes: String::new(),
                },
            )
            .unwrap();
        };

        save_case("Set #MissingT", (None, None, None));
        save_case("Set #ColdT", (Some(40.0), Some(45.0), Some(42.0)));
        save_case("Set #IdealT", (Some(88.0), Some(84.0), Some(80.0)));

        let run = |set_code: &str, locale: &str| {
            generate_event_report_db(
                &conn,
                &ReportFilter {
                    event_title: "Temp Gate".to_string(),
                    start_date: None,
                    end_date: None,
                    track_name: None,
                    tyre_set_code: set_code.to_string(),
                    ref_ambient_temp_c: 22.0,
                    engineer_summary: String::new(),
                    locale: Some(locale.to_string()),
                },
            )
            .unwrap()
        };

        let missing_zh = run("Set #MissingT", "zh-CN");
        assert!(missing_zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("暂缓调校建议") && d.contains("复测")));
        assert!(!missing_zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("均处于理想窗口")));

        let cold_zh = run("Set #ColdT", "zh-CN");
        assert!(cold_zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("暂缓调校建议") && d.contains("40.0 / 45.0 / 42.0")));
        assert!(!cold_zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("建议热态微降") || d.contains("增大负外倾")));
        assert!(!cold_zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("均处于理想窗口")));

        for (loc, needle) in [
            ("en-US", "deferring setup advice"),
            ("ja-JP", "調整提案を保留"),
            ("de-DE", "Setup-Empfehlung zurückgestellt"),
        ] {
            let r = run("Set #ColdT", loc);
            assert!(r.summary.diagnostics.iter().any(|d| d.contains(needle)));
        }

        let ideal_zh = run("Set #IdealT", "zh-CN");
        assert!(ideal_zh
            .summary
            .diagnostics
            .iter()
            .any(|d| d.contains("均处于理想窗口")));
    }
}
