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
    <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Layers className="w-4 h-4 text-amber-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            {dict.history.ledgerTitle}
          </h2>
          <span className="text-[0.8125rem] font-mono tabular-nums text-slate-400 bg-carbon-900 border border-[#1F2937] px-2 py-0.5 rounded">
            {fmt(dict.history.setsCount, { count: tyreSets.length })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeSetCode && (
            <button
              type="button"
              onClick={() => onToggleSetFilter(activeSetCode)}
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
            onClick={onSelectAllSets}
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
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {tyreSets.map((setItem) => {
            const isSelected = selectedSetCode === setItem.setCode;
            const isActiveWorkbench = activeSetCode === setItem.setCode;
            return (
              <div
                key={setItem.id}
                className={`min-w-[250px] max-w-[320px] shrink-0 rounded-lg p-2.5 border transition-all ${
                  isSelected
                    ? "bg-amber-500/10 border-amber-500 shadow-[0_0_0_1px_rgba(245,158,11,0.25)]"
                    : "bg-carbon-900/90 border-[#1F2937] hover:border-slate-600"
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
                      <span className="font-mono tabular-nums text-sm font-bold text-slate-100 truncate">
                        {setItem.setCode}
                      </span>
                      {isActiveWorkbench && (
                        <span className="text-xs font-mono uppercase tracking-wider text-cyan-400 whitespace-nowrap shrink-0">
                          {dict.history.activeSetBadge}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.8125rem] font-mono tabular-nums bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0 whitespace-nowrap">
                      <Flame className="w-3 h-3" />
                      {setItem.heatCycles} {dict.common.units.hc}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 leading-snug truncate mb-1.5">
                    {setItem.compound || dict.history.unspecifiedCompound}
                  </div>
                  <div className="flex items-center justify-between text-[0.8125rem] font-mono tabular-nums text-slate-400 pt-1 border-t border-[#1F2937]">
                    <span>{fmt(dict.history.logsCount, { count: setItem.totalLogs })}</span>
                    <span>
                      {setItem.lastUsedDate ? setItem.lastUsedDate : "—"}
                    </span>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 mt-1.5 pt-1.5 border-t border-[#1F2937]">
                  <button
                    type="button"
                    onClick={() => onOpenEditSet(setItem)}
                    aria-label={fmt(dict.history.editSetAria, {
                      code: setItem.setCode,
                    })}
                    className="inline-flex items-center gap-1 text-[0.8125rem] px-2 py-1 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors"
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
                    className="inline-flex items-center gap-1 text-[0.8125rem] px-2 py-1 rounded bg-carbon-900 border border-[#1F2937] text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors"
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
