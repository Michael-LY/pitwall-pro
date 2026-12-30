import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Download,
  Filter,
  Flame,
  Layers,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import {
  deleteMeasurementLog,
  deleteMeasurementLogsBatch,
  deleteTyreSet,
  exportLogsCsv,
  getTyreSetsSummary,
  listLogFilterOptions,
  queryMeasurementLogs,
  queryMeasurementLogsPaged,
  updateTyreSet,
} from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  LogFilterOptions,
  LogQueryFilter,
  MeasurementLog,
  MeasurementStage,
  PagedMeasurementLogs,
  TyreSetSummary,
  WheelId,
  WheelMeasurement,
} from "../types/telemetry";
import { RecordLogModal } from "./RecordLogModal";

export interface HistoryLogTabProps {
  activeSetCode: string;
  activeTrackName: string;
  refreshTick: number;
  onBackfillLog: (log: MeasurementLog) => void;
  onDataChanged: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const STAGE_CLASS: Record<MeasurementStage, string> = {
  COLD_SET: "bg-cyan-500/15 text-cyan-400 border-cyan-500/35",
  HOT_PIT_IN: "bg-amber-500/15 text-amber-400 border-amber-500/35",
  POST_BLEED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/35",
};

const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];
const STAGE_IDS: MeasurementStage[] = ["COLD_SET", "HOT_PIT_IN", "POST_BLEED"];
const PAGE_SIZE = 50;
const UNKNOWN_STAGE_CLASS = "bg-slate-500/15 text-slate-300 border-slate-500/35";

const EMPTY_FILTER_OPTIONS: LogFilterOptions = {
  tracks: [],
  sessions: [],
  tyreSetCodes: [],
};

type SortOrder = "newest" | "oldest";

function isMeasurementLogLike(item: unknown): item is MeasurementLog {
  if (!item || typeof item !== "object") return false;
  const log = item as Partial<MeasurementLog>;
  return (
    typeof log.id === "number" &&
    typeof log.logDate === "string" &&
    typeof log.logTime === "string" &&
    Boolean(log.fl && log.fr && log.rl && log.rr)
  );
}

function normalizeFilterOptions(raw: unknown): LogFilterOptions {
  const obj = (raw ?? {}) as Partial<LogFilterOptions>;
  const list = (val: unknown): string[] =>
    Array.isArray(val)
      ? Array.from(
          new Set(
            val.filter(
              (item): item is string =>
                typeof item === "string" && item.trim().length > 0
            )
          )
        )
      : [];
  return {
    tracks: list(obj.tracks),
    sessions: list(obj.sessions),
    tyreSetCodes: list(obj.tyreSetCodes),
  };
}

function normalizePage(
  raw: unknown,
  offset: number
): { items: MeasurementLog[]; total: number } {
  const obj = (raw ?? {}) as Partial<PagedMeasurementLogs>;
  const items = Array.isArray(obj.items)
    ? obj.items.filter(isMeasurementLogLike)
    : [];
  const total =
    typeof obj.total === "number" &&
    Number.isFinite(obj.total) &&
    obj.total >= 0
      ? obj.total
      : offset + items.length;
  return { items, total };
}

async function fetchLogsPage(
  filter: LogQueryFilter,
  offset: number
): Promise<{ items: MeasurementLog[]; total: number }> {
  try {
    const raw = await queryMeasurementLogsPaged({
      ...filter,
      limit: PAGE_SIZE,
      offset,
    });
    return normalizePage(raw, offset);
  } catch (err) {
    if (offset > 0) throw err;
    // ponytail: legacy fallback for older backends / mocks that only stub query_measurement_logs
    const raw = await queryMeasurementLogs(filter);
    const items = Array.isArray(raw) ? raw.filter(isMeasurementLogLike) : [];
    return { items, total: items.length };
  }
}

function withCurrentOption(options: string[], current: string): string[] {
  const trimmed = current.trim();
  if (!trimmed || options.includes(trimmed)) return options;
  return [trimmed, ...options];
}

function isFiniteNum(val: number | null | undefined): val is number {
  return typeof val === "number" && Number.isFinite(val);
}

function formatBar(val: number | null | undefined, unit: string): string {
  if (!isFiniteNum(val)) return "—";
  return `${val.toFixed(2)} ${unit}`;
}

function formatEnvNum(
  val: number | null | undefined,
  digits: number,
  unit: string
): string {
  if (!isFiniteNum(val)) return `— ${unit}`;
  return `${val.toFixed(digits)} ${unit}`;
}

function formatOmi(w: WheelMeasurement, unit: string): string {
  if (!isFiniteNum(w.tempI) && !isFiniteNum(w.tempM) && !isFiniteNum(w.tempO)) {
    return `— / — / — ${unit}`;
  }
  const i = isFiniteNum(w.tempI) ? w.tempI.toFixed(0) : "—";
  const m = isFiniteNum(w.tempM) ? w.tempM.toFixed(0) : "—";
  const o = isFiniteNum(w.tempO) ? w.tempO.toFixed(0) : "—";
  return `${i} / ${m} / ${o} ${unit}`;
}

interface HistoryLogCardProps {
  log: MeasurementLog;
  isSelected: boolean;
  isConfirmingDelete: boolean;
  isDeleting: boolean;
  onToggleSelect: (id: number) => void;
  onEdit: (log: MeasurementLog) => void;
  onBackfill: (log: MeasurementLog) => void;
  onRequestDelete: (id: number) => void;
  onConfirmDelete: (id: number) => void;
  onCancelDelete: () => void;
}

const HistoryLogCard = memo(function HistoryLogCard({
  log,
  isSelected,
  isConfirmingDelete,
  isDeleting,
  onToggleSelect,
  onEdit,
  onBackfill,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
}: HistoryLogCardProps) {
  const { dict } = useI18n();
  const stageClass = STAGE_CLASS[log.stage] ?? UNKNOWN_STAGE_CLASS;
  const stageBadge = dict.common.stages[log.stage]?.badge ?? log.stage;

  return (
    <article className="bg-[#121721] border border-[#1F2937] hover:border-slate-700 rounded-lg p-4 transition-colors">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#1F2937]">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(log.id)}
            aria-label={`${dict.history.selectLogAria} #${log.id}`}
            className="w-3.5 h-3.5 rounded border-[#1F2937] bg-carbon-900 accent-amber-500 cursor-pointer"
          />
          <span className="font-mono tabular-nums text-xs font-semibold text-slate-200 bg-carbon-900 border border-[#1F2937] px-2 py-1 rounded">
            #{log.id} · {log.logDate} {log.logTime}
          </span>
          <span className="text-xs font-semibold text-white bg-slate-800/80 border border-slate-700 px-2 py-1 rounded">
            {log.trackName || dict.history.unspecifiedTrack}
          </span>
          <span className="text-xs font-mono font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded">
            {log.sessionName}
          </span>
          <span
            className={`text-[11px] font-mono font-semibold border px-2 py-1 rounded ${stageClass}`}
          >
            {stageBadge}
          </span>
          <span className="text-xs font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-2 py-1 rounded">
            {log.tyreSetCode}
          </span>
          {log.tyreCompound && (
            <span className="text-xs text-slate-400 break-words">
              {log.tyreCompound}
            </span>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onEdit(log)}
            title={dict.history.editTitle}
            aria-label={`${dict.history.editTitle} #${log.id}`}
            className="inline-flex items-center gap-1 text-xs px-2 py-1.5 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors"
          >
            <Pencil className="w-3.5 h-3.5" />
            {dict.history.editBtn}
          </button>

          <button
            type="button"
            onClick={() => onBackfill(log)}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 transition-colors"
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
            {dict.history.backfillBtn}
          </button>

          {isConfirmingDelete ? (
            <div className="inline-flex items-center gap-1.5 bg-red-500/10 border border-red-500/40 rounded px-2 py-1">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => onConfirmDelete(log.id)}
                className="text-xs font-semibold text-red-400 hover:text-red-300 disabled:opacity-50"
              >
                {isDeleting ? dict.history.deleting : dict.history.confirmDelete}
              </button>
              <span className="text-slate-600">|</span>
              <button
                type="button"
                disabled={isDeleting}
                onClick={onCancelDelete}
                className="text-xs text-slate-400 hover:text-slate-200 disabled:opacity-50"
              >
                {dict.history.cancel}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onRequestDelete(log.id)}
              title={dict.history.deleteTitle}
              aria-label={`${dict.history.deleteTitle} #${log.id}`}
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
          {dict.history.ambientTemp}{" "}
          <span className="font-mono tabular-nums text-slate-200 font-medium">
            {formatEnvNum(log.ambientTempC, 1, dict.common.units.celsius)}
          </span>
        </div>
        <div>
          {dict.history.trackTemp}{" "}
          <span className="font-mono tabular-nums text-amber-300 font-medium">
            {formatEnvNum(log.trackTempC, 1, dict.common.units.celsius)}
          </span>
        </div>
        <div>
          {dict.history.atmPressure}{" "}
          <span className="font-mono tabular-nums text-cyan-300 font-medium">
            {formatEnvNum(log.atmPressureBar, 3, dict.common.units.bar)}
          </span>
        </div>
      </div>

      {/* Compact 4-Wheel Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 min-[1180px]:grid-cols-4 gap-2.5 mt-1">
        {WHEEL_IDS.map((id) => {
          const w = log[id];
          const wheelMeta = dict.common.wheels[id];
          const deltaP =
            isFiniteNum(w.hotActualBar) && isFiniteNum(w.coldBar)
              ? w.hotActualBar - w.coldBar
              : null;
          const diffTarget =
            isFiniteNum(w.hotActualBar) && isFiniteNum(w.hotTargetBar)
              ? w.hotActualBar - w.hotTargetBar
              : null;

          return (
            <div
              key={id}
              className="bg-carbon-900/90 border border-[#1F2937] rounded px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                <span className="text-[11px] font-mono font-semibold text-slate-300 whitespace-nowrap">
                  {wheelMeta.code} {wheelMeta.short}
                </span>
                {deltaP !== null && (
                  <span className="text-[11px] font-mono tabular-nums text-cyan-400 whitespace-nowrap">
                    {dict.common.units.deltaP} {deltaP >= 0 ? "+" : ""}
                    {deltaP.toFixed(2)} {dict.common.units.bar}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 text-[11px] mb-1">
                <div>
                  <div className="text-slate-500">{dict.history.colCold}</div>
                  <div className="font-mono tabular-nums text-slate-200 font-medium">
                    {formatBar(w.coldBar, dict.common.units.bar)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">
                    {dict.history.colHotTarget}
                  </div>
                  <div className="font-mono tabular-nums text-emerald-400 font-medium">
                    {formatBar(w.hotTargetBar, dict.common.units.bar)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">
                    {dict.history.colHotActual}
                  </div>
                  <div
                    className={`font-mono tabular-nums font-semibold ${
                      !isFiniteNum(w.hotActualBar)
                        ? "text-slate-500"
                        : diffTarget !== null && Math.abs(diffTarget) <= 0.03
                          ? "text-emerald-300"
                          : "text-amber-300"
                    }`}
                  >
                    {formatBar(w.hotActualBar, dict.common.units.bar)}
                  </div>
                </div>
              </div>
              <div className="pt-1 border-t border-[#1F2937] flex items-center justify-between text-[11px]">
                <span className="text-slate-500">{dict.history.omiLabel}</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {formatOmi(w, dict.common.units.celsius)}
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
            {dict.history.noteBadge}
          </span>
          <span className="leading-relaxed break-words">{log.notes}</span>
        </div>
      )}
    </article>
  );
});

export function HistoryLogTab({
  activeSetCode,
  activeTrackName,
  refreshTick,
  onBackfillLog,
  onDataChanged,
  onNotify,
}: HistoryLogTabProps) {
  const { dict, fmt, locale } = useI18n();
  const baseId = useId();
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const exportingRef = useRef(false);
  const deletingRef = useRef(false);
  const batchDeletingRef = useRef(false);
  const setBusyRef = useRef(false);
  const loadingMoreRef = useRef(false);

  const [tyreSets, setTyreSets] = useState<TyreSetSummary[]>([]);
  const [logs, setLogs] = useState<MeasurementLog[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [filterOptions, setFilterOptions] =
    useState<LogFilterOptions>(EMPTY_FILTER_OPTIONS);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);

  const [selectedSetCode, setSelectedSetCode] = useState<string>("");
  const [sessionName, setSessionName] = useState<string>("");
  const [trackName, setTrackName] = useState<string>("");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [keyword, setKeyword] = useState<string>("");
  const [stageFilter, setStageFilter] = useState<MeasurementStage | "">("");
  const [sortOrder, setSortOrder] = useState<SortOrder>("newest");

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [confirmBatchDelete, setConfirmBatchDelete] = useState<boolean>(false);
  const [batchDeleting, setBatchDeleting] = useState<boolean>(false);

  const [editingLog, setEditingLog] = useState<MeasurementLog | null>(null);
  const [editingSet, setEditingSet] = useState<TyreSetSummary | null>(null);
  const [setForm, setSetForm] = useState({
    setCode: "",
    compound: "",
    notes: "",
  });
  const [setSaving, setSetSaving] = useState<boolean>(false);
  const [deletingSet, setDeletingSet] = useState<TyreSetSummary | null>(null);
  const [setDeleting, setSetDeleting] = useState<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (confirmDeleteId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deletingRef.current) {
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDeleteId]);

  useEffect(() => {
    if (!confirmBatchDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !batchDeletingRef.current) {
        setConfirmBatchDelete(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmBatchDelete]);

  useEffect(() => {
    if (!editingSet && !deletingSet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || setBusyRef.current) return;
      if (deletingSet) {
        setDeletingSet(null);
      } else {
        setEditingSet(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingSet, deletingSet]);

  useEffect(() => {
    if (selectedIds.size === 0 && confirmBatchDelete) {
      setConfirmBatchDelete(false);
    }
  }, [selectedIds, confirmBatchDelete]);

  const buildFilter = useCallback((): LogQueryFilter => {
    return {
      tyreSetCode: selectedSetCode.trim() || null,
      sessionName: sessionName.trim() || null,
      trackName: trackName.trim() || null,
      startDate: startDate.trim() || null,
      endDate: endDate.trim() || null,
      keyword: keyword.trim() || null,
      stage: stageFilter || null,
    };
  }, [
    selectedSetCode,
    sessionName,
    trackName,
    startDate,
    endDate,
    keyword,
    stageFilter,
  ]);

  const loadData = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [setsRes, optionsRes, page] = await Promise.all([
        getTyreSetsSummary(),
        listLogFilterOptions()
          .then(normalizeFilterOptions)
          .catch(() => EMPTY_FILTER_OPTIONS),
        fetchLogsPage(buildFilter(), 0),
      ]);
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setTyreSets(Array.isArray(setsRes) ? setsRes : []);
      setFilterOptions(optionsRes);
      setLogs(page.items);
      setTotalCount(page.total);
      setConfirmDeleteId((prev) =>
        prev !== null && page.items.some((item) => item.id === prev) ? prev : null
      );
      const presentIds = new Set(page.items.map((item) => item.id));
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set<number>();
        for (const id of prev) {
          if (presentIds.has(id)) next.add(id);
        }
        return next.size === prev.size ? prev : next;
      });
    } catch (err) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onNotify("error", fmt(dict.toasts.loadLogsFailed, { err: msg }));
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [buildFilter, onNotify, dict.toasts.loadLogsFailed, fmt]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadData, refreshTick, sortOrder]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMoreRef.current || loading) return;
    loadingMoreRef.current = true;
    const reqId = requestIdRef.current;
    setLoadingMore(true);
    try {
      const offset = logs.length;
      const page = await fetchLogsPage(buildFilter(), offset);
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      setLogs((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const appended = page.items.filter((item) => !seen.has(item.id));
        return appended.length > 0 ? [...prev, ...appended] : prev;
      });
      setTotalCount(Math.max(page.total, offset + page.items.length));
    } catch (err) {
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onNotify("error", fmt(dict.toasts.loadLogsFailed, { err: msg }));
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current && reqId === requestIdRef.current) {
        setLoadingMore(false);
      }
    }
  }, [
    logs.length,
    loading,
    buildFilter,
    onNotify,
    dict.toasts.loadLogsFailed,
    fmt,
  ]);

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
    setStageFilter("");
  };

  const handleExportCsv = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const filePath = await save({
        defaultPath: "pitwall_telemetry_logs.csv",
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (!filePath) {
        return;
      }
      const count = await exportLogsCsv({ ...buildFilter(), locale }, filePath);
      onNotify("success", fmt(dict.toasts.exportedCsv, { count }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.exportCsvFailed, { err: msg }));
    } finally {
      exportingRef.current = false;
      if (mountedRef.current) {
        setExporting(false);
      }
    }
  };

  const handleRequestDelete = useCallback((id: number) => {
    if (deletingRef.current) return;
    setConfirmDeleteId(id);
  }, []);

  const handleCancelDelete = useCallback(() => {
    if (deletingRef.current) return;
    setConfirmDeleteId(null);
  }, []);

  const handleDeleteLog = useCallback(
    async (id: number) => {
      if (deletingRef.current) return;
      deletingRef.current = true;
      setDeletingId(id);
      try {
        await deleteMeasurementLog(id);
        if (!mountedRef.current) return;
        setConfirmDeleteId(null);
        setLogs((prev) => prev.filter((item) => item.id !== id));
        setSelectedIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setEditingLog((prev) => (prev?.id === id ? null : prev));
        onNotify("success", fmt(dict.toasts.deletedLog, { id }));
        onDataChanged();
        await loadData();
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        onNotify("error", fmt(dict.toasts.deleteLogFailed, { err: msg }));
      } finally {
        deletingRef.current = false;
        if (mountedRef.current) {
          setDeletingId(null);
        }
      }
    },
    [onNotify, dict.toasts.deletedLog, dict.toasts.deleteLogFailed, fmt, onDataChanged, loadData]
  );

  const handleToggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleToggleSelectAllVisible = useCallback(
    (visibleIds: number[]) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const allSelected =
          visibleIds.length > 0 && visibleIds.every((id) => next.has(id));
        for (const id of visibleIds) {
          if (allSelected) {
            next.delete(id);
          } else {
            next.add(id);
          }
        }
        return next;
      });
    },
    []
  );

  const handleBatchDelete = useCallback(async () => {
    if (batchDeletingRef.current) return;
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    batchDeletingRef.current = true;
    setBatchDeleting(true);
    try {
      const count = await deleteMeasurementLogsBatch(ids);
      if (!mountedRef.current) return;
      const deletedSet = new Set(ids);
      setSelectedIds(new Set());
      setConfirmBatchDelete(false);
      setConfirmDeleteId((prev) =>
        prev !== null && deletedSet.has(prev) ? null : prev
      );
      setEditingLog((prev) =>
        prev && deletedSet.has(prev.id) ? null : prev
      );
      onNotify("success", fmt(dict.history.batchDeletedToast, { count }));
      onDataChanged();
      await loadData();
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.history.batchDeleteFailed, { err: msg }));
    } finally {
      batchDeletingRef.current = false;
      if (mountedRef.current) {
        setBatchDeleting(false);
      }
    }
  }, [
    selectedIds,
    onNotify,
    dict.history.batchDeletedToast,
    dict.history.batchDeleteFailed,
    fmt,
    onDataChanged,
    loadData,
  ]);

  const handleEditLog = useCallback((log: MeasurementLog) => {
    setEditingLog(log);
  }, []);

  const handleCloseEditModal = useCallback(() => {
    setEditingLog(null);
  }, []);

  const handleLogUpdated = useCallback(() => {
    onDataChanged();
    void loadData();
  }, [onDataChanged, loadData]);

  const handleOpenEditSet = (setItem: TyreSetSummary) => {
    if (setBusyRef.current) return;
    setDeletingSet(null);
    setEditingSet(setItem);
    setSetForm({
      setCode: setItem.setCode,
      compound: setItem.compound,
      notes: setItem.notes,
    });
  };

  const handleSaveSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setBusyRef.current || !editingSet) return;
    if (!setForm.setCode.trim()) {
      onNotify("error", dict.toasts.setCodeRequired);
      return;
    }
    setBusyRef.current = true;
    setSetSaving(true);
    try {
      const updated = await updateTyreSet(
        editingSet.id,
        setForm.setCode.trim(),
        setForm.compound.trim(),
        setForm.notes.trim()
      );
      if (!mountedRef.current) return;
      setEditingSet(null);
      onNotify(
        "success",
        fmt(dict.history.setUpdatedToast, { code: updated.setCode })
      );
      onDataChanged();
      await loadData();
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.history.setUpdateFailed, { err: msg }));
    } finally {
      setBusyRef.current = false;
      if (mountedRef.current) {
        setSetSaving(false);
      }
    }
  };

  const executeDeleteSet = async (setItem: TyreSetSummary, force: boolean) => {
    if (setBusyRef.current) return;
    setBusyRef.current = true;
    setSetDeleting(true);
    try {
      await deleteTyreSet(setItem.id, force);
      if (!mountedRef.current) return;
      setDeletingSet(null);
      setSelectedSetCode((prev) =>
        prev === setItem.setCode ? "" : prev
      );
      onNotify(
        "success",
        fmt(dict.history.setDeletedToast, { code: setItem.setCode })
      );
      onDataChanged();
      await loadData();
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.history.setDeleteFailed, { err: msg }));
    } finally {
      setBusyRef.current = false;
      if (mountedRef.current) {
        setSetDeleting(false);
      }
    }
  };

  const handleRequestDeleteSet = (setItem: TyreSetSummary) => {
    if (setBusyRef.current) return;
    if (setItem.totalLogs === 0) {
      void executeDeleteSet(setItem, false);
    } else {
      setEditingSet(null);
      setDeletingSet(setItem);
    }
  };

  const sortedLogs = useMemo(() => {
    const dir = sortOrder === "newest" ? -1 : 1;
    return [...logs].sort((a, b) => {
      const dateCmp = a.logDate.localeCompare(b.logDate);
      if (dateCmp !== 0) return dateCmp * dir;
      const timeCmp = a.logTime.localeCompare(b.logTime);
      if (timeCmp !== 0) return timeCmp * dir;
      return (a.id - b.id) * dir;
    });
  }, [logs, sortOrder]);

  const totalDisplay = Math.max(totalCount, sortedLogs.length);
  const hasMoreLogs = sortedLogs.length < totalDisplay;

  const setCodeOptions = useMemo(
    () => withCurrentOption(filterOptions.tyreSetCodes, selectedSetCode),
    [filterOptions.tyreSetCodes, selectedSetCode]
  );
  const sessionOptions = useMemo(
    () => withCurrentOption(filterOptions.sessions, sessionName),
    [filterOptions.sessions, sessionName]
  );
  const trackOptions = useMemo(
    () =>
      withCurrentOption(
        withCurrentOption(filterOptions.tracks, activeTrackName),
        trackName
      ),
    [filterOptions.tracks, activeTrackName, trackName]
  );

  const hasInvalidDateRange = Boolean(
    startDate.trim() && endDate.trim() && startDate.trim() > endDate.trim()
  );

  const hasActiveFilter = Boolean(
    selectedSetCode ||
      sessionName ||
      trackName ||
      startDate ||
      endDate ||
      keyword ||
      stageFilter
  );

  const allVisibleSelected =
    sortedLogs.length > 0 &&
    sortedLogs.every((log) => selectedIds.has(log.id));

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Top Tyre Set Ledger */}
      <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              {dict.history.ledgerTitle}
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-slate-400 bg-carbon-900 border border-[#1F2937] px-2 py-0.5 rounded">
              {fmt(dict.history.setsCount, { count: tyreSets.length })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
                {fmt(dict.history.activeWorkbenchBtn, { code: activeSetCode })}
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
              {dict.history.allSetsBtn}
            </button>
          </div>
        </div>

        {tyreSets.length === 0 ? (
          <div className="text-xs text-slate-500 py-3 px-2 border border-dashed border-[#1F2937] rounded bg-carbon-900/50">
            {dict.history.emptyLedger}
          </div>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1.5">
            {tyreSets.map((setItem) => {
              const isSelected = selectedSetCode === setItem.setCode;
              const isActiveWorkbench = activeSetCode === setItem.setCode;
              return (
                <div
                  key={setItem.id}
                  className={`min-w-[235px] max-w-[300px] shrink-0 rounded-lg p-3 border transition-all ${
                    isSelected
                      ? "bg-amber-500/10 border-amber-500 shadow-[0_0_0_1px_rgba(245,158,11,0.25)]"
                      : "bg-carbon-900/90 border-[#1F2937] hover:border-slate-600"
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleToggleSetFilter(setItem.setCode)}
                    className="w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-mono tabular-nums text-sm font-bold text-slate-100 break-all">
                        {setItem.setCode}
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0 whitespace-nowrap">
                        <Flame className="w-3 h-3" />
                        {setItem.heatCycles} {dict.common.units.hc}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 leading-snug break-words mb-2">
                      {setItem.compound || dict.history.unspecifiedCompound}
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 pt-1.5 border-t border-[#1F2937]">
                      <span>{fmt(dict.history.logsCount, { count: setItem.totalLogs })}</span>
                      <span>
                        {setItem.lastUsedDate ? setItem.lastUsedDate : "—"}
                      </span>
                    </div>
                    {isActiveWorkbench && (
                      <div className="mt-1.5 text-[10px] font-mono uppercase tracking-wider text-cyan-400">
                        {dict.history.activeSetBadge}
                      </div>
                    )}
                  </button>
                  <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-[#1F2937]">
                    <button
                      type="button"
                      onClick={() => handleOpenEditSet(setItem)}
                      aria-label={fmt(dict.history.editSetAria, {
                        code: setItem.setCode,
                      })}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      {dict.history.editSetBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestDeleteSet(setItem)}
                      aria-label={fmt(dict.history.deleteSetAria, {
                        code: setItem.setCode,
                      })}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-carbon-900 border border-[#1F2937] text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      {dict.history.deleteSetBtn}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Filter Bar & CSV Export */}
      <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              {dict.history.filterTitle}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              {fmt(dict.history.matchedCount, { count: totalDisplay })}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={`${baseId}-sort`}
              className="text-[11px] text-slate-400"
            >
              {dict.history.sortLabel}
            </label>
            <select
              id={`${baseId}-sort`}
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value as SortOrder);
              }}
              className="text-xs px-2 py-1.5 rounded bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 text-slate-200 outline-none"
            >
              <option value="newest">{dict.history.sortNewest}</option>
              <option value="oldest">{dict.history.sortOldest}</option>
            </select>
            {activeTrackName && trackName !== activeTrackName && (
              <button
                type="button"
                onClick={() => setTrackName(activeTrackName)}
                className="text-xs px-2.5 py-1.5 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:border-cyan-500/40 transition-colors"
              >
                {fmt(dict.history.currentTrackOnly, { track: activeTrackName })}
              </button>
            )}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {dict.history.resetFilters}
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? dict.history.exportingCsv : dict.history.exportCsv}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 min-[1180px]:grid-cols-7 gap-2.5 items-end">
          <div>
            <label
              htmlFor={`${baseId}-setCode`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterSetCodeLabel}
            </label>
            <select
              id={`${baseId}-setCode`}
              value={selectedSetCode}
              onChange={(e) => setSelectedSetCode(e.target.value)}
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
            >
              <option value="">{dict.history.filterSetCodeAll}</option>
              {setCodeOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-stage`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterStageLabel}
            </label>
            <select
              id={`${baseId}-stage`}
              value={stageFilter}
              onChange={(e) =>
                setStageFilter(e.target.value as MeasurementStage | "")
              }
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
            >
              <option value="">{dict.history.filterStageAll}</option>
              {STAGE_IDS.map((stageId) => (
                <option key={stageId} value={stageId}>
                  {dict.common.stages[stageId].code}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-session`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterSessionLabel}
            </label>
            <select
              id={`${baseId}-session`}
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="">{dict.history.filterSessionAll}</option>
              {sessionOptions.map((session) => (
                <option key={session} value={session}>
                  {session}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-track`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterTrackLabel}
            </label>
            <select
              id={`${baseId}-track`}
              value={trackName}
              onChange={(e) => setTrackName(e.target.value)}
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
            >
              <option value="">{dict.history.filterTrackAll}</option>
              {trackOptions.map((track) => (
                <option key={track} value={track}>
                  {track}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-startDate`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterStartDateLabel}
            </label>
            <div className="relative">
              <input
                id={`${baseId}-startDate`}
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-endDate`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterEndDateLabel}
            </label>
            <div className="relative">
              <input
                id={`${baseId}-endDate`}
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-keyword`}
              className="block text-[11px] text-slate-400 mb-1"
            >
              {dict.history.filterKeywordLabel}
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id={`${baseId}-keyword`}
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={dict.history.filterKeywordPlaceholder}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded pl-8 pr-2.5 py-1.5 text-xs text-slate-100 outline-none"
              />
            </div>
          </div>
        </div>
        {hasInvalidDateRange && (
          <div
            role="alert"
            className="mt-2.5 inline-flex items-center gap-1.5 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/35 rounded px-2.5 py-1"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{dict.history.invalidDateRange}</span>
          </div>
        )}
      </section>

      {/* Log Cards List */}
      <section className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
        {errorMsg && logs.length > 0 && (
          <div
            role="alert"
            className="bg-red-500/10 border border-red-500/40 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <span className="text-red-300 font-mono break-words">{errorMsg}</span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-2.5 py-1 rounded bg-red-500/20 border border-red-500/40 text-red-200 hover:bg-red-500/30"
            >
              {dict.common.actions.retry}
            </button>
          </div>
        )}
        {loading && logs.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            className="bg-[#121721] border border-[#1F2937] rounded-lg p-8 text-center text-xs text-slate-400 font-mono"
          >
            {dict.history.loadingLogs}
          </div>
        ) : errorMsg && logs.length === 0 ? (
          <div
            role="alert"
            className="bg-[#121721] border border-red-500/35 rounded-lg p-10 text-center"
          >
            <AlertTriangle className="w-8 h-8 text-red-400 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-red-300 mb-1">
              {dict.history.loadErrorTitle}
            </div>
            <p className="text-xs text-slate-400 font-mono max-w-lg mx-auto mb-4 break-words">
              {errorMsg}
            </p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="text-xs px-3.5 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25"
            >
              {dict.common.actions.retry}
            </button>
          </div>
        ) : logs.length === 0 ? (
          <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-10 text-center">
            <Calendar className="w-8 h-8 text-slate-600 mx-auto mb-2.5" />
            <div className="text-sm font-medium text-slate-300 mb-1">
              {hasActiveFilter ? dict.history.emptyFilteredTitle : dict.history.emptyAllTitle}
            </div>
            <p className="text-xs text-slate-500 mb-4">
              {hasActiveFilter
                ? dict.history.emptyFilteredDesc
                : dict.history.emptyAllDesc}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25"
              >
                {dict.history.clearAllFilters}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#121721] border border-[#1F2937] rounded-lg px-3 py-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={() =>
                    handleToggleSelectAllVisible(sortedLogs.map((l) => l.id))
                  }
                  aria-label={dict.history.selectAll}
                  className="w-3.5 h-3.5 rounded border-[#1F2937] bg-carbon-900 accent-amber-500 cursor-pointer"
                />
                <span className="font-mono tabular-nums">
                  {fmt(dict.history.selectedCount, { count: selectedIds.size })}
                </span>
              </label>
              {confirmBatchDelete ? (
                <div className="inline-flex flex-wrap items-center gap-2 bg-red-500/10 border border-red-500/40 rounded px-2.5 py-1.5">
                  <span className="text-xs text-red-300">
                    {fmt(dict.history.batchDeleteWarning, {
                      count: selectedIds.size,
                    })}
                  </span>
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => void handleBatchDelete()}
                    className="text-xs font-semibold text-red-400 hover:text-red-300 disabled:opacity-50"
                  >
                    {batchDeleting
                      ? dict.history.batchDeleting
                      : dict.history.batchConfirmBtn}
                  </button>
                  <span className="text-slate-600">|</span>
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => setConfirmBatchDelete(false)}
                    className="text-xs text-slate-400 hover:text-slate-200 disabled:opacity-50"
                  >
                    {dict.history.cancel}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={selectedIds.size === 0}
                  onClick={() => setConfirmBatchDelete(true)}
                  className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded bg-red-500/10 border border-red-500/40 text-red-300 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {fmt(dict.history.batchDeleteBtn, {
                    count: selectedIds.size,
                  })}
                </button>
              )}
            </div>
            {sortedLogs.map((log) => (
              <HistoryLogCard
                key={log.id}
                log={log}
                isSelected={selectedIds.has(log.id)}
                isConfirmingDelete={confirmDeleteId === log.id}
                isDeleting={deletingId === log.id}
                onToggleSelect={handleToggleSelect}
                onEdit={handleEditLog}
                onBackfill={onBackfillLog}
                onRequestDelete={handleRequestDelete}
                onConfirmDelete={handleDeleteLog}
                onCancelDelete={handleCancelDelete}
              />
            ))}
            <div className="pt-1 pb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {fmt(dict.history.shownOfTotal, {
                  shown: sortedLogs.length,
                  total: totalDisplay,
                })}
              </span>
              {hasMoreLogs && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                  className="text-xs font-mono px-4 py-2 rounded-lg bg-[#121721] border border-[#1F2937] text-cyan-300 hover:border-cyan-500/50 hover:bg-cyan-500/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {loadingMore
                    ? dict.history.loadingMoreLogs
                    : dict.history.loadMoreLogs}
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <RecordLogModal
        isOpen={editingLog !== null}
        editingLog={editingLog}
        onClose={handleCloseEditModal}
        onSaved={handleLogUpdated}
        onNotify={onNotify}
      />

      {editingSet && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !setBusyRef.current) {
              setEditingSet(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${baseId}-edit-set-title`}
            className="bg-[#121721] border border-[#1F2937] rounded-xl w-full max-w-md shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937]">
              <h2
                id={`${baseId}-edit-set-title`}
                className="text-sm font-semibold text-slate-100"
              >
                {dict.history.editSetTitle}
              </h2>
              <button
                type="button"
                disabled={setSaving}
                aria-label={dict.common.actions.close}
                onClick={() => setEditingSet(null)}
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-carbon-800 disabled:opacity-50 transition-colors"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <form onSubmit={handleSaveSet} className="p-5 space-y-3">
              <div>
                <label
                  htmlFor={`${baseId}-edit-set-code`}
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  {dict.history.editSetCodeLabel}
                </label>
                <input
                  id={`${baseId}-edit-set-code`}
                  type="text"
                  value={setForm.setCode}
                  onChange={(e) =>
                    setSetForm((prev) => ({
                      ...prev,
                      setCode: e.target.value,
                    }))
                  }
                  className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono text-amber-300 outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${baseId}-edit-set-compound`}
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  {dict.history.editSetCompoundLabel}
                </label>
                <input
                  id={`${baseId}-edit-set-compound`}
                  type="text"
                  value={setForm.compound}
                  onChange={(e) =>
                    setSetForm((prev) => ({
                      ...prev,
                      compound: e.target.value,
                    }))
                  }
                  className="w-full bg-carbon-900 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${baseId}-edit-set-notes`}
                  className="block text-[11px] text-slate-400 mb-1"
                >
                  {dict.history.editSetNotesLabel}
                </label>
                <textarea
                  id={`${baseId}-edit-set-notes`}
                  rows={3}
                  value={setForm.notes}
                  onChange={(e) =>
                    setSetForm((prev) => ({
                      ...prev,
                      notes: e.target.value,
                    }))
                  }
                  className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-2 text-xs text-slate-100 outline-none resize-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#1F2937]">
                <button
                  type="button"
                  disabled={setSaving}
                  onClick={() => setEditingSet(null)}
                  className="px-4 py-2 rounded text-xs font-medium bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white disabled:opacity-50 transition-colors"
                >
                  {dict.history.cancel}
                </button>
                <button
                  type="submit"
                  disabled={setSaving}
                  className="px-5 py-2 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
                >
                  {setSaving
                    ? dict.history.editSetSavingBtn
                    : dict.history.editSetSaveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deletingSet && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !setBusyRef.current) {
              setDeletingSet(null);
            }
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${baseId}-delete-set-title`}
            className="bg-[#121721] border border-red-500/40 rounded-xl w-full max-w-md p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
              <h2
                id={`${baseId}-delete-set-title`}
                className="text-sm font-semibold text-slate-100"
              >
                {dict.history.deleteSetTitle}
              </h2>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {fmt(dict.history.deleteSetCascadeWarning, {
                code: deletingSet.setCode,
                count: deletingSet.totalLogs,
              })}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#1F2937]">
              <button
                type="button"
                disabled={setDeleting}
                onClick={() => setDeletingSet(null)}
                className="px-4 py-2 rounded text-xs font-medium bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white disabled:opacity-50 transition-colors"
              >
                {dict.history.cancel}
              </button>
              <button
                type="button"
                disabled={setDeleting}
                onClick={() => void executeDeleteSet(deletingSet, true)}
                className="px-4 py-2 rounded text-xs font-semibold bg-red-500 hover:bg-red-400 text-white disabled:opacity-50 transition-colors"
              >
                {setDeleting
                  ? dict.history.setDeleting
                  : dict.history.deleteSetConfirmBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default HistoryLogTab;
