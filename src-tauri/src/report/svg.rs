use std::fmt::Write as _;

use crate::analytics::TrendNode;

use super::html::html_escape;
use super::{ReportLocale, WheelReportStats};

fn sanitize_range(min_v: f64, max_v: f64, default_min: f64, default_max: f64) -> (f64, f64) {
    let (a, b) = if min_v.is_finite() && max_v.is_finite() {
        (min_v, max_v)
    } else {
        (default_min, default_max)
    };
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

pub(crate) fn render_pressure_svg(
    nodes: &[TrendNode],
    hot_min_bar: f64,
    hot_max_bar: f64,
    locale: ReportLocale,
) -> String {
    let w = 740.0;
    let h = 240.0;
    let pad_l = 54.0;
    let pad_r = 20.0;
    let pad_t = 28.0;
    let pad_b = 40.0;
    let plot_w = w - pad_l - pad_r;
    let plot_h = h - pad_t - pad_b;
    let plot_bot = pad_t + plot_h;

    let aria_label = match locale {
        ReportLocale::ZhCn => "冷热胎压演进趋势图",
        ReportLocale::EnUs => "Cold and Hot Pressure Evolution Chart",
        ReportLocale::JaJp => "冷間・温間内圧推移チャート",
        ReportLocale::DeDe => "Kalt- und Heißdruck-Verlaufsdiagramm",
    };

    if nodes.is_empty() {
        let empty_text = match locale {
            ReportLocale::ZhCn => "暂无热循环胎压趋势数据",
            ReportLocale::EnUs => "No heat cycle pressure trend data available",
            ReportLocale::JaJp => "ヒートサイクルの内圧推移データがありません",
            ReportLocale::DeDe => "Keine Heat-Cycle-Druckverlaufsdaten vorhanden",
        };
        return format!(
            r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{aria_label}">
  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>
  <text x="370" y="120" text-anchor="middle" fill="#64748b" font-size="13">{empty_text}</text>
</svg>"##
        );
    }

    let (safe_hot_min, safe_hot_max) = sanitize_range(hot_min_bar, hot_max_bar, 1.80, 1.88);
    let mut min_p = safe_hot_min;
    let mut max_p = safe_hot_max;
    for n in nodes {
        for p in [&n.fl, &n.fr, &n.rl, &n.rr] {
            if p.cold_bar.is_finite() {
                min_p = min_p.min(p.cold_bar);
                max_p = max_p.max(p.cold_bar);
            }
            if p.hot_actual_bar.is_finite() {
                min_p = min_p.min(p.hot_actual_bar);
                max_p = max_p.max(p.hot_actual_bar);
            }
        }
        if n.avg.cold_bar.is_finite() {
            min_p = min_p.min(n.avg.cold_bar);
            max_p = max_p.max(n.avg.cold_bar);
        }
    }
    let y_min = (min_p - 0.10).max(0.0);
    let y_max = (max_p + 0.10).max(y_min + 0.2);
    let span = (y_max - y_min).max(0.2);

    let y_of = |val: f64| -> f64 {
        if !val.is_finite() || !span.is_finite() {
            plot_bot
        } else {
            (pad_t + plot_h * (1.0 - (val - y_min) / span)).clamp(pad_t, plot_bot)
        }
    };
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
        r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{aria_label}">"##
    );
    let _ = writeln!(
        svg,
        r##"  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>"##
    );

    // Green hot target band
    let band_top = y_of(safe_hot_max);
    let band_bot = y_of(safe_hot_min);
    let band_h = (band_bot - band_top).max(1.0).min(plot_bot - band_top);
    let _ = writeln!(
        svg,
        r##"  <rect x="{pad_l}" y="{band_top:.1}" width="{plot_w}" height="{band_h:.1}" fill="#dcfce7" opacity="0.75"/>"##
    );

    // Y gridlines
    for i in 0..=4 {
        let frac = i as f64 / 4.0;
        let val = y_min + frac * span;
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

    let y_axis_label = match locale {
        ReportLocale::ZhCn => "胎压 (bar)",
        ReportLocale::EnUs => "Pressure (bar)",
        ReportLocale::JaJp => "内圧 (bar)",
        ReportLocale::DeDe => "Druck (bar)",
    };
    let _ = writeln!(
        svg,
        r##"  <text x="14" y="{:.1}" fill="#475569" font-size="10" transform="rotate(-90 14 {:.1})" text-anchor="middle">{y_axis_label}</text>"##,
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
        let dash_attr = if dashed {
            r##" stroke-dasharray="4 3""##
        } else {
            ""
        };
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

    let collect_pts = |pick: fn(&TrendNode) -> f64| -> Vec<(f64, f64)> {
        nodes
            .iter()
            .enumerate()
            .filter_map(|(i, n)| {
                let v = pick(n);
                v.is_finite().then(|| (x_of(i), y_of(v)))
            })
            .collect()
    };

    let fl_pts = collect_pts(|n| n.fl.hot_actual_bar);
    let fr_pts = collect_pts(|n| n.fr.hot_actual_bar);
    let rl_pts = collect_pts(|n| n.rl.hot_actual_bar);
    let rr_pts = collect_pts(|n| n.rr.hot_actual_bar);
    let cold_pts = collect_pts(|n| n.avg.cold_bar);

    draw_series(&mut svg, "#64748b", true, &cold_pts);
    draw_series(&mut svg, "#dc2626", false, &fl_pts);
    draw_series(&mut svg, "#2563eb", false, &fr_pts);
    draw_series(&mut svg, "#d97706", false, &rl_pts);
    draw_series(&mut svg, "#059669", false, &rr_pts);

    // X-axis labels (thin gracefully when > 8 cycles to prevent overlap)
    let label_step = if nodes.len() > 8 {
        nodes.len().div_ceil(8)
    } else {
        1
    };
    for (i, n) in nodes.iter().enumerate() {
        if i % label_step != 0 && i != nodes.len() - 1 {
            continue;
        }
        let x = x_of(i);
        let label = format!(
            "{} ({})",
            html_escape(&n.heat_cycle_label),
            html_escape(&n.session_name)
        );
        let _ = writeln!(
            svg,
            r##"  <text x="{x:.1}" y="{:.1}" text-anchor="middle" fill="#334155" font-size="9.5">{label}</text>"##,
            h - 14.0
        );
    }

    // Legend
    let legends = match locale {
        ReportLocale::ZhCn => [
            ("FL 热压", "#dc2626"),
            ("FR 热压", "#2563eb"),
            ("RL 热压", "#d97706"),
            ("RR 热压", "#059669"),
            ("平均冷压", "#64748b"),
            ("目标窗口", "#16a34a"),
        ],
        ReportLocale::EnUs => [
            ("FL Hot", "#dc2626"),
            ("FR Hot", "#2563eb"),
            ("RL Hot", "#d97706"),
            ("RR Hot", "#059669"),
            ("Avg Cold", "#64748b"),
            ("Target Window", "#16a34a"),
        ],
        ReportLocale::JaJp => [
            ("FL 温間", "#dc2626"),
            ("FR 温間", "#2563eb"),
            ("RL 温間", "#d97706"),
            ("RR 温間", "#059669"),
            ("平均冷間", "#64748b"),
            ("目標枠", "#16a34a"),
        ],
        ReportLocale::DeDe => [
            ("FL Heiß", "#dc2626"),
            ("FR Heiß", "#2563eb"),
            ("RL Heiß", "#d97706"),
            ("RR Heiß", "#059669"),
            ("Ø Kalt", "#64748b"),
            ("Zielfenster", "#16a34a"),
        ],
    };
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

pub(crate) fn render_omi_svg(
    wheels: &[WheelReportStats],
    temp_min_c: f64,
    temp_max_c: f64,
    locale: ReportLocale,
) -> String {
    let w = 740.0;
    let h = 240.0;
    let pad_l = 54.0;
    let pad_r = 20.0;
    let pad_t = 28.0;
    let pad_b = 38.0;
    let plot_w = w - pad_l - pad_r;
    let plot_h = h - pad_t - pad_b;
    let plot_bot = pad_t + plot_h;

    let has_any_temp = wheels.iter().any(|ws| {
        ws.avg_temp_i.is_some_and(f64::is_finite)
            || ws.avg_temp_m.is_some_and(f64::is_finite)
            || ws.avg_temp_o.is_some_and(f64::is_finite)
    });

    if !has_any_temp {
        let (aria_label, empty_text) = match locale {
            ReportLocale::ZhCn => ("O-M-I 胎温对比图", "暂无 O-M-I 胎面温度记录"),
            ReportLocale::EnUs => (
                "O-M-I Temperature Comparison Chart",
                "No O-M-I tread temperature records available",
            ),
            ReportLocale::JaJp => (
                "O-M-I トレッド温度比較チャート",
                "O-M-I トレッド温度の記録がありません",
            ),
            ReportLocale::DeDe => (
                "O-M-I-Temperaturvergleichsdiagramm",
                "Keine O-M-I-Laufflächentemperaturen vorhanden",
            ),
        };
        return format!(
            r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{aria_label}">
  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>
  <text x="370" y="120" text-anchor="middle" fill="#64748b" font-size="13">{empty_text}</text>
</svg>"##
        );
    }

    let (safe_temp_min, safe_temp_max) = sanitize_range(temp_min_c, temp_max_c, 75.0, 100.0);
    let mut min_t = safe_temp_min - 10.0;
    let mut max_t = safe_temp_max + 10.0;
    for ws in wheels {
        for v in [ws.avg_temp_i, ws.avg_temp_m, ws.avg_temp_o]
            .into_iter()
            .flatten()
            .filter(|v| v.is_finite())
        {
            min_t = min_t.min(v - 5.0);
            max_t = max_t.max(v + 8.0);
        }
    }
    let y_min = if min_t >= 0.0 {
        min_t
    } else {
        min_t.max(-50.0)
    };
    let y_max = max_t.max(y_min + 20.0);
    let span = (y_max - y_min).max(20.0);

    let y_of = |val: f64| -> f64 {
        if !val.is_finite() || !span.is_finite() {
            plot_bot
        } else {
            (pad_t + plot_h * (1.0 - (val - y_min) / span)).clamp(pad_t, plot_bot)
        }
    };

    let chart_aria = match locale {
        ReportLocale::ZhCn => "四轮 O-M-I 胎温分布图",
        ReportLocale::EnUs => "Four Wheel O-M-I Temperature Chart",
        ReportLocale::JaJp => "4輪 O-M-I トレッド温度チャート",
        ReportLocale::DeDe => "Vier-Rad-O-M-I-Temperaturdiagramm",
    };

    let mut svg = String::new();
    let _ = writeln!(
        svg,
        r##"<svg viewBox="0 0 {w} {h}" width="100%" height="240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{chart_aria}">"##
    );
    let _ = writeln!(
        svg,
        r##"  <rect x="0" y="0" width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" rx="6"/>"##
    );

    // Ideal temp window band
    let band_top = y_of(safe_temp_max);
    let band_bot = y_of(safe_temp_min);
    let band_h = (band_bot - band_top).max(1.0).min(plot_bot - band_top);
    let _ = writeln!(
        svg,
        r##"  <rect x="{pad_l}" y="{band_top:.1}" width="{plot_w}" height="{band_h:.1}" fill="#dcfce7" opacity="0.75"/>"##
    );

    for i in 0..=4 {
        let frac = i as f64 / 4.0;
        let val = y_min + frac * span;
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

    let y_axis_label = match locale {
        ReportLocale::ZhCn => "胎温 (°C)",
        ReportLocale::EnUs => "Tyre Temp (°C)",
        ReportLocale::JaJp => "タイヤ温度 (°C)",
        ReportLocale::DeDe => "Reifentemp. (°C)",
    };
    let _ = writeln!(
        svg,
        r##"  <text x="14" y="{:.1}" fill="#475569" font-size="10" transform="rotate(-90 14 {:.1})" text-anchor="middle">{y_axis_label}</text>"##,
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
            if let Some(temp) = temp_opt.filter(|v| v.is_finite()) {
                let by = y_of(temp);
                let bh = (plot_bot - by).max(2.0).min(plot_h);
                let rect_y = (plot_bot - bh).max(pad_t);
                let _ = writeln!(
                    svg,
                    r##"  <rect x="{bx:.1}" y="{rect_y:.1}" width="{bar_w}" height="{bh:.1}" rx="3" fill="{color}" opacity="0.88"/>"##
                );
                let _ = writeln!(
                    svg,
                    r##"  <text x="{:.1}" y="{:.1}" text-anchor="middle" fill="#0f172a" font-size="9.5" font-family="monospace">{temp:.1}</text>"##,
                    bx + bar_w / 2.0,
                    (rect_y - 4.0).max(pad_t - 2.0)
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
            locale.wheel_label(ws.wheel)
        );
    }

    let legends = match locale {
        ReportLocale::ZhCn => [
            ("I 内侧胎温", "#ef4444"),
            ("M 中部胎温", "#f59e0b"),
            ("O 外侧胎温", "#3b82f6"),
            ("理想温窗", "#16a34a"),
        ],
        ReportLocale::EnUs => [
            ("I Inner Temp", "#ef4444"),
            ("M Middle Temp", "#f59e0b"),
            ("O Outer Temp", "#3b82f6"),
            ("Ideal Window", "#16a34a"),
        ],
        ReportLocale::JaJp => [
            ("I イン側温度", "#ef4444"),
            ("M センター温度", "#f59e0b"),
            ("O アウト側温度", "#3b82f6"),
            ("理想温度域", "#16a34a"),
        ],
        ReportLocale::DeDe => [
            ("I Innen", "#ef4444"),
            ("M Mitte", "#f59e0b"),
            ("O Außen", "#3b82f6"),
            ("Idealfenster", "#16a34a"),
        ],
    };
    for (idx, (text, color)) in legends.iter().enumerate() {
        let lx = pad_l + idx as f64 * 135.0;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analytics::TrendWheelPoint;
    use crate::physics::WheelId;

    #[test]
    fn test_svg_coordinate_safety_and_label_thinning() {
        let make_pt = |c: f64, h: f64, t: Option<f64>| TrendWheelPoint {
            cold_bar: c,
            hot_target_bar: 1.85,
            hot_actual_bar: h,
            delta_p_bar: h - c,
            avg_tyre_temp_c: t,
        };
        let node = TrendNode {
            index: 1,
            heat_cycle_label: "HC #1".to_string(),
            log_date: "2026-07-01".to_string(),
            log_time: "09:00".to_string(),
            track_name: "T".to_string(),
            session_name: "FP1".to_string(),
            ambient_temp_c: 20.0,
            track_temp_c: 30.0,
            atm_pressure_bar: 1.013,
            fl: make_pt(f64::NAN, f64::INFINITY, Some(f64::NAN)),
            fr: make_pt(1.45, 1.85, Some(85.0)),
            rl: make_pt(1.45, 1.85, None),
            rr: make_pt(1.45, f64::NEG_INFINITY, None),
            avg: make_pt(1.45, 1.85, Some(85.0)),
        };

        // Degenerate pressure SVG: NaN/Inf points, inverted window, NaN window
        let p_svg = render_pressure_svg(
            std::slice::from_ref(&node),
            f64::NAN,
            f64::INFINITY,
            ReportLocale::EnUs,
        );
        assert!(!p_svg.contains("NaN"));
        assert!(!p_svg.contains("inf"));
        let p_svg_inv =
            render_pressure_svg(std::slice::from_ref(&node), 2.0, 1.8, ReportLocale::EnUs);
        assert!(!p_svg_inv.contains("NaN"));
        let p_svg_zero =
            render_pressure_svg(std::slice::from_ref(&node), 1.85, 1.85, ReportLocale::EnUs);
        assert!(!p_svg_zero.contains("NaN"));

        // Many nodes (20) thin X-axis labels while keeping first and last
        let many: Vec<TrendNode> = (1..=20)
            .map(|i| {
                let mut n = node.clone();
                n.index = i;
                n.heat_cycle_label = format!("HC #{i}");
                n.fl = make_pt(1.45, 1.85, Some(85.0));
                n.rr = make_pt(1.45, 1.85, Some(85.0));
                n
            })
            .collect();
        let p_svg_many = render_pressure_svg(&many, 1.80, 1.88, ReportLocale::DeDe);
        assert!(p_svg_many.contains("HC #1 (FP1)"));
        assert!(p_svg_many.contains("HC #20 (FP1)"));
        assert!(!p_svg_many.contains("NaN"));

        // OMI SVG with NaN/Inf falls back cleanly to empty state
        let nan_wheel = WheelReportStats {
            wheel: WheelId::Fl,
            avg_cold_bar: 1.45,
            hot_min_bar: 1.85,
            hot_avg_bar: 1.85,
            hot_max_bar: 1.85,
            avg_target_error_bar: 0.0,
            mae_bar: 0.0,
            session_spread_bar: 0.0,
            avg_delta_p_bar: 0.40,
            max_delta_p_bar: 0.40,
            avg_temp_i: Some(f64::NAN),
            avg_temp_m: Some(f64::INFINITY),
            avg_temp_o: None,
            avg_delta_tm_c: None,
            avg_delta_tio_c: None,
            window_hit_rate_pct: 100.0,
            recommended_next_cold_bar: 1.45,
        };
        let omi_nan = render_omi_svg(&[nan_wheel], f64::NAN, 100.0, ReportLocale::JaJp);
        assert!(!omi_nan.contains("NaN"));
        assert!(omi_nan.contains("O-M-I トレッド温度の記録がありません"));

        // OMI SVG with negative temps (ice racing) & inverted window stays finite
        let neg_wheel = WheelReportStats {
            wheel: WheelId::Fr,
            avg_cold_bar: 1.80,
            hot_min_bar: 1.90,
            hot_avg_bar: 1.90,
            hot_max_bar: 1.90,
            avg_target_error_bar: 0.0,
            mae_bar: 0.0,
            session_spread_bar: 0.0,
            avg_delta_p_bar: 0.10,
            max_delta_p_bar: 0.10,
            avg_temp_i: Some(-5.0),
            avg_temp_m: Some(-10.0),
            avg_temp_o: Some(-12.0),
            avg_delta_tm_c: Some(-1.5),
            avg_delta_tio_c: Some(7.0),
            window_hit_rate_pct: 100.0,
            recommended_next_cold_bar: 1.80,
        };
        let omi_neg = render_omi_svg(&[neg_wheel], 10.0, -20.0, ReportLocale::ZhCn);
        assert!(!omi_neg.contains("NaN"));
        assert!(!omi_neg.contains("inf"));
    }
}
