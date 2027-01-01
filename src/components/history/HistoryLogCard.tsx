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
  COLD_SET: "bg-cyan-500/15 text-cyan-400 border-cyan-500/35",
  HOT_PIT_IN: "bg-amber-500/15 text-amber-400 border-amber-500/35",
  POST_BLEED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/35",
};

export const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];
export const STAGE_IDS: MeasurementStage[] = ["COLD_SET", "HOT_PIT_IN", "POST_BLEED"];
const UNKNOWN_STAGE_CLASS = "bg-slate-500/15 text-slate-300 border-slate-500/35";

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
            className={`text-[0.8125rem] font-mono font-semibold border px-2 py-1 rounded ${stageClass}`}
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
                <span className="text-[0.8125rem] font-mono font-semibold text-slate-300 whitespace-nowrap">
                  {wheelMeta.code} {wheelMeta.short}
                </span>
                {deltaP !== null && (
                  <span className="text-[0.8125rem] font-mono tabular-nums text-cyan-400 whitespace-nowrap">
                    {dict.common.units.deltaP} {deltaP >= 0 ? "+" : ""}
                    {deltaP.toFixed(2)} {dict.common.units.bar}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 text-[0.8125rem] mb-1">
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
              <div className="pt-1 border-t border-[#1F2937] flex items-center justify-between text-[0.8125rem]">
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
          <span className="text-[0.8125rem] font-mono uppercase text-slate-500 shrink-0 mt-0.5">
            {dict.history.noteBadge}
          </span>
          <span className="leading-relaxed break-words">{log.notes}</span>
        </div>
      )}
    </article>
  );
});

export default HistoryLogCard;
