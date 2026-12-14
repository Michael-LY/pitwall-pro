import { useCallback, useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowUpRight,
  Calendar,
  Download,
  Filter,
  Flame,
  Layers,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import {
  deleteMeasurementLog,
  exportLogsCsv,
  getTyreSetsSummary,
  queryMeasurementLogs,
} from "../api/tauri";
import type {
  LogQueryFilter,
  MeasurementLog,
  MeasurementStage,
  TyreSetSummary,
  WheelId,
  WheelMeasurement,
} from "../types/telemetry";

export interface HistoryLogTabProps {
  activeSetCode: string;
  activeTrackName: string;
  refreshTick: number;
  onBackfillLog: (log: MeasurementLog) => void;
  onDataChanged: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const STAGE_META: Record<
  MeasurementStage,
  { label: string; short: string; className: string }
> = {
  COLD_SET: {
    label: "COLD_SET · 冷态设定",
    short: "COLD_SET",
    className: "bg-cyan-500/15 text-cyan-400 border-cyan-500/35",
  },
  HOT_PIT_IN: {
    label: "HOT_PIT_IN · 进站热测",
    short: "HOT_PIT_IN",
    className: "bg-amber-500/15 text-amber-400 border-amber-500/35",
  },
  POST_BLEED: {
    label: "POST_BLEED · 放气修正",
    short: "POST_BLEED",
    className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/35",
  },
};

const WHEEL_LABELS: { id: WheelId; title: string }[] = [
  { id: "fl", title: "FL 左前" },
  { id: "fr", title: "FR 右前" },
  { id: "rl", title: "RL 左后" },
  { id: "rr", title: "RR 右后" },
];

function formatBar(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val.toFixed(2)} bar`;
}

function formatOmi(w: WheelMeasurement): string {
  if (w.tempI === null && w.tempM === null && w.tempO === null) {
    return "— / — / — °C";
  }
  const i = w.tempI !== null ? w.tempI.toFixed(0) : "—";
  const m = w.tempM !== null ? w.tempM.toFixed(0) : "—";
  const o = w.tempO !== null ? w.tempO.toFixed(0) : "—";
  return `${i} / ${m} / ${o} °C`;
}

export function HistoryLogTab({
  activeSetCode,
  activeTrackName,
  refreshTick,
  onBackfillLog,
  onDataChanged,
  onNotify,
}: HistoryLogTabProps) {
  const [tyreSets, setTyreSets] = useState<TyreSetSummary[]>([]);
  const [logs, setLogs] = useState<MeasurementLog[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);

  const [selectedSetCode, setSelectedSetCode] = useState<string>("");
  const [sessionName, setSessionName] = useState<string>("");
  const [trackName, setTrackName] = useState<string>("");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [keyword, setKeyword] = useState<string>("");

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const buildFilter = useCallback((): LogQueryFilter => {
    return {
      tyreSetCode: selectedSetCode.trim() || null,
      sessionName: sessionName.trim() || null,
      trackName: trackName.trim() || null,
      startDate: startDate.trim() || null,
      endDate: endDate.trim() || null,
      keyword: keyword.trim() || null,
    };
  }, [selectedSetCode, sessionName, trackName, startDate, endDate, keyword]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [setsRes, logsRes] = await Promise.all([
        getTyreSetsSummary(),
        queryMeasurementLogs(buildFilter()),
      ]);
      setTyreSets(setsRes);
      setLogs(logsRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", `加载遥测历史记录失败: ${msg}`);
    } finally {
      setLoading(false);
    }
  }, [buildFilter, onNotify]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadData, refreshTick]);

  const handleToggleSetFilter = (setCode: string) => {
    setSelectedSetCode((prev) => (prev === setCode ? "" : setCode));
  };

  const handleResetFilters = () => {
    setSelectedSetCode("");
    setSessionName("");
    setTrackName("");
    setStartDate("");
    setEndDate("");
    setKeyword("");
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const filePath = await save({
        defaultPath: "pitwall_telemetry_logs.csv",
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (!filePath) {
        setExporting(false);
        return;
      }
      const count = await exportLogsCsv(buildFilter(), filePath);
      onNotify("success", `成功导出 ${count} 条遥测记录至 CSV`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", `导出 CSV 失败: ${msg}`);
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteLog = async (id: number) => {
    setDeletingId(id);
    try {
      await deleteMeasurementLog(id);
      setConfirmDeleteId(null);
      onNotify("success", `已删除测量记录 #${id}`);
      onDataChanged();
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", `删除记录失败: ${msg}`);
    } finally {
      setDeletingId(null);
    }
  };

  const hasActiveFilter = Boolean(
    selectedSetCode ||
      sessionName ||
      trackName ||
      startDate ||
      endDate ||
      keyword
  );

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Top Tyre Set Ledger */}
      <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              胎套寿命台账 / TYRE SET LEDGER
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-slate-400 bg-carbon-900 border border-[#1F2937] px-2 py-0.5 rounded">
              {tyreSets.length} 套在册
            </span>
          </div>
          <div className="flex items-center gap-2">
            {activeSetCode && (
              <button
                type="button"
                onClick={() => handleToggleSetFilter(activeSetCode)}
                className={`text-xs px-2.5 py-1 rounded border transition-colors font-mono ${
                  selectedSetCode === activeSetCode
                    ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                    : "bg-carbon-900 border-[#1F2937] text-slate-300 hover:border-amber-500/40"
                }`}
              >
                当前工作台: {activeSetCode}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedSetCode("")}
              className={`text-xs px-2.5 py-1 rounded border transition-colors ${
                selectedSetCode === ""
                  ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-medium"
                  : "bg-carbon-900 border-[#1F2937] text-slate-400 hover:text-slate-200"
              }`}
            >
              全部胎套
            </button>
          </div>
        </div>

        {tyreSets.length === 0 ? (
          <div className="text-xs text-slate-500 py-3 px-2 border border-dashed border-[#1F2937] rounded bg-carbon-900/50">
            暂无已入库胎套台账。点击顶部「+ 记录测量」保存首条冷态/热态记录后将自动建立胎套寿命档案。
          </div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1.5">
            {tyreSets.map((setItem) => {
              const isSelected = selectedSetCode === setItem.setCode;
              const isActiveWorkbench = activeSetCode === setItem.setCode;
              return (
                <button
                  key={setItem.id}
                  type="button"
                  onClick={() => handleToggleSetFilter(setItem.setCode)}
                  className={`min-w-[220px] shrink-0 text-left rounded-lg p-3 border transition-all ${
                    isSelected
                      ? "bg-amber-500/10 border-amber-500 shadow-[0_0_0_1px_rgba(245,158,11,0.25)]"
                      : "bg-carbon-900/90 border-[#1F2937] hover:border-slate-600"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-mono tabular-nums text-sm font-bold text-slate-100 truncate">
                      {setItem.setCode}
                    </span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
                      <Flame className="w-3 h-3" />
                      {setItem.heatCycles} HC
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 truncate mb-2">
                    {setItem.compound || "未指定配方"}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 pt-1.5 border-t border-[#1F2937]">
                    <span>{setItem.totalLogs} 条日志</span>
                    <span>
                      {setItem.lastUsedDate ? setItem.lastUsedDate : "—"}
                    </span>
                  </div>
                  {isActiveWorkbench && (
                    <div className="mt-1.5 text-[10px] font-mono uppercase tracking-wider text-cyan-400">
                      ● ACTIVE SET
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Filter Bar & CSV Export */}
      <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              多维筛选与导出
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              匹配 {logs.length} 条记录
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activeTrackName && trackName !== activeTrackName && (
              <button
                type="button"
                onClick={() => setTrackName(activeTrackName)}
                className="text-xs px-2.5 py-1.5 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:border-cyan-500/40 transition-colors"
              >
                仅看当前赛道 ({activeTrackName})
              </button>
            )}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重置筛选
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? "导出中..." : "导出 Excel CSV"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              胎套编号 (Set Code)
            </label>
            <input
              type="text"
              value={selectedSetCode}
              onChange={(e) => setSelectedSetCode(e.target.value)}
              placeholder="如 SET-01"
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              节次 (Session)
            </label>
            <input
              type="text"
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="FP1 / Qualifying"
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              赛道名称
            </label>
            <input
              type="text"
              value={trackName}
              onChange={(e) => setTrackName(e.target.value)}
              placeholder="全部赛道"
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              起始日期
            </label>
            <div className="relative">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              结束日期
            </label>
            <div className="relative">
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              关键词 (配方/备注)
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索备注、配方..."
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded pl-8 pr-2.5 py-1.5 text-xs text-slate-100 outline-none"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Log Cards List */}
      <section className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
        {loading && logs.length === 0 ? (
          <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-8 text-center text-xs text-slate-400 font-mono">
            正在查询 SQLite 遥测数据库...
          </div>
        ) : logs.length === 0 ? (
          <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-10 text-center">
            <Calendar className="w-8 h-8 text-slate-600 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-300 mb-1">
              {hasActiveFilter ? "当前筛选条件下无匹配日志" : "遥测数据库暂无测量记录"}
            </div>
            <p className="text-xs text-slate-500 mb-4">
              {hasActiveFilter
                ? "请放宽日期、赛道或关键词条件，或重置筛选。"
                : "可通过顶部「+ 记录测量」保存进站胎压与三点胎温，或在「趋势分析图表」中生成演示数据。"}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25"
              >
                清除全部筛选条件
              </button>
            )}
          </div>
        ) : (
          logs.map((log) => {
            const stageInfo = STAGE_META[log.stage];
            const isConfirmingDelete = confirmDeleteId === log.id;
            const isDeleting = deletingId === log.id;

            return (
              <article
                key={log.id}
                className="bg-[#121721] border border-[#1F2937] hover:border-slate-700 rounded-lg p-4 transition-colors"
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1F2937]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-200 bg-carbon-900 border border-[#1F2937] px-2 py-1 rounded">
                      #{log.id} · {log.logDate} {log.logTime}
                    </span>
                    <span className="text-xs font-semibold text-white bg-slate-800/80 border border-slate-700 px-2 py-1 rounded">
                      {log.trackName || "未指定赛道"}
                    </span>
                    <span className="text-xs font-mono font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded">
                      {log.sessionName}
                    </span>
                    <span
                      className={`text-[11px] font-mono font-semibold border px-2 py-1 rounded ${stageInfo.className}`}
                    >
                      {stageInfo.label}
                    </span>
                    <span className="text-xs font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-2 py-1 rounded">
                      {log.tyreSetCode}
                    </span>
                    {log.tyreCompound && (
                      <span className="text-xs text-slate-400">
                        {log.tyreCompound}
                      </span>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onBackfillLog(log)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 transition-colors"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      回填至计算器
                    </button>

                    {isConfirmingDelete ? (
                      <div className="inline-flex items-center gap-1.5 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteLog(log.id)}
                          className="text-xs font-semibold text-red-400 hover:text-red-300 disabled:opacity-50"
                        >
                          {isDeleting ? "删除中..." : "确认删除"}
                        </button>
                        <span className="text-slate-600">|</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-xs text-slate-400 hover:text-slate-200"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(log.id)}
                        title="删除此条测量记录"
                        className="inline-flex items-center gap-1 text-xs px-2 py-1.5 rounded bg-carbon-900 border border-[#1F2937] text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Environment Metrics Strip */}
                <div className="flex flex-wrap items-center gap-4 py-2 text-xs text-slate-400">
                  <div>
                    环境气温:{" "}
                    <span className="font-mono tabular-nums text-slate-200 font-medium">
                      {log.ambientTempC.toFixed(1)} °C
                    </span>
                  </div>
                  <div>
                    赛道表面:{" "}
                    <span className="font-mono tabular-nums text-amber-300 font-medium">
                      {log.trackTempC.toFixed(1)} °C
                    </span>
                  </div>
                  <div>
                    大气基准压:{" "}
                    <span className="font-mono tabular-nums text-cyan-300 font-medium">
                      {log.atmPressureBar.toFixed(3)} bar
                    </span>
                  </div>
                </div>

                {/* Compact 4-Wheel Matrix */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 mt-1">
                  {WHEEL_LABELS.map(({ id, title }) => {
                    const w = log[id];
                    const deltaP =
                      w.hotActualBar !== null
                        ? w.hotActualBar - w.coldBar
                        : null;
                    const diffTarget =
                      w.hotActualBar !== null
                        ? w.hotActualBar - w.hotTargetBar
                        : null;

                    return (
                      <div
                        key={id}
                        className="bg-carbon-900/90 border border-[#1F2937] rounded px-3 py-2"
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-mono font-semibold text-slate-300">
                            {title}
                          </span>
                          {deltaP !== null && (
                            <span className="text-[11px] font-mono tabular-nums text-cyan-400">
                              ΔP {deltaP >= 0 ? "+" : ""}
                              {deltaP.toFixed(2)} bar
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[11px] mb-1">
                          <div>
                            <div className="text-slate-500">冷胎</div>
                            <div className="font-mono tabular-nums text-slate-200 font-medium">
                              {formatBar(w.coldBar)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">目标热态</div>
                            <div className="font-mono tabular-nums text-emerald-400 font-medium">
                              {formatBar(w.hotTargetBar)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">实测热态</div>
                            <div
                              className={`font-mono tabular-nums font-semibold ${
                                w.hotActualBar === null
                                  ? "text-slate-500"
                                  : diffTarget !== null &&
                                      Math.abs(diffTarget) <= 0.03
                                    ? "text-emerald-300"
                                    : "text-amber-300"
                              }`}
                            >
                              {formatBar(w.hotActualBar)}
                            </div>
                          </div>
                        </div>
                        <div className="pt-1 border-t border-[#1F2937] flex items-center justify-between text-[11px]">
                          <span className="text-slate-500">I / M / O</span>
                          <span className="font-mono tabular-nums text-slate-300">
                            {formatOmi(w)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Notes */}
                {log.notes && (
                  <div className="mt-2.5 pt-2 border-t border-[#1F2937]/70 text-xs text-slate-300 flex items-start gap-2">
                    <span className="text-[11px] font-mono uppercase text-slate-500 shrink-0 mt-0.5">
                      NOTE
                    </span>
                    <span className="leading-relaxed">{log.notes}</span>
                  </div>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}

export default HistoryLogTab;
