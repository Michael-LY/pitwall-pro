import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Flame,
  Gauge,
  History,
  Info,
  Sliders,
  ThermometerSun,
  X,
} from "lucide-react";
import {
  calcFourWheelIdealGas,
  listTyrePresets,
  loadWorkbenchState,
  saveWorkbenchState,
} from "./api/tauri";
import { HistoryLogTab } from "./components/HistoryLogTab";
import { IdealGasTab } from "./components/IdealGasTab";
import { OmiThermalTab } from "./components/OmiThermalTab";
import { PresetManagerModal } from "./components/PresetManagerModal";
import { RecordLogModal } from "./components/RecordLogModal";
import { ReportExportModal } from "./components/ReportExportModal";
import { TempCompTab } from "./components/TempCompTab";
import { TitleBar } from "./components/TitleBar";
import { TrendAnalyticsTab } from "./components/TrendAnalyticsTab";
import { TrialCorrectionTab } from "./components/TrialCorrectionTab";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  MeasurementLog,
  MeasurementStage,
  TyrePreset,
  WheelId,
  WheelWorkbenchState,
  WorkbenchState,
} from "./types/telemetry";

type TabId = "ideal" | "trial" | "temp" | "omi" | "history" | "trend";

interface ToastItem {
  id: number;
  type: "success" | "error" | "info";
  message: string;
}

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

const FALLBACK_PRESETS: TyrePreset[] = [
  {
    id: "pirelli_gt3_dhf",
    name: "Pirelli P Zero DHF (GT3 光头胎)",
    category: "Slick",
    hotTargetBar: 1.85,
    hotMinBar: 1.8,
    hotMaxBar: 1.88,
    coldRefBar: 1.44,
    tempMinC: 80,
    tempMaxC: 100,
    kFactor: 0.0065,
    isBuiltin: true,
    notes: "GT3 FIA/SRO 标准赛用光头胎，工作窗口窄，需精确控制热胎压在 1.80–1.88 bar。",
  },
  {
    id: "michelin_cup2_r",
    name: "Michelin Pilot Sport Cup 2 R",
    category: "Track Day",
    hotTargetBar: 2.08,
    hotMinBar: 2.0,
    hotMaxBar: 2.15,
    coldRefBar: 1.7,
    tempMinC: 75,
    tempMaxC: 95,
    kFactor: 0.0075,
    isBuiltin: true,
    notes: "高抓地力赛道日及单圈冲刺半热熔胎。",
  },
];

function createDefaultWheel(
  coldBar: number,
  hotTargetBar: number
): WheelWorkbenchState {
  return {
    coldBar,
    hotTargetBar,
    hotPredictedBar: hotTargetBar,
    hotActualBar: hotTargetBar,
    tempI: 88,
    tempM: 84,
    tempO: 80,
  };
}

function createDefaultWorkbench(preset: TyrePreset): WorkbenchState {
  return {
    presetId: preset.id,
    atmPressureBar: 1.013,
    trackName: "上海国际赛车场",
    tyreSetCode: "SET-01",
    calcDirection: "HotToCold",
    ambientTempC: 25,
    trackTempC: 36,
    baseAmbientTempC: 22,
    targetAmbientTempC: 28,
    tempCompKFactor: preset.kFactor,
    coldTempC: 25,
    hotTempC: 85,
    selectedWheel: "fl",
    wheels: {
      fl: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar),
      fr: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar),
      rl: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar),
      rr: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar),
    },
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function localIdealGasFallback(input: IdealGasInput): IdealGasOutput {
  const coldK = Math.max(input.coldTempC + 273.15, 1.0);
  const hotK = Math.max(input.hotTempC + 273.15, 1.0);
  const coldPressureBar =
    input.direction === "HotToCold"
      ? (input.inputPressureBar + input.atmPressureBar) * (coldK / hotK) -
        input.atmPressureBar
      : input.inputPressureBar;
  const hotPressureBar =
    input.direction === "ColdToHot"
      ? (input.inputPressureBar + input.atmPressureBar) * (hotK / coldK) -
        input.atmPressureBar
      : input.inputPressureBar;
  return {
    coldPressureBar,
    hotPressureBar,
    deltaPBar: hotPressureBar - coldPressureBar,
    warnings: [],
  };
}

const NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "ideal",
    label: "四轮遥测换算",
    shortDesc: "Ideal Gas",
    icon: Gauge,
  },
  {
    id: "trial",
    label: "试跑迭代修正",
    shortDesc: "Trial Run",
    icon: Sliders,
  },
  {
    id: "temp",
    label: "气温变化补偿",
    shortDesc: "Temp Comp",
    icon: ThermometerSun,
  },
  {
    id: "omi",
    label: "O-M-I 胎温诊断",
    shortDesc: "Pyrometer",
    icon: Flame,
  },
  {
    id: "history",
    label: "遥测历史数据库",
    shortDesc: "Telemetry DB",
    icon: History,
  },
  {
    id: "trend",
    label: "趋势分析图表",
    shortDesc: "Analytics",
    icon: Activity,
  },
];

export function App() {
  const [presets, setPresets] = useState<TyrePreset[]>(FALLBACK_PRESETS);
  const [workbench, setWorkbench] = useState<WorkbenchState>(() =>
    createDefaultWorkbench(FALLBACK_PRESETS[0])
  );
  const [activeTab, setActiveTab] = useState<TabId>("ideal");
  const [hydrated, setHydrated] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Modals
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [recordInitialStage, setRecordInitialStage] =
    useState<MeasurementStage>("COLD_SET");
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef(1);

  const notify = useCallback(
    (type: "success" | "error" | "info", message: string) => {
      const id = toastSeqRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const activePreset = useMemo<TyrePreset>(() => {
    return (
      presets.find((p) => p.id === workbench.presetId) ??
      presets[0] ??
      FALLBACK_PRESETS[0]
    );
  }, [presets, workbench.presetId]);

  const recalculateIdealState = useCallback(
    async (state: WorkbenchState): Promise<WorkbenchState> => {
      const inputs: FourWheelValues<IdealGasInput> = {
        fl: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.fl.hotTargetBar
              : state.wheels.fl.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
        fr: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.fr.hotTargetBar
              : state.wheels.fr.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
        rl: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.rl.hotTargetBar
              : state.wheels.rl.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
        rr: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.rr.hotTargetBar
              : state.wheels.rr.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
      };

      let out: FourWheelValues<IdealGasOutput>;
      try {
        out = await calcFourWheelIdealGas(inputs);
      } catch {
        out = {
          fl: localIdealGasFallback(inputs.fl),
          fr: localIdealGasFallback(inputs.fr),
          rl: localIdealGasFallback(inputs.rl),
          rr: localIdealGasFallback(inputs.rr),
        };
      }

      const nextWheels = { ...state.wheels };
      for (const w of WHEEL_IDS) {
        nextWheels[w] = {
          ...state.wheels[w],
          coldBar:
            state.calcDirection === "HotToCold"
              ? round2(out[w].coldPressureBar)
              : state.wheels[w].coldBar,
          hotPredictedBar: round2(out[w].hotPressureBar),
        };
      }
      return { ...state, wheels: nextWheels };
    },
    []
  );

  // Initial load from Tauri backend (with graceful preview fallback)
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      const [presetsRes, stateRes] = await Promise.allSettled([
        listTyrePresets(),
        loadWorkbenchState(),
      ]);
      if (cancelled) return;

      const loadedPresets =
        presetsRes.status === "fulfilled" && presetsRes.value.length > 0
          ? presetsRes.value
          : FALLBACK_PRESETS;
      setPresets(loadedPresets);

      const initialState =
        stateRes.status === "fulfilled"
          ? stateRes.value
          : createDefaultWorkbench(loadedPresets[0]);

      const synced = await recalculateIdealState(initialState);
      if (cancelled) return;
      setWorkbench(synced);
      setHydrated(true);
    };
    init();
    return () => {
      cancelled = true;
    };
  }, [recalculateIdealState]);

  // Debounced auto-save workbench state (~400ms)
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      saveWorkbenchState(workbench).catch(() => {
        // Ignore in pure browser preview without Tauri backend
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [workbench, hydrated]);

  const handleSelectPreset = useCallback(
    async (presetId: string) => {
      const found = presets.find((p) => p.id === presetId);
      if (!found) return;

      const updated: WorkbenchState = {
        ...workbench,
        presetId: found.id,
        tempCompKFactor: found.kFactor,
        wheels: {
          fl: { ...workbench.wheels.fl, hotTargetBar: found.hotTargetBar },
          fr: { ...workbench.wheels.fr, hotTargetBar: found.hotTargetBar },
          rl: { ...workbench.wheels.rl, hotTargetBar: found.hotTargetBar },
          rr: { ...workbench.wheels.rr, hotTargetBar: found.hotTargetBar },
        },
      };

      const synced = await recalculateIdealState(updated);
      setWorkbench(synced);
      notify(
        "info",
        `已切换配方至 ${found.name}（目标热压 ${found.hotTargetBar.toFixed(2)} bar）`
      );
    },
    [presets, workbench, recalculateIdealState, notify]
  );

  const handleChangeAtmPressure = useCallback(
    async (atmBar: number) => {
      const next: WorkbenchState = { ...workbench, atmPressureBar: atmBar };
      const synced = await recalculateIdealState(next);
      setWorkbench(synced);
    },
    [workbench, recalculateIdealState]
  );

  const handleCopySetupSheet = useCallback(async () => {
    const lines = [
      `[PITWALL PRO 调校单]`,
      `赛道: ${workbench.trackName || "-"} | 胎套: ${workbench.tyreSetCode || "-"} | 配方: ${activePreset.name}`,
      `大气压 P_atm: ${workbench.atmPressureBar.toFixed(3)} bar | 环境: ${workbench.ambientTempC.toFixed(1)} °C | 赛道: ${workbench.trackTempC.toFixed(1)} °C`,
      `冷态基准温: ${workbench.coldTempC.toFixed(0)} °C | 预计热态内气温: ${workbench.hotTempC.toFixed(0)} °C`,
      `------------------------------------------------------------`,
      ...WHEEL_IDS.map((w) => {
        const st = workbench.wheels[w];
        return `${w.toUpperCase()} | 冷: ${st.coldBar.toFixed(2)} bar | 目标热: ${st.hotTargetBar.toFixed(2)} bar | 预测热: ${st.hotPredictedBar.toFixed(2)} bar | 实测热: ${st.hotActualBar.toFixed(2)} bar | O/M/I: ${st.tempO.toFixed(0)}/${st.tempM.toFixed(0)}/${st.tempI.toFixed(0)} °C`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("success", "已复制四轮 bar / °C 调校单到剪贴板");
    } catch {
      notify("error", "剪贴板写入失败，请检查系统权限");
    }
  }, [workbench, activePreset.name, notify]);

  const handleImportToTrial = useCallback(() => {
    setWorkbench((prev) => ({
      ...prev,
      wheels: {
        fl: { ...prev.wheels.fl, hotActualBar: round2(prev.wheels.fl.hotPredictedBar) },
        fr: { ...prev.wheels.fr, hotActualBar: round2(prev.wheels.fr.hotPredictedBar) },
        rl: { ...prev.wheels.rl, hotActualBar: round2(prev.wheels.rl.hotPredictedBar) },
        rr: { ...prev.wheels.rr, hotActualBar: round2(prev.wheels.rr.hotPredictedBar) },
      },
    }));
    setActiveTab("trial");
    notify("info", "已导入当前冷压与目标热压至试跑迭代修正");
  }, [notify]);

  const handleApplyProportionalCold = useCallback(
    async (newColdBars: FourWheelValues<number>) => {
      const updated: WorkbenchState = {
        ...workbench,
        wheels: {
          fl: { ...workbench.wheels.fl, coldBar: newColdBars.fl },
          fr: { ...workbench.wheels.fr, coldBar: newColdBars.fr },
          rl: { ...workbench.wheels.rl, coldBar: newColdBars.rl },
          rr: { ...workbench.wheels.rr, coldBar: newColdBars.rr },
        },
      };
      const synced = await recalculateIdealState(updated);
      setWorkbench(synced);
      notify("success", "已将精确比例新冷胎压应用至主工作台");
    },
    [workbench, recalculateIdealState, notify]
  );

  const handleApplyTempCompToWorkbench = useCallback(
    async (
      adjustedColdBars: FourWheelValues<number>,
      targetAmbientTempC: number
    ) => {
      const updated: WorkbenchState = {
        ...workbench,
        ambientTempC: targetAmbientTempC,
        wheels: {
          fl: { ...workbench.wheels.fl, coldBar: adjustedColdBars.fl },
          fr: { ...workbench.wheels.fr, coldBar: adjustedColdBars.fr },
          rl: { ...workbench.wheels.rl, coldBar: adjustedColdBars.rl },
          rr: { ...workbench.wheels.rr, coldBar: adjustedColdBars.rr },
        },
      };
      const synced = await recalculateIdealState(updated);
      setWorkbench(synced);
      notify(
        "success",
        `已按 ${targetAmbientTempC.toFixed(1)} °C 补偿后冷胎压回写至主工作台`
      );
    },
    [workbench, recalculateIdealState, notify]
  );

  const handleBackfillLog = useCallback(
    async (log: MeasurementLog) => {
      const restored: WorkbenchState = {
        ...workbench,
        atmPressureBar: log.atmPressureBar,
        ambientTempC: log.ambientTempC,
        trackTempC: log.trackTempC,
        trackName: log.trackName,
        tyreSetCode: log.tyreSetCode,
        wheels: {
          fl: {
            ...workbench.wheels.fl,
            coldBar: round2(log.fl.coldBar),
            hotTargetBar: round2(log.fl.hotTargetBar),
            hotActualBar: round2(log.fl.hotActualBar ?? log.fl.hotTargetBar),
            tempI: log.fl.tempI ?? workbench.wheels.fl.tempI,
            tempM: log.fl.tempM ?? workbench.wheels.fl.tempM,
            tempO: log.fl.tempO ?? workbench.wheels.fl.tempO,
          },
          fr: {
            ...workbench.wheels.fr,
            coldBar: round2(log.fr.coldBar),
            hotTargetBar: round2(log.fr.hotTargetBar),
            hotActualBar: round2(log.fr.hotActualBar ?? log.fr.hotTargetBar),
            tempI: log.fr.tempI ?? workbench.wheels.fr.tempI,
            tempM: log.fr.tempM ?? workbench.wheels.fr.tempM,
            tempO: log.fr.tempO ?? workbench.wheels.fr.tempO,
          },
          rl: {
            ...workbench.wheels.rl,
            coldBar: round2(log.rl.coldBar),
            hotTargetBar: round2(log.rl.hotTargetBar),
            hotActualBar: round2(log.rl.hotActualBar ?? log.rl.hotTargetBar),
            tempI: log.rl.tempI ?? workbench.wheels.rl.tempI,
            tempM: log.rl.tempM ?? workbench.wheels.rl.tempM,
            tempO: log.rl.tempO ?? workbench.wheels.rl.tempO,
          },
          rr: {
            ...workbench.wheels.rr,
            coldBar: round2(log.rr.coldBar),
            hotTargetBar: round2(log.rr.hotTargetBar),
            hotActualBar: round2(log.rr.hotActualBar ?? log.rr.hotTargetBar),
            tempI: log.rr.tempI ?? workbench.wheels.rr.tempI,
            tempM: log.rr.tempM ?? workbench.wheels.rr.tempM,
            tempO: log.rr.tempO ?? workbench.wheels.rr.tempO,
          },
        },
      };

      const synced = await recalculateIdealState(restored);
      setWorkbench(synced);
      setActiveTab("ideal");
      notify(
        "success",
        `已回填 ${log.sessionName} (${log.logDate} ${log.logTime}) 遥测记录至工作台`
      );
    },
    [workbench, recalculateIdealState, notify]
  );

  const handlePresetsUpdated = useCallback(
    async (updatedPresets: TyrePreset[], selectPresetId?: string) => {
      setPresets(updatedPresets);
      const targetId =
        selectPresetId ??
        (updatedPresets.some((p) => p.id === workbench.presetId)
          ? workbench.presetId
          : updatedPresets[0]?.id);
      if (targetId) {
        const target = updatedPresets.find((p) => p.id === targetId);
        if (target) {
          const next: WorkbenchState = {
            ...workbench,
            presetId: target.id,
            tempCompKFactor: target.kFactor,
            wheels: {
              fl: { ...workbench.wheels.fl, hotTargetBar: target.hotTargetBar },
              fr: { ...workbench.wheels.fr, hotTargetBar: target.hotTargetBar },
              rl: { ...workbench.wheels.rl, hotTargetBar: target.hotTargetBar },
              rr: { ...workbench.wheels.rr, hotTargetBar: target.hotTargetBar },
            },
          };
          const synced = await recalculateIdealState(next);
          setWorkbench(synced);
        }
      }
    },
    [workbench, recalculateIdealState]
  );

  const handleRecordSaved = useCallback(
    (saved: MeasurementLog) => {
      setRefreshTick((t) => t + 1);
      setWorkbench((prev) => ({
        ...prev,
        trackName: saved.trackName || prev.trackName,
        tyreSetCode: saved.tyreSetCode || prev.tyreSetCode,
        ambientTempC: saved.ambientTempC,
        trackTempC: saved.trackTempC,
        atmPressureBar: saved.atmPressureBar,
      }));
      setRecordModalOpen(false);
    },
    []
  );

  const handleDataChanged = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#090C10] text-slate-100 overflow-hidden">
      {/* Top Custom Frameless TitleBar */}
      <TitleBar
        presets={presets}
        activePresetId={activePreset.id}
        atmPressureBar={workbench.atmPressureBar}
        onSelectPreset={handleSelectPreset}
        onChangeAtmPressure={handleChangeAtmPressure}
        onOpenPresetManager={() => setPresetModalOpen(true)}
        onOpenRecordModal={() => {
          setRecordInitialStage("COLD_SET");
          setRecordModalOpen(true);
        }}
        onOpenReportModal={() => setReportModalOpen(true)}
        onCopySetupSheet={handleCopySetupSheet}
      />

      {/* Main Shell: Compact Left Sidebar + Engineering Canvas */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Navigation Sidebar */}
        <aside className="w-[188px] shrink-0 bg-[#0B0F15] border-r border-[#1F2937] flex flex-col justify-between p-2.5 select-none">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left transition-all border ${
                    isActive
                      ? "bg-amber-500/15 border-amber-500/50 text-amber-400 shadow-[inset_3px_0_0_#F59E0B]"
                      : "bg-transparent border-transparent hover:bg-[#121721] hover:border-[#1F2937] text-slate-400 hover:text-slate-100"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? "text-amber-400" : "text-slate-500"
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      {item.label}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 truncate">
                      {item.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Compact Live Telemetry Status Card */}
          <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 uppercase">
              <span className="flex items-center gap-1">
                <Database className="w-3 h-3 text-cyan-400" />
                SESSION
              </span>
              <span className="text-emerald-400">LIVE</span>
            </div>

            <div className="space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-500">胎套</span>
                <span className="font-mono font-semibold text-amber-400 truncate">
                  {workbench.tyreSetCode || "-"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-500">赛道</span>
                <span className="text-slate-200 truncate max-w-[110px]">
                  {workbench.trackName || "-"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-500">气温/路温</span>
                <span className="font-mono tabular-nums text-cyan-300">
                  {workbench.ambientTempC.toFixed(0)}° /{" "}
                  {workbench.trackTempC.toFixed(0)}°C
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-slate-500">目标窗口</span>
                <span className="font-mono tabular-nums text-emerald-400">
                  {activePreset.hotMinBar.toFixed(2)}–
                  {activePreset.hotMaxBar.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Active Tab Viewport */}
        <main className="flex-1 min-w-0 overflow-y-auto telemetry-grid-bg p-4">
          {activeTab === "ideal" && (
            <IdealGasTab
              workbench={workbench}
              activePreset={activePreset}
              onUpdateWorkbench={setWorkbench}
              onImportToTrial={handleImportToTrial}
              onNotify={notify}
            />
          )}

          {activeTab === "trial" && (
            <TrialCorrectionTab
              workbench={workbench}
              onUpdateWorkbench={setWorkbench}
              onApplyProportionalCold={handleApplyProportionalCold}
              onOpenRecordHotModal={() => {
                setRecordInitialStage("HOT_PIT_IN");
                setRecordModalOpen(true);
              }}
            />
          )}

          {activeTab === "temp" && (
            <TempCompTab
              workbench={workbench}
              activePreset={activePreset}
              onUpdateWorkbench={setWorkbench}
              onApplyTempCompToWorkbench={handleApplyTempCompToWorkbench}
            />
          )}

          {activeTab === "omi" && (
            <OmiThermalTab
              workbench={workbench}
              activePreset={activePreset}
              onUpdateWorkbench={setWorkbench}
            />
          )}

          {activeTab === "history" && (
            <HistoryLogTab
              activeSetCode={workbench.tyreSetCode}
              activeTrackName={workbench.trackName}
              refreshTick={refreshTick}
              onBackfillLog={handleBackfillLog}
              onDataChanged={handleDataChanged}
              onNotify={notify}
            />
          )}

          {activeTab === "trend" && (
            <TrendAnalyticsTab
              activePreset={activePreset}
              activeSetCode={workbench.tyreSetCode}
              activeTrackName={workbench.trackName}
              refreshTick={refreshTick}
              onSelectSetCode={(setCode) =>
                setWorkbench((prev) => ({ ...prev, tyreSetCode: setCode }))
              }
              onDataChanged={handleDataChanged}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <RecordLogModal
        isOpen={recordModalOpen}
        initialStage={recordInitialStage}
        workbench={workbench}
        activePreset={activePreset}
        onClose={() => setRecordModalOpen(false)}
        onSaved={handleRecordSaved}
        onNotify={notify}
      />

      <PresetManagerModal
        isOpen={presetModalOpen}
        presets={presets}
        activePresetId={activePreset.id}
        onClose={() => setPresetModalOpen(false)}
        onPresetsUpdated={handlePresetsUpdated}
        onNotify={notify}
      />

      <ReportExportModal
        isOpen={reportModalOpen}
        activeSetCode={workbench.tyreSetCode}
        activeTrackName={workbench.trackName}
        ambientTempC={workbench.ambientTempC}
        onClose={() => setReportModalOpen(false)}
        onNotify={notify}
      />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border shadow-xl text-xs backdrop-blur-sm ${
                toast.type === "success"
                  ? "bg-[#0E1915]/95 border-emerald-500/50 text-emerald-200"
                  : toast.type === "error"
                    ? "bg-[#1C1012]/95 border-red-500/50 text-red-200"
                    : "bg-[#121721]/95 border-cyan-500/50 text-cyan-100"
              }`}
            >
              {toast.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : toast.type === "error" ? (
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              ) : (
                <Info className="w-4 h-4 text-cyan-400 shrink-0" />
              )}
              <span className="flex-1 leading-snug">{toast.message}</span>
              <button
                type="button"
                onClick={() =>
                  setToasts((prev) => prev.filter((t) => t.id !== toast.id))
                }
                className="text-slate-400 hover:text-slate-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
