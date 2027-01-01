import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Minus,
  Plus,
  RotateCcw,
  Sun,
  ThermometerSnowflake,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { calcTempCompensation, isTauriRuntime } from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  FourWheelValues,
  TempCompInput,
  TempCompOutput,
  TyrePreset,
  WheelId,
  WorkbenchState,
} from "../types/telemetry";

export interface TempCompTabProps {
  workbench: WorkbenchState;
  activePreset: TyrePreset;
  onUpdateWorkbench: (updater: (prev: WorkbenchState) => WorkbenchState) => void;
  onApplyTempCompToWorkbench: (
    adjustedColdBars: FourWheelValues<number>,
    targetAmbientTempC: number
  ) => void;
  onNotify?: (type: "success" | "error" | "info", message: string) => void;
}

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

const AXLE_MATES: Record<WheelId, WheelId> = {
  fl: "fr",
  fr: "fl",
  rl: "rr",
  rr: "rl",
};

function round1(n: number): number {
  const r = Math.round(n * 10) / 10;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function round4(n: number): number {
  const r = Math.round(n * 10000) / 10000;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function normalizeDisplayZero(n: number, eps = 0.005): number {
  return Math.abs(n) < eps ? 0 : n;
}

function TempCompNumericInput({
  value,
  decimals,
  min,
  max,
  step,
  ariaLabel,
  className,
  onCommit,
}: {
  value: number;
  decimals?: number;
  min: number;
  max: number;
  step: number | string;
  ariaLabel: string;
  className: string;
  onCommit: (next: number) => void;
}) {
  const formatVal = (n: number) =>
    decimals !== undefined ? n.toFixed(decimals) : String(n);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatVal(value));

  useEffect(() => {
    if (!focused) setDraft(formatVal(value));
  }, [value, decimals, focused]);

  return (
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      aria-label={ariaLabel}
      value={focused ? draft : formatVal(value)}
      onFocus={() => {
        setDraft(formatVal(value));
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

function localFallbackTempComp(input: TempCompInput): TempCompOutput {
  const deltaColdBar = -input.kFactor * (input.newTempC - input.baseTempC);
  return {
    deltaColdBar,
    coldAdjustedBar: input.coldBaseBar + deltaColdBar,
  };
}

export const TempCompTab: React.FC<TempCompTabProps> = ({
  workbench,
  activePreset,
  onUpdateWorkbench,
  onApplyTempCompToWorkbench,
  onNotify,
}) => {
  const { dict, fmt, presetName } = useI18n();
  const ipcErrorNotifiedRef = useRef(false);
  const inputs = useMemo<FourWheelValues<TempCompInput>>(() => {
    const build = (w: WheelId): TempCompInput => ({
      coldBaseBar: workbench.wheels[w].coldBar,
      baseTempC: workbench.baseAmbientTempC,
      newTempC: workbench.targetAmbientTempC,
      kFactor: workbench.wheels[w].kFactor,
    });
    return {
      fl: build("fl"),
      fr: build("fr"),
      rl: build("rl"),
      rr: build("rr"),
    };
  }, [
    workbench.wheels,
    workbench.baseAmbientTempC,
    workbench.targetAmbientTempC,
  ]);

  const inputSig = useMemo(
    () =>
      [
        workbench.baseAmbientTempC.toFixed(1),
        workbench.targetAmbientTempC.toFixed(1),
        ...WHEEL_IDS.map(
          (w) =>
            `${inputs[w].coldBaseBar.toFixed(2)}@${inputs[w].kFactor.toFixed(4)}`
        ),
      ].join("|"),
    [workbench.baseAmbientTempC, workbench.targetAmbientTempC, inputs]
  );

  const fallbackOutputs = useMemo<FourWheelValues<TempCompOutput>>(
    () => ({
      fl: localFallbackTempComp(inputs.fl),
      fr: localFallbackTempComp(inputs.fr),
      rl: localFallbackTempComp(inputs.rl),
      rr: localFallbackTempComp(inputs.rr),
    }),
    [inputs]
  );

  const [ipcState, setIpcState] = useState<{
    sig: string;
    data: FourWheelValues<TempCompOutput>;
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
            const res = await calcTempCompensation(inputs[w]);
            return [w, res] as const;
          } catch (err) {
            hadError = true;
            if (firstErr === null) firstErr = err;
            return [w, localFallbackTempComp(inputs[w])] as const;
          }
        })
      );
      if (hadError && isTauriRuntime()) {
        console.error("calc_temp_compensation failed:", firstErr);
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

  const deltaAmbientC = normalizeDisplayZero(
    round1(workbench.targetAmbientTempC - workbench.baseAmbientTempC),
    0.05
  );

  const clampKFactor = (val: number) =>
    round4(Math.min(0.012, Math.max(0.003, val)));

  const setBatchKFactor = (val: number) => {
    const clamped = clampKFactor(val);
    onUpdateWorkbench((prev) => ({
      ...prev,
      tempCompKFactor: clamped,
      wheels: {
        fl: { ...prev.wheels.fl, kFactor: clamped },
        fr: { ...prev.wheels.fr, kFactor: clamped },
        rl: { ...prev.wheels.rl, kFactor: clamped },
        rr: { ...prev.wheels.rr, kFactor: clamped },
      },
    }));
  };

  const setWheelKFactor = (w: WheelId, val: number) => {
    const clamped = clampKFactor(val);
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [w]: {
          ...prev.wheels[w],
          kFactor: clamped,
        },
      },
    }));
  };

  const handleApplyKToAll = () => {
    const clamped = clampKFactor(workbench.tempCompKFactor);
    setBatchKFactor(clamped);
    onNotify?.(
      "success",
      fmt(dict.toasts.appliedKAll, { k: clamped.toFixed(4) })
    );
  };

  const handleMirrorAxleK = (w: WheelId) => {
    const mate = AXLE_MATES[w];
    const k = workbench.wheels[w].kFactor;
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [mate]: {
          ...prev.wheels[mate],
          kFactor: k,
        },
      },
    }));
    onNotify?.(
      "success",
      fmt(dict.toasts.mirroredAxleK, {
        fromCode: dict.common.wheels[w].code,
        toCode: dict.common.wheels[mate].code,
        k: k.toFixed(4),
      })
    );
  };

  const handleResetDefaultK = () => {
    setBatchKFactor(activePreset.kFactor);
  };

  const clampColdBar = (val: number) => round2(Math.min(5.0, Math.max(0.1, val)));

  const handleApplyToWorkbench = () => {
    onApplyTempCompToWorkbench(
      {
        fl: clampColdBar(outputs.fl.coldAdjustedBar),
        fr: clampColdBar(outputs.fr.coldAdjustedBar),
        rl: clampColdBar(outputs.rl.coldAdjustedBar),
        rr: clampColdBar(outputs.rr.coldAdjustedBar),
      },
      workbench.targetAmbientTempC
    );
  };

  // Visual bar positioning for base -> target temp across [-5, 55] °C
  const minScale = -5;
  const maxScale = 55;
  const toPct = (temp: number) =>
    Math.min(100, Math.max(0, ((temp - minScale) / (maxScale - minScale)) * 100));
  const basePct = toPct(workbench.baseAmbientTempC);
  const targetPct = toPct(workbench.targetAmbientTempC);
  const shiftLeft = Math.min(basePct, targetPct);
  const shiftWidth = Math.abs(targetPct - basePct);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="telemetry-card rounded-none border-t-2 border-t-qlf-ink p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-qlf-ink">
            {dict.tempComp.title}
          </h2>
          <p className="text-xs text-qlf-muted mt-1">
            {dict.tempComp.subtitlePrefix}{" "}
            <span className="font-mono font-semibold text-qlf-accent-text">
              k ({dict.common.units.barPerC})
            </span>{" "}
            {dict.tempComp.subtitleMid}{" "}
            <span className="font-mono text-qlf-ink bg-qlf-surface-alt px-1.5 py-0.5 border border-qlf-border rounded-[2px]">
              ΔP_cold = -k × (T_target - T_base)
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {typeof workbench.plannedAmbientTempC === "number" &&
            Number.isFinite(workbench.plannedAmbientTempC) && (
              <span className="font-mono tabular-nums text-xs px-2.5 py-1.5 rounded-[2px] bg-qlf-ok-bg border border-qlf-ok text-qlf-ok font-semibold">
                {dict.tempComp.plannedAmbientLabel}:{" "}
                {workbench.plannedAmbientTempC.toFixed(1)}{" "}
                {dict.common.units.celsius}
              </span>
            )}
          <button
            type="button"
            onClick={handleApplyToWorkbench}
            className="flex items-center gap-1.5 px-4 py-2 rounded-[2px] bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg text-xs font-bold transition-colors"
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
            <span>{dict.tempComp.applyToWorkbench}</span>
          </button>
        </div>
      </div>

      {/* Controls Grid: Ambient Shift + k Coefficient */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Base -> Target Ambient Temp + Quantized Vertical Tick Ruler */}
        <div className="telemetry-card rounded-none p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-qlf-border pb-2">
            <span className="text-xs font-mono font-bold text-qlf-ink uppercase tracking-wider">
              {dict.tempComp.ambientShiftTitle}
            </span>
            <span
              className={`font-mono tabular-nums text-xs font-bold px-2 py-0.5 rounded-[2px] flex items-center gap-1 border ${
                deltaAmbientC > 0
                  ? "bg-qlf-alert-bg text-qlf-alert-text border-qlf-alert"
                  : deltaAmbientC < 0
                    ? "bg-qlf-tint text-[#202220] border-qlf-accent"
                    : "bg-qlf-ok-bg text-qlf-ok border-qlf-ok"
              }`}
            >
              {deltaAmbientC > 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : deltaAmbientC < 0 ? (
                <TrendingDown className="w-3.5 h-3.5" />
              ) : null}
              <span>
                ΔT {deltaAmbientC >= 0 ? "+" : ""}
                {deltaAmbientC.toFixed(1)} {dict.common.units.celsius}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            {/* Base Ambient Temp */}
            <div className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3">
              <div className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-qlf-accent-text mb-2">
                <ThermometerSnowflake className="w-3.5 h-3.5" />
                <span>{dict.tempComp.baseTempLabel}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`${dict.tempComp.baseTempLabel} -1`}
                  onClick={() =>
                    onUpdateWorkbench((prev) => ({
                      ...prev,
                      baseAmbientTempC: round1(
                        Math.max(-10, prev.baseAmbientTempC - 1)
                      ),
                    }))
                  }
                  className="w-8 h-8 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <TempCompNumericInput
                  value={workbench.baseAmbientTempC}
                  step="0.5"
                  min={-10}
                  max={60}
                  ariaLabel={dict.tempComp.baseTempLabel}
                  onCommit={(v) =>
                    onUpdateWorkbench((prev) => ({
                      ...prev,
                      baseAmbientTempC: round1(Math.min(60, Math.max(-10, v))),
                    }))
                  }
                  className="w-full min-w-0 h-8 bg-qlf-surface border border-qlf-border-strong focus:border-qlf-accent rounded-[2px] text-center font-mono tabular-nums text-sm font-bold text-qlf-ink outline-none"
                />
                <button
                  type="button"
                  aria-label={`${dict.tempComp.baseTempLabel} +1`}
                  onClick={() =>
                    onUpdateWorkbench((prev) => ({
                      ...prev,
                      baseAmbientTempC: round1(
                        Math.min(60, prev.baseAmbientTempC + 1)
                      ),
                    }))
                  }
                  className="w-8 h-8 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <ArrowRight className="w-5 h-5 text-qlf-muted" />

            {/* Target Ambient Temp */}
            <div className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3">
              <div className="flex items-center gap-1.5 text-[0.75rem] font-semibold text-qlf-warn mb-2">
                <Sun className="w-3.5 h-3.5" />
                <span>{dict.tempComp.targetTempLabel}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`${dict.tempComp.targetTempLabel} -1`}
                  onClick={() =>
                    onUpdateWorkbench((prev) => ({
                      ...prev,
                      targetAmbientTempC: round1(
                        Math.max(-10, prev.targetAmbientTempC - 1)
                      ),
                    }))
                  }
                  className="w-8 h-8 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <TempCompNumericInput
                  value={workbench.targetAmbientTempC}
                  step="0.5"
                  min={-10}
                  max={60}
                  ariaLabel={dict.tempComp.targetTempLabel}
                  onCommit={(v) =>
                    onUpdateWorkbench((prev) => ({
                      ...prev,
                      targetAmbientTempC: round1(Math.min(60, Math.max(-10, v))),
                    }))
                  }
                  className="w-full min-w-0 h-8 bg-qlf-surface border border-qlf-border-strong focus:border-qlf-accent rounded-[2px] text-center font-mono tabular-nums text-sm font-bold text-qlf-accent-text outline-none"
                />
                <button
                  type="button"
                  aria-label={`${dict.tempComp.targetTempLabel} +1`}
                  onClick={() =>
                    onUpdateWorkbench((prev) => ({
                      ...prev,
                      targetAmbientTempC: round1(
                        Math.min(60, prev.targetAmbientTempC + 1)
                      ),
                    }))
                  }
                  className="w-8 h-8 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Quantized Vertical Tick Ruler (-5°C ~ 55°C) */}
          <div className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3">
            <div className="flex items-center justify-between text-[0.8125rem] text-qlf-muted mb-2">
              <span className="font-medium text-qlf-secondary">
                {dict.tempComp.visualScaleLabel}
              </span>
              <span className="font-mono tabular-nums font-semibold text-qlf-ink">
                {workbench.baseAmbientTempC.toFixed(1)}°C →{" "}
                {workbench.targetAmbientTempC.toFixed(1)}°C
              </span>
            </div>
            <div className="relative h-10 bg-qlf-surface border border-qlf-border px-0.5 flex items-end justify-between overflow-hidden">
              {/* Shifted delta band */}
              <div
                className={`absolute top-0 bottom-0 transition-all duration-200 ${
                  deltaAmbientC >= 0 ? "bg-qlf-alert-bg" : "bg-qlf-tint-soft"
                }`}
                style={{ left: `${shiftLeft}%`, width: `${shiftWidth}%` }}
              />
              {/* 61 Quantized vertical ruler ticks */}
              {Array.from({ length: maxScale - minScale + 1 }, (_, i) => {
                const temp = minScale + i;
                const isMajor = (temp - minScale) % 10 === 0;
                const isMid = !isMajor && (temp - minScale) % 5 === 0;
                const low = Math.min(workbench.baseAmbientTempC, workbench.targetAmbientTempC);
                const high = Math.max(workbench.baseAmbientTempC, workbench.targetAmbientTempC);
                const inSpan = temp >= low - 0.01 && temp <= high + 0.01;
                return (
                  <span
                    key={temp}
                    className={`relative z-10 shrink-0 ${
                      isMajor
                        ? "h-6 w-[2px]"
                        : isMid
                          ? "h-4 w-[1.5px]"
                          : "h-2.5 w-[1px]"
                    } ${
                      inSpan
                        ? deltaAmbientC >= 0
                          ? "bg-qlf-alert"
                          : "bg-qlf-accent"
                        : isMajor
                          ? "bg-qlf-ink"
                          : "bg-qlf-border-strong"
                    }`}
                  />
                );
              })}
              {/* Base marker needle */}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-qlf-ink z-20 -translate-x-1/2"
                style={{ left: `${basePct}%` }}
                title={fmt(dict.tempComp.baseMarkerTitle, {
                  temp: workbench.baseAmbientTempC,
                })}
              >
                <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2.5 h-2 bg-qlf-ink" />
              </div>
              {/* Target marker needle */}
              <div
                className="absolute top-0 bottom-0 w-[2.5px] bg-qlf-accent z-20 -translate-x-1/2"
                style={{ left: `${targetPct}%` }}
                title={fmt(dict.tempComp.targetMarkerTitle, {
                  temp: workbench.targetAmbientTempC,
                })}
              >
                <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-3 h-2.5 bg-qlf-accent" />
              </div>
            </div>
            <div className="flex justify-between font-mono text-[0.75rem] text-qlf-muted mt-1.5 tabular-nums">
              <span>-5°C</span>
              <span>15°C</span>
              <span>35°C</span>
              <span>55°C</span>
            </div>
          </div>
        </div>

        {/* k Factor Slider & Stepper */}
        <div className="telemetry-card rounded-none p-4 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2 flex-wrap border-b border-qlf-border pb-2">
            <div>
              <h3 className="text-xs font-mono font-bold text-qlf-ink uppercase tracking-wider">
                {dict.tempComp.batchKFactorTitle}
              </h3>
              <p className="text-[0.8125rem] text-qlf-muted mt-0.5">
                {fmt(dict.tempComp.presetDefaultK, {
                  name: presetName(activePreset),
                })}{" "}
                <span className="font-mono tabular-nums font-bold text-qlf-accent-text">
                  {activePreset.kFactor.toFixed(4)} {dict.common.units.barPerC}
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleApplyKToAll}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] bg-qlf-tint-soft hover:bg-qlf-tint border border-qlf-accent text-xs text-qlf-ink font-semibold transition-colors"
              >
                <Check className="w-3.5 h-3.5 text-qlf-accent-text" />
                <span>{dict.tempComp.applyKAll}</span>
              </button>
              <button
                type="button"
                onClick={handleResetDefaultK}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-alt border border-qlf-border text-xs text-qlf-ink transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-qlf-accent-text" />
                <span>{dict.tempComp.resetAllDefaultK}</span>
              </button>
            </div>
          </div>

          <div className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={`${dict.tempComp.batchKFactorTitle} -0.0005`}
                  onClick={() => setBatchKFactor(workbench.tempCompKFactor - 0.0005)}
                  className="px-2.5 py-1.5 rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border font-mono text-xs text-qlf-ink"
                >
                  -0.0005
                </button>
                <TempCompNumericInput
                  value={workbench.tempCompKFactor}
                  decimals={4}
                  step="0.0005"
                  min={0.003}
                  max={0.012}
                  ariaLabel={dict.tempComp.batchKFactorTitle}
                  onCommit={setBatchKFactor}
                  className="w-24 h-8 bg-qlf-surface border border-qlf-border-strong focus:border-qlf-accent rounded-[2px] text-center font-mono tabular-nums text-sm font-bold text-qlf-accent-text outline-none"
                />
                <button
                  type="button"
                  aria-label={`${dict.tempComp.batchKFactorTitle} +0.0005`}
                  onClick={() => setBatchKFactor(workbench.tempCompKFactor + 0.0005)}
                  className="px-2.5 py-1.5 rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border font-mono text-xs text-qlf-ink"
                >
                  +0.0005
                </button>
              </div>

              <span className="font-mono tabular-nums text-xs text-qlf-muted">
                {dict.tempComp.per10CLabel}{" "}
                <strong className="text-qlf-ink">
                  {normalizeDisplayZero(-workbench.tempCompKFactor * 10).toFixed(2)}{" "}
                  {dict.common.units.bar}
                </strong>
              </span>
            </div>

            <div>
              <input
                type="range"
                aria-label={dict.tempComp.batchKFactorTitle}
                min="0.0030"
                max="0.0120"
                step="0.0005"
                value={workbench.tempCompKFactor}
                onChange={(e) => setBatchKFactor(parseFloat(e.target.value))}
                className="w-full telemetry-slider"
              />
              {/* Aligned reference preset ticks across 0.0030..0.0120 */}
              <div className="relative h-2 mt-1">
                {[0.003, 0.0065, 0.008, 0.012].map((val) => {
                  const pct = ((val - 0.003) / (0.012 - 0.003)) * 100;
                  return (
                    <span
                      key={val}
                      aria-hidden="true"
                      className="absolute top-0 w-[1px] h-2 bg-qlf-border-strong -translate-x-1/2"
                      style={{ left: `${pct}%` }}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 font-mono text-[0.75rem] text-qlf-muted mt-0.5 tabular-nums">
                <span>{dict.tempComp.scaleKart}</span>
                <span>{dict.tempComp.scaleGt3}</span>
                <span>{dict.tempComp.scaleStreet}</span>
                <span>0.0120</span>
              </div>
            </div>
          </div>

          <div className="text-[0.8125rem] text-qlf-secondary bg-qlf-tint-faint border border-qlf-border border-l-[3px] border-l-qlf-accent rounded-none px-3 py-2 leading-relaxed">
            {dict.tempComp.tipPrefix}{" "}
            <span className="text-qlf-ink font-bold">
              {dict.tempComp.tipHighlight}
            </span>{" "}
            {dict.tempComp.tipSuffix}
          </div>
        </div>
      </div>

      {/* 4-Wheel Adjusted Cold Pressure Cards — 3-Stage Structural Layout */}
      <div className="grid grid-cols-1 sm:grid-cols-2 min-[1180px]:grid-cols-4 gap-3">
        {WHEEL_IDS.map((w) => {
          const wheelMeta = dict.common.wheels[w];
          const baseCold = workbench.wheels[w].coldBar;
          const out = outputs[w];
          const delta = normalizeDisplayZero(out.deltaColdBar);
          const adjusted = out.coldAdjustedBar;
          const isLowRisk = adjusted < 0.4;

          return (
            <div
              key={w}
              className={`telemetry-card rounded-none flex flex-col divide-y divide-qlf-border ${
                isLowRisk ? "border-t-2 border-t-qlf-alert" : "border-t-2 border-t-qlf-ink"
              }`}
            >
              {/* Stage 1: Corner Header & Base Cold */}
              <div className="p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-2 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded-[2px] bg-qlf-inv text-qlf-inv-fg font-mono text-xs font-bold">
                      {wheelMeta.code}
                    </span>
                    <span className="text-xs font-semibold text-qlf-ink whitespace-nowrap">
                      {wheelMeta.short}
                    </span>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-[0.75rem] font-bold px-1.5 py-0.5 rounded-[2px] border whitespace-nowrap ml-auto ${
                      Math.abs(delta) < 0.004
                        ? "bg-qlf-ok-bg border-qlf-ok text-qlf-ok"
                        : delta < 0
                          ? "bg-qlf-alert-bg border-qlf-alert text-qlf-alert-text"
                          : "bg-qlf-tint text-[#202220] border-qlf-accent"
                    }`}
                  >
                    {delta >= 0 ? "+" : ""}
                    {delta.toFixed(2)} {dict.common.units.bar}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-qlf-muted">
                    {dict.tempComp.baseColdCardLabel}
                  </span>
                  <span className="font-mono tabular-nums text-sm font-semibold text-qlf-secondary">
                    {baseCold.toFixed(2)} {dict.common.units.bar}
                  </span>
                </div>
              </div>

              {/* Stage 2: Compensated Cold Pressure */}
              <div
                className={`p-3 space-y-1.5 ${
                  isLowRisk ? "bg-qlf-alert-bg" : "bg-qlf-tint-faint"
                }`}
              >
                <div
                  className={`text-xs font-medium ${
                    isLowRisk ? "text-qlf-alert-text" : "text-qlf-accent-text"
                  }`}
                >
                  {dict.tempComp.adjustedColdCardLabel}
                </div>
                <div
                  className={`font-mono tabular-nums text-2xl font-bold leading-tight ${
                    isLowRisk ? "text-qlf-alert-text" : "text-qlf-ink"
                  }`}
                >
                  {adjusted.toFixed(2)}
                  <span className="text-xs font-normal text-qlf-muted ml-1">
                    {dict.common.units.bar}
                  </span>
                </div>
                {typeof workbench.wheels[w].plannedColdBar === "number" &&
                  Number.isFinite(workbench.wheels[w].plannedColdBar) && (
                    <div
                      data-testid={`temp-planned-cold-${w}`}
                      className="flex items-center justify-between gap-1 bg-qlf-ok-bg border border-qlf-ok rounded-[2px] px-2 py-1 text-xs"
                    >
                      <span className="text-qlf-ok font-medium">
                        {dict.tempComp.plannedColdLabel}
                      </span>
                      <span className="font-mono tabular-nums font-bold text-qlf-ok">
                        {workbench.wheels[w].plannedColdBar!.toFixed(2)}{" "}
                        {dict.common.units.bar}
                      </span>
                    </div>
                  )}
              </div>

              {/* Stage 3: Per-Wheel k-Factor Inline Stepper */}
              <div className="p-3 bg-qlf-surface-alt space-y-2 mt-auto">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                  <span className="text-qlf-secondary font-medium">
                    {dict.tempComp.wheelKLabel} ({dict.common.units.barPerC})
                  </span>
                  <span className="font-mono tabular-nums text-qlf-muted">
                    {fmt(dict.tempComp.wheelPer10C, {
                      delta: (-workbench.wheels[w].kFactor * 10).toFixed(2),
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`${wheelMeta.code} ${dict.tempComp.wheelKLabel} -0.0005`}
                    onClick={() =>
                      setWheelKFactor(w, workbench.wheels[w].kFactor - 0.0005)
                    }
                    className="w-7 h-7 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink shrink-0"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <TempCompNumericInput
                    value={workbench.wheels[w].kFactor}
                    decimals={4}
                    step="0.0005"
                    min={0.003}
                    max={0.012}
                    ariaLabel={`${wheelMeta.code} ${dict.tempComp.wheelKLabel}`}
                    onCommit={(v) => setWheelKFactor(w, v)}
                    className="w-full min-w-0 h-7 bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] text-center font-mono tabular-nums text-xs font-bold text-qlf-accent-text outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`${wheelMeta.code} ${dict.tempComp.wheelKLabel} +0.0005`}
                    onClick={() =>
                      setWheelKFactor(w, workbench.wheels[w].kFactor + 0.0005)
                    }
                    className="w-7 h-7 flex items-center justify-center rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleMirrorAxleK(w)}
                  className="w-full flex items-center justify-center gap-1 py-1 px-2 rounded-[2px] bg-qlf-surface hover:bg-qlf-tint-faint border border-qlf-border hover:border-qlf-accent text-[0.8125rem] text-qlf-ink transition-colors"
                >
                  <Copy className="w-3 h-3 text-qlf-accent-text" />
                  <span>{dict.tempComp.mirrorAxleK}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default TempCompTab;
