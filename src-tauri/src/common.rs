use serde::{Deserialize, Serialize};

use crate::physics::WheelId;

pub const MIN_TEMP_C: f64 = -273.15;
pub const MAX_TEMP_C: f64 = 500.0;
pub const MIN_ATM_BAR: f64 = 0.1;
pub const MAX_ATM_BAR: f64 = 3.0;
pub const MAX_TYRE_PRESSURE_BAR: f64 = 20.0;
pub const DEFAULT_HIT_WINDOW_BAR: f64 = 0.03;
pub const FLOAT_EPS: f64 = 1e-9;

pub fn normalize_zero(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// Hit check used by trend analytics and reports: prefer the matched preset's
/// `[hot_min_bar, hot_max_bar]` window, fall back to `target ± 0.03 bar`.
pub fn is_pressure_hit(
    actual_bar: f64,
    target_bar: f64,
    preset_window: Option<(f64, f64)>,
) -> bool {
    if !actual_bar.is_finite() {
        return false;
    }
    match preset_window {
        Some((min_bar, max_bar))
            if min_bar.is_finite() && max_bar.is_finite() && min_bar <= max_bar =>
        {
            actual_bar >= min_bar - FLOAT_EPS && actual_bar <= max_bar + FLOAT_EPS
        }
        _ => {
            let diff = (actual_bar - target_bar).abs();
            diff.is_finite() && diff <= DEFAULT_HIT_WINDOW_BAR + FLOAT_EPS
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum AppLocale {
    #[default]
    #[serde(rename = "zh-CN", alias = "zh")]
    ZhCn,
    #[serde(rename = "en-US", alias = "en")]
    EnUs,
    #[serde(rename = "ja-JP", alias = "ja")]
    JaJp,
    #[serde(rename = "de-DE", alias = "de")]
    DeDe,
}

impl AppLocale {
    pub fn from_opt(locale: Option<&str>) -> Self {
        let lower = locale.unwrap_or("").trim().to_ascii_lowercase();
        if lower.starts_with("en") {
            Self::EnUs
        } else if lower.starts_with("ja") {
            Self::JaJp
        } else if lower.starts_with("de") {
            Self::DeDe
        } else {
            Self::ZhCn
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::ZhCn => "zh-CN",
            Self::EnUs => "en-US",
            Self::JaJp => "ja-JP",
            Self::DeDe => "de-DE",
        }
    }

    pub fn html_lang(self) -> &'static str {
        self.code()
    }

    /// Picks the localized variant for this locale.
    pub fn pick<'a>(self, zh: &'a str, en: &'a str, ja: &'a str, de: &'a str) -> &'a str {
        match self {
            Self::ZhCn => zh,
            Self::EnUs => en,
            Self::JaJp => ja,
            Self::DeDe => de,
        }
    }

    pub fn wheel_label(self, wheel: WheelId) -> &'static str {
        match (self, wheel) {
            (Self::ZhCn, WheelId::Fl) => "FL (左前)",
            (Self::ZhCn, WheelId::Fr) => "FR (右前)",
            (Self::ZhCn, WheelId::Rl) => "RL (左后)",
            (Self::ZhCn, WheelId::Rr) => "RR (右后)",
            (Self::EnUs, WheelId::Fl) => "FL (Front Left)",
            (Self::EnUs, WheelId::Fr) => "FR (Front Right)",
            (Self::EnUs, WheelId::Rl) => "RL (Rear Left)",
            (Self::EnUs, WheelId::Rr) => "RR (Rear Right)",
            (Self::JaJp, WheelId::Fl) => "FL (左フロント)",
            (Self::JaJp, WheelId::Fr) => "FR (右フロント)",
            (Self::JaJp, WheelId::Rl) => "RL (左リア)",
            (Self::JaJp, WheelId::Rr) => "RR (右リア)",
            (Self::DeDe, WheelId::Fl) => "FL (Vorne Links)",
            (Self::DeDe, WheelId::Fr) => "FR (Vorne Rechts)",
            (Self::DeDe, WheelId::Rl) => "RL (Hinten Links)",
            (Self::DeDe, WheelId::Rr) => "RR (Hinten Rechts)",
        }
    }

    pub fn diag_wheel_label(self, wheel: WheelId) -> &'static str {
        match (self, wheel) {
            (Self::ZhCn, WheelId::Fl) => "FL 左前",
            (Self::ZhCn, WheelId::Fr) => "FR 右前",
            (Self::ZhCn, WheelId::Rl) => "RL 左后",
            (Self::ZhCn, WheelId::Rr) => "RR 右后",
            _ => self.wheel_label(wheel),
        }
    }

    pub fn csv_headers_v1(self) -> Vec<String> {
        let mut h: Vec<String> = match self {
            Self::ZhCn => vec![
                "ID",
                "日期",
                "时间",
                "赛道",
                "节次",
                "阶段",
                "轮胎编号",
                "轮胎配方",
                "环境温度(°C)",
                "赛道温度(°C)",
                "大气压(bar)",
            ],
            Self::EnUs => vec![
                "ID",
                "Date",
                "Time",
                "Track",
                "Session",
                "Stage",
                "Tyre Set Code",
                "Compound",
                "Ambient Temp (°C)",
                "Track Temp (°C)",
                "Atm Pressure (bar)",
            ],
            Self::JaJp => vec![
                "ID",
                "日付",
                "時刻",
                "サーキット",
                "セッション",
                "ステージ",
                "タイヤセット番号",
                "コンパウンド",
                "外気温(°C)",
                "路面温度(°C)",
                "大気圧(bar)",
            ],
            Self::DeDe => vec![
                "ID",
                "Datum",
                "Uhrzeit",
                "Strecke",
                "Session",
                "Phase",
                "Reifensatz-Code",
                "Mischung",
                "Umgebungstemp. (°C)",
                "Streckentemp. (°C)",
                "Luftdruck (bar)",
            ],
        }
        .into_iter()
        .map(str::to_string)
        .collect();

        for wheel in ["FL", "FR", "RL", "RR"] {
            match self {
                Self::ZhCn => {
                    h.push(format!("{wheel}冷压(bar)"));
                    h.push(format!("{wheel}目标热压(bar)"));
                    h.push(format!("{wheel}实际热压(bar)"));
                    h.push(format!("{wheel}内温(°C)"));
                    h.push(format!("{wheel}中温(°C)"));
                    h.push(format!("{wheel}外温(°C)"));
                }
                Self::EnUs => {
                    h.push(format!("{wheel} Cold (bar)"));
                    h.push(format!("{wheel} Hot Target (bar)"));
                    h.push(format!("{wheel} Hot Actual (bar)"));
                    h.push(format!("{wheel} Temp I (°C)"));
                    h.push(format!("{wheel} Temp M (°C)"));
                    h.push(format!("{wheel} Temp O (°C)"));
                }
                Self::JaJp => {
                    h.push(format!("{wheel}冷間圧(bar)"));
                    h.push(format!("{wheel}目標温間圧(bar)"));
                    h.push(format!("{wheel}実測温間圧(bar)"));
                    h.push(format!("{wheel}内温(°C)"));
                    h.push(format!("{wheel}中温(°C)"));
                    h.push(format!("{wheel}外温(°C)"));
                }
                Self::DeDe => {
                    h.push(format!("{wheel} Kalt (bar)"));
                    h.push(format!("{wheel} Ziel Heiß (bar)"));
                    h.push(format!("{wheel} Ist Heiß (bar)"));
                    h.push(format!("{wheel} Temp I (°C)"));
                    h.push(format!("{wheel} Temp M (°C)"));
                    h.push(format!("{wheel} Temp O (°C)"));
                }
            }
        }

        h.push(
            match self {
                Self::ZhCn => "备注",
                Self::EnUs => "Notes",
                Self::JaJp => "備考",
                Self::DeDe => "Notizen",
            }
            .to_string(),
        );
        h
    }

    pub fn csv_headers(self) -> Vec<String> {
        let mut h = self.csv_headers_v1();
        h.push(
            match self {
                Self::ZhCn => "预设编号",
                Self::EnUs => "Preset ID",
                Self::JaJp => "プリセットID",
                Self::DeDe => "Preset-ID",
            }
            .to_string(),
        );
        h
    }

    /// Headers for the trend report CSV export (one row per heat-cycle node).
    pub fn trend_csv_headers(self) -> Vec<String> {
        let base: Vec<&str> = match self {
            Self::ZhCn => vec![
                "日期",
                "时间",
                "赛道",
                "节次",
                "阶段",
                "平均冷压(bar)",
                "平均热压(bar)",
                "平均ΔP(bar)",
                "环境温度(°C)",
                "赛道温度(°C)",
            ],
            Self::EnUs => vec![
                "Date",
                "Time",
                "Track",
                "Session",
                "Stage",
                "Avg Cold (bar)",
                "Avg Hot (bar)",
                "Avg ΔP (bar)",
                "Ambient Temp (°C)",
                "Track Temp (°C)",
            ],
            Self::JaJp => vec![
                "日付",
                "時刻",
                "サーキット",
                "セッション",
                "ステージ",
                "平均冷間圧(bar)",
                "平均温間圧(bar)",
                "平均ΔP(bar)",
                "外気温(°C)",
                "路面温度(°C)",
            ],
            Self::DeDe => vec![
                "Datum",
                "Uhrzeit",
                "Strecke",
                "Session",
                "Phase",
                "Ø Kaltdruck (bar)",
                "Ø Heißdruck (bar)",
                "Ø ΔP (bar)",
                "Umgebungstemp. (°C)",
                "Streckentemp. (°C)",
            ],
        };
        let mut h: Vec<String> = base.into_iter().map(str::to_string).collect();

        for wheel in ["FL", "FR", "RL", "RR"] {
            match self {
                Self::ZhCn => {
                    h.push(format!("{wheel}冷压(bar)"));
                    h.push(format!("{wheel}热压(bar)"));
                }
                Self::EnUs => {
                    h.push(format!("{wheel} Cold (bar)"));
                    h.push(format!("{wheel} Hot (bar)"));
                }
                Self::JaJp => {
                    h.push(format!("{wheel}冷間圧(bar)"));
                    h.push(format!("{wheel}温間圧(bar)"));
                }
                Self::DeDe => {
                    h.push(format!("{wheel} Kalt (bar)"));
                    h.push(format!("{wheel} Heiß (bar)"));
                }
            }
        }

        h.push(
            match self {
                Self::ZhCn => "目标窗口命中",
                Self::EnUs => "Target Window Hit",
                Self::JaJp => "目標ウィンドウ命中",
                Self::DeDe => "Zielfenster-Treffer",
            }
            .to_string(),
        );
        h.push(
            match self {
                Self::ZhCn => "样本数",
                Self::EnUs => "Sample Count",
                Self::JaJp => "サンプル数",
                Self::DeDe => "Stichprobenanzahl",
            }
            .to_string(),
        );
        h
    }
}
