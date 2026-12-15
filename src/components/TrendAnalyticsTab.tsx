import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  Flame,
  Gauge,
  Sparkles,
  Target,
  TrendingUp,
} from "lucide-react";
import {
  getTyreSetTrendReport,
  getTyreSetsSummary,
  seedDemoTrendLogs,
} from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  TrendNode,
  TyrePreset,
  TyreSetSummary,
  TyreSetTrendReport,
} from "../types/telemetry";

export interface TrendAnalyticsTabProps {
  activePreset: TyrePreset;
  activeSetCode: string;
  activeTrackName: string;
  refreshTick: number;
  onSelectSetCode?: (setCode: string) => void;
  onDataChanged: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

type WheelViewMode = "avg" | "fl" | "fr" | "rl" | "rr" | "four";
type XAxisMode = "session" | "trackTemp";

const WHEEL_COLORS = {
  fl: "#F59E0B",
  fr: "#06B6D4",
  rl: "#10B981",
  rr: "#A855F7",
};

interface ChartRow {
  xLabel: string;
  heatCycleLabel: string;
  sessionName: string;
  trackName: string;
  logDate: string;
  logTime: string;
  ambientTempC: number;
  trackTempC: number;
  coldBar: number;
  hotTargetBar: number;
  hotActualBar: number;
  deltaPBar: number;
  flHot: number;
  frHot: number;
  rlHot: number;
  rrHot: number;
  flDeltaP: number;
  frDeltaP: number;
  rlDeltaP: number;
  rrDeltaP: number;
}

function buildChartRow(node: TrendNode, wheelView: WheelViewMode, xAxisMode: XAxisMode): ChartRow {
  const wKey = wheelView === "four" ? "avg" : wheelView;
  const pt = node[wKey];
  const xLabel =
    xAxisMode === "session"
      ? `${node.heatCycleLabel} · ${node.sessionName}`
      : `${node.trackTempC.toFixed(1)}°C (${node.sessionName})`;

  return {
    xLabel,
    heatCycleLabel: node.heatCycleLabel,
    sessionName: node.sessionName,
    trackName: node.trackName,
    logDate: node.logDate,
    logTime: node.logTime,
    ambientTempC: Number(node.ambientTempC.toFixed(1)),
    trackTempC: Number(node.trackTempC.toFixed(1)),
    coldBar: Number(pt.coldBar.toFixed(2)),
    hotTargetBar: Number(pt.hotTargetBar.toFixed(2)),
    hotActualBar: Number(pt.hotActualBar.toFixed(2)),
    deltaPBar: Number(pt.deltaPBar.toFixed(2)),
    flHot: Number(node.fl.hotActualBar.toFixed(2)),
    frHot: Number(node.fr.hotActualBar.toFixed(2)),
    rlHot: Number(node.rl.hotActualBar.toFixed(2)),
    rrHot: Number(node.rr.hotActualBar.toFixed(2)),
    flDeltaP: Number(node.fl.deltaPBar.toFixed(2)),
    frDeltaP: Number(node.fr.deltaPBar.toFixed(2)),
    rlDeltaP: Number(node.rl.deltaPBar.toFixed(2)),
    rrDeltaP: Number(node.rr.deltaPBar.toFixed(2)),
  };
}

export function TrendAnalyticsTab({
  activePreset,
  activeSetCode,
  activeTrackName,
  refreshTick,
  onSelectSetCode,
  onDataChanged,
  onNotify,
}: TrendAnalyticsTabProps) {
  const { dict, fmt, presetName } = useI18n();
  const [tyreSets, setTyreSets] = useState<TyreSetSummary[]>([]);
  const [selectedSetCode, setSelectedSetCode] = useState<string>(
    activeSetCode || "SET-01"
  );
  const [selectedTrack, setSelectedTrack] = useState<string>("");
  const [knownTracks, setKnownTracks] = useState<string[]>([]);
  const [wheelView, setWheelView] = useState<WheelViewMode>("avg");
  const [xAxisMode, setXAxisMode] = useState<XAxisMode>("session");

  const [report, setReport] = useState<TyreSetTrendReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);

  useEffect(() => {
    if (activeSetCode && activeSetCode !== selectedSetCode) {
      setSelectedSetCode(activeSetCode);
    }
  }, [activeSetCode]);

  const loadTrendData = useCallback(async () => {
    const targetSet = (selectedSetCode || activeSetCode || "SET-01").trim();
    if (!targetSet) return;

    setLoading(true);
    try {
      const [setsRes, reportRes] = await Promise.all([
        getTyreSetsSummary(),
        getTyreSetTrendReport(targetSet, selectedTrack ? selectedTrack : null),
      ]);
      setTyreSets(setsRes);
      setReport(reportRes);

      if (!selectedTrack) {
        const distinct = Array.from(
          new Set(
            reportRes.nodes
              .map((n) => n.trackName)
              .filter((name) => Boolean(name && name.trim()))
          )
        );
        if (activeTrackName && !distinct.includes(activeTrackName)) {
          distinct.push(activeTrackName);
        }
        setKnownTracks(distinct);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.loadTrendFailed, { err: msg }));
    } finally {
      setLoading(false);
    }
  }, [selectedSetCode, activeSetCode, selectedTrack, activeTrackName, onNotify, dict, fmt]);

  useEffect(() => {
    void loadTrendData();
  }, [loadTrendData, refreshTick]);

  const handleSetCodeChange = (newCode: string) => {
    setSelectedSetCode(newCode);
    setSelectedTrack("");
    onSelectSetCode?.(newCode);
  };

  const handleSeedDemoData = async () => {
    const targetSet = (selectedSetCode || activeSetCode || "SET-01").trim();
    setSeeding(true);
    try {
      const inserted = await seedDemoTrendLogs(targetSet);
      onNotify(
        "success",
        fmt(dict.toasts.seededDemoData, { setCode: targetSet, count: inserted })
      );
      onDataChanged();
      await loadTrendData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.seedDemoFailed, { err: msg }));
    } finally {
      setSeeding(false);
    }
  };

  const setOptions = useMemo(() => {
    const codes = new Set<string>();
    if (selectedSetCode) codes.add(selectedSetCode);
    if (activeSetCode) codes.add(activeSetCode);
    tyreSets.forEach((s) => codes.add(s.setCode));
    if (codes.size === 0) codes.add("SET-01");
    return Array.from(codes);
  }, [tyreSets, selectedSetCode, activeSetCode]);

  const chartData = useMemo<ChartRow[]>(() => {
    if (!report || report.nodes.length === 0) return [];
    const orderedNodes =
      xAxisMode === "trackTemp"
        ? [...report.nodes].sort((a, b) => a.trackTempC - b.trackTempC)
        : report.nodes;
    return orderedNodes.map((n) => buildChartRow(n, wheelView, xAxisMode));
  }, [report, wheelView, xAxisMode]);

  const hasEnoughNodes = (report?.nodes.length ?? 0) >= 2;

  const wheelViewOptions: { id: WheelViewMode; label: string }[] = [
    { id: "avg", label: dict.trend.wheelViews.avg },
    { id: "fl", label: dict.trend.wheelViews.fl },
    { id: "fr", label: dict.trend.wheelViews.fr },
    { id: "rl", label: dict.trend.wheelViews.rl },
    { id: "rr", label: dict.trend.wheelViews.rr },
    { id: "four", label: dict.trend.wheelViews.four },
  ];

  const formatPressureTooltip = (value: unknown, name: unknown): [string, string] => {
    const label = String(name ?? "");
    const num = Number(value);
    if (Number.isNaN(num)) return [String(value ?? ""), label];
    if (
      label === dict.trend.legendTrackTemp ||
      label === dict.trend.legendAmbientTemp ||
      label.includes(dict.common.units.celsius)
    ) {
      return [`${num.toFixed(1)} ${dict.common.units.celsius}`, label];
    }
    return [`${num.toFixed(2)} ${dict.common.units.bar}`, label];
  };

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto pr-1">
      {/* Top Control Bar */}
      <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Tyre Set Selector */}
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
              {dict.trend.tyreSetLabel}
            </label>
            <select
              value={selectedSetCode}
              onChange={(e) => handleSetCodeChange(e.target.value)}
              className="bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono text-amber-300 outline-none min-w-[150px]"
            >
              {setOptions.map((code) => {
                const matched = tyreSets.find((s) => s.setCode === code);
                return (
                  <option key={code} value={code}>
                    {code}
                    {matched ? ` (${matched.heatCycles} ${dict.common.units.hc})` : ""}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Track Selector */}
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
              {dict.trend.trackFilterLabel}
            </label>
            <select
              value={selectedTrack}
              onChange={(e) => setSelectedTrack(e.target.value)}
              className="bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-200 outline-none min-w-[150px]"
            >
              <option value="">{dict.trend.allTracksOption}</option>
              {knownTracks.map((trk) => (
                <option key={trk} value={trk}>
                  {trk}
                </option>
              ))}
            </select>
          </div>

          {/* Wheel View Toggle */}
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
              {dict.trend.cornerViewLabel}
            </label>
            <div className="inline-flex flex-wrap rounded bg-carbon-900 border border-[#1F2937] p-0.5 gap-0.5">
              {wheelViewOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setWheelView(opt.id)}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono transition-colors ${
                    wheelView === opt.id
                      ? "bg-amber-500 text-carbon-950 font-bold"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* X-Axis Mode Toggle */}
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
            {dict.trend.xAxisModeLabel}
          </label>
          <div className="inline-flex rounded bg-carbon-900 border border-[#1F2937] p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setXAxisMode("session")}
              className={`px-2.5 py-1 rounded text-xs transition-colors ${
                xAxisMode === "session"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-medium"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {dict.trend.xAxisSession}
            </button>
            <button
              type="button"
              onClick={() => setXAxisMode("trackTemp")}
              className={`px-2.5 py-1 rounded text-xs transition-colors ${
                xAxisMode === "trackTemp"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-medium"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {dict.trend.xAxisTrackTemp}
            </button>
          </div>
        </div>
      </section>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 min-[1180px]:grid-cols-4 gap-3">
        <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
            <span>{dict.trend.kpiHeatCycles}</span>
            <Flame className="w-4 h-4 text-amber-400 shrink-0" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-100">
            {report?.totalHeatCycles ?? 0}
            <span className="text-xs font-normal text-slate-400 ml-1.5">
              {dict.common.units.hc}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 leading-snug break-words">
            {report?.tyreCompound || presetName(activePreset)}
          </div>
        </div>

        <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
            <span>{dict.trend.kpiAvgDeltaP}</span>
            <Gauge className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-cyan-300">
            +{(report?.avgDeltaPBar ?? 0).toFixed(2)}
            <span className="text-xs font-normal text-slate-400 ml-1.5">
              {dict.common.units.bar}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {fmt(dict.trend.validNodes, { count: report?.nodes.length ?? 0 })}
          </div>
        </div>

        <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
            <span>{dict.trend.kpiHitRate}</span>
            <Target className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
            {(report?.windowHitRatePct ?? 0).toFixed(1)}
            <span className="text-xs font-normal text-slate-400 ml-1">%</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            {fmt(dict.trend.refWindow, {
              min: activePreset.hotMinBar.toFixed(2),
              max: activePreset.hotMaxBar.toFixed(2),
            })}
          </div>
        </div>

        <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
            <span>{dict.trend.kpiSlope}</span>
            <TrendingUp className="w-4 h-4 text-amber-400" />
          </div>
          {report?.slopePer10CBar !== null &&
          report?.slopePer10CBar !== undefined ? (
            <>
              <div className="text-base font-bold font-mono tabular-nums text-amber-300 leading-snug">
                {fmt(dict.trend.slopePer10C, {
                  sign: report.slopePer10CBar >= 0 ? "+" : "",
                  val: report.slopePer10CBar.toFixed(2),
                })}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {fmt(dict.trend.slopeRaw, {
                  val: report.slopeBarPerC?.toFixed(4) ?? "0.0000",
                })}
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-slate-300">
                {dict.trend.insufficientTempDiff}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {dict.trend.insufficientTempDiffHint}
              </div>
            </>
          )}
        </div>
      </section>

      {/* Main Chart Area or Empty State */}
      {!hasEnoughNodes ? (
        <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-8 flex flex-col items-center justify-center text-center min-h-[380px]">
          <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-4">
            <Activity className="w-6 h-6 text-amber-400" />
          </div>
          <h3 className="text-base font-semibold text-slate-100 mb-2">
            {fmt(dict.trend.emptyTitlePrefix, { code: selectedSetCode })}{" "}
            <span className="font-mono tabular-nums text-amber-400">
              {report?.nodes.length ?? 0}
            </span>{" "}
            {dict.trend.emptyTitleSuffix}
          </h3>
          <p className="text-xs text-slate-400 max-w-xl leading-relaxed mb-5">
            {dict.trend.emptyDesc}
          </p>
          <button
            type="button"
            disabled={seeding || loading}
            onClick={() => void handleSeedDemoData()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-carbon-950 font-semibold text-sm shadow-lg shadow-amber-500/20 disabled:opacity-50 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            {seeding ? dict.trend.seedingDemoBtn : dict.trend.seedDemoBtn}
          </button>
        </section>
      ) : (
        <>
          {/* Chart 1: Cold & Hot Pressure + Temp + Target Band */}
          <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  {dict.trend.chart1Title}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums">
                  {fmt(dict.trend.chart1Subtitle, {
                    min: activePreset.hotMinBar.toFixed(2),
                    max: activePreset.hotMaxBar.toFixed(2),
                  })}
                </p>
              </div>
              <span className="text-[11px] font-mono text-slate-400 bg-carbon-900 border border-[#1F2937] px-2 py-1 rounded">
                {dict.trend.chart1UnitBadge}
              </span>
            </div>

            <div className="h-[340px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={chartData}
                  margin={{ top: 12, right: 20, left: 10, bottom: 8 }}
                >
                  <CartesianGrid stroke="#1F2937" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="xLabel"
                    stroke="#94A3B8"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                  />
                  <YAxis
                    yAxisId="pressure"
                    width={58}
                    stroke="#06B6D4"
                    domain={["auto", "auto"]}
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    tickFormatter={(v) => `${Number(v).toFixed(2)}`}
                    label={{
                      value: dict.trend.yAxisPressure,
                      angle: -90,
                      position: "insideLeft",
                      dx: -6,
                      fill: "#94A3B8",
                      fontSize: 11,
                    }}
                  />
                  <YAxis
                    yAxisId="temp"
                    orientation="right"
                    width={54}
                    stroke="#FB7185"
                    domain={["auto", "auto"]}
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    tickFormatter={(v) => `${Number(v).toFixed(0)}°C`}
                    label={{
                      value: dict.trend.yAxisTemp,
                      angle: 90,
                      position: "insideRight",
                      dx: 6,
                      fill: "#94A3B8",
                      fontSize: 11,
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#090C10",
                      borderColor: "#1F2937",
                      borderRadius: "8px",
                      fontSize: "12px",
                      color: "#E2E8F0",
                    }}
                    formatter={formatPressureTooltip}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <ReferenceArea
                    yAxisId="pressure"
                    y1={activePreset.hotMinBar}
                    y2={activePreset.hotMaxBar}
                    fill="#10B981"
                    fillOpacity={0.14}
                    stroke="#10B981"
                    strokeOpacity={0.35}
                    strokeDasharray="3 3"
                    label={{
                      value: fmt(dict.trend.refWindow, {
                        min: activePreset.hotMinBar.toFixed(2),
                        max: activePreset.hotMaxBar.toFixed(2),
                      }),
                      position: "insideTopRight",
                      fill: "#10B981",
                      fontSize: 10,
                    }}
                  />

                  {wheelView === "four" ? (
                    <>
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="flHot"
                        name={dict.trend.legendFlHot}
                        stroke={WHEEL_COLORS.fl}
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                      />
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="frHot"
                        name={dict.trend.legendFrHot}
                        stroke={WHEEL_COLORS.fr}
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                      />
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="rlHot"
                        name={dict.trend.legendRlHot}
                        stroke={WHEEL_COLORS.rl}
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                      />
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="rrHot"
                        name={dict.trend.legendRrHot}
                        stroke={WHEEL_COLORS.rr}
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                      />
                    </>
                  ) : (
                    <>
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="coldBar"
                        name={dict.trend.legendCold}
                        stroke="#06B6D4"
                        strokeWidth={2}
                        dot={{ r: 3.5 }}
                      />
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="hotActualBar"
                        name={dict.trend.legendHotActual}
                        stroke="#F59E0B"
                        strokeWidth={2.5}
                        dot={{ r: 4.5 }}
                      />
                      <Line
                        yAxisId="pressure"
                        type="monotone"
                        dataKey="hotTargetBar"
                        name={dict.trend.legendHotTarget}
                        stroke="#10B981"
                        strokeDasharray="5 4"
                        strokeWidth={1.75}
                        dot={false}
                      />
                    </>
                  )}

                  <Line
                    yAxisId="temp"
                    type="monotone"
                    dataKey="trackTempC"
                    name={dict.trend.legendTrackTemp}
                    stroke="#FB7185"
                    strokeDasharray="4 3"
                    strokeWidth={1.75}
                    dot={{ r: 2.5 }}
                  />
                  <Line
                    yAxisId="temp"
                    type="monotone"
                    dataKey="ambientTempC"
                    name={dict.trend.legendAmbientTemp}
                    stroke="#94A3B8"
                    strokeDasharray="2 3"
                    strokeWidth={1.5}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Chart 2: Per-Session Delta-P Bar Chart */}
          <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  {fmt(dict.trend.chart2Title, {
                    mode:
                      wheelView === "four"
                        ? dict.trend.chart2FourMode
                        : wheelView.toUpperCase(),
                  })}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {dict.trend.chart2Subtitle}
                </p>
              </div>
              <span className="text-[11px] font-mono text-cyan-300">
                {dict.trend.chart2UnitBadge}
              </span>
            </div>

            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                >
                  <CartesianGrid stroke="#1F2937" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="xLabel"
                    stroke="#94A3B8"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                  />
                  <YAxis
                    stroke="#94A3B8"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    tickFormatter={(v) => `+${Number(v).toFixed(2)}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#090C10",
                      borderColor: "#1F2937",
                      borderRadius: "8px",
                      fontSize: "12px",
                      color: "#E2E8F0",
                    }}
                    formatter={(val: unknown, name: unknown) => [
                      `+${Number(val).toFixed(2)} ${dict.common.units.bar}`,
                      String(name ?? ""),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />

                  {wheelView === "four" ? (
                    <>
                      <Bar
                        dataKey="flDeltaP"
                        name={dict.trend.legendFlDeltaP}
                        fill={WHEEL_COLORS.fl}
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="frDeltaP"
                        name={dict.trend.legendFrDeltaP}
                        fill={WHEEL_COLORS.fr}
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="rlDeltaP"
                        name={dict.trend.legendRlDeltaP}
                        fill={WHEEL_COLORS.rl}
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="rrDeltaP"
                        name={dict.trend.legendRrDeltaP}
                        fill={WHEEL_COLORS.rr}
                        radius={[3, 3, 0, 0]}
                      />
                    </>
                  ) : (
                    <Bar
                      dataKey="deltaPBar"
                      name={dict.trend.legendDeltaP}
                      fill="#F59E0B"
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export default TrendAnalyticsTab;
