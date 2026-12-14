import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPlus,
  Minus,
  Plus,
  RotateCcw,
  Wind,
} from "lucide-react";
import { calcTrialCorrection } from "../api/tauri";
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
}

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

const WHEEL_LABELS: Record<WheelId, { code: string; cn: string }> = {
  fl: { code: "FL", cn: "左前" },
  fr: { code: "FR", cn: "右前" },
  rl: { code: "RL", cn: "左后" },
  rr: { code: "RR", cn: "右后" },
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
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

  let hotActionGuidance: string;
  if (input.hotActualBar > input.hotTargetBar + 0.004) {
    const bleed = input.hotActualBar - input.hotTargetBar;
    hotActionGuidance = `若本节继续跑，请在热态直接放气 ${bleed.toFixed(
      2
    )} bar 至 ${input.hotTargetBar.toFixed(2)} bar（切勿放至冷胎压）`;
  } else if (input.hotActualBar < input.hotTargetBar - 0.004) {
    const add = input.hotTargetBar - input.hotActualBar;
    hotActionGuidance = `热胎压偏低，需补气 ${add.toFixed(
      2
    )} bar 至 ${input.hotTargetBar.toFixed(
      2
    )} bar，或下节提高冷胎压至 ${coldNewProportionalBar.toFixed(2)} bar`;
  } else {
    hotActionGuidance = `热胎压已精准命中目标窗口（${input.hotActualBar.toFixed(
      2
    )} bar），保持当前冷胎压设定`;
  }

  return {
    coldNewProportionalBar,
    adjustmentProportionalBar,
    coldNewLinearBar,
    adjustmentLinearBar,
    bleedOrAddBar,
    hotActionGuidance,
  };
}

export const TrialCorrectionTab: React.FC<TrialCorrectionTabProps> = ({
  workbench,
  onUpdateWorkbench,
  onApplyProportionalCold,
  onOpenRecordHotModal,
}) => {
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

  const [outputs, setOutputs] = useState<FourWheelValues<TrialCorrectionOutput>>(
    () => ({
      fl: localFallbackTrialCorrection(inputs.fl),
      fr: localFallbackTrialCorrection(inputs.fr),
      rl: localFallbackTrialCorrection(inputs.rl),
      rr: localFallbackTrialCorrection(inputs.rr),
    })
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const entries = await Promise.all(
        WHEEL_IDS.map(async (w) => {
          try {
            const res = await calcTrialCorrection(inputs[w]);
            return [w, res] as const;
          } catch {
            return [w, localFallbackTrialCorrection(inputs[w])] as const;
          }
        })
      );
      if (cancelled) return;
      const next = {
        fl: entries[0][1],
        fr: entries[1][1],
        rl: entries[2][1],
        rr: entries[3][1],
      };
      setOutputs(next);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [inputs]);

  const updateWheelField = (
    w: WheelId,
    field: "coldBar" | "hotTargetBar" | "hotActualBar",
    val: number
  ) => {
    const clamped = round2(Math.min(5.0, Math.max(0.1, val)));
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [w]: {
          ...prev.wheels[w],
          [field]: clamped,
        },
      },
    }));
  };

  const handleApplyAll = () => {
    onApplyProportionalCold({
      fl: round2(outputs.fl.coldNewProportionalBar),
      fr: round2(outputs.fr.coldNewProportionalBar),
      rl: round2(outputs.rl.coldNewProportionalBar),
      rr: round2(outputs.rr.coldNewProportionalBar),
    });
  };

  const renderStepperInput = (
    val: number,
    onChange: (next: number) => void,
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
          onClick={() => onChange(val - 0.01)}
          className="w-7 h-7 flex items-center justify-center rounded bg-[#090C10] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 transition-colors"
          title="-0.01 bar"
        >
          <Minus className="w-3 h-3" />
        </button>
        <input
          type="number"
          step="0.01"
          min="0.10"
          max="5.00"
          value={val.toFixed(2)}
          onChange={(e) => {
            const parsed = parseFloat(e.target.value);
            if (Number.isFinite(parsed)) onChange(parsed);
          }}
          className={`w-20 h-7 bg-[#090C10] border border-[#1F2937] focus:border-amber-500 rounded text-center font-mono tabular-nums text-xs font-semibold outline-none ${textColor}`}
        />
        <button
          type="button"
          onClick={() => onChange(val + 0.01)}
          className="w-7 h-7 flex items-center justify-center rounded bg-[#090C10] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 transition-colors"
          title="+0.01 bar"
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
              试跑进站迭代修正 (Trial Run Correction)
            </h2>
            <span className="font-mono text-xs px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 tabular-nums">
              P_atm {workbench.atmPressureBar.toFixed(3)} bar
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            基于精确比例绝对压公式{" "}
            <span className="font-mono text-slate-300">
              P_cold_new = (P_cold_old + P_atm) × (P_hot_target + P_atm) / (P_hot_actual + P_atm) - P_atm
            </span>
            ，消除海拔与高低温非线性误差
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleApplyAll}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded bg-amber-500 hover:bg-amber-400 text-[#090C10] text-xs font-bold transition-colors shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>一键应用比例新冷胎压至工作台</span>
          </button>

          <button
            type="button"
            onClick={onOpenRecordHotModal}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#090C10] hover:bg-[#192230] border border-cyan-500/50 text-cyan-300 text-xs font-semibold transition-colors"
          >
            <ClipboardPlus className="w-3.5 h-3.5" />
            <span>记录本次进站热测</span>
          </button>
        </div>
      </div>

      {/* 4-Wheel Engineering Table */}
      <div className="telemetry-card rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0B0F15] border-b border-[#1F2937] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <th className="py-3 px-4">轮位</th>
                <th className="py-3 px-3">旧冷胎压 Cold Old (bar)</th>
                <th className="py-3 px-3">目标热压 Hot Target (bar)</th>
                <th className="py-3 px-3 text-amber-400">
                  实测热压 Hot Actual (bar)
                </th>
                <th className="py-3 px-3 text-emerald-400">
                  精确比例新冷胎压 (bar)
                </th>
                <th className="py-3 px-3">线性参考值 (bar)</th>
                <th className="py-3 px-4 text-right">热态偏差 (Actual - Target)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2937]">
              {WHEEL_IDS.map((w) => {
                const state = workbench.wheels[w];
                const out = outputs[w];
                const propDelta = out.adjustmentProportionalBar;
                const hotDiff = state.hotActualBar - state.hotTargetBar;

                return (
                  <tr
                    key={w}
                    className="hover:bg-[#161D28]/70 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#090C10] border border-[#1F2937] font-mono text-xs font-bold text-slate-200">
                          {WHEEL_LABELS[w].code}
                        </span>
                        <span className="text-xs text-slate-300">
                          {WHEEL_LABELS[w].cn}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      {renderStepperInput(
                        state.coldBar,
                        (v) => updateWheelField(w, "coldBar", v),
                        "cyan"
                      )}
                    </td>

                    <td className="py-3.5 px-3">
                      {renderStepperInput(
                        state.hotTargetBar,
                        (v) => updateWheelField(w, "hotTargetBar", v),
                        "slate"
                      )}
                    </td>

                    <td className="py-3.5 px-3">
                      {renderStepperInput(
                        state.hotActualBar,
                        (v) => updateWheelField(w, "hotActualBar", v),
                        "amber"
                      )}
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-base font-bold text-emerald-400">
                          {out.coldNewProportionalBar.toFixed(2)}
                        </span>
                        <span
                          className={`font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded border ${
                            Math.abs(propDelta) < 0.005
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                              : propDelta > 0
                                ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
                                : "bg-amber-500/10 border-amber-500/30 text-amber-300"
                          }`}
                        >
                          {propDelta >= 0 ? "+" : ""}
                          {propDelta.toFixed(2)} bar
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-1.5 font-mono tabular-nums text-xs text-slate-400">
                        <span>{out.coldNewLinearBar.toFixed(2)}</span>
                        <span className="text-[11px] text-slate-500">
                          ({out.adjustmentLinearBar >= 0 ? "+" : ""}
                          {out.adjustmentLinearBar.toFixed(2)})
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <span
                        className={`font-mono tabular-nums text-xs font-semibold px-2 py-0.5 rounded ${
                          Math.abs(hotDiff) <= 0.004
                            ? "bg-emerald-500/15 text-emerald-400"
                            : hotDiff > 0
                              ? "bg-red-500/15 text-red-400"
                              : "bg-cyan-500/15 text-cyan-300"
                        }`}
                      >
                        {hotDiff >= 0 ? "+" : ""}
                        {hotDiff.toFixed(2)} bar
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
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
            <Wind className="w-3.5 h-3.5 text-amber-400" />
            <span>维修区热态放气 / 补气作业指令 (Hot-State Action Guidance)</span>
          </h3>
          <span className="text-[11px] text-slate-500">
            注：热态直接微调后请等待 1 圈稳定或同步记录 POST_BLEED 日志
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {WHEEL_IDS.map((w) => {
            const state = workbench.wheels[w];
            const out = outputs[w];
            const isBleed = state.hotActualBar > state.hotTargetBar + 0.004;
            const isAdd = state.hotActualBar < state.hotTargetBar - 0.004;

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
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-mono text-xs font-bold text-slate-100">
                      {WHEEL_LABELS[w].code} · {WHEEL_LABELS[w].cn}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-300">
                      实测 {state.hotActualBar.toFixed(2)} → 目标{" "}
                      {state.hotTargetBar.toFixed(2)} bar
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
                    {out.hotActionGuidance}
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
