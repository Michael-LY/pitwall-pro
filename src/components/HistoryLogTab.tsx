import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Calendar, Trash2 } from "lucide-react";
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
  PagedMeasurementLogs,
  TyreSetSummary,
} from "../types/telemetry";
import { QuantizedLineField } from "./QuantizedLineField";
import { RecordLogModal } from "./RecordLogModal";
import {
  HistoryFilters,
  type HistoryFilterState,
} from "./history/HistoryFilters";
import { HistoryLogCard } from "./history/HistoryLogCard";
import { TyreSetLedger } from "./history/TyreSetLedger";
import {
  normalizeSortColumn,
  sortLogsClientSide,
  type SortColumn,
  type SortDir,
} from "./history/sort";

export interface HistoryLogTabProps {
  activeSetCode: string;
  activeTrackName: string;
  refreshTick: number;
  onBackfillLog: (log: MeasurementLog) => void;
  onDataChanged: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const PAGE_SIZE = 50;

const EMPTY_FILTER_OPTIONS: LogFilterOptions = {
  tracks: [],
  sessions: [],
  tyreSetCodes: [],
};

const EMPTY_FILTERS: HistoryFilterState = {
  selectedSetCode: "",
  sessionName: "",
  trackName: "",
  startDate: "",
  endDate: "",
  keyword: "",
  stageFilter: "",
};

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
    // Legacy backend ignores sort fields, so mirror the server ordering client-side.
    const sorted = sortLogsClientSide(items, filter.sortBy, filter.sortDir);
    return { items: sorted, total: sorted.length };
  }
}

function withCurrentOption(options: string[], current: string): string[] {
  const trimmed = current.trim();
  if (!trimmed || options.includes(trimmed)) return options;
  return [trimmed, ...options];
}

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

  const [filters, setFilters] = useState<HistoryFilterState>(EMPTY_FILTERS);
  const [sortBy, setSortBy] = useState<SortColumn>("dateTime");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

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
      tyreSetCode: filters.selectedSetCode.trim() || null,
      sessionName: filters.sessionName.trim() || null,
      trackName: filters.trackName.trim() || null,
      startDate: filters.startDate.trim() || null,
      endDate: filters.endDate.trim() || null,
      keyword: filters.keyword.trim() || null,
      stage: filters.stageFilter || null,
      sortBy,
      sortDir,
    };
  }, [filters, sortBy, sortDir]);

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
  }, [loadData, refreshTick]);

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

  const handleFilterChange = useCallback(
    (patch: Partial<HistoryFilterState>) => {
      setFilters((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  const handleToggleSetFilter = useCallback((setCode: string) => {
    setFilters((prev) => ({
      ...prev,
      selectedSetCode: prev.selectedSetCode === setCode ? "" : setCode,
    }));
  }, []);

  const handleSelectAllSets = useCallback(() => {
    setFilters((prev) => ({ ...prev, selectedSetCode: "" }));
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(EMPTY_FILTERS);
  }, []);

  const handleSortByChange = useCallback((next: SortColumn) => {
    setSortBy(normalizeSortColumn(next));
  }, []);

  const handleToggleSortDir = useCallback(() => {
    setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
  }, []);

  const handleExportCsv = useCallback(async () => {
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
  }, [
    buildFilter,
    locale,
    onNotify,
    fmt,
    dict.toasts.exportedCsv,
    dict.toasts.exportCsvFailed,
  ]);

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

  const handleToggleSelectAllVisible = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected =
        logs.length > 0 && logs.every((log) => next.has(log.id));
      for (const log of logs) {
        if (allSelected) {
          next.delete(log.id);
        } else {
          next.add(log.id);
        }
      }
      return next;
    });
  }, [logs]);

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

  const handleOpenEditSet = useCallback((setItem: TyreSetSummary) => {
    if (setBusyRef.current) return;
    setDeletingSet(null);
    setEditingSet(setItem);
    setSetForm({
      setCode: setItem.setCode,
      compound: setItem.compound,
      notes: setItem.notes,
    });
  }, []);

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

  const executeDeleteSet = useCallback(
    async (setItem: TyreSetSummary, force: boolean) => {
      if (setBusyRef.current) return;
      setBusyRef.current = true;
      setSetDeleting(true);
      try {
        await deleteTyreSet(setItem.id, force);
        if (!mountedRef.current) return;
        setDeletingSet(null);
        setFilters((prev) =>
          prev.selectedSetCode === setItem.setCode
            ? { ...prev, selectedSetCode: "" }
            : prev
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
    },
    [
      onNotify,
      dict.history.setDeletedToast,
      dict.history.setDeleteFailed,
      fmt,
      onDataChanged,
      loadData,
    ]
  );

  const handleRequestDeleteSet = useCallback(
    (setItem: TyreSetSummary) => {
      if (setBusyRef.current) return;
      if (setItem.totalLogs === 0) {
        void executeDeleteSet(setItem, false);
      } else {
        setEditingSet(null);
        setDeletingSet(setItem);
      }
    },
    [executeDeleteSet]
  );

  const totalDisplay = Math.max(totalCount, logs.length);
  const hasMoreLogs = logs.length < totalDisplay;

  const setCodeOptions = useMemo(
    () => withCurrentOption(filterOptions.tyreSetCodes, filters.selectedSetCode),
    [filterOptions.tyreSetCodes, filters.selectedSetCode]
  );
  const sessionOptions = useMemo(
    () => withCurrentOption(filterOptions.sessions, filters.sessionName),
    [filterOptions.sessions, filters.sessionName]
  );
  const trackOptions = useMemo(
    () =>
      withCurrentOption(
        withCurrentOption(filterOptions.tracks, activeTrackName),
        filters.trackName
      ),
    [filterOptions.tracks, activeTrackName, filters.trackName]
  );

  const hasInvalidDateRange = Boolean(
    filters.startDate.trim() &&
      filters.endDate.trim() &&
      filters.startDate.trim() > filters.endDate.trim()
  );

  const hasActiveFilter = Boolean(
    filters.selectedSetCode ||
      filters.sessionName ||
      filters.trackName ||
      filters.startDate ||
      filters.endDate ||
      filters.keyword ||
      filters.stageFilter
  );

  const allVisibleSelected =
    logs.length > 0 && logs.every((log) => selectedIds.has(log.id));

  return (
    <div className="flex flex-col gap-4 h-full">
      <TyreSetLedger
        tyreSets={tyreSets}
        activeSetCode={activeSetCode}
        selectedSetCode={filters.selectedSetCode}
        onToggleSetFilter={handleToggleSetFilter}
        onSelectAllSets={handleSelectAllSets}
        onOpenEditSet={handleOpenEditSet}
        onRequestDeleteSet={handleRequestDeleteSet}
      />

      <HistoryFilters
        baseId={baseId}
        filter={filters}
        onFilterChange={handleFilterChange}
        setCodeOptions={setCodeOptions}
        sessionOptions={sessionOptions}
        trackOptions={trackOptions}
        sortBy={sortBy}
        sortDir={sortDir}
        onSortByChange={handleSortByChange}
        onToggleSortDir={handleToggleSortDir}
        activeTrackName={activeTrackName}
        totalDisplay={totalDisplay}
        hasActiveFilter={hasActiveFilter}
        hasInvalidDateRange={hasInvalidDateRange}
        exporting={exporting}
        onResetFilters={handleResetFilters}
        onExportCsv={handleExportCsv}
      />

      {/* Log Cards List */}
      <section className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
        {errorMsg && logs.length > 0 && (
          <div
            role="alert"
            className="bg-qlf-alert-bg border border-qlf-alert border-l-[3px] rounded-none px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <span className="text-qlf-alert-text font-mono break-words">{errorMsg}</span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-2.5 py-1 rounded-[2px] bg-qlf-surface border border-qlf-alert text-qlf-alert-text hover:bg-qlf-alert-bg"
            >
              {dict.common.actions.retry}
            </button>
          </div>
        )}
        {loading && logs.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            className="telemetry-card rounded-none p-8 text-center text-xs text-qlf-muted font-mono"
          >
            {dict.history.loadingLogs}
          </div>
        ) : errorMsg && logs.length === 0 ? (
          <div
            role="alert"
            className="telemetry-card rounded-none border-t-2 border-t-qlf-alert p-10 text-center"
          >
            <AlertTriangle className="w-8 h-8 text-qlf-alert mx-auto mb-2.5" />
            <div className="font-display text-base font-bold text-qlf-alert-text mb-1">
              {dict.history.loadErrorTitle}
            </div>
            <p className="text-xs text-qlf-secondary font-mono max-w-lg mx-auto mb-4 break-words">
              {errorMsg}
            </p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="text-xs font-semibold px-3.5 py-1.5 rounded-[2px] bg-qlf-accent text-qlf-accent-fg hover:bg-qlf-accent-bright"
            >
              {dict.common.actions.retry}
            </button>
          </div>
        ) : logs.length === 0 ? (
          <div className="relative overflow-hidden telemetry-card rounded-none border-t-2 border-t-qlf-ink p-12 text-center">
            <QuantizedLineField
              variant="hero"
              interactive={true}
              className="absolute inset-0"
            />
            <div className="relative z-10 max-w-md mx-auto">
              <div className="w-11 h-11 mx-auto mb-3 bg-qlf-inv text-qlf-inv-fg flex items-center justify-center rounded-[2px]">
                <Calendar className="w-5 h-5" />
              </div>
              <div className="font-display text-lg font-bold text-qlf-ink mb-1.5">
                {hasActiveFilter ? dict.history.emptyFilteredTitle : dict.history.emptyAllTitle}
              </div>
              <p className="text-xs text-qlf-secondary mb-4 leading-relaxed">
                {hasActiveFilter
                  ? dict.history.emptyFilteredDesc
                  : dict.history.emptyAllDesc}
              </p>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="text-xs font-semibold px-3.5 py-1.5 rounded-[2px] bg-qlf-accent text-qlf-accent-fg hover:bg-qlf-accent-bright"
                >
                  {dict.history.clearAllFilters}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 telemetry-card rounded-none px-3 py-2">
              <label className="inline-flex items-center gap-2 text-xs text-qlf-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={handleToggleSelectAllVisible}
                  aria-label={dict.history.selectAll}
                  className="w-3.5 h-3.5 rounded-[1px] border-qlf-border-strong bg-qlf-surface accent-[#2152e7] cursor-pointer"
                />
                <span className="font-mono tabular-nums">
                  {fmt(dict.history.selectedCount, { count: selectedIds.size })}
                </span>
              </label>
              {confirmBatchDelete ? (
                <div className="inline-flex flex-wrap items-center gap-2 bg-qlf-alert-bg border border-qlf-alert rounded-[2px] px-2.5 py-1.5">
                  <span className="text-xs text-qlf-alert-text font-medium">
                    {fmt(dict.history.batchDeleteWarning, {
                      count: selectedIds.size,
                    })}
                  </span>
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => void handleBatchDelete()}
                    className="text-xs font-bold text-qlf-alert-text hover:underline disabled:opacity-50"
                  >
                    {batchDeleting
                      ? dict.history.batchDeleting
                      : dict.history.batchConfirmBtn}
                  </button>
                  <span className="text-qlf-border-strong">|</span>
                  <button
                    type="button"
                    disabled={batchDeleting}
                    onClick={() => setConfirmBatchDelete(false)}
                    className="text-xs text-qlf-secondary hover:text-qlf-ink disabled:opacity-50"
                  >
                    {dict.history.cancel}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={selectedIds.size === 0}
                  onClick={() => setConfirmBatchDelete(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-[2px] bg-qlf-alert-bg border border-qlf-alert text-qlf-alert-text hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {fmt(dict.history.batchDeleteBtn, {
                    count: selectedIds.size,
                  })}
                </button>
              )}
            </div>
            {logs.map((log) => (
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
              <span className="text-xs font-mono tabular-nums text-qlf-muted">
                {fmt(dict.history.shownOfTotal, {
                  shown: logs.length,
                  total: totalDisplay,
                })}
              </span>
              {hasMoreLogs && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                  className="text-xs font-mono font-semibold px-4 py-2 rounded-[2px] bg-qlf-surface border border-qlf-border-strong text-qlf-accent-text hover:border-qlf-accent hover:bg-qlf-tint-faint disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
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
          className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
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
            className="bg-qlf-surface border border-qlf-border-strong border-t-2 border-t-qlf-ink rounded-[2px] w-full max-w-md shadow-qlf"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-qlf-border bg-qlf-surface-alt">
              <h2
                id={`${baseId}-edit-set-title`}
                className="font-display text-sm font-bold text-qlf-ink"
              >
                {dict.history.editSetTitle}
              </h2>
              <button
                type="button"
                disabled={setSaving}
                aria-label={dict.common.actions.close}
                onClick={() => setEditingSet(null)}
                className="p-1.5 rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-subtle disabled:opacity-50 transition-colors"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <form onSubmit={handleSaveSet} className="p-5 space-y-3">
              <div>
                <label
                  htmlFor={`${baseId}-edit-set-code`}
                  className="block text-[0.8125rem] text-qlf-muted mb-1"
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
                  className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono font-semibold text-qlf-ink outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${baseId}-edit-set-compound`}
                  className="block text-[0.8125rem] text-qlf-muted mb-1"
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
                  className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${baseId}-edit-set-notes`}
                  className="block text-[0.8125rem] text-qlf-muted mb-1"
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
                  className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-2 text-xs text-qlf-ink outline-none resize-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-qlf-border">
                <button
                  type="button"
                  disabled={setSaving}
                  onClick={() => setEditingSet(null)}
                  className="px-4 py-2 rounded-[2px] text-xs font-medium bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink disabled:opacity-50 transition-colors"
                >
                  {dict.history.cancel}
                </button>
                <button
                  type="submit"
                  disabled={setSaving}
                  className="px-5 py-2 rounded-[2px] text-xs font-bold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg disabled:opacity-50 transition-colors"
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
          className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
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
            className="bg-qlf-surface border border-qlf-alert border-t-2 border-t-qlf-alert rounded-[2px] w-full max-w-md p-5 shadow-qlf space-y-3"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-qlf-alert shrink-0" />
              <h2
                id={`${baseId}-delete-set-title`}
                className="font-display text-sm font-bold text-qlf-ink"
              >
                {dict.history.deleteSetTitle}
              </h2>
            </div>
            <p className="text-xs text-qlf-secondary leading-relaxed">
              {fmt(dict.history.deleteSetCascadeWarning, {
                code: deletingSet.setCode,
                count: deletingSet.totalLogs,
              })}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-qlf-border">
              <button
                type="button"
                disabled={setDeleting}
                onClick={() => setDeletingSet(null)}
                className="px-4 py-2 rounded-[2px] text-xs font-medium bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink disabled:opacity-50 transition-colors"
              >
                {dict.history.cancel}
              </button>
              <button
                type="button"
                disabled={setDeleting}
                onClick={() => void executeDeleteSet(deletingSet, true)}
                className="px-4 py-2 rounded-[2px] text-xs font-bold bg-qlf-alert hover:opacity-90 text-[#fafaf8] disabled:opacity-50 transition-colors"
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
