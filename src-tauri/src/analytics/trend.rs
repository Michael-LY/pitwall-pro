use std::collections::HashMap;

use rusqlite::{params, Connection};

use crate::common::{is_pressure_hit, AppLocale, FLOAT_EPS};
use crate::db::{
    csv_escape, csv_escape_text, fmt_num, row_to_measurement_log, MeasurementLog, MeasurementStage,
    WheelMeasurement, LOG_SELECT_COLUMNS,
};
use crate::presets::{list_presets_db, match_preset_by_id_or_name, TyrePreset};

use super::{TrendNode, TrendWheelPoint, TyreSetTrendReport};

const TREND_NODE_WHEEL_SAMPLES: usize = 4;

struct LinearFit {
    slope: f64,
    r_squared: Option<f64>,
}

/// Welford online covariance avoids overflow and improves numerical stability on shifted X values.
fn welford_linear_fit<I>(points: I) -> Option<LinearFit>
where
    I: IntoIterator<Item = (f64, f64)>,
{
    let mut count = 0usize;
    let mut mean_x = 0.0_f64;
    let mut mean_y = 0.0_f64;
    let mut sxx = 0.0_f64;
    let mut sxy = 0.0_f64;
    let mut syy = 0.0_f64;

    for (x, y) in points {
        if !x.is_finite() || !y.is_finite() {
            continue;
        }
        count += 1;
        let n = count as f64;
        let dx = x - mean_x;
        mean_x += dx / n;
        let dy = y - mean_y;
        mean_y += dy / n;
        let dx2 = x - mean_x;
        sxx += dx * dx2;
        sxy += dx * (y - mean_y);
        syy += dy * (y - mean_y);
    }

    if count < 2 || !sxx.is_finite() || sxx <= FLOAT_EPS || !sxy.is_finite() {
        return None;
    }
    let slope = sxy / sxx;
    if !slope.is_finite() {
        return None;
    }
    let r_squared = if syy.is_finite() && syy > FLOAT_EPS {
        let r2 = (sxy * sxy) / (sxx * syy);
        r2.is_finite().then(|| r2.clamp(0.0, 1.0))
    } else {
        None
    };
    Some(LinearFit { slope, r_squared })
}

fn mean_present_temps(w: &WheelMeasurement) -> Option<f64> {
    let mut count = 0.0_f64;
    let mut mean = 0.0_f64;
    for v in [w.temp_i, w.temp_m, w.temp_o].into_iter().flatten() {
        if v.is_finite() {
            count += 1.0;
            mean += (v - mean) / count;
        }
    }
    if count > 0.0 && mean.is_finite() {
        Some(mean)
    } else {
        None
    }
}

fn build_wheel_point(
    cold_source: &WheelMeasurement,
    hot_source: &WheelMeasurement,
) -> Option<TrendWheelPoint> {
    let hot_actual_bar = hot_source.hot_actual_bar?;
    let cold_bar = cold_source.cold_bar;
    let hot_target_bar = hot_source.hot_target_bar;
    if !cold_bar.is_finite() || !hot_target_bar.is_finite() || !hot_actual_bar.is_finite() {
        return None;
    }
    let delta_p_bar = hot_actual_bar - cold_bar;
    if !delta_p_bar.is_finite() {
        return None;
    }
    let avg_tyre_temp_c = mean_present_temps(hot_source);

    Some(TrendWheelPoint {
        cold_bar,
        hot_target_bar,
        hot_actual_bar,
        delta_p_bar,
        avg_tyre_temp_c,
    })
}

fn build_avg_point(
    fl: &TrendWheelPoint,
    fr: &TrendWheelPoint,
    rl: &TrendWheelPoint,
    rr: &TrendWheelPoint,
) -> TrendWheelPoint {
    let corners = [fl, fr, rl, rr];
    let cold_bar = corners.iter().map(|c| c.cold_bar / 4.0).sum::<f64>();
    let hot_target_bar = corners.iter().map(|c| c.hot_target_bar / 4.0).sum::<f64>();
    let hot_actual_bar = corners.iter().map(|c| c.hot_actual_bar / 4.0).sum::<f64>();
    let delta_p_bar = corners.iter().map(|c| c.delta_p_bar / 4.0).sum::<f64>();

    let mut t_count = 0.0_f64;
    let mut t_mean = 0.0_f64;
    for t in corners.iter().filter_map(|c| c.avg_tyre_temp_c) {
        if t.is_finite() {
            t_count += 1.0;
            t_mean += (t - t_mean) / t_count;
        }
    }
    let avg_tyre_temp_c = if t_count > 0.0 && t_mean.is_finite() {
        Some(t_mean)
    } else {
        None
    };

    TrendWheelPoint {
        cold_bar,
        hot_target_bar,
        hot_actual_bar,
        delta_p_bar,
        avg_tyre_temp_c,
    }
}

pub fn build_trend_report_from_logs(
    tyre_set_code: &str,
    logs: &[MeasurementLog],
) -> TyreSetTrendReport {
    build_trend_report_from_logs_with_preset(tyre_set_code, logs, None)
}

pub fn build_trend_report_from_logs_with_preset(
    tyre_set_code: &str,
    logs: &[MeasurementLog],
    preset: Option<&TyrePreset>,
) -> TyreSetTrendReport {
    let mut pending_cold: HashMap<(String, String, String), &MeasurementLog> = HashMap::new();
    let mut nodes: Vec<TrendNode> = Vec::new();
    let mut tyre_compound = String::new();

    for log in logs {
        if tyre_compound.is_empty() && !log.tyre_compound.trim().is_empty() {
            tyre_compound = log.tyre_compound.clone();
        }

        let session_key = (
            log.log_date.trim().to_string(),
            log.track_name.trim().to_string(),
            log.session_name.trim().to_string(),
        );
        match log.stage {
            MeasurementStage::ColdSet => {
                pending_cold.insert(session_key, log);
            }
            MeasurementStage::HotPitIn => {
                let cold_log = pending_cold.remove(&session_key).unwrap_or(log);
                let (Some(fl), Some(fr), Some(rl), Some(rr)) = (
                    build_wheel_point(&cold_log.fl, &log.fl),
                    build_wheel_point(&cold_log.fr, &log.fr),
                    build_wheel_point(&cold_log.rl, &log.rl),
                    build_wheel_point(&cold_log.rr, &log.rr),
                ) else {
                    continue;
                };

                let avg = build_avg_point(&fl, &fr, &rl, &rr);
                let index = nodes.len() + 1;
                nodes.push(TrendNode {
                    index,
                    heat_cycle_label: format!("HC #{index}"),
                    log_date: log.log_date.clone(),
                    log_time: log.log_time.clone(),
                    track_name: log.track_name.clone(),
                    session_name: log.session_name.clone(),
                    ambient_temp_c: log.ambient_temp_c,
                    track_temp_c: log.track_temp_c,
                    atm_pressure_bar: log.atm_pressure_bar,
                    fl,
                    fr,
                    rl,
                    rr,
                    avg,
                });
            }
            MeasurementStage::PostBleed => {}
        }
    }

    let total_heat_cycles = nodes.len();
    let avg_delta_p_bar = if nodes.is_empty() {
        0.0
    } else {
        let mut count = 0.0_f64;
        let mut mean = 0.0_f64;
        for n in &nodes {
            if n.avg.delta_p_bar.is_finite() {
                count += 1.0;
                mean += (n.avg.delta_p_bar - mean) / count;
            }
        }
        if count > 0.0 && mean.is_finite() {
            mean
        } else {
            0.0
        }
    };

    let window_hit_rate_pct = if nodes.is_empty() {
        0.0
    } else {
        let hit_window = preset.map(|p| (p.hot_min_bar, p.hot_max_bar));
        let mut hits = 0usize;
        let total_wheels = nodes.len() * 4;
        for n in &nodes {
            for w in [&n.fl, &n.fr, &n.rl, &n.rr] {
                if is_pressure_hit(w.hot_actual_bar, w.hot_target_bar, hit_window) {
                    hits += 1;
                }
            }
        }
        (hits as f64 / total_wheels as f64) * 100.0
    };

    let (slope_bar_per_c, slope_per_10c_bar, r_squared) = match welford_linear_fit(
        nodes
            .iter()
            .map(|node| (node.ambient_temp_c, node.avg.delta_p_bar)),
    ) {
        Some(fit) => {
            let slope_10c = fit.slope * 10.0;
            if slope_10c.is_finite() {
                (Some(fit.slope), Some(slope_10c), fit.r_squared)
            } else {
                (None, None, None)
            }
        }
        None => (None, None, None),
    };

    let track_temp_slope_bar_per_c = welford_linear_fit(
        nodes
            .iter()
            .map(|node| (node.track_temp_c, node.avg.delta_p_bar)),
    )
    .map(|fit| fit.slope);

    TyreSetTrendReport {
        tyre_set_code: tyre_set_code.to_string(),
        tyre_compound,
        total_heat_cycles,
        avg_delta_p_bar,
        window_hit_rate_pct,
        slope_bar_per_c,
        slope_per_10c_bar,
        r_squared,
        track_temp_slope_bar_per_c,
        nodes,
    }
}

fn get_trend_report_and_window_db(
    conn: &Connection,
    tyre_set_code: &str,
    track_name: Option<&str>,
) -> Result<(TyreSetTrendReport, Option<(f64, f64)>), String> {
    let code = tyre_set_code.trim();
    if code.is_empty() {
        return Err("轮胎编号 (tyreSetCode) 不能为空".to_string());
    }

    let track_filter = track_name.map(str::trim).filter(|s| !s.is_empty());

    let logs = if let Some(track) = track_filter {
        let sql = format!(
            "SELECT {LOG_SELECT_COLUMNS}
             FROM measurement_logs
             WHERE tyre_set_code = ?1 AND track_name = ?2
             ORDER BY log_date ASC, log_time ASC, id ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("查询趋势日志失败: {e}"))?;
        let rows = stmt
            .query_map(params![code, track], row_to_measurement_log)
            .map_err(|e| format!("执行趋势日志查询失败: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("读取趋势日志失败: {e}"))?
    } else {
        let sql = format!(
            "SELECT {LOG_SELECT_COLUMNS}
             FROM measurement_logs
             WHERE tyre_set_code = ?1
             ORDER BY log_date ASC, log_time ASC, id ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("查询趋势日志失败: {e}"))?;
        let rows = stmt
            .query_map(params![code], row_to_measurement_log)
            .map_err(|e| format!("执行趋势日志查询失败: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("读取趋势日志失败: {e}"))?
    };

    let mut tyre_compound = logs
        .iter()
        .find_map(|log| (!log.tyre_compound.trim().is_empty()).then(|| log.tyre_compound.clone()))
        .unwrap_or_default();
    if tyre_compound.is_empty() {
        if let Ok(compound) = conn.query_row(
            "SELECT compound FROM tyre_sets WHERE set_code = ?1",
            params![code],
            |row| row.get::<_, String>(0),
        ) {
            tyre_compound = compound;
        }
    }
    let preset_id = logs.iter().find_map(|log| {
        log.preset_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    });

    let presets = list_presets_db(conn)?;
    let matched_preset = match_preset_by_id_or_name(&presets, preset_id, &tyre_compound);
    let preset_window = matched_preset.map(|p| (p.hot_min_bar, p.hot_max_bar));
    let mut report = build_trend_report_from_logs_with_preset(code, &logs, matched_preset);
    if report.tyre_compound.is_empty() {
        report.tyre_compound = tyre_compound;
    }

    Ok((report, preset_window))
}

pub fn get_tyre_set_trend_report_db(
    conn: &Connection,
    tyre_set_code: &str,
    track_name: Option<&str>,
) -> Result<TyreSetTrendReport, String> {
    let (report, _) = get_trend_report_and_window_db(conn, tyre_set_code, track_name)?;
    Ok(report)
}

/// Queries the trend report and the matched preset window under the DB lock so
/// the caller can release the lock before rendering and writing the CSV.
pub(super) fn query_trend_csv_source(
    conn: &Connection,
    tyre_set_code: &str,
    track_name: Option<&str>,
) -> Result<(TyreSetTrendReport, Option<(f64, f64)>), String> {
    get_trend_report_and_window_db(conn, tyre_set_code, track_name)
}

/// Renders the trend report as a UTF-8 BOM CSV, one row per heat-cycle node.
pub(crate) fn render_trend_csv(
    report: &TyreSetTrendReport,
    preset_window: Option<(f64, f64)>,
    locale: Option<&str>,
) -> String {
    let locale = AppLocale::from_opt(locale);
    let mut out = String::with_capacity(3 + 512 + report.nodes.len() * 256);
    out.push('\u{FEFF}');
    let headers: Vec<String> = locale
        .trend_csv_headers()
        .into_iter()
        .map(|h| csv_escape(&h))
        .collect();
    out.push_str(&headers.join(","));
    out.push_str("\r\n");

    let mut cells: Vec<String> = Vec::with_capacity(20);
    for node in &report.nodes {
        cells.clear();
        let hit = is_pressure_hit(
            node.avg.hot_actual_bar,
            node.avg.hot_target_bar,
            preset_window,
        );
        cells.push(csv_escape_text(&node.log_date));
        cells.push(csv_escape_text(&node.log_time));
        cells.push(csv_escape_text(&node.track_name));
        cells.push(csv_escape_text(&node.session_name));
        cells.push(csv_escape_text(MeasurementStage::HotPitIn.as_str()));
        cells.push(fmt_num(node.avg.cold_bar, 3));
        cells.push(fmt_num(node.avg.hot_actual_bar, 3));
        cells.push(fmt_num(node.avg.delta_p_bar, 3));
        cells.push(fmt_num(node.ambient_temp_c, 1));
        cells.push(fmt_num(node.track_temp_c, 1));
        for wheel in [&node.fl, &node.fr, &node.rl, &node.rr] {
            cells.push(fmt_num(wheel.cold_bar, 3));
            cells.push(fmt_num(wheel.hot_actual_bar, 3));
        }
        cells.push(if hit { "1" } else { "0" }.to_string());
        cells.push(TREND_NODE_WHEEL_SAMPLES.to_string());
        out.push_str(&cells.join(","));
        out.push_str("\r\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analytics::demo::demo_wheel;
    use crate::analytics::{seed_demo_trend_logs_db, seed_demo_trend_logs_db_with_locale};
    use crate::db::test_support::{parse_rfc4180, TempDirGuard};
    use crate::db::{
        init_db, save_measurement_log_db, validate_csv_export_path, NewMeasurementLog,
    };
    use crate::storage::atomic_write_bytes;
    use std::fs;
    use std::path::Path;

    #[test]
    fn test_pairing_standalone_and_ols_regression() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        // Pairing in FP1: COLD_SET has 1.48, HOT_PIT_IN has placeholder 1.40 -> paired node must use 1.48
        save_measurement_log_db(
            &conn,
            NewMeasurementLog {
                log_date: "2026-06-01".to_string(),
                log_time: "09:00".to_string(),
                track_name: "珠海国际赛车场".to_string(),
                session_name: "FP1".to_string(),
                stage: MeasurementStage::ColdSet,
                tyre_set_code: "Set #T1".to_string(),
                tyre_compound: "Pirelli P Zero DHF".to_string(),
                preset_id: None,
                ambient_temp_c: 20.0,
                track_temp_c: 26.0,
                atm_pressure_bar: 1.013,
                fl: demo_wheel(1.48, None, None, None, None),
                fr: demo_wheel(1.48, None, None, None, None),
                rl: demo_wheel(1.48, None, None, None, None),
                rr: demo_wheel(1.48, None, None, None, None),
                notes: "".to_string(),
            },
        )
        .unwrap();

        save_measurement_log_db(
            &conn,
            NewMeasurementLog {
                log_date: "2026-06-01".to_string(),
                log_time: "09:40".to_string(),
                track_name: "珠海国际赛车场".to_string(),
                session_name: "FP1".to_string(),
                stage: MeasurementStage::HotPitIn,
                tyre_set_code: "Set #T1".to_string(),
                tyre_compound: "Pirelli P Zero DHF".to_string(),
                preset_id: None,
                ambient_temp_c: 20.0,
                track_temp_c: 26.0,
                atm_pressure_bar: 1.013,
                fl: demo_wheel(1.40, Some(1.88), Some(90.0), Some(86.0), Some(82.0)),
                fr: demo_wheel(1.40, Some(1.88), Some(90.0), Some(86.0), Some(82.0)),
                rl: demo_wheel(1.40, Some(1.88), Some(90.0), Some(86.0), Some(82.0)),
                rr: demo_wheel(1.40, Some(1.88), Some(90.0), Some(86.0), Some(82.0)),
                notes: "".to_string(),
            },
        )
        .unwrap();

        // Standalone HOT_PIT_IN in FP2 at 30.0°C with deltaP = 0.50 (cold 1.35 -> hot 1.85)
        save_measurement_log_db(
            &conn,
            NewMeasurementLog {
                log_date: "2026-06-01".to_string(),
                log_time: "14:00".to_string(),
                track_name: "珠海国际赛车场".to_string(),
                session_name: "FP2".to_string(),
                stage: MeasurementStage::HotPitIn,
                tyre_set_code: "Set #T1".to_string(),
                tyre_compound: "Pirelli P Zero DHF".to_string(),
                preset_id: None,
                ambient_temp_c: 30.0,
                track_temp_c: 40.0,
                atm_pressure_bar: 1.013,
                fl: demo_wheel(1.35, Some(1.85), Some(94.0), Some(88.0), Some(84.0)),
                fr: demo_wheel(1.35, Some(1.85), Some(94.0), Some(88.0), Some(84.0)),
                rl: demo_wheel(1.35, Some(1.85), Some(94.0), Some(88.0), Some(84.0)),
                rr: demo_wheel(1.35, Some(1.85), Some(94.0), Some(88.0), Some(84.0)),
                notes: "".to_string(),
            },
        )
        .unwrap();

        let report = get_tyre_set_trend_report_db(&conn, "Set #T1", None).expect("trend report");
        assert_eq!(report.total_heat_cycles, 2);
        assert_eq!(report.nodes[0].heat_cycle_label, "HC #1");
        assert!((report.nodes[0].fl.cold_bar - 1.48).abs() < 1e-6);
        assert!((report.nodes[0].avg.delta_p_bar - 0.40).abs() < 1e-6);
        assert!((report.nodes[1].avg.delta_p_bar - 0.50).abs() < 1e-6);

        // OLS slope from (20, 0.40) to (30, 0.50) = +0.01 bar/°C, +0.10 bar/10°C
        let slope = report.slope_bar_per_c.expect("slope exists");
        assert!((slope - 0.01).abs() < 1e-6);
        assert!((report.slope_per_10c_bar.unwrap() - 0.10).abs() < 1e-6);
        assert!((report.window_hit_rate_pct - 100.0).abs() < 1e-6);
    }

    #[allow(clippy::too_many_arguments)]
    fn make_hot_log(
        id: i64,
        date: &str,
        time: &str,
        track: &str,
        session: &str,
        amb: f64,
        cold: f64,
        hot: f64,
        target: f64,
        temps: (Option<f64>, Option<f64>, Option<f64>),
    ) -> MeasurementLog {
        let w = WheelMeasurement {
            cold_bar: cold,
            hot_target_bar: target,
            hot_actual_bar: Some(hot),
            temp_i: temps.0,
            temp_m: temps.1,
            temp_o: temps.2,
        };
        MeasurementLog {
            id,
            log_date: date.to_string(),
            log_time: time.to_string(),
            track_name: track.to_string(),
            session_name: session.to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: "Set #Edge".to_string(),
            tyre_compound: "Test".to_string(),
            preset_id: None,
            ambient_temp_c: amb,
            track_temp_c: amb + 10.0,
            atm_pressure_bar: 1.013,
            fl: w.clone(),
            fr: w.clone(),
            rl: w.clone(),
            rr: w,
            notes: String::new(),
        }
    }

    #[test]
    fn test_trend_report_serde_uses_uppercase_10c_key() {
        let logs = vec![
            make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "S1",
                20.0,
                1.45,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                2,
                "2026-06-01",
                "11:00",
                "T",
                "S2",
                30.0,
                1.35,
                1.85,
                1.85,
                (None, None, None),
            ),
        ];
        let report = build_trend_report_from_logs("Set #Json", &logs);
        let json = serde_json::to_value(&report).expect("serialize trend report");
        assert!(
            json.get("slopePer10CBar").is_some(),
            "expected slopePer10CBar key"
        );
        assert!(
            json.get("slopePer10cBar").is_none(),
            "unexpected lowercase slopePer10cBar key"
        );
        assert!((json["slopePer10CBar"].as_f64().unwrap() - 0.10).abs() < 1e-9);
    }

    #[test]
    fn test_trend_report_degenerate_datasets_and_numerical_edge_cases() {
        // Empty logs
        let empty = build_trend_report_from_logs("Set #Empty", &[]);
        assert_eq!(empty.total_heat_cycles, 0);
        assert_eq!(empty.avg_delta_p_bar, 0.0);
        assert_eq!(empty.window_hit_rate_pct, 0.0);
        assert!(empty.slope_bar_per_c.is_none());
        assert!(empty.slope_per_10c_bar.is_none());

        // Single point -> no OLS slope
        let single = build_trend_report_from_logs(
            "Set #1",
            &[make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "FP1",
                20.0,
                1.45,
                1.88,
                1.85,
                (Some(90.0), None, Some(80.0)),
            )],
        );
        assert_eq!(single.total_heat_cycles, 1);
        assert!(single.slope_bar_per_c.is_none());
        // Exact +0.03 bar edge (1.88 - 1.85 = 0.030000000000000027 in IEEE 754) MUST count as hit
        assert!((single.window_hit_rate_pct - 100.0).abs() < 1e-9);
        assert!((single.nodes[0].avg.avg_tyre_temp_c.unwrap() - 85.0).abs() < 1e-9);

        // Constant X & identical points -> no slope (avoid div-by-zero)
        let const_x = build_trend_report_from_logs(
            "Set #ConstX",
            &[
                make_hot_log(
                    1,
                    "2026-06-01",
                    "09:00",
                    "T",
                    "FP1",
                    22.0,
                    1.45,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
                make_hot_log(
                    2,
                    "2026-06-01",
                    "10:00",
                    "T",
                    "FP2",
                    22.0,
                    1.40,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
            ],
        );
        assert!(const_x.slope_bar_per_c.is_none());

        // Near-constant X (dx = 1e-5 => sxx <= 1e-9) -> rejected cleanly
        let tiny_dx = build_trend_report_from_logs(
            "Set #TinyDx",
            &[
                make_hot_log(
                    1,
                    "2026-06-01",
                    "09:00",
                    "T",
                    "FP1",
                    20.0,
                    1.45,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
                make_hot_log(
                    2,
                    "2026-06-01",
                    "10:00",
                    "T",
                    "FP2",
                    20.0 + 1e-5,
                    1.44,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
            ],
        );
        assert!(tiny_dx.slope_bar_per_c.is_none());

        // Shifted X values (numerical cancellation test): exact slope 0.01 bar/°C
        let shifted = build_trend_report_from_logs(
            "Set #Shift",
            &[
                make_hot_log(
                    1,
                    "2026-06-01",
                    "09:00",
                    "T",
                    "S1",
                    1e9,
                    1.45,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
                make_hot_log(
                    2,
                    "2026-06-01",
                    "10:00",
                    "T",
                    "S2",
                    1e9 + 1.0,
                    1.44,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
                make_hot_log(
                    3,
                    "2026-06-01",
                    "11:00",
                    "T",
                    "S3",
                    1e9 + 2.0,
                    1.43,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
            ],
        );
        assert!((shifted.slope_bar_per_c.unwrap() - 0.01).abs() < 1e-9);

        // NaN/Inf corrupt records skipped or excluded from mean & slope
        let corrupt = vec![
            make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "S1",
                20.0,
                f64::NAN,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                2,
                "2026-06-01",
                "10:00",
                "T",
                "S2",
                f64::INFINITY,
                1.40,
                1.85,
                1.85,
                (Some(f64::NAN), Some(90.0), None),
            ),
            make_hot_log(
                3,
                "2026-06-01",
                "11:00",
                "T",
                "S3",
                20.0,
                1.45,
                1.85,
                1.85,
                (Some(f64::INFINITY), Some(80.0), Some(84.0)),
            ),
            make_hot_log(
                4,
                "2026-06-01",
                "12:00",
                "T",
                "S4",
                30.0,
                1.35,
                1.85,
                1.85,
                (None, None, None),
            ),
        ];
        let cleaned = build_trend_report_from_logs("Set #Corrupt", &corrupt);
        // Row 1 dropped due to NaN cold_bar; rows 2-4 kept, row 2 excluded from OLS due to Inf ambient temp
        assert_eq!(cleaned.total_heat_cycles, 3);
        assert!((cleaned.nodes[0].avg.avg_tyre_temp_c.unwrap() - 90.0).abs() < 1e-9);
        assert!((cleaned.nodes[1].avg.avg_tyre_temp_c.unwrap() - 82.0).abs() < 1e-9);
        assert!((cleaned.slope_bar_per_c.unwrap() - 0.01).abs() < 1e-9);

        // Extreme outlier produces finite negative/positive OLS slope without NaN/Inf
        let outlier = build_trend_report_from_logs(
            "Set #Outlier",
            &[
                make_hot_log(
                    1,
                    "2026-06-01",
                    "09:00",
                    "T",
                    "S1",
                    20.0,
                    1.45,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
                make_hot_log(
                    2,
                    "2026-06-01",
                    "10:00",
                    "T",
                    "S2",
                    25.0,
                    1.40,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
                make_hot_log(
                    3,
                    "2026-06-01",
                    "11:00",
                    "T",
                    "S3",
                    1000.0,
                    1.35,
                    1.85,
                    1.85,
                    (None, None, None),
                ),
            ],
        );
        assert!(outlier.slope_bar_per_c.unwrap().is_finite());

        // Cross-track same-date same-session COLD_SET must not pair across tracks, and PostBleed is ignored
        let mut cross_cold = make_hot_log(
            1,
            "2026-06-01",
            "09:00",
            "TrackA",
            "FP1",
            20.0,
            1.11,
            1.85,
            1.85,
            (None, None, None),
        );
        cross_cold.stage = MeasurementStage::ColdSet;
        cross_cold.fl.hot_actual_bar = None;
        let cross_hot = make_hot_log(
            2,
            "2026-06-01",
            "09:40",
            "TrackB",
            "FP1",
            20.0,
            1.48,
            1.85,
            1.85,
            (None, None, None),
        );
        let mut post_bleed = make_hot_log(
            3,
            "2026-06-01",
            "09:45",
            "TrackB",
            "FP1",
            20.0,
            1.48,
            1.80,
            1.85,
            (None, None, None),
        );
        post_bleed.stage = MeasurementStage::PostBleed;
        let cross_report =
            build_trend_report_from_logs("Set #Cross", &[cross_cold, cross_hot, post_bleed]);
        assert_eq!(cross_report.total_heat_cycles, 1);
        assert!((cross_report.nodes[0].fl.cold_bar - 1.48).abs() < 1e-9);
    }

    #[test]
    fn test_trend_report_db_filters_and_demo_hit_rate_exact() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        assert!(get_tyre_set_trend_report_db(&conn, "   ", None).is_err());

        seed_demo_trend_logs_db(&conn, "Set #Demo2").expect("seed demo");
        // Verify HC #2 FL (1.88 vs target 1.85) now counts as a hit => 22/24 = 91.666...%
        let full = get_tyre_set_trend_report_db(&conn, "Set #Demo2", None).expect("trend");
        assert!((full.window_hit_rate_pct - (22.0 / 24.0 * 100.0)).abs() < 1e-9);

        // Non-matching track returns empty report while falling back to tyre_sets compound
        let filtered = get_tyre_set_trend_report_db(&conn, "Set #Demo2", Some("不存在的赛道"))
            .expect("filtered");
        assert_eq!(filtered.total_heat_cycles, 0);
        assert_eq!(filtered.tyre_compound, "Pirelli P Zero DHF (GT3 光头胎)");
    }

    fn preset_with_window(min_bar: f64, max_bar: f64) -> TyrePreset {
        TyrePreset {
            id: "test_preset".to_string(),
            name: "Test Preset".to_string(),
            category: "Slick".to_string(),
            hot_target_bar: 1.85,
            hot_min_bar: min_bar,
            hot_max_bar: max_bar,
            cold_ref_bar: 1.44,
            temp_min_c: 70.0,
            temp_max_c: 100.0,
            k_factor: 0.0065,
            is_builtin: false,
            notes: String::new(),
        }
    }

    #[test]
    fn test_trend_report_hit_rate_prefers_preset_window_and_falls_back() {
        let logs = vec![make_hot_log(
            1,
            "2026-06-01",
            "09:00",
            "T",
            "S1",
            20.0,
            1.40,
            1.81,
            1.85,
            (None, None, None),
        )];

        // Preset window 1.80–1.88 includes 1.81 -> hit
        let with_preset = build_trend_report_from_logs_with_preset(
            "Set #Hit",
            &logs,
            Some(&preset_with_window(1.80, 1.88)),
        );
        assert!((with_preset.window_hit_rate_pct - 100.0).abs() < 1e-9);

        // Fallback target ±0.03 excludes 1.81 (diff 0.04) -> miss
        let fallback = build_trend_report_from_logs("Set #Hit", &logs);
        assert_eq!(fallback.window_hit_rate_pct, 0.0);

        // Narrow preset 1.84–1.86 excludes 1.88; fallback includes exact +0.03 edge
        let edge_logs = vec![make_hot_log(
            1,
            "2026-06-01",
            "09:00",
            "T",
            "S1",
            20.0,
            1.45,
            1.88,
            1.85,
            (None, None, None),
        )];
        let narrow = build_trend_report_from_logs_with_preset(
            "Set #Edge",
            &edge_logs,
            Some(&preset_with_window(1.84, 1.86)),
        );
        assert_eq!(narrow.window_hit_rate_pct, 0.0);
        assert!(
            (build_trend_report_from_logs("Set #Edge", &edge_logs).window_hit_rate_pct - 100.0)
                .abs()
                < 1e-9
        );

        // DB path matches preset by compound, otherwise falls back to ±0.03
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");
        let wheel = WheelMeasurement {
            cold_bar: 1.40,
            hot_target_bar: 1.85,
            hot_actual_bar: Some(1.81),
            temp_i: Some(90.0),
            temp_m: Some(86.0),
            temp_o: Some(82.0),
        };
        for (set_code, compound) in [
            ("Set #PresetDb", "Pirelli P Zero DHF (GT3 光头胎)"),
            ("Set #FallbackDb", "Unknown Tyre"),
        ] {
            save_measurement_log_db(
                &conn,
                NewMeasurementLog {
                    log_date: "2026-06-01".to_string(),
                    log_time: "09:00".to_string(),
                    track_name: "T".to_string(),
                    session_name: "FP1".to_string(),
                    stage: MeasurementStage::HotPitIn,
                    tyre_set_code: set_code.to_string(),
                    tyre_compound: compound.to_string(),
                    preset_id: None,
                    ambient_temp_c: 20.0,
                    track_temp_c: 30.0,
                    atm_pressure_bar: 1.013,
                    fl: wheel.clone(),
                    fr: wheel.clone(),
                    rl: wheel.clone(),
                    rr: wheel.clone(),
                    notes: String::new(),
                },
            )
            .unwrap();
        }
        let preset_report = get_tyre_set_trend_report_db(&conn, "Set #PresetDb", None).unwrap();
        assert!((preset_report.window_hit_rate_pct - 100.0).abs() < 1e-9);
        let fallback_report = get_tyre_set_trend_report_db(&conn, "Set #FallbackDb", None).unwrap();
        assert_eq!(fallback_report.window_hit_rate_pct, 0.0);
    }

    #[test]
    fn test_trend_report_r_squared_and_track_temp_slope_on_known_data() {
        // Perfectly linear: ambient 20/25/30, deltaP 0.40/0.45/0.50, track 30/35/40
        let mut perfect_logs = vec![
            make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "S1",
                20.0,
                1.45,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                2,
                "2026-06-01",
                "10:00",
                "T",
                "S2",
                25.0,
                1.40,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                3,
                "2026-06-01",
                "11:00",
                "T",
                "S3",
                30.0,
                1.35,
                1.85,
                1.85,
                (None, None, None),
            ),
        ];
        perfect_logs[0].track_temp_c = 30.0;
        perfect_logs[1].track_temp_c = 35.0;
        perfect_logs[2].track_temp_c = 40.0;
        let perfect = build_trend_report_from_logs("Set #Perfect", &perfect_logs);
        assert!((perfect.slope_bar_per_c.unwrap() - 0.01).abs() < 1e-9);
        assert!((perfect.slope_per_10c_bar.unwrap() - 0.10).abs() < 1e-9);
        assert!((perfect.r_squared.unwrap() - 1.0).abs() < 1e-9);
        assert!((perfect.track_temp_slope_bar_per_c.unwrap() - 0.01).abs() < 1e-9);

        // Noisy data: ambient [20,25,30,35], deltaP [0.40,0.42,0.44,0.47], track [25,35,45,55]
        // OLS ambient slope = 0.0046, R² ≈ 0.988785, track-temp slope = 0.0023
        let mut noisy_logs = vec![
            make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "S1",
                20.0,
                1.45,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                2,
                "2026-06-01",
                "10:00",
                "T",
                "S2",
                25.0,
                1.43,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                3,
                "2026-06-01",
                "11:00",
                "T",
                "S3",
                30.0,
                1.41,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                4,
                "2026-06-01",
                "12:00",
                "T",
                "S4",
                35.0,
                1.38,
                1.85,
                1.85,
                (None, None, None),
            ),
        ];
        noisy_logs[0].track_temp_c = 25.0;
        noisy_logs[1].track_temp_c = 35.0;
        noisy_logs[2].track_temp_c = 45.0;
        noisy_logs[3].track_temp_c = 55.0;
        let noisy = build_trend_report_from_logs("Set #Noisy", &noisy_logs);
        assert!((noisy.slope_bar_per_c.unwrap() - 0.0046).abs() < 1e-9);
        assert!((noisy.r_squared.unwrap() - 0.9887850467289719).abs() < 1e-6);
        assert!((noisy.track_temp_slope_bar_per_c.unwrap() - 0.0023).abs() < 1e-9);

        // Serde exposes the new fields as camelCase
        let json = serde_json::to_value(&noisy).unwrap();
        assert!(json.get("rSquared").is_some());
        assert!(json.get("trackTempSlopeBarPerC").is_some());

        // Insufficient / degenerate data -> None
        let empty = build_trend_report_from_logs("Set #Empty", &[]);
        assert!(empty.r_squared.is_none());
        assert!(empty.track_temp_slope_bar_per_c.is_none());
        let single = build_trend_report_from_logs("Set #One", &perfect_logs[..1]);
        assert!(single.r_squared.is_none());
        assert!(single.track_temp_slope_bar_per_c.is_none());

        // Constant ambient -> ambient slope & R² None; track temp still varies
        let mut const_ambient = vec![
            make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "S1",
                22.0,
                1.45,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                2,
                "2026-06-01",
                "10:00",
                "T",
                "S2",
                22.0,
                1.40,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                3,
                "2026-06-01",
                "11:00",
                "T",
                "S3",
                22.0,
                1.35,
                1.85,
                1.85,
                (None, None, None),
            ),
        ];
        const_ambient[0].track_temp_c = 30.0;
        const_ambient[1].track_temp_c = 35.0;
        const_ambient[2].track_temp_c = 40.0;
        let const_report = build_trend_report_from_logs("Set #ConstAmb", &const_ambient);
        assert!(const_report.slope_bar_per_c.is_none());
        assert!(const_report.r_squared.is_none());
        assert!((const_report.track_temp_slope_bar_per_c.unwrap() - 0.01).abs() < 1e-9);
    }

    #[test]
    fn test_render_trend_csv_bom_headers_locales_and_formatting() {
        let logs = vec![
            make_hot_log(
                1,
                "2026-06-01",
                "09:00",
                "T",
                "FP1",
                20.0,
                1.45,
                1.85,
                1.85,
                (None, None, None),
            ),
            make_hot_log(
                2,
                "2026-06-01",
                "11:00",
                "=Track",
                "FP2",
                30.0,
                1.35,
                1.80,
                1.85,
                (None, None, None),
            ),
        ];
        let report = build_trend_report_from_logs_with_preset(
            "Set #Csv",
            &logs,
            Some(&preset_with_window(1.80, 1.88)),
        );
        let window = Some((1.80, 1.88));

        let out = render_trend_csv(&report, window, Some("en-US"));
        assert_eq!(&out.as_bytes()[..3], &[0xEF, 0xBB, 0xBF]);
        assert!(out.ends_with("\r\n"));
        let lower = out.to_ascii_lowercase();
        assert!(!lower.contains("psi"));
        assert!(!out.contains("°F"));

        let rows = parse_rfc4180(out.strip_prefix('\u{FEFF}').unwrap());
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].len(), 20);
        assert_eq!(rows[1].len(), 20);
        assert_eq!(rows[0][0], "Date");
        assert_eq!(rows[0][5], "Avg Cold (bar)");
        assert_eq!(rows[0][6], "Avg Hot (bar)");
        assert_eq!(rows[0][7], "Avg ΔP (bar)");
        assert_eq!(rows[0][8], "Ambient Temp (°C)");
        assert_eq!(rows[0][9], "Track Temp (°C)");
        assert_eq!(rows[0][10], "FL Cold (bar)");
        assert_eq!(rows[0][11], "FL Hot (bar)");
        assert_eq!(rows[0][18], "Target Window Hit");
        assert_eq!(rows[0][19], "Sample Count");

        // Row 1: 1.45 cold -> 1.85 hot, delta 0.400, inside 1.80-1.88 window
        assert_eq!(rows[1][0], "2026-06-01");
        assert_eq!(rows[1][1], "09:00");
        assert_eq!(rows[1][2], "T");
        assert_eq!(rows[1][3], "FP1");
        assert_eq!(rows[1][4], "HOT_PIT_IN");
        assert_eq!(rows[1][5], "1.450");
        assert_eq!(rows[1][6], "1.850");
        assert_eq!(rows[1][7], "0.400");
        assert_eq!(rows[1][8], "20.0");
        assert_eq!(rows[1][9], "30.0");
        assert_eq!(rows[1][10], "1.450");
        assert_eq!(rows[1][11], "1.850");
        assert_eq!(rows[1][18], "1");
        assert_eq!(rows[1][19], "4");

        // Row 2: hot 1.80 is inside window (1.80-1.88), formula-guarded track name
        assert_eq!(rows[2][2], "'=Track");
        assert_eq!(rows[2][5], "1.350");
        assert_eq!(rows[2][6], "1.800");
        assert_eq!(rows[2][7], "0.450");
        assert_eq!(rows[2][18], "1");

        for (loc, expected_col) in [("zh-CN", "日期"), ("ja-JP", "日付"), ("de-DE", "Datum")] {
            let loc_out = render_trend_csv(&report, window, Some(loc));
            assert_eq!(&loc_out.as_bytes()[..3], &[0xEF, 0xBB, 0xBF]);
            let loc_rows = parse_rfc4180(loc_out.strip_prefix('\u{FEFF}').unwrap());
            assert_eq!(loc_rows.len(), 3);
            assert_eq!(loc_rows[0].len(), 20);
            assert_eq!(loc_rows[0][0], expected_col, "locale {loc}");
            assert!(!loc_out.to_ascii_lowercase().contains("psi"));
            assert!(!loc_out.contains("°F"));
        }

        // Empty report still writes BOM + header only
        let empty = build_trend_report_from_logs("Set #None", &[]);
        let empty_out = render_trend_csv(&empty, None, Some("en-US"));
        assert_eq!(
            parse_rfc4180(empty_out.strip_prefix('\u{FEFF}').unwrap()).len(),
            1
        );
    }

    #[test]
    fn test_export_trend_csv_to_temp_path() {
        let dir = TempDirGuard::new("pitwall_trend_csv");
        let conn = Connection::open_in_memory().unwrap();
        init_db(&conn).unwrap();
        seed_demo_trend_logs_db_with_locale(&conn, "Set #CsvExport", Some("en-US")).unwrap();

        let csv_path = dir.0.join("trend.csv");
        let (report, window) =
            query_trend_csv_source(&conn, "Set #CsvExport", None).expect("query source");
        assert_eq!(report.nodes.len(), 6);
        let out = render_trend_csv(&report, window, Some("en-US"));
        atomic_write_bytes(&csv_path, out.as_bytes()).unwrap();

        let bytes = fs::read(&csv_path).unwrap();
        assert_eq!(&bytes[..3], &[0xEF, 0xBB, 0xBF]);
        let text = std::str::from_utf8(&bytes[3..]).unwrap();
        let rows = parse_rfc4180(text);
        assert_eq!(rows.len(), 7, "header + 6 heat-cycle rows");
        assert_eq!(rows[0].len(), 20);
        assert_eq!(rows[0][0], "Date");
        for row in &rows[1..] {
            assert_eq!(row.len(), 20);
            assert_eq!(row[4], "HOT_PIT_IN");
            // 3-decimal pressure columns (avg cold/hot/delta + 4 wheels x 2)
            for idx in [5, 6, 7, 10, 11, 12, 13, 14, 15, 16, 17] {
                let parts: Vec<&str> = row[idx].split('.').collect();
                assert_eq!(parts.len(), 2, "column {idx} should be decimal");
                assert_eq!(parts[1].len(), 3, "column {idx} should have 3 decimals");
            }
            assert!(row[18] == "0" || row[18] == "1");
            assert_eq!(row[19], "4");
        }

        // Track filter yields zero rows but still writes header
        let filtered_path = dir.0.join("trend_filtered.csv");
        let (filtered_report, filtered_window) =
            query_trend_csv_source(&conn, "Set #CsvExport", Some("No Such Track")).unwrap();
        assert!(filtered_report.nodes.is_empty());
        let filtered_out = render_trend_csv(&filtered_report, filtered_window, Some("en-US"));
        atomic_write_bytes(&filtered_path, filtered_out.as_bytes()).unwrap();
        let filtered_rows =
            parse_rfc4180(std::str::from_utf8(&fs::read(&filtered_path).unwrap()[3..]).unwrap());
        assert_eq!(filtered_rows.len(), 1);

        // Invalid paths are rejected by the shared CSV path validator
        assert!(validate_csv_export_path(Path::new("")).is_err());
        assert!(validate_csv_export_path(Path::new("bad.txt")).is_err());
        assert!(validate_csv_export_path(&dir.0).is_err());
        assert!(validate_csv_export_path(&csv_path).is_ok());

        // Blank tyre code surfaces an error
        assert!(query_trend_csv_source(&conn, "   ", None).is_err());
    }
}
