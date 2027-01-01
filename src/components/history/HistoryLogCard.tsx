import { memo } from "react";
import { ArrowUpRight, Pencil, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n";
import type {
  MeasurementLog,
  MeasurementStage,
  WheelId,
  WheelMeasurement,
} from "../../types/telemetry";

export const STAGE_CLASS: Record<MeasurementStage, string> = {
  COLD_SET: "bg-qlf-tint text-[#202220] border-qlf-accent",
  HOT_PIT_IN: "bg-qlf-warn-bg text-qlf-warn border-qlf-warn-line",
  POST_BLEED: "bg-qlf-ok-bg text-qlf-ok border-qlf-ok",
};

const STAGE_BORDER_LEFT: Record<MeasurementStage, string> = {
  COLD_SET: "border-l-qlf-accent",
  HOT_PIT_IN: "border-l-qlf-warn-line",
  POST_BLEED: "border-l-qlf-ok",
};

export const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];
export const STAGE_IDS: MeasurementStage[] = ["COLD_SET", "HOT_PIT_IN", "POST_BLEED"];
const UNKNOWN_STAGE_CLASS = "bg-qlf-surface-alt text-qlf-secondary border-qlf-border-strong";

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

export interface HistoryLogCardProps {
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

export const HistoryLogCard = memo(function HistoryLogCard({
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
  const stageLeftBorder = STAGE_BORDER_LEFT[log.stage] ?? "border-l-qlf-ink";
  const stageBadge = dict.common.stages[log.stage]?.badge ?? log.stage;

  return (
    <article
      className={`telemetry-card rounded-none border-l-[3px] ${stageLeftBorder} hover:border-qlf-border-strong p-4 transition-colors`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-qlf-border">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(log.id)}
            aria-label={`${dict.history.selectLogAria} #${log.id}`}
            className="w-3.5 h-3.5 rounded-[1px] border-qlf-border-strong bg-qlf-surface accent-[#2152e7] cursor-pointer"
          />
          <span className="font-mono tabular-nums text-xs font-bold text-qlf-ink bg-qlf-surface-alt border border-qlf-border px-2 py-1 rounded-[2px]">
            #{log.id} · {log.logDate} {log.logTime}
          </span>
          <span className="text-xs font-semibold text-qlf-inv-fg bg-qlf-inv px-2 py-1 rounded-[2px]">
            {log.trackName || dict.history.unspecifiedTrack}
          </span>
          <span className="text-xs font-mono font-bold text-qlf-ink bg-qlf-surface-alt border border-qlf-border-strong px-2 py-1 rounded-[2px]">
            {log.sessionName}
          </span>
          <span
            className={`text-[0.75rem] font-mono font-semibold border px-2 py-1 rounded-[2px] ${stageClass}`}
          >
            {stageBadge}
          </span>
          <span className="text-xs font-mono font-semibold text-qlf-accent-text bg-qlf-tint-faint border border-qlf-accent/40 px-2 py-1 rounded-[2px]">
            {log.tyreSetCode}
          </span>
          {log.tyreCompound && (
            <span className="text-xs text-qlf-secondary break-words">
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
            className="inline-flex items-center gap-1 text-xs px-2 py-1.5 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink hover:border-qlf-accent transition-colors"
          >
            <Pencil className="w-3.5 h-3.5" />
            {dict.history.editBtn}
          </button>

          <button
            type="button"
            onClick={() => onBackfill(log)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-[2px] bg-qlf-tint-soft border border-qlf-accent text-qlf-ink hover:bg-qlf-tint transition-colors"
          >
            <ArrowUpRight className="w-3.5 h-3.5 text-qlf-accent-text" />
            {dict.history.backfillBtn}
          </button>

          {isConfirmingDelete ? (
            <div className="inline-flex items-center gap-1.5 bg-qlf-alert-bg border border-qlf-alert rounded-[2px] px-2 py-1">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => onConfirmDelete(log.id)}
                className="text-xs font-bold text-qlf-alert-text hover:underline disabled:opacity-50"
              >
                {isDeleting ? dict.history.deleting : dict.history.confirmDelete}
              </button>
              <span className="text-qlf-border-strong">|</span>
              <button
                type="button"
                disabled={isDeleting}
                onClick={onCancelDelete}
                className="text-xs text-qlf-secondary hover:text-qlf-ink disabled:opacity-50"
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
              className="inline-flex items-center gap-1 text-xs px-2 py-1.5 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-muted hover:text-qlf-alert-text hover:border-qlf-alert transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Environment Metrics Strip */}
      <div className="flex flex-wrap items-center gap-4 py-2 text-xs text-qlf-muted">
        <div>
          {dict.history.ambientTemp}{" "}
          <span className="font-mono tabular-nums text-qlf-ink font-semibold">
            {formatEnvNum(log.ambientTempC, 1, dict.common.units.celsius)}
          </span>
        </div>
        <div>
          {dict.history.trackTemp}{" "}
          <span className="font-mono tabular-nums text-qlf-warn font-semibold">
            {formatEnvNum(log.trackTempC, 1, dict.common.units.celsius)}
          </span>
        </div>
        <div>
          {dict.history.atmPressure}{" "}
          <span className="font-mono tabular-nums text-qlf-accent-text font-semibold">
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
              className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                <span className="text-[0.8125rem] font-mono font-bold text-qlf-ink whitespace-nowrap">
                  {wheelMeta.code} {wheelMeta.short}
                </span>
                {deltaP !== null && (
                  <span className="text-[0.75rem] font-mono tabular-nums text-qlf-accent-text font-semibold whitespace-nowrap">
                    {dict.common.units.deltaP} {deltaP >= 0 ? "+" : ""}
                    {deltaP.toFixed(2)} {dict.common.units.bar}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 text-[0.75rem] mb-1">
                <div>
                  <div className="text-qlf-muted">{dict.history.colCold}</div>
                  <div className="font-mono tabular-nums text-qlf-ink font-semibold">
                    {formatBar(w.coldBar, dict.common.units.bar)}
                  </div>
                </div>
                <div>
                  <div className="text-qlf-muted">
                    {dict.history.colHotTarget}
                  </div>
                  <div className="font-mono tabular-nums text-qlf-ok font-semibold">
                    {formatBar(w.hotTargetBar, dict.common.units.bar)}
                  </div>
                </div>
                <div>
                  <div className="text-qlf-muted">
                    {dict.history.colHotActual}
                  </div>
                  <div
                    className={`font-mono tabular-nums font-bold ${
                      !isFiniteNum(w.hotActualBar)
                        ? "text-qlf-muted"
                        : diffTarget !== null && Math.abs(diffTarget) <= 0.03
                          ? "text-qlf-ok"
                          : "text-qlf-alert-text"
                    }`}
                  >
                    {formatBar(w.hotActualBar, dict.common.units.bar)}
                  </div>
                </div>
              </div>
              <div className="pt-1 border-t border-qlf-border flex items-center justify-between text-[0.75rem]">
                <span className="text-qlf-muted">{dict.history.omiLabel}</span>
                <span className="font-mono tabular-nums text-qlf-secondary">
                  {formatOmi(w, dict.common.units.celsius)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Notes */}
      {log.notes && (
        <div className="mt-2.5 pt-2 border-t border-qlf-border text-xs text-qlf-secondary flex items-start gap-2">
          <span className="text-[0.75rem] font-mono uppercase font-semibold text-qlf-muted shrink-0 mt-0.5">
            {dict.history.noteBadge}
          </span>
          <span className="leading-relaxed break-words">{log.notes}</span>
        </div>
      )}
    </article>
  );
});

export default HistoryLogCard;
