use serde::{Deserialize, Serialize};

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
    pub temp_i: f64,
    pub temp_m: f64,
    pub temp_o: f64,
    pub window_min_c: f64,
    pub window_max_c: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OmiZoneStatus {
    Cold,
    Optimal,
    Overheat,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OmiPressureDiagnosis {
    UnderInflated,
    Optimal,
    OverInflated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OmiCamberDiagnosis {
    InsufficientNegative,
    Optimal,
    ExcessiveNegative,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmiOutput {
    pub ideal_mid_c: f64,
    pub delta_tm_c: f64,
    pub delta_tio_c: f64,
    pub zone_status_i: OmiZoneStatus,
    pub zone_status_m: OmiZoneStatus,
    pub zone_status_o: OmiZoneStatus,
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

    let t_cold_k = (input.cold_temp_c + KELVIN_OFFSET).max(1.0);
    let t_hot_k = (input.hot_temp_c + KELVIN_OFFSET).max(1.0);

    let (cold_pressure_bar, hot_pressure_bar) = match input.direction {
        CalcDirection::HotToCold => {
            let p_hot = input.input_pressure_bar;
            let p_cold =
                (p_hot + input.atm_pressure_bar) * t_cold_k / t_hot_k - input.atm_pressure_bar;
            (p_cold, p_hot)
        }
        CalcDirection::ColdToHot => {
            let p_cold = input.input_pressure_bar;
            let p_hot =
                (p_cold + input.atm_pressure_bar) * t_hot_k / t_cold_k - input.atm_pressure_bar;
            (p_cold, p_hot)
        }
    };

    let delta_p_bar = hot_pressure_bar - cold_pressure_bar;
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

    let denom_abs = input.hot_actual_bar + input.atm_pressure_bar;
    if denom_abs <= 0.01 {
        return Err("实际热胎压与大气压之和过低，无法进行比例反算".to_string());
    }

    let cold_new_proportional_bar = (input.cold_old_bar + input.atm_pressure_bar)
        * (input.hot_target_bar + input.atm_pressure_bar)
        / denom_abs
        - input.atm_pressure_bar;
    let adjustment_proportional_bar = cold_new_proportional_bar - input.cold_old_bar;

    let cold_new_linear_bar = input.cold_old_bar + (input.hot_target_bar - input.hot_actual_bar);
    let adjustment_linear_bar = cold_new_linear_bar - input.cold_old_bar;

    let bleed_or_add_bar = input.hot_target_bar - input.hot_actual_bar;

    let hot_action_guidance = if input.hot_actual_bar > input.hot_target_bar + 0.004 {
        let bleed = input.hot_actual_bar - input.hot_target_bar;
        format!(
            "若本节继续跑，请在热态直接放气 {bleed:.2} bar 至 {:.2} bar（切勿放至冷胎压）",
            input.hot_target_bar
        )
    } else if input.hot_actual_bar < input.hot_target_bar - 0.004 {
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

    Ok(TempCompOutput {
        delta_cold_bar,
        cold_adjusted_bar,
    })
}

fn classify_zone(temp_c: f64, window_min_c: f64, window_max_c: f64) -> OmiZoneStatus {
    if temp_c < window_min_c {
        OmiZoneStatus::Cold
    } else if temp_c > window_max_c {
        OmiZoneStatus::Overheat
    } else {
        OmiZoneStatus::Optimal
    }
}

pub fn compute_omi_diagnosis(input: &OmiInput) -> Result<OmiOutput, String> {
    if !input.temp_i.is_finite()
        || !input.temp_m.is_finite()
        || !input.temp_o.is_finite()
        || !input.window_min_c.is_finite()
        || !input.window_max_c.is_finite()
    {
        return Err("输入数值包含无效浮点数".to_string());
    }

    let ideal_mid_c = (input.temp_i + input.temp_o) / 2.0;
    let delta_tm_c = input.temp_m - ideal_mid_c;
    let delta_tio_c = input.temp_i - input.temp_o;

    let zone_status_i = classify_zone(input.temp_i, input.window_min_c, input.window_max_c);
    let zone_status_m = classify_zone(input.temp_m, input.window_min_c, input.window_max_c);
    let zone_status_o = classify_zone(input.temp_o, input.window_min_c, input.window_max_c);

    let (pressure_diagnosis, pressure_advice) = if delta_tm_c > 2.0 {
        (
            OmiPressureDiagnosis::OverInflated,
            "胎面中部温度偏高（过压/鼓包），建议降低 0.03 ~ 0.05 bar".to_string(),
        )
    } else if delta_tm_c < -2.0 {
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

    let (camber_diagnosis, camber_advice) = if delta_tio_c > 10.0 {
        (
            OmiCamberDiagnosis::ExcessiveNegative,
            "内侧过热，负外倾角偏大，建议适当减小负外倾角".to_string(),
        )
    } else if delta_tio_c < 5.0 {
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
        ideal_mid_c,
        delta_tm_c,
        delta_tio_c,
        zone_status_i,
        zone_status_m,
        zone_status_o,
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
        assert!(approx_eq(bleed.cold_new_proportional_bar, expected_prop, 1e-6));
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
            temp_i: 92.0,
            temp_m: 88.0,
            temp_o: 84.0,
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert!(approx_eq(optimal.ideal_mid_c, 88.0, 1e-6));
        assert!(approx_eq(optimal.delta_tm_c, 0.0, 1e-6));
        assert!(approx_eq(optimal.delta_tio_c, 8.0, 1e-6));
        assert_eq!(optimal.zone_status_i, OmiZoneStatus::Optimal);
        assert_eq!(optimal.pressure_diagnosis, OmiPressureDiagnosis::Optimal);
        assert_eq!(optimal.camber_diagnosis, OmiCamberDiagnosis::Optimal);

        let over_press_excess_camber = compute_omi_diagnosis(&OmiInput {
            temp_i: 105.0,
            temp_m: 98.0,
            temp_o: 78.0,
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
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
            temp_i: 84.0,
            temp_m: 78.0,
            temp_o: 82.0,
            window_min_c: 80.0,
            window_max_c: 100.0,
        })
        .unwrap();
        assert_eq!(
            under_press_low_camber.pressure_diagnosis,
            OmiPressureDiagnosis::UnderInflated
        );
        assert_eq!(
            under_press_low_camber.camber_diagnosis,
            OmiCamberDiagnosis::InsufficientNegative
        );
    }
}
