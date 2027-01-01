import React, { useEffect, useMemo, useRef, useState } from "react";
import { Flame, Minus, Plus, Thermometer } from "lucide-react";
import { calcOmiDiagnosis, isTauriRuntime } from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  FourWheelValues,
  OmiCamberDiagnosis,
  OmiGateStatus,
  OmiInput,
  OmiOutput,
  OmiPressureDiagnosis,
  OmiZoneStatus,
  TyrePreset,
  WheelId,
  WorkbenchState,
} from "../types/telemetry";

export interface OmiThermalTabProps {
  workbench: WorkbenchState;
  activePreset: TyrePreset;
  onUpdateWorkbench: (updater: (prev: WorkbenchState) => WorkbenchState) => void;
  onNotify?: (type: "success" | "error" | "info", message: string) => void;
}

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

function normalizeDisplayZero(n: number, eps = 0.05): number {
  return Math.abs(n) < eps ? 0 : n;
}

function OmiNumericInput({
  value,
  ariaLabel,
  className,
  onCommit,
}: {
  value: number;
  ariaLabel: string;
  className: string;
  onCommit: (next: number) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => String(value));

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  return (
    <input
      type="number"
      step="1"
      min="0"
      max="180"
      aria-label={ariaLabel}
      value={focused ? draft : String(value)}
      onFocus={() => {
        setDraft(String(value));
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = parseFloat(draft);
        if (Number.isFinite(parsed)) onCommit(parsed);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed)) onCommit(parsed);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
}

interface WheelColumnSpec {
  key: "tempO" | "tempM" | "tempI";
  short: "O" | "M" | "I";
  labelKey: "colOuter" | "colMiddle" | "colInner";
}

const LEFT_COLUMNS: WheelColumnSpec[] = [
  { key: "tempO", short: "O", labelKey: "colOuter" },
  { key: "tempM", short: "M", labelKey: "colMiddle" },
  { key: "tempI", short: "I", labelKey: "colInner" },
];

const RIGHT_COLUMNS: WheelColumnSpec[] = [
  { key: "tempI", short: "I", labelKey: "colInner" },
  { key: "tempM", short: "M", labelKey: "colMiddle" },
  { key: "tempO", short: "O", labelKey: "colOuter" },
];

const WHEEL_SIDE: Record<WheelId, { isLeft: boolean; columns: WheelColumnSpec[] }> = {
  fl: { isLeft: true, columns: LEFT_COLUMNS },
  fr: { isLeft: false, columns: RIGHT_COLUMNS },
  rl: { isLeft: true, columns: LEFT_COLUMNS },
  rr: { isLeft: false, columns: RIGHT_COLUMNS },
};

function classifyZone(
  temp: number | null,
  minC: number,
  maxC: number
): OmiZoneStatus {
  if (temp === null || !Number.isFinite(temp)) return "Missing";
  if (temp < minC) return "Cold";
  if (temp > maxC) return "Overheat";
  return "Optimal";
}

function localFallbackOmi(input: OmiInput): OmiOutput {
  const zoneStatusI = classifyZone(
    input.tempI,
    input.windowMinC,
    input.windowMaxC
  );
  const zoneStatusM = classifyZone(
    input.tempM,
    input.windowMinC,
    input.windowMaxC
  );
  const zoneStatusO = classifyZone(
    input.tempO,
    input.windowMinC,
    input.windowMaxC
  );

  if (
    input.tempI === null ||
    input.tempM === null ||
    input.tempO === null ||
    !Number.isFinite(input.tempI) ||
    !Number.isFinite(input.tempM) ||
    !Number.isFinite(input.tempO)
  ) {
    return {
      idealMidC: null,
      deltaTmC: null,
      deltaTioC: null,
      zoneStatusI,
      zoneStatusM,
      zoneStatusO,
      adviceGate: "IncompleteData",
      pressureDiagnosis: "Deferred",
      pressureAdvice: "",
      camberDiagnosis: "Deferred",
      camberAdvice: "",
    };
  }

  const idealMidC = input.tempI * 0.5 + input.tempO * 0.5;
  const deltaTmC = input.tempM - idealMidC;
  const deltaTioC = input.tempI - input.tempO;

  const avgTempC = input.tempI / 3 + input.tempM / 3 + input.tempO / 3;
  if (avgTempC < input.windowMinC - 1e-9) {
    return {
      idealMidC,
      deltaTmC,
      deltaTioC,
      zoneStatusI,
      zoneStatusM,
      zoneStatusO,
      adviceGate: "BelowWindow",
      pressureDiagnosis: "Deferred",
      pressureAdvice: "",
      camberDiagnosis: "Deferred",
      camberAdvice: "",
    };
  }

  let pressureDiagnosis: OmiPressureDiagnosis = "Optimal";
  if (deltaTmC > 2.0) {
    pressureDiagnosis = "OverInflated";
  } else if (deltaTmC < -2.0) {
    pressureDiagnosis = "UnderInflated";
  }

  let camberDiagnosis: OmiCamberDiagnosis = "Optimal";
  if (deltaTioC > 10.0) {
    camberDiagnosis = "ExcessiveNegative";
  } else if (deltaTioC < 5.0) {
    camberDiagnosis = "InsufficientNegative";
  }

  return {
    idealMidC,
    deltaTmC,
    deltaTioC,
    zoneStatusI,
    zoneStatusM,
    zoneStatusO,
    adviceGate: "Ready",
    pressureDiagnosis,
    pressureAdvice: "",
    camberDiagnosis,
    camberAdvice: "",
  };
}

function tempToGradientColor(
  tempC: number | null,
  minC: number,
  maxC: number
): string {
  if (tempC === null || !Number.isFinite(tempC)) return "#6b7280";
  if (tempC < minC - 12) return "#1e40af";
  if (tempC < minC) return "#267dff";
  if (tempC <= maxC) return "#0f766e";
  if (tempC <= maxC + 12) return "#c2410c";
  return "#ec353e";
}

function zoneBadgeClass(status: OmiZoneStatus): string {
  switch (status) {
    case "Missing":
      return "bg-qlf-surface-alt text-qlf-muted border-qlf-border-strong";
    case "Cold":
      return "bg-qlf-tint text-[#202220] border-qlf-accent";
    case "Overheat":
      return "bg-qlf-alert-bg text-qlf-alert-text border-qlf-alert";
    case "Optimal":
    default:
      return "bg-qlf-ok-bg text-qlf-ok border-qlf-ok";
  }
}

function pressureBadgeClass(diag: OmiPressureDiagnosis): string {
  switch (diag) {
    case "Deferred":
      return "bg-qlf-surface-alt text-qlf-secondary border-qlf-border-strong";
    case "OverInflated":
      return "bg-qlf-alert-bg text-qlf-alert-text border-qlf-alert";
    case "UnderInflated":
      return "bg-qlf-tint text-[#202220] border-qlf-accent";
    case "Optimal":
    default:
      return "bg-qlf-ok-bg text-qlf-ok border-qlf-ok";
  }
}

function camberBadgeClass(diag: OmiCamberDiagnosis): string {
  switch (diag) {
    case "Deferred":
      return "bg-qlf-surface-alt text-qlf-secondary border-qlf-border-strong";
    case "ExcessiveNegative":
      return "bg-qlf-warn-bg text-qlf-warn border-qlf-warn-line";
    case "InsufficientNegative":
      return "bg-qlf-tint text-[#202220] border-qlf-accent";
    case "Optimal":
    default:
      return "bg-qlf-ok-bg text-qlf-ok border-qlf-ok";
  }
}

export const OmiThermalTab: React.FC<OmiThermalTabProps> = ({
  workbench,
  activePreset,
  onUpdateWorkbench,
  onNotify,
}) => {
  const { dict, fmt, presetName } = useI18n();
  const ipcErrorNotifiedRef = useRef(false);

  const inputs = useMemo<FourWheelValues<OmiInput>>(() => {
    const build = (w: WheelId): OmiInput => ({
      tempI: workbench.wheels[w].tempI,
      tempM: workbench.wheels[w].tempM,
      tempO: workbench.wheels[w].tempO,
      windowMinC: activePreset.tempMinC,
      windowMaxC: activePreset.tempMaxC,
    });
    return {
      fl: build("fl"),
      fr: build("fr"),
      rl: build("rl"),
      rr: build("rr"),
    };
  }, [workbench.wheels, activePreset.tempMinC, activePreset.tempMaxC]);

  const inputSig = useMemo(
    () =>
      [
        activePreset.tempMinC.toFixed(1),
        activePreset.tempMaxC.toFixed(1),
        ...WHEEL_IDS.map((w) =>
          [inputs[w].tempI, inputs[w].tempM, inputs[w].tempO]
            .map((v) =>
              v === null || !Number.isFinite(v) ? "na" : v.toFixed(1)
            )
            .join(",")
        ),
      ].join("|"),
    [activePreset.tempMinC, activePreset.tempMaxC, inputs]
  );

  const fallbackOutputs = useMemo<FourWheelValues<OmiOutput>>(
    () => ({
      fl: localFallbackOmi(inputs.fl),
      fr: localFallbackOmi(inputs.fr),
      rl: localFallbackOmi(inputs.rl),
      rr: localFallbackOmi(inputs.rr),
    }),
    [inputs]
  );

  const [ipcState, setIpcState] = useState<{
    sig: string;
    data: FourWheelValues<OmiOutput>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const sig = inputSig;
    const run = async () => {
      let hadError = false;
      let firstErr: unknown = null;
      const entries = await Promise.all(
        WHEEL_IDS.map(async (w) => {
          try {
            const res = await calcOmiDiagnosis(inputs[w]);
            return [w, res] as const;
          } catch (err) {
            hadError = true;
            if (firstErr === null) firstErr = err;
            return [w, localFallbackOmi(inputs[w])] as const;
          }
        })
      );
      if (hadError && isTauriRuntime()) {
        console.error("calc_omi_diagnosis failed:", firstErr);
        if (!ipcErrorNotifiedRef.current) {
          ipcErrorNotifiedRef.current = true;
          onNotify?.("error", `IPC Error: ${String(firstErr)}`);
        }
      } else if (!hadError) {
        ipcErrorNotifiedRef.current = false;
      }
      if (cancelled) return;
      setIpcState({
        sig,
        data: {
          fl: entries[0][1],
          fr: entries[1][1],
          rl: entries[2][1],
          rr: entries[3][1],
        },
      });
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [inputs, inputSig, onNotify]);

  const outputs = ipcState?.sig === inputSig ? ipcState.data : fallbackOutputs;

  const updateTemp = (
    w: WheelId,
    field: "tempI" | "tempM" | "tempO",
    nextVal: number
  ) => {
    const clamped = Math.round(Math.min(180, Math.max(0, nextVal)) * 10) / 10;
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [w]: {
          ...prev.wheels[w],
          [field]: Math.abs(clamped) < 1e-9 ? 0 : clamped,
        },
      },
    }));
  };

  const stepTemp = (
    w: WheelId,
    field: "tempI" | "tempM" | "tempO",
    delta: number
  ) => {
    onUpdateWorkbench((prev) => {
      const clamped =
        Math.round(Math.min(180, Math.max(0, prev.wheels[w][field] + delta)) * 10) /
        10;
      return {
        ...prev,
        wheels: {
          ...prev.wheels,
          [w]: {
            ...prev.wheels[w],
            [field]: Math.abs(clamped) < 1e-9 ? 0 : clamped,
          },
        },
      };
    });
  };

  return (
    <div className="space-y-4">
      {/* Header Legend */}
      <div className="telemetry-card rounded-none border-t-2 border-t-qlf-ink p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[280px]">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-qlf-alert shrink-0" />
            <h2 className="font-display text-lg font-bold text-qlf-ink">
              {dict.omi.title}
            </h2>
          </div>
          <p className="text-xs text-qlf-muted mt-1">
            {dict.omi.subtitleLeft}{" "}
            <span className="font-mono font-semibold text-qlf-ink">O - M - I</span>{" "}
            {dict.omi.subtitleLeftDir}{" "}
            <span className="font-mono font-semibold text-qlf-ink">I - M - O</span>{" "}
            {dict.omi.subtitleRightDir}{" "}
            <span className="font-mono font-semibold text-qlf-alert-text">
              ΔTm = T_M - (T_I + T_O)/2
            </span>
            {dict.omi.subtitleCamber}{" "}
            <span className="font-mono font-semibold text-qlf-accent-text">
              ΔTio = T_I - T_O
            </span>
          </p>
        </div>

        <div className="flex items-center gap-3 bg-qlf-surface-alt border border-qlf-border-strong rounded-[2px] px-3 py-2 text-xs shrink-0">
          <Thermometer className="w-4 h-4 text-qlf-ok" />
          <div>
            <div className="text-xs text-qlf-muted">
              {fmt(dict.omi.windowLabel, { name: presetName(activePreset) })}
            </div>
            <div className="font-mono tabular-nums font-bold text-qlf-ok">
              {activePreset.tempMinC} ~ {activePreset.tempMaxC}{" "}
              {dict.common.units.celsius}
            </div>
          </div>
        </div>
      </div>

      {/* 4-Wheel O-M-I Grid (FL | FR / RL | RR) */}
      <div className="grid grid-cols-1 min-[1140px]:grid-cols-2 gap-4">
        {WHEEL_IDS.map((w) => {
          const wheelMeta = dict.common.wheels[w];
          const side = WHEEL_SIDE[w];
          const wheelState = workbench.wheels[w];
          const out = outputs[w];

          const zoneByKey: Record<"tempO" | "tempM" | "tempI", OmiZoneStatus> =
            {
              tempO: out.zoneStatusO,
              tempM: out.zoneStatusM,
              tempI: out.zoneStatusI,
            };

          const colColors = side.columns.map((c) =>
            tempToGradientColor(
              wheelState[c.key],
              activePreset.tempMinC,
              activePreset.tempMaxC
            )
          );

          const zoneLabels: Record<OmiZoneStatus, string> = {
            Cold: dict.omi.zoneCold,
            Optimal: dict.omi.zoneOptimal,
            Overheat: dict.omi.zoneOverheat,
            Missing: dict.omi.zoneMissing,
          };

          const adviceGate: OmiGateStatus = out.adviceGate ?? "Ready";
          const pBadgeCls = pressureBadgeClass(out.pressureDiagnosis);
          const cBadgeCls = camberBadgeClass(out.camberDiagnosis);
          const pLabel = dict.omi.pressureDiag[out.pressureDiagnosis];
          const pAdvice =
            adviceGate === "IncompleteData"
              ? dict.omi.pressureAdviceIncomplete
              : adviceGate === "BelowWindow"
                ? fmt(dict.omi.pressureAdviceCold, {
                    min: activePreset.tempMinC.toFixed(0),
                  })
                : dict.omi.pressureAdvice[out.pressureDiagnosis];
          const cLabel = dict.omi.camberDiag[out.camberDiagnosis];
          const cAdvice =
            adviceGate === "IncompleteData"
              ? dict.omi.camberAdviceIncomplete
              : adviceGate === "BelowWindow"
                ? fmt(dict.omi.camberAdviceCold, {
                    min: activePreset.tempMinC.toFixed(0),
                  })
                : dict.omi.camberAdvice[out.camberDiagnosis];
          const displayDeltaTm =
            out.deltaTmC !== null && Number.isFinite(out.deltaTmC)
              ? normalizeDisplayZero(out.deltaTmC)
              : null;
          const displayDeltaTio =
            out.deltaTioC !== null && Number.isFinite(out.deltaTioC)
              ? normalizeDisplayZero(out.deltaTioC)
              : null;

          return (
            <div
              key={w}
              className="telemetry-card rounded-none border-t-2 border-t-qlf-ink overflow-hidden"
            >
              {/* Card Title + Orientation Pill */}
              <div className="p-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-qlf-border bg-qlf-surface-alt">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-[2px] bg-qlf-inv text-qlf-inv-fg font-mono text-xs font-bold">
                    {wheelMeta.code}
                  </span>
                  <span className="text-sm font-bold text-qlf-ink whitespace-nowrap">
                    {wheelMeta.full}
                  </span>
                  <span className="text-[0.75rem] font-mono px-2 py-0.5 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-secondary whitespace-nowrap">
                    {side.isLeft
                      ? dict.omi.orientationLeft
                      : dict.omi.orientationRight}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 font-mono tabular-nums text-xs">
                  <span className="text-qlf-muted">
                    ΔTm{" "}
                    <strong
                      className={`ml-0.5 ${
                        displayDeltaTm === null || adviceGate !== "Ready"
                          ? "text-qlf-secondary"
                          : Math.abs(displayDeltaTm) <= 2.0
                            ? "text-qlf-ok"
                            : displayDeltaTm > 2.0
                              ? "text-qlf-alert-text"
                              : "text-qlf-accent-text"
                      }`}
                    >
                      {displayDeltaTm === null
                        ? "—"
                        : `${displayDeltaTm >= 0 ? "+" : ""}${displayDeltaTm.toFixed(1)} ${dict.common.units.celsius}`}
                    </strong>
                  </span>
                  <span className="text-qlf-border-strong">|</span>
                  <span className="text-qlf-muted">
                    ΔTio{" "}
                    <strong
                      className={`ml-0.5 ${
                        displayDeltaTio === null || adviceGate !== "Ready"
                          ? "text-qlf-secondary"
                          : displayDeltaTio >= 5.0 && displayDeltaTio <= 10.0
                            ? "text-qlf-ok"
                            : "text-qlf-warn"
                      }`}
                    >
                      {displayDeltaTio === null
                        ? "—"
                        : `${displayDeltaTio >= 0 ? "+" : ""}${displayDeltaTio.toFixed(1)} ${dict.common.units.celsius}`}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="p-3.5 space-y-3">
                {/* Segmented Quantized Thermal Scale Strip (O-M-I or I-M-O) */}
                <div className="grid grid-cols-3 gap-1">
                  {side.columns.map((c, colIdx) => (
                    <div key={c.key} className="space-y-1">
                      <div className="grid grid-cols-6 gap-[2px] h-6">
                        {Array.from({ length: 6 }, (_, segIdx) => (
                          <span
                            key={segIdx}
                            className="h-full block"
                            style={{
                              backgroundColor: colColors[colIdx],
                              opacity: 0.78 + (segIdx % 2) * 0.22,
                            }}
                          />
                        ))}
                      </div>
                      <div
                        className="flex items-center justify-center py-0.5 font-mono text-[0.75rem] font-bold text-[#fafaf8] tabular-nums"
                        style={{ backgroundColor: colColors[colIdx] }}
                      >
                        {c.short}:{" "}
                        {Number.isFinite(wheelState[c.key])
                          ? `${wheelState[c.key].toFixed(0)}°C`
                          : "—"}
                      </div>
                    </div>
                  ))}
                </div>

                {/* 3 Interactive O/M/I Stepper Inputs */}
                <div className="grid grid-cols-3 gap-2">
                  {side.columns.map((col) => {
                    const val = wheelState[col.key];
                    const zStatus = zoneByKey[col.key];
                    const zCls = zoneBadgeClass(zStatus);

                    return (
                      <div
                        key={col.key}
                        className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-2 flex flex-col gap-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-qlf-ink whitespace-nowrap">
                            <span className="font-mono text-qlf-accent-text">
                              {col.short}
                            </span>{" "}
                            · {dict.omi[col.labelKey]}
                          </span>
                          <span
                            className={`text-[0.75rem] font-medium px-1.5 py-0.5 rounded-[2px] border whitespace-nowrap ${zCls}`}
                          >
                            {zoneLabels[zStatus]}
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`${wheelMeta.code} ${col.short} (${dict.omi[col.labelKey]}) -1 ${dict.common.units.celsius}`}
                            onClick={() => stepTemp(w, col.key, -1)}
                            className="w-7 h-7 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink"
                            title={`-1 ${dict.common.units.celsius}`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <OmiNumericInput
                            value={val}
                            ariaLabel={`${wheelMeta.code} ${col.short} (${dict.omi[col.labelKey]})`}
                            onCommit={(parsed) => updateTemp(w, col.key, parsed)}
                            className="w-full min-w-0 h-7 bg-qlf-surface border border-qlf-border-strong focus:border-qlf-accent rounded-[2px] text-center font-mono tabular-nums text-sm font-bold text-qlf-ink outline-none"
                          />
                          <button
                            type="button"
                            aria-label={`${wheelMeta.code} ${col.short} (${dict.omi[col.labelKey]}) +1 ${dict.common.units.celsius}`}
                            onClick={() => stepTemp(w, col.key, 1)}
                            className="w-7 h-7 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink"
                            title={`+1 ${dict.common.units.celsius}`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Pressure & Camber Diagnosis Footer — Flattened Hairline Split */}
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-qlf-border border-t border-qlf-border bg-qlf-surface-alt">
                <div className="p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-medium text-qlf-muted">
                      {dict.omi.pressureDiagHeading}
                    </span>
                    <span
                      className={`text-xs font-semibold px-1.5 py-0.5 rounded-[2px] border ${pBadgeCls}`}
                    >
                      {pLabel}
                    </span>
                  </div>
                  <p className="text-[0.8125rem] text-qlf-secondary leading-relaxed">
                    {pAdvice}
                  </p>
                </div>

                <div className="p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-medium text-qlf-muted">
                      {dict.omi.camberDiagHeading}
                    </span>
                    <span
                      className={`text-xs font-semibold px-1.5 py-0.5 rounded-[2px] border ${cBadgeCls}`}
                    >
                      {cLabel}
                    </span>
                  </div>
                  <p className="text-[0.8125rem] text-qlf-secondary leading-relaxed">
                    {cAdvice}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default OmiThermalTab;
