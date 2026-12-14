import React, { useEffect, useMemo, useState } from "react";
import { Flame, Minus, Plus, Thermometer } from "lucide-react";
import { calcOmiDiagnosis } from "../api/tauri";
import type {
  FourWheelValues,
  OmiCamberDiagnosis,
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
}

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

interface WheelOrientation {
  code: string;
  cn: string;
  isLeft: boolean;
  columns: Array<{
    key: "tempO" | "tempM" | "tempI";
    short: "O" | "M" | "I";
    label: string;
  }>;
}

const WHEEL_ORIENTATIONS: Record<WheelId, WheelOrientation> = {
  fl: {
    code: "FL",
    cn: "左前轮",
    isLeft: true,
    columns: [
      { key: "tempO", short: "O", label: "外侧" },
      { key: "tempM", short: "M", label: "中间" },
      { key: "tempI", short: "I", label: "内侧" },
    ],
  },
  fr: {
    code: "FR",
    cn: "右前轮",
    isLeft: false,
    columns: [
      { key: "tempI", short: "I", label: "内侧" },
      { key: "tempM", short: "M", label: "中间" },
      { key: "tempO", short: "O", label: "外侧" },
    ],
  },
  rl: {
    code: "RL",
    cn: "左后轮",
    isLeft: true,
    columns: [
      { key: "tempO", short: "O", label: "外侧" },
      { key: "tempM", short: "M", label: "中间" },
      { key: "tempI", short: "I", label: "内侧" },
    ],
  },
  rr: {
    code: "RR",
    cn: "右后轮",
    isLeft: false,
    columns: [
      { key: "tempI", short: "I", label: "内侧" },
      { key: "tempM", short: "M", label: "中间" },
      { key: "tempO", short: "O", label: "外侧" },
    ],
  },
};

function classifyZone(
  temp: number,
  minC: number,
  maxC: number
): OmiZoneStatus {
  if (temp < minC) return "Cold";
  if (temp > maxC) return "Overheat";
  return "Optimal";
}

function localFallbackOmi(input: OmiInput): OmiOutput {
  const idealMidC = (input.tempI + input.tempO) / 2.0;
  const deltaTmC = input.tempM - idealMidC;
  const deltaTioC = input.tempI - input.tempO;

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

  let pressureDiagnosis: OmiPressureDiagnosis = "Optimal";
  let pressureAdvice = "胎面中间接地分布理想 (|ΔTm| ≤ 2.0 °C)";
  if (deltaTmC > 2.0) {
    pressureDiagnosis = "OverInflated";
    pressureAdvice = "胎压偏高，胎面中部鼓起过热，建议降低 0.03 ~ 0.05 bar";
  } else if (deltaTmC < -2.0) {
    pressureDiagnosis = "UnderInflated";
    pressureAdvice = "胎压偏低，胎肩承重过多，建议升高 0.03 ~ 0.05 bar";
  }

  let camberDiagnosis: OmiCamberDiagnosis = "Optimal";
  let camberAdvice = "外倾角温差处于 5.0 ~ 10.0 °C 理想区间";
  if (deltaTioC > 10.0) {
    camberDiagnosis = "ExcessiveNegative";
    camberAdvice = "内侧过热 (ΔTio > 10.0 °C)，负外倾角偏大";
  } else if (deltaTioC < 5.0) {
    camberDiagnosis = "InsufficientNegative";
    camberAdvice = "内外温差不足 (ΔTio < 5.0 °C)，负外倾角偏小或不足";
  }

  return {
    idealMidC,
    deltaTmC,
    deltaTioC,
    zoneStatusI,
    zoneStatusM,
    zoneStatusO,
    pressureDiagnosis,
    pressureAdvice,
    camberDiagnosis,
    camberAdvice,
  };
}

function tempToGradientColor(
  tempC: number,
  minC: number,
  maxC: number
): string {
  if (tempC < minC - 12) return "#2563EB";
  if (tempC < minC) return "#06B6D4";
  if (tempC <= maxC) return "#10B981";
  if (tempC <= maxC + 12) return "#F59E0B";
  return "#EF4444";
}

function zoneTextBadge(status: OmiZoneStatus): {
  label: string;
  cls: string;
} {
  switch (status) {
    case "Cold":
      return {
        label: "偏冷",
        cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
      };
    case "Overheat":
      return {
        label: "过热",
        cls: "bg-red-500/15 text-red-400 border-red-500/30",
      };
    case "Optimal":
    default:
      return {
        label: "理想",
        cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      };
  }
}

function pressureBadgeStyle(diag: OmiPressureDiagnosis): {
  label: string;
  cls: string;
} {
  switch (diag) {
    case "OverInflated":
      return {
        label: "气压偏高 (Over-Inflated)",
        cls: "bg-red-500/15 text-red-300 border-red-500/40",
      };
    case "UnderInflated":
      return {
        label: "气压偏低 (Under-Inflated)",
        cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/40",
      };
    case "Optimal":
    default:
      return {
        label: "胎压接地理想 (Optimal)",
        cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
      };
  }
}

function camberBadgeStyle(diag: OmiCamberDiagnosis): {
  label: string;
  cls: string;
} {
  switch (diag) {
    case "ExcessiveNegative":
      return {
        label: "负外倾偏大 (Excessive Neg)",
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/40",
      };
    case "InsufficientNegative":
      return {
        label: "负外倾不足 (Insufficient Neg)",
        cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/40",
      };
    case "Optimal":
    default:
      return {
        label: "外倾温差理想 (Optimal)",
        cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
      };
  }
}

export const OmiThermalTab: React.FC<OmiThermalTabProps> = ({
  workbench,
  activePreset,
  onUpdateWorkbench,
}) => {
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

  const [outputs, setOutputs] = useState<FourWheelValues<OmiOutput>>(() => ({
    fl: localFallbackOmi(inputs.fl),
    fr: localFallbackOmi(inputs.fr),
    rl: localFallbackOmi(inputs.rl),
    rr: localFallbackOmi(inputs.rr),
  }));

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const entries = await Promise.all(
        WHEEL_IDS.map(async (w) => {
          try {
            const res = await calcOmiDiagnosis(inputs[w]);
            return [w, res] as const;
          } catch {
            return [w, localFallbackOmi(inputs[w])] as const;
          }
        })
      );
      if (cancelled) return;
      setOutputs({
        fl: entries[0][1],
        fr: entries[1][1],
        rl: entries[2][1],
        rr: entries[3][1],
      });
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [inputs]);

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
          [field]: clamped,
        },
      },
    }));
  };

  return (
    <div className="space-y-4">
      {/* Header Legend */}
      <div className="telemetry-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-amber-400" />
            <h2 className="text-base font-bold text-slate-100">
              O-M-I 三点胎温热力诊断 (Pyrometer Thermal Diagnostics)
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            物理朝向对齐维修区针式测温枪顺序：左轮{" "}
            <span className="font-mono text-slate-200">O - M - I</span>{" "}
            （外→中→内），右轮{" "}
            <span className="font-mono text-slate-200">I - M - O</span>{" "}
            （内→中→外）；中间温差{" "}
            <span className="font-mono text-amber-400">
              ΔTm = T_M - (T_I + T_O)/2
            </span>
            ，外倾温差{" "}
            <span className="font-mono text-cyan-400">ΔTio = T_I - T_O</span>
          </p>
        </div>

        <div className="flex items-center gap-3 bg-[#090C10] border border-[#1F2937] rounded-lg px-3 py-2 text-xs">
          <Thermometer className="w-4 h-4 text-emerald-400" />
          <div>
            <div className="text-[10px] text-slate-400">
              {activePreset.name} 工作胎温窗口
            </div>
            <div className="font-mono tabular-nums font-bold text-emerald-400">
              {activePreset.tempMinC} ~ {activePreset.tempMaxC} °C
            </div>
          </div>
        </div>
      </div>

      {/* 4-Wheel O-M-I Grid (FL | FR / RL | RR) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {WHEEL_IDS.map((w) => {
          const orient = WHEEL_ORIENTATIONS[w];
          const wheelState = workbench.wheels[w];
          const out = outputs[w];

          const zoneByKey: Record<"tempO" | "tempM" | "tempI", OmiZoneStatus> =
            {
              tempO: out.zoneStatusO,
              tempM: out.zoneStatusM,
              tempI: out.zoneStatusI,
            };

          const colColors = orient.columns.map((c) =>
            tempToGradientColor(
              wheelState[c.key],
              activePreset.tempMinC,
              activePreset.tempMaxC
            )
          );

          const pBadge = pressureBadgeStyle(out.pressureDiagnosis);
          const cBadge = camberBadgeStyle(out.camberDiagnosis);

          return (
            <div key={w} className="telemetry-card rounded-lg p-4 space-y-3.5">
              {/* Card Title + Orientation Pill */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-amber-500 text-[#090C10] font-mono text-xs font-bold">
                    {orient.code}
                  </span>
                  <span className="text-sm font-semibold text-slate-100">
                    {orient.cn}
                  </span>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#090C10] border border-[#1F2937] text-slate-300">
                    {orient.isLeft ? "O - M - I (左)" : "I - M - O (右)"}
                  </span>
                </div>

                <div className="flex items-center gap-2 font-mono tabular-nums text-xs">
                  <span className="text-slate-400">
                    ΔTm:{" "}
                    <strong
                      className={
                        Math.abs(out.deltaTmC) <= 2.0
                          ? "text-emerald-400"
                          : out.deltaTmC > 2.0
                            ? "text-red-400"
                            : "text-cyan-400"
                      }
                    >
                      {out.deltaTmC >= 0 ? "+" : ""}
                      {out.deltaTmC.toFixed(1)} °C
                    </strong>
                  </span>
                  <span className="text-slate-600">|</span>
                  <span className="text-slate-400">
                    ΔTio:{" "}
                    <strong
                      className={
                        out.deltaTioC >= 5.0 && out.deltaTioC <= 10.0
                          ? "text-emerald-400"
                          : "text-amber-400"
                      }
                    >
                      {out.deltaTioC >= 0 ? "+" : ""}
                      {out.deltaTioC.toFixed(1)} °C
                    </strong>
                  </span>
                </div>
              </div>

              {/* Dynamic Thermal Gradient Ribbon (Blue -> Green -> Red across tread) */}
              <div className="space-y-1.5">
                <div
                  className="h-5 rounded-md border border-[#1F2937] shadow-inner relative overflow-hidden"
                  style={{
                    background: `linear-gradient(90deg, ${colColors[0]} 0%, ${colColors[1]} 50%, ${colColors[2]} 100%)`,
                  }}
                >
                  <div className="absolute inset-0 bg-gradient-to-b from-white/10 to-black/25 pointer-events-none" />
                  <div className="relative h-full grid grid-cols-3 text-[11px] font-mono font-bold text-white drop-shadow">
                    {orient.columns.map((c) => (
                      <div
                        key={c.key}
                        className="flex items-center justify-center border-r last:border-r-0 border-black/20"
                      >
                        {c.short}: {wheelState[c.key].toFixed(0)}°C
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3 Interactive O/M/I Stepper Inputs */}
              <div className="grid grid-cols-3 gap-2.5">
                {orient.columns.map((col) => {
                  const val = wheelState[col.key];
                  const zBadge = zoneTextBadge(zoneByKey[col.key]);

                  return (
                    <div
                      key={col.key}
                      className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-200">
                          <span className="font-mono text-amber-400">
                            {col.short}
                          </span>{" "}
                          · {col.label}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border ${zBadge.cls}`}
                        >
                          {zBadge.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateTemp(w, col.key, val - 1)}
                          className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300"
                          title="-1 °C"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          max="180"
                          value={val}
                          onChange={(e) => {
                            const parsed = parseFloat(e.target.value);
                            if (Number.isFinite(parsed)) {
                              updateTemp(w, col.key, parsed);
                            }
                          }}
                          className="w-full min-w-0 h-7 bg-[#121721] border border-[#1F2937] focus:border-amber-500 rounded text-center font-mono tabular-nums text-sm font-bold text-slate-100 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => updateTemp(w, col.key, val + 1)}
                          className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300"
                          title="+1 °C"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pressure & Camber Diagnosis Badges */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] text-slate-400">胎压接地诊断</span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${pBadge.cls}`}
                    >
                      {pBadge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    {out.pressureAdvice}
                  </p>
                </div>

                <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] text-slate-400">外倾角诊断</span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${cBadge.cls}`}
                    >
                      {cBadge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    {out.camberAdvice}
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
