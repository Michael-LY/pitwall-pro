import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRightCircle,
  CheckCircle2,
  ClipboardPlus,
  Minus,
  Plus,
  RotateCcw,
  Wind,
} from "lucide-react";
import { calcTrialCorrection, isTauriRuntime } from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  FourWheelValues,
  TrialCorrectionInput,
  TrialCorrectionOutput,
  WheelId,
  WorkbenchState,
} from "../types/telemetry";
import { TirePressureInput } from "./TirePressureInput";

export interface TrialCorrectionTabProps {
  workbench: WorkbenchState;
  onUpdateWorkbench: (updater: (prev: WorkbenchState) => WorkbenchState) => void;
  onApplyProportionalCold: (newColdBars: FourWheelValues<number>) => void;
  onStartNextSession?: () => void;
  onOpenRecordHotModal: () => void;
  onNotify?: (type: "success" | "error" | "info", message: string) => void;
}

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function clampBar(n: number): number {
  return round2(Math.min(5.0, Math.max(0.1, n)));
}

function normalizeDisplayZero(n: number, eps = 0.005): number {
  return Math.abs(n) < eps ? 0 : n;
}

function localFallbackTrialCorrection(
  input: TrialCorrectionInput
): TrialCorrectionOutput {
  const denom = Math.max(input.hotActualBar + input.atmPressureBar, 0.01);
  const coldNewProportionalBar =
    ((input.coldOldBar + input.atmPressureBar) *
      (input.hotTargetBar + input.atmPressureBar)) /
      denom -
    input.atmPressureBar;
  const adjustmentProportionalBar = coldNewProportionalBar - input.coldOldBar;
  const coldNewLinearBar =
    input.coldOldBar + (input.hotTargetBar - input.hotActualBar);
  const adjustmentLinearBar = coldNewLinearBar - input.coldOldBar;
  const bleedOrAddBar = input.hotTargetBar - input.hotActualBar;

  return {
    coldNewProportionalBar,
    adjustmentProportionalBar,
    coldNewLinearBar,
    adjustmentLinearBar,
    bleedOrAddBar,
    hotActionGuidance: "",
  };
}

export const TrialCorrectionTab: React.FC<TrialCorrectionTabProps> = ({
  workbench,
  onUpdateWorkbench,
  onApplyProportionalCold,
  onStartNextSession,
  onOpenRecordHotModal,
  onNotify,
}) => {
  const { dict, fmt } = useI18n();
  const ipcErrorNotifiedRef = useRef(false);
  const inputs = useMemo<FourWheelValues<TrialCorrectionInput>>(() => {
    const build = (w: WheelId): TrialCorrectionInput => ({
      coldOldBar: workbench.wheels[w].coldBar,
      hotTargetBar: workbench.wheels[w].hotTargetBar,
      hotActualBar: workbench.wheels[w].hotActualBar,
      atmPressureBar: workbench.atmPressureBar,
    });
    return {
      fl: build("fl"),
      fr: build("fr"),
      rl: build("rl"),
      rr: build("rr"),
    };
  }, [workbench.wheels, workbench.atmPressureBar]);

  const inputSig = useMemo(
    () =>
      [
        workbench.atmPressureBar.toFixed(3),
        ...WHEEL_IDS.map((w) =>
          [
            inputs[w].coldOldBar.toFixed(2),
            inputs[w].hotTargetBar.toFixed(2),
            inputs[w].hotActualBar.toFixed(2),
          ].join(",")
        ),
      ].join("|"),
    [workbench.atmPressureBar, inputs]
  );

  const fallbackOutputs = useMemo<FourWheelValues<TrialCorrectionOutput>>(
    () => ({
      fl: localFallbackTrialCorrection(inputs.fl),
      fr: localFallbackTrialCorrection(inputs.fr),
      rl: localFallbackTrialCorrection(inputs.rl),
      rr: localFallbackTrialCorrection(inputs.rr),
    }),
    [inputs]
  );

  const [ipcState, setIpcState] = useState<{
    sig: string;
    data: FourWheelValues<TrialCorrectionOutput>;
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
            const res = await calcTrialCorrection(inputs[w]);
            return [w, res] as const;
          } catch (err) {
            hadError = true;
            if (firstErr === null) firstErr = err;
            return [w, localFallbackTrialCorrection(inputs[w])] as const;
          }
        })
      );
      if (hadError && isTauriRuntime()) {
        console.error("calc_trial_correction failed:", firstErr);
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
  const hasPlannedCold = WHEEL_IDS.some(
    (w) =>
      typeof workbench.wheels[w].plannedColdBar === "number" &&
      Number.isFinite(workbench.wheels[w].plannedColdBar)
  );
  const hasPlannedAmbient =
    typeof workbench.plannedAmbientTempC === "number" &&
    Number.isFinite(workbench.plannedAmbientTempC);

  const updateWheelField = (
    w: WheelId,
    field: "coldBar" | "hotTargetBar" | "hotActualBar",
    val: number
  ) => {
    const clamped = clampBar(val);
    onUpdateWorkbench((prev) => ({
      ...prev,
      ...(field === "coldBar" ? { calcDirection: "ColdToHot" as const } : {}),
      wheels: {
        ...prev.wheels,
        [w]: {
          ...prev.wheels[w],
          [field]: clamped,
        },
      },
    }));
  };

  const stepWheelField = (
    w: WheelId,
    field: "coldBar" | "hotTargetBar" | "hotActualBar",
    delta: number
  ) => {
    onUpdateWorkbench((prev) => ({
      ...prev,
      ...(field === "coldBar" ? { calcDirection: "ColdToHot" as const } : {}),
      wheels: {
        ...prev.wheels,
        [w]: {
          ...prev.wheels[w],
          [field]: clampBar(prev.wheels[w][field] + delta),
        },
      },
    }));
  };

  const handleApplyAll = () => {
    onApplyProportionalCold({
      fl: clampBar(outputs.fl.coldNewProportionalBar),
      fr: clampBar(outputs.fr.coldNewProportionalBar),
      rl: clampBar(outputs.rl.coldNewProportionalBar),
      rr: clampBar(outputs.rr.coldNewProportionalBar),
    });
  };

  const renderStepperInput = (
    val: number,
    onCommit: (next: number) => void,
    onStep: (delta: number) => void,
    ariaLabel: string,
    highlight: "cobalt" | "warn" | "ink"
  ) => {
    const textColor =
      highlight === "warn"
        ? "text-qlf-warn"
        : highlight === "cobalt"
          ? "text-qlf-accent-text"
          : "text-qlf-ink";

    return (
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          aria-label={`${ariaLabel} -0.01 ${dict.common.units.bar}`}
          onClick={() => onStep(-0.01)}
          className="w-7 h-7 flex items-center justify-center rounded-[2px] bg-qlf-surface-alt hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink transition-colors"
          title={`-0.01 ${dict.common.units.bar}`}
        >
          <Minus className="w-3 h-3" />
        </button>
        <TirePressureInput
          value={val}
          min={0.1}
          max={5.0}
          step="0.01"
          ariaLabel={ariaLabel}
          onCommit={onCommit}
          className={`w-16 h-7 bg-qlf-surface border border-qlf-border-strong focus:border-qlf-accent rounded-[2px] text-center font-mono tabular-nums text-xs font-bold outline-none ${textColor}`}
        />
        <button
          type="button"
          aria-label={`${ariaLabel} +0.01 ${dict.common.units.bar}`}
          onClick={() => onStep(0.01)}
          className="w-7 h-7 flex items-center justify-center rounded-[2px] bg-qlf-surface-alt hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink transition-colors"
          title={`+0.01 ${dict.common.units.bar}`}
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Action Bar */}
      <div className="telemetry-card rounded-none border-t-2 border-t-qlf-ink p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-lg font-bold text-qlf-ink">
              {dict.trial.title}
            </h2>
            <span className="font-mono text-xs px-2 py-0.5 rounded-[2px] bg-qlf-tint text-[#202220] border border-qlf-accent/40 tabular-nums font-semibold shrink-0">
              {dict.titleBar.atmLabel} {workbench.atmPressureBar.toFixed(3)}{" "}
              {dict.common.units.bar}
            </span>
          </div>
          <p className="text-xs text-qlf-muted mt-1 leading-relaxed">
            {dict.trial.formulaPrefix}{" "}
            <span className="font-mono text-qlf-ink bg-qlf-surface-alt px-1.5 py-0.5 border border-qlf-border rounded-[2px]">
              P_cold_new = (P_cold_old + P_atm) × (P_hot_target + P_atm) / (P_hot_actual + P_atm) - P_atm
            </span>{" "}
            {dict.trial.formulaSuffix}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleApplyAll}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-[2px] bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg text-xs font-bold transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>{dict.trial.applyAllProportional}</span>
          </button>

          {onStartNextSession && (hasPlannedCold || hasPlannedAmbient) && (
            <button
              type="button"
              onClick={onStartNextSession}
              title={dict.trial.startNextSessionTitle}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-[2px] bg-qlf-ok-bg hover:bg-qlf-surface-alt border border-qlf-ok text-qlf-ok text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <ArrowRightCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{dict.trial.startNextSession}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenRecordHotModal}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-[2px] bg-qlf-surface hover:bg-qlf-surface-alt border border-qlf-border-strong text-qlf-ink text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <ClipboardPlus className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
            <span>{dict.trial.recordHotPitIn}</span>
          </button>
        </div>
      </div>

      {hasPlannedAmbient && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-[2px] bg-qlf-ok-bg border border-qlf-ok border-l-[3px] text-xs text-qlf-ok font-mono font-semibold">
          <span>
            {fmt(dict.trial.plannedAmbientBadge, {
              temp: workbench.plannedAmbientTempC!.toFixed(1),
            })}
          </span>
        </div>
      )}

      {/* 4-Wheel Engineering Matrix Table */}
      <div className="telemetry-card rounded-none overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-qlf-surface-alt border-b border-qlf-border-strong text-[0.75rem] font-mono font-semibold text-qlf-secondary uppercase tracking-wider">
                <th scope="col" className="py-3 px-3.5 border-r border-qlf-border">
                  {dict.trial.colWheel}
                </th>
                <th scope="col" className="py-3 px-2.5 border-r border-qlf-border">
                  {dict.trial.colColdOld}
                </th>
                <th scope="col" className="py-3 px-2.5 border-r border-qlf-border">
                  {dict.trial.colHotTarget}
                </th>
                <th scope="col" className="py-3 px-2.5 border-r border-qlf-border text-qlf-warn">
                  {dict.trial.colHotActual}
                </th>
                <th scope="col" className="py-3 px-2.5 border-r border-qlf-border text-qlf-accent-text bg-qlf-tint-faint">
                  {dict.trial.colPropNewCold}
                </th>
                <th scope="col" className="py-3 px-2.5 border-r border-qlf-border text-right">
                  {dict.trial.colLinearRef}
                </th>
                <th scope="col" className="py-3 px-3.5 text-right">
                  {dict.trial.colHotDiff}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-qlf-border">
              {WHEEL_IDS.map((w) => {
                const wheelMeta = dict.common.wheels[w];
                const state = workbench.wheels[w];
                const out = outputs[w];
                const propDelta = normalizeDisplayZero(out.adjustmentProportionalBar);
                const linearDelta = normalizeDisplayZero(out.adjustmentLinearBar);
                const hotDiff = normalizeDisplayZero(
                  state.hotActualBar - state.hotTargetBar
                );

                return (
                  <tr
                    key={w}
                    className="hover:bg-qlf-tint-faint focus-within:bg-qlf-tint-soft transition-colors"
                  >
                    <td className="py-3.5 px-3.5 whitespace-nowrap border-r border-qlf-border">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-[2px] bg-qlf-inv text-qlf-inv-fg font-mono text-xs font-bold">
                          {wheelMeta.code}
                        </span>
                        <span className="text-xs font-medium text-qlf-ink">
                          {wheelMeta.short}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-2.5 border-r border-qlf-border">
                      {renderStepperInput(
                        state.coldBar,
                        (v) => updateWheelField(w, "coldBar", v),
                        (d) => stepWheelField(w, "coldBar", d),
                        `${wheelMeta.code} ${dict.trial.colColdOld}`,
                        "cobalt"
                      )}
                    </td>

                    <td className="py-3.5 px-2.5 border-r border-qlf-border">
                      {renderStepperInput(
                        state.hotTargetBar,
                        (v) => updateWheelField(w, "hotTargetBar", v),
                        (d) => stepWheelField(w, "hotTargetBar", d),
                        `${wheelMeta.code} ${dict.trial.colHotTarget}`,
                        "ink"
                      )}
                    </td>

                    <td className="py-3.5 px-2.5 border-r border-qlf-border">
                      {renderStepperInput(
                        state.hotActualBar,
                        (v) => updateWheelField(w, "hotActualBar", v),
                        (d) => stepWheelField(w, "hotActualBar", d),
                        `${wheelMeta.code} ${dict.trial.colHotActual}`,
                        "warn"
                      )}
                    </td>

                    <td className="py-3.5 px-2.5 whitespace-nowrap border-r border-qlf-border bg-qlf-tint-faint">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono tabular-nums text-lg font-bold text-qlf-ink">
                            {out.coldNewProportionalBar.toFixed(2)}
                          </span>
                          <span
                            className={`font-mono tabular-nums text-[0.75rem] font-semibold px-1.5 py-0.5 rounded-[2px] border whitespace-nowrap ${
                              Math.abs(propDelta) < 0.005
                                ? "bg-qlf-ok-bg border-qlf-ok text-qlf-ok"
                                : propDelta > 0
                                  ? "bg-qlf-tint text-[#202220] border-qlf-accent/50"
                                  : "bg-qlf-alert-bg border-qlf-alert text-qlf-alert-text"
                            }`}
                          >
                            {propDelta >= 0 ? "+" : ""}
                            {propDelta.toFixed(2)} {dict.common.units.bar}
                          </span>
                        </div>
                        {typeof state.plannedColdBar === "number" &&
                          Number.isFinite(state.plannedColdBar) && (
                            <span
                              data-testid={`planned-cold-${w}`}
                              className="inline-flex w-fit items-center font-mono tabular-nums text-[0.75rem] px-1.5 py-0.5 rounded-[2px] bg-qlf-ok-bg border border-qlf-ok text-qlf-ok font-semibold"
                            >
                              {fmt(dict.trial.plannedNextColdBadge, {
                                bar: state.plannedColdBar.toFixed(2),
                              })}
                            </span>
                          )}
                      </div>
                    </td>

                    <td className="py-3.5 px-2.5 whitespace-nowrap text-right border-r border-qlf-border">
                      <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-xs text-qlf-secondary">
                        <span>{out.coldNewLinearBar.toFixed(2)}</span>
                        <span className="text-[0.75rem] text-qlf-muted">
                          ({linearDelta >= 0 ? "+" : ""}
                          {linearDelta.toFixed(2)})
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-3.5 text-right whitespace-nowrap">
                      <span
                        className={`font-mono tabular-nums text-xs font-bold px-2 py-0.5 rounded-[2px] border whitespace-nowrap ${
                          Math.abs(hotDiff) <= 0.004
                            ? "bg-qlf-ok-bg border-qlf-ok text-qlf-ok"
                            : hotDiff > 0
                              ? "bg-qlf-alert-bg border-qlf-alert text-qlf-alert-text"
                              : "bg-qlf-tint text-[#202220] border-qlf-accent"
                        }`}
                      >
                        {hotDiff >= 0 ? "+" : ""}
                        {hotDiff.toFixed(2)} {dict.common.units.bar}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pit-Lane Ticket Strips: Hot-State Bleed / Add-Air Action Guidance */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1 gap-2 flex-wrap border-b border-qlf-border pb-1.5">
          <h3 className="text-xs font-mono font-bold text-qlf-ink uppercase tracking-wider flex items-center gap-1.5">
            <Wind className="w-3.5 h-3.5 text-qlf-accent-text" />
            <span>{dict.trial.guidanceHeading}</span>
          </h3>
          <span className="text-[0.75rem] text-qlf-muted">
            {dict.trial.guidanceNote}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {WHEEL_IDS.map((w) => {
            const wheelMeta = dict.common.wheels[w];
            const state = workbench.wheels[w];
            const out = outputs[w];
            const isBleed = state.hotActualBar > state.hotTargetBar + 0.004;
            const isAdd = state.hotActualBar < state.hotTargetBar - 0.004;
            const amount = Math.abs(out.bleedOrAddBar).toFixed(2);
            const guidanceText = isBleed
              ? fmt(dict.trial.guidanceBleed, {
                  amount,
                  target: state.hotTargetBar.toFixed(2),
                })
              : isAdd
                ? fmt(dict.trial.guidanceAdd, {
                    amount,
                    target: state.hotTargetBar.toFixed(2),
                    newCold: out.coldNewProportionalBar.toFixed(2),
                  })
                : fmt(dict.trial.guidanceOptimal, {
                    actual: state.hotActualBar.toFixed(2),
                  });

            return (
              <div
                key={w}
                className={`rounded-none bg-qlf-surface border border-qlf-border border-l-4 flex items-stretch ${
                  isBleed
                    ? "border-l-qlf-alert"
                    : isAdd
                      ? "border-l-qlf-accent"
                      : "border-l-qlf-ok"
                }`}
              >
                <div className="px-3.5 py-3 border-r border-dashed border-qlf-border-strong bg-qlf-surface-alt flex items-center justify-center shrink-0">
                  {isBleed ? (
                    <AlertCircle className="w-4 h-4 text-qlf-alert" />
                  ) : isAdd ? (
                    <Wind className="w-4 h-4 text-qlf-accent-text" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-qlf-ok" />
                  )}
                </div>

                <div className="min-w-0 flex-1 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1 pb-1 border-b border-qlf-border">
                    <span className="font-mono text-xs font-bold text-qlf-ink">
                      {wheelMeta.code} · {wheelMeta.short}
                    </span>
                    <span className="font-mono tabular-nums text-[0.75rem] font-semibold text-qlf-secondary">
                      {fmt(dict.trial.actualVsTarget, {
                        actual: state.hotActualBar.toFixed(2),
                        target: state.hotTargetBar.toFixed(2),
                      })}
                    </span>
                  </div>
                  <p
                    className={`text-xs leading-relaxed font-medium ${
                      isBleed
                        ? "text-qlf-alert-text"
                        : isAdd
                          ? "text-qlf-accent-text"
                          : "text-qlf-ok"
                    }`}
                  >
                    {guidanceText}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default TrialCorrectionTab;
