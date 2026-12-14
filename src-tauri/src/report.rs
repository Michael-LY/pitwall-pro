use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::analytics::{build_trend_report_from_logs, TrendNode, TrendWheelPoint};
use crate::db::{query_measurement_logs_db, LogQueryFilter, MeasurementLog, MeasurementStage, WheelMeasurement};
use crate::physics::{
    compute_temp_compensation, compute_trial_correction, TempCompInput, TrialCorrectionInput,
    WheelId,
};
use crate::presets::{list_presets_db, TyrePreset};
use crate::AppState;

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

pub fn html_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn match_preset<'a>(presets: &'a [TyrePreset], compound: &str) -> Option<&'a TyrePreset> {
    let trimmed = compound.trim();
    if trimmed.is_empty() {
        return None;
    }
    presets
        .iter()
        .find(|p| p.name.eq_ignore_ascii_case(trimmed))
        .or_else(|| {
            presets
                .iter()
                .find(|p| trimmed.contains(&p.name) || p.name.contains(trimmed))
        })
}

fn wheel_point_for(node: &TrendNode, wheel: WheelId) -> &TrendWheelPoint {
    match wheel {
        WheelId::Fl => &node.fl,
        WheelId::Fr => &node.fr,
        WheelId::Rl => &node.rl,
        WheelId::Rr => &node.rr,
    }
}

fn wheel_measurement_for(log: &MeasurementLog, wheel: WheelId) -> &WheelMeasurement {
    match wheel {
        WheelId::Fl => &log.fl,
        WheelId::Fr => &log.fr,
        WheelId::Rl => &log.rl,
        WheelId::Rr => &log.rr,
    }
}

fn opt_mean(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        None
    } else {
        Some(values.iter().sum::<f64>() / values.len() as f64)
    }
}

fn compute_wheel_stats(
    wheel: WheelId,
    nodes: &[TrendNode],
    logs: &[MeasurementLog],
    avg_ambient_temp_c: f64,
    ref_ambient_temp_c: f64,
    k_factor: f64,
) -> WheelReportStats {
    let mut ti_vals = Vec::new();
    let mut tm_vals = Vec::new();
    let mut to_vals = Vec::new();
    let mut delta_tm_vals = Vec::new();
    let mut delta_tio_vals = Vec::new();

    for log in logs {
        let wm = wheel_measurement_for(log, wheel);
        if let Some(ti) = wm.temp_i {
            ti_vals.push(ti);
        }
        if let Some(tm) = wm.temp_m {
            tm_vals.push(tm);
        }
        if let Some(to) = wm.temp_o {
            to_vals.push(to);
        }
        if let (Some(ti), Some(tm), Some(to)) = (wm.temp_i, wm.temp_m, wm.temp_o) {
            delta_tm_vals.push(tm - (ti + to) / 2.0);
            delta_tio_vals.push(ti - to);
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
    let pts: Vec<&TrendWheelPoint> = nodes.iter().map(|node| wheel_point_for(node, wheel)).collect();

    let avg_cold_bar = pts.iter().map(|p| p.cold_bar).sum::<f64>() / n;
    let hot_min_bar = pts
        .iter()
        .map(|p| p.hot_actual_bar)
        .fold(f64::INFINITY, f64::min);
    let hot_avg_bar = pts.iter().map(|p| p.hot_actual_bar).sum::<f64>() / n;
    let hot_max_bar = pts
        .iter()
        .map(|p| p.hot_actual_bar)
        .fold(f64::NEG_INFINITY, f64::max);
    let avg_hot_target = pts.iter().map(|p| p.hot_target_bar).sum::<f64>() / n;
    let avg_target_error_bar = pts
        .iter()
        .map(|p| p.hot_actual_bar - p.hot_target_bar)
        .sum::<f64>()
        / n;
    let avg_delta_p_bar = pts.iter().map(|p| p.delta_p_bar).sum::<f64>() / n;
    let max_delta_p_bar = pts
        .iter()
        .map(|p| p.delta_p_bar)
        .fold(f64::NEG_INFINITY, f64::max);

    let hits = pts
        .iter()
        .filter(|p| (p.hot_actual_bar - p.hot_target_bar).abs() <= 0.03)
        .count();
    let window_hit_rate_pct = (hits as f64 / n) * 100.0;

    let avg_atm = nodes.iter().map(|node| node.atm_pressure_bar).sum::<f64>() / n;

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
    .unwrap_or(cold_after_trial);

    WheelReportStats {
        wheel,
        avg_cold_bar,
        hot_min_bar,
        hot_avg_bar,
        hot_max_bar,
        avg_target_error_bar,
        avg_delta_p_bar,
        max_delta_p_bar,
        avg_temp_i,
        avg_temp_m,
        avg_temp_o,
        avg_delta_tm_c,
        avg_delta_tio_c,
        window_hit_rate_pct,
        recommended_next_cold_bar,
    }
}

fn build_diagnostics(wheels: &[WheelReportStats], nodes: &[TrendNode]) -> Vec<String> {
    if nodes.is_empty() {
        return vec![
            "当前筛选条件下暂无完整的热循环（HOT_PIT_IN）测量数据，无法生成热压及外倾角诊断。".to_string(),
        ];
    }

    let mut diags = Vec::new();
    let fl = &wheels[0];
    let fr = &wheels[1];
    let rl = &wheels[2];
    let rr = &wheels[3];

    let front_diff = fl.avg_delta_p_bar - fr.avg_delta_p_bar;
    if front_diff.abs() > 0.03 {
        let (heavy, light, diff) = if front_diff > 0.0 {
            ("FL 左前", "FR 右前", front_diff)
        } else {
            ("FR 右前", "FL 左前", -front_diff)
        };
        diags.push(format!(
            "前轴左右压升不对称：{heavy} 平均 ΔP 比 {light} 高 +{diff:.3} bar（热负荷显著偏高）。建议下节冷态采用非对称设定：FL {:.2} bar / FR {:.2} bar。",
            fl.recommended_next_cold_bar, fr.recommended_next_cold_bar
        ));
    }

    let rear_diff = rl.avg_delta_p_bar - rr.avg_delta_p_bar;
    if rear_diff.abs() > 0.03 {
        let (heavy, light, diff) = if rear_diff > 0.0 {
            ("RL 左后", "RR 右后", rear_diff)
        } else {
            ("RR 右后", "RL 左后", -rear_diff)
        };
        diags.push(format!(
            "后轴左右压升不对称：{heavy} 平均 ΔP 比 {light} 高 +{diff:.3} bar。建议下节冷态采用非对称设定：RL {:.2} bar / RR {:.2} bar。",
            rl.recommended_next_cold_bar, rr.recommended_next_cold_bar
        ));
    }

    for w in wheels {
        let label = w.wheel.label();
        if w.avg_target_error_bar > 0.03 {
            diags.push(format!(
                "{label} 热胎压偏高（均值 {:.2} bar，超出目标 +{:.2} bar），建议下节冷胎压降至 {:.2} bar。",
                w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
            ));
        } else if w.avg_target_error_bar < -0.03 {
            diags.push(format!(
                "{label} 热胎压偏低（均值 {:.2} bar，低于目标 {:.2} bar），建议下节冷胎压提高至 {:.2} bar。",
                w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
            ));
        }

        if let Some(dtm) = w.avg_delta_tm_c {
            if dtm > 2.0 {
                diags.push(format!(
                    "{label} O-M-I 诊断：ΔTm = +{dtm:.1} °C（> +2.0 °C），胎面中部过热（过压倾向），建议热态微降 0.03 ~ 0.05 bar。"
                ));
            } else if dtm < -2.0 {
                diags.push(format!(
                    "{label} O-M-I 诊断：ΔTm = {dtm:.1} °C（< -2.0 °C），胎面中部偏凉（欠压倾向），建议升高 0.03 ~ 0.05 bar。"
                ));
            }
        }

        if let Some(dtio) = w.avg_delta_tio_c {
            if dtio > 10.0 {
                diags.push(format!(
                    "{label} 外倾角诊断：ΔTio = {dtio:.1} °C（> 10.0 °C），内侧过热且负外倾角偏大，建议适当减小负外倾。"
                ));
            } else if dtio < 5.0 {
                diags.push(format!(
                    "{label} 外倾角诊断：ΔTio = {dtio:.1} °C（< 5.0 °C），内外温差不足，过弯支撑外侧承压偏多，建议增大负外倾。"
                ));
            }
        }
    }

    if diags.is_empty() {
        diags.push(
            "四轮热压稳定性与 O-M-I 横向温差分布均处于理想窗口，保持当前冷态基线与外倾设定即可。"
                .to_string(),
        );
    }

    diags
}

fn render_pressure_svg(nodes: &[TrendNode], hot_min_bar: f64, hot_max_bar: f64) -> String {
    let w = 740.0;
    let h = 240.0;
    let pad_l = 54.0;
    let pad_r = 20.0;
    let pad_t = 28.0;
    let pad_b = 40.0;
    let plot_w = w - pad_l - pad_r;
    let plot_h = h - pad_t - pad_b;

    if nodes.is_empty() {
        return format!(
            r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cold and Hot Pressure Chart">
  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>
  <text x="370" y="120" text-anchor="middle" fill="#64748b" font-size="13">暂无热循环胎压趋势数据</text>
</svg>"##
        );
    }

    let mut min_p = hot_min_bar;
    let mut max_p = hot_max_bar;
    for n in nodes {
        for p in [&n.fl, &n.fr, &n.rl, &n.rr] {
            min_p = min_p.min(p.cold_bar).min(p.hot_actual_bar);
            max_p = max_p.max(p.cold_bar).max(p.hot_actual_bar);
        }
    }
    let y_min = (min_p - 0.10).max(0.2);
    let y_max = (max_p + 0.10).max(y_min + 0.2);

    let y_of = |val: f64| -> f64 { pad_t + plot_h * (1.0 - (val - y_min) / (y_max - y_min)) };
    let x_of = |idx: usize| -> f64 {
        if nodes.len() == 1 {
            pad_l + plot_w / 2.0
        } else {
            pad_l + plot_w * (idx as f64 / (nodes.len() - 1) as f64)
        }
    };

    let mut svg = String::new();
    let _ = writeln!(
        svg,
        r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cold and Hot Pressure Evolution Chart">"##
    );
    let _ = writeln!(
        svg,
        r##"  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>"##
    );

    // Green hot target band
    let band_top = y_of(hot_max_bar);
    let band_bot = y_of(hot_min_bar);
    let band_h = (band_bot - band_top).max(1.0);
    let _ = writeln!(
        svg,
        r##"  <rect x="{pad_l}" y="{band_top:.1}" width="{plot_w}" height="{band_h:.1}" fill="#dcfce7" opacity="0.75"/>"##
    );

    // Y gridlines
    for i in 0..=4 {
        let frac = i as f64 / 4.0;
        let val = y_min + frac * (y_max - y_min);
        let y = y_of(val);
        let _ = writeln!(
            svg,
            r##"  <line x1="{pad_l}" y1="{y:.1}" x2="{:.1}" y2="{y:.1}" stroke="#e2e8f0" stroke-width="1"/>"##,
            w - pad_r
        );
        let _ = writeln!(
            svg,
            r##"  <text x="{:.1}" y="{:.1}" text-anchor="end" fill="#475569" font-size="10" font-family="monospace">{val:.2}</text>"##,
            pad_l - 6.0,
            y + 3.5
        );
    }

    let _ = writeln!(
        svg,
        r##"  <text x="14" y="{:.1}" fill="#475569" font-size="10" transform="rotate(-90 14 {:.1})" text-anchor="middle">胎压 (bar)</text>"##,
        pad_t + plot_h / 2.0,
        pad_t + plot_h / 2.0
    );

    // Series helper
    let draw_series = |svg: &mut String, color: &str, dashed: bool, pts: &[(f64, f64)]| {
        if pts.is_empty() {
            return;
        }
        let poly: String = pts
            .iter()
            .map(|(x, y)| format!("{x:.1},{y:.1}"))
            .collect::<Vec<_>>()
            .join(" ");
        let dash_attr = if dashed { r##" stroke-dasharray="4 3""## } else { "" };
        let _ = writeln!(
            svg,
            r##"  <polyline fill="none" stroke="{color}" stroke-width="2"{dash_attr} points="{poly}"/>"##
        );
        for (x, y) in pts {
            let _ = writeln!(
                svg,
                r##"  <circle cx="{x:.1}" cy="{y:.1}" r="3.2" fill="{color}" stroke="#ffffff" stroke-width="1"/>"##
            );
        }
    };

    let fl_pts: Vec<(f64, f64)> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (x_of(i), y_of(n.fl.hot_actual_bar)))
        .collect();
    let fr_pts: Vec<(f64, f64)> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (x_of(i), y_of(n.fr.hot_actual_bar)))
        .collect();
    let rl_pts: Vec<(f64, f64)> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (x_of(i), y_of(n.rl.hot_actual_bar)))
        .collect();
    let rr_pts: Vec<(f64, f64)> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (x_of(i), y_of(n.rr.hot_actual_bar)))
        .collect();
    let cold_pts: Vec<(f64, f64)> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (x_of(i), y_of(n.avg.cold_bar)))
        .collect();

    draw_series(&mut svg, "#64748b", true, &cold_pts);
    draw_series(&mut svg, "#dc2626", false, &fl_pts);
    draw_series(&mut svg, "#2563eb", false, &fr_pts);
    draw_series(&mut svg, "#d97706", false, &rl_pts);
    draw_series(&mut svg, "#059669", false, &rr_pts);

    // X-axis labels
    for (i, n) in nodes.iter().enumerate() {
        let x = x_of(i);
        let label = format!("{} ({})", html_escape(&n.heat_cycle_label), html_escape(&n.session_name));
        let _ = writeln!(
            svg,
            r##"  <text x="{x:.1}" y="{:.1}" text-anchor="middle" fill="#334155" font-size="9.5">{label}</text>"##,
            h - 14.0
        );
    }

    // Legend
    let legends = [
        ("FL 热压", "#dc2626"),
        ("FR 热压", "#2563eb"),
        ("RL 热压", "#d97706"),
        ("RR 热压", "#059669"),
        ("平均冷压", "#64748b"),
        ("目标窗口", "#16a34a"),
    ];
    for (idx, (text, color)) in legends.iter().enumerate() {
        let lx = pad_l + idx as f64 * 105.0;
        let _ = writeln!(
            svg,
            r##"  <rect x="{lx:.1}" y="9" width="10" height="8" rx="1.5" fill="{color}"/>"##
        );
        let _ = writeln!(
            svg,
            r##"  <text x="{:.1}" y="16.5" fill="#1e293b" font-size="10">{text}</text>"##,
            lx + 14.0
        );
    }

    let _ = writeln!(svg, "</svg>");
    svg
}

fn render_omi_svg(wheels: &[WheelReportStats], temp_min_c: f64, temp_max_c: f64) -> String {
    let w = 740.0;
    let h = 240.0;
    let pad_l = 54.0;
    let pad_r = 20.0;
    let pad_t = 28.0;
    let pad_b = 38.0;
    let plot_w = w - pad_l - pad_r;
    let plot_h = h - pad_t - pad_b;

    let has_any_temp = wheels
        .iter()
        .any(|ws| ws.avg_temp_i.is_some() || ws.avg_temp_m.is_some() || ws.avg_temp_o.is_some());

    if !has_any_temp {
        return format!(
            r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="O-M-I Temperature Comparison Chart">
  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>
  <text x="370" y="120" text-anchor="middle" fill="#64748b" font-size="13">暂无 O-M-I 胎面温度记录</text>
</svg>"##
        );
    }

    let mut min_t = temp_min_c - 10.0;
    let mut max_t = temp_max_c + 10.0;
    for ws in wheels {
        for v in [ws.avg_temp_i, ws.avg_temp_m, ws.avg_temp_o]
            .into_iter()
            .flatten()
        {
            min_t = min_t.min(v - 5.0);
            max_t = max_t.max(v + 8.0);
        }
    }
    let y_min = min_t.max(0.0);
    let y_max = max_t.max(y_min + 20.0);

    let y_of = |val: f64| -> f64 { pad_t + plot_h * (1.0 - (val - y_min) / (y_max - y_min)) };

    let mut svg = String::new();
    let _ = writeln!(
        svg,
        r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Four Wheel O-M-I Temperature Chart">"##
    );
    let _ = writeln!(
        svg,
        r##"  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>"##
    );

    // Ideal temp window band
    let band_top = y_of(temp_max_c);
    let band_bot = y_of(temp_min_c);
    let band_h = (band_bot - band_top).max(1.0);
    let _ = writeln!(
        svg,
        r##"  <rect x="{pad_l}" y="{band_top:.1}" width="{plot_w}" height="{band_h:.1}" fill="#dcfce7" opacity="0.75"/>"##
    );

    for i in 0..=4 {
        let frac = i as f64 / 4.0;
        let val = y_min + frac * (y_max - y_min);
        let y = y_of(val);
        let _ = writeln!(
            svg,
            r##"  <line x1="{pad_l}" y1="{y:.1}" x2="{:.1}" y2="{y:.1}" stroke="#e2e8f0" stroke-width="1"/>"##,
            w - pad_r
        );
        let _ = writeln!(
            svg,
            r##"  <text x="{:.1}" y="{:.1}" text-anchor="end" fill="#475569" font-size="10" font-family="monospace">{val:.0}</text>"##,
            pad_l - 6.0,
            y + 3.5
        );
    }

    let _ = writeln!(
        svg,
        r##"  <text x="14" y="{:.1}" fill="#475569" font-size="10" transform="rotate(-90 14 {:.1})" text-anchor="middle">胎温 (°C)</text>"##,
        pad_t + plot_h / 2.0,
        pad_t + plot_h / 2.0
    );

    let group_w = plot_w / 4.0;
    let bar_w = 26.0;
    let gap = 6.0;

    for (idx, ws) in wheels.iter().enumerate() {
        let center_x = pad_l + group_w * (idx as f64 + 0.5);
        let start_x = center_x - (bar_w * 3.0 + gap * 2.0) / 2.0;
        let zones = [
            ("I", ws.avg_temp_i, "#ef4444"),
            ("M", ws.avg_temp_m, "#f59e0b"),
            ("O", ws.avg_temp_o, "#3b82f6"),
        ];

        for (z_idx, (z_label, temp_opt, color)) in zones.iter().enumerate() {
            let bx = start_x + z_idx as f64 * (bar_w + gap);
            if let Some(temp) = temp_opt {
                let by = y_of(*temp);
                let bh = (pad_t + plot_h - by).max(2.0);
                let _ = writeln!(
                    svg,
                    r##"  <rect x="{bx:.1}" y="{by:.1}" width="{bar_w}" height="{bh:.1}" rx="3" fill="{color}" opacity="0.88"/>"##
                );
                let _ = writeln!(
                    svg,
                    r##"  <text x="{:.1}" y="{:.1}" text-anchor="middle" fill="#0f172a" font-size="9.5" font-family="monospace">{temp:.1}</text>"##,
                    bx + bar_w / 2.0,
                    by - 4.0
                );
            }
            let _ = writeln!(
                svg,
                r##"  <text x="{:.1}" y="{:.1}" text-anchor="middle" fill="#64748b" font-size="9">{z_label}</text>"##,
                bx + bar_w / 2.0,
                h - 22.0
            );
        }

        let _ = writeln!(
            svg,
            r##"  <text x="{center_x:.1}" y="{:.1}" text-anchor="middle" fill="#0f172a" font-size="11" font-weight="600">{}</text>"##,
            h - 7.0,
            ws.wheel.label()
        );
    }

    let legends = [
        ("I 内侧胎温", "#ef4444"),
        ("M 中部胎温", "#f59e0b"),
        ("O 外侧胎温", "#3b82f6"),
        ("理想温窗", "#16a34a"),
    ];
    for (idx, (text, color)) in legends.iter().enumerate() {
        let lx = pad_l + idx as f64 * 125.0;
        let _ = writeln!(
            svg,
            r##"  <rect x="{lx:.1}" y="9" width="10" height="8" rx="1.5" fill="{color}"/>"##
        );
        let _ = writeln!(
            svg,
            r##"  <text x="{:.1}" y="16.5" fill="#1e293b" font-size="10">{text}</text>"##,
            lx + 14.0
        );
    }

    let _ = writeln!(svg, "</svg>");
    svg
}

fn format_opt_val(v: Option<f64>, decimals: usize, suffix: &str) -> String {
    match v {
        Some(n) => format!("{n:.decimals$}{suffix}"),
        None => "—".to_string(),
    }
}

pub fn render_report_html(
    summary: &EventReportSummary,
    nodes: &[TrendNode],
    logs: &[MeasurementLog],
    hot_min_bar: f64,
    hot_max_bar: f64,
    temp_min_c: f64,
    temp_max_c: f64,
) -> String {
    let pressure_svg = render_pressure_svg(nodes, hot_min_bar, hot_max_bar);
    let omi_svg = render_omi_svg(&summary.wheels, temp_min_c, temp_max_c);

    let mut wheel_rows = String::new();
    for w in &summary.wheels {
        let err_sign = if w.avg_target_error_bar >= 0.0 { "+" } else { "" };
        let dtm_str = match w.avg_delta_tm_c {
            Some(v) => format!("{}{v:.1} °C", if v >= 0.0 { "+" } else { "" }),
            None => "—".to_string(),
        };
        let dtio_str = format_opt_val(w.avg_delta_tio_c, 1, " °C");
        let omi_str = format!(
            "{} / {} / {}",
            format_opt_val(w.avg_temp_i, 1, ""),
            format_opt_val(w.avg_temp_m, 1, ""),
            format_opt_val(w.avg_temp_o, 1, "")
        );
        let _ = writeln!(
            wheel_rows,
            r#"<tr>
  <td><strong>{}</strong></td>
  <td class="mono">{:.2}</td>
  <td class="mono">{:.2} / <strong>{:.2}</strong> / {:.2}</td>
  <td class="mono">{err_sign}{:.3}</td>
  <td class="mono">+{:.3} (max {:.3})</td>
  <td class="mono">{omi_str}</td>
  <td class="mono">{dtm_str} / {dtio_str}</td>
  <td class="mono">{:.1}%</td>
  <td class="mono rec">{:.2} bar</td>
</tr>"#,
            w.wheel.label(),
            w.avg_cold_bar,
            w.hot_min_bar,
            w.hot_avg_bar,
            w.hot_max_bar,
            w.avg_target_error_bar,
            w.avg_delta_p_bar,
            w.max_delta_p_bar,
            w.window_hit_rate_pct,
            w.recommended_next_cold_bar,
        );
    }

    let mut diag_items = String::new();
    for d in &summary.diagnostics {
        let _ = writeln!(diag_items, "<li>{}</li>", html_escape(d));
    }

    let mut log_rows = String::new();
    for l in logs {
        let _ = writeln!(
            log_rows,
            r#"<tr>
  <td class="mono">{} {}</td>
  <td>{}</td>
  <td><span class="badge">{}</span></td>
  <td class="mono">{:.1} / {:.1} °C</td>
  <td class="mono">{:.2} → {}</td>
  <td class="mono">{:.2} → {}</td>
  <td class="mono">{:.2} → {}</td>
  <td class="mono">{:.2} → {}</td>
  <td>{}</td>
</tr>"#,
            html_escape(&l.log_date),
            html_escape(&l.log_time),
            html_escape(&l.session_name),
            html_escape(l.stage.as_str()),
            l.ambient_temp_c,
            l.track_temp_c,
            l.fl.cold_bar,
            format_opt_val(l.fl.hot_actual_bar, 2, ""),
            l.fr.cold_bar,
            format_opt_val(l.fr.hot_actual_bar, 2, ""),
            l.rl.cold_bar,
            format_opt_val(l.rl.hot_actual_bar, 2, ""),
            l.rr.cold_bar,
            format_opt_val(l.rr.hot_actual_bar, 2, ""),
            html_escape(&l.notes),
        );
    }

    let summary_text = if summary.engineer_summary.trim().is_empty() {
        "（未填写工程师复盘备注）".to_string()
    } else {
        html_escape(&summary.engineer_summary)
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} - PitWall Pro 赛事轮胎工程报告</title>
  <style>
    @page {{
      size: A4 portrait;
      margin: 12mm;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 20px;
      background: #ffffff;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px;
      line-height: 1.45;
    }}
    .report-container {{
      max-width: 900px;
      margin: 0 auto;
      background: #ffffff;
    }}
    .header {{
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }}
    .header h1 {{
      margin: 0 0 4px 0;
      font-size: 20px;
      color: #0f172a;
    }}
    .header .meta {{
      color: #475569;
      font-size: 11.5px;
    }}
    .brand-tag {{
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #dc2626;
      text-transform: uppercase;
      border: 1px solid #fecaca;
      background: #fef2f2;
      padding: 4px 8px;
      border-radius: 4px;
    }}
    .kpi-grid {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }}
    .card {{
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px 10px;
      background: #f8fafc;
      break-inside: avoid;
    }}
    .card .label {{
      font-size: 10.5px;
      color: #64748b;
      margin-bottom: 2px;
    }}
    .card .value {{
      font-size: 16px;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: #0f172a;
    }}
    h2 {{
      font-size: 13.5px;
      margin: 14px 0 6px 0;
      padding-left: 8px;
      border-left: 3px solid #2563eb;
      color: #0f172a;
    }}
    table {{
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 11px;
      break-inside: avoid;
    }}
    th, td {{
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      text-align: left;
    }}
    th {{
      background: #f1f5f9;
      font-weight: 600;
      color: #334155;
    }}
    .mono {{
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }}
    .rec {{
      font-weight: 700;
      color: #15803d;
      background: #f0fdf4;
    }}
    .chart-box {{
      margin-bottom: 12px;
      break-inside: avoid;
    }}
    .diag-box {{
      border: 1px solid #fde68a;
      background: #fffbeb;
      border-radius: 6px;
      padding: 10px 14px;
      margin-bottom: 12px;
      break-inside: avoid;
    }}
    .diag-box ul {{
      margin: 4px 0 0 18px;
      padding: 0;
    }}
    .diag-box li {{
      margin-bottom: 4px;
    }}
    .summary-box {{
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      border-radius: 6px;
      padding: 10px 12px;
      margin-bottom: 12px;
      white-space: pre-wrap;
      break-inside: avoid;
    }}
    .badge {{
      display: inline-block;
      padding: 1px 5px;
      border-radius: 3px;
      background: #e2e8f0;
      font-family: monospace;
      font-size: 10px;
    }}
    .footer {{
      margin-top: 14px;
      border-top: 1px solid #e2e8f0;
      padding-top: 6px;
      font-size: 10px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }}
    @media print {{
      body {{ padding: 0; background: #ffffff; }}
      .no-print {{ display: none; }}
    }}
  </style>
</head>
<body>
  <div class="report-container">
    <div class="header">
      <div>
        <h1>{title}</h1>
        <div class="meta">
          赛道: <strong>{track}</strong> &nbsp;|&nbsp;
          轮胎编号: <strong>{set_code}</strong> &nbsp;|&nbsp;
          配方: <strong>{compound}</strong> &nbsp;|&nbsp;
          日期区间: <strong>{date_range}</strong> &nbsp;|&nbsp;
          目标基准环境温: <strong>{ref_amb:.1} °C</strong>
        </div>
      </div>
      <div class="brand-tag">PitWall Pro Telemetry</div>
    </div>

    <div class="kpi-grid">
      <div class="card">
        <div class="label">热循环 / 节次数</div>
        <div class="value">{heat_cycles} HC / {session_count} 节</div>
      </div>
      <div class="card">
        <div class="label">目标热压命中率 (±0.03 bar)</div>
        <div class="value">{hit_rate:.1}%</div>
      </div>
      <div class="card">
        <div class="label">平均冷热压升 (ΔP)</div>
        <div class="value">+{avg_dp:.3} bar</div>
      </div>
      <div class="card">
        <div class="label">平均环境 / 赛道温度</div>
        <div class="value">{avg_amb:.1} / {avg_trk:.1} °C</div>
      </div>
    </div>

    <h2>四轮统计与下节冷胎压基准推荐（修正至 {ref_amb:.1} °C）</h2>
    <table>
      <thead>
        <tr>
          <th>轮位</th>
          <th>平均冷压 (bar)</th>
          <th>热压 最小 / 均值 / 最大</th>
          <th>目标偏差</th>
          <th>平均压升 ΔP</th>
          <th>O-M-I 均值 (°C)</th>
          <th>ΔTm / ΔTio</th>
          <th>命中率</th>
          <th>下节推荐冷压</th>
        </tr>
      </thead>
      <tbody>
        {wheel_rows}
      </tbody>
    </table>

    <h2>冷/热胎压演进趋势（目标窗口 {hot_min_bar:.2} – {hot_max_bar:.2} bar）</h2>
    <div class="chart-box">{pressure_svg}</div>

    <h2>四轮 O-M-I 胎温分布对比（工作窗口 {temp_min_c:.0} – {temp_max_c:.0} °C）</h2>
    <div class="chart-box">{omi_svg}</div>

    <h2>工程自动诊断结论</h2>
    <div class="diag-box">
      <ul>{diag_items}</ul>
    </div>

    <h2>工程师总结与调校备注</h2>
    <div class="summary-box">{summary_text}</div>

    <h2>完整测量日志明细（共 {log_count} 条）</h2>
    <table>
      <thead>
        <tr>
          <th>日期时间</th>
          <th>节次</th>
          <th>阶段</th>
          <th>环境/赛道</th>
          <th>FL 冷→热</th>
          <th>FR 冷→热</th>
          <th>RL 冷→热</th>
          <th>RR 冷→热</th>
          <th>备注</th>
        </tr>
      </thead>
      <tbody>
        {log_rows}
      </tbody>
    </table>

    <div class="footer">
      <span>Generated by PitWall Pro · Pure SI Units (bar / °C)</span>
      <span>Tyre Set: {set_code}</span>
    </div>
  </div>
</body>
</html>"#,
        title = html_escape(&summary.event_title),
        track = html_escape(&summary.track_name),
        set_code = html_escape(&summary.tyre_set_code),
        compound = html_escape(&summary.tyre_compound),
        date_range = html_escape(&summary.date_range),
        ref_amb = summary.ref_ambient_temp_c,
        heat_cycles = summary.heat_cycles,
        session_count = summary.session_count,
        hit_rate = summary.overall_hit_rate_pct,
        avg_dp = summary.avg_delta_p_bar,
        avg_amb = summary.avg_ambient_temp_c,
        avg_trk = summary.avg_track_temp_c,
        log_count = logs.len(),
    )
}

pub fn generate_event_report_db(
    conn: &Connection,
    filter: &ReportFilter,
) -> Result<EventReportPreview, String> {
    let set_code = filter.tyre_set_code.trim();
    if set_code.is_empty() {
        return Err("生成报告需要指定轮胎编号 (tyreSetCode)".to_string());
    }

    let query_filter = LogQueryFilter {
        session_name: None,
        tyre_set_code: Some(set_code.to_string()),
        track_name: filter.track_name.clone(),
        start_date: filter.start_date.clone(),
        end_date: filter.end_date.clone(),
        keyword: None,
    };

    // query_measurement_logs_db returns DESC; reverse to ASC for chronological pairing and report tables
    let mut logs = query_measurement_logs_db(conn, &query_filter)?;
    logs.reverse();

    let trend = build_trend_report_from_logs(set_code, &logs);

    let mut tyre_compound = trend.tyre_compound.clone();
    if tyre_compound.is_empty() {
        tyre_compound = logs
            .first()
            .map(|l| l.tyre_compound.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "未指定配方".to_string());
    }

    let presets = list_presets_db(conn)?;
    let matched_preset = match_preset(&presets, &tyre_compound);
    let k_factor = matched_preset.map(|p| p.k_factor).unwrap_or(0.0065);
    let hot_min_bar = matched_preset
        .map(|p| p.hot_min_bar)
        .unwrap_or_else(|| {
            trend
                .nodes
                .first()
                .map(|n| n.avg.hot_target_bar - 0.04)
                .unwrap_or(1.80)
        });
    let hot_max_bar = matched_preset
        .map(|p| p.hot_max_bar)
        .unwrap_or_else(|| {
            trend
                .nodes
                .first()
                .map(|n| n.avg.hot_target_bar + 0.04)
                .unwrap_or(1.88)
        });
    let temp_min_c = matched_preset.map(|p| p.temp_min_c).unwrap_or(75.0);
    let temp_max_c = matched_preset.map(|p| p.temp_max_c).unwrap_or(100.0);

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
        .unwrap_or_else(|| "全部赛道".to_string());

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
            _ => "暂无记录".to_string(),
        },
    };

    let unique_sessions: BTreeSet<(&str, &str)> = logs
        .iter()
        .map(|l| (l.log_date.as_str(), l.session_name.as_str()))
        .collect();
    let session_count = unique_sessions.len();

    let (avg_ambient_temp_c, avg_track_temp_c) = if !trend.nodes.is_empty() {
        let n = trend.nodes.len() as f64;
        (
            trend.nodes.iter().map(|node| node.ambient_temp_c).sum::<f64>() / n,
            trend.nodes.iter().map(|node| node.track_temp_c).sum::<f64>() / n,
        )
    } else if !logs.is_empty() {
        let n = logs.len() as f64;
        (
            logs.iter().map(|l| l.ambient_temp_c).sum::<f64>() / n,
            logs.iter().map(|l| l.track_temp_c).sum::<f64>() / n,
        )
    } else {
        (filter.ref_ambient_temp_c, filter.ref_ambient_temp_c)
    };

    let hot_logs: Vec<MeasurementLog> = logs
        .iter()
        .filter(|l| l.stage == MeasurementStage::HotPitIn)
        .cloned()
        .collect();
    let omi_source = if hot_logs.is_empty() { &logs } else { &hot_logs };

    let wheels = vec![
        compute_wheel_stats(
            WheelId::Fl,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
        ),
        compute_wheel_stats(
            WheelId::Fr,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
        ),
        compute_wheel_stats(
            WheelId::Rl,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
        ),
        compute_wheel_stats(
            WheelId::Rr,
            &trend.nodes,
            omi_source,
            avg_ambient_temp_c,
            filter.ref_ambient_temp_c,
            k_factor,
        ),
    ];

    let diagnostics = build_diagnostics(&wheels, &trend.nodes);

    let event_title = if filter.event_title.trim().is_empty() {
        format!("{set_code} 赛事轮胎工程报告")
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
        hot_min_bar,
        hot_max_bar,
        temp_min_c,
        temp_max_c,
    );

    Ok(EventReportPreview { summary, html })
}

pub fn export_event_report_html_to_path(
    conn: &Connection,
    filter: &ReportFilter,
    file_path: &Path,
) -> Result<(), String> {
    let preview = generate_event_report_db(conn, filter)?;
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建 HTML 报告目录失败: {e}"))?;
        }
    }
    fs::write(file_path, preview.html.as_bytes()).map_err(|e| format!("写入 HTML 报告失败: {e}"))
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
pub fn export_event_report_html(
    app_state: State<'_, AppState>,
    filter: ReportFilter,
    file_path: String,
) -> Result<(), String> {
    let conn = app_state
        .db
        .lock()
        .map_err(|e| format!("获取数据库锁失败: {e}"))?;
    export_event_report_html_to_path(&conn, &filter, Path::new(&file_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analytics::{get_tyre_set_trend_report_db, seed_demo_trend_logs_db};
    use crate::db::{export_logs_csv_to_path, get_tyre_sets_summary_db, init_db};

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
        assert!(preview.html.contains("SIC GT3 &lt;Round 1&gt; &amp; &quot;Test&quot;"));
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
        };

        let preview = generate_event_report_db(&conn, &filter).expect("preview event report");
        assert_eq!(preview.summary.heat_cycles, 6);
        assert_eq!(preview.summary.wheels.len(), 4);
        assert_eq!(preview.html.matches("<svg ").count(), 2);

        let temp_dir = std::env::temp_dir().join(format!(
            "pitwall_golden_{}_{}",
            std::process::id(),
            "e2e"
        ));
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
}
