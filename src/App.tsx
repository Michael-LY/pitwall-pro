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
import {
  detectInitialLocale,
  formatMessage,
  I18nProvider,
  normalizeLocale,
  TRANSLATIONS,
  useI18n,
} from "./i18n";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  LocaleCode,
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

const VALID_LOCALES: ReadonlyArray<LocaleCode> = [
  "zh-CN",
  "en-US",
  "ja-JP",
  "de-DE",
];

function isValidLocale(raw?: string | null): raw is LocaleCode {
  return !!raw && (VALID_LOCALES as ReadonlyArray<string>).includes(raw);
}

const FALLBACK_PRESETS: TyrePreset[] = [
  {
    id: "pirelli_gt3_dhf",
    name: "Pirelli P Zero DHF",
    category: "Slick",
    hotTargetBar: 1.85,
    hotMinBar: 1.8,
    hotMaxBar: 1.88,
    coldRefBar: 1.44,
    tempMinC: 80,
    tempMaxC: 100,
    kFactor: 0.0065,
    isBuiltin: true,
    notes: "GT3 FIA/SRO standard slick; narrow hot window 1.80-1.88 bar.",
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
    notes: "High-grip track day and time-attack semi-slick.",
  },
];

function createDefaultWheel(
  coldBar: number,
  hotTargetBar: number,
  hotTempC = 85,
  kFactor = 0.0065
): WheelWorkbenchState {
  return {
    coldBar,
    hotTargetBar,
    hotPredictedBar: hotTargetBar,
    hotActualBar: hotTargetBar,
    hotTempC,
    kFactor,
    tempI: 88,
    tempM: 84,
    tempO: 80,
  };
}

function createDefaultWorkbench(
  preset: TyrePreset,
  locale: LocaleCode
): WorkbenchState {
  return {
    locale,
    presetId: preset.id,
    atmPressureBar: 1.013,
    trackName: TRANSLATIONS[locale].common.defaultTrackName,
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
      fl: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar, 85, preset.kFactor),
      fr: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar, 85, preset.kFactor),
      rl: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar, 85, preset.kFactor),
      rr: createDefaultWheel(preset.coldRefBar, preset.hotTargetBar, 85, preset.kFactor),
    },
  };
}

function normalizeWorkbenchWheels(state: WorkbenchState): WorkbenchState {
  const fallbackHotTemp =
    typeof state.hotTempC === "number" && Number.isFinite(state.hotTempC)
      ? state.hotTempC
      : 85;
  const fallbackKFactor =
    typeof state.tempCompKFactor === "number" &&
    Number.isFinite(state.tempCompKFactor)
      ? state.tempCompKFactor
      : 0.0065;
  const wheels = { ...state.wheels };
  for (const w of WHEEL_IDS) {
    const cur = state.wheels[w];
    wheels[w] = {
      ...cur,
      hotTempC:
        typeof cur.hotTempC === "number" && Number.isFinite(cur.hotTempC)
          ? cur.hotTempC
          : fallbackHotTemp,
      kFactor:
        typeof cur.kFactor === "number" && Number.isFinite(cur.kFactor)
          ? cur.kFactor
          : fallbackKFactor,
    };
  }
  return {
    ...state,
    hotTempC: fallbackHotTemp,
    tempCompKFactor: fallbackKFactor,
    wheels,
  };
}

function applyPresetToWheels(
  wheels: FourWheelValues<WheelWorkbenchState>,
  preset: TyrePreset
): FourWheelValues<WheelWorkbenchState> {
  const midTemp = Math.round((preset.tempMinC + preset.tempMaxC) / 2);
  const minValid = preset.tempMinC - 15;
  const maxValid = preset.tempMaxC + 15;
  const nextWheels = { ...wheels };
  for (const w of WHEEL_IDS) {
    const cur = wheels[w];
    const nextHotTemp =
      cur.hotTempC < minValid || cur.hotTempC > maxValid
        ? midTemp
        : cur.hotTempC;
    nextWheels[w] = {
      ...cur,
      hotTargetBar: preset.hotTargetBar,
      kFactor: preset.kFactor,
      hotTempC: nextHotTemp,
    };
  }
  return nextWheels;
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
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "ideal", icon: Gauge },
  { id: "trial", icon: Sliders },
  { id: "temp", icon: ThermometerSun },
  { id: "omi", icon: Flame },
  { id: "history", icon: History },
  { id: "trend", icon: Activity },
];

interface PitWallShellProps {
  userSwitchedLocaleRef: React.MutableRefObject<boolean>;
  localeRef: React.MutableRefObject<LocaleCode>;
  onSyncLocaleFromBackend: (backendLocale?: string | null) => void;
  registerLocaleChangeHandler: (fn: (next: LocaleCode) => void) => void;
}

function PitWallShell({
  userSwitchedLocaleRef,
  localeRef,
  onSyncLocaleFromBackend,
  registerLocaleChangeHandler,
}: PitWallShellProps) {
  const { locale, dict, locales, fmt, presetName } = useI18n();
  const [presets, setPresets] = useState<TyrePreset[]>(FALLBACK_PRESETS);
  const [workbench, setWorkbench] = useState<WorkbenchState>(() =>
    createDefaultWorkbench(FALLBACK_PRESETS[0], locale)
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

  useEffect(() => {
    registerLocaleChangeHandler((next: LocaleCode) => {
      setWorkbench((prev) =>
        prev.locale === next ? prev : { ...prev, locale: next }
      );
      const meta = locales.find((l) => l.code === next);
      notify(
        "info",
        formatMessage(TRANSLATIONS[next].toasts.localeSwitched, {
          label: meta?.nativeLabel ?? next,
        })
      );
    });
  }, [registerLocaleChangeHandler, locales, notify]);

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
          hotTempC: state.wheels.fl.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
        fr: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.fr.hotTargetBar
              : state.wheels.fr.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.wheels.fr.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
        rl: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.rl.hotTargetBar
              : state.wheels.rl.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.wheels.rl.hotTempC,
          atmPressureBar: state.atmPressureBar,
        },
        rr: {
          direction: state.calcDirection,
          inputPressureBar:
            state.calcDirection === "HotToCold"
              ? state.wheels.rr.hotTargetBar
              : state.wheels.rr.coldBar,
          coldTempC: state.coldTempC,
          hotTempC: state.wheels.rr.hotTempC,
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

      let initialState: WorkbenchState;
      if (stateRes.status === "fulfilled") {
        initialState = normalizeWorkbenchWheels(stateRes.value);
        if (!userSwitchedLocaleRef.current && isValidLocale(initialState.locale)) {
          onSyncLocaleFromBackend(initialState.locale);
        } else {
          initialState = { ...initialState, locale: localeRef.current };
        }
      } else {
        initialState = createDefaultWorkbench(loadedPresets[0], localeRef.current);
      }

      const synced = await recalculateIdealState(initialState);
      if (cancelled) return;
      if (userSwitchedLocaleRef.current) {
        synced.locale = localeRef.current;
      }
      setWorkbench(synced);
      setHydrated(true);
    };
    init();
    return () => {
      cancelled = true;
    };
  }, [
    recalculateIdealState,
    userSwitchedLocaleRef,
    localeRef,
    onSyncLocaleFromBackend,
  ]);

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
        calcDirection: "HotToCold",
        tempCompKFactor: found.kFactor,
        wheels: applyPresetToWheels(workbench.wheels, found),
      };

      const synced = await recalculateIdealState(updated);
      setWorkbench(synced);
      notify(
        "info",
        fmt(dict.toasts.presetSwitched, {
          name: presetName(found),
          target: found.hotTargetBar.toFixed(2),
        })
      );
    },
    [presets, workbench, recalculateIdealState, notify, fmt, dict, presetName]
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
      dict.setupSheet.header,
      fmt(dict.setupSheet.metaLine, {
        track: workbench.trackName || "-",
        setCode: workbench.tyreSetCode || "-",
        preset: presetName(activePreset),
      }),
      fmt(dict.setupSheet.envLine, {
        atm: workbench.atmPressureBar.toFixed(3),
        ambient: workbench.ambientTempC.toFixed(1),
        trackTemp: workbench.trackTempC.toFixed(1),
      }),
      fmt(dict.setupSheet.gasTempLine, {
        coldTemp: workbench.coldTempC.toFixed(0),
        hotTemp: workbench.hotTempC.toFixed(0),
      }),
      `------------------------------------------------------------`,
      ...WHEEL_IDS.map((w) => {
        const st = workbench.wheels[w];
        return fmt(dict.setupSheet.wheelLine, {
          code: dict.common.wheels[w].code,
          cold: st.coldBar.toFixed(2),
          hotTarget: st.hotTargetBar.toFixed(2),
          hotPredicted: st.hotPredictedBar.toFixed(2),
          hotActual: st.hotActualBar.toFixed(2),
          hotTemp: st.hotTempC.toFixed(0),
          kFactor: st.kFactor.toFixed(4),
          tempO: st.tempO.toFixed(0),
          tempM: st.tempM.toFixed(0),
          tempI: st.tempI.toFixed(0),
        });
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("success", dict.toasts.setupSheetCopied);
    } catch {
      notify("error", dict.toasts.clipboardFailed);
    }
  }, [workbench, activePreset, notify, dict, fmt, presetName]);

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
    notify("info", dict.toasts.importedToTrial);
  }, [notify, dict]);

  const handleApplyProportionalCold = useCallback(
    async (newColdBars: FourWheelValues<number>) => {
      const updated: WorkbenchState = {
        ...workbench,
        calcDirection: "ColdToHot",
        wheels: {
          fl: { ...workbench.wheels.fl, coldBar: round2(newColdBars.fl) },
          fr: { ...workbench.wheels.fr, coldBar: round2(newColdBars.fr) },
          rl: { ...workbench.wheels.rl, coldBar: round2(newColdBars.rl) },
          rr: { ...workbench.wheels.rr, coldBar: round2(newColdBars.rr) },
        },
      };
      const synced = await recalculateIdealState(updated);
      setWorkbench(synced);
      notify("success", dict.toasts.appliedProportionalCold);
    },
    [workbench, recalculateIdealState, notify, dict]
  );

  const handleApplyTempCompToWorkbench = useCallback(
    async (
      adjustedColdBars: FourWheelValues<number>,
      targetAmbientTempC: number
    ) => {
      const updated: WorkbenchState = {
        ...workbench,
        calcDirection: "ColdToHot",
        ambientTempC: targetAmbientTempC,
        wheels: {
          fl: { ...workbench.wheels.fl, coldBar: round2(adjustedColdBars.fl) },
          fr: { ...workbench.wheels.fr, coldBar: round2(adjustedColdBars.fr) },
          rl: { ...workbench.wheels.rl, coldBar: round2(adjustedColdBars.rl) },
          rr: { ...workbench.wheels.rr, coldBar: round2(adjustedColdBars.rr) },
        },
      };
      const synced = await recalculateIdealState(updated);
      setWorkbench(synced);
      notify(
        "success",
        fmt(dict.toasts.appliedTempComp, {
          temp: targetAmbientTempC.toFixed(1),
        })
      );
    },
    [workbench, recalculateIdealState, notify, fmt, dict]
  );

  const handleBackfillLog = useCallback(
    async (log: MeasurementLog) => {
      const matchedPreset = log.tyreCompound
        ? presets.find((p) => p.name === log.tyreCompound)
        : undefined;
      const restored: WorkbenchState = {
        ...workbench,
        presetId: matchedPreset ? matchedPreset.id : workbench.presetId,
        calcDirection: "ColdToHot",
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
        fmt(dict.toasts.backfilledLog, {
          session: log.sessionName,
          date: log.logDate,
          time: log.logTime,
        })
      );
    },
    [presets, workbench, recalculateIdealState, notify, fmt, dict]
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
          const prevPreset = presets.find((p) => p.id === workbench.presetId);
          const shouldSwitchToHotToCold =
            targetId !== workbench.presetId ||
            !prevPreset ||
            Math.abs(target.hotTargetBar - prevPreset.hotTargetBar) > 0.0005;

          const next: WorkbenchState = shouldSwitchToHotToCold
            ? {
                ...workbench,
                presetId: target.id,
                calcDirection: "HotToCold",
                tempCompKFactor: target.kFactor,
                wheels: applyPresetToWheels(workbench.wheels, target),
              }
            : {
                ...workbench,
                presetId: target.id,
                tempCompKFactor: target.kFactor,
              };
          const synced = await recalculateIdealState(next);
          setWorkbench(synced);
        }
      }
    },
    [presets, workbench, recalculateIdealState]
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
        <aside className="w-[200px] shrink-0 bg-[#0B0F15] border-r border-[#1F2937] flex flex-col justify-between gap-3 p-2 select-none overflow-y-auto">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const tabCopy = dict.nav.tabs[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left transition-all border ${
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
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold leading-snug break-words">
                      {tabCopy.label}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 leading-tight break-words">
                      {tabCopy.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Compact Live Telemetry Status Card */}
          <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-2.5 space-y-2 shrink-0">
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 uppercase">
              <span className="flex items-center gap-1 whitespace-nowrap">
                <Database className="w-3 h-3 text-cyan-400 shrink-0" />
                {dict.nav.sessionCard.sessionLabel}
              </span>
              <span className="text-emerald-400 whitespace-nowrap">
                {dict.nav.sessionCard.liveBadge}
              </span>
            </div>

            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-slate-500 shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.tyreSet}
                </span>
                <span className="font-mono font-semibold text-amber-400 text-right break-all min-w-0">
                  {workbench.tyreSetCode || "-"}
                </span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-slate-500 shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.track}
                </span>
                <span className="text-slate-200 text-right break-words min-w-0 leading-snug">
                  {workbench.trackName || "-"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.ambTrackTemp}
                </span>
                <span className="font-mono tabular-nums text-cyan-300 whitespace-nowrap">
                  {workbench.ambientTempC.toFixed(0)}° /{" "}
                  {workbench.trackTempC.toFixed(0)}°C
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.targetWindow}
                </span>
                <span className="font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                  {activePreset.hotMinBar.toFixed(2)}–
                  {activePreset.hotMaxBar.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Active Tab Viewport */}
        <main className="flex-1 min-w-0 overflow-y-auto telemetry-grid-bg p-3">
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
              onNotify={notify}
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
                aria-label={dict.common.actions.close}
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

export function App() {
  const [locale, setLocale] = useState<LocaleCode>(() => detectInitialLocale());
  const userSwitchedLocaleRef = useRef(false);
  const localeRef = useRef<LocaleCode>(locale);
  const localeChangeHandlerRef = useRef<((next: LocaleCode) => void) | null>(
    null
  );

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  const handleLocaleChange = useCallback((next: LocaleCode) => {
    const normalized = normalizeLocale(next);
    userSwitchedLocaleRef.current = true;
    localeRef.current = normalized;
    setLocale(normalized);
    localeChangeHandlerRef.current?.(normalized);
  }, []);

  const syncLocaleFromBackend = useCallback((backendLocale?: string | null) => {
    if (userSwitchedLocaleRef.current || !isValidLocale(backendLocale)) {
      return;
    }
    localeRef.current = backendLocale;
    setLocale(backendLocale);
  }, []);

  const registerLocaleChangeHandler = useCallback(
    (fn: (next: LocaleCode) => void) => {
      localeChangeHandlerRef.current = fn;
    },
    []
  );

  return (
    <I18nProvider locale={locale} onLocaleChange={handleLocaleChange}>
      <PitWallShell
        userSwitchedLocaleRef={userSwitchedLocaleRef}
        localeRef={localeRef}
        onSyncLocaleFromBackend={syncLocaleFromBackend}
        registerLocaleChangeHandler={registerLocaleChangeHandler}
      />
    </I18nProvider>
  );
}

export default App;
