import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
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

export interface TrialCorrectionTabProps {
  workbench: WorkbenchState;
  onUpdateWorkbench: (updater: (prev: WorkbenchState) => WorkbenchState) => void;
  onApplyProportionalCold: (newColdBars: FourWheelValues<number>) => void;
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

function TrialNumericInput({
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
  const [draft, setDraft] = useState(() => value.toFixed(2));

  useEffect(() => {
    if (!focused) setDraft(value.toFixed(2));
  }, [value, focused]);

  return (
    <input
      type="number"
      step="0.01"
      min="0.10"
      max="5.00"
      aria-label={ariaLabel}
      value={focused ? draft : value.toFixed(2)}
      onFocus={() => {
        setDraft(value.toFixed(2));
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
    highlight: "cyan" | "amber" | "slate"
  ) => {
    const textColor =
      highlight === "amber"
        ? "text-amber-400"
        : highlight === "cyan"
          ? "text-cyan-400"
          : "text-slate-100";

    return (
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          aria-label={`${ariaLabel} -0.01 ${dict.common.units.bar}`}
          onClick={() => onStep(-0.01)}
          className="w-7 h-7 flex items-center justify-center rounded bg-[#090C10] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 transition-colors"
          title={`-0.01 ${dict.common.units.bar}`}
        >
          <Minus className="w-3 h-3" />
        </button>
        <TrialNumericInput
          value={val}
          ariaLabel={ariaLabel}
          onCommit={onCommit}
          className={`w-16 h-7 bg-[#090C10] border border-[#1F2937] focus:border-amber-500 rounded text-center font-mono tabular-nums text-xs font-semibold outline-none ${textColor}`}
        />
        <button
          type="button"
          aria-label={`${ariaLabel} +0.01 ${dict.common.units.bar}`}
          onClick={() => onStep(0.01)}
          className="w-7 h-7 flex items-center justify-center rounded bg-[#090C10] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 transition-colors"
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
      <div className="telemetry-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-slate-100">
              {dict.trial.title}
            </h2>
            <span className="font-mono text-xs px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 tabular-nums">
              {dict.titleBar.atmLabel} {workbench.atmPressureBar.toFixed(3)}{" "}
              {dict.common.units.bar}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {dict.trial.formulaPrefix}{" "}
            <span className="font-mono text-slate-300">
              P_cold_new = (P_cold_old + P_atm) × (P_hot_target + P_atm) / (P_hot_actual + P_atm) - P_atm
            </span>{" "}
            {dict.trial.formulaSuffix}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleApplyAll}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded bg-amber-500 hover:bg-amber-400 text-[#090C10] text-xs font-bold transition-colors shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{dict.trial.applyAllProportional}</span>
          </button>

          <button
            type="button"
            onClick={onOpenRecordHotModal}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#090C10] hover:bg-[#192230] border border-cyan-500/50 text-cyan-300 text-xs font-semibold transition-colors"
          >
            <ClipboardPlus className="w-3.5 h-3.5" />
            <span>{dict.trial.recordHotPitIn}</span>
          </button>
        </div>
      </div>

      {/* 4-Wheel Engineering Table */}
      <div className="telemetry-card rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0B0F15] border-b border-[#1F2937] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <th scope="col" className="py-3 px-3.5">{dict.trial.colWheel}</th>
                <th scope="col" className="py-3 px-2.5">{dict.trial.colColdOld}</th>
                <th scope="col" className="py-3 px-2.5">{dict.trial.colHotTarget}</th>
                <th scope="col" className="py-3 px-2.5 text-amber-400">
                  {dict.trial.colHotActual}
                </th>
                <th scope="col" className="py-3 px-2.5 text-emerald-400">
                  {dict.trial.colPropNewCold}
                </th>
                <th scope="col" className="py-3 px-2.5">{dict.trial.colLinearRef}</th>
                <th scope="col" className="py-3 px-3.5 text-right">{dict.trial.colHotDiff}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2937]">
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
                    className="hover:bg-[#161D28]/70 transition-colors"
                  >
                    <td className="py-3.5 px-3.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#090C10] border border-[#1F2937] font-mono text-xs font-bold text-slate-200">
                          {wheelMeta.code}
                        </span>
                        <span className="text-xs text-slate-300">
                          {wheelMeta.short}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-2.5">
                      {renderStepperInput(
                        state.coldBar,
                        (v) => updateWheelField(w, "coldBar", v),
                        (d) => stepWheelField(w, "coldBar", d),
                        `${wheelMeta.code} ${dict.trial.colColdOld}`,
                        "cyan"
                      )}
                    </td>

                    <td className="py-3.5 px-2.5">
                      {renderStepperInput(
                        state.hotTargetBar,
                        (v) => updateWheelField(w, "hotTargetBar", v),
                        (d) => stepWheelField(w, "hotTargetBar", d),
                        `${wheelMeta.code} ${dict.trial.colHotTarget}`,
                        "slate"
                      )}
                    </td>

                    <td className="py-3.5 px-2.5">
                      {renderStepperInput(
                        state.hotActualBar,
                        (v) => updateWheelField(w, "hotActualBar", v),
                        (d) => stepWheelField(w, "hotActualBar", d),
                        `${wheelMeta.code} ${dict.trial.colHotActual}`,
                        "amber"
                      )}
                    </td>

                    <td className="py-3.5 px-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-base font-bold text-emerald-400">
                          {out.coldNewProportionalBar.toFixed(2)}
                        </span>
                        <span
                          className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded border whitespace-nowrap ${
                            Math.abs(propDelta) < 0.005
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                              : propDelta > 0
                                ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                                : "bg-amber-500/10 border-amber-500/30 text-amber-300"
                          }`}
                        >
                          {propDelta >= 0 ? "+" : ""}
                          {propDelta.toFixed(2)} {dict.common.units.bar}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 font-mono tabular-nums text-xs text-slate-400">
                        <span>{out.coldNewLinearBar.toFixed(2)}</span>
                        <span className="text-[11px] text-slate-500">
                          ({linearDelta >= 0 ? "+" : ""}
                          {linearDelta.toFixed(2)})
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-3.5 text-right whitespace-nowrap">
                      <span
                        className={`font-mono tabular-nums text-xs font-semibold px-2 py-0.5 rounded whitespace-nowrap ${
                          Math.abs(hotDiff) <= 0.004
                            ? "bg-emerald-500/15 text-emerald-400"
                            : hotDiff > 0
                              ? "bg-red-500/15 text-red-400"
                              : "bg-cyan-500/15 text-cyan-300"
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

      {/* Prominent Hot-State Bleed / Add-Air Action Guidance Banners */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1 gap-2 flex-wrap">
          <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
            <Wind className="w-3.5 h-3.5 text-amber-400" />
            <span>{dict.trial.guidanceHeading}</span>
          </h3>
          <span className="text-[11px] text-slate-500">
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
                className={`rounded-lg p-3.5 border flex items-start gap-3 ${
                  isBleed
                    ? "bg-amber-500/10 border-amber-500/40"
                    : isAdd
                      ? "bg-cyan-500/10 border-cyan-500/40"
                      : "bg-emerald-500/10 border-emerald-500/40"
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  {isBleed ? (
                    <AlertCircle className="w-4 h-4 text-amber-400" />
                  ) : isAdd ? (
                    <Wind className="w-4 h-4 text-cyan-400" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <span className="font-mono text-xs font-bold text-slate-100">
                      {wheelMeta.code} · {wheelMeta.short}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-300">
                      {fmt(dict.trial.actualVsTarget, {
                        actual: state.hotActualBar.toFixed(2),
                        target: state.hotTargetBar.toFixed(2),
                      })}
                    </span>
                  </div>
                  <p
                    className={`text-xs leading-relaxed font-medium ${
                      isBleed
                        ? "text-amber-200"
                        : isAdd
                          ? "text-cyan-200"
                          : "text-emerald-200"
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
