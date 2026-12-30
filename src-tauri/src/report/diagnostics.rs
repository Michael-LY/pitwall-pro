use crate::analytics::TrendNode;
use crate::common::{DEFAULT_HIT_WINDOW_BAR, FLOAT_EPS};
use crate::physics::WheelId;

use super::{ReportLocale, WheelReportStats};

pub(crate) fn build_diagnostics(
    wheels: &[WheelReportStats],
    nodes: &[TrendNode],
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

    let mut diags = Vec::new();
    let fl = &wheels[0];
    let fr = &wheels[1];
    let rl = &wheels[2];
    let rr = &wheels[3];

    let front_diff = fl.avg_delta_p_bar - fr.avg_delta_p_bar;
    if front_diff.abs() > DEFAULT_HIT_WINDOW_BAR + FLOAT_EPS {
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

    if diags.is_empty() {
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
