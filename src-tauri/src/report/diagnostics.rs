use crate::analytics::TrendNode;
use crate::common::{DEFAULT_HIT_WINDOW_BAR, FLOAT_EPS};
use crate::physics::WheelId;

use super::{ReportLocale, WheelReportStats};

fn format_opt_temp(v: Option<f64>) -> String {
    match v {
        Some(n) if n.is_finite() => format!("{n:.1} °C"),
        _ => "—".to_string(),
    }
}

pub(crate) fn build_diagnostics(
    wheels: &[WheelReportStats],
    nodes: &[TrendNode],
    temp_min_c: f64,
    temp_max_c: f64,
    hot_window_bar: Option<(f64, f64)>,
    locale: ReportLocale,
) -> Vec<String> {
    if nodes.is_empty() {
        return vec![match locale {
            ReportLocale::ZhCn => {
                "当前筛选条件下暂无完整的热循环（HOT_PIT_IN）测量数据，无法生成热压及外倾角诊断。"
            }
            ReportLocale::EnUs => {
                "No complete heat cycle (HOT_PIT_IN) measurements match the current filter; hot pressure and camber diagnostics cannot be generated."
            }
            ReportLocale::JaJp => {
                "現在のフィルター条件に一致する完了済みヒートサイクル（HOT_PIT_IN）データがないため、温間内圧およびキャンバー診断を生成できません。"
            }
            ReportLocale::DeDe => {
                "Für den aktuellen Filter liegen keine vollständigen Heat-Cycle-Messdaten (HOT_PIT_IN) vor; Heißdruck- und Sturzdiagnose können nicht erstellt werden."
            }
        }
        .to_string()];
    }

    let (mae_threshold_bar, spread_threshold_bar) = match hot_window_bar {
        Some((min_bar, max_bar))
            if min_bar.is_finite() && max_bar.is_finite() && max_bar >= min_bar =>
        {
            let width = (max_bar - min_bar).max(0.0);
            (width * 0.5, width)
        }
        _ => (DEFAULT_HIT_WINDOW_BAR, DEFAULT_HIT_WINDOW_BAR * 2.0),
    };

    let mut diags = Vec::new();
    let mut all_pressure_stable = true;
    let mut all_temps_complete = true;
    let mut all_temps_in_window = true;

    let fl = &wheels[0];
    let fr = &wheels[1];
    let rl = &wheels[2];
    let rr = &wheels[3];

    let front_diff = fl.avg_delta_p_bar - fr.avg_delta_p_bar;
    if front_diff.abs() > DEFAULT_HIT_WINDOW_BAR + FLOAT_EPS {
        all_pressure_stable = false;
        let (heavy, light, diff) = if front_diff > 0.0 {
            (
                locale.diag_wheel_label(WheelId::Fl),
                locale.diag_wheel_label(WheelId::Fr),
                front_diff,
            )
        } else {
            (
                locale.diag_wheel_label(WheelId::Fr),
                locale.diag_wheel_label(WheelId::Fl),
                -front_diff,
            )
        };
        let msg = match locale {
            ReportLocale::ZhCn => format!(
                "前轴左右压升不对称：{heavy} 平均 ΔP 比 {light} 高 +{diff:.3} bar（热负荷显著偏高）。建议下节冷态采用非对称设定：FL {:.2} bar / FR {:.2} bar。",
                fl.recommended_next_cold_bar, fr.recommended_next_cold_bar
            ),
            ReportLocale::EnUs => format!(
                "Front axle pressure-gain asymmetry: {heavy} avg ΔP is +{diff:.3} bar higher than {light} (significantly higher thermal load). Recommend asymmetric cold setup next session: FL {:.2} bar / FR {:.2} bar.",
                fl.recommended_next_cold_bar, fr.recommended_next_cold_bar
            ),
            ReportLocale::JaJp => format!(
                "フロントアクスル左右の昇圧非対称：{heavy} の平均 ΔP が {light} より +{diff:.3} bar 高く（熱負荷が顕著に高い状態）、次セッションは左右非対称の冷間設定を推奨：FL {:.2} bar / FR {:.2} bar。",
                fl.recommended_next_cold_bar, fr.recommended_next_cold_bar
            ),
            ReportLocale::DeDe => format!(
                "Asymmetrie beim Druckaufbau der Vorderachse: {heavy} liegt im Mittel um +{diff:.3} bar über {light} (deutlich höhere thermische Belastung). Empfohlenes asymmetrisches Kalt-Setup für die nächste Session: FL {:.2} bar / FR {:.2} bar.",
                fl.recommended_next_cold_bar, fr.recommended_next_cold_bar
            ),
        };
        diags.push(msg);
    }

    let rear_diff = rl.avg_delta_p_bar - rr.avg_delta_p_bar;
    if rear_diff.abs() > DEFAULT_HIT_WINDOW_BAR + FLOAT_EPS {
        all_pressure_stable = false;
        let (heavy, light, diff) = if rear_diff > 0.0 {
            (
                locale.diag_wheel_label(WheelId::Rl),
                locale.diag_wheel_label(WheelId::Rr),
                rear_diff,
            )
        } else {
            (
                locale.diag_wheel_label(WheelId::Rr),
                locale.diag_wheel_label(WheelId::Rl),
                -rear_diff,
            )
        };
        let msg = match locale {
            ReportLocale::ZhCn => format!(
                "后轴左右压升不对称：{heavy} 平均 ΔP 比 {light} 高 +{diff:.3} bar。建议下节冷态采用非对称设定：RL {:.2} bar / RR {:.2} bar。",
                rl.recommended_next_cold_bar, rr.recommended_next_cold_bar
            ),
            ReportLocale::EnUs => format!(
                "Rear axle pressure-gain asymmetry: {heavy} avg ΔP is +{diff:.3} bar higher than {light}. Recommend asymmetric cold setup next session: RL {:.2} bar / RR {:.2} bar.",
                rl.recommended_next_cold_bar, rr.recommended_next_cold_bar
            ),
            ReportLocale::JaJp => format!(
                "リアアクスル左右の昇圧非対称：{heavy} の平均 ΔP が {light} より +{diff:.3} bar 高い状態です。次セッションは左右非対称の冷間設定を推奨：RL {:.2} bar / RR {:.2} bar。",
                rl.recommended_next_cold_bar, rr.recommended_next_cold_bar
            ),
            ReportLocale::DeDe => format!(
                "Asymmetrie beim Druckaufbau der Hinterachse: {heavy} liegt im Mittel um +{diff:.3} bar über {light}. Empfohlenes asymmetrisches Kalt-Setup für die nächste Session: RL {:.2} bar / RR {:.2} bar.",
                rl.recommended_next_cold_bar, rr.recommended_next_cold_bar
            ),
        };
        diags.push(msg);
    }

    for w in wheels {
        let label = locale.diag_wheel_label(w.wheel);
        if w.avg_target_error_bar > DEFAULT_HIT_WINDOW_BAR + FLOAT_EPS {
            all_pressure_stable = false;
            diags.push(match locale {
                ReportLocale::ZhCn => format!(
                    "{label} 热胎压偏高（均值 {:.2} bar，超出目标 +{:.2} bar），建议下节冷胎压降至 {:.2} bar。",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
                ReportLocale::EnUs => format!(
                    "{label} hot pressure high (avg {:.2} bar, +{:.2} bar above target); recommend lowering next cold pressure to {:.2} bar.",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
                ReportLocale::JaJp => format!(
                    "{label} 温間内圧が高め（平均 {:.2} bar、目標比 +{:.2} bar）；次セッションの冷間内圧を {:.2} bar へ下げることを推奨します。",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
                ReportLocale::DeDe => format!(
                    "{label} Heißdruck zu hoch (Ø {:.2} bar, +{:.2} bar über Ziel); Kaltdruck für die nächste Session auf {:.2} bar senken.",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
            });
        } else if w.avg_target_error_bar < -(DEFAULT_HIT_WINDOW_BAR + FLOAT_EPS) {
            all_pressure_stable = false;
            diags.push(match locale {
                ReportLocale::ZhCn => format!(
                    "{label} 热胎压偏低（均值 {:.2} bar，低于目标 {:.2} bar），建议下节冷胎压提高至 {:.2} bar。",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
                ReportLocale::EnUs => format!(
                    "{label} hot pressure low (avg {:.2} bar, {:.2} bar vs target); recommend raising next cold pressure to {:.2} bar.",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
                ReportLocale::JaJp => format!(
                    "{label} 温間内圧が低め（平均 {:.2} bar、目標比 {:.2} bar）；次セッションの冷間内圧を {:.2} bar へ上げることを推奨します。",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
                ReportLocale::DeDe => format!(
                    "{label} Heißdruck zu niedrig (Ø {:.2} bar, {:.2} bar zum Ziel); Kaltdruck für die nächste Session auf {:.2} bar erhöhen.",
                    w.hot_avg_bar, w.avg_target_error_bar, w.recommended_next_cold_bar
                ),
            });
        }

        let hit_incomplete = w.window_hit_rate_pct < 100.0 - FLOAT_EPS;
        let mae_out = w.mae_bar > mae_threshold_bar + FLOAT_EPS;
        let spread_out = w.session_spread_bar > spread_threshold_bar + FLOAT_EPS;
        if hit_incomplete || mae_out || spread_out {
            all_pressure_stable = false;
            let err_clean = if w.avg_target_error_bar.abs() < 0.0005 {
                0.0
            } else {
                w.avg_target_error_bar
            };
            diags.push(match locale {
                ReportLocale::ZhCn => format!(
                    "{label} 热压达标率不足 / 波动偏大（命中率 {:.1}%，均值偏差 {err_clean:+.3} bar，MAE {:.3} bar，节间波动 Max−Min {:.3} bar），切勿仅凭均值判定稳定。",
                    w.window_hit_rate_pct, w.mae_bar, w.session_spread_bar
                ),
                ReportLocale::EnUs => format!(
                    "{label} hot pressure hit rate insufficient / spread too large (hit rate {:.1}%, mean delta {err_clean:+.3} bar, MAE {:.3} bar, session spread Max−Min {:.3} bar); do not judge stability by the mean alone.",
                    w.window_hit_rate_pct, w.mae_bar, w.session_spread_bar
                ),
                ReportLocale::JaJp => format!(
                    "{label} 温間内圧の達成率不足／変動過大（達成率 {:.1}%、平均偏差 {err_clean:+.3} bar、MAE {:.3} bar、セッション間変動 Max−Min {:.3} bar）。平均値のみで安定と判定しないでください。",
                    w.window_hit_rate_pct, w.mae_bar, w.session_spread_bar
                ),
                ReportLocale::DeDe => format!(
                    "{label} Heißdruck-Trefferquote unzureichend / Streuung zu groß (Trefferquote {:.1}%, mittlere Abw. {err_clean:+.3} bar, MAE {:.3} bar, Session-Streuung Max−Min {:.3} bar); Stabilität nicht allein am Mittelwert bewerten.",
                    w.window_hit_rate_pct, w.mae_bar, w.session_spread_bar
                ),
            });
        }

        // Gate O-M-I and camber adjustment advice on complete 3-point readings
        // whose mean temperature has reached the working window floor.
        match (w.avg_temp_i, w.avg_temp_m, w.avg_temp_o) {
            (Some(ti), Some(tm), Some(to))
                if ti.is_finite() && tm.is_finite() && to.is_finite() =>
            {
                let avg_t = (ti + tm + to) / 3.0;
                if temp_min_c.is_finite() && avg_t < temp_min_c - FLOAT_EPS {
                    all_temps_in_window = false;
                    diags.push(match locale {
                        ReportLocale::ZhCn => format!(
                            "{label} 胎温低于工作窗口（I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C < {temp_min_c:.0} °C）：保留已有读数，暂缓调校建议，提示升温后复测。"
                        ),
                        ReportLocale::EnUs => format!(
                            "{label} tyre temperatures below operating window (I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C < {temp_min_c:.0} °C): retaining existing readings, deferring setup advice; warm up and re-measure."
                        ),
                        ReportLocale::JaJp => format!(
                            "{label} タイヤ温度が作動ウィンドウ未満（I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C < {temp_min_c:.0} °C）：既存計測値を保持し調整提案を保留します。昇温後に再計測してください。"
                        ),
                        ReportLocale::DeDe => format!(
                            "{label} Reifentemperaturen unter Betriebsfenster (I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C < {temp_min_c:.0} °C): Messwerte behalten, Setup-Empfehlung zurückgestellt; aufwärmen und nachmessen."
                        ),
                    });
                    continue;
                }

                if temp_max_c.is_finite() && avg_t > temp_max_c + FLOAT_EPS {
                    all_temps_in_window = false;
                    diags.push(match locale {
                        ReportLocale::ZhCn => format!(
                            "{label} 胎温高于工作窗口上限（I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C > {temp_max_c:.0} °C），请关注散热与热衰。"
                        ),
                        ReportLocale::EnUs => format!(
                            "{label} tyre temperatures above operating window max (I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C > {temp_max_c:.0} °C); monitor thermal degradation."
                        ),
                        ReportLocale::JaJp => format!(
                            "{label} タイヤ温度が作動ウィンドウ上限を超過（I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C > {temp_max_c:.0} °C）。熱ダレと冷却を確認してください。"
                        ),
                        ReportLocale::DeDe => format!(
                            "{label} Reifentemperaturen über Betriebsfenster-Maximum (I/M/O = {ti:.1} / {tm:.1} / {to:.1} °C > {temp_max_c:.0} °C); thermischen Abbau beobachten."
                        ),
                    });
                }

                if let Some(dtm) = w.avg_delta_tm_c {
                    if dtm > 2.0 + FLOAT_EPS {
                        diags.push(match locale {
                            ReportLocale::ZhCn => format!(
                                "{label} O-M-I 诊断：ΔTm = +{dtm:.1} °C（> +2.0 °C），胎面中部过热（过压倾向），建议热态微降 0.03 ~ 0.05 bar。"
                            ),
                            ReportLocale::EnUs => format!(
                                "{label} O-M-I diagnosis: ΔTm = +{dtm:.1} °C (> +2.0 °C), center overheating (over-pressure tendency); recommend reducing hot pressure by 0.03–0.05 bar."
                            ),
                            ReportLocale::JaJp => format!(
                                "{label} O-M-I 診断：ΔTm = +{dtm:.1} °C（> +2.0 °C）、トレッド中央部が過熱（過圧傾向）；温間内圧を 0.03 ~ 0.05 bar 下げることを推奨します。"
                            ),
                            ReportLocale::DeDe => format!(
                                "{label} O-M-I-Diagnose: ΔTm = +{dtm:.1} °C (> +2.0 °C), Laufflächenmitte überhitzt (Überdrucktendenz); Heißdruck um 0.03–0.05 bar absenken."
                            ),
                        });
                    } else if dtm < -(2.0 + FLOAT_EPS) {
                        diags.push(match locale {
                            ReportLocale::ZhCn => format!(
                                "{label} O-M-I 诊断：ΔTm = {dtm:.1} °C（< -2.0 °C），胎面中部偏凉（欠压倾向），建议升高 0.03 ~ 0.05 bar。"
                            ),
                            ReportLocale::EnUs => format!(
                                "{label} O-M-I diagnosis: ΔTm = {dtm:.1} °C (< -2.0 °C), center running cool (under-pressure tendency); recommend increasing pressure by 0.03–0.05 bar."
                            ),
                            ReportLocale::JaJp => format!(
                                "{label} O-M-I 診断：ΔTm = {dtm:.1} °C（< -2.0 °C）、トレッド中央部が低温（内圧不足傾向）；0.03 ~ 0.05 bar 上げることを推奨します。"
                            ),
                            ReportLocale::DeDe => format!(
                                "{label} O-M-I-Diagnose: ΔTm = {dtm:.1} °C (< -2.0 °C), Laufflächenmitte zu kühl (Unterdrucktendenz); Druck um 0.03–0.05 bar erhöhen."
                            ),
                        });
                    }
                }

                if let Some(dtio) = w.avg_delta_tio_c {
                    if dtio > 10.0 + FLOAT_EPS {
                        diags.push(match locale {
                            ReportLocale::ZhCn => format!(
                                "{label} 外倾角诊断：ΔTio = {dtio:.1} °C（> 10.0 °C），内侧过热且负外倾角偏大，建议适当减小负外倾。"
                            ),
                            ReportLocale::EnUs => format!(
                                "{label} Camber diagnosis: ΔTio = {dtio:.1} °C (> 10.0 °C), inner shoulder overheating with excessive negative camber; consider reducing negative camber."
                            ),
                            ReportLocale::JaJp => format!(
                                "{label} キャンバー診断：ΔTio = {dtio:.1} °C（> 10.0 °C）、イン側が過熱しておりネガティブキャンバー過大の傾向；ネガティブキャンバーの軽減を推奨します。"
                            ),
                            ReportLocale::DeDe => format!(
                                "{label} Sturzdiagnose: ΔTio = {dtio:.1} °C (> 10.0 °C), Innenschulter überhitzt durch zu viel negativen Sturz; negativen Sturz reduzieren."
                            ),
                        });
                    } else if dtio < 5.0 - FLOAT_EPS {
                        diags.push(match locale {
                            ReportLocale::ZhCn => format!(
                                "{label} 外倾角诊断：ΔTio = {dtio:.1} °C（< 5.0 °C），内外温差不足，过弯支撑外侧承压偏多，建议增大负外倾。"
                            ),
                            ReportLocale::EnUs => format!(
                                "{label} Camber diagnosis: ΔTio = {dtio:.1} °C (< 5.0 °C), insufficient inner-to-outer spread with outer shoulder carrying high cornering load; consider increasing negative camber."
                            ),
                            ReportLocale::JaJp => format!(
                                "{label} キャンバー診断：ΔTio = {dtio:.1} °C（< 5.0 °C）、内外温度差が不足しコーナリング時にアウト側負荷過多；ネガティブキャンバーの増加を推奨します。"
                            ),
                            ReportLocale::DeDe => format!(
                                "{label} Sturzdiagnose: ΔTio = {dtio:.1} °C (< 5.0 °C), zu geringe Innen-/Außen-Differenz bei hoher Kurvenlast auf der Außenschulter; negativen Sturz erhöhen."
                            ),
                        });
                    }
                }
            }
            _ => {
                all_temps_complete = false;
                let ti_s = format_opt_temp(w.avg_temp_i);
                let tm_s = format_opt_temp(w.avg_temp_m);
                let to_s = format_opt_temp(w.avg_temp_o);
                diags.push(match locale {
                    ReportLocale::ZhCn => format!(
                        "{label} 三点胎温数据不完整（I/M/O = {ti_s} / {tm_s} / {to_s}）：保留已有读数，暂缓调校建议，提示复测。"
                    ),
                    ReportLocale::EnUs => format!(
                        "{label} incomplete 3-point tyre temperatures (I/M/O = {ti_s} / {tm_s} / {to_s}): retaining existing readings, deferring setup advice; please re-measure."
                    ),
                    ReportLocale::JaJp => format!(
                        "{label} 3点トレッド温度データが不完全（I/M/O = {ti_s} / {tm_s} / {to_s}）：既存計測値を保持し調整提案を保留します。再計測してください。"
                    ),
                    ReportLocale::DeDe => format!(
                        "{label} unvollständige 3-Punkt-Reifentemperaturen (I/M/O = {ti_s} / {tm_s} / {to_s}): Messwerte behalten, Setup-Empfehlung zurückgestellt; bitte nachmessen."
                    ),
                });
            }
        }
    }

    if diags.is_empty() && all_pressure_stable && all_temps_complete && all_temps_in_window {
        diags.push(
            match locale {
                ReportLocale::ZhCn => {
                    "四轮热压稳定性与 O-M-I 横向温差分布均处于理想窗口，保持当前冷态基线与外倾设定即可。"
                }
                ReportLocale::EnUs => {
                    "All four tyres show stable hot pressures and balanced O-M-I temperature spreads within the ideal window; maintain current cold baseline and camber setup."
                }
                ReportLocale::JaJp => {
                    "4輪とも温間内圧の安定性と O-M-I 横方向温度分布が理想ウィンドウ内に収まっており、現行の冷間ベースラインとキャンバー設定を維持してください。"
                }
                ReportLocale::DeDe => {
                    "Alle vier Reifen zeigen stabile Heißdrücke und ausgewogene O-M-I-Temperaturverteilungen im Zielfenster; aktuelles Kalt-Baseline- und Sturz-Setup beibehalten."
                }
            }
            .to_string(),
        );
    }

    diags
}
