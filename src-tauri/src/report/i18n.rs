use super::ReportLocale;

pub(crate) fn missing_set_code_error(locale: ReportLocale) -> String {
    match locale {
        ReportLocale::ZhCn => "生成报告需要指定轮胎编号 (tyreSetCode)",
        ReportLocale::EnUs => "Tyre set code (tyreSetCode) is required to generate a report",
        ReportLocale::JaJp => "レポート生成にはタイヤセット番号 (tyreSetCode) の指定が必要です",
        ReportLocale::DeDe => {
            "Für die Berichterstellung ist ein Reifensatz-Code (tyreSetCode) erforderlich"
        }
    }
    .to_string()
}

pub(crate) fn invalid_ref_temp_error(locale: ReportLocale) -> String {
    match locale {
        ReportLocale::ZhCn => "目标基准环境温度无效（需在 -273.15 ~ 150 °C 范围内）",
        ReportLocale::EnUs => {
            "Invalid reference ambient temperature (must be between -273.15 and 150 °C)"
        }
        ReportLocale::JaJp => "基準外気温が無効です（-273.15 ~ 150 °C の範囲で指定してください）",
        ReportLocale::DeDe => {
            "Ungültige Referenz-Umgebungstemperatur (muss zwischen -273.15 und 150 °C liegen)"
        }
    }
    .to_string()
}

pub(crate) fn unspecified_compound_label(locale: ReportLocale) -> &'static str {
    match locale {
        ReportLocale::ZhCn => "未指定配方",
        ReportLocale::EnUs => "Unspecified Compound",
        ReportLocale::JaJp => "コンパウンド未指定",
        ReportLocale::DeDe => "Mischung nicht angegeben",
    }
}

pub(crate) fn all_tracks_label(locale: ReportLocale) -> &'static str {
    match locale {
        ReportLocale::ZhCn => "全部赛道",
        ReportLocale::EnUs => "All Tracks",
        ReportLocale::JaJp => "全サーキット",
        ReportLocale::DeDe => "Alle Strecken",
    }
}

pub(crate) fn no_records_label(locale: ReportLocale) -> &'static str {
    match locale {
        ReportLocale::ZhCn => "暂无记录",
        ReportLocale::EnUs => "No Records",
        ReportLocale::JaJp => "記録なし",
        ReportLocale::DeDe => "Keine Einträge",
    }
}

pub(crate) fn default_event_title(locale: ReportLocale, set_code: &str) -> String {
    match locale {
        ReportLocale::ZhCn => format!("{set_code} 赛事轮胎工程报告"),
        ReportLocale::EnUs => format!("{set_code} Motorsport Tyre Engineering Report"),
        ReportLocale::JaJp => {
            format!("{set_code} モータースポーツ タイヤエンジニアリングレポート")
        }
        ReportLocale::DeDe => format!("{set_code} Motorsport-Reifen-Ingenieursbericht"),
    }
}
