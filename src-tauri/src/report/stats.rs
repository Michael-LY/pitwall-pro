use crate::analytics::{TrendNode, TrendWheelPoint};
use crate::common::{is_pressure_hit, normalize_zero};
use crate::db::{MeasurementLog, WheelMeasurement};
use crate::physics::{
    compute_temp_compensation, compute_trial_correction, TempCompInput, TrialCorrectionInput,
    WheelId,
};

use super::WheelReportStats;

pub(crate) fn wheel_point_for(node: &TrendNode, wheel: WheelId) -> &TrendWheelPoint {
    match wheel {
        WheelId::Fl => &node.fl,
        WheelId::Fr => &node.fr,
        WheelId::Rl => &node.rl,
        WheelId::Rr => &node.rr,
    }
}

pub(crate) fn wheel_measurement_for(log: &MeasurementLog, wheel: WheelId) -> &WheelMeasurement {
    match wheel {
        WheelId::Fl => &log.fl,
        WheelId::Fr => &log.fr,
        WheelId::Rl => &log.rl,
        WheelId::Rr => &log.rr,
    }
}

fn opt_mean(values: &[f64]) -> Option<f64> {
    let mut count = 0.0_f64;
    let mut mean = 0.0_f64;
    for &v in values {
        if v.is_finite() {
            count += 1.0;
            mean += (v - mean) / count;
        }
    }
    if count > 0.0 && mean.is_finite() {
        Some(normalize_zero(mean))
    } else {
        None
    }
}

pub(crate) fn mean_finite_iter<I: Iterator<Item = f64>>(iter: I, fallback: f64) -> f64 {
    let mut count = 0.0_f64;
    let mut mean = 0.0_f64;
    for v in iter {
        if v.is_finite() {
            count += 1.0;
            mean += (v - mean) / count;
        }
    }
    if count > 0.0 && mean.is_finite() {
        normalize_zero(mean)
    } else {
        fallback
    }
}

pub(crate) fn compute_wheel_stats(
    wheel: WheelId,
    nodes: &[TrendNode],
    logs: &[MeasurementLog],
    avg_ambient_temp_c: f64,
    ref_ambient_temp_c: f64,
    k_factor: f64,
    hit_window: Option<(f64, f64)>,
) -> WheelReportStats {
    let mut ti_vals = Vec::new();
    let mut tm_vals = Vec::new();
    let mut to_vals = Vec::new();
    let mut delta_tm_vals = Vec::new();
    let mut delta_tio_vals = Vec::new();

    for log in logs {
        let wm = wheel_measurement_for(log, wheel);
        if let Some(ti) = wm.temp_i.filter(|v| v.is_finite()) {
            ti_vals.push(ti);
        }
        if let Some(tm) = wm.temp_m.filter(|v| v.is_finite()) {
            tm_vals.push(tm);
        }
        if let Some(to) = wm.temp_o.filter(|v| v.is_finite()) {
            to_vals.push(to);
        }
        if let (Some(ti), Some(tm), Some(to)) = (wm.temp_i, wm.temp_m, wm.temp_o) {
            if ti.is_finite() && tm.is_finite() && to.is_finite() {
                let dtm = tm - (ti * 0.5 + to * 0.5);
                let dtio = ti - to;
                if dtm.is_finite() {
                    delta_tm_vals.push(dtm);
                }
                if dtio.is_finite() {
                    delta_tio_vals.push(dtio);
                }
            }
        }
    }

    let avg_temp_i = opt_mean(&ti_vals);
    let avg_temp_m = opt_mean(&tm_vals);
    let avg_temp_o = opt_mean(&to_vals);
    let avg_delta_tm_c = opt_mean(&delta_tm_vals);
    let avg_delta_tio_c = opt_mean(&delta_tio_vals);

    if nodes.is_empty() {
        return WheelReportStats {
            wheel,
            avg_cold_bar: 0.0,
            hot_min_bar: 0.0,
            hot_avg_bar: 0.0,
            hot_max_bar: 0.0,
            avg_target_error_bar: 0.0,
            mae_bar: 0.0,
            session_spread_bar: 0.0,
            avg_delta_p_bar: 0.0,
            max_delta_p_bar: 0.0,
            avg_temp_i,
            avg_temp_m,
            avg_temp_o,
            avg_delta_tm_c,
            avg_delta_tio_c,
            window_hit_rate_pct: 0.0,
            recommended_next_cold_bar: 0.0,
        };
    }

    let n = nodes.len() as f64;
    let pts: Vec<&TrendWheelPoint> = nodes
        .iter()
        .map(|node| wheel_point_for(node, wheel))
        .collect();

    let avg_cold_bar = mean_finite_iter(pts.iter().map(|p| p.cold_bar), 0.0);
    let hot_min_bar = pts
        .iter()
        .map(|p| p.hot_actual_bar)
        .filter(|v| v.is_finite())
        .fold(f64::INFINITY, f64::min);
    let hot_min_bar = if hot_min_bar.is_finite() {
        hot_min_bar
    } else {
        0.0
    };
    let hot_avg_bar = mean_finite_iter(pts.iter().map(|p| p.hot_actual_bar), 0.0);
    let hot_max_bar = pts
        .iter()
        .map(|p| p.hot_actual_bar)
        .filter(|v| v.is_finite())
        .fold(f64::NEG_INFINITY, f64::max);
    let hot_max_bar = if hot_max_bar.is_finite() {
        hot_max_bar
    } else {
        0.0
    };
    let avg_hot_target = mean_finite_iter(pts.iter().map(|p| p.hot_target_bar), 0.0);
    let avg_target_error_bar =
        mean_finite_iter(pts.iter().map(|p| p.hot_actual_bar - p.hot_target_bar), 0.0);
    let mae_bar = normalize_zero(mean_finite_iter(
        pts.iter()
            .map(|p| (p.hot_actual_bar - p.hot_target_bar).abs()),
        0.0,
    ));
    let session_spread_bar = normalize_zero((hot_max_bar - hot_min_bar).max(0.0));
    let avg_delta_p_bar = mean_finite_iter(pts.iter().map(|p| p.delta_p_bar), 0.0);
    let max_delta_p_bar = pts
        .iter()
        .map(|p| p.delta_p_bar)
        .filter(|v| v.is_finite())
        .fold(f64::NEG_INFINITY, f64::max);
    let max_delta_p_bar = if max_delta_p_bar.is_finite() {
        normalize_zero(max_delta_p_bar)
    } else {
        0.0
    };

    let hits = pts
        .iter()
        .filter(|p| is_pressure_hit(p.hot_actual_bar, p.hot_target_bar, hit_window))
        .count();
    let window_hit_rate_pct = (hits as f64 / n) * 100.0;

    let avg_atm = mean_finite_iter(
        nodes
            .iter()
            .map(|node| node.atm_pressure_bar)
            .filter(|v| v.is_finite() && *v > 0.0),
        1.013,
    );

    let cold_after_trial = compute_trial_correction(&TrialCorrectionInput {
        cold_old_bar: avg_cold_bar,
        hot_target_bar: avg_hot_target,
        hot_actual_bar: hot_avg_bar,
        atm_pressure_bar: avg_atm.max(0.5),
    })
    .map(|o| o.cold_new_proportional_bar)
    .unwrap_or(avg_cold_bar);

    let recommended_next_cold_bar = compute_temp_compensation(&TempCompInput {
        cold_base_bar: cold_after_trial,
        base_temp_c: avg_ambient_temp_c,
        new_temp_c: ref_ambient_temp_c,
        k_factor,
    })
    .map(|o| o.cold_adjusted_bar)
    .unwrap_or(cold_after_trial)
    .max(0.0);

    WheelReportStats {
        wheel,
        avg_cold_bar,
        hot_min_bar,
        hot_avg_bar,
        hot_max_bar,
        avg_target_error_bar,
        mae_bar,
        session_spread_bar,
        avg_delta_p_bar,
        max_delta_p_bar,
        avg_temp_i,
        avg_temp_m,
        avg_temp_o,
        avg_delta_tm_c,
        avg_delta_tio_c,
        window_hit_rate_pct,
        recommended_next_cold_bar: normalize_zero(recommended_next_cold_bar),
    }
}
