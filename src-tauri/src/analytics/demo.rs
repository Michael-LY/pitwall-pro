use rusqlite::{params, Connection};

use crate::common::AppLocale;
use crate::db::{save_measurement_log_db, MeasurementStage, NewMeasurementLog, WheelMeasurement};

pub(super) fn demo_wheel(
    cold: f64,
    hot_actual: Option<f64>,
    ti: Option<f64>,
    tm: Option<f64>,
    to: Option<f64>,
) -> WheelMeasurement {
    WheelMeasurement {
        cold_bar: cold,
        hot_target_bar: 1.85,
        hot_actual_bar: hot_actual,
        temp_i: ti,
        temp_m: tm,
        temp_o: to,
    }
}

struct DemoCopy {
    track: &'static str,
    compound: &'static str,
    notes: [&'static str; 8],
}

fn demo_copy(locale: AppLocale) -> DemoCopy {
    match locale {
        AppLocale::ZhCn => DemoCopy {
            track: "上海国际赛车场",
            compound: "Pirelli P Zero DHF (GT3 光头胎)",
            notes: [
                "FP1 发车前冷压初始设定",
                "FP1 进站热测，FL 升温偏快，下节降低前左冷压",
                "FP2 按上节比例反算下调冷压",
                "FP2 热压收敛至窗口上沿，左前压升 +0.45 bar",
                "FP3 独立热测，四轮全部进入 1.80-1.88 bar 窗口",
                "排位赛飞驰圈进站，热态抓地力处于巅峰窗口",
                "热身赛高温补偿验证，FL 压升达 +0.49 bar",
                "正赛第一回合 Stint 结束，四轮精准锁定 1.85 bar",
            ],
        },
        AppLocale::EnUs => DemoCopy {
            track: "Shanghai International Circuit",
            compound: "Pirelli P Zero DHF",
            notes: [
                "FP1 cold pressure baseline set before leaving pit lane",
                "FP1 pit-in hot reading: FL heats up fastest; lower front-left cold pressure next session",
                "FP2 cold pressures lowered by proportional correction from previous session",
                "FP2 hot pressures converged to upper window edge; front-left pressure gain +0.45 bar",
                "FP3 standalone hot reading: all four wheels within the 1.80-1.88 bar window",
                "Qualifying flying lap pit-in: hot grip at peak window",
                "Warmup high-temperature compensation check: FL pressure gain reached +0.49 bar",
                "Race 1 stint complete: all four wheels locked onto 1.85 bar",
            ],
        },
        AppLocale::JaJp => DemoCopy {
            track: "上海国際サーキット",
            compound: "Pirelli P Zero DHF",
            notes: [
                "FP1 ピットアウト前の冷間内圧初期設定",
                "FP1 ピットイン温間計測：FL の昇温が速く、次セッションは前左の冷間内圧を下げる",
                "FP2 前セッションの比例補正で冷間内圧を引き下げ",
                "FP2 温間内圧がウィンドウ上限に収束、左前の昇圧 +0.45 bar",
                "FP3 単独温間計測：4輪すべて 1.80-1.88 bar ウィンドウ内",
                "予選アタックラップ後のピットイン：温間グリップがピークウィンドウ",
                "ウォームアップ高温補正検証：FL の昇圧 +0.49 bar",
                "決勝第1レースのスティント終了：4輪すべて 1.85 bar に精密ロック",
            ],
        },
        AppLocale::DeDe => DemoCopy {
            track: "Shanghai International Circuit",
            compound: "Pirelli P Zero DHF",
            notes: [
                "FP1 Kaltdruck-Ausgangsbasis vor dem Ausfahren aus der Boxengasse",
                "FP1 Boxen-Einfahrt warm: FL erwärmt sich am schnellsten; vorne links Kaltdruck senken",
                "FP2 Kaltdrücke per proportionaler Korrektur aus der Vorsession abgesenkt",
                "FP2 Heißdrücke am oberen Fensterrand; Druckaufbau vorne links +0.45 bar",
                "FP3 eigenständige Warmmessung: alle vier Räder im Fenster 1.80-1.88 bar",
                "Qualifying-Runde, Boxen-Einfahrt: heißer Grip im optimalen Fenster",
                "Warmup-Hochtemperatur-Kompensation: FL-Druckaufbau erreicht +0.49 bar",
                "Rennen 1, Stint beendet: alle vier Räder exakt auf 1.85 bar",
            ],
        },
    }
}

pub fn seed_demo_trend_logs_db(conn: &Connection, tyre_set_code: &str) -> Result<usize, String> {
    seed_demo_trend_logs_db_with_locale(conn, tyre_set_code, None)
}

pub fn seed_demo_trend_logs_db_with_locale(
    conn: &Connection,
    tyre_set_code: &str,
    locale: Option<&str>,
) -> Result<usize, String> {
    let code = tyre_set_code.trim();
    if code.is_empty() {
        return Err("轮胎编号不能为空".to_string());
    }

    let existing_hot_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM measurement_logs WHERE tyre_set_code = ?1 AND stage = 'HOT_PIT_IN'",
            params![code],
            |row| row.get(0),
        )
        .map_err(|e| format!("检查现有趋势记录失败: {e}"))?;

    if existing_hot_count >= 2 {
        return Ok(0);
    }

    let copy = demo_copy(AppLocale::from_opt(locale));
    let compound = copy.compound.to_string();
    let track = copy.track.to_string();

    let demo_logs = vec![
        // HC #1 (FP1): COLD_SET + HOT_PIT_IN smart pairing
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "09:10".to_string(),
            track_name: track.clone(),
            session_name: "FP1".to_string(),
            stage: MeasurementStage::ColdSet,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 18.0,
            track_temp_c: 24.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.48, None, None, None, None),
            fr: demo_wheel(1.50, None, None, None, None),
            rl: demo_wheel(1.49, None, None, None, None),
            rr: demo_wheel(1.51, None, None, None, None),
            notes: copy.notes[0].to_string(),
        },
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "09:50".to_string(),
            track_name: track.clone(),
            session_name: "FP1".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 18.0,
            track_temp_c: 24.0,
            atm_pressure_bar: 1.013,
            // Clockwise Shanghai: FL heavy load -> +0.43 ΔP vs FR +0.37
            fl: demo_wheel(1.48, Some(1.91), Some(93.0), Some(88.5), Some(83.0)),
            fr: demo_wheel(1.50, Some(1.87), Some(87.0), Some(83.5), Some(79.5)),
            rl: demo_wheel(1.49, Some(1.89), Some(90.0), Some(86.0), Some(81.5)),
            rr: demo_wheel(1.51, Some(1.87), Some(86.5), Some(83.0), Some(79.0)),
            notes: copy.notes[1].to_string(),
        },
        // HC #2 (FP2): COLD_SET + HOT_PIT_IN smart pairing
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "13:15".to_string(),
            track_name: track.clone(),
            session_name: "FP2".to_string(),
            stage: MeasurementStage::ColdSet,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 20.5,
            track_temp_c: 28.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.43, None, None, None, None),
            fr: demo_wheel(1.47, None, None, None, None),
            rl: demo_wheel(1.45, None, None, None, None),
            rr: demo_wheel(1.48, None, None, None, None),
            notes: copy.notes[2].to_string(),
        },
        NewMeasurementLog {
            log_date: "2026-05-15".to_string(),
            log_time: "13:55".to_string(),
            track_name: track.clone(),
            session_name: "FP2".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 20.5,
            track_temp_c: 28.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.43, Some(1.88), Some(94.5), Some(89.0), Some(84.0)),
            fr: demo_wheel(1.47, Some(1.86), Some(88.5), Some(84.5), Some(80.5)),
            rl: demo_wheel(1.45, Some(1.86), Some(91.0), Some(86.5), Some(82.0)),
            rr: demo_wheel(1.48, Some(1.85), Some(87.5), Some(83.5), Some(80.0)),
            notes: copy.notes[3].to_string(),
        },
        // HC #3 (FP3): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-16".to_string(),
            log_time: "09:40".to_string(),
            track_name: track.clone(),
            session_name: "FP3".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 23.0,
            track_temp_c: 33.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.40, Some(1.86), Some(95.0), Some(89.5), Some(85.0)),
            fr: demo_wheel(1.45, Some(1.85), Some(89.5), Some(85.0), Some(81.5)),
            rl: demo_wheel(1.43, Some(1.86), Some(91.5), Some(87.0), Some(83.0)),
            rr: demo_wheel(1.46, Some(1.84), Some(88.0), Some(84.0), Some(80.5)),
            notes: copy.notes[4].to_string(),
        },
        // HC #4 (Qualifying): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-16".to_string(),
            log_time: "14:20".to_string(),
            track_name: track.clone(),
            session_name: "Qualifying".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 26.5,
            track_temp_c: 38.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.38, Some(1.86), Some(96.5), Some(90.5), Some(85.5)),
            fr: demo_wheel(1.43, Some(1.85), Some(91.0), Some(86.0), Some(82.5)),
            rl: demo_wheel(1.41, Some(1.85), Some(92.5), Some(88.0), Some(84.0)),
            rr: demo_wheel(1.44, Some(1.84), Some(89.5), Some(85.0), Some(81.5)),
            notes: copy.notes[5].to_string(),
        },
        // HC #5 (Warmup): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-17".to_string(),
            log_time: "09:20".to_string(),
            track_name: track.clone(),
            session_name: "Warmup".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound.clone(),
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 29.0,
            track_temp_c: 41.5,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.36, Some(1.85), Some(97.0), Some(91.0), Some(86.5)),
            fr: demo_wheel(1.41, Some(1.84), Some(91.5), Some(86.5), Some(83.0)),
            rl: demo_wheel(1.39, Some(1.85), Some(93.0), Some(88.5), Some(84.5)),
            rr: demo_wheel(1.43, Some(1.84), Some(90.0), Some(85.5), Some(82.0)),
            notes: copy.notes[6].to_string(),
        },
        // HC #6 (Race 1): Standalone HOT_PIT_IN
        NewMeasurementLog {
            log_date: "2026-05-17".to_string(),
            log_time: "14:45".to_string(),
            track_name: track,
            session_name: "Race 1".to_string(),
            stage: MeasurementStage::HotPitIn,
            tyre_set_code: code.to_string(),
            tyre_compound: compound,
            preset_id: Some("pirelli_gt3_dhf".to_string()),
            ambient_temp_c: 31.0,
            track_temp_c: 44.0,
            atm_pressure_bar: 1.013,
            fl: demo_wheel(1.34, Some(1.85), Some(98.0), Some(92.0), Some(87.0)),
            fr: demo_wheel(1.40, Some(1.85), Some(92.5), Some(87.5), Some(84.0)),
            rl: demo_wheel(1.38, Some(1.86), Some(94.0), Some(89.0), Some(85.0)),
            rr: demo_wheel(1.41, Some(1.85), Some(91.0), Some(86.5), Some(83.0)),
            notes: copy.notes[7].to_string(),
        },
    ];

    // Clear partial/empty records (< 2 HOT_PIT_IN) atomically via SAVEPOINT
    let sp_name = "seed_demo_trend_logs_sp";
    conn.execute_batch(&format!("SAVEPOINT {sp_name};"))
        .map_err(|e| format!("开启演示日志保存点失败: {e}"))?;

    let result = (|| -> Result<usize, String> {
        conn.execute(
            "DELETE FROM measurement_logs WHERE tyre_set_code = ?1",
            params![code],
        )
        .map_err(|e| format!("清理不完整演示日志失败: {e}"))?;

        let count = demo_logs.len();
        for log in demo_logs {
            save_measurement_log_db(conn, log)?;
        }
        Ok(count)
    })();

    match result {
        Ok(count) => {
            conn.execute_batch(&format!("RELEASE SAVEPOINT {sp_name};"))
                .map_err(|e| format!("提交演示日志保存点失败: {e}"))?;
            Ok(count)
        }
        Err(err) => {
            let _ = conn.execute_batch(&format!(
                "ROLLBACK TO SAVEPOINT {sp_name}; RELEASE SAVEPOINT {sp_name};"
            ));
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analytics::get_tyre_set_trend_report_db;
    use crate::db::{init_db, query_measurement_logs_db, LogQueryFilter};

    #[test]
    fn test_seed_demo_trend_logs_produces_six_nodes() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let inserted = seed_demo_trend_logs_db(&conn, "Set #Demo").expect("seed demo");
        assert_eq!(inserted, 8);

        let report = get_tyre_set_trend_report_db(&conn, "Set #Demo", None).expect("trend report");
        assert_eq!(report.total_heat_cycles, 6);
        assert_eq!(report.nodes[0].heat_cycle_label, "HC #1");
        assert_eq!(report.nodes[5].heat_cycle_label, "HC #6");
        assert!(report.slope_bar_per_c.expect("positive slope") > 0.0);

        // Second call should not duplicate when >=2 HOT_PIT_IN logs already exist
        let second = seed_demo_trend_logs_db(&conn, "Set #Demo").expect("idempotent skip");
        assert_eq!(second, 0);
    }

    #[test]
    fn test_seed_demo_trend_logs_localized_for_four_locales() {
        let conn = Connection::open_in_memory().expect("open mem db");
        init_db(&conn).expect("init db");

        let cases = [
            (
                "zh-CN",
                "Set #DemoZh",
                "上海国际赛车场",
                "FP1 发车前冷压初始设定",
            ),
            (
                "en-US",
                "Set #DemoEn",
                "Shanghai International Circuit",
                "FP1 cold pressure baseline set before leaving pit lane",
            ),
            (
                "ja-JP",
                "Set #DemoJa",
                "上海国際サーキット",
                "FP1 ピットアウト前の冷間内圧初期設定",
            ),
            (
                "de-DE",
                "Set #DemoDe",
                "Shanghai International Circuit",
                "FP1 Kaltdruck-Ausgangsbasis vor dem Ausfahren aus der Boxengasse",
            ),
        ];

        for (locale, set_code, expected_track, expected_note) in cases {
            let inserted =
                seed_demo_trend_logs_db_with_locale(&conn, set_code, Some(locale)).unwrap();
            assert_eq!(inserted, 8, "locale {locale}");

            let logs = query_measurement_logs_db(
                &conn,
                &LogQueryFilter {
                    tyre_set_code: Some(set_code.to_string()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(logs.len(), 8, "locale {locale}");
            assert!(
                logs.iter().all(|l| l.track_name == expected_track),
                "locale {locale} track mismatch"
            );
            assert!(
                logs.iter().any(|l| l.notes == expected_note),
                "locale {locale} notes mismatch"
            );

            let report = get_tyre_set_trend_report_db(&conn, set_code, None).unwrap();
            assert_eq!(report.total_heat_cycles, 6, "locale {locale}");
            assert!(
                (report.window_hit_rate_pct - (22.0 / 24.0 * 100.0)).abs() < 1e-9,
                "locale {locale} hit rate mismatch"
            );
        }

        // Omitted locale defaults to zh-CN and existing 2-arg helper stays idempotent
        let default_count =
            seed_demo_trend_logs_db_with_locale(&conn, "Set #DemoDefault", None).unwrap();
        assert_eq!(default_count, 8);
        let default_logs = query_measurement_logs_db(
            &conn,
            &LogQueryFilter {
                tyre_set_code: Some("Set #DemoDefault".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(default_logs
            .iter()
            .all(|l| l.track_name == "上海国际赛车场"));
        assert_eq!(
            seed_demo_trend_logs_db(&conn, "Set #DemoDefault").unwrap(),
            0
        );
    }
}
