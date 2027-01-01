import { memo } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  Filter,
  RotateCcw,
  Search,
} from "lucide-react";
import { useI18n } from "../../i18n";
import type { MeasurementStage } from "../../types/telemetry";
import { STAGE_IDS } from "./HistoryLogCard";
import { SORT_COLUMNS, type SortColumn, type SortDir } from "./sort";

export interface HistoryFilterState {
  selectedSetCode: string;
  sessionName: string;
  trackName: string;
  startDate: string;
  endDate: string;
  keyword: string;
  stageFilter: MeasurementStage | "";
}

export interface HistoryFiltersProps {
  baseId: string;
  filter: HistoryFilterState;
  onFilterChange: (patch: Partial<HistoryFilterState>) => void;
  setCodeOptions: string[];
  sessionOptions: string[];
  trackOptions: string[];
  sortBy: SortColumn;
  sortDir: SortDir;
  onSortByChange: (sortBy: SortColumn) => void;
  onToggleSortDir: () => void;
  activeTrackName: string;
  totalDisplay: number;
  hasActiveFilter: boolean;
  hasInvalidDateRange: boolean;
  exporting: boolean;
  onResetFilters: () => void;
  onExportCsv: () => void;
}

const SORT_COLUMN_LABEL_KEYS: Record<
  SortColumn,
  keyof ReturnType<typeof useI18n>["dict"]["history"]
> = {
  dateTime: "sortColDateTime",
  trackName: "sortColTrack",
  sessionName: "sortColSession",
  tyreSetCode: "sortColTyreSet",
  ambientTempC: "sortColAmbient",
  trackTempC: "sortColTrackTemp",
};

export const HistoryFilters = memo(function HistoryFilters({
  baseId,
  filter,
  onFilterChange,
  setCodeOptions,
  sessionOptions,
  trackOptions,
  sortBy,
  sortDir,
  onSortByChange,
  onToggleSortDir,
  activeTrackName,
  totalDisplay,
  hasActiveFilter,
  hasInvalidDateRange,
  exporting,
  onResetFilters,
  onExportCsv,
}: HistoryFiltersProps) {
  const { dict, fmt } = useI18n();

  const directionLabel =
    sortBy === "dateTime"
      ? sortDir === "desc"
        ? dict.history.sortNewest
        : dict.history.sortOldest
      : sortDir === "desc"
        ? dict.history.sortDesc
        : dict.history.sortAsc;

  return (
    <section className="telemetry-card rounded-none p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-qlf-border">
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="w-4 h-4 text-qlf-accent-text" />
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-qlf-ink">
            {dict.history.filterTitle}
          </span>
          <span className="text-[0.8125rem] font-mono tabular-nums text-qlf-muted">
            {fmt(dict.history.matchedCount, { count: totalDisplay })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={`${baseId}-sortBy`}
            className="text-[0.8125rem] text-qlf-muted"
          >
            {dict.history.sortByLabel}
          </label>
          <select
            id={`${baseId}-sortBy`}
            value={sortBy}
            onChange={(e) => onSortByChange(e.target.value as SortColumn)}
            className="text-xs px-2 py-1.5 rounded-[2px] bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent text-qlf-ink outline-none"
          >
            {SORT_COLUMNS.map((col) => (
              <option key={col} value={col}>
                {dict.history[SORT_COLUMN_LABEL_KEYS[col]]}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onToggleSortDir}
            aria-label={dict.history.sortDirectionLabel}
            title={dict.history.sortDirectionLabel}
            className="inline-flex items-center gap-1 text-xs px-2 py-1.5 rounded-[2px] bg-qlf-surface-alt border border-qlf-border text-qlf-ink hover:border-qlf-accent transition-colors"
          >
            {sortDir === "desc" ? (
              <ArrowDown className="w-3.5 h-3.5" />
            ) : (
              <ArrowUp className="w-3.5 h-3.5" />
            )}
            {directionLabel}
          </button>
          {activeTrackName && filter.trackName !== activeTrackName && (
            <button
              type="button"
              onClick={() => onFilterChange({ trackName: activeTrackName })}
              className="text-xs px-2.5 py-1.5 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-secondary hover:border-qlf-accent hover:text-qlf-ink transition-colors"
            >
              {fmt(dict.history.currentTrackOnly, { track: activeTrackName })}
            </button>
          )}
          {hasActiveFilter && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink hover:border-qlf-border-strong transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {dict.history.resetFilters}
            </button>
          )}
          <button
            type="button"
            onClick={onExportCsv}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-[2px] bg-qlf-ok-bg border border-qlf-ok text-qlf-ok hover:bg-qlf-surface-alt disabled:opacity-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? dict.history.exportingCsv : dict.history.exportCsv}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
        <div>
          <label
            htmlFor={`${baseId}-setCode`}
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterSetCodeLabel}
          </label>
          <select
            id={`${baseId}-setCode`}
            value={filter.selectedSetCode}
            onChange={(e) =>
              onFilterChange({ selectedSetCode: e.target.value })
            }
            className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono text-qlf-ink outline-none"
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
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterStageLabel}
          </label>
          <select
            id={`${baseId}-stage`}
            value={filter.stageFilter}
            onChange={(e) =>
              onFilterChange({
                stageFilter: e.target.value as MeasurementStage | "",
              })
            }
            className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono text-qlf-ink outline-none"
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
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterSessionLabel}
          </label>
          <select
            id={`${baseId}-session`}
            value={filter.sessionName}
            onChange={(e) => onFilterChange({ sessionName: e.target.value })}
            className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none"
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
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterTrackLabel}
          </label>
          <select
            id={`${baseId}-track`}
            value={filter.trackName}
            onChange={(e) => onFilterChange({ trackName: e.target.value })}
            className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none"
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
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterStartDateLabel}
          </label>
          <div className="relative">
            <input
              id={`${baseId}-startDate`}
              type="date"
              value={filter.startDate}
              onChange={(e) => onFilterChange({ startDate: e.target.value })}
              className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono text-qlf-ink outline-none"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`${baseId}-endDate`}
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterEndDateLabel}
          </label>
          <div className="relative">
            <input
              id={`${baseId}-endDate`}
              type="date"
              value={filter.endDate}
              onChange={(e) => onFilterChange({ endDate: e.target.value })}
              className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono text-qlf-ink outline-none"
            />
          </div>
        </div>

        <div className="sm:col-span-2">
          <label
            htmlFor={`${baseId}-keyword`}
            className="block text-[0.75rem] font-medium text-qlf-muted mb-1"
          >
            {dict.history.filterKeywordLabel}
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-qlf-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id={`${baseId}-keyword`}
              type="text"
              value={filter.keyword}
              onChange={(e) => onFilterChange({ keyword: e.target.value })}
              placeholder={dict.history.filterKeywordPlaceholder}
              className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] pl-8 pr-2.5 py-1.5 text-xs text-qlf-ink outline-none"
            />
          </div>
        </div>
      </div>
      {hasInvalidDateRange && (
        <div
          role="alert"
          className="mt-2.5 inline-flex items-center gap-1.5 text-xs text-qlf-warn bg-qlf-warn-bg border border-qlf-warn-line rounded-[2px] px-2.5 py-1 font-medium"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{dict.history.invalidDateRange}</span>
        </div>
      )}
    </section>
  );
});

export default HistoryFilters;
