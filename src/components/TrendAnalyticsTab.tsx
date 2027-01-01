import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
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
  AlertTriangle,
  Download,
  Flame,
  Gauge,
  Sparkles,
  Target,
  TrendingUp,
} from "lucide-react";
import {
  exportTrendCsv,
  getTyreSetTrendReport,
  getTyreSetsSummary,
  isTauriRuntime,
  seedDemoTrendLogs,
} from "../api/tauri";
import { useI18n } from "../i18n";
import { QuantizedLineField } from "./QuantizedLineField";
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
  fl: "var(--qlf-chart-1)",
  fr: "var(--qlf-ink)",
  rl: "var(--qlf-chart-2)",
  rr: "var(--qlf-chart-3)",
};

interface ChartRow {
  xLabel: string;
  heatCycleLabel: string;
  sessionName: string;
  trackName: string;
  logDate: string;
  logTime: string;
  ambientTempC: number | null;
  trackTempC: number | null;
  coldBar: number | null;
  hotTargetBar: number | null;
  hotActualBar: number | null;
  deltaPBar: number | null;
  flHot: number | null;
  frHot: number | null;
  rlHot: number | null;
  rrHot: number | null;
  flDeltaP: number | null;
  frDeltaP: number | null;
  rlDeltaP: number | null;
  rrDeltaP: number | null;
}

function toFiniteOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function roundToOrNull(val: number, digits: number): number | null {
  if (!Number.isFinite(val)) return null;
  return Number(val.toFixed(digits));
}

function formatSigned(val: number | null | undefined, digits: number): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  const sign = val >= 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}`;
}

// Mirrors backend `match_preset`: exact case-insensitive, then substring either way.
function matchesPresetCompound(
  compound: string | null | undefined,
  presetName: string
): boolean {
  const trimmed = (compound ?? "").trim();
  const name = presetName.trim();
  if (!trimmed || !name) return false;
  if (trimmed.toLowerCase() === name.toLowerCase()) return true;
  return trimmed.includes(name) || name.includes(trimmed);
}

function buildChartRow(
  node: TrendNode,
  wheelView: WheelViewMode,
  xAxisMode: XAxisMode,
  celsiusUnit: string
): ChartRow {
  const wKey = wheelView === "four" ? "avg" : wheelView;
  const pt = node[wKey];
  const tempLabel = Number.isFinite(node.trackTempC)
    ? `${node.trackTempC.toFixed(1)}${celsiusUnit}`
    : `—${celsiusUnit}`;
  const xLabel =
    xAxisMode === "session"
      ? `${node.heatCycleLabel} · ${node.sessionName}`
      : `${tempLabel} (${node.sessionName})`;

  return {
    xLabel,
    heatCycleLabel: node.heatCycleLabel,
    sessionName: node.sessionName,
    trackName: node.trackName,
    logDate: node.logDate,
    logTime: node.logTime,
    ambientTempC: roundToOrNull(node.ambientTempC, 1),
    trackTempC: roundToOrNull(node.trackTempC, 1),
    coldBar: roundToOrNull(pt.coldBar, 2),
    hotTargetBar: roundToOrNull(pt.hotTargetBar, 2),
    hotActualBar: roundToOrNull(pt.hotActualBar, 2),
    deltaPBar: roundToOrNull(pt.deltaPBar, 2),
    flHot: roundToOrNull(node.fl.hotActualBar, 2),
    frHot: roundToOrNull(node.fr.hotActualBar, 2),
    rlHot: roundToOrNull(node.rl.hotActualBar, 2),
    rrHot: roundToOrNull(node.rr.hotActualBar, 2),
    flDeltaP: roundToOrNull(node.fl.deltaPBar, 2),
    frDeltaP: roundToOrNull(node.fr.deltaPBar, 2),
    rlDeltaP: roundToOrNull(node.rl.deltaPBar, 2),
    rrDeltaP: roundToOrNull(node.rr.deltaPBar, 2),
  };
}

interface PressureTrendChartProps {
  chartData: ChartRow[];
  pressureDomain: [number, number];
  tempDomain: [number, number];
  wheelView: WheelViewMode;
  hotMinBar: number;
  hotMaxBar: number;
  showDots: boolean;
  animateCharts: boolean;
}

const PressureTrendChart = memo(function PressureTrendChart({
  chartData,
  pressureDomain,
  tempDomain,
  wheelView,
  hotMinBar,
  hotMaxBar,
  showDots,
  animateCharts,
}: PressureTrendChartProps) {
  const { dict, fmt } = useI18n();

  const formatPressureTooltip = (
    value: unknown,
    name: unknown
  ): [string, string] => {
    const label = String(name ?? "");
    const num = toFiniteOrNull(value);
    if (num === null) return ["—", label];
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
    <section className="telemetry-card rounded-none border-t-2 border-t-qlf-ink p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-qlf-border">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-qlf-ink">
            {dict.trend.chart1Title}
          </h3>
          <p className="text-[0.8125rem] text-qlf-muted mt-0.5 font-mono tabular-nums">
            {fmt(dict.trend.chart1Subtitle, {
              min: hotMinBar.toFixed(2),
              max: hotMaxBar.toFixed(2),
            })}
          </p>
        </div>
        <span className="text-[0.75rem] font-mono text-qlf-secondary bg-qlf-surface-alt border border-qlf-border px-2 py-1 rounded-[2px]">
          {dict.trend.chart1UnitBadge}
        </span>
      </div>

      <div className="h-[340px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
          <ComposedChart
            data={chartData}
            margin={{ top: 12, right: 20, left: 10, bottom: 8 }}
          >
            <CartesianGrid stroke="var(--qlf-border)" strokeDasharray="2 3" />
            <XAxis
              dataKey="xLabel"
              stroke="var(--qlf-border-strong)"
              minTickGap={24}
              interval="preserveStartEnd"
              tick={{ fill: "var(--qlf-ink-muted)", fontSize: 12 }}
            />
            <YAxis
              yAxisId="pressure"
              width={58}
              stroke="var(--qlf-accent)"
              domain={pressureDomain}
              tick={{ fill: "var(--qlf-ink-muted)", fontSize: 12 }}
              tickFormatter={(v) => {
                const num = toFiniteOrNull(v);
                return num === null ? "" : num.toFixed(2);
              }}
              label={{
                value: dict.trend.yAxisPressure,
                angle: -90,
                position: "insideLeft",
                dx: -6,
                fill: "var(--qlf-ink-muted)",
                fontSize: 12,
              }}
            />
            <YAxis
              yAxisId="temp"
              orientation="right"
              width={54}
              stroke="var(--qlf-alert)"
              domain={tempDomain}
              tick={{ fill: "var(--qlf-ink-muted)", fontSize: 12 }}
              tickFormatter={(v) => {
                const num = toFiniteOrNull(v);
                return num === null ? "" : `${num.toFixed(0)}${dict.common.units.celsius}`;
              }}
              label={{
                value: dict.trend.yAxisTemp,
                angle: 90,
                position: "insideRight",
                dx: 6,
                fill: "var(--qlf-ink-muted)",
                fontSize: 12,
              }}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--qlf-surface)",
                borderColor: "var(--qlf-border-strong)",
                borderRadius: "2px",
                fontSize: "13px",
                color: "var(--qlf-ink)",
                boxShadow: "var(--qlf-shadow)",
              }}
              formatter={formatPressureTooltip}
            />
            <Legend wrapperStyle={{ fontSize: "13px", color: "var(--qlf-ink)" }} />
            <ReferenceArea
              yAxisId="pressure"
              y1={hotMinBar}
              y2={hotMaxBar}
              fill="var(--qlf-chart-5)"
              fillOpacity={0.32}
              stroke="var(--qlf-chart-1)"
              strokeOpacity={0.45}
              strokeDasharray="3 3"
              label={{
                value: fmt(dict.trend.refWindow, {
                  min: hotMinBar.toFixed(2),
                  max: hotMaxBar.toFixed(2),
                }),
                position: "insideBottomLeft",
                dx: 6,
                dy: -2,
                fill: "var(--qlf-accent-text)",
                fontSize: 11,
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
                  isAnimationActive={animateCharts}
                  dot={showDots ? { r: 3.5 } : false}
                />
                <Line
                  yAxisId="pressure"
                  type="monotone"
                  dataKey="frHot"
                  name={dict.trend.legendFrHot}
                  stroke="var(--qlf-ink)"
                  strokeWidth={2.25}
                  isAnimationActive={animateCharts}
                  dot={showDots ? { r: 3.5 } : false}
                />
                <Line
                  yAxisId="pressure"
                  type="monotone"
                  dataKey="rlHot"
                  name={dict.trend.legendRlHot}
                  stroke="var(--qlf-chart-2)"
                  strokeWidth={2.25}
                  isAnimationActive={animateCharts}
                  dot={showDots ? { r: 3.5 } : false}
                />
                <Line
                  yAxisId="pressure"
                  type="monotone"
                  dataKey="rrHot"
                  name={dict.trend.legendRrHot}
                  stroke={WHEEL_COLORS.rr}
                  strokeWidth={2.25}
                  isAnimationActive={animateCharts}
                  dot={showDots ? { r: 3.5 } : false}
                />
              </>
            ) : (
              <>
                <Line
                  yAxisId="pressure"
                  type="monotone"
                  dataKey="coldBar"
                  name={dict.trend.legendCold}
                  stroke="var(--qlf-chart-4)"
                  strokeWidth={2}
                  isAnimationActive={animateCharts}
                  dot={showDots ? { r: 3.5 } : false}
                />
                <Line
                  yAxisId="pressure"
                  type="monotone"
                  dataKey="hotActualBar"
                  name={dict.trend.legendHotActual}
                  stroke="var(--qlf-chart-1)"
                  strokeWidth={2.75}
                  isAnimationActive={animateCharts}
                  dot={showDots ? { r: 4.5 } : false}
                />
                <Line
                  yAxisId="pressure"
                  type="monotone"
                  dataKey="hotTargetBar"
                  name={dict.trend.legendHotTarget}
                  stroke="var(--qlf-ink)"
                  strokeDasharray="5 4"
                  strokeWidth={1.75}
                  isAnimationActive={animateCharts}
                  dot={false}
                />
              </>
            )}

            <Line
              yAxisId="temp"
              type="monotone"
              dataKey="trackTempC"
              name={dict.trend.legendTrackTemp}
              stroke="var(--qlf-chart-3)"
              strokeDasharray="4 3"
              strokeWidth={1.75}
              isAnimationActive={animateCharts}
              dot={showDots ? { r: 2.5 } : false}
            />
            <Line
              yAxisId="temp"
              type="monotone"
              dataKey="ambientTempC"
              name={dict.trend.legendAmbientTemp}
              stroke="var(--qlf-ink-muted)"
              strokeDasharray="2 3"
              strokeWidth={1.5}
              isAnimationActive={animateCharts}
              dot={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
});

interface DeltaPBarChartProps {
  chartData: ChartRow[];
  deltaPDomain: [number, number];
  wheelView: WheelViewMode;
  animateCharts: boolean;
}

const DeltaPBarChart = memo(function DeltaPBarChart({
  chartData,
  deltaPDomain,
  wheelView,
  animateCharts,
}: DeltaPBarChartProps) {
  const { dict, fmt } = useI18n();

  const formatDeltaPTooltip = (val: unknown, name: unknown): [string, string] => {
    const label = String(name ?? "");
    const num = toFiniteOrNull(val);
    if (num === null) return ["—", label];
    return [`${formatSigned(num, 2)} ${dict.common.units.bar}`, label];
  };

  return (
    <section className="telemetry-card rounded-none border-t-2 border-t-qlf-accent p-4">
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-qlf-border">
        <div>
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-qlf-ink">
            {fmt(dict.trend.chart2Title, {
              mode:
                wheelView === "four"
                  ? dict.trend.chart2FourMode
                  : wheelView.toUpperCase(),
            })}
          </h3>
          <p className="text-[0.8125rem] text-qlf-muted mt-0.5">
            {dict.trend.chart2Subtitle}
          </p>
        </div>
        <span className="text-[0.75rem] font-mono text-qlf-accent-text font-semibold">
          {dict.trend.chart2UnitBadge}
        </span>
      </div>

      <div className="h-[240px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
          <BarChart
            data={chartData}
            margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
          >
            <CartesianGrid stroke="var(--qlf-border)" strokeDasharray="2 3" />
            <XAxis
              dataKey="xLabel"
              stroke="var(--qlf-border-strong)"
              minTickGap={24}
              interval="preserveStartEnd"
              tick={{ fill: "var(--qlf-ink-muted)", fontSize: 12 }}
            />
            <YAxis
              stroke="var(--qlf-border-strong)"
              domain={deltaPDomain}
              tick={{ fill: "var(--qlf-ink-muted)", fontSize: 12 }}
              tickFormatter={(v) => {
                const num = toFiniteOrNull(v);
                return num === null ? "" : formatSigned(num, 2);
              }}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--qlf-surface)",
                borderColor: "var(--qlf-border-strong)",
                borderRadius: "2px",
                fontSize: "13px",
                color: "var(--qlf-ink)",
                boxShadow: "var(--qlf-shadow)",
              }}
              formatter={formatDeltaPTooltip}
            />
            <Legend wrapperStyle={{ fontSize: "13px" }} />

            {wheelView === "four" ? (
              <>
                <Bar
                  dataKey="flDeltaP"
                  name={dict.trend.legendFlDeltaP}
                  fill={WHEEL_COLORS.fl}
                  isAnimationActive={animateCharts}
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="frDeltaP"
                  name={dict.trend.legendFrDeltaP}
                  fill="var(--qlf-ink)"
                  isAnimationActive={animateCharts}
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="rlDeltaP"
                  name={dict.trend.legendRlDeltaP}
                  fill="var(--qlf-chart-2)"
                  isAnimationActive={animateCharts}
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="rrDeltaP"
                  name={dict.trend.legendRrDeltaP}
                  fill={WHEEL_COLORS.rr}
                  isAnimationActive={animateCharts}
                  radius={[0, 0, 0, 0]}
                />
              </>
            ) : (
              <Bar
                dataKey="deltaPBar"
                name={dict.trend.legendDeltaP}
                fill="var(--qlf-chart-1)"
                isAnimationActive={animateCharts}
                radius={[0, 0, 0, 0]}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
});

export function TrendAnalyticsTab({
  activePreset,
  activeSetCode,
  activeTrackName,
  refreshTick,
  onSelectSetCode,
  onDataChanged,
  onNotify,
}: TrendAnalyticsTabProps) {
  const { dict, fmt, presetName, locale } = useI18n();
  const baseId = useId();
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const seedingRef = useRef(false);
  const exportingRef = useRef(false);
  const prevActiveSetCodeRef = useRef(activeSetCode);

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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevActiveSetCodeRef.current === activeSetCode) return;
    if (activeSetCode && activeSetCode !== selectedSetCode) {
      setSelectedSetCode(activeSetCode);
      setSelectedTrack("");
      setKnownTracks([]);
      return;
    }
    prevActiveSetCodeRef.current = activeSetCode;
  }, [activeSetCode, selectedSetCode]);

  const loadTrendData = useCallback(async () => {
    const targetSet = (selectedSetCode || activeSetCode || "SET-01").trim();
    if (!targetSet) return;

    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [setsRes, reportRes] = await Promise.all([
        getTyreSetsSummary(),
        getTyreSetTrendReport(targetSet, selectedTrack ? selectedTrack : null),
      ]);
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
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
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onNotify("error", fmt(dict.toasts.loadTrendFailed, { err: msg }));
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [selectedSetCode, activeSetCode, selectedTrack, activeTrackName, onNotify, dict.toasts.loadTrendFailed, fmt]);

  useEffect(() => {
    if (prevActiveSetCodeRef.current !== activeSetCode) return;
    void loadTrendData();
  }, [loadTrendData, refreshTick, activeSetCode]);

  const handleSetCodeChange = (newCode: string) => {
    setSelectedSetCode(newCode);
    setSelectedTrack("");
    setKnownTracks([]);
    onSelectSetCode?.(newCode);
  };

  const handleSeedDemoData = async () => {
    if (seedingRef.current) return;
    seedingRef.current = true;
    const targetSet = (selectedSetCode || activeSetCode || "SET-01").trim();
    setSeeding(true);
    try {
      const inserted = await seedDemoTrendLogs(targetSet, locale);
      if (!mountedRef.current) return;
      onNotify(
        "success",
        fmt(dict.toasts.seededDemoData, { setCode: targetSet, count: inserted })
      );
      onDataChanged();
      await loadTrendData();
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.seedDemoFailed, { err: msg }));
    } finally {
      seedingRef.current = false;
      if (mountedRef.current) {
        setSeeding(false);
      }
    }
  };

  const handleExportTrendCsv = async () => {
    if (!isTauriRuntime()) {
      onNotify("info", dict.trend.exportUnavailable);
      return;
    }
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    const targetSet = (selectedSetCode || activeSetCode || "SET-01").trim();
    try {
      const filePath = await save({
        title: dict.trend.exportDialogTitle,
        defaultPath: `pitwall-trend-${targetSet}.csv`,
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (!filePath) return;
      const count = await exportTrendCsv(
        filePath,
        targetSet,
        selectedTrack || null,
        locale
      );
      if (!mountedRef.current) return;
      onNotify("success", fmt(dict.trend.exportSuccess, { count }));
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.trend.exportFailed, { err: msg }));
    } finally {
      exportingRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
      }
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
        ? [...report.nodes].sort((a, b) => {
            const ta = Number.isFinite(a.trackTempC) ? a.trackTempC : Number.POSITIVE_INFINITY;
            const tb = Number.isFinite(b.trackTempC) ? b.trackTempC : Number.POSITIVE_INFINITY;
            return ta - tb;
          })
        : report.nodes;
    return orderedNodes.map((n) =>
      buildChartRow(n, wheelView, xAxisMode, dict.common.units.celsius)
    );
  }, [report, wheelView, xAxisMode, dict.common.units.celsius]);

  const pressureDomain = useMemo<[number, number]>(() => {
    const vals: number[] = [];
    if (Number.isFinite(activePreset.hotMinBar)) vals.push(activePreset.hotMinBar);
    if (Number.isFinite(activePreset.hotMaxBar)) vals.push(activePreset.hotMaxBar);
    for (const row of chartData) {
      if (wheelView === "four") {
        for (const v of [row.flHot, row.frHot, row.rlHot, row.rrHot]) {
          if (v !== null) vals.push(v);
        }
      } else {
        for (const v of [row.coldBar, row.hotActualBar, row.hotTargetBar]) {
          if (v !== null) vals.push(v);
        }
      }
    }
    if (vals.length === 0) return [0.5, 2.5];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(max - min, 0.2);
    const pad = Math.max(span * 0.1, 0.04);
    return [Number((min - pad).toFixed(2)), Number((max + pad).toFixed(2))];
  }, [chartData, wheelView, activePreset.hotMinBar, activePreset.hotMaxBar]);

  const tempDomain = useMemo<[number, number]>(() => {
    const vals: number[] = [];
    for (const row of chartData) {
      if (row.trackTempC !== null) vals.push(row.trackTempC);
      if (row.ambientTempC !== null) vals.push(row.ambientTempC);
    }
    if (vals.length === 0) return [0, 60];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = Math.max((max - min) * 0.15, 5);
    return [Math.floor(min - pad), Math.ceil(max + pad)];
  }, [chartData]);

  const deltaPDomain = useMemo<[number, number]>(() => {
    const vals: number[] = [0];
    for (const row of chartData) {
      if (wheelView === "four") {
        for (const v of [row.flDeltaP, row.frDeltaP, row.rlDeltaP, row.rrDeltaP]) {
          if (v !== null) vals.push(v);
        }
      } else if (row.deltaPBar !== null) {
        vals.push(row.deltaPBar);
      }
    }
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(max - min, 0.1);
    const pad = span * 0.12;
    const low = min < 0 ? Number((min - pad).toFixed(2)) : 0;
    const high = Number((max + pad).toFixed(2));
    return [low, high <= low ? low + 0.1 : high];
  }, [chartData, wheelView]);

  const hasEnoughNodes = (report?.nodes.length ?? 0) >= 2;
  const showDots = chartData.length <= 40;
  const animateCharts = chartData.length <= 60;

  const wheelViewOptions = useMemo<{ id: WheelViewMode; label: string }[]>(
    () => [
      { id: "avg", label: dict.trend.wheelViews.avg },
      { id: "fl", label: dict.trend.wheelViews.fl },
      { id: "fr", label: dict.trend.wheelViews.fr },
      { id: "rl", label: dict.trend.wheelViews.rl },
      { id: "rr", label: dict.trend.wheelViews.rr },
      { id: "four", label: dict.trend.wheelViews.four },
    ],
    [dict.trend.wheelViews]
  );

  const kpiDerived = useMemo(() => {
    const slopeVal = report?.slopePer10CBar;
    const hasSlope =
      slopeVal !== null &&
      slopeVal !== undefined &&
      Number.isFinite(slopeVal);
    const rSquaredVal = report?.rSquared;
    const rSquaredText = fmt(dict.trend.rSquared, {
      val:
        typeof rSquaredVal === "number" && Number.isFinite(rSquaredVal)
          ? rSquaredVal.toFixed(2)
          : "—",
    });
    const trackSlopeVal = report?.trackTempSlopeBarPerC;
    const trackTempSlopeText =
      typeof trackSlopeVal === "number" && Number.isFinite(trackSlopeVal)
        ? fmt(dict.trend.slopePer10C, {
            sign: trackSlopeVal >= 0 ? "+" : "",
            val: (trackSlopeVal * 10).toFixed(2),
          })
        : "—";
    const hitRateUsesPreset = matchesPresetCompound(
      report?.tyreCompound,
      activePreset.name
    );
    return { hasSlope, rSquaredText, trackTempSlopeText, hitRateUsesPreset };
  }, [
    report,
    activePreset.name,
    dict.trend.rSquared,
    dict.trend.slopePer10C,
    fmt,
  ]);

  const { hasSlope, rSquaredText, trackTempSlopeText, hitRateUsesPreset } =
    kpiDerived;

  return (
    <div className="flex flex-col gap-4 h-full overflow-y-auto pr-1">
      {/* Top Control Bar */}
      <section className="telemetry-card rounded-none p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Tyre Set Selector */}
          <div>
            <label
              htmlFor={`${baseId}-set`}
              className="block text-xs font-mono uppercase tracking-wider text-qlf-muted mb-1"
            >
              {dict.trend.tyreSetLabel}
            </label>
            <select
              id={`${baseId}-set`}
              value={selectedSetCode}
              onChange={(e) => handleSetCodeChange(e.target.value)}
              className="bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono font-bold text-qlf-ink outline-none min-w-[150px]"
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
            <label
              htmlFor={`${baseId}-track`}
              className="block text-xs font-mono uppercase tracking-wider text-qlf-muted mb-1"
            >
              {dict.trend.trackFilterLabel}
            </label>
            <select
              id={`${baseId}-track`}
              value={selectedTrack}
              onChange={(e) => setSelectedTrack(e.target.value)}
              className="bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none min-w-[150px]"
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
            <span className="block text-xs font-mono uppercase tracking-wider text-qlf-muted mb-1">
              {dict.trend.cornerViewLabel}
            </span>
            <div
              role="group"
              aria-label={dict.trend.cornerViewLabel}
              className="inline-flex flex-wrap rounded-[2px] bg-qlf-surface-alt border border-qlf-border p-0.5 gap-0.5"
            >
              {wheelViewOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={wheelView === opt.id}
                  onClick={() => setWheelView(opt.id)}
                  className={`px-2.5 py-1 rounded-[2px] text-[0.8125rem] font-mono transition-colors ${
                    wheelView === opt.id
                      ? "bg-qlf-inv text-qlf-inv-fg font-bold"
                      : "text-qlf-secondary hover:text-qlf-ink hover:bg-qlf-surface"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2 w-full min-[1420px]:w-auto">
          {/* X-Axis Mode Toggle */}
          <div>
            <span className="block text-xs font-mono uppercase tracking-wider text-qlf-muted mb-1">
              {dict.trend.xAxisModeLabel}
            </span>
            <div
              role="group"
              aria-label={dict.trend.xAxisModeLabel}
              className="inline-flex rounded-[2px] bg-qlf-surface-alt border border-qlf-border p-0.5 gap-0.5"
            >
              <button
                type="button"
                aria-pressed={xAxisMode === "session"}
                onClick={() => setXAxisMode("session")}
                className={`px-2.5 py-1 rounded-[2px] text-xs transition-colors ${
                  xAxisMode === "session"
                    ? "bg-qlf-tint text-[#202220] border border-qlf-accent font-semibold"
                    : "text-qlf-secondary hover:text-qlf-ink"
                }`}
              >
                {dict.trend.xAxisSession}
              </button>
              <button
                type="button"
                aria-pressed={xAxisMode === "trackTemp"}
                onClick={() => setXAxisMode("trackTemp")}
                className={`px-2.5 py-1 rounded-[2px] text-xs transition-colors ${
                  xAxisMode === "trackTemp"
                    ? "bg-qlf-tint text-[#202220] border border-qlf-accent font-semibold"
                    : "text-qlf-secondary hover:text-qlf-ink"
                }`}
              >
                {dict.trend.xAxisTrackTemp}
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleExportTrendCsv()}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[2px] bg-qlf-ok-bg border border-qlf-ok text-qlf-ok hover:bg-qlf-surface-alt disabled:opacity-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? dict.trend.exportingCsv : dict.trend.exportCsv}
          </button>
        </div>
      </section>

      {/* 4 KPI Cards — Architectural Top Accent Rule + Oversized Tabular Numerals */}
      <section className="grid grid-cols-1 sm:grid-cols-2 min-[1180px]:grid-cols-4 gap-3">
        <div className="telemetry-card rounded-none border-t-2 border-t-qlf-ink p-4">
          <div className="flex items-center justify-between text-[0.75rem] font-mono uppercase tracking-wider text-qlf-muted mb-2">
            <span>{dict.trend.kpiHeatCycles}</span>
            <Flame className="w-4 h-4 text-qlf-ink shrink-0" />
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums text-qlf-ink leading-none">
            {report?.totalHeatCycles ?? 0}
            <span className="text-xs font-normal text-qlf-muted ml-1.5">
              {dict.common.units.hc}
            </span>
          </div>
          <div className="text-[0.8125rem] text-qlf-secondary mt-2 pt-2 border-t border-qlf-border leading-snug break-words">
            {report?.tyreCompound || presetName(activePreset)}
          </div>
        </div>

        <div className="telemetry-card rounded-none border-t-2 border-t-qlf-accent p-4">
          <div className="flex items-center justify-between text-[0.75rem] font-mono uppercase tracking-wider text-qlf-muted mb-2">
            <span>{dict.trend.kpiAvgDeltaP}</span>
            <Gauge className="w-4 h-4 text-qlf-accent-text shrink-0" />
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums text-qlf-accent-text leading-none">
            {formatSigned(report?.avgDeltaPBar ?? 0, 2)}
            <span className="text-xs font-normal text-qlf-muted ml-1.5">
              {dict.common.units.bar}
            </span>
          </div>
          <div className="text-[0.8125rem] text-qlf-secondary mt-2 pt-2 border-t border-qlf-border font-mono tabular-nums">
            {fmt(dict.trend.validNodes, { count: report?.nodes.length ?? 0 })}
          </div>
        </div>

        <div className="telemetry-card rounded-none border-t-2 border-t-qlf-ok p-4">
          <div className="flex items-center justify-between text-[0.75rem] font-mono uppercase tracking-wider text-qlf-muted mb-2">
            <span>{dict.trend.kpiHitRate}</span>
            <Target className="w-4 h-4 text-qlf-ok shrink-0" />
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums text-qlf-ok leading-none">
            {Number.isFinite(report?.windowHitRatePct ?? 0)
              ? (report?.windowHitRatePct ?? 0).toFixed(1)
              : "—"}
            <span className="text-xs font-normal text-qlf-muted ml-1">%</span>
          </div>
          <div className="text-[0.8125rem] text-qlf-secondary mt-2 pt-2 border-t border-qlf-border font-mono tabular-nums">
            {hitRateUsesPreset
              ? fmt(dict.trend.hitRateWindowPreset, {
                  min: activePreset.hotMinBar.toFixed(2),
                  max: activePreset.hotMaxBar.toFixed(2),
                })
              : dict.trend.hitRateWindowFallback}
          </div>
        </div>

        <div className="telemetry-card rounded-none border-t-2 border-t-qlf-alert p-4">
          <div className="flex items-center justify-between text-[0.75rem] font-mono uppercase tracking-wider text-qlf-muted mb-2">
            <span>{dict.trend.kpiSlope}</span>
            <TrendingUp className="w-4 h-4 text-qlf-alert shrink-0" />
          </div>
          {hasSlope ? (
            <>
              <div className="text-lg font-bold font-mono tabular-nums text-qlf-ink leading-snug">
                {fmt(dict.trend.slopePer10C, {
                  sign: (report?.slopePer10CBar ?? 0) >= 0 ? "+" : "",
                  val: (report?.slopePer10CBar ?? 0).toFixed(2),
                })}
              </div>
              <div className="text-[0.75rem] text-qlf-secondary mt-1.5 font-mono tabular-nums">
                {fmt(dict.trend.slopeRaw, {
                  val:
                    report?.slopeBarPerC !== null &&
                    report?.slopeBarPerC !== undefined &&
                    Number.isFinite(report.slopeBarPerC)
                      ? report.slopeBarPerC.toFixed(4)
                      : "—",
                })}
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-bold text-qlf-ink">
                {dict.trend.insufficientTempDiff}
              </div>
              <div className="text-[0.75rem] text-qlf-muted mt-1">
                {dict.trend.insufficientTempDiffHint}
              </div>
            </>
          )}
          <div className="text-[0.75rem] text-qlf-muted mt-1.5 pt-1.5 border-t border-qlf-border font-mono tabular-nums">
            {rSquaredText}
          </div>
          <div className="text-[0.75rem] text-qlf-muted mt-0.5 font-mono tabular-nums">
            {`${dict.trend.trackTempSlopeLabel}: ${trackTempSlopeText}`}
          </div>
        </div>
      </section>

      {/* Error Banner or Main Chart Area / Empty State */}
      {errorMsg && report && (
        <div
          role="alert"
          className="bg-qlf-alert-bg border border-qlf-alert border-l-[3px] rounded-none px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="text-qlf-alert-text font-mono break-words">{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadTrendData()}
            className="px-2.5 py-1 rounded-[2px] bg-qlf-surface border border-qlf-alert text-qlf-alert-text hover:bg-qlf-alert-bg"
          >
            {dict.common.actions.retry}
          </button>
        </div>
      )}
      {errorMsg && !report ? (
        <section
          role="alert"
          className="telemetry-card rounded-none border-t-2 border-t-qlf-alert p-8 flex flex-col items-center justify-center text-center min-h-[380px]"
        >
          <AlertTriangle className="w-8 h-8 text-qlf-alert mb-3" />
          <h3 className="font-display text-lg font-bold text-qlf-alert-text mb-2">
            {dict.trend.loadErrorTitle}
          </h3>
          <p className="text-xs text-qlf-secondary max-w-lg font-mono mb-5 break-words">
            {errorMsg}
          </p>
          <button
            type="button"
            onClick={() => void loadTrendData()}
            className="px-4 py-2 rounded-[2px] bg-qlf-accent text-qlf-accent-fg hover:bg-qlf-accent-bright text-xs font-bold"
          >
            {dict.common.actions.retry}
          </button>
        </section>
      ) : !hasEnoughNodes ? (
        <section className="relative overflow-hidden telemetry-card rounded-none border-t-2 border-t-qlf-ink p-10 flex flex-col items-center justify-center text-center min-h-[380px]">
          <QuantizedLineField
            variant="hero"
            interactive={true}
            className="absolute inset-0"
          />
          <div className="relative z-10 flex flex-col items-center">
            <div className="w-12 h-12 rounded-[2px] bg-qlf-inv text-qlf-inv-fg flex items-center justify-center mb-4">
              <Activity className="w-6 h-6 text-qlf-tint" />
            </div>
            <h3 className="font-display text-xl font-bold text-qlf-ink mb-2">
              {fmt(dict.trend.emptyTitlePrefix, { code: selectedSetCode })}{" "}
              <span className="font-mono tabular-nums text-qlf-accent-text">
                {report?.nodes.length ?? 0}
              </span>{" "}
              {dict.trend.emptyTitleSuffix}
            </h3>
            <p className="text-xs text-qlf-secondary max-w-xl leading-relaxed mb-5">
              {dict.trend.emptyDesc}
            </p>
            <button
              type="button"
              disabled={seeding || loading}
              onClick={() => void handleSeedDemoData()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[2px] bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg font-bold text-sm disabled:opacity-50 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              {seeding ? dict.trend.seedingDemoBtn : dict.trend.seedDemoBtn}
            </button>
          </div>
        </section>
      ) : (
        <>
          <PressureTrendChart
            chartData={chartData}
            pressureDomain={pressureDomain}
            tempDomain={tempDomain}
            wheelView={wheelView}
            hotMinBar={activePreset.hotMinBar}
            hotMaxBar={activePreset.hotMaxBar}
            showDots={showDots}
            animateCharts={animateCharts}
          />
          <DeltaPBarChart
            chartData={chartData}
            deltaPDomain={deltaPDomain}
            wheelView={wheelView}
            animateCharts={animateCharts}
          />
        </>
      )}
    </div>
  );
}

export default TrendAnalyticsTab;
