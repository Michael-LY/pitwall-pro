import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Copy,
  Flame,
  Layers,
  Minus,
  Plus,
  Snowflake,
  Thermometer,
} from "lucide-react";
import { calcFourWheelIdealGas, calcIdealGas } from "../api/tauri";
import type {
  CalcDirection,
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  PressureWarning,
  TyrePreset,
  WheelId,
  WorkbenchState,
} from "../types/telemetry";
import CarChassisSvg, { type ChassisWheelBadge } from "./CarChassisSvg";

export interface IdealGasTabProps {
  workbench: WorkbenchState;
  activePreset: TyrePreset;
  onUpdateWorkbench: (updater: (prev: WorkbenchState) => WorkbenchState) => void;
  onImportToTrial: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const WHEEL_META: Record<
  WheelId,
  { code: string; cn: string; axleMate: WheelId; mateCn: string }
> = {
  fl: { code: "FL", cn: "左前", axleMate: "fr", mateCn: "右前" },
  fr: { code: "FR", cn: "右前", axleMate: "fl", mateCn: "左前" },
  rl: { code: "RL", cn: "左后", axleMate: "rr", mateCn: "右后" },
  rr: { code: "RR", cn: "右后", axleMate: "rl", mateCn: "左后" },
};

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function localFallbackIdealGas(input: IdealGasInput): IdealGasOutput {
  const coldK = Math.max(input.coldTempC + 273.15, 1.0);
  const hotK = Math.max(input.hotTempC + 273.15, 1.0);
  let coldPressureBar = input.inputPressureBar;
  let hotPressureBar = input.inputPressureBar;

  if (input.direction === "HotToCold") {
    hotPressureBar = input.inputPressureBar;
    coldPressureBar =
      (input.inputPressureBar + input.atmPressureBar) * (coldK / hotK) -
      input.atmPressureBar;
  } else {
    coldPressureBar = input.inputPressureBar;
    hotPressureBar =
      (input.inputPressureBar + input.atmPressureBar) * (hotK / coldK) -
      input.atmPressureBar;
  }

  const warnings: PressureWarning[] = [];
  if (input.hotTempC <= input.coldTempC) {
    warnings.push("TempInversion");
  }
  if (coldPressureBar < 0.4) {
    warnings.push("LowPressureRisk");
  }
  if (coldPressureBar > 3.5) {
    warnings.push("HighPressureRisk");
  }

  return {
    coldPressureBar,
    hotPressureBar,
    deltaPBar: hotPressureBar - coldPressureBar,
    warnings,
  };
}

function warningLabel(w: PressureWarning): string {
  switch (w) {
    case "TempInversion":
      return "温度倒挂 (热胎温 ≤ 冷胎温)";
    case "LowPressureRisk":
      return "低压风险 (< 0.40 bar)";
    case "HighPressureRisk":
      return "高压风险 (> 3.50 bar)";
  }
}

export const IdealGasTab: React.FC<IdealGasTabProps> = ({
  workbench,
  activePreset,
  onUpdateWorkbench,
  onImportToTrial,
  onNotify,
}) => {
  const [results, setResults] = useState<FourWheelValues<IdealGasOutput>>(() => ({
    fl: localFallbackIdealGas({
      direction: workbench.calcDirection,
      inputPressureBar:
        workbench.calcDirection === "HotToCold"
          ? workbench.wheels.fl.hotTargetBar
          : workbench.wheels.fl.coldBar,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      atmPressureBar: workbench.atmPressureBar,
    }),
    fr: localFallbackIdealGas({
      direction: workbench.calcDirection,
      inputPressureBar:
        workbench.calcDirection === "HotToCold"
          ? workbench.wheels.fr.hotTargetBar
          : workbench.wheels.fr.coldBar,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      atmPressureBar: workbench.atmPressureBar,
    }),
    rl: localFallbackIdealGas({
      direction: workbench.calcDirection,
      inputPressureBar:
        workbench.calcDirection === "HotToCold"
          ? workbench.wheels.rl.hotTargetBar
          : workbench.wheels.rl.coldBar,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      atmPressureBar: workbench.atmPressureBar,
    }),
    rr: localFallbackIdealGas({
      direction: workbench.calcDirection,
      inputPressureBar:
        workbench.calcDirection === "HotToCold"
          ? workbench.wheels.rr.hotTargetBar
          : workbench.wheels.rr.coldBar,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      atmPressureBar: workbench.atmPressureBar,
    }),
  }));

  const lastInputSigRef = useRef<string>("");

  const inputPayload = useMemo<FourWheelValues<IdealGasInput>>(() => {
    const build = (w: WheelId): IdealGasInput => ({
      direction: workbench.calcDirection,
      inputPressureBar:
        workbench.calcDirection === "HotToCold"
          ? workbench.wheels[w].hotTargetBar
          : workbench.wheels[w].coldBar,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      atmPressureBar: workbench.atmPressureBar,
    });
    return {
      fl: build("fl"),
      fr: build("fr"),
      rl: build("rl"),
      rr: build("rr"),
    };
  }, [
    workbench.calcDirection,
    workbench.coldTempC,
    workbench.hotTempC,
    workbench.atmPressureBar,
    workbench.wheels.fl.coldBar,
    workbench.wheels.fl.hotTargetBar,
    workbench.wheels.fr.coldBar,
    workbench.wheels.fr.hotTargetBar,
    workbench.wheels.rl.coldBar,
    workbench.wheels.rl.hotTargetBar,
    workbench.wheels.rr.coldBar,
    workbench.wheels.rr.hotTargetBar,
  ]);

  const inputSig = useMemo(
    () =>
      [
        workbench.calcDirection,
        workbench.coldTempC.toFixed(1),
        workbench.hotTempC.toFixed(1),
        workbench.atmPressureBar.toFixed(3),
        ...WHEEL_IDS.map((w) => inputPayload[w].inputPressureBar.toFixed(2)),
      ].join("|"),
    [workbench.calcDirection, workbench.coldTempC, workbench.hotTempC, workbench.atmPressureBar, inputPayload]
  );

  useEffect(() => {
    if (lastInputSigRef.current === inputSig) return;
    lastInputSigRef.current = inputSig;
    let cancelled = false;

    const runCalc = async () => {
      let out: FourWheelValues<IdealGasOutput>;
      try {
        out = await calcFourWheelIdealGas(inputPayload);
      } catch {
        // Fallback if invoked outside Tauri runtime preview
        out = {
          fl: localFallbackIdealGas(inputPayload.fl),
          fr: localFallbackIdealGas(inputPayload.fr),
          rl: localFallbackIdealGas(inputPayload.rl),
          rr: localFallbackIdealGas(inputPayload.rr),
        };
      }
      if (cancelled) return;
      setResults(out);

      // Sync computed cold/hotPredicted back to workbench state when changed
      onUpdateWorkbench((prev) => {
        let changed = false;
        const nextWheels = { ...prev.wheels };
        for (const w of WHEEL_IDS) {
          const calcCold = round2(out[w].coldPressureBar);
          const calcHot = round2(out[w].hotPressureBar);
          const cur = prev.wheels[w];
          if (prev.calcDirection === "HotToCold") {
            if (
              Math.abs(cur.coldBar - calcCold) > 0.004 ||
              Math.abs(cur.hotPredictedBar - calcHot) > 0.004
            ) {
              changed = true;
              nextWheels[w] = {
                ...cur,
                coldBar: calcCold,
                hotPredictedBar: calcHot,
              };
            }
          } else {
            if (Math.abs(cur.hotPredictedBar - calcHot) > 0.004) {
              changed = true;
              nextWheels[w] = {
                ...cur,
                hotPredictedBar: calcHot,
              };
            }
          }
        }
        return changed ? { ...prev, wheels: nextWheels } : prev;
      });
    };

    runCalc();
    return () => {
      cancelled = true;
    };
  }, [inputSig, inputPayload, onUpdateWorkbench]);

  const selectedWheel = workbench.selectedWheel;
  const selectedState = workbench.wheels[selectedWheel];
  const selectedResult = results[selectedWheel];

  const getWheelStatusBadge = (w: WheelId): ChassisWheelBadge => {
    const out = results[w];
    if (out.warnings.length > 0) {
      return {
        status: "danger",
        coldBar: out.coldPressureBar,
        hotBar: out.hotPressureBar,
      };
    }
    const hot = out.hotPressureBar;
    const inWindow =
      hot >= activePreset.hotMinBar - 0.001 &&
      hot <= activePreset.hotMaxBar + 0.001;
    return {
      status: inWindow ? "optimal" : "warning",
      coldBar: out.coldPressureBar,
      hotBar: out.hotPressureBar,
    };
  };

  const chassisWheels: FourWheelValues<ChassisWheelBadge> = {
    fl: getWheelStatusBadge("fl"),
    fr: getWheelStatusBadge("fr"),
    rl: getWheelStatusBadge("rl"),
    rr: getWheelStatusBadge("rr"),
  };

  const handleSelectWheel = (wheel: WheelId) => {
    onUpdateWorkbench((prev) => ({ ...prev, selectedWheel: wheel }));
  };

  const handleDirectionChange = (direction: CalcDirection) => {
    onUpdateWorkbench((prev) => ({ ...prev, calcDirection: direction }));
  };

  const handleSelectedPressureChange = async (nextVal: number) => {
    const clamped = round2(Math.min(5.0, Math.max(0.1, nextVal)));
    const w = selectedWheel;
    const singleInput: IdealGasInput = {
      direction: workbench.calcDirection,
      inputPressureBar: clamped,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      atmPressureBar: workbench.atmPressureBar,
    };

    let singleOut: IdealGasOutput;
    try {
      singleOut = await calcIdealGas(singleInput);
    } catch {
      singleOut = localFallbackIdealGas(singleInput);
    }

    setResults((prev) => ({ ...prev, [w]: singleOut }));
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [w]: {
          ...prev.wheels[w],
          coldBar:
            prev.calcDirection === "HotToCold"
              ? round2(singleOut.coldPressureBar)
              : clamped,
          hotTargetBar:
            prev.calcDirection === "HotToCold"
              ? clamped
              : prev.wheels[w].hotTargetBar,
          hotPredictedBar: round2(singleOut.hotPressureBar),
        },
      },
    }));
  };

  const handleSyncAllWheels = () => {
    const src = workbench.wheels[selectedWheel];
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        fl: {
          ...prev.wheels.fl,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
        },
        fr: {
          ...prev.wheels.fr,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
        },
        rl: {
          ...prev.wheels.rl,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
        },
        rr: {
          ...prev.wheels.rr,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
        },
      },
    }));
    onNotify(
      "success",
      `已将 ${WHEEL_META[selectedWheel].code} (${WHEEL_META[selectedWheel].cn}) 压力设定同步至四轮`
    );
  };

  const handleMirrorAxle = () => {
    const meta = WHEEL_META[selectedWheel];
    const mate = meta.axleMate;
    const src = workbench.wheels[selectedWheel];
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [mate]: {
          ...prev.wheels[mate],
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
        },
      },
    }));
    onNotify(
      "success",
      `已将 ${meta.code} (${meta.cn}) 压力对称复制至 ${WHEEL_META[mate].code} (${meta.mateCn})`
    );
  };

  const renderCornerCard = (w: WheelId) => {
    const meta = WHEEL_META[w];
    const out = results[w];
    const isSelected = selectedWheel === w;
    const hasWarning = out.warnings.length > 0;
    const inWindow =
      out.hotPressureBar >= activePreset.hotMinBar - 0.001 &&
      out.hotPressureBar <= activePreset.hotMaxBar + 0.001;

    const deltaPct = Math.min(100, Math.max(0, (out.deltaPBar / 0.8) * 100));

    return (
      <button
        key={w}
        type="button"
        onClick={() => handleSelectWheel(w)}
        className={`w-full text-left rounded-lg p-3.5 transition-all border ${
          isSelected
            ? "bg-[#161E2B] border-amber-500 shadow-[0_0_20px_rgba(245,158,11,0.12)]"
            : hasWarning
              ? "bg-[#121721] border-red-500/50 hover:border-red-400"
              : "bg-[#121721] border-[#1F2937] hover:border-cyan-500/50"
        }`}
      >
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <span
              className={`font-mono text-xs font-bold px-1.5 py-0.5 rounded ${
                isSelected
                  ? "bg-amber-500 text-[#090C10]"
                  : "bg-[#090C10] text-slate-300 border border-[#1F2937]"
              }`}
            >
              {meta.code}
            </span>
            <span className="text-xs font-medium text-slate-300">{meta.cn}</span>
          </div>

          <div className="flex items-center gap-1.5">
            {hasWarning ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/40 text-red-400 text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                风险告警
              </span>
            ) : inWindow ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                窗口内
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                偏离窗口
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 mb-2.5">
          <div className="bg-[#090C10] border border-[#1F2937] rounded px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] text-cyan-400 mb-0.5">
              <Snowflake className="w-3 h-3" />
              <span>冷胎压 (COLD)</span>
            </div>
            <div className="font-mono tabular-nums text-xl font-bold text-slate-100 leading-tight">
              {out.coldPressureBar.toFixed(2)}
              <span className="text-[11px] font-normal text-slate-400 ml-1">
                bar
              </span>
            </div>
          </div>

          <div className="bg-[#090C10] border border-[#1F2937] rounded px-2.5 py-2">
            <div className="flex items-center gap-1 text-[10px] text-amber-400 mb-0.5">
              <Flame className="w-3 h-3" />
              <span>热胎压 (HOT)</span>
            </div>
            <div className="font-mono tabular-nums text-xl font-bold text-amber-400 leading-tight">
              {out.hotPressureBar.toFixed(2)}
              <span className="text-[11px] font-normal text-slate-400 ml-1">
                bar
              </span>
            </div>
          </div>
        </div>

        {/* Delta P Meter */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">热态压升 ΔP</span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                out.deltaPBar < 0 ? "text-red-400" : "text-cyan-400"
              }`}
            >
              {out.deltaPBar >= 0 ? "+" : ""}
              {out.deltaPBar.toFixed(2)} bar
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#090C10] border border-[#1F2937] overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                out.deltaPBar < 0
                  ? "bg-red-500"
                  : isSelected
                    ? "bg-amber-500"
                    : "bg-cyan-500"
              }`}
              style={{ width: `${deltaPct}%` }}
            />
          </div>
        </div>

        {/* Warning LEDs */}
        {hasWarning && (
          <div className="mt-2 pt-2 border-t border-red-500/20 space-y-1">
            {out.warnings.map((warn) => (
              <div
                key={warn}
                className="flex items-center gap-1.5 text-[11px] text-red-400"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>{warningLabel(warn)}</span>
              </div>
            ))}
          </div>
        )}
      </button>
    );
  };

  const activeInputPressure =
    workbench.calcDirection === "HotToCold"
      ? selectedState.hotTargetBar
      : selectedState.coldBar;

  return (
    <div className="h-full flex flex-col lg:flex-row gap-4">
      {/* Left/Center: 4-Wheel Corner Cards + Top-Down Car Chassis SVG */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        {/* Preset & Window Telemetry Strip */}
        <div className="telemetry-card rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-400 font-mono text-[11px] font-semibold">
              {activePreset.category}
            </span>
            <span className="text-sm font-semibold text-slate-100 truncate">
              {activePreset.name}
            </span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">热压目标窗口:</span>
              <span className="font-mono tabular-nums text-emerald-400 font-semibold">
                {activePreset.hotMinBar.toFixed(2)} ~ {activePreset.hotMaxBar.toFixed(2)} bar
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">胎温窗口:</span>
              <span className="font-mono tabular-nums text-cyan-400 font-semibold">
                {activePreset.tempMinC} ~ {activePreset.tempMaxC} °C
              </span>
            </div>
          </div>
        </div>

        {/* 3-Column Interactive Chassis Grid */}
        <div className="flex-1 telemetry-card rounded-lg p-4 grid grid-cols-1 md:grid-cols-[1fr_220px_1fr] gap-4 items-center">
          {/* Left Side Corners (FL + RL) */}
          <div className="flex flex-col gap-4 justify-between h-full">
            {renderCornerCard("fl")}
            {renderCornerCard("rl")}
          </div>

          {/* Center Top-Down Car Chassis */}
          <div className="flex flex-col items-center justify-center py-2">
            <CarChassisSvg
              selectedWheel={selectedWheel}
              onSelectWheel={handleSelectWheel}
              wheels={chassisWheels}
            />
            <div className="mt-2 text-[11px] text-slate-400 text-center">
              点击车轮或卡片切换微调角位
            </div>
          </div>

          {/* Right Side Corners (FR + RR) */}
          <div className="flex flex-col gap-4 justify-between h-full">
            {renderCornerCard("fr")}
            {renderCornerCard("rr")}
          </div>
        </div>
      </div>

      {/* Right: Precision Tuning Panel */}
      <aside className="w-full lg:w-[340px] shrink-0 telemetry-card rounded-lg p-4 flex flex-col gap-4 overflow-y-auto">
        <div className="flex items-center justify-between pb-2.5 border-b border-[#1F2937]">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-amber-500 text-[#090C10] font-mono text-xs font-bold">
              {WHEEL_META[selectedWheel].code}
            </span>
            <h2 className="text-sm font-semibold text-slate-100">
              {WHEEL_META[selectedWheel].cn} 精确调校面板
            </h2>
          </div>
          <span className="font-mono text-[11px] text-cyan-400 tabular-nums">
            P_atm {workbench.atmPressureBar.toFixed(3)} bar
          </span>
        </div>

        {/* Calc Direction Toggle */}
        <div>
          <label className="block text-[11px] text-slate-400 mb-1.5">
            理想气体换算方向 (Ideal Gas)
          </label>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#090C10] border border-[#1F2937]">
            <button
              type="button"
              onClick={() => handleDirectionChange("HotToCold")}
              className={`py-1.5 px-2 rounded text-xs font-medium transition-colors ${
                workbench.calcDirection === "HotToCold"
                  ? "bg-amber-500 text-[#090C10] font-semibold"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              热压 → 算冷压
            </button>
            <button
              type="button"
              onClick={() => handleDirectionChange("ColdToHot")}
              className={`py-1.5 px-2 rounded text-xs font-medium transition-colors ${
                workbench.calcDirection === "ColdToHot"
                  ? "bg-cyan-500 text-[#090C10] font-semibold"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              冷压 → 预测热压
            </button>
          </div>
        </div>

        {/* Active Pressure Input with +/- 0.01 bar Steppers */}
        <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-300">
              {workbench.calcDirection === "HotToCold"
                ? "目标热胎压 (Hot Target)"
                : "设定冷胎压 (Cold Set)"}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              ±0.01 bar
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                handleSelectedPressureChange(activeInputPressure - 0.01)
              }
              className="w-10 h-9 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-200 transition-colors"
              title="-0.01 bar"
            >
              <Minus className="w-4 h-4" />
            </button>
            <div className="flex-1 relative">
              <input
                type="number"
                step="0.01"
                min="0.10"
                max="5.00"
                value={activeInputPressure.toFixed(2)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val)) {
                    handleSelectedPressureChange(val);
                  }
                }}
                className="w-full h-9 bg-[#121721] border border-[#1F2937] focus:border-amber-500 rounded px-3 pr-10 text-center font-mono tabular-nums text-base font-bold text-amber-400 outline-none"
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-slate-400">
                bar
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                handleSelectedPressureChange(activeInputPressure + 0.01)
              }
              className="w-10 h-9 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-200 transition-colors"
              title="+0.01 bar"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Calculated Counterpart Readout */}
          <div className="mt-2.5 pt-2.5 border-t border-[#1F2937] flex items-center justify-between text-xs">
            <span className="text-slate-400">
              {workbench.calcDirection === "HotToCold"
                ? "推荐冷胎压设定:"
                : "热态预测胎压:"}
            </span>
            <span className="font-mono tabular-nums font-bold text-sm text-emerald-400">
              {workbench.calcDirection === "HotToCold"
                ? `${selectedResult.coldPressureBar.toFixed(2)} bar`
                : `${selectedResult.hotPressureBar.toFixed(2)} bar`}
            </span>
          </div>
        </div>

        {/* Shared Tyre Gas Temperatures */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-cyan-400 mb-1.5">
              <Thermometer className="w-3 h-3" />
              <span>冷胎温 (°C)</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateWorkbench((prev) => ({
                    ...prev,
                    coldTempC: Math.max(-20, prev.coldTempC - 1),
                  }))
                }
                className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="number"
                step="1"
                value={workbench.coldTempC}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v)) {
                    onUpdateWorkbench((prev) => ({ ...prev, coldTempC: v }));
                  }
                }}
                className="w-full min-w-0 h-7 bg-[#121721] border border-[#1F2937] focus:border-cyan-500 rounded text-center font-mono tabular-nums text-xs text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  onUpdateWorkbench((prev) => ({
                    ...prev,
                    coldTempC: Math.min(120, prev.coldTempC + 1),
                  }))
                }
                className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-amber-400 mb-1.5">
              <Thermometer className="w-3 h-3" />
              <span>热胎内气 (°C)</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateWorkbench((prev) => ({
                    ...prev,
                    hotTempC: Math.max(-10, prev.hotTempC - 1),
                  }))
                }
                className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="number"
                step="1"
                value={workbench.hotTempC}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v)) {
                    onUpdateWorkbench((prev) => ({ ...prev, hotTempC: v }));
                  }
                }}
                className="w-full min-w-0 h-7 bg-[#121721] border border-[#1F2937] focus:border-amber-500 rounded text-center font-mono tabular-nums text-xs text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  onUpdateWorkbench((prev) => ({
                    ...prev,
                    hotTempC: Math.min(160, prev.hotTempC + 1),
                  }))
                }
                className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Track Name & Tyre Set Code */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              当前赛道 (Track)
            </label>
            <input
              type="text"
              value={workbench.trackName}
              onChange={(e) =>
                onUpdateWorkbench((prev) => ({
                  ...prev,
                  trackName: e.target.value,
                }))
              }
              placeholder="例如: 上海国际赛车场"
              className="w-full h-8 bg-[#090C10] border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 text-xs text-slate-100 outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              胎套编号 (Tyre Set)
            </label>
            <input
              type="text"
              value={workbench.tyreSetCode}
              onChange={(e) =>
                onUpdateWorkbench((prev) => ({
                  ...prev,
                  tyreSetCode: e.target.value,
                }))
              }
              placeholder="例如: SET-01"
              className="w-full h-8 bg-[#090C10] border border-[#1F2937] focus:border-amber-500 rounded px-2.5 font-mono text-xs text-slate-100 outline-none"
            />
          </div>
        </div>

        {/* Batch Sync & Import Actions */}
        <div className="space-y-2 pt-2 border-t border-[#1F2937] mt-auto">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleSyncAllWheels}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded bg-[#090C10] hover:bg-[#192230] border border-[#1F2937] hover:border-cyan-500/50 text-xs font-medium text-slate-200 transition-colors"
            >
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              <span>四轮同步</span>
            </button>
            <button
              type="button"
              onClick={handleMirrorAxle}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded bg-[#090C10] hover:bg-[#192230] border border-[#1F2937] hover:border-amber-500/50 text-xs font-medium text-slate-200 transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-amber-400" />
              <span>同轴对称复制</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onImportToTrial}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded bg-amber-500 hover:bg-amber-400 text-[#090C10] text-xs font-bold transition-colors shadow-sm"
          >
            <span>一键导入试跑修正</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </aside>
    </div>
  );
};

export default IdealGasTab;
