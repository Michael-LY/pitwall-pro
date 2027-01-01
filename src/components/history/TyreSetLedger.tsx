import { memo } from "react";
import { Flame, Layers, Pencil, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n";
import type { TyreSetSummary } from "../../types/telemetry";

export interface TyreSetLedgerProps {
  tyreSets: TyreSetSummary[];
  activeSetCode: string;
  selectedSetCode: string;
  onToggleSetFilter: (setCode: string) => void;
  onSelectAllSets: () => void;
  onOpenEditSet: (setItem: TyreSetSummary) => void;
  onRequestDeleteSet: (setItem: TyreSetSummary) => void;
}

export const TyreSetLedger = memo(function TyreSetLedger({
  tyreSets,
  activeSetCode,
  selectedSetCode,
  onToggleSetFilter,
  onSelectAllSets,
  onOpenEditSet,
  onRequestDeleteSet,
}: TyreSetLedgerProps) {
  const { dict, fmt } = useI18n();

  return (
    <section className="telemetry-card rounded-none border-t-2 border-t-qlf-ink p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 pb-2 border-b border-qlf-border">
        <div className="flex flex-wrap items-center gap-2">
          <Layers className="w-4 h-4 text-qlf-accent-text" />
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-qlf-ink">
            {dict.history.ledgerTitle}
          </h2>
          <span className="text-[0.8125rem] font-mono tabular-nums text-qlf-secondary bg-qlf-surface-alt border border-qlf-border px-2 py-0.5 rounded-[2px]">
            {fmt(dict.history.setsCount, { count: tyreSets.length })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeSetCode && (
            <button
              type="button"
              onClick={() => onToggleSetFilter(activeSetCode)}
              className={`text-xs px-2.5 py-1 rounded-[2px] border transition-colors font-mono ${
                selectedSetCode === activeSetCode
                  ? "bg-qlf-inv border-qlf-inv text-qlf-inv-fg font-semibold"
                  : "bg-qlf-surface border-qlf-border text-qlf-ink hover:border-qlf-accent"
              }`}
            >
              {fmt(dict.history.activeWorkbenchBtn, { code: activeSetCode })}
            </button>
          )}
          <button
            type="button"
            onClick={onSelectAllSets}
            className={`text-xs px-2.5 py-1 rounded-[2px] border transition-colors ${
              selectedSetCode === ""
                ? "bg-qlf-tint text-[#202220] border-qlf-accent font-semibold"
                : "bg-qlf-surface border-qlf-border text-qlf-secondary hover:text-qlf-ink hover:border-qlf-border-strong"
            }`}
          >
            {dict.history.allSetsBtn}
          </button>
        </div>
      </div>

      {tyreSets.length === 0 ? (
        <div className="text-xs text-qlf-muted py-3 px-3 border border-dashed border-qlf-border-strong rounded-[2px] bg-qlf-surface-alt">
          {dict.history.emptyLedger}
        </div>
      ) : (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {tyreSets.map((setItem) => {
            const isSelected = selectedSetCode === setItem.setCode;
            const isActiveWorkbench = activeSetCode === setItem.setCode;
            return (
              <div
                key={setItem.id}
                className={`min-w-[250px] max-w-[320px] shrink-0 rounded-none p-2.5 border border-t-2 transition-colors ${
                  isSelected
                    ? "bg-qlf-tint-faint border-qlf-accent border-t-qlf-accent"
                    : "bg-qlf-surface-alt border-qlf-border border-t-qlf-ink hover:border-qlf-accent-bright"
                }`}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onToggleSetFilter(setItem.setCode)}
                  className="w-full text-left"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono tabular-nums text-sm font-bold text-qlf-ink truncate">
                        {setItem.setCode}
                      </span>
                      {isActiveWorkbench && (
                        <span className="text-[0.7rem] font-mono font-bold uppercase tracking-wider text-qlf-accent-text whitespace-nowrap shrink-0">
                          {dict.history.activeSetBadge}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] text-[0.75rem] font-mono tabular-nums bg-qlf-surface text-qlf-ink border border-qlf-border-strong font-semibold shrink-0 whitespace-nowrap">
                      <Flame className="w-3 h-3 text-qlf-warn" />
                      {setItem.heatCycles} {dict.common.units.hc}
                    </span>
                  </div>
                  <div className="text-xs text-qlf-secondary leading-snug truncate mb-1.5">
                    {setItem.compound || dict.history.unspecifiedCompound}
                  </div>
                  <div className="flex items-center justify-between text-[0.8125rem] font-mono tabular-nums text-qlf-muted pt-1 border-t border-qlf-border">
                    <span>{fmt(dict.history.logsCount, { count: setItem.totalLogs })}</span>
                    <span>
                      {setItem.lastUsedDate ? setItem.lastUsedDate : "—"}
                    </span>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 mt-1.5 pt-1.5 border-t border-qlf-border">
                  <button
                    type="button"
                    onClick={() => onOpenEditSet(setItem)}
                    aria-label={fmt(dict.history.editSetAria, {
                      code: setItem.setCode,
                    })}
                    className="inline-flex items-center gap-1 text-[0.75rem] px-2 py-1 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink hover:border-qlf-accent transition-colors"
                  >
                    <Pencil className="w-3 h-3" />
                    {dict.history.editSetBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteSet(setItem)}
                    aria-label={fmt(dict.history.deleteSetAria, {
                      code: setItem.setCode,
                    })}
                    className="inline-flex items-center gap-1 text-[0.75rem] px-2 py-1 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-muted hover:text-qlf-alert-text hover:border-qlf-alert transition-colors"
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
  );
});

export default TyreSetLedger;
