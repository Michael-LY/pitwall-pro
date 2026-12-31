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
import { calcFourWheelIdealGas, isTauriRuntime } from "../api/tauri";
import { useI18n } from "../i18n";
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
import { TirePressureInput } from "./TirePressureInput";

export interface IdealGasTabProps {
  workbench: WorkbenchState;
  activePreset: TyrePreset;
  onUpdateWorkbench: (updater: (prev: WorkbenchState) => WorkbenchState) => void;
  onImportToTrial: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const AXLE_MATES: Record<WheelId, WheelId> = {
  fl: "fr",
  fr: "fl",
  rl: "rr",
  rr: "rl",
};

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

const WARMER_BLANKET_TEMPS = [60, 70, 80] as const;

function round1(n: number): number {
  const r = Math.round(n * 10) / 10;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function normalizeDisplayZero(n: number, eps = 0.005): number {
  return Math.abs(n) < eps ? 0 : n;
}

interface NumericDraftInputProps {
  value: number;
  decimals?: number;
  min: number;
  max: number;
  step: number | string;
  className: string;
  ariaLabel?: string;
  onCommit: (next: number) => void;
}

function NumericDraftInput({
  value,
  decimals,
  min,
  max,
  step,
  className,
  ariaLabel,
  onCommit,
}: NumericDraftInputProps) {
  const formatVal = (n: number) =>
    decimals !== undefined ? n.toFixed(decimals) : String(n);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatVal(value));

  useEffect(() => {
    if (!focused) {
      setDraft(formatVal(value));
    }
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
        if (Number.isFinite(parsed)) {
          onCommit(parsed);
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed)) {
          onCommit(parsed);
        }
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

export const IdealGasTab: React.FC<IdealGasTabProps> = ({
  workbench,
  activePreset,
  onUpdateWorkbench,
  onImportToTrial,
  onNotify,
}) => {
  const { dict, fmt, presetName, categoryLabel } = useI18n();
  const ipcErrorNotifiedRef = useRef(false);
  const pressureInputRef = useRef<HTMLInputElement | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  // ponytail: ambient mode is a local link, not persisted state. While linked,
  // coldTempC follows workbench.ambientTempC; any manual/blanket edit unlinks it.
  const [ambientLinked, setAmbientLinked] = useState(false);

  useEffect(() => {
    if (!ambientLinked) return;
    const target = round1(Math.min(120, Math.max(-20, workbench.ambientTempC)));
    onUpdateWorkbench((prev) =>
      prev.coldTempC === target ? prev : { ...prev, coldTempC: target }
    );
  }, [ambientLinked, workbench.ambientTempC, onUpdateWorkbench]);

  const inputPayload = useMemo<FourWheelValues<IdealGasInput>>(() => {
    const build = (w: WheelId): IdealGasInput => ({
      direction: workbench.calcDirection,
      inputPressureBar:
        workbench.calcDirection === "HotToCold"
          ? workbench.wheels[w].hotTargetBar
          : workbench.wheels[w].coldBar,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.wheels[w].hotTempC,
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
    workbench.atmPressureBar,
    workbench.wheels,
  ]);

  const inputSig = useMemo(
    () =>
      [
        workbench.calcDirection,
        workbench.coldTempC.toFixed(2),
        workbench.atmPressureBar.toFixed(3),
        ...WHEEL_IDS.map(
          (w) =>
            `${inputPayload[w].inputPressureBar.toFixed(2)}@${inputPayload[w].hotTempC.toFixed(2)}`
        ),
      ].join("|"),
    [workbench.calcDirection, workbench.coldTempC, workbench.atmPressureBar, inputPayload]
  );

  const fallbackResults = useMemo<FourWheelValues<IdealGasOutput>>(
    () => ({
      fl: localFallbackIdealGas(inputPayload.fl),
      fr: localFallbackIdealGas(inputPayload.fr),
      rl: localFallbackIdealGas(inputPayload.rl),
      rr: localFallbackIdealGas(inputPayload.rr),
    }),
    [inputPayload]
  );

  const [ipcState, setIpcState] = useState<{
    sig: string;
    data: FourWheelValues<IdealGasOutput>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const sig = inputSig;

    const runCalc = async () => {
      let out: FourWheelValues<IdealGasOutput>;
      try {
        out = await calcFourWheelIdealGas(inputPayload);
        ipcErrorNotifiedRef.current = false;
      } catch (err) {
        if (isTauriRuntime()) {
          console.error("calc_four_wheel_ideal_gas failed:", err);
          if (!ipcErrorNotifiedRef.current) {
            ipcErrorNotifiedRef.current = true;
            onNotify("error", `IPC Error: ${String(err)}`);
          }
        }
        out = fallbackResults;
      }
      if (cancelled) return;
      setIpcState({ sig, data: out });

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
  }, [inputSig, inputPayload, fallbackResults, onUpdateWorkbench, onNotify]);

  const results = ipcState?.sig === inputSig ? ipcState.data : fallbackResults;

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
    setFocusTick((t) => t + 1);
  };

  useEffect(() => {
    if (focusTick === 0) return;
    const input = pressureInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusTick]);

  const handleDirectionChange = (direction: CalcDirection) => {
    onUpdateWorkbench((prev) => ({ ...prev, calcDirection: direction }));
  };

  const updateSelectedPressure = (computeNext: (cur: number) => number) => {
    onUpdateWorkbench((prev) => {
      const w = prev.selectedWheel;
      const cur =
        prev.calcDirection === "HotToCold"
          ? prev.wheels[w].hotTargetBar
          : prev.wheels[w].coldBar;
      const clamped = round2(Math.min(5.0, Math.max(0.1, computeNext(cur))));
      const singleOut = localFallbackIdealGas({
        direction: prev.calcDirection,
        inputPressureBar: clamped,
        coldTempC: prev.coldTempC,
        hotTempC: prev.wheels[w].hotTempC,
        atmPressureBar: prev.atmPressureBar,
      });

      return {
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
      };
    });
  };

  const handleSelectedPressureChange = (nextVal: number) => {
    updateSelectedPressure(() => nextVal);
  };

  const handleStepSelectedPressure = (delta: number) => {
    updateSelectedPressure((cur) => cur + delta);
  };

  const handleSyncAllWheels = () => {
    const src = workbench.wheels[selectedWheel];
    const wheelLabel = dict.common.wheels[selectedWheel];
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        fl: {
          ...prev.wheels.fl,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
          hotTempC: src.hotTempC,
          kFactor: src.kFactor,
        },
        fr: {
          ...prev.wheels.fr,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
          hotTempC: src.hotTempC,
          kFactor: src.kFactor,
        },
        rl: {
          ...prev.wheels.rl,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
          hotTempC: src.hotTempC,
          kFactor: src.kFactor,
        },
        rr: {
          ...prev.wheels.rr,
          coldBar: src.coldBar,
          hotTargetBar: src.hotTargetBar,
          hotPredictedBar: src.hotPredictedBar,
          hotTempC: src.hotTempC,
          kFactor: src.kFactor,
        },
      },
    }));
    onNotify(
      "success",
      fmt(dict.toasts.syncedAllWheels, {
        code: wheelLabel.code,
        wheel: wheelLabel.short,
      })
    );
  };

  const handleMirrorAxle = () => {
    const mate = AXLE_MATES[selectedWheel];
    const fromLabel = dict.common.wheels[selectedWheel];
    const toLabel = dict.common.wheels[mate];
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
          hotTempC: src.hotTempC,
          kFactor: src.kFactor,
        },
      },
    }));
    onNotify(
      "success",
      fmt(dict.toasts.mirroredAxle, {
        fromCode: fromLabel.code,
        fromWheel: fromLabel.short,
        toCode: toLabel.code,
        toWheel: toLabel.short,
      })
    );
  };

  const handleColdTempChange = (computeNext: (cur: number) => number) => {
    setAmbientLinked(false);
    onUpdateWorkbench((prev) => {
      const clamped = round1(
        Math.min(120, Math.max(-20, computeNext(prev.coldTempC)))
      );
      return prev.coldTempC === clamped
        ? prev
        : { ...prev, coldTempC: clamped };
    });
  };

  const handleSelectWarmerMode = (value: number, ambient: boolean) => {
    setAmbientLinked(ambient);
    const clamped = round1(Math.min(120, Math.max(-20, value)));
    onUpdateWorkbench((prev) =>
      prev.coldTempC === clamped ? prev : { ...prev, coldTempC: clamped }
    );
  };

  const handleSelectedHotTempChange = (nextTemp: number) => {
    const clamped = round1(Math.min(160, Math.max(-10, nextTemp)));
    onUpdateWorkbench((prev) => ({
      ...prev,
      wheels: {
        ...prev.wheels,
        [prev.selectedWheel]: {
          ...prev.wheels[prev.selectedWheel],
          hotTempC: clamped,
        },
      },
    }));
  };

  const handleStepSelectedHotTemp = (delta: number) => {
    onUpdateWorkbench((prev) => {
      const w = prev.selectedWheel;
      const clamped = round1(
        Math.min(160, Math.max(-10, prev.wheels[w].hotTempC + delta))
      );
      return {
        ...prev,
        wheels: {
          ...prev.wheels,
          [w]: {
            ...prev.wheels[w],
            hotTempC: clamped,
          },
        },
      };
    });
  };

  const handleSyncHotTempAll = () => {
    const temp = workbench.wheels[selectedWheel].hotTempC;
    const code = dict.common.wheels[selectedWheel].code;
    onUpdateWorkbench((prev) => ({
      ...prev,
      hotTempC: temp,
      wheels: {
        fl: { ...prev.wheels.fl, hotTempC: temp },
        fr: { ...prev.wheels.fr, hotTempC: temp },
        rl: { ...prev.wheels.rl, hotTempC: temp },
        rr: { ...prev.wheels.rr, hotTempC: temp },
      },
    }));
    onNotify(
      "success",
      fmt(dict.toasts.syncedHotTempAll, {
        code,
        temp: temp.toFixed(0),
      })
    );
  };

  const renderCornerCard = (w: WheelId) => {
    const meta = dict.common.wheels[w];
    const out = results[w];
    const isSelected = selectedWheel === w;
    const hasWarning = out.warnings.length > 0;
    const inWindow =
      out.hotPressureBar >= activePreset.hotMinBar - 0.001 &&
      out.hotPressureBar <= activePreset.hotMaxBar + 0.001;

    const displayDeltaP = normalizeDisplayZero(out.deltaPBar);
    const deltaPct = Math.min(100, Math.max(0, (displayDeltaP / 0.8) * 100));

    return (
      <button
        key={w}
        type="button"
        aria-pressed={isSelected}
        onClick={() => handleSelectWheel(w)}
        className={`w-full text-left rounded-lg p-3 transition-all border ${
          isSelected
            ? "bg-[#161E2B] border-amber-500 shadow-[0_0_20px_rgba(245,158,11,0.12)]"
            : hasWarning
              ? "bg-[#121721] border-red-500/50 hover:border-red-400"
              : "bg-[#121721] border-[#1F2937] hover:border-cyan-500/50"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 mb-2.5">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`font-mono text-xs font-bold px-1.5 py-0.5 rounded ${
                isSelected
                  ? "bg-amber-500 text-[#090C10]"
                  : "bg-[#090C10] text-slate-300 border border-[#1F2937]"
              }`}
            >
              {meta.code}
            </span>
            <span className="text-xs font-medium text-slate-300 whitespace-nowrap">
              {meta.short}
            </span>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap ml-auto">
            <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded bg-[#090C10] border border-[#1F2937] text-amber-300 whitespace-nowrap">
              {fmt(dict.idealGas.cornerHotTempBadge, {
                temp: workbench.wheels[w].hotTempC.toFixed(0),
              })}
            </span>
            {hasWarning ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/40 text-red-400 text-[10px] font-semibold whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                {dict.idealGas.statusRisk}
              </span>
            ) : inWindow ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 text-[10px] font-semibold whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                {dict.idealGas.statusInWindow}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[10px] font-semibold whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                {dict.idealGas.statusOutOfWindow}
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 mb-2.5">
          <div className="bg-[#090C10] border border-[#1F2937] rounded px-2 py-2 min-w-0 flex flex-col justify-between">
            <div className="flex items-center gap-1 text-[10px] text-cyan-400 mb-0.5 leading-tight whitespace-nowrap">
              <Snowflake className="w-3 h-3 shrink-0" />
              <span className="truncate">{dict.idealGas.coldPressureLabel}</span>
            </div>
            <div className="font-mono tabular-nums text-xl font-bold text-slate-100 leading-tight whitespace-nowrap">
              {out.coldPressureBar.toFixed(2)}
              <span className="text-[11px] font-normal text-slate-400 ml-1">
                {dict.common.units.bar}
              </span>
            </div>
          </div>

          <div className="bg-[#090C10] border border-[#1F2937] rounded px-2 py-2 min-w-0 flex flex-col justify-between">
            <div className="flex items-center gap-1 text-[10px] text-amber-400 mb-0.5 leading-tight whitespace-nowrap">
              <Flame className="w-3 h-3 shrink-0" />
              <span className="truncate">{dict.idealGas.hotPressureLabel}</span>
            </div>
            <div className="font-mono tabular-nums text-xl font-bold text-amber-400 leading-tight whitespace-nowrap">
              {out.hotPressureBar.toFixed(2)}
              <span className="text-[11px] font-normal text-slate-400 ml-1">
                {dict.common.units.bar}
              </span>
            </div>
          </div>
        </div>

        {/* Delta P Meter */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">{dict.idealGas.deltaPLabel}</span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                displayDeltaP < 0 ? "text-red-400" : "text-cyan-400"
              }`}
            >
              {displayDeltaP >= 0 ? "+" : ""}
              {displayDeltaP.toFixed(2)} {dict.common.units.bar}
            </span>
          </div>
          <div
            aria-hidden="true"
            className="h-1.5 w-full rounded-full bg-[#090C10] border border-[#1F2937] overflow-hidden"
          >
            <div
              className={`h-full transition-all duration-200 ${
                displayDeltaP < 0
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
          <div
            role="alert"
            className="mt-2 pt-2 border-t border-red-500/20 space-y-1"
          >
            {out.warnings.map((warn) => (
              <div
                key={warn}
                className="flex items-center gap-1.5 text-[11px] text-red-400"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>{dict.common.warnings[warn]}</span>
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
  const selectedWheelMeta = dict.common.wheels[selectedWheel];
  const ambientTargetC = round1(
    Math.min(120, Math.max(-20, workbench.ambientTempC))
  );
  const isTempActive = (val: number) =>
    Math.abs(workbench.coldTempC - val) < 0.05;
  const ambientChipActive = ambientLinked || isTempActive(ambientTargetC);
  const warmerChipClass = (active: boolean) =>
    `w-full px-2 py-1 rounded text-[11px] font-medium border text-center whitespace-nowrap truncate transition-colors ${
      active
        ? "bg-cyan-500 text-[#090C10] border-cyan-400 font-semibold"
        : "bg-[#121721] text-slate-300 border-[#1F2937] hover:border-cyan-500/50 hover:text-slate-100"
    }`;

  return (
    <div className="min-h-full min-[1180px]:h-full flex flex-col min-[1180px]:flex-row gap-3">
      {/* Left/Center: 4-Wheel Corner Cards + Top-Down Car Chassis SVG */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        {/* Preset & Window Telemetry Strip */}
        <div className="telemetry-card rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-400 font-mono text-[11px] font-semibold whitespace-nowrap shrink-0">
              {categoryLabel(activePreset.category)}
            </span>
            <span className="text-sm font-semibold text-slate-100 leading-snug">
              {presetName(activePreset)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-slate-400">
                {dict.idealGas.hotTargetWindow}
              </span>
              <span className="font-mono tabular-nums text-emerald-400 font-semibold">
                {activePreset.hotMinBar.toFixed(2)} ~{" "}
                {activePreset.hotMaxBar.toFixed(2)} {dict.common.units.bar}
              </span>
            </div>
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="text-slate-400">{dict.idealGas.tempWindow}</span>
              <span className="font-mono tabular-nums text-cyan-400 font-semibold">
                {activePreset.tempMinC} ~ {activePreset.tempMaxC}{" "}
                {dict.common.units.celsius}
              </span>
            </div>
          </div>
        </div>

        {/* 3-Column Interactive Chassis Grid */}
        <div className="flex-1 telemetry-card rounded-lg p-4 grid grid-cols-1 md:grid-cols-[1fr_192px_1fr] min-[1360px]:grid-cols-[1fr_224px_1fr] gap-3 min-[1360px]:gap-5 items-center">
          {/* Left Side Corners (FL + RL) */}
          <div className="flex flex-col gap-6 min-[1360px]:gap-8 justify-center">
            {renderCornerCard("fl")}
            {renderCornerCard("rl")}
          </div>

          {/* Center Top-Down Car Chassis */}
          <div className="flex flex-col items-center justify-center py-1">
            <CarChassisSvg
              selectedWheel={selectedWheel}
              onSelectWheel={handleSelectWheel}
              wheels={chassisWheels}
            />
            <div className="mt-2 text-[11px] text-slate-400 text-center leading-snug px-1">
              {dict.chassis.hint}
            </div>
          </div>

          {/* Right Side Corners (FR + RR) */}
          <div className="flex flex-col gap-6 min-[1360px]:gap-8 justify-center">
            {renderCornerCard("fr")}
            {renderCornerCard("rr")}
          </div>
        </div>
      </div>

      {/* Right: Precision Tuning Panel */}
      <aside className="w-full min-[1180px]:w-[324px] min-[1360px]:w-[344px] shrink-0 telemetry-card rounded-lg p-3.5 flex flex-col gap-3.5 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pb-2.5 border-b border-[#1F2937]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded bg-amber-500 text-[#090C10] font-mono text-xs font-bold shrink-0">
              {selectedWheelMeta.code}
            </span>
            <h2 className="text-sm font-semibold text-slate-100 leading-snug">
              {fmt(dict.idealGas.tuningPanelTitle, {
                code: selectedWheelMeta.code,
                wheel: selectedWheelMeta.short,
              })}
            </h2>
          </div>
          <span className="font-mono text-[11px] text-cyan-400 tabular-nums shrink-0 whitespace-nowrap ml-auto">
            {dict.titleBar.atmLabel} {workbench.atmPressureBar.toFixed(3)}{" "}
            {dict.common.units.bar}
          </span>
        </div>

        {/* Calc Direction Toggle */}
        <div>
          <label className="block text-[11px] text-slate-400 mb-1.5">
            {dict.idealGas.calcDirectionLabel}
          </label>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#090C10] border border-[#1F2937]">
            <button
              type="button"
              aria-pressed={workbench.calcDirection === "HotToCold"}
              onClick={() => handleDirectionChange("HotToCold")}
              className={`py-1.5 px-2 rounded text-xs font-medium transition-colors ${
                workbench.calcDirection === "HotToCold"
                  ? "bg-amber-500 text-[#090C10] font-semibold"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {dict.idealGas.dirHotToCold}
            </button>
            <button
              type="button"
              aria-pressed={workbench.calcDirection === "ColdToHot"}
              onClick={() => handleDirectionChange("ColdToHot")}
              className={`py-1.5 px-2 rounded text-xs font-medium transition-colors ${
                workbench.calcDirection === "ColdToHot"
                  ? "bg-cyan-500 text-[#090C10] font-semibold"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {dict.idealGas.dirColdToHot}
            </button>
          </div>
        </div>

        {/* Active Pressure Input with +/- 0.01 bar Steppers */}
        <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-slate-300">
              {workbench.calcDirection === "HotToCold"
                ? dict.idealGas.hotTargetInputLabel
                : dict.idealGas.coldSetInputLabel}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              {dict.idealGas.stepPrecision}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={`${selectedWheelMeta.code} -0.01 ${dict.common.units.bar}`}
              onClick={() => handleStepSelectedPressure(-0.01)}
              className="w-10 h-9 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-200 transition-colors"
              title={`-0.01 ${dict.common.units.bar}`}
            >
              <Minus className="w-4 h-4" />
            </button>
            <div className="flex-1 relative">
              <TirePressureInput
                key={`${selectedWheel}-${workbench.calcDirection}`}
                ref={pressureInputRef}
                value={activeInputPressure}
                step="0.01"
                min={0.1}
                max={5.0}
                ariaLabel={`${selectedWheelMeta.code} ${
                  workbench.calcDirection === "HotToCold"
                    ? dict.idealGas.hotTargetInputLabel
                    : dict.idealGas.coldSetInputLabel
                }`}
                onCommit={handleSelectedPressureChange}
                className="w-full h-9 bg-[#121721] border border-[#1F2937] focus:border-amber-500 rounded px-3 pr-10 text-center font-mono tabular-nums text-base font-bold text-amber-400 outline-none"
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-slate-400 pointer-events-none">
                {dict.common.units.bar}
              </span>
            </div>
            <button
              type="button"
              aria-label={`${selectedWheelMeta.code} +0.01 ${dict.common.units.bar}`}
              onClick={() => handleStepSelectedPressure(0.01)}
              className="w-10 h-9 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-200 transition-colors"
              title={`+0.01 ${dict.common.units.bar}`}
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Calculated Counterpart Readout */}
          <div className="mt-2.5 pt-2.5 border-t border-[#1F2937] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">
              {workbench.calcDirection === "HotToCold"
                ? dict.idealGas.recommendedColdLabel
                : dict.idealGas.predictedHotLabel}
            </span>
            <span className="font-mono tabular-nums font-bold text-sm text-emerald-400 whitespace-nowrap ml-auto">
              {workbench.calcDirection === "HotToCold"
                ? `${selectedResult.coldPressureBar.toFixed(2)} ${dict.common.units.bar}`
                : `${selectedResult.hotPressureBar.toFixed(2)} ${dict.common.units.bar}`}
            </span>
          </div>
        </div>

        {/* Shared Cold Temp & Per-Wheel Hot Gas Temp */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5 flex flex-col justify-between">
              <div className="flex items-center gap-1 text-[11px] text-cyan-400 mb-1.5 leading-tight">
                <Thermometer className="w-3 h-3 shrink-0" />
                <span>{dict.idealGas.coldTempLabel}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`${dict.idealGas.coldTempLabel} -1`}
                  onClick={() => handleColdTempChange((cur) => cur - 1)}
                  className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 shrink-0"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <NumericDraftInput
                  value={workbench.coldTempC}
                  step="1"
                  min={-20}
                  max={120}
                  ariaLabel={dict.idealGas.coldTempLabel}
                  onCommit={(v) => handleColdTempChange(() => v)}
                  className="w-full min-w-0 h-7 bg-[#121721] border border-[#1F2937] focus:border-cyan-500 rounded text-center font-mono tabular-nums text-xs text-slate-100 outline-none"
                />
                <button
                  type="button"
                  aria-label={`${dict.idealGas.coldTempLabel} +1`}
                  onClick={() => handleColdTempChange((cur) => cur + 1)}
                  className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 shrink-0"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5 flex flex-col justify-between">
              <div className="flex items-center gap-1 text-[11px] text-amber-400 mb-1.5 leading-tight">
                <Thermometer className="w-3 h-3 shrink-0" />
                <span>
                  {fmt(dict.idealGas.wheelHotTempLabel, {
                    code: selectedWheelMeta.code,
                  })}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`${fmt(dict.idealGas.wheelHotTempLabel, { code: selectedWheelMeta.code })} -1`}
                  onClick={() => handleStepSelectedHotTemp(-1)}
                  className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 shrink-0"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <NumericDraftInput
                  value={selectedState.hotTempC}
                  step="1"
                  min={-10}
                  max={160}
                  ariaLabel={fmt(dict.idealGas.wheelHotTempLabel, {
                    code: selectedWheelMeta.code,
                  })}
                  onCommit={handleSelectedHotTempChange}
                  className="w-full min-w-0 h-7 bg-[#121721] border border-[#1F2937] focus:border-amber-500 rounded text-center font-mono tabular-nums text-xs text-slate-100 outline-none"
                />
                <button
                  type="button"
                  aria-label={`${fmt(dict.idealGas.wheelHotTempLabel, { code: selectedWheelMeta.code })} +1`}
                  onClick={() => handleStepSelectedHotTemp(1)}
                  className="w-7 h-7 flex items-center justify-center rounded bg-[#121721] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 shrink-0"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Tyre Warmer / Ambient Quick Mode Chips */}
          <div className="bg-[#090C10] border border-[#1F2937] rounded-lg p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-cyan-400 mb-1.5 leading-tight">
              <Snowflake className="w-3 h-3 shrink-0" />
              <span>{dict.idealGas.warmerModesLabel}</span>
            </div>
            <div
              role="group"
              aria-label={dict.idealGas.warmerModesLabel}
              className="grid grid-cols-2 gap-1.5"
            >
              <button
                type="button"
                aria-pressed={ambientChipActive}
                onClick={() => handleSelectWarmerMode(ambientTargetC, true)}
                className={warmerChipClass(ambientChipActive)}
              >
                {dict.idealGas.warmerModeAmbient}
              </button>
              {WARMER_BLANKET_TEMPS.map((temp) => {
                const active = isTempActive(temp);
                return (
                  <button
                    key={temp}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectWarmerMode(temp, false)}
                    className={warmerChipClass(active)}
                  >
                    {fmt(dict.idealGas.warmerModeBlanket, { temp })}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleSyncHotTempAll}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-[#090C10] hover:bg-[#192230] border border-[#1F2937] hover:border-amber-500/40 text-xs font-medium text-amber-300 transition-colors"
          >
            <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{dict.idealGas.syncHotTempAll}</span>
          </button>
        </div>

        {/* Track Name & Tyre Set Code */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor="ideal-track-input"
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.idealGas.trackLabel}
            </label>
            <input
              id="ideal-track-input"
              type="text"
              value={workbench.trackName}
              onChange={(e) =>
                onUpdateWorkbench((prev) => ({
                  ...prev,
                  trackName: e.target.value,
                }))
              }
              placeholder={dict.idealGas.trackPlaceholder}
              className="w-full h-8 bg-[#090C10] border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 text-xs text-slate-100 outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="ideal-set-input"
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.idealGas.tyreSetLabel}
            </label>
            <input
              id="ideal-set-input"
              type="text"
              value={workbench.tyreSetCode}
              onChange={(e) =>
                onUpdateWorkbench((prev) => ({
                  ...prev,
                  tyreSetCode: e.target.value,
                }))
              }
              placeholder={dict.idealGas.tyreSetPlaceholder}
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
              className="flex items-center justify-center gap-1.5 py-2 px-2 rounded bg-[#090C10] hover:bg-[#192230] border border-[#1F2937] hover:border-cyan-500/50 text-xs font-medium text-slate-200 transition-colors leading-tight text-center"
            >
              <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>{dict.idealGas.syncAllWheels}</span>
            </button>
            <button
              type="button"
              onClick={handleMirrorAxle}
              className="flex items-center justify-center gap-1.5 py-2 px-2 rounded bg-[#090C10] hover:bg-[#192230] border border-[#1F2937] hover:border-amber-500/50 text-xs font-medium text-slate-200 transition-colors leading-tight text-center"
            >
              <Copy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{dict.idealGas.mirrorAxle}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onImportToTrial}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded bg-amber-500 hover:bg-amber-400 text-[#090C10] text-xs font-bold transition-colors shadow-sm"
          >
            <span>{dict.idealGas.importToTrial}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </aside>
    </div>
  );
};

export default IdealGasTab;
