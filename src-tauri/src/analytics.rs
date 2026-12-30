use std::collections::HashMap;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::common::{is_pressure_hit, AppLocale, FLOAT_EPS};
use crate::db::{
    row_to_measurement_log, save_measurement_log_db, MeasurementLog, MeasurementStage,
    NewMeasurementLog, WheelMeasurement, LOG_SELECT_COLUMNS,
};
use crate::presets::{list_presets_db, match_preset, TyrePreset};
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
    #[serde(rename = "slopePer10CBar")]
    pub slope_per_10c_bar: Option<f64>,
    pub r_squared: Option<f64>,
    pub track_temp_slope_bar_per_c: Option<f64>,
    pub nodes: Vec<TrendNode>,
}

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

    let presets = list_presets_db(conn)?;
    let matched_preset = match_preset(&presets, &tyre_compound);
    let mut report = build_trend_report_from_logs_with_preset(code, &logs, matched_preset);
    if report.tyre_compound.is_empty() {
        report.tyre_compound = tyre_compound;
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

struct DemoCopy {
    track: &'static str,
    compound: &'static str,
    notes: [&'static str; 8],
}

fn demo_copy(locale: AppLocale) -> DemoCopy {
    match locale {
        AppLocale::ZhCn => DemoCopy {
            track: "上海国际赛车场",
            compound: "Pirelli P Zero DHF (GT3 光头胎)",
            notes: [
                "FP1 发车前冷压初始设定",
                "FP1 进站热测，FL 升温偏快，下节降低前左冷压",
                "FP2 按上节比例反算下调冷压",
                "FP2 热压收敛至窗口上沿，左前压升 +0.45 bar",
                "FP3 独立热测，四轮全部进入 1.80-1.88 bar 窗口",
                "排位赛飞驰圈进站，热态抓地力处于巅峰窗口",
                "热身赛高温补偿验证，FL 压升达 +0.49 bar",
                "正赛第一回合 Stint 结束，四轮精准锁定 1.85 bar",
            ],
        },
        AppLocale::EnUs => DemoCopy {
            track: "Shanghai International Circuit",
            compound: "Pirelli P Zero DHF",
            notes: [
                "FP1 cold pressure baseline set before leaving pit lane",
                "FP1 pit-in hot reading: FL heats up fastest; lower front-left cold pressure next session",
                "FP2 cold pressures lowered by proportional correction from previous session",
                "FP2 hot pressures converged to upper window edge; front-left pressure gain +0.45 bar",
                "FP3 standalone hot reading: all four wheels within the 1.80-1.88 bar window",
                "Qualifying flying lap pit-in: hot grip at peak window",
                "Warmup high-temperature compensation check: FL pressure gain reached +0.49 bar",
                "Race 1 stint complete: all four wheels locked onto 1.85 bar",
            ],
        },
        AppLocale::JaJp => DemoCopy {
            track: "上海国際サーキット",
            compound: "Pirelli P Zero DHF",
            notes: [
                "FP1 ピットアウト前の冷間内圧初期設定",
                "FP1 ピットイン温間計測：FL の昇温が速く、次セッションは前左の冷間内圧を下げる",
                "FP2 前セッションの比例補正で冷間内圧を引き下げ",
                "FP2 温間内圧がウィンドウ上限に収束、左前の昇圧 +0.45 bar",
                "FP3 単独温間計測：4輪すべて 1.80-1.88 bar ウィンドウ内",
                "予選アタックラップ後のピットイン：温間グリップがピークウィンドウ",
                "ウォームアップ高温補正検証：FL の昇圧 +0.49 bar",
                "決勝第1レースのスティント終了：4輪すべて 1.85 bar に精密ロック",
            ],
        },
        AppLocale::DeDe => DemoCopy {
            track: "Shanghai International Circuit",
            compound: "Pirelli P Zero DHF",
            notes: [
                "FP1 Kaltdruck-Ausgangsbasis vor dem Ausfahren aus der Boxengasse",
                "FP1 Boxen-Einfahrt warm: FL erwärmt sich am schnellsten; vorne links Kaltdruck senken",
                "FP2 Kaltdrücke per proportionaler Korrektur aus der Vorsession abgesenkt",
                "FP2 Heißdrücke am oberen Fensterrand; Druckaufbau vorne links +0.45 bar",
                "FP3 eigenständige Warmmessung: alle vier Räder im Fenster 1.80-1.88 bar",
                "Qualifying-Runde, Boxen-Einfahrt: heißer Grip im optimalen Fenster",
                "Warmup-Hochtemperatur-Kompensation: FL-Druckaufbau erreicht +0.49 bar",
                "Rennen 1, Stint beendet: alle vier Räder exakt auf 1.85 bar",
            ],
        },
    }
}

pub fn seed_demo_trend_logs_db(conn: &Connection, tyre_set_code: &str) -> Result<usize, String> {
    seed_demo_trend_logs_db_with_locale(conn, tyre_set_code, None)
}

pub fn seed_demo_trend_logs_db_with_locale(
    conn: &Connection,
    tyre_set_code: &str,
    locale: Option<&str>,
) -> Result<usize, String> {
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

    let copy = demo_copy(AppLocale::from_opt(locale));
    let compound = copy.compound.to_string();
    let track = copy.track.to_string();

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
            notes: copy.notes[0].to_string(),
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
            notes: copy.notes[1].to_string(),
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
            notes: copy.notes[2].to_string(),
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
            notes: copy.notes[3].to_string(),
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
            notes: copy.notes[4].to_string(),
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
            notes: copy.notes[5].to_string(),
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
            notes: copy.notes[6].to_string(),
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
            notes: copy.notes[7].to_string(),
        },
    ];

    // Clear partial/empty records (< 2 HOT_PIT_IN) atomically via SAVEPOINT
    let sp_name = "seed_demo_trend_logs_sp";
    conn.execute_batch(&format!("SAVEPOINT {sp_name};"))
        .map_err(|e| format!("开启演示日志保存点失败: {e}"))?;

    let result = (|| -> Result<usize, String> {
        conn.execute(
            "DELETE FROM measurement_logs WHERE tyre_set_code = ?1",
            params![code],
        )
        .map_err(|e| format!("清理不完整演示日志失败: {e}"))?;

        let count = demo_logs.len();
        for log in demo_logs {
            save_measurement_log_db(conn, log)?;
        }
        Ok(count)
    })();

    match result {
        Ok(count) => {
            conn.execute_batch(&format!("RELEASE SAVEPOINT {sp_name};"))
                .map_err(|e| format!("提交演示日志保存点失败: {e}"))?;
            Ok(count)
        }
        Err(err) => {
            let _ = conn.execute_batch(&format!(
                "ROLLBACK TO SAVEPOINT {sp_name}; RELEASE SAVEPOINT {sp_name};"
            ));
            Err(err)
        }
    }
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
    locale: Option<String>,
) -> Result<usize, String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    seed_demo_trend_logs_db_with_locale(&conn, &tyre_set_code, locale.as_deref())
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
    fn test_seed_demo_trend_logs_localized_for_four_locales() {
        use crate::db::{query_measurement_logs_db, LogQueryFilter};

        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let cases = [
            (
                "zh-CN",
                "Set #DemoZh",
                "上海国际赛车场",
                "FP1 发车前冷压初始设定",
            ),
            (
                "en-US",
                "Set #DemoEn",
                "Shanghai International Circuit",
                "FP1 cold pressure baseline set before leaving pit lane",
            ),
            (
                "ja-JP",
                "Set #DemoJa",
                "上海国際サーキット",
                "FP1 ピットアウト前の冷間内圧初期設定",
            ),
            (
                "de-DE",
                "Set #DemoDe",
                "Shanghai International Circuit",
                "FP1 Kaltdruck-Ausgangsbasis vor dem Ausfahren aus der Boxengasse",
            ),
        ];

        for (locale, set_code, expected_track, expected_note) in cases {
            let inserted =
                seed_demo_trend_logs_db_with_locale(&conn, set_code, Some(locale)).unwrap();
            assert_eq!(inserted, 8, "locale {locale}");

            let logs = query_measurement_logs_db(
                &conn,
                &LogQueryFilter {
                    tyre_set_code: Some(set_code.to_string()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(logs.len(), 8, "locale {locale}");
            assert!(
                logs.iter().all(|l| l.track_name == expected_track),
                "locale {locale} track mismatch"
            );
            assert!(
                logs.iter().any(|l| l.notes == expected_note),
                "locale {locale} notes mismatch"
            );

            let report = get_tyre_set_trend_report_db(&conn, set_code, None).unwrap();
            assert_eq!(report.total_heat_cycles, 6, "locale {locale}");
            assert!(
                (report.window_hit_rate_pct - (22.0 / 24.0 * 100.0)).abs() < 1e-9,
                "locale {locale} hit rate mismatch"
            );
        }

        // Omitted locale defaults to zh-CN and existing 2-arg helper stays idempotent
        let default_count =
            seed_demo_trend_logs_db_with_locale(&conn, "Set #DemoDefault", None).unwrap();
        assert_eq!(default_count, 8);
        let default_logs = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                tyre_set_code: Some("Set #DemoDefault".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(default_logs
            .iter()
            .all(|l| l.track_name == "上海国际赛车场"));
        assert_eq!(
            seed_demo_trend_logs_db(&conn, "Set #DemoDefault").unwrap(),
            0
        );
    }
}
