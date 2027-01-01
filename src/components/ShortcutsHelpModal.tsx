import React, { useEffect, useId } from "react";
import { Keyboard, X } from "lucide-react";
import { useI18n } from "../i18n";

export interface ShortcutsHelpModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string;
  label: string;
}

export const ShortcutsHelpModal: React.FC<ShortcutsHelpModalProps> = ({
  open,
  onClose,
}) => {
  const { dict } = useI18n();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const tabRows: ShortcutRow[] = [
    { keys: "Ctrl/⌘ + 1", label: dict.nav.tabs.ideal.label },
    { keys: "Ctrl/⌘ + 2", label: dict.nav.tabs.trial.label },
    { keys: "Ctrl/⌘ + 3", label: dict.nav.tabs.temp.label },
    { keys: "Ctrl/⌘ + 4", label: dict.nav.tabs.omi.label },
    { keys: "Ctrl/⌘ + 5", label: dict.nav.tabs.history.label },
    { keys: "Ctrl/⌘ + 6", label: dict.nav.tabs.trend.label },
  ];

  const actionRows: ShortcutRow[] = [
    { keys: "Ctrl/⌘ + S", label: dict.shortcuts.openRecordModal },
    { keys: "Ctrl/⌘ + Shift + C", label: dict.shortcuts.copySetupSheet },
    { keys: "Ctrl/⌘ + E", label: dict.shortcuts.openReportModal },
    { keys: "Shift + ? / F1", label: dict.shortcuts.helpToggle },
  ];

  const viewRows: ShortcutRow[] = [
    { keys: "Ctrl/⌘ + = / +", label: dict.shortcuts.zoomIn },
    { keys: "Ctrl/⌘ + -", label: dict.shortcuts.zoomOut },
    { keys: "Ctrl/⌘ + 0", label: dict.shortcuts.zoomReset },
  ];

  const renderRow = (row: ShortcutRow) => (
    <li
      key={row.keys}
      className="flex items-center justify-between gap-3 py-1.5"
    >
      <span className="text-xs text-qlf-secondary">{row.label}</span>
      <kbd className="shrink-0 font-mono text-[0.8125rem] px-2 py-0.5 rounded-[2px] bg-qlf-surface-alt border border-qlf-border-strong text-qlf-ink whitespace-nowrap">
        {row.keys}
      </kbd>
    </li>
  );

  return (
    <div
      className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-qlf-surface border border-qlf-border-strong border-t-2 border-t-qlf-ink rounded-[2px] w-full max-w-md max-h-[calc(100vh-2rem)] flex flex-col shadow-qlf"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-qlf-border bg-qlf-surface-alt shrink-0">
          <div className="flex items-center gap-2.5">
            <Keyboard className="w-5 h-5 text-qlf-accent-text shrink-0" />
            <div>
              <h2
                id={titleId}
                className="font-display text-sm font-bold text-qlf-ink"
              >
                {dict.shortcuts.title}
              </h2>
              <p className="text-[0.8125rem] text-qlf-muted">
                {dict.shortcuts.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.common.actions.close}
            className="p-1.5 rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-subtle transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto min-h-0">
          <section>
            <h3 className="text-[0.75rem] font-mono font-bold uppercase tracking-wider text-qlf-accent-text mb-1">
              {dict.shortcuts.groupTabs}
            </h3>
            <ul className="divide-y divide-qlf-border">
              {tabRows.map(renderRow)}
            </ul>
          </section>

          <section>
            <h3 className="text-[0.75rem] font-mono font-bold uppercase tracking-wider text-qlf-ink mb-1">
              {dict.shortcuts.groupActions}
            </h3>
            <ul className="divide-y divide-qlf-border">
              {actionRows.map(renderRow)}
            </ul>
          </section>

          <section>
            <h3 className="text-[0.75rem] font-mono font-bold uppercase tracking-wider text-qlf-accent-text mb-1">
              {dict.shortcuts.groupView}
            </h3>
            <ul className="divide-y divide-qlf-border">
              {viewRows.map(renderRow)}
            </ul>
          </section>

          <p className="text-[0.8125rem] text-qlf-muted leading-relaxed border-t border-qlf-border pt-3">
            {dict.shortcuts.footerHint}
          </p>
        </div>
      </div>
    </div>
  );
};

export default ShortcutsHelpModal;
