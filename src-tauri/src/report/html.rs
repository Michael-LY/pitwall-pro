use std::fmt::Write as _;
use std::path::Path;

use crate::analytics::TrendNode;
use crate::db::MeasurementLog;

use super::svg::{render_omi_svg, render_pressure_svg};
use super::{EventReportSummary, ReportFilter, ReportLocale};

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

fn format_opt_val(v: Option<f64>, decimals: usize, suffix: &str) -> String {
    match v {
        Some(n) => format!("{n:.decimals$}{suffix}"),
        None => "—".to_string(),
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ReportWindowThresholds {
    pub hot_min_bar: f64,
    pub hot_max_bar: f64,
    pub temp_min_c: f64,
    pub temp_max_c: f64,
}

pub fn render_report_html(
    summary: &EventReportSummary,
    nodes: &[TrendNode],
    logs: &[MeasurementLog],
    thresholds: ReportWindowThresholds,
    locale: ReportLocale,
) -> String {
    let ReportWindowThresholds {
        hot_min_bar,
        hot_max_bar,
        temp_min_c,
        temp_max_c,
    } = thresholds;
    let pressure_svg = render_pressure_svg(nodes, hot_min_bar, hot_max_bar, locale);
    let omi_svg = render_omi_svg(&summary.wheels, temp_min_c, temp_max_c, locale);

    let mut wheel_rows = String::new();
    for w in &summary.wheels {
        let err_val = if w.avg_target_error_bar.abs() < 0.0005 {
            0.0
        } else {
            w.avg_target_error_bar
        };
        let mae_val = if w.mae_bar.abs() < 0.0005 {
            0.0
        } else {
            w.mae_bar
        };
        let spread_val = if w.session_spread_bar.abs() < 0.0005 {
            0.0
        } else {
            w.session_spread_bar
        };
        let avg_dp_val = if w.avg_delta_p_bar.abs() < 0.0005 {
            0.0
        } else {
            w.avg_delta_p_bar
        };
        let max_dp_val = if w.max_delta_p_bar.abs() < 0.0005 {
            0.0
        } else {
            w.max_delta_p_bar
        };
        let dtm_str = match w.avg_delta_tm_c {
            Some(v) if v.is_finite() => {
                let clean = if v.abs() < 0.05 { 0.0 } else { v };
                format!("{clean:+.1} °C")
            }
            _ => "—".to_string(),
        };
        let dtio_str = format_opt_val(
            w.avg_delta_tio_c
                .filter(|v| v.is_finite())
                .map(|v| if v.abs() < 0.05 { 0.0 } else { v }),
            1,
            " °C",
        );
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
  <td class="mono">{err_val:+.3}</td>
  <td class="mono">{mae_val:.3} / {spread_val:.3}</td>
  <td class="mono">{avg_dp_val:+.3} (max {max_dp_val:+.3})</td>
  <td class="mono">{omi_str}</td>
  <td class="mono">{dtm_str} / {dtio_str}</td>
  <td class="mono">{:.1}%</td>
  <td class="mono rec">{:.2} bar</td>
</tr>"#,
            locale.wheel_label(w.wheel),
            w.avg_cold_bar,
            w.hot_min_bar,
            w.hot_avg_bar,
            w.hot_max_bar,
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
        match locale {
            ReportLocale::ZhCn => "（未填写工程师复盘备注）",
            ReportLocale::EnUs => "(No engineer review notes provided)",
            ReportLocale::JaJp => "（エンジニア総括メモ未記入）",
            ReportLocale::DeDe => "(Keine Ingenieurs-Notizen eingetragen)",
        }
        .to_string()
    } else {
        html_escape(&summary.engineer_summary)
    };

    let doc_suffix = match locale {
        ReportLocale::ZhCn => "PitWall Pro 赛事轮胎工程报告",
        ReportLocale::EnUs => "PitWall Pro Motorsport Tyre Engineering Report",
        ReportLocale::JaJp => "PitWall Pro モータースポーツ タイヤエンジニアリングレポート",
        ReportLocale::DeDe => "PitWall Pro Motorsport-Reifen-Ingenieursbericht",
    };

    let (lbl_track, lbl_set, lbl_compound, lbl_date_range, lbl_ref_amb) = match locale {
        ReportLocale::ZhCn => ("赛道", "轮胎编号", "配方", "日期区间", "目标基准环境温"),
        ReportLocale::EnUs => (
            "Track",
            "Tyre Set",
            "Compound",
            "Date Range",
            "Ref Ambient Temp",
        ),
        ReportLocale::JaJp => (
            "サーキット",
            "タイヤセット",
            "コンパウンド",
            "期間",
            "基準外気温",
        ),
        ReportLocale::DeDe => (
            "Strecke",
            "Reifensatz",
            "Mischung",
            "Zeitraum",
            "Ref.-Umgebungstemp.",
        ),
    };

    let kpi_hit_label = match locale {
        ReportLocale::ZhCn => {
            format!("热压窗口命中率 ({hot_min_bar:.2}–{hot_max_bar:.2} bar)")
        }
        ReportLocale::EnUs => {
            format!("Hot Window Hit Rate ({hot_min_bar:.2}–{hot_max_bar:.2} bar)")
        }
        ReportLocale::JaJp => {
            format!("温間内圧ウィンドウ達成率 ({hot_min_bar:.2}–{hot_max_bar:.2} bar)")
        }
        ReportLocale::DeDe => {
            format!("Heißdruck-Trefferquote ({hot_min_bar:.2}–{hot_max_bar:.2} bar)")
        }
    };
    let (kpi_hc_label, kpi_hc_unit, kpi_dp_label, kpi_temp_label) = match locale {
        ReportLocale::ZhCn => (
            "热循环 / 节次数",
            "节",
            "平均冷热压升 (ΔP)",
            "平均环境 / 赛道温度",
        ),
        ReportLocale::EnUs => (
            "Heat Cycles / Sessions",
            "Sessions",
            "Avg Cold-to-Hot Gain (ΔP)",
            "Avg Ambient / Track Temp",
        ),
        ReportLocale::JaJp => (
            "ヒートサイクル / セッション",
            "セッション",
            "平均冷間→温間昇圧 (ΔP)",
            "平均外気温 / 路面温度",
        ),
        ReportLocale::DeDe => (
            "Heat Cycles / Sessions",
            "Sessions",
            "Ø Druckaufbau Kalt→Heiß (ΔP)",
            "Ø Umgebungs- / Streckentemp.",
        ),
    };

    let sec_wheels = match locale {
        ReportLocale::ZhCn => format!(
            "四轮统计与下节冷胎压基准推荐（修正至 {:.1} °C）",
            summary.ref_ambient_temp_c
        ),
        ReportLocale::EnUs => format!(
            "Four-Wheel Statistics & Next Session Cold Baseline (Corrected to {:.1} °C)",
            summary.ref_ambient_temp_c
        ),
        ReportLocale::JaJp => format!(
            "4輪統計・次セッション推奨冷間内圧ベースライン（{:.1} °C 補正）",
            summary.ref_ambient_temp_c
        ),
        ReportLocale::DeDe => format!(
            "Vier-Rad-Statistik & Kaltdruck-Empfehlung nächste Session (korrigiert auf {:.1} °C)",
            summary.ref_ambient_temp_c
        ),
    };

    let (th_wheel, th_cold, th_hot, th_err, th_stability, th_dp, th_omi, th_dt, th_hit, th_rec) =
        match locale {
            ReportLocale::ZhCn => (
                "轮位",
                "平均冷压 (bar)",
                "热压 最小 / 均值 / 最大",
                "目标均值偏差",
                "MAE / 波动 (Max−Min)",
                "平均压升 ΔP",
                "O-M-I 均值 (°C)",
                "ΔTm / ΔTio",
                "命中率",
                "下节推荐冷压",
            ),
            ReportLocale::EnUs => (
                "Wheel",
                "Avg Cold (bar)",
                "Hot Min / Avg / Max (bar)",
                "Mean Delta",
                "MAE / Spread (Max−Min)",
                "Avg ΔP",
                "O-M-I Avg (°C)",
                "ΔTm / ΔTio",
                "Hit Rate",
                "Rec. Next Cold",
            ),
            ReportLocale::JaJp => (
                "輪位",
                "平均冷間 (bar)",
                "温間 最小 / 平均 / 最大",
                "目標平均偏差",
                "MAE / 変動 (Max−Min)",
                "平均昇圧 ΔP",
                "O-M-I 平均 (°C)",
                "ΔTm / ΔTio",
                "達成率",
                "次推奨冷間圧",
            ),
            ReportLocale::DeDe => (
                "Rad",
                "Ø Kalt (bar)",
                "Heiß Min / Ø / Max (bar)",
                "Mittlere Abw.",
                "MAE / Streuung (Max−Min)",
                "Ø ΔP",
                "O-M-I Ø (°C)",
                "ΔTm / ΔTio",
                "Trefferquote",
                "Empf. Kaltdruck",
            ),
        };

    let sec_pressure = match locale {
        ReportLocale::ZhCn => {
            format!("冷/热胎压演进趋势（目标窗口 {hot_min_bar:.2} – {hot_max_bar:.2} bar）")
        }
        ReportLocale::EnUs => format!(
            "Cold / Hot Pressure Evolution (Target Window {hot_min_bar:.2} – {hot_max_bar:.2} bar)"
        ),
        ReportLocale::JaJp => {
            format!("冷間・温間内圧推移（目標ウィンドウ {hot_min_bar:.2} – {hot_max_bar:.2} bar）")
        }
        ReportLocale::DeDe => {
            format!("Kalt-/Heißdruck-Verlauf (Zielfenster {hot_min_bar:.2} – {hot_max_bar:.2} bar)")
        }
    };

    let sec_omi = match locale {
        ReportLocale::ZhCn => {
            format!("四轮 O-M-I 胎温分布对比（工作窗口 {temp_min_c:.0} – {temp_max_c:.0} °C）")
        }
        ReportLocale::EnUs => format!(
            "Four-Wheel O-M-I Tread Temperature Comparison (Working Window {temp_min_c:.0} – {temp_max_c:.0} °C)"
        ),
        ReportLocale::JaJp => format!(
            "4輪 O-M-I トレッド温度比較（作動ウィンドウ {temp_min_c:.0} – {temp_max_c:.0} °C）"
        ),
        ReportLocale::DeDe => format!(
            "Vier-Rad-O-M-I-Laufflächentemperaturvergleich (Arbeitsfenster {temp_min_c:.0} – {temp_max_c:.0} °C)"
        ),
    };

    let (sec_diag, sec_summary) = match locale {
        ReportLocale::ZhCn => ("工程自动诊断结论", "工程师总结与调校备注"),
        ReportLocale::EnUs => (
            "Automated Engineering Diagnostics",
            "Engineer Summary & Setup Notes",
        ),
        ReportLocale::JaJp => (
            "エンジニアリング自動診断",
            "エンジニア総括・セットアップ備考",
        ),
        ReportLocale::DeDe => (
            "Automatisierte Ingenieursdiagnose",
            "Ingenieurs-Zusammenfassung & Setup-Notizen",
        ),
    };

    let sec_logs = match locale {
        ReportLocale::ZhCn => format!("完整测量日志明细（共 {} 条）", logs.len()),
        ReportLocale::EnUs => format!("Full Session Telemetry Logs ({} records)", logs.len()),
        ReportLocale::JaJp => format!("全セッション計測ログ明細（全 {} 件）", logs.len()),
        ReportLocale::DeDe => {
            format!(
                "Vollständige Session-Telemetrieprotokolle ({} Einträge)",
                logs.len()
            )
        }
    };

    let (lt_dt, lt_sess, lt_stage, lt_env, lt_fl, lt_fr, lt_rl, lt_rr, lt_notes) = match locale {
        ReportLocale::ZhCn => (
            "日期时间",
            "节次",
            "阶段",
            "环境/赛道",
            "FL 冷→热",
            "FR 冷→热",
            "RL 冷→热",
            "RR 冷→热",
            "备注",
        ),
        ReportLocale::EnUs => (
            "Date / Time",
            "Session",
            "Stage",
            "Ambient / Track",
            "FL Cold→Hot",
            "FR Cold→Hot",
            "RL Cold→Hot",
            "RR Cold→Hot",
            "Notes",
        ),
        ReportLocale::JaJp => (
            "日時",
            "セッション",
            "ステージ",
            "外気 / 路面",
            "FL 冷→温",
            "FR 冷→温",
            "RL 冷→温",
            "RR 冷→温",
            "備考",
        ),
        ReportLocale::DeDe => (
            "Datum / Uhrzeit",
            "Session",
            "Phase",
            "Umgeb. / Strecke",
            "FL Kalt→Heiß",
            "FR Kalt→Heiß",
            "RL Kalt→Heiß",
            "RR Kalt→Heiß",
            "Notizen",
        ),
    };

    let (footer_left, footer_set_prefix) = match locale {
        ReportLocale::ZhCn => ("由 PitWall Pro 生成 · 纯 SI 单位 (bar / °C)", "轮胎编号"),
        ReportLocale::EnUs => (
            "Generated by PitWall Pro · Pure SI Units (bar / °C)",
            "Tyre Set",
        ),
        ReportLocale::JaJp => ("PitWall Pro 生成 · 純正 SI 単位 (bar / °C)", "タイヤセット"),
        ReportLocale::DeDe => (
            "Erstellt mit PitWall Pro · Reine SI-Einheiten (bar / °C)",
            "Reifensatz",
        ),
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="{html_lang}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} - {doc_suffix}</title>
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
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Hiragino Sans", "Yu Gothic UI", sans-serif;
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
      overflow-wrap: anywhere;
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
    }}
    .summary-table {{
      break-inside: avoid;
    }}
    .logs-table thead {{
      display: table-header-group;
    }}
    .logs-table tr {{
      break-inside: avoid;
    }}
    th, td {{
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      text-align: left;
      overflow-wrap: anywhere;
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
      overflow-wrap: anywhere;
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
      overflow-wrap: anywhere;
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
          {lbl_track}: <strong>{track}</strong> &nbsp;|&nbsp;
          {lbl_set}: <strong>{set_code}</strong> &nbsp;|&nbsp;
          {lbl_compound}: <strong>{compound}</strong> &nbsp;|&nbsp;
          {lbl_date_range}: <strong>{date_range}</strong> &nbsp;|&nbsp;
          {lbl_ref_amb}: <strong>{ref_amb:.1} °C</strong>
        </div>
      </div>
      <div class="brand-tag">PitWall Pro Telemetry</div>
    </div>

    <div class="kpi-grid">
      <div class="card">
        <div class="label">{kpi_hc_label}</div>
        <div class="value">{heat_cycles} HC / {session_count} {kpi_hc_unit}</div>
      </div>
      <div class="card">
        <div class="label">{kpi_hit_label}</div>
        <div class="value">{hit_rate:.1}%</div>
      </div>
      <div class="card">
        <div class="label">{kpi_dp_label}</div>
        <div class="value">{avg_dp:+.3} bar</div>
      </div>
      <div class="card">
        <div class="label">{kpi_temp_label}</div>
        <div class="value">{avg_amb:.1} / {avg_trk:.1} °C</div>
      </div>
    </div>

    <h2>{sec_wheels}</h2>
    <table class="summary-table">
      <thead>
        <tr>
          <th>{th_wheel}</th>
          <th>{th_cold}</th>
          <th>{th_hot}</th>
          <th>{th_err}</th>
          <th>{th_stability}</th>
          <th>{th_dp}</th>
          <th>{th_omi}</th>
          <th>{th_dt}</th>
          <th>{th_hit}</th>
          <th>{th_rec}</th>
        </tr>
      </thead>
      <tbody>
        {wheel_rows}
      </tbody>
    </table>

    <h2>{sec_pressure}</h2>
    <div class="chart-box">{pressure_svg}</div>

    <h2>{sec_omi}</h2>
    <div class="chart-box">{omi_svg}</div>

    <h2>{sec_diag}</h2>
    <div class="diag-box">
      <ul>{diag_items}</ul>
    </div>

    <h2>{sec_summary}</h2>
    <div class="summary-box">{summary_text}</div>

    <h2>{sec_logs}</h2>
    <table class="logs-table">
      <thead>
        <tr>
          <th>{lt_dt}</th>
          <th>{lt_sess}</th>
          <th>{lt_stage}</th>
          <th>{lt_env}</th>
          <th>{lt_fl}</th>
          <th>{lt_fr}</th>
          <th>{lt_rl}</th>
          <th>{lt_rr}</th>
          <th>{lt_notes}</th>
        </tr>
      </thead>
      <tbody>
        {log_rows}
      </tbody>
    </table>

    <div class="footer">
      <span>{footer_left}</span>
      <span>{footer_set_prefix}: {set_code}</span>
    </div>
  </div>
</body>
</html>"#,
        html_lang = locale.html_lang(),
        title = html_escape(&summary.event_title),
        track = html_escape(&summary.track_name),
        set_code = html_escape(&summary.tyre_set_code),
        compound = html_escape(&summary.tyre_compound),
        date_range = html_escape(&summary.date_range),
        ref_amb = summary.ref_ambient_temp_c,
        heat_cycles = summary.heat_cycles,
        session_count = summary.session_count,
        hit_rate = summary.overall_hit_rate_pct,
        avg_dp = if summary.avg_delta_p_bar.abs() < 0.0005 {
            0.0
        } else {
            summary.avg_delta_p_bar
        },
        avg_amb = summary.avg_ambient_temp_c,
        avg_trk = summary.avg_track_temp_c,
    )
}

pub(crate) fn validate_html_export_path(file_path: &Path) -> Result<(), String> {
    let raw = file_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("导出文件路径不能为空".to_string());
    }
    if raw.contains('\0') {
        return Err("导出文件路径包含非法空字符".to_string());
    }
    if file_path.is_dir() {
        return Err("导出文件路径不能是已有目录".to_string());
    }
    let ext_ok = file_path
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
    if !ext_ok {
        return Err("导出报告文件必须使用 .html 或 .htm 扩展名".to_string());
    }
    Ok(())
}

pub fn export_event_report_html_to_path(
    conn: &rusqlite::Connection,
    filter: &ReportFilter,
    file_path: &Path,
) -> Result<(), String> {
    validate_html_export_path(file_path)?;
    let preview = super::generate_event_report_db(conn, filter)?;
    crate::storage::atomic_write_bytes(file_path, preview.html.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analytics::seed_demo_trend_logs_db;
    use crate::db::{
        init_db, save_measurement_log_db, MeasurementStage, NewMeasurementLog, WheelMeasurement,
    };
    use crate::report::generate_event_report_db;
    use rusqlite::Connection;
    use std::fs;

    #[test]
    fn test_xss_escaping_across_all_user_fields_and_svg_labels() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let xss = r#""><img src=x onerror=alert(1)></text><script>evil()</script>'&"#;
        let wheel = WheelMeasurement {
            cold_bar: 1.45,
            hot_target_bar: 1.85,
            hot_actual_bar: Some(1.85),
            temp_i: Some(90.0),
            temp_m: Some(86.0),
            temp_o: Some(82.0),
        };
        save_measurement_log_db(
            &conn,
            NewMeasurementLog {
                log_date: "2026-07-01".to_string(),
                log_time: "10:00".to_string(),
                track_name: format!("Track {xss}"),
                session_name: format!("Sess {xss}"),
                stage: MeasurementStage::HotPitIn,
                tyre_set_code: format!("Set {xss}"),
                tyre_compound: format!("Comp {xss}"),
                preset_id: None,
                ambient_temp_c: 22.0,
                track_temp_c: 32.0,
                atm_pressure_bar: 1.013,
                fl: wheel.clone(),
                fr: wheel.clone(),
                rl: wheel.clone(),
                rr: wheel,
                notes: format!("Note {xss}"),
            },
        )
        .expect("save log with xss payload");

        let preview = generate_event_report_db(
            &conn,
            &ReportFilter {
                event_title: format!("Title {xss}"),
                start_date: None,
                end_date: None,
                track_name: Some(format!("Track {xss}")),
                tyre_set_code: format!("Set {xss}"),
                ref_ambient_temp_c: 22.0,
                engineer_summary: format!("Summary {xss}"),
                locale: Some("en-US".to_string()),
            },
        )
        .expect("generate xss report");

        assert!(!preview.html.contains("<script>"));
        assert!(!preview.html.contains("<img src=x"));
        assert!(!preview.html.contains("</text><script>"));
        assert!(preview.html.contains("&lt;script&gt;evil()&lt;/script&gt;"));
        assert!(preview.html.contains("&lt;img src=x onerror=alert(1)&gt;"));
        assert!(preview.html.contains("&#39;&amp;"));
        assert_eq!(preview.html.matches("<svg ").count(), 2);
    }

    #[test]
    fn test_report_validation_and_atomic_html_export_paths() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");
        seed_demo_trend_logs_db(&conn, "Set #Export").expect("seed");

        // Invalid ref_ambient_temp_c rejected in all locales
        for bad_temp in [f64::NAN, f64::INFINITY, -300.0, 200.0] {
            for loc in ["zh-CN", "en-US", "ja-JP", "de-DE"] {
                let res = generate_event_report_db(
                    &conn,
                    &ReportFilter {
                        event_title: "T".to_string(),
                        start_date: None,
                        end_date: None,
                        track_name: None,
                        tyre_set_code: "Set #Export".to_string(),
                        ref_ambient_temp_c: bad_temp,
                        engineer_summary: String::new(),
                        locale: Some(loc.to_string()),
                    },
                );
                assert!(res.is_err());
            }
        }

        let base_filter = ReportFilter {
            event_title: "Atomic Export".to_string(),
            start_date: None,
            end_date: None,
            track_name: None,
            tyre_set_code: "Set #Export".to_string(),
            ref_ambient_temp_c: 25.0,
            engineer_summary: "ok".to_string(),
            locale: Some("en-US".to_string()),
        };

        let temp_dir =
            std::env::temp_dir().join(format!("pitwall_export_val_{}", std::process::id()));
        fs::create_dir_all(&temp_dir).unwrap();

        assert!(export_event_report_html_to_path(&conn, &base_filter, Path::new("")).is_err());
        assert!(export_event_report_html_to_path(&conn, &base_filter, Path::new("   ")).is_err());
        assert!(
            export_event_report_html_to_path(&conn, &base_filter, Path::new("bad\0.html")).is_err()
        );
        assert!(
            export_event_report_html_to_path(&conn, &base_filter, &temp_dir.join("bad.txt"))
                .is_err()
        );
        assert!(export_event_report_html_to_path(&conn, &base_filter, &temp_dir).is_err());

        // Atomic write + overwrite existing file leaves no stray temp files
        let target = temp_dir.join("report.html");
        export_event_report_html_to_path(&conn, &base_filter, &target).expect("first write");
        assert!(target.exists());
        let mut overwrite_filter = base_filter;
        overwrite_filter.event_title = "Atomic Export v2".to_string();
        export_event_report_html_to_path(&conn, &overwrite_filter, &target).expect("overwrite");
        let text = fs::read_to_string(&target).unwrap();
        assert!(text.contains("Atomic Export v2"));

        let entries: Vec<_> = fs::read_dir(&temp_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(entries.len(), 1);

        let _ = fs::remove_file(&target);
        let _ = fs::remove_dir(&temp_dir);
    }
}
