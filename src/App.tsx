import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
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
  isTauriRuntime,
  listTyrePresets,
  loadWorkbenchState,
  saveWorkbenchState,
} from "./api/tauri";
import { APP_VERSION, AppInfoModal } from "./components/AppInfoModal";
import { IdealGasTab } from "./components/IdealGasTab";
import { ManualTab } from "./components/ManualTab";
import { OmiThermalTab } from "./components/OmiThermalTab";
import { QuantizedLineField } from "./components/QuantizedLineField";
import { ShortcutsHelpModal } from "./components/ShortcutsHelpModal";
import { TempCompTab } from "./components/TempCompTab";
import { TitleBar } from "./components/TitleBar";
import { TrialCorrectionTab } from "./components/TrialCorrectionTab";
import { usePitwallShortcuts } from "./hooks/usePitwallShortcuts";
import { useTheme } from "./hooks/useTheme";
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
  SetupSnapshot,
  TyrePreset,
  WheelId,
  WheelWorkbenchState,
  WorkbenchState,
} from "./types/telemetry";

type TabId =
  | "ideal"
  | "trial"
  | "temp"
  | "omi"
  | "history"
  | "trend"
  | "manual";

const HistoryLogTab = React.lazy(() =>
  import("./components/HistoryLogTab").then((m) => ({
    default: m.HistoryLogTab,
  }))
);
const TrendAnalyticsTab = React.lazy(() =>
  import("./components/TrendAnalyticsTab").then((m) => ({
    default: m.TrendAnalyticsTab,
  }))
);
const ReportExportModal = React.lazy(() =>
  import("./components/ReportExportModal").then((m) => ({
    default: m.ReportExportModal,
  }))
);
const PresetManagerModal = React.lazy(() =>
  import("./components/PresetManagerModal").then((m) => ({
    default: m.PresetManagerModal,
  }))
);
const RecordLogModal = React.lazy(() =>
  import("./components/RecordLogModal").then((m) => ({
    default: m.RecordLogModal,
  }))
);
const SetupSnapshotsModal = React.lazy(() =>
  import("./components/SetupSnapshotsModal").then((m) => ({
    default: m.SetupSnapshotsModal,
  }))
);

function PanelLoading({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="h-full min-h-[200px] w-full flex items-center justify-center gap-2.5 text-xs font-mono text-qlf-muted"
    >
      <span className="w-3.5 h-3.5 rounded-[1px] border-2 border-qlf-border-strong border-t-qlf-accent animate-spin shrink-0" />
      <span>{label}</span>
    </div>
  );
}

interface ToastItem {
  id: number;
  type: "success" | "error" | "info";
  message: string;
  key?: string;
}

interface NotifyOptions {
  key?: string;
  durationMs?: number;
}

const MAX_TOASTS = 2;
const TOAST_DURATION_MS = { info: 2400, success: 2400, error: 4500 } as const;

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

const SELECTABLE_INPUT_TYPES = new Set([
  "text",
  "number",
  "search",
  "tel",
  "url",
  "email",
  "password",
]);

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

interface ErrorBoundaryProps {
  fallbackTitle?: string;
  onReset?: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || String(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("UI ErrorBoundary caught an error:", error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: "" });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="h-full min-h-[240px] w-full flex items-center justify-center p-6 bg-qlf-paper text-qlf-ink"
        >
          <div className="max-w-md w-full rounded-[2px] bg-qlf-surface border border-qlf-alert border-l-[3px] p-5 space-y-3 shadow-qlf">
            <div className="flex items-center gap-2 text-qlf-alert-text font-semibold text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{this.props.fallbackTitle ?? "PitWall Pro — UI Error"}</span>
            </div>
            <p className="text-xs font-mono text-qlf-secondary break-words bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-2.5">
              {this.state.errorMessage || "Unexpected rendering error"}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReset}
                className="px-3 py-1.5 rounded-[2px] bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg text-xs font-bold transition-colors"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function finiteOr(val: unknown, fallback: number): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function normalizeWheelId(val: unknown): WheelId {
  return typeof val === "string" && (WHEEL_IDS as string[]).includes(val)
    ? (val as WheelId)
    : "fl";
}

function normalizeWorkbenchWheels(
  rawState: WorkbenchState,
  fallbackPreset: TyrePreset = FALLBACK_PRESETS[0]
): WorkbenchState {
  const raw = rawState as Partial<WorkbenchState>;
  const fallbackHotTemp = finiteOr(raw.hotTempC, 85);
  const fallbackKFactor = Math.min(
    0.012,
    Math.max(0.003, finiteOr(raw.tempCompKFactor, fallbackPreset.kFactor))
  );
  const rawWheels = (raw.wheels ?? {}) as Partial<
    FourWheelValues<Partial<WheelWorkbenchState>>
  >;
  const buildWheel = (w: WheelId): WheelWorkbenchState => {
    const cur = rawWheels[w] ?? {};
    const hotTargetBar = Math.min(
      5.0,
      Math.max(0.1, finiteOr(cur.hotTargetBar, fallbackPreset.hotTargetBar))
    );
    const coldBar = Math.min(
      5.0,
      Math.max(0.1, finiteOr(cur.coldBar, fallbackPreset.coldRefBar))
    );
    const plannedColdBar =
      typeof cur.plannedColdBar === "number" &&
      Number.isFinite(cur.plannedColdBar)
        ? Math.min(5.0, Math.max(0.1, cur.plannedColdBar))
        : null;
    return {
      coldBar,
      plannedColdBar,
      hotTargetBar,
      hotPredictedBar: Math.min(
        5.0,
        Math.max(0.1, finiteOr(cur.hotPredictedBar, hotTargetBar))
      ),
      hotActualBar: Math.min(
        5.0,
        Math.max(0.1, finiteOr(cur.hotActualBar, hotTargetBar))
      ),
      hotTempC: Math.min(
        160,
        Math.max(-10, finiteOr(cur.hotTempC, fallbackHotTemp))
      ),
      kFactor: Math.min(
        0.012,
        Math.max(0.003, finiteOr(cur.kFactor, fallbackKFactor))
      ),
      tempI: Math.min(180, Math.max(0, finiteOr(cur.tempI, 88))),
      tempM: Math.min(180, Math.max(0, finiteOr(cur.tempM, 84))),
      tempO: Math.min(180, Math.max(0, finiteOr(cur.tempO, 80))),
    };
  };

  return {
    ...rawState,
    presetId:
      typeof raw.presetId === "string" && raw.presetId.trim()
        ? raw.presetId
        : fallbackPreset.id,
    atmPressureBar: Math.min(
      1.2,
      Math.max(0.5, finiteOr(raw.atmPressureBar, 1.013))
    ),
    trackName: typeof raw.trackName === "string" ? raw.trackName : "",
    tyreSetCode: typeof raw.tyreSetCode === "string" ? raw.tyreSetCode : "SET-01",
    calcDirection:
      raw.calcDirection === "ColdToHot" ? "ColdToHot" : "HotToCold",
    ambientTempC: finiteOr(raw.ambientTempC, 25),
    plannedAmbientTempC:
      typeof raw.plannedAmbientTempC === "number" &&
      Number.isFinite(raw.plannedAmbientTempC)
        ? raw.plannedAmbientTempC
        : null,
    trackTempC: finiteOr(raw.trackTempC, 36),
    baseAmbientTempC: finiteOr(raw.baseAmbientTempC, 22),
    targetAmbientTempC: finiteOr(raw.targetAmbientTempC, 28),
    tempCompKFactor: fallbackKFactor,
    coldTempC: Math.min(120, Math.max(-20, finiteOr(raw.coldTempC, 25))),
    hotTempC: Math.min(160, Math.max(-10, fallbackHotTemp)),
    selectedWheel: normalizeWheelId(raw.selectedWheel),
    wheels: {
      fl: buildWheel("fl"),
      fr: buildWheel("fr"),
      rl: buildWheel("rl"),
      rr: buildWheel("rr"),
    },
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
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function formatTempInt(n: number): string {
  const rounded = Math.round(n);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function buildIdealInputs(state: WorkbenchState): FourWheelValues<IdealGasInput> {
  const build = (w: WheelId): IdealGasInput => ({
    direction: state.calcDirection,
    inputPressureBar:
      state.calcDirection === "HotToCold"
        ? state.wheels[w].hotTargetBar
        : state.wheels[w].coldBar,
    coldTempC: state.coldTempC,
    hotTempC: state.wheels[w].hotTempC,
    atmPressureBar: state.atmPressureBar,
  });
  return {
    fl: build("fl"),
    fr: build("fr"),
    rl: build("rl"),
    rr: build("rr"),
  };
}

function idealInputSig(state: WorkbenchState): string {
  return [
    state.calcDirection,
    state.coldTempC.toFixed(2),
    state.atmPressureBar.toFixed(3),
    ...WHEEL_IDS.map((w) => {
      const p =
        state.calcDirection === "HotToCold"
          ? state.wheels[w].hotTargetBar
          : state.wheels[w].coldBar;
      return `${p.toFixed(2)}@${state.wheels[w].hotTempC.toFixed(2)}`;
    }),
  ].join("|");
}

function applyIdealOutput(
  state: WorkbenchState,
  out: FourWheelValues<IdealGasOutput>
): WorkbenchState {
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
  { id: "manual", icon: BookOpen },
];

const TAB_ORDER: TabId[] = NAV_ITEMS.map((item) => item.id);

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
  const { theme, toggleTheme } = useTheme();
  const [presets, setPresets] = useState<TyrePreset[]>(FALLBACK_PRESETS);
  const [workbench, setWorkbenchRaw] = useState<WorkbenchState>(() =>
    createDefaultWorkbench(FALLBACK_PRESETS[0], locale)
  );
  const workbenchRef = useRef<WorkbenchState>(workbench);
  const recalcSeqRef = useRef(0);
  const dirtyRef = useRef(false);
  const lastSaveErrorRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const [activeTab, setActiveTab] = useState<TabId>("ideal");
  const [hydrated, setHydrated] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Modals
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [recordInitialStage, setRecordInitialStage] =
    useState<MeasurementStage>("COLD_SET");
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [infoModalOpen, setInfoModalOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastsRef = useRef<ToastItem[]>([]);
  const toastSeqRef = useRef(1);
  const toastTimersRef = useRef<Map<number, number>>(new Map());

  const setWorkbench = useCallback(
    (
      updater:
        | WorkbenchState
        | ((prev: WorkbenchState) => WorkbenchState)
    ) => {
      const prev = workbenchRef.current;
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (next !== prev) {
        workbenchRef.current = next;
        setWorkbenchRaw(next);
      }
    },
    []
  );

  useEffect(() => {
    workbenchRef.current = workbench;
  }, [workbench]);

  useEffect(() => {
    isMountedRef.current = true;
    const timers = toastTimersRef.current;
    return () => {
      isMountedRef.current = false;
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const clearToastTimer = useCallback((id: number) => {
    const timerId = toastTimersRef.current.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      toastTimersRef.current.delete(id);
    }
  }, []);

  const commitToasts = useCallback((next: ToastItem[]) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  const notify = useCallback(
    (
      type: ToastItem["type"],
      message: string,
      options?: NotifyOptions
    ) => {
      const id = toastSeqRef.current++;
      const key = options?.key;
      const durationMs =
        options?.durationMs ?? TOAST_DURATION_MS[type] ?? TOAST_DURATION_MS.info;
      const prev = toastsRef.current;
      const replaced = key ? prev.filter((t) => t.key === key) : [];
      for (const t of replaced) clearToastTimer(t.id);
      let next: ToastItem[] = [
        ...(key ? prev.filter((t) => t.key !== key) : prev),
        { id, type, message, key },
      ];
      if (next.length > MAX_TOASTS) {
        const evicted = next.slice(0, next.length - MAX_TOASTS);
        for (const t of evicted) clearToastTimer(t.id);
        next = next.slice(-MAX_TOASTS);
      }
      commitToasts(next);
      const timerId = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        commitToasts(toastsRef.current.filter((t) => t.id !== id));
      }, durationMs);
      toastTimersRef.current.set(id, timerId);
    },
    [clearToastTimer, commitToasts]
  );

  const dismissToast = useCallback(
    (id: number) => {
      clearToastTimer(id);
      commitToasts(toastsRef.current.filter((t) => t.id !== id));
    },
    [clearToastTimer, commitToasts]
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
        }),
        { key: "locale" }
      );
    });
  }, [registerLocaleChangeHandler, locales, notify, setWorkbench]);

  const activePreset = useMemo<TyrePreset>(() => {
    return (
      presets.find((p) => p.id === workbench.presetId) ??
      presets[0] ??
      FALLBACK_PRESETS[0]
    );
  }, [presets, workbench.presetId]);

  const commitWithIdealRecalc = useCallback(
    async (
      buildNext: (current: WorkbenchState) => WorkbenchState
    ): Promise<void> => {
      const base = buildNext(workbenchRef.current);
      const inputs = buildIdealInputs(base);
      const sig = idealInputSig(base);
      const fallbackOut: FourWheelValues<IdealGasOutput> = {
        fl: localIdealGasFallback(inputs.fl),
        fr: localIdealGasFallback(inputs.fr),
        rl: localIdealGasFallback(inputs.rl),
        rr: localIdealGasFallback(inputs.rr),
      };
      // Apply synchronously so rapid clicks/edits never drop increments or overwrite newer changes
      setWorkbench(applyIdealOutput(base, fallbackOut));

      const seq = ++recalcSeqRef.current;
      try {
        const out = await calcFourWheelIdealGas(inputs);
        if (!isMountedRef.current || seq !== recalcSeqRef.current) return;
        setWorkbench((prev) =>
          idealInputSig(prev) === sig ? applyIdealOutput(prev, out) : prev
        );
      } catch (err) {
        if (isTauriRuntime()) {
          console.error("calc_four_wheel_ideal_gas failed:", err);
        }
      }
    },
    [setWorkbench]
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

      if (isTauriRuntime()) {
        const toastDict = TRANSLATIONS[localeRef.current].toasts;
        if (presetsRes.status === "rejected") {
          console.error("list_tyre_presets failed:", presetsRes.reason);
          notify(
            "error",
            formatMessage(toastDict.loadPresetsFailed, {
              err: String(presetsRes.reason),
            })
          );
        }
        if (stateRes.status === "rejected") {
          console.error("load_workbench_state failed:", stateRes.reason);
          notify(
            "error",
            formatMessage(toastDict.loadWorkbenchFailed, {
              err: String(stateRes.reason),
            })
          );
        }
      }

      const loadedPresets =
        presetsRes.status === "fulfilled" && presetsRes.value.length > 0
          ? presetsRes.value
          : FALLBACK_PRESETS;
      setPresets(loadedPresets);

      let initialState: WorkbenchState;
      if (stateRes.status === "fulfilled") {
        initialState = normalizeWorkbenchWheels(stateRes.value, loadedPresets[0]);
        if (!userSwitchedLocaleRef.current && isValidLocale(initialState.locale)) {
          onSyncLocaleFromBackend(initialState.locale);
        } else {
          initialState = { ...initialState, locale: localeRef.current };
        }
      } else {
        initialState = createDefaultWorkbench(loadedPresets[0], localeRef.current);
      }

      const inputs = buildIdealInputs(initialState);
      let out: FourWheelValues<IdealGasOutput>;
      try {
        out = await calcFourWheelIdealGas(inputs);
      } catch (err) {
        if (isTauriRuntime()) {
          console.error("Initial calc_four_wheel_ideal_gas failed:", err);
        }
        out = {
          fl: localIdealGasFallback(inputs.fl),
          fr: localIdealGasFallback(inputs.fr),
          rl: localIdealGasFallback(inputs.rl),
          rr: localIdealGasFallback(inputs.rr),
        };
      }
      if (cancelled) return;
      const synced = applyIdealOutput(initialState, out);
      if (userSwitchedLocaleRef.current) {
        synced.locale = localeRef.current;
      }
      setWorkbench(synced);
      dirtyRef.current = false;
      setHydrated(true);
    };
    init();
    return () => {
      cancelled = true;
    };
  }, [
    userSwitchedLocaleRef,
    localeRef,
    onSyncLocaleFromBackend,
    setWorkbench,
    notify,
  ]);

  const flushWorkbenchSave = useCallback(() => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    const snapshot = workbenchRef.current;
    saveWorkbenchState(snapshot)
      .then(() => {
        lastSaveErrorRef.current = null;
      })
      .catch((err) => {
        dirtyRef.current = true;
        if (isTauriRuntime()) {
          const msg = String(err);
          console.error("save_workbench_state failed:", err);
          if (lastSaveErrorRef.current !== msg) {
            lastSaveErrorRef.current = msg;
            notify("error", fmt(dict.toasts.saveWorkbenchFailed, { err: msg }));
          }
        }
      });
  }, [notify, fmt, dict]);

  // Debounced auto-save workbench state (~400ms)
  useEffect(() => {
    if (!hydrated) return;
    dirtyRef.current = true;
    const timer = window.setTimeout(() => {
      flushWorkbenchSave();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [workbench, hydrated, flushWorkbenchSave]);

  // Flush pending auto-save before page/window unload or hiding
  useEffect(() => {
    if (!hydrated) return;
    const handleUnload = () => flushWorkbenchSave();
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushWorkbenchSave();
      }
    };
    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("pagehide", handleUnload);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [hydrated, flushWorkbenchSave]);

  const handleSelectPreset = useCallback(
    async (presetId: string) => {
      const found = presets.find((p) => p.id === presetId);
      if (!found) return;

      await commitWithIdealRecalc((prev) => ({
        ...prev,
        presetId: found.id,
        calcDirection: "HotToCold",
        tempCompKFactor: found.kFactor,
        wheels: applyPresetToWheels(prev.wheels, found),
      }));
      notify(
        "info",
        fmt(dict.toasts.presetSwitched, {
          name: presetName(found),
          target: found.hotTargetBar.toFixed(2),
        }),
        { key: "preset" }
      );
    },
    [presets, commitWithIdealRecalc, notify, fmt, dict, presetName]
  );

  const handleChangeAtmPressure = useCallback(
    async (atmBar: number) => {
      if (!Number.isFinite(atmBar)) return;
      const clamped = Math.min(1.2, Math.max(0.5, Math.round(atmBar * 1000) / 1000));
      await commitWithIdealRecalc((prev) => ({
        ...prev,
        atmPressureBar: clamped,
      }));
    },
    [commitWithIdealRecalc]
  );

  const handleCopySetupSheet = useCallback(async (): Promise<boolean> => {
    const cur = workbenchRef.current;
    const lines = [
      dict.setupSheet.header,
      fmt(dict.setupSheet.metaLine, {
        track: cur.trackName || "-",
        setCode: cur.tyreSetCode || "-",
        preset: presetName(activePreset),
      }),
      fmt(dict.setupSheet.envLine, {
        atm: cur.atmPressureBar.toFixed(3),
        ambient: cur.ambientTempC.toFixed(1),
        trackTemp: cur.trackTempC.toFixed(1),
      }),
      fmt(dict.setupSheet.gasTempLine, {
        coldTemp: cur.coldTempC.toFixed(0),
        hotTemp: cur.hotTempC.toFixed(0),
      }),
      `------------------------------------------------------------`,
      ...WHEEL_IDS.map((w) => {
        const st = cur.wheels[w];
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
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(lines.join("\n"));
      notify("success", dict.toasts.setupSheetCopied);
      return true;
    } catch {
      notify("error", dict.toasts.clipboardFailed);
      return false;
    }
  }, [activePreset, notify, dict, fmt, presetName]);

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
  }, [setWorkbench, notify, dict]);

  const handleApplyProportionalCold = useCallback(
    (newColdBars: FourWheelValues<number>) => {
      setWorkbench((prev) => ({
        ...prev,
        wheels: {
          fl: { ...prev.wheels.fl, plannedColdBar: round2(newColdBars.fl) },
          fr: { ...prev.wheels.fr, plannedColdBar: round2(newColdBars.fr) },
          rl: { ...prev.wheels.rl, plannedColdBar: round2(newColdBars.rl) },
          rr: { ...prev.wheels.rr, plannedColdBar: round2(newColdBars.rr) },
        },
      }));
      notify("success", dict.toasts.appliedProportionalCold);
    },
    [setWorkbench, notify, dict]
  );

  const handleApplyTempCompToWorkbench = useCallback(
    (
      adjustedColdBars: FourWheelValues<number>,
      targetAmbientTempC: number
    ) => {
      setWorkbench((prev) => ({
        ...prev,
        plannedAmbientTempC: targetAmbientTempC,
        wheels: {
          fl: { ...prev.wheels.fl, plannedColdBar: round2(adjustedColdBars.fl) },
          fr: { ...prev.wheels.fr, plannedColdBar: round2(adjustedColdBars.fr) },
          rl: { ...prev.wheels.rl, plannedColdBar: round2(adjustedColdBars.rl) },
          rr: { ...prev.wheels.rr, plannedColdBar: round2(adjustedColdBars.rr) },
        },
      }));
      notify(
        "success",
        fmt(dict.toasts.appliedTempComp, {
          temp: targetAmbientTempC.toFixed(1),
        })
      );
    },
    [setWorkbench, notify, fmt, dict]
  );

  const handleStartNextSession = useCallback(async () => {
    await commitWithIdealRecalc((prev) => {
      const nextWheels = { ...prev.wheels };
      for (const w of WHEEL_IDS) {
        const cur = prev.wheels[w];
        const nextCold =
          typeof cur.plannedColdBar === "number" &&
          Number.isFinite(cur.plannedColdBar)
            ? round2(cur.plannedColdBar)
            : cur.coldBar;
        nextWheels[w] = {
          ...cur,
          coldBar: nextCold,
          plannedColdBar: null,
          hotActualBar: round2(cur.hotTargetBar),
        };
      }
      return {
        ...prev,
        calcDirection: "ColdToHot",
        ambientTempC:
          typeof prev.plannedAmbientTempC === "number" &&
          Number.isFinite(prev.plannedAmbientTempC)
            ? prev.plannedAmbientTempC
            : prev.ambientTempC,
        plannedAmbientTempC: null,
        wheels: nextWheels,
      };
    });
    notify("success", dict.toasts.startedNextSession);
  }, [commitWithIdealRecalc, notify, dict]);

  const handleBackfillLog = useCallback(
    async (log: MeasurementLog) => {
      const trimmedPresetId = log.presetId?.trim() ?? "";
      const matchedById = trimmedPresetId
        ? presets.find((p) => p.id === trimmedPresetId)
        : undefined;
      const normalizedCompound = log.tyreCompound?.trim().toLowerCase() ?? "";
      const matchedPreset =
        matchedById ??
        (normalizedCompound
          ? presets.find(
              (p) => p.name.trim().toLowerCase() === normalizedCompound
            )
          : undefined);
      await commitWithIdealRecalc((prev) => ({
        ...prev,
        presetId: matchedPreset ? matchedPreset.id : prev.presetId,
        calcDirection: "ColdToHot",
        atmPressureBar: finiteOr(log.atmPressureBar, prev.atmPressureBar),
        ambientTempC: finiteOr(log.ambientTempC, prev.ambientTempC),
        trackTempC: finiteOr(log.trackTempC, prev.trackTempC),
        trackName: log.trackName,
        tyreSetCode: log.tyreSetCode,
        wheels: {
          fl: {
            ...prev.wheels.fl,
            coldBar: round2(log.fl.coldBar),
            hotTargetBar: round2(log.fl.hotTargetBar),
            hotActualBar: round2(log.fl.hotActualBar ?? log.fl.hotTargetBar),
            tempI: log.fl.tempI ?? prev.wheels.fl.tempI,
            tempM: log.fl.tempM ?? prev.wheels.fl.tempM,
            tempO: log.fl.tempO ?? prev.wheels.fl.tempO,
          },
          fr: {
            ...prev.wheels.fr,
            coldBar: round2(log.fr.coldBar),
            hotTargetBar: round2(log.fr.hotTargetBar),
            hotActualBar: round2(log.fr.hotActualBar ?? log.fr.hotTargetBar),
            tempI: log.fr.tempI ?? prev.wheels.fr.tempI,
            tempM: log.fr.tempM ?? prev.wheels.fr.tempM,
            tempO: log.fr.tempO ?? prev.wheels.fr.tempO,
          },
          rl: {
            ...prev.wheels.rl,
            coldBar: round2(log.rl.coldBar),
            hotTargetBar: round2(log.rl.hotTargetBar),
            hotActualBar: round2(log.rl.hotActualBar ?? log.rl.hotTargetBar),
            tempI: log.rl.tempI ?? prev.wheels.rl.tempI,
            tempM: log.rl.tempM ?? prev.wheels.rl.tempM,
            tempO: log.rl.tempO ?? prev.wheels.rl.tempO,
          },
          rr: {
            ...prev.wheels.rr,
            coldBar: round2(log.rr.coldBar),
            hotTargetBar: round2(log.rr.hotTargetBar),
            hotActualBar: round2(log.rr.hotActualBar ?? log.rr.hotTargetBar),
            tempI: log.rr.tempI ?? prev.wheels.rr.tempI,
            tempM: log.rr.tempM ?? prev.wheels.rr.tempM,
            tempO: log.rr.tempO ?? prev.wheels.rr.tempO,
          },
        },
      }));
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
    [presets, commitWithIdealRecalc, notify, fmt, dict]
  );

  const handleApplySnapshot = useCallback(
    async (snapshot: SetupSnapshot) => {
      const knownPreset = presets.some((p) => p.id === snapshot.presetId);
      await commitWithIdealRecalc((prev) => ({
        ...prev,
        presetId: knownPreset ? snapshot.presetId : prev.presetId,
        trackName: snapshot.trackName,
        tyreSetCode: snapshot.tyreSetCode,
        calcDirection: snapshot.calcDirection,
        atmPressureBar: snapshot.atmPressureBar,
        ambientTempC: snapshot.ambientTempC,
        trackTempC: snapshot.trackTempC,
        baseAmbientTempC: snapshot.baseAmbientTempC,
        targetAmbientTempC: snapshot.targetAmbientTempC,
        tempCompKFactor: snapshot.tempCompKFactor,
        coldTempC: snapshot.coldTempC,
        hotTempC: snapshot.hotTempC,
        wheels: {
          fl: {
            ...prev.wheels.fl,
            ...snapshot.wheels.fl,
            hotActualBar: round2(snapshot.wheels.fl.hotTargetBar),
          },
          fr: {
            ...prev.wheels.fr,
            ...snapshot.wheels.fr,
            hotActualBar: round2(snapshot.wheels.fr.hotTargetBar),
          },
          rl: {
            ...prev.wheels.rl,
            ...snapshot.wheels.rl,
            hotActualBar: round2(snapshot.wheels.rl.hotTargetBar),
          },
          rr: {
            ...prev.wheels.rr,
            ...snapshot.wheels.rr,
            hotActualBar: round2(snapshot.wheels.rr.hotTargetBar),
          },
        },
      }));
      notify(
        "success",
        fmt(dict.snapshots.appliedToast, { name: snapshot.name })
      );
    },
    [presets, commitWithIdealRecalc, notify, fmt, dict]
  );

  const handlePresetsUpdated = useCallback(
    async (updatedPresets: TyrePreset[], selectPresetId?: string) => {
      setPresets(updatedPresets);
      const curPresetId = workbenchRef.current.presetId;
      const targetId =
        selectPresetId ??
        (updatedPresets.some((p) => p.id === curPresetId)
          ? curPresetId
          : updatedPresets[0]?.id);
      if (targetId) {
        const target = updatedPresets.find((p) => p.id === targetId);
        if (target) {
          const prevPreset = presets.find((p) => p.id === curPresetId);
          const shouldSwitchToHotToCold =
            targetId !== curPresetId ||
            !prevPreset ||
            Math.abs(target.hotTargetBar - prevPreset.hotTargetBar) > 0.0005;

          await commitWithIdealRecalc((prev) =>
            shouldSwitchToHotToCold
              ? {
                  ...prev,
                  presetId: target.id,
                  calcDirection: "HotToCold",
                  tempCompKFactor: target.kFactor,
                  wheels: applyPresetToWheels(prev.wheels, target),
                }
              : {
                  ...prev,
                  presetId: target.id,
                  tempCompKFactor: target.kFactor,
                }
          );
        }
      }
    },
    [presets, commitWithIdealRecalc]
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
    [setWorkbench]
  );

  const handleDataChanged = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const handleRestoreComplete = useCallback(async () => {
    const [presetsRes, stateRes] = await Promise.allSettled([
      listTyrePresets(),
      loadWorkbenchState(),
    ]);
    if (isTauriRuntime()) {
      if (presetsRes.status === "rejected") {
        console.error("list_tyre_presets failed after restore:", presetsRes.reason);
        notify(
          "error",
          fmt(dict.toasts.loadPresetsFailed, { err: String(presetsRes.reason) })
        );
      }
      if (stateRes.status === "rejected") {
        console.error("load_workbench_state failed after restore:", stateRes.reason);
        notify(
          "error",
          fmt(dict.toasts.loadWorkbenchFailed, { err: String(stateRes.reason) })
        );
      }
    }
    const loadedPresets =
      presetsRes.status === "fulfilled" && presetsRes.value.length > 0
        ? presetsRes.value
        : FALLBACK_PRESETS;
    setPresets(loadedPresets);
    if (stateRes.status === "fulfilled") {
      setWorkbench(normalizeWorkbenchWheels(stateRes.value, loadedPresets[0]));
      dirtyRef.current = false;
    }
  }, [setWorkbench, notify, fmt, dict]);

  const handleOpenPresetManager = useCallback(() => setPresetModalOpen(true), []);
  const handleClosePresetManager = useCallback(() => setPresetModalOpen(false), []);
  const handleOpenColdRecordModal = useCallback(() => {
    setRecordInitialStage("COLD_SET");
    setRecordModalOpen(true);
  }, []);
  const handleOpenHotRecordModal = useCallback(() => {
    setRecordInitialStage("HOT_PIT_IN");
    setRecordModalOpen(true);
  }, []);
  const handleCloseRecordModal = useCallback(() => setRecordModalOpen(false), []);
  const handleOpenReportModal = useCallback(() => setReportModalOpen(true), []);
  const handleCloseReportModal = useCallback(() => setReportModalOpen(false), []);
  const handleOpenSnapshotModal = useCallback(
    () => setSnapshotModalOpen(true),
    []
  );
  const handleCloseSnapshotModal = useCallback(
    () => setSnapshotModalOpen(false),
    []
  );
  const handleOpenInfoModal = useCallback(() => setInfoModalOpen(true), []);
  const handleCloseInfoModal = useCallback(() => setInfoModalOpen(false), []);
  const handleSelectSetCode = useCallback(
    (setCode: string) =>
      setWorkbench((prev) => ({ ...prev, tyreSetCode: setCode })),
    [setWorkbench]
  );
  const handleShortcutSelectTab = useCallback((index: number) => {
    const nextTab = TAB_ORDER[index];
    if (nextTab) setActiveTab(nextTab);
  }, []);
  const { helpOpen, openHelp, closeHelp } = usePitwallShortcuts({
    onSelectTab: handleShortcutSelectTab,
    onOpenRecordModal: handleOpenColdRecordModal,
    onCopySetupSheet: handleCopySetupSheet,
    onOpenReportModal: handleOpenReportModal,
    disabled:
      recordModalOpen ||
      presetModalOpen ||
      reportModalOpen ||
      snapshotModalOpen ||
      infoModalOpen,
  });

  return (
    <div className="h-screen w-screen flex flex-col bg-qlf-paper text-qlf-ink overflow-hidden">
      {/* Top Custom Frameless TitleBar */}
      <TitleBar
        presets={presets}
        activePresetId={activePreset.id}
        atmPressureBar={workbench.atmPressureBar}
        onSelectPreset={handleSelectPreset}
        onChangeAtmPressure={handleChangeAtmPressure}
        onOpenPresetManager={handleOpenPresetManager}
        onOpenRecordModal={handleOpenColdRecordModal}
        onOpenReportModal={handleOpenReportModal}
        onCopySetupSheet={handleCopySetupSheet}
        onNotify={notify}
        onRestoreComplete={handleRestoreComplete}
        onDataChanged={handleDataChanged}
        onOpenShortcuts={openHelp}
        onOpenSnapshots={handleOpenSnapshotModal}
        onOpenInfo={handleOpenInfoModal}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* Main Shell: Compact Left Sidebar + Engineering Canvas */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Navigation Sidebar */}
        <aside className="w-[208px] shrink-0 bg-qlf-surface-alt border-r border-qlf-border-strong flex flex-col justify-between gap-3 p-2 select-none overflow-y-auto">
          <nav aria-label={dict.titleBar.brand} className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const tabCopy = dict.nav.tabs[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`relative overflow-hidden w-full flex items-center gap-2 px-2.5 py-2 rounded-[2px] text-left transition-colors border ${
                    isActive
                      ? "bg-qlf-tint-soft border-qlf-accent border-l-[3px] text-qlf-ink"
                      : "bg-transparent border-transparent border-l-[3px] border-l-transparent hover:bg-qlf-surface hover:border-qlf-border text-qlf-secondary hover:text-qlf-ink"
                  }`}
                >
                  {isActive && (
                    <QuantizedLineField
                      variant="nav"
                      scanOverlay={false}
                      className="absolute inset-0"
                    />
                  )}
                  <Icon
                    className={`relative z-10 w-4 h-4 shrink-0 ${
                      isActive ? "text-qlf-accent-text" : "text-qlf-muted"
                    }`}
                  />
                  <div className="relative z-10 min-w-0 flex-1">
                    <div
                      className={`text-xs leading-snug break-words ${
                        isActive ? "font-bold text-qlf-ink" : "font-medium"
                      }`}
                    >
                      {tabCopy.label}
                    </div>
                    <div
                      className={`font-mono text-[0.75rem] leading-tight break-words ${
                        isActive ? "text-qlf-accent-text" : "text-qlf-muted"
                      }`}
                    >
                      {tabCopy.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Compact Inverted Metal Plaque: Live Session Status */}
          <div className="telemetry-plaque rounded-[2px] p-2.5 space-y-2 shrink-0 border-t-2 border-t-qlf-accent">
            <div className="flex items-center justify-between text-xs font-mono text-qlf-inv-muted uppercase pb-1.5 border-b border-white/15">
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Database className="w-3 h-3 text-qlf-tint shrink-0" />
                {dict.nav.sessionCard.sessionLabel}
              </span>
              <span className="inline-flex items-center gap-1 text-qlf-tint font-semibold whitespace-nowrap">
                <span className="w-1.5 h-1.5 bg-qlf-accent-bright inline-block shrink-0" />
                {dict.nav.sessionCard.liveBadge}
              </span>
            </div>

            <div className="space-y-1.5 text-[0.8125rem]">
              <div className="flex items-start justify-between gap-1">
                <span className="text-qlf-inv-muted shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.tyreSet}
                </span>
                <span className="font-mono font-bold text-qlf-tint text-right break-all min-w-0">
                  {workbench.tyreSetCode || "-"}
                </span>
              </div>
              <div className="flex items-start justify-between gap-1">
                <span className="text-qlf-inv-muted shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.track}
                </span>
                <span className="text-qlf-inv-fg text-right break-words min-w-0 leading-snug">
                  {workbench.trackName || "-"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-qlf-inv-muted shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.ambTrackTemp}
                </span>
                <span className="font-mono tabular-nums text-qlf-tint whitespace-nowrap">
                  {formatTempInt(workbench.ambientTempC)}° /{" "}
                  {formatTempInt(workbench.trackTempC)}°C
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-qlf-inv-muted shrink-0 whitespace-nowrap">
                  {dict.nav.sessionCard.targetWindow}
                </span>
                <span className="font-mono tabular-nums text-qlf-inv-fg font-semibold whitespace-nowrap">
                  {activePreset.hotMinBar.toFixed(2)}–
                  {activePreset.hotMaxBar.toFixed(2)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenInfoModal}
              title={dict.appInfo.buttonTitle}
              className="w-full mt-1 pt-2 border-t border-white/15 flex items-center justify-between gap-2 text-[0.8125rem] text-qlf-inv-muted hover:text-qlf-tint transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Info className="w-3.5 h-3.5 text-qlf-tint shrink-0" />
                <span className="truncate">{dict.appInfo.buttonLabel}</span>
              </span>
              <span className="font-mono text-xs text-qlf-inv-muted shrink-0 tabular-nums">
                v{APP_VERSION}
              </span>
            </button>
          </div>
        </aside>

        {/* Active Tab Viewport */}
        <main className="relative flex-1 min-w-0 overflow-y-auto telemetry-grid-bg p-3">
          <QuantizedLineField
            variant="canvas"
            scanOverlay={true}
            className="absolute inset-0 z-0"
          />
          <div className="relative z-10 min-h-full">
            <ErrorBoundary key={activeTab} fallbackTitle={dict.nav.tabs[activeTab].label}>
              <React.Suspense fallback={<PanelLoading label={dict.titleBar.loadingPanel} />}>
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
                    onStartNextSession={handleStartNextSession}
                    onOpenRecordHotModal={handleOpenHotRecordModal}
                    onNotify={notify}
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
                    onNotify={notify}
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
                    onSelectSetCode={handleSelectSetCode}
                    onDataChanged={handleDataChanged}
                    onNotify={notify}
                  />
                )}

                {activeTab === "manual" && <ManualTab />}
              </React.Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* Modals */}
      {recordModalOpen && (
        <React.Suspense fallback={null}>
          <RecordLogModal
            isOpen={recordModalOpen}
            initialStage={recordInitialStage}
            workbench={workbench}
            activePreset={activePreset}
            onClose={handleCloseRecordModal}
            onSaved={handleRecordSaved}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {presetModalOpen && (
        <React.Suspense fallback={null}>
          <PresetManagerModal
            isOpen={presetModalOpen}
            presets={presets}
            activePresetId={activePreset.id}
            onClose={handleClosePresetManager}
            onPresetsUpdated={handlePresetsUpdated}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {reportModalOpen && (
        <React.Suspense fallback={null}>
          <ReportExportModal
            isOpen={reportModalOpen}
            activeSetCode={workbench.tyreSetCode}
            activeTrackName={workbench.trackName}
            ambientTempC={workbench.ambientTempC}
            onClose={handleCloseReportModal}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {snapshotModalOpen && (
        <React.Suspense fallback={null}>
          <SetupSnapshotsModal
            isOpen={snapshotModalOpen}
            workbench={workbench}
            activePresetId={activePreset.id}
            onClose={handleCloseSnapshotModal}
            onApplySnapshot={handleApplySnapshot}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      <ShortcutsHelpModal open={helpOpen} onClose={closeHelp} />
      <AppInfoModal
        open={infoModalOpen}
        onClose={handleCloseInfoModal}
        onOpenShortcuts={openHelp}
      />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div
          role="region"
          aria-live="polite"
          aria-label="Notifications"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-1.5 w-max max-w-[calc(100vw-2rem)] pointer-events-none"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role={toast.type === "error" ? "alert" : "status"}
              className={`pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-[2px] border border-l-[3px] shadow-qlf text-xs bg-qlf-surface text-qlf-ink ${
                toast.type === "success"
                  ? "border-qlf-border-strong border-l-qlf-ok"
                  : toast.type === "error"
                    ? "border-qlf-alert border-l-qlf-alert"
                    : "border-qlf-border-strong border-l-qlf-accent"
              }`}
            >
              {toast.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-qlf-ok shrink-0" />
              ) : toast.type === "error" ? (
                <AlertTriangle className="w-4 h-4 text-qlf-alert shrink-0" />
              ) : (
                <Info className="w-4 h-4 text-qlf-accent-text shrink-0" />
              )}
              <span className="flex-1 leading-snug">{toast.message}</span>
              <button
                type="button"
                aria-label={dict.common.actions.close}
                onClick={() => dismissToast(toast.id)}
                className="text-qlf-muted hover:text-qlf-ink shrink-0"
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

  useEffect(() => {
    let justFocused: HTMLInputElement | null = null;
    const isSelectableInput = (
      node: EventTarget | null
    ): node is HTMLInputElement =>
      node instanceof HTMLInputElement &&
      !node.disabled &&
      !node.readOnly &&
      SELECTABLE_INPUT_TYPES.has(node.type);

    const onFocusIn = (e: FocusEvent) => {
      if (!isSelectableInput(e.target)) return;
      justFocused = e.target;
      e.target.select();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0 && e.target === justFocused) {
        // Keep the full selection created by focusin instead of collapsing to the click caret.
        e.preventDefault();
      }
      justFocused = null;
    };
    const clearJustFocused = () => {
      justFocused = null;
    };

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keydown", clearJustFocused);
    document.addEventListener("focusout", clearJustFocused);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keydown", clearJustFocused);
      document.removeEventListener("focusout", clearJustFocused);
    };
  }, []);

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
    <ErrorBoundary fallbackTitle="PitWall Pro">
      <I18nProvider locale={locale} onLocaleChange={handleLocaleChange}>
        <PitWallShell
          userSwitchedLocaleRef={userSwitchedLocaleRef}
          localeRef={localeRef}
          onSyncLocaleFromBackend={syncLocaleFromBackend}
          registerLocaleChangeHandler={registerLocaleChangeHandler}
        />
      </I18nProvider>
    </ErrorBoundary>
  );
}

export default App;
