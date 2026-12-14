use std::collections::HashMap;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{
    row_to_measurement_log, save_measurement_log_db, MeasurementLog, MeasurementStage,
    NewMeasurementLog, WheelMeasurement, LOG_SELECT_COLUMNS,
};
use crate::AppState;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrendWheelPoint {
    pub cold_bar: f64,
    pub hot_target_bar: f64,
    pub hot_actual_bar: f64,
    pub delta_p_bar: f64,
    pub avg_tyre_temp_c: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrendNode {
    pub index: usize,
    pub heat_cycle_label: String,
    pub log_date: String,
    pub log_time: String,
    pub track_name: String,
    pub session_name: String,
    pub ambient_temp_c: f64,
    pub track_temp_c: f64,
    pub atm_pressure_bar: f64,
    pub fl: TrendWheelPoint,
    pub fr: TrendWheelPoint,
    pub rl: TrendWheelPoint,
    pub rr: TrendWheelPoint,
    pub avg: TrendWheelPoint,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TyreSetTrendReport {
    pub tyre_set_code: String,
    pub tyre_compound: String,
    pub total_heat_cycles: usize,
    pub avg_delta_p_bar: f64,
    pub window_hit_rate_pct: f64,
    pub slope_bar_per_c: Option<f64>,
    pub slope_per_10c_bar: Option<f64>,
    pub nodes: Vec<TrendNode>,
}

fn mean_present_temps(w: &WheelMeasurement) -> Option<f64> {
    let mut sum = 0.0;
    let mut count = 0usize;
    for v in [w.temp_i, w.temp_m, w.temp_o].into_iter().flatten() {
        sum += v;
        count += 1;
    }
    if count > 0 {
        Some(sum / count as f64)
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
    let delta_p_bar = hot_actual_bar - cold_bar;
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
    let cold_bar = corners.iter().map(|c| c.cold_bar).sum::<f64>() / 4.0;
    let hot_target_bar = corners.iter().map(|c| c.hot_target_bar).sum::<f64>() / 4.0;
    let hot_actual_bar = corners.iter().map(|c| c.hot_actual_bar).sum::<f64>() / 4.0;
    let delta_p_bar = corners.iter().map(|c| c.delta_p_bar).sum::<f64>() / 4.0;

    let temps: Vec<f64> = corners.iter().filter_map(|c| c.avg_tyre_temp_c).collect();
    let avg_tyre_temp_c = if temps.is_empty() {
        None
    } else {
        Some(temps.iter().sum::<f64>() / temps.len() as f64)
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
    let mut pending_cold: HashMap<(String, String), &MeasurementLog> = HashMap::new();
    let mut nodes: Vec<TrendNode> = Vec::new();
    let mut tyre_compound = String::new();

    for log in logs {
        if tyre_compound.is_empty() && !log.tyre_compound.trim().is_empty() {
            tyre_compound = log.tyre_compound.clone();
        }

        let session_key = (log.log_date.clone(), log.session_name.clone());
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
        nodes.iter().map(|n| n.avg.delta_p_bar).sum::<f64>() / nodes.len() as f64
    };

    let window_hit_rate_pct = if nodes.is_empty() {
        0.0
    } else {
        let mut hits = 0usize;
        let total_wheels = nodes.len() * 4;
        for n in &nodes {
            for w in [&n.fl, &n.fr, &n.rl, &n.rr] {
                if (w.hot_actual_bar - w.hot_target_bar).abs() <= 0.03 {
                    hits += 1;
                }
            }
        }
        (hits as f64 / total_wheels as f64) * 100.0
    };

    let (slope_bar_per_c, slope_per_10c_bar) = if nodes.len() >= 2 {
        let n = nodes.len() as f64;
        let mean_x = nodes.iter().map(|node| node.ambient_temp_c).sum::<f64>() / n;
        let mean_y = nodes.iter().map(|node| node.avg.delta_p_bar).sum::<f64>() / n;
        let sxx: f64 = nodes
            .iter()
            .map(|node| {
                let dx = node.ambient_temp_c - mean_x;
                dx * dx
            })
            .sum();
        if sxx > 1e-9 {
            let sxy: f64 = nodes
                .iter()
                .map(|node| {
                    let dx = node.ambient_temp_c - mean_x;
                    let dy = node.avg.delta_p_bar - mean_y;
                    dx * dy
                })
                .sum();
            let slope = sxy / sxx;
            (Some(slope), Some(slope * 10.0))
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    TyreSetTrendReport {
        tyre_set_code: tyre_set_code.to_string(),
        tyre_compound,
        total_heat_cycles,
        avg_delta_p_bar,
        window_hit_rate_pct,
        slope_bar_per_c,
        slope_per_10c_bar,
        nodes,
    }
}

pub fn get_tyre_set_trend_report_db(
    conn: &Connection,
    tyre_set_code: &str,
    track_name: Option<&str>,
) -> Result<TyreSetTrendReport, String> {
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

    let mut report = build_trend_report_from_logs(code, &logs);

    if report.tyre_compound.is_empty() {
        if let Ok(compound) = conn.query_row(
            "SELECT compound FROM tyre_sets WHERE set_code = ?1",
            params![code],
            |row| row.get::<_, String>(0),
        ) {
            report.tyre_compound = compound;
        }
    }

    Ok(report)
}

fn demo_wheel(
    cold: f64,
    hot_actual: Option<f64>,
    ti: Option<f64>,
    tm: Option<f64>,
    to: Option<f64>,
) -> WheelMeasurement {
    WheelMeasurement {
        cold_bar: cold,
        hot_target_bar: 1.85,
        hot_actual_bar: hot_actual,
        temp_i: ti,
        temp_m: tm,
        temp_o: to,
    }
}

pub fn seed_demo_trend_logs_db(conn: &Connection, tyre_set_code: &str) -> Result<usize, String> {
    let code = tyre_set_code.trim();
    if code.is_empty() {
        return Err("轮胎编号不能为空".to_string());
    }

    let existing_hot_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM measurement_logs WHERE tyre_set_code = ?1 AND stage = 'HOT_PIT_IN'",
            params![code],
            |row| row.get(0),
        )
        .map_err(|e| format!("检查现有趋势记录失败: {e}"))?;

    if existing_hot_count >= 2 {
        return Ok(0);
    }

    // Clear partial/empty records (< 2 HOT_PIT_IN) so repeated clicks produce a clean 6-cycle series
    conn.execute(
        "DELETE FROM measurement_logs WHERE tyre_set_code = ?1",
        params![code],
    )
    .map_err(|e| format!("清理不完整演示日志失败: {e}"))?;

    let compound = "Pirelli P Zero DHF (GT3 光头胎)".to_string();
    let track = "上海国际赛车场".to_string();

    let demo_logs = vec![
        // HC #1 (FP1): COLD_SET + HOT_PIT_IN smart pairing
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "09:10".to_string(),
            track_name: track.clone(),
            session_name: "FP1".to_string(),
            stage: MeasurementStage::ColdSet,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 18.0,
            track_temp_c: 24.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.48, None, None, None, None),
            fr: demo_wheel(1.50, None, None, None, None),
            rl: demo_wheel(1.49, None, None, None, None),
            rr: demo_wheel(1.51, None, None, None, None),
            notes: "FP1 发车前冷压初始设定".to_string(),
        },
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "09:50".to_string(),
            track_name: track.clone(),
            session_name: "FP1".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 18.0,
            track_temp_c: 24.0,
            atm_pressure_bar: 1.013,
            // Clockwise Shanghai: FL heavy load -> +0.43 ΔP vs FR +0.37
            fl: demo_wheel(1.48, Some(1.91), Some(93.0), Some(88.5), Some(83.0)),
            fr: demo_wheel(1.50, Some(1.87), Some(87.0), Some(83.5), Some(79.5)),
            rl: demo_wheel(1.49, Some(1.89), Some(90.0), Some(86.0), Some(81.5)),
            rr: demo_wheel(1.51, Some(1.87), Some(86.5), Some(83.0), Some(79.0)),
            notes: "FP1 进站热测，FL 升温偏快，下节降低前左冷压".to_string(),
        },
        // HC #2 (FP2): COLD_SET + HOT_PIT_IN smart pairing
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "13:15".to_string(),
            track_name: track.clone(),
            session_name: "FP2".to_string(),
            stage: MeasurementStage::ColdSet,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 20.5,
            track_temp_c: 28.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.43, None, None, None, None),
            fr: demo_wheel(1.47, None, None, None, None),
            rl: demo_wheel(1.45, None, None, None, None),
            rr: demo_wheel(1.48, None, None, None, None),
            notes: "FP2 按上节比例反算下调冷压".to_string(),
        },
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "13:55".to_string(),
            track_name: track.clone(),
            session_name: "FP2".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 20.5,
            track_temp_c: 28.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.43, Some(1.88), Some(94.5), Some(89.0), Some(84.0)),
            fr: demo_wheel(1.47, Some(1.86), Some(88.5), Some(84.5), Some(80.5)),
            rl: demo_wheel(1.45, Some(1.86), Some(91.0), Some(86.5), Some(82.0)),
            rr: demo_wheel(1.48, Some(1.85), Some(87.5), Some(83.5), Some(80.0)),
            notes: "FP2 热压收敛至窗口上沿，左前压升 +0.45 bar".to_string(),
        },
        // HC #3 (FP3): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-16".to_string(),
            log_time: "09:40".to_string(),
            track_name: track.clone(),
            session_name: "FP3".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 23.0,
            track_temp_c: 33.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.40, Some(1.86), Some(95.0), Some(89.5), Some(85.0)),
            fr: demo_wheel(1.45, Some(1.85), Some(89.5), Some(85.0), Some(81.5)),
            rl: demo_wheel(1.43, Some(1.86), Some(91.5), Some(87.0), Some(83.0)),
            rr: demo_wheel(1.46, Some(1.84), Some(88.0), Some(84.0), Some(80.5)),
            notes: "FP3 独立热测，四轮全部进入 1.80-1.88 bar 窗口".to_string(),
        },
        // HC #4 (Qualifying): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-16".to_string(),
            log_time: "14:20".to_string(),
            track_name: track.clone(),
            session_name: "Qualifying".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 26.5,
            track_temp_c: 38.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.38, Some(1.86), Some(96.5), Some(90.5), Some(85.5)),
            fr: demo_wheel(1.43, Some(1.85), Some(91.0), Some(86.0), Some(82.5)),
            rl: demo_wheel(1.41, Some(1.85), Some(92.5), Some(88.0), Some(84.0)),
            rr: demo_wheel(1.44, Some(1.84), Some(89.5), Some(85.0), Some(81.5)),
            notes: "排位赛飞驰圈进站，热态抓地力处于巅峰窗口".to_string(),
        },
        // HC #5 (Warmup): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-17".to_string(),
            log_time: "09:20".to_string(),
            track_name: track.clone(),
            session_name: "Warmup".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            ambient_temp_c: 29.0,
            track_temp_c: 41.5,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.36, Some(1.85), Some(97.0), Some(91.0), Some(86.5)),
            fr: demo_wheel(1.41, Some(1.84), Some(91.5), Some(86.5), Some(83.0)),
            rl: demo_wheel(1.39, Some(1.85), Some(93.0), Some(88.5), Some(84.5)),
            rr: demo_wheel(1.43, Some(1.84), Some(90.0), Some(85.5), Some(82.0)),
            notes: "热身赛高温补偿验证，FL 压升达 +0.49 bar".to_string(),
        },
        // HC #6 (Race 1): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-17".to_string(),
            log_time: "14:45".to_string(),
            track_name: track,
            session_name: "Race 1".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound,
            ambient_temp_c: 31.0,
            track_temp_c: 44.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.34, Some(1.85), Some(98.0), Some(92.0), Some(87.0)),
            fr: demo_wheel(1.40, Some(1.85), Some(92.5), Some(87.5), Some(84.0)),
            rl: demo_wheel(1.38, Some(1.86), Some(94.0), Some(89.0), Some(85.0)),
            rr: demo_wheel(1.41, Some(1.85), Some(91.0), Some(86.5), Some(83.0)),
            notes: "正赛第一回合 Stint 结束，四轮精准锁定 1.85 bar".to_string(),
        },
    ];

    let count = demo_logs.len();
    for log in demo_logs {
        save_measurement_log_db(conn, log)?;
    }

    Ok(count)
}

#[tauri::command]
pub fn get_tyre_set_trend_report(
    app_state: State<'_, AppState>,
    tyre_set_code: String,
    track_name: Option<String>,
) -> Result<TyreSetTrendReport, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    get_tyre_set_trend_report_db(&conn, &tyre_set_code, track_name.as_deref())
}

#[tauri::command]
pub fn seed_demo_trend_logs(
    app_state: State<'_, AppState>,
    tyre_set_code: String,
) -> Result<usize, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    seed_demo_trend_logs_db(&conn, &tyre_set_code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_db;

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

    #[test]
    fn test_seed_demo_trend_logs_produces_six_nodes() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let inserted = seed_demo_trend_logs_db(&conn, "Set #Demo").expect("seed demo");
        assert_eq!(inserted, 8);

        let report = get_tyre_set_trend_report_db(&conn, "Set #Demo", None).expect("trend report");
        assert_eq!(report.total_heat_cycles, 6);
        assert_eq!(report.nodes[0].heat_cycle_label, "HC #1");
        assert_eq!(report.nodes[5].heat_cycle_label, "HC #6");
        assert!(report.slope_bar_per_c.expect("positive slope") > 0.0);

        // Second call should not duplicate when >=2 HOT_PIT_IN logs already exist
        let second = seed_demo_trend_logs_db(&conn, "Set #Demo").expect("idempotent skip");
        assert_eq!(second, 0);
    }
}
