use serde::{Deserialize, Serialize};

use crate::common::{normalize_zero, FLOAT_EPS};

const KELVIN_OFFSET: f64 = 273.15;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WheelId {
    Fl,
    Fr,
    Rl,
    Rr,
}

impl WheelId {
    pub fn label(&self) -> &'static str {
        match self {
            WheelId::Fl => "FL 左前",
            WheelId::Fr => "FR 右前",
            WheelId::Rl => "RL 左后",
            WheelId::Rr => "RR 右后",
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            WheelId::Fl => "FL",
            WheelId::Fr => "FR",
            WheelId::Rl => "RL",
            WheelId::Rr => "RR",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FourWheelValues<T> {
    pub fl: T,
    pub fr: T,
    pub rl: T,
    pub rr: T,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CalcDirection {
    HotToCold,
    ColdToHot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PressureWarning {
    TempInversion,
    LowPressureRisk,
    HighPressureRisk,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdealGasInput {
    pub direction: CalcDirection,
    pub input_pressure_bar: f64,
    pub cold_temp_c: f64,
    pub hot_temp_c: f64,
    pub atm_pressure_bar: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdealGasOutput {
    pub cold_pressure_bar: f64,
    pub hot_pressure_bar: f64,
    pub delta_p_bar: f64,
    pub warnings: Vec<PressureWarning>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialCorrectionInput {
    pub cold_old_bar: f64,
    pub hot_target_bar: f64,
    pub hot_actual_bar: f64,
    pub atm_pressure_bar: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialCorrectionOutput {
    pub cold_new_proportional_bar: f64,
    pub adjustment_proportional_bar: f64,
    pub cold_new_linear_bar: f64,
    pub adjustment_linear_bar: f64,
    pub bleed_or_add_bar: f64,
    pub hot_action_guidance: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TempCompInput {
    pub cold_base_bar: f64,
    pub base_temp_c: f64,
    pub new_temp_c: f64,
    pub k_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TempCompOutput {
    pub delta_cold_bar: f64,
    pub cold_adjusted_bar: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmiInput {
    pub temp_i: Option<f64>,
    pub temp_m: Option<f64>,
    pub temp_o: Option<f64>,
    pub window_min_c: f64,
    pub window_max_c: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OmiZoneStatus {
    Cold,
    Optimal,
    Overheat,
    Missing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum OmiGateStatus {
    #[default]
    Ready,
    IncompleteData,
    BelowWindow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OmiPressureDiagnosis {
    UnderInflated,
    Optimal,
    OverInflated,
    Deferred,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OmiCamberDiagnosis {
    InsufficientNegative,
    Optimal,
    ExcessiveNegative,
    Deferred,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmiOutput {
    pub ideal_mid_c: Option<f64>,
    pub delta_tm_c: Option<f64>,
    pub delta_tio_c: Option<f64>,
    pub zone_status_i: OmiZoneStatus,
    pub zone_status_m: OmiZoneStatus,
    pub zone_status_o: OmiZoneStatus,
    #[serde(default)]
    pub advice_gate: OmiGateStatus,
    pub pressure_diagnosis: OmiPressureDiagnosis,
    pub pressure_advice: String,
    pub camber_diagnosis: OmiCamberDiagnosis,
    pub camber_advice: String,
}

pub fn compute_ideal_gas(input: &IdealGasInput) -> Result<IdealGasOutput, String> {
    if !input.input_pressure_bar.is_finite()
        || !input.cold_temp_c.is_finite()
        || !input.hot_temp_c.is_finite()
        || !input.atm_pressure_bar.is_finite()
    {
        return Err("输入数值包含无效浮点数".to_string());
    }
    if input.atm_pressure_bar <= 0.0 {
        return Err("当地大气压 (atmPressureBar) 必须大于 0 bar".to_string());
    }
    let input_abs = input.input_pressure_bar + input.atm_pressure_bar;
    if !input_abs.is_finite() || input_abs < 0.0 {
        return Err("输入胎压对应的绝对压力不能小于 0 bar".to_string());
    }

    let t_cold_k = (input.cold_temp_c + KELVIN_OFFSET).max(1.0);
    let t_hot_k = (input.hot_temp_c + KELVIN_OFFSET).max(1.0);

    let (cold_pressure_bar, hot_pressure_bar) = match input.direction {
        CalcDirection::HotToCold => {
            let p_hot = input.input_pressure_bar;
            let p_cold = input_abs * (t_cold_k / t_hot_k) - input.atm_pressure_bar;
            (p_cold, p_hot)
        }
        CalcDirection::ColdToHot => {
            let p_cold = input.input_pressure_bar;
            let p_hot = input_abs * (t_hot_k / t_cold_k) - input.atm_pressure_bar;
            (p_cold, p_hot)
        }
    };

    let delta_p_bar = hot_pressure_bar - cold_pressure_bar;
    if !cold_pressure_bar.is_finite() || !hot_pressure_bar.is_finite() || !delta_p_bar.is_finite() {
        return Err("计算结果超出有效浮点数范围".to_string());
    }

    let cold_pressure_bar = normalize_zero(cold_pressure_bar);
    let hot_pressure_bar = normalize_zero(hot_pressure_bar);
    let delta_p_bar = normalize_zero(delta_p_bar);

    let mut warnings = Vec::new();
    if input.hot_temp_c <= input.cold_temp_c {
        warnings.push(PressureWarning::TempInversion);
    }
    if cold_pressure_bar < 0.40 {
        warnings.push(PressureWarning::LowPressureRisk);
    }
    if cold_pressure_bar > 3.50 {
        warnings.push(PressureWarning::HighPressureRisk);
    }

    Ok(IdealGasOutput {
        cold_pressure_bar,
        hot_pressure_bar,
        delta_p_bar,
        warnings,
    })
}

pub fn compute_trial_correction(
    input: &TrialCorrectionInput,
) -> Result<TrialCorrectionOutput, String> {
    if !input.cold_old_bar.is_finite()
        || !input.hot_target_bar.is_finite()
        || !input.hot_actual_bar.is_finite()
        || !input.atm_pressure_bar.is_finite()
    {
        return Err("输入数值包含无效浮点数".to_string());
    }
    if input.atm_pressure_bar <= 0.0 {
        return Err("当地大气压 (atmPressureBar) 必须大于 0 bar".to_string());
    }

    let cold_old_abs = input.cold_old_bar + input.atm_pressure_bar;
    let hot_target_abs = input.hot_target_bar + input.atm_pressure_bar;
    if !cold_old_abs.is_finite()
        || !hot_target_abs.is_finite()
        || cold_old_abs < 0.0
        || hot_target_abs < 0.0
    {
        return Err("冷态或目标热态胎压对应的绝对压力不能小于 0 bar".to_string());
    }

    let denom_abs = input.hot_actual_bar + input.atm_pressure_bar;
    if !denom_abs.is_finite() || denom_abs <= 0.01 {
        return Err("实际热胎压与大气压之和过低，无法进行比例反算".to_string());
    }

    let cold_new_proportional_bar =
        cold_old_abs * (hot_target_abs / denom_abs) - input.atm_pressure_bar;
    let adjustment_proportional_bar = cold_new_proportional_bar - input.cold_old_bar;

    let cold_new_linear_bar = input.cold_old_bar + (input.hot_target_bar - input.hot_actual_bar);
    let adjustment_linear_bar = cold_new_linear_bar - input.cold_old_bar;

    let bleed_or_add_bar = input.hot_target_bar - input.hot_actual_bar;

    if !cold_new_proportional_bar.is_finite()
        || !adjustment_proportional_bar.is_finite()
        || !cold_new_linear_bar.is_finite()
        || !adjustment_linear_bar.is_finite()
        || !bleed_or_add_bar.is_finite()
    {
        return Err("计算结果超出有效浮点数范围".to_string());
    }

    let cold_new_proportional_bar = normalize_zero(cold_new_proportional_bar);
    let adjustment_proportional_bar = normalize_zero(adjustment_proportional_bar);
    let cold_new_linear_bar = normalize_zero(cold_new_linear_bar);
    let adjustment_linear_bar = normalize_zero(adjustment_linear_bar);
    let bleed_or_add_bar = normalize_zero(bleed_or_add_bar);

    // Deadband of 0.005 bar matches {:.2} rounding so guidance never prints "0.00 bar" actions
    let hot_action_guidance = if input.hot_actual_bar > input.hot_target_bar + 0.005 {
        let bleed = input.hot_actual_bar - input.hot_target_bar;
        format!(
            "若本节继续跑，请在热态直接放气 {bleed:.2} bar 至 {:.2} bar（切勿放至冷胎压）",
            input.hot_target_bar
        )
    } else if input.hot_actual_bar < input.hot_target_bar - 0.005 {
        let add = input.hot_target_bar - input.hot_actual_bar;
        format!(
            "热胎压偏低，需补气 {add:.2} bar 至 {:.2} bar，或下节提高冷胎压至 {cold_new_proportional_bar:.2} bar",
            input.hot_target_bar
        )
    } else {
        format!(
            "热胎压已精准命中目标窗口（{:.2} bar），保持当前冷胎压设定",
            input.hot_actual_bar
        )
    };

    Ok(TrialCorrectionOutput {
        cold_new_proportional_bar,
        adjustment_proportional_bar,
        cold_new_linear_bar,
        adjustment_linear_bar,
        bleed_or_add_bar,
        hot_action_guidance,
    })
}

pub fn compute_temp_compensation(input: &TempCompInput) -> Result<TempCompOutput, String> {
    if !input.cold_base_bar.is_finite()
        || !input.base_temp_c.is_finite()
        || !input.new_temp_c.is_finite()
        || !input.k_factor.is_finite()
    {
        return Err("输入数值包含无效浮点数".to_string());
    }

    let delta_cold_bar = -input.k_factor * (input.new_temp_c - input.base_temp_c);
    let cold_adjusted_bar = input.cold_base_bar + delta_cold_bar;
    if !delta_cold_bar.is_finite() || !cold_adjusted_bar.is_finite() {
        return Err("计算结果超出有效浮点数范围".to_string());
    }

    Ok(TempCompOutput {
        delta_cold_bar: normalize_zero(delta_cold_bar),
        cold_adjusted_bar: normalize_zero(cold_adjusted_bar),
    })
}

fn classify_zone_opt(temp_c: Option<f64>, window_min_c: f64, window_max_c: f64) -> OmiZoneStatus {
    match temp_c {
        Some(t) if t.is_finite() => {
            if t < window_min_c {
                OmiZoneStatus::Cold
            } else if t > window_max_c {
                OmiZoneStatus::Overheat
            } else {
                OmiZoneStatus::Optimal
            }
        }
        _ => OmiZoneStatus::Missing,
    }
}

pub fn compute_omi_diagnosis(input: &OmiInput) -> Result<OmiOutput, String> {
    if !input.window_min_c.is_finite() || !input.window_max_c.is_finite() {
        return Err("输入数值包含无效浮点数".to_string());
    }
    if input.window_min_c > input.window_max_c {
        return Err("工作温窗下限不能高于上限".to_string());
    }

    let zone_status_i = classify_zone_opt(input.temp_i, input.window_min_c, input.window_max_c);
    let zone_status_m = classify_zone_opt(input.temp_m, input.window_min_c, input.window_max_c);
    let zone_status_o = classify_zone_opt(input.temp_o, input.window_min_c, input.window_max_c);

    let (Some(temp_i), Some(temp_m), Some(temp_o)) = (input.temp_i, input.temp_m, input.temp_o)
    else {
        return Ok(OmiOutput {
            ideal_mid_c: None,
            delta_tm_c: None,
            delta_tio_c: None,
            zone_status_i,
            zone_status_m,
            zone_status_o,
            advice_gate: OmiGateStatus::IncompleteData,
            pressure_diagnosis: OmiPressureDiagnosis::Deferred,
            pressure_advice: "三点胎温数据不完整，已保留已有读数并暂缓胎压调校建议，请复测"
                .to_string(),
            camber_diagnosis: OmiCamberDiagnosis::Deferred,
            camber_advice: "三点胎温数据不完整，已保留已有读数并暂缓外倾角调校建议，请复测"
                .to_string(),
        });
    };

    if !temp_i.is_finite() || !temp_m.is_finite() || !temp_o.is_finite() {
        return Ok(OmiOutput {
            ideal_mid_c: None,
            delta_tm_c: None,
            delta_tio_c: None,
            zone_status_i,
            zone_status_m,
            zone_status_o,
            advice_gate: OmiGateStatus::IncompleteData,
            pressure_diagnosis: OmiPressureDiagnosis::Deferred,
            pressure_advice: "三点胎温包含无效值，已保留已有读数并暂缓胎压调校建议，请复测"
                .to_string(),
            camber_diagnosis: OmiCamberDiagnosis::Deferred,
            camber_advice: "三点胎温包含无效值，已保留已有读数并暂缓外倾角调校建议，请复测"
                .to_string(),
        });
    }

    let ideal_mid_c = temp_i * 0.5 + temp_o * 0.5;
    let delta_tm_c = temp_m - ideal_mid_c;
    let delta_tio_c = temp_i - temp_o;
    if !ideal_mid_c.is_finite() || !delta_tm_c.is_finite() || !delta_tio_c.is_finite() {
        return Err("计算结果超出有效浮点数范围".to_string());
    }
    let ideal_mid_c = normalize_zero(ideal_mid_c);
    let delta_tm_c = normalize_zero(delta_tm_c);
    let delta_tio_c = normalize_zero(delta_tio_c);

    // Gate advice when mean tread temperature is below the working window minimum
    // (avoids suppressing real excessive-camber/under-inflation diagnostics on hot tyres
    // where a single shoulder or center dips slightly below window_min_c).
    let avg_temp_c = temp_i / 3.0 + temp_m / 3.0 + temp_o / 3.0;
    if avg_temp_c < input.window_min_c - FLOAT_EPS {
        return Ok(OmiOutput {
            ideal_mid_c: Some(ideal_mid_c),
            delta_tm_c: Some(delta_tm_c),
            delta_tio_c: Some(delta_tio_c),
            zone_status_i,
            zone_status_m,
            zone_status_o,
            advice_gate: OmiGateStatus::BelowWindow,
            pressure_diagnosis: OmiPressureDiagnosis::Deferred,
            pressure_advice: format!(
                "平均胎温低于工作窗口下限 ({:.0} °C)，已保留已有读数与温区状态，暂缓胎压调校建议，请升温后复测",
                input.window_min_c
            ),
            camber_diagnosis: OmiCamberDiagnosis::Deferred,
            camber_advice: format!(
                "平均胎温低于工作窗口下限 ({:.0} °C)，已保留已有读数与温区状态，暂缓外倾角调校建议，请升温后复测",
                input.window_min_c
            ),
        });
    }

    let (pressure_diagnosis, pressure_advice) = if delta_tm_c > 2.0 + FLOAT_EPS {
        (
            OmiPressureDiagnosis::OverInflated,
            "胎面中部温度偏高（过压/鼓包），建议降低 0.03 ~ 0.05 bar".to_string(),
        )
    } else if delta_tm_c < -(2.0 + FLOAT_EPS) {
        (
            OmiPressureDiagnosis::UnderInflated,
            "胎面中部温度偏低（欠压/凹陷），建议升高 0.03 ~ 0.05 bar".to_string(),
        )
    } else {
        (
            OmiPressureDiagnosis::Optimal,
            "接地分布理想（ΔTm 处于 ±2.0 °C 死区区间内）".to_string(),
        )
    };

    let (camber_diagnosis, camber_advice) = if delta_tio_c > 10.0 + FLOAT_EPS {
        (
            OmiCamberDiagnosis::ExcessiveNegative,
            "内侧过热，负外倾角偏大，建议适当减小负外倾角".to_string(),
        )
    } else if delta_tio_c < 5.0 - FLOAT_EPS {
        (
            OmiCamberDiagnosis::InsufficientNegative,
            "内外温差不足，负外倾偏小或不足，建议适当增大负外倾角".to_string(),
        )
    } else {
        (
            OmiCamberDiagnosis::Optimal,
            "外倾角温差处于 5.0 ~ 10.0 °C 理想区间".to_string(),
        )
    };

    Ok(OmiOutput {
        ideal_mid_c: Some(ideal_mid_c),
        delta_tm_c: Some(delta_tm_c),
        delta_tio_c: Some(delta_tio_c),
        zone_status_i,
        zone_status_m,
        zone_status_o,
        advice_gate: OmiGateStatus::Ready,
        pressure_diagnosis,
        pressure_advice,
        camber_diagnosis,
        camber_advice,
    })
}

#[tauri::command]
pub fn calc_ideal_gas(input: IdealGasInput) -> Result<IdealGasOutput, String> {
    compute_ideal_gas(&input)
}

#[tauri::command]
pub fn calc_four_wheel_ideal_gas(
    inputs: FourWheelValues<IdealGasInput>,
) -> Result<FourWheelValues<IdealGasOutput>, String> {
    Ok(FourWheelValues {
        fl: compute_ideal_gas(&inputs.fl)?,
        fr: compute_ideal_gas(&inputs.fr)?,
        rl: compute_ideal_gas(&inputs.rl)?,
        rr: compute_ideal_gas(&inputs.rr)?,
    })
}

#[tauri::command]
pub fn calc_trial_correction(input: TrialCorrectionInput) -> Result<TrialCorrectionOutput, String> {
    compute_trial_correction(&input)
}

#[tauri::command]
pub fn calc_temp_compensation(input: TempCompInput) -> Result<TempCompOutput, String> {
    compute_temp_compensation(&input)
}

#[tauri::command]
pub fn calc_omi_diagnosis(input: OmiInput) -> Result<OmiOutput, String> {
    compute_omi_diagnosis(&input)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx_eq(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() <= eps
    }

    #[test]
    fn test_ideal_gas_hot_to_cold_and_roundtrip() {
        let out = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::HotToCold,
            input_pressure_bar: 1.85,
            cold_temp_c: 20.0,
            hot_temp_c: 85.0,
            atm_pressure_bar: 1.013,
        })
        .expect("ideal gas calculation should succeed");

        let expected_cold = (1.85 + 1.013) * (20.0 + 273.15) / (85.0 + 273.15) - 1.013;
        assert!(approx_eq(out.cold_pressure_bar, expected_cold, 1e-6));
        assert!(approx_eq(out.hot_pressure_bar, 1.85, 1e-6));
        assert!(approx_eq(out.delta_p_bar, 1.85 - expected_cold, 1e-6));
        assert!(out.warnings.is_empty());

        let roundtrip = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: out.cold_pressure_bar,
            cold_temp_c: 20.0,
            hot_temp_c: 85.0,
            atm_pressure_bar: 1.013,
        })
        .expect("roundtrip should succeed");
        assert!(approx_eq(roundtrip.hot_pressure_bar, 1.85, 1e-6));
    }

    #[test]
    fn test_dynamic_atmospheric_pressure_affects_result() {
        let sea_level = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::HotToCold,
            input_pressure_bar: 1.85,
            cold_temp_c: 20.0,
            hot_temp_c: 85.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        let high_altitude = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::HotToCold,
            input_pressure_bar: 1.85,
            cold_temp_c: 20.0,
            hot_temp_c: 85.0,
            atm_pressure_bar: 0.795,
        })
        .unwrap();

        assert!((sea_level.cold_pressure_bar - high_altitude.cold_pressure_bar).abs() > 0.03);
    }

    #[test]
    fn test_ideal_gas_warnings_and_kelvin_guard() {
        let inv = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 0.30,
            cold_temp_c: 30.0,
            hot_temp_c: 20.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(inv.warnings.contains(&PressureWarning::TempInversion));
        assert!(inv.warnings.contains(&PressureWarning::LowPressureRisk));

        let high = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 3.60,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(high.warnings.contains(&PressureWarning::HighPressureRisk));

        let extreme_temp = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::HotToCold,
            input_pressure_bar: 1.50,
            cold_temp_c: -300.0,
            hot_temp_c: -290.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(extreme_temp.cold_pressure_bar.is_finite());
    }

    #[test]
    fn test_trial_correction_bleed_add_and_hit() {
        let bleed = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.98,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        let expected_prop = (1.44 + 1.013) * (1.85 + 1.013) / (1.98 + 1.013) - 1.013;
        assert!(approx_eq(
            bleed.cold_new_proportional_bar,
            expected_prop,
            1e-6
        ));
        assert!(approx_eq(bleed.cold_new_linear_bar, 1.31, 1e-6));
        assert!(approx_eq(bleed.bleed_or_add_bar, -0.13, 1e-6));
        assert!(bleed.hot_action_guidance.contains("放气 0.13 bar"));

        let add = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.40,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.75,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(add.hot_action_guidance.contains("补气 0.10 bar"));

        let hit = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.852,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(hit.hot_action_guidance.contains("精准命中目标窗口"));
    }

    #[test]
    fn test_temp_compensation() {
        let out = compute_temp_compensation(&TempCompInput {
            cold_base_bar: 1.45,
            base_temp_c: 20.0,
            new_temp_c: 30.0,
            k_factor: 0.0065,
        })
        .unwrap();
        assert!(approx_eq(out.delta_cold_bar, -0.065, 1e-6));
        assert!(approx_eq(out.cold_adjusted_bar, 1.385, 1e-6));
    }

    #[test]
    fn test_omi_diagnosis_all_branches() {
        let optimal = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(92.0),
            temp_m: Some(88.0),
            temp_o: Some(84.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert!(approx_eq(optimal.ideal_mid_c.unwrap(), 88.0, 1e-6));
        assert!(approx_eq(optimal.delta_tm_c.unwrap(), 0.0, 1e-6));
        assert!(approx_eq(optimal.delta_tio_c.unwrap(), 8.0, 1e-6));
        assert_eq!(optimal.advice_gate, OmiGateStatus::Ready);
        assert_eq!(optimal.zone_status_i, OmiZoneStatus::Optimal);
        assert_eq!(optimal.pressure_diagnosis, OmiPressureDiagnosis::Optimal);
        assert_eq!(optimal.camber_diagnosis, OmiCamberDiagnosis::Optimal);

        let over_press_excess_camber = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(105.0),
            temp_m: Some(98.0),
            temp_o: Some(78.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(over_press_excess_camber.advice_gate, OmiGateStatus::Ready);
        assert_eq!(
            over_press_excess_camber.zone_status_i,
            OmiZoneStatus::Overheat
        );
        assert_eq!(over_press_excess_camber.zone_status_o, OmiZoneStatus::Cold);
        assert_eq!(
            over_press_excess_camber.pressure_diagnosis,
            OmiPressureDiagnosis::OverInflated
        );
        assert_eq!(
            over_press_excess_camber.camber_diagnosis,
            OmiCamberDiagnosis::ExcessiveNegative
        );

        let under_press_low_camber = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(84.0),
            temp_m: Some(78.0),
            temp_o: Some(82.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(under_press_low_camber.advice_gate, OmiGateStatus::Ready);
        assert_eq!(
            under_press_low_camber.pressure_diagnosis,
            OmiPressureDiagnosis::UnderInflated
        );
        assert_eq!(
            under_press_low_camber.camber_diagnosis,
            OmiCamberDiagnosis::InsufficientNegative
        );
    }

    #[test]
    fn test_ideal_gas_rejects_degenerate_and_overflow_inputs() {
        for bad_val in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(compute_ideal_gas(&IdealGasInput {
                direction: CalcDirection::HotToCold,
                input_pressure_bar: bad_val,
                cold_temp_c: 20.0,
                hot_temp_c: 80.0,
                atm_pressure_bar: 1.013,
            })
            .is_err());
            assert!(compute_ideal_gas(&IdealGasInput {
                direction: CalcDirection::ColdToHot,
                input_pressure_bar: 1.5,
                cold_temp_c: bad_val,
                hot_temp_c: 80.0,
                atm_pressure_bar: 1.013,
            })
            .is_err());
            assert!(compute_ideal_gas(&IdealGasInput {
                direction: CalcDirection::ColdToHot,
                input_pressure_bar: 1.5,
                cold_temp_c: 20.0,
                hot_temp_c: bad_val,
                atm_pressure_bar: 1.013,
            })
            .is_err());
            assert!(compute_ideal_gas(&IdealGasInput {
                direction: CalcDirection::ColdToHot,
                input_pressure_bar: 1.5,
                cold_temp_c: 20.0,
                hot_temp_c: 80.0,
                atm_pressure_bar: bad_val,
            })
            .is_err());
        }

        // Zero or negative atmospheric pressure rejected
        for atm in [0.0, -0.5, -1.013] {
            assert!(compute_ideal_gas(&IdealGasInput {
                direction: CalcDirection::ColdToHot,
                input_pressure_bar: 1.5,
                cold_temp_c: 20.0,
                hot_temp_c: 80.0,
                atm_pressure_bar: atm,
            })
            .is_err());
        }

        // Negative absolute pressure (< -atm) rejected
        assert!(compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: -1.5,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .is_err());

        // Exact vacuum (P_gauge == -P_atm) is valid limiting case and stays -P_atm
        let vacuum = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: -1.013,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(approx_eq(vacuum.hot_pressure_bar, -1.013, 1e-12));
        assert!(vacuum.warnings.contains(&PressureWarning::LowPressureRisk));

        // Zero gauge pressure is valid and triggers LowPressureRisk
        let zero_gauge = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 0.0,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(zero_gauge.hot_pressure_bar > 0.0);
        assert!(zero_gauge
            .warnings
            .contains(&PressureWarning::LowPressureRisk));

        // Huge finite value that would overflow intermediate product still succeeds cleanly when ratio <= 1
        let safe_large = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::HotToCold,
            input_pressure_bar: 1e307,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(safe_large.cold_pressure_bar.is_finite());

        // True output overflow returns Err instead of Inf/NaN
        assert!(compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 1e308,
            cold_temp_c: 20.0,
            hot_temp_c: 1000.0,
            atm_pressure_bar: 1.013,
        })
        .is_err());

        // Equal temperatures trigger TempInversion and delta_p is positive zero (not -0.0)
        let equal_t = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 1.50,
            cold_temp_c: 25.0,
            hot_temp_c: 25.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(equal_t.warnings.contains(&PressureWarning::TempInversion));
        assert_eq!(equal_t.delta_p_bar.to_bits(), 0.0_f64.to_bits());
    }

    #[test]
    fn test_ideal_gas_warning_exact_boundaries_and_roundtrip_property() {
        let low_exact = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 0.40,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(!low_exact
            .warnings
            .contains(&PressureWarning::LowPressureRisk));

        let low_below = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 0.399,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(low_below
            .warnings
            .contains(&PressureWarning::LowPressureRisk));

        let high_exact = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 3.50,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(!high_exact
            .warnings
            .contains(&PressureWarning::HighPressureRisk));

        let high_above = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::ColdToHot,
            input_pressure_bar: 3.501,
            cold_temp_c: 20.0,
            hot_temp_c: 80.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(high_above
            .warnings
            .contains(&PressureWarning::HighPressureRisk));

        // Exact Kelvin offset (273.15) property sweep across pressures, temps, and altitudes
        for p_hot in [0.82, 1.50, 1.85, 2.20, 3.10] {
            for t_cold in [-5.0, 10.0, 20.0, 35.0] {
                for t_hot in [50.0, 80.0, 95.0, 120.0] {
                    for atm in [0.65, 0.795, 1.013, 1.05] {
                        let out = compute_ideal_gas(&IdealGasInput {
                            direction: CalcDirection::HotToCold,
                            input_pressure_bar: p_hot,
                            cold_temp_c: t_cold,
                            hot_temp_c: t_hot,
                            atm_pressure_bar: atm,
                        })
                        .unwrap();
                        let back = compute_ideal_gas(&IdealGasInput {
                            direction: CalcDirection::ColdToHot,
                            input_pressure_bar: out.cold_pressure_bar,
                            cold_temp_c: t_cold,
                            hot_temp_c: t_hot,
                            atm_pressure_bar: atm,
                        })
                        .unwrap();
                        assert!(approx_eq(back.hot_pressure_bar, p_hot, 1e-12));
                        assert!(out.cold_pressure_bar < out.hot_pressure_bar);
                        // ±0.01 bar rounding roundtrip check
                        let cold_rounded = (out.cold_pressure_bar * 100.0).round() / 100.0;
                        let hot_from_rounded = compute_ideal_gas(&IdealGasInput {
                            direction: CalcDirection::ColdToHot,
                            input_pressure_bar: cold_rounded,
                            cold_temp_c: t_cold,
                            hot_temp_c: t_hot,
                            atm_pressure_bar: atm,
                        })
                        .unwrap();
                        assert!((hot_from_rounded.hot_pressure_bar - p_hot).abs() <= 0.012);
                    }
                }
            }
        }
    }

    #[test]
    fn test_ideal_gas_kelvin_exact_zero_and_below() {
        let at_abs_zero = compute_ideal_gas(&IdealGasInput {
            direction: CalcDirection::HotToCold,
            input_pressure_bar: 1.85,
            cold_temp_c: -273.15,
            hot_temp_c: 85.0,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        // Clamped to 1.0 K
        let expected = (1.85 + 1.013) * (1.0 / (85.0 + 273.15)) - 1.013;
        assert!(approx_eq(at_abs_zero.cold_pressure_bar, expected, 1e-12));
        assert!(at_abs_zero
            .warnings
            .contains(&PressureWarning::LowPressureRisk));
    }

    #[test]
    fn test_trial_correction_edges_and_rounding_deadband() {
        // Near-zero denominator rejected
        assert!(compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: -1.005,
            atm_pressure_bar: 1.013,
        })
        .is_err());

        // Negative atmospheric pressure and negative absolute cold/target rejected
        assert!(compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.90,
            atm_pressure_bar: 0.0,
        })
        .is_err());
        assert!(compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: -1.5,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.90,
            atm_pressure_bar: 1.013,
        })
        .is_err());
        assert!(compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: -1.5,
            hot_actual_bar: 1.90,
            atm_pressure_bar: 1.013,
        })
        .is_err());

        // NaN/Inf rejected
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(compute_trial_correction(&TrialCorrectionInput {
                cold_old_bar: bad,
                hot_target_bar: 1.85,
                hot_actual_bar: 1.90,
                atm_pressure_bar: 1.013,
            })
            .is_err());
        }

        // Large finite values must not overflow intermediate multiplication
        let large = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1e200,
            hot_target_bar: 1e200,
            hot_actual_bar: 1e200,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(large.cold_new_proportional_bar.is_finite());

        // 0.0045 bar diff must NOT print "放气 0.00 bar" or "补气 0.00 bar"
        let tiny_over = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.8545,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(tiny_over.hot_action_guidance.contains("精准命中目标窗口"));
        assert!(!tiny_over.hot_action_guidance.contains("0.00 bar"));

        let tiny_under = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.8455,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(tiny_under.hot_action_guidance.contains("精准命中目标窗口"));
        assert!(!tiny_under.hot_action_guidance.contains("0.00 bar"));

        // Exact hit gives zero adjustments
        let exact = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.44,
            hot_target_bar: 1.85,
            hot_actual_bar: 1.85,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(approx_eq(exact.cold_new_proportional_bar, 1.44, 1e-12));
        assert!(approx_eq(exact.adjustment_proportional_bar, 0.0, 1e-12));
        assert!(approx_eq(exact.bleed_or_add_bar, 0.0, 1e-12));
        assert_eq!(exact.bleed_or_add_bar.to_bits(), 0.0_f64.to_bits());

        // Proportional vs linear diverge meaningfully on large corrections
        let big = compute_trial_correction(&TrialCorrectionInput {
            cold_old_bar: 1.40,
            hot_target_bar: 1.85,
            hot_actual_bar: 2.35,
            atm_pressure_bar: 1.013,
        })
        .unwrap();
        assert!(big.cold_new_proportional_bar > big.cold_new_linear_bar);
    }

    #[test]
    fn test_temp_compensation_edges_and_sign() {
        // Cooling ambient increases cold pressure
        let cooler = compute_temp_compensation(&TempCompInput {
            cold_base_bar: 1.45,
            base_temp_c: 30.0,
            new_temp_c: 15.0,
            k_factor: 0.0065,
        })
        .unwrap();
        assert!(approx_eq(cooler.delta_cold_bar, 0.0975, 1e-12));
        assert!(approx_eq(cooler.cold_adjusted_bar, 1.5475, 1e-12));

        // Same temperature yields positive zero (not -0.0)
        let same = compute_temp_compensation(&TempCompInput {
            cold_base_bar: 1.45,
            base_temp_c: 25.0,
            new_temp_c: 25.0,
            k_factor: 0.0065,
        })
        .unwrap();
        assert_eq!(same.delta_cold_bar.to_bits(), 0.0_f64.to_bits());

        // Zero k_factor gives zero shift
        let zero_k = compute_temp_compensation(&TempCompInput {
            cold_base_bar: 1.45,
            base_temp_c: 20.0,
            new_temp_c: 40.0,
            k_factor: 0.0,
        })
        .unwrap();
        assert_eq!(zero_k.delta_cold_bar.to_bits(), 0.0_f64.to_bits());
        assert!(approx_eq(zero_k.cold_adjusted_bar, 1.45, 1e-12));

        // Non-finite and overflow rejected
        assert!(compute_temp_compensation(&TempCompInput {
            cold_base_bar: f64::NAN,
            base_temp_c: 20.0,
            new_temp_c: 30.0,
            k_factor: 0.0065,
        })
        .is_err());
        assert!(compute_temp_compensation(&TempCompInput {
            cold_base_bar: 1.45,
            base_temp_c: 0.0,
            new_temp_c: 100.0,
            k_factor: 1e308,
        })
        .is_err());
    }

    #[test]
    fn test_omi_diagnosis_boundaries_and_invalid_inputs() {
        // Exact thresholds stay Optimal (including decimal float edge 92.1 / 90.1 / 84.1)
        let exact_upper_tm = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(92.1),
            temp_m: Some(90.1),
            temp_o: Some(84.1),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(
            exact_upper_tm.pressure_diagnosis,
            OmiPressureDiagnosis::Optimal
        );

        let exact_lower_tm = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(90.0),
            temp_m: Some(85.5),
            temp_o: Some(85.0),
            window_min_c: 85.0,
            window_max_c: 90.0,
        })
        .unwrap();
        assert_eq!(exact_lower_tm.zone_status_i, OmiZoneStatus::Optimal);
        assert_eq!(exact_lower_tm.zone_status_o, OmiZoneStatus::Optimal);
        assert_eq!(
            exact_lower_tm.pressure_diagnosis,
            OmiPressureDiagnosis::Optimal
        );
        assert_eq!(exact_lower_tm.camber_diagnosis, OmiCamberDiagnosis::Optimal);

        let exact_upper_tio = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(95.0),
            temp_m: Some(90.0),
            temp_o: Some(85.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(
            exact_upper_tio.camber_diagnosis,
            OmiCamberDiagnosis::Optimal
        );

        // Just past thresholds trigger diagnosis
        let just_over_tm = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(92.0),
            temp_m: Some(90.01),
            temp_o: Some(84.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(
            just_over_tm.pressure_diagnosis,
            OmiPressureDiagnosis::OverInflated
        );

        let just_under_tio = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(89.99),
            temp_m: Some(87.5),
            temp_o: Some(85.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(
            just_under_tio.camber_diagnosis,
            OmiCamberDiagnosis::InsufficientNegative
        );

        // Inverted window rejected
        assert!(compute_omi_diagnosis(&OmiInput {
            temp_i: Some(90.0),
            temp_m: Some(88.0),
            temp_o: Some(84.0),
            window_min_c: 100.0,
            window_max_c: 80.0,
        })
        .is_err());

        // Non-finite or missing probe readings defer advice rather than diagnosing
        for bad in [None, Some(f64::NAN), Some(f64::INFINITY)] {
            let gated = compute_omi_diagnosis(&OmiInput {
                temp_i: bad,
                temp_m: Some(88.0),
                temp_o: Some(84.0),
                window_min_c: 80.0,
                window_max_c: 100.0,
            })
            .unwrap();
            assert_eq!(gated.advice_gate, OmiGateStatus::IncompleteData);
            assert_eq!(gated.pressure_diagnosis, OmiPressureDiagnosis::Deferred);
            assert_eq!(gated.camber_diagnosis, OmiCamberDiagnosis::Deferred);
            assert_eq!(gated.zone_status_i, OmiZoneStatus::Missing);
            assert_eq!(gated.zone_status_m, OmiZoneStatus::Optimal);
            assert_eq!(gated.zone_status_o, OmiZoneStatus::Optimal);
            assert!(gated.ideal_mid_c.is_none());
            assert!(gated.delta_tm_c.is_none());
            assert!(gated.delta_tio_c.is_none());
        }

        // Large finite values do not overflow midpoint average
        let large = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(1e308),
            temp_m: Some(1e308),
            temp_o: Some(1e308),
            window_min_c: 0.0,
            window_max_c: 1e308,
        })
        .unwrap();
        assert!(large.ideal_mid_c.unwrap().is_finite());
        assert_eq!(large.delta_tm_c.unwrap().to_bits(), 0.0_f64.to_bits());
    }

    #[test]
    fn test_omi_diagnosis_cold_40_45_42_and_all_missing_defer_advice() {
        let cold = compute_omi_diagnosis(&OmiInput {
            temp_i: Some(40.0),
            temp_m: Some(45.0),
            temp_o: Some(42.0),
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(cold.advice_gate, OmiGateStatus::BelowWindow);
        assert_eq!(cold.zone_status_i, OmiZoneStatus::Cold);
        assert_eq!(cold.zone_status_m, OmiZoneStatus::Cold);
        assert_eq!(cold.zone_status_o, OmiZoneStatus::Cold);
        assert!(approx_eq(cold.ideal_mid_c.unwrap(), 41.0, 1e-6));
        assert!(approx_eq(cold.delta_tm_c.unwrap(), 4.0, 1e-6));
        assert!(approx_eq(cold.delta_tio_c.unwrap(), -2.0, 1e-6));
        assert_eq!(cold.pressure_diagnosis, OmiPressureDiagnosis::Deferred);
        assert_eq!(cold.camber_diagnosis, OmiCamberDiagnosis::Deferred);
        assert!(cold.pressure_advice.contains("暂缓"));
        assert!(!cold.pressure_advice.contains("建议降低"));
        assert!(cold.camber_advice.contains("暂缓"));
        assert!(!cold.camber_advice.contains("增大负外倾"));

        let missing_all = compute_omi_diagnosis(&OmiInput {
            temp_i: None,
            temp_m: None,
            temp_o: None,
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(missing_all.advice_gate, OmiGateStatus::IncompleteData);
        assert_eq!(missing_all.zone_status_i, OmiZoneStatus::Missing);
        assert_eq!(missing_all.zone_status_m, OmiZoneStatus::Missing);
        assert_eq!(missing_all.zone_status_o, OmiZoneStatus::Missing);
        assert_eq!(
            missing_all.pressure_diagnosis,
            OmiPressureDiagnosis::Deferred
        );
        assert_eq!(missing_all.camber_diagnosis, OmiCamberDiagnosis::Deferred);
    }
}
