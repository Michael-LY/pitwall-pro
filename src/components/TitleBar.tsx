import React, { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Check,
  ChevronDown,
  ClipboardCopy,
  Database,
  Download,
  FileBarChart2,
  FolderOpen,
  Gauge,
  Globe,
  Info,
  Keyboard,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Settings2,
  Square,
  Upload,
  X,
} from "lucide-react";
import {
  backupDatabase,
  getDbInfo,
  importLogsCsv,
  isTauriRuntime,
  openDataDir,
  restoreDatabase,
} from "../api/tauri";
import { useUiZoom } from "../hooks/useUiZoom";
import { useI18n } from "../i18n";
import { Tooltip } from "./Tooltip";
import type { DbInfo, TyrePreset } from "../types/telemetry";

export interface TitleBarProps {
  presets: TyrePreset[];
  activePresetId: string;
  atmPressureBar: number;
  onSelectPreset: (presetId: string) => void;
  onChangeAtmPressure: (atmBar: number) => void;
  onOpenPresetManager: () => void;
  onOpenRecordModal: () => void;
  onOpenReportModal: () => void;
  onCopySetupSheet: () => void | boolean | Promise<boolean | void>;
  onNotify?: (type: "success" | "error" | "info", message: string) => void;
  onRestoreComplete?: () => void | Promise<void>;
  onDataChanged?: () => void;
  onOpenShortcuts?: () => void;
  onOpenSnapshots?: () => void;
  onOpenInfo?: () => void;
}

const ALTITUDE_PRESETS = [
  { key: "seaLevel" as const, bar: 1.013 },
  { key: "midLow" as const, bar: 0.899 },
  { key: "highland" as const, bar: 0.795 },
];

export const TitleBar: React.FC<TitleBarProps> = React.memo(({
  presets,
  activePresetId,
  atmPressureBar,
  onSelectPreset,
  onChangeAtmPressure,
  onOpenPresetManager,
  onOpenRecordModal,
  onOpenReportModal,
  onCopySetupSheet,
  onNotify,
  onRestoreComplete,
  onDataChanged,
  onOpenShortcuts,
  onOpenSnapshots,
  onOpenInfo,
}) => {
  const { locale, setLocale, dict, fmt, locales, presetName, categoryLabel } =
    useI18n();
  const uiZoom = useUiZoom();
  const [atmOpen, setAtmOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [maintOpen, setMaintOpen] = useState(false);
  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [dbInfoLoading, setDbInfoLoading] = useState(false);
  const [dbInfoError, setDbInfoError] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const [openingDataDir, setOpeningDataDir] = useState(false);
  const [pendingRestorePath, setPendingRestorePath] = useState<string | null>(
    null
  );
  const [atmDraft, setAtmDraft] = useState<string>(atmPressureBar.toFixed(3));
  const [copied, setCopied] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const langPopoverRef = useRef<HTMLDivElement | null>(null);
  const maintPopoverRef = useRef<HTMLDivElement | null>(null);
  const backingUpRef = useRef(false);
  const restoringRef = useRef(false);
  const importingCsvRef = useRef(false);
  const openingDataDirRef = useRef(false);
  const atmValueRef = useRef<number>(atmPressureBar);
  const copiedTimerRef = useRef<number | null>(null);

  const currentLocaleMeta = useMemo(
    () => locales.find((l) => l.code === locale) ?? locales[0],
    [locales, locale]
  );

  useEffect(() => {
    atmValueRef.current = atmPressureBar;
    setAtmDraft(atmPressureBar.toFixed(3));
  }, [atmPressureBar]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!atmOpen && !langOpen && !maintOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        atmOpen &&
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setAtmDraft(atmValueRef.current.toFixed(3));
        setAtmOpen(false);
      }
      if (
        langOpen &&
        langPopoverRef.current &&
        !langPopoverRef.current.contains(e.target as Node)
      ) {
        setLangOpen(false);
      }
      if (
        maintOpen &&
        maintPopoverRef.current &&
        !maintPopoverRef.current.contains(e.target as Node)
      ) {
        setMaintOpen(false);
        setPendingRestorePath(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAtmDraft(atmValueRef.current.toFixed(3));
        setAtmOpen(false);
        setLangOpen(false);
        setMaintOpen(false);
        setPendingRestorePath(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [atmOpen, langOpen, maintOpen]);

  const groupedPresets = useMemo(() => {
    const groups = new Map<string, TyrePreset[]>();
    for (const p of presets) {
      const cat = p.category || "Other";
      const list = groups.get(cat) ?? [];
      list.push(p);
      groups.set(cat, list);
    }
    return Array.from(groups.entries());
  }, [presets]);

  const clampAtm = (val: number): number => {
    if (!Number.isFinite(val)) return 1.013;
    const rounded = Math.round(val * 1000) / 1000;
    const clamped = Math.min(1.2, Math.max(0.5, rounded));
    return Math.abs(clamped) < 1e-9 ? 0 : clamped;
  };

  const applyAtm = (val: number) => {
    const clamped = clampAtm(val);
    const changed = Math.abs(clamped - atmValueRef.current) > 1e-6;
    atmValueRef.current = clamped;
    setAtmDraft(clamped.toFixed(3));
    if (changed) {
      onChangeAtmPressure(clamped);
    }
  };

  const handleStepAtm = (delta: number) => {
    applyAtm(atmValueRef.current + delta);
  };

  const handleDraftBlurOrCommit = () => {
    const parsed = parseFloat(atmDraft);
    if (Number.isFinite(parsed)) {
      applyAtm(parsed);
    } else {
      setAtmDraft(atmValueRef.current.toFixed(3));
    }
  };

  const handleCopyClick = async () => {
    const res = await onCopySetupSheet();
    if (res === false) {
      setCopied(false);
      return;
    }
    setCopied(true);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1600);
  };

  const loadDbInfo = async () => {
    if (!isTauriRuntime()) {
      setDbInfo(null);
      setDbInfoError(dict.titleBar.dbInfoUnavailable);
      onNotify?.("info", dict.titleBar.dbInfoUnavailable);
      return;
    }
    setDbInfoLoading(true);
    setDbInfoError(null);
    try {
      const info = await getDbInfo();
      setDbInfo(info);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const text = fmt(dict.titleBar.dbInfoFailed, { err: msg });
      setDbInfoError(text);
      onNotify?.("error", text);
    } finally {
      setDbInfoLoading(false);
    }
  };

  const handleToggleMaint = () => {
    if (maintOpen) {
      setMaintOpen(false);
      setPendingRestorePath(null);
      return;
    }
    setAtmOpen(false);
    setLangOpen(false);
    setMaintOpen(true);
    void loadDbInfo();
  };

  const handleRestoreDatabase = async () => {
    if (!isTauriRuntime()) {
      onNotify?.("info", dict.titleBar.restoreUnavailable);
      return;
    }
    if (restoringRef.current) return;
    try {
      const filePath = await open({
        title: dict.titleBar.restoreDialogTitle,
        multiple: false,
        directory: false,
        filters: [{ name: "SQLite DB", extensions: ["db"] }],
      });
      if (!filePath || Array.isArray(filePath)) return;
      setPendingRestorePath(filePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify?.("error", fmt(dict.titleBar.restoreFailed, { err: msg }));
    }
  };

  const handleConfirmRestore = async () => {
    const filePath = pendingRestorePath;
    if (!filePath || restoringRef.current) return;
    restoringRef.current = true;
    setRestoring(true);
    try {
      await restoreDatabase(filePath, locale);
      setPendingRestorePath(null);
      onNotify?.("success", dict.titleBar.restoreSuccess);
      await onRestoreComplete?.();
      onDataChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify?.("error", fmt(dict.titleBar.restoreFailed, { err: msg }));
    } finally {
      restoringRef.current = false;
      setRestoring(false);
    }
  };

  const handleImportCsv = async () => {
    if (!isTauriRuntime()) {
      onNotify?.("info", dict.titleBar.importCsvUnavailable);
      return;
    }
    if (importingCsvRef.current) return;
    importingCsvRef.current = true;
    setImportingCsv(true);
    try {
      const filePath = await open({
        title: dict.titleBar.importCsvDialogTitle,
        multiple: false,
        directory: false,
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (!filePath || Array.isArray(filePath)) return;
      const result = await importLogsCsv(filePath, locale);
      onNotify?.(
        result.failed > 0 ? "error" : "success",
        fmt(dict.titleBar.importCsvSuccess, {
          imported: result.imported,
          skipped: result.skipped,
          failed: result.failed,
        })
      );
      onDataChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify?.("error", fmt(dict.titleBar.importCsvFailed, { err: msg }));
    } finally {
      importingCsvRef.current = false;
      setImportingCsv(false);
    }
  };

  const handleOpenDataDir = async () => {
    if (!isTauriRuntime()) {
      onNotify?.("info", dict.titleBar.openDataDirUnavailable);
      return;
    }
    if (openingDataDirRef.current) return;
    openingDataDirRef.current = true;
    setOpeningDataDir(true);
    try {
      await openDataDir();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify?.("error", fmt(dict.titleBar.openDataDirFailed, { err: msg }));
    } finally {
      openingDataDirRef.current = false;
      setOpeningDataDir(false);
    }
  };

  const handleBackupDatabase = async () => {
    if (!isTauriRuntime()) {
      onNotify?.("info", dict.titleBar.backupUnavailable);
      return;
    }
    if (backingUpRef.current) return;
    backingUpRef.current = true;
    setBackingUp(true);
    try {
      const filePath = await save({
        title: dict.titleBar.backupDialogTitle,
        defaultPath: "pitwall-pro-backup.db",
        filters: [{ name: "SQLite DB", extensions: ["db"] }],
      });
      if (!filePath) return;
      await backupDatabase(filePath);
      onNotify?.("success", dict.titleBar.backupSuccess);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify?.("error", fmt(dict.titleBar.backupFailed, { err: msg }));
    } finally {
      backingUpRef.current = false;
      setBackingUp(false);
    }
  };

  const handleMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch (err) {
      if (isTauriRuntime()) console.error("Failed to minimize window:", err);
    }
  };

  const handleToggleMaximize = async () => {
    try {
      await getCurrentWindow().toggleMaximize();
    } catch (err) {
      if (isTauriRuntime()) console.error("Failed to toggle maximize:", err);
    }
  };

  const handleClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch (err) {
      if (isTauriRuntime()) console.error("Failed to close window:", err);
    }
  };

  return (
    <header
      data-tauri-drag-region
      className="min-h-12 bg-[#0B0F15] border-b border-[#1F2937] flex flex-wrap min-[1260px]:flex-nowrap items-center justify-between px-2.5 min-[1180px]:px-3 py-1.5 min-[1180px]:py-0 gap-x-1.5 min-[1180px]:gap-x-2 gap-y-1.5 select-none shrink-0 z-40"
    >
      {/* Left: Brand Badge + Preset Selector + Manage Presets */}
      <div className="flex items-center gap-1.5 min-[1180px]:gap-2 flex-1">
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 pr-2 border-r border-[#1F2937] shrink-0 whitespace-nowrap"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.8)]" />
          <span
            data-tauri-drag-region
            className="font-mono text-xs font-bold tracking-wider text-slate-100"
          >
            {dict.titleBar.brand}{" "}
            <span className="text-amber-500">{dict.titleBar.brandUnit}</span>
          </span>
        </div>

        <div className="relative flex items-center min-w-[140px] flex-1 max-w-[280px] min-[1440px]:max-w-[340px]">
          <select
            value={activePresetId}
            onChange={(e) => onSelectPreset(e.target.value)}
            title={dict.titleBar.presetSelectTitle}
            aria-label={dict.titleBar.presetSelectTitle}
            className="appearance-none w-full truncate bg-[#121721] hover:bg-[#161D2A] border border-[#1F2937] focus:border-amber-500/70 rounded px-2.5 pr-7 py-1 text-xs text-slate-100 outline-none transition-colors cursor-pointer"
          >
            {groupedPresets.map(([category, items]) => (
              <optgroup
                key={category}
                label={categoryLabel(category)}
                className="bg-[#0E131A]"
              >
                {items.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {presetName(preset)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2" />
        </div>

        <Tooltip content={dict.titleBar.managePresetsTitle}>
          <button
            type="button"
            onClick={onOpenPresetManager}
            aria-label={dict.titleBar.managePresetsTitle}
            className="flex items-center gap-1 px-2 min-[1380px]:px-2.5 py-1 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] text-slate-300 hover:text-slate-100 border border-[#1F2937] transition-colors shrink-0 whitespace-nowrap"
          >
            <Settings2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="hidden min-[1380px]:inline">
              {dict.titleBar.managePresets}
            </span>
          </button>
        </Tooltip>
      </div>

      {/* Center: Global P_atm Altitude Popover */}
      <div className="relative flex items-center shrink-0" ref={popoverRef}>
        <Tooltip content={dict.titleBar.atmButtonTitle} disabled={atmOpen}>
          <button
            type="button"
            onClick={() => setAtmOpen((prev) => !prev)}
            aria-label={dict.titleBar.atmButtonTitle}
            aria-expanded={atmOpen}
            aria-haspopup="dialog"
            className={`flex items-center gap-1.5 px-2 min-[1180px]:px-2.5 py-1 rounded border text-xs transition-colors shrink-0 whitespace-nowrap ${
              atmOpen
                ? "bg-cyan-500/15 border-cyan-500/60 text-cyan-300"
                : "bg-[#121721] hover:bg-[#18202D] border-[#1F2937] text-slate-200"
            }`}
          >
            <Gauge className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="text-slate-400">{dict.titleBar.atmLabel}</span>
            <span className="font-mono tabular-nums font-semibold text-cyan-400">
              {atmPressureBar.toFixed(3)} {dict.common.units.bar}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
          </button>
        </Tooltip>

        {atmOpen && (
          <div
            role="dialog"
            aria-label={dict.titleBar.atmPopoverTitle}
            className="absolute left-1/2 -translate-x-1/2 top-full mt-2 w-72 max-w-[calc(100vw-16px)] rounded-lg bg-[#121721] border border-[#2C3A4B] shadow-2xl p-3 z-50 whitespace-normal"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-200">
                {dict.titleBar.atmPopoverTitle}
              </span>
              <span className="font-mono text-[0.8125rem] text-cyan-400 tabular-nums">
                {atmPressureBar.toFixed(3)} {dict.common.units.bar}
              </span>
            </div>

            <div className="space-y-1 mb-3">
              {ALTITUDE_PRESETS.map((alt) => {
                const isActive = Math.abs(atmPressureBar - alt.bar) < 0.0006;
                const altLabel = dict.titleBar.altitudePresets[alt.key];
                return (
                  <button
                    key={alt.key}
                    type="button"
                    onClick={() => {
                      applyAtm(alt.bar);
                      setAtmOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs border transition-colors ${
                      isActive
                        ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-200"
                        : "bg-[#090C10] hover:bg-[#161D28] border-[#1F2937] text-slate-300"
                    }`}
                  >
                    <span>{altLabel}</span>
                    <span className="font-mono tabular-nums font-semibold">
                      {alt.bar.toFixed(3)} {dict.common.units.bar}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[#1F2937]">
              <label
                htmlFor="titlebar-atm-input"
                className="block text-[0.8125rem] text-slate-400 mb-1.5"
              >
                {dict.titleBar.customAtmLabel}
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`${dict.titleBar.atmLabel} -0.001 ${dict.common.units.bar}`}
                  onClick={() => handleStepAtm(-0.001)}
                  className="px-2 py-1 rounded bg-[#090C10] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 font-mono text-xs"
                >
                  -0.001
                </button>
                <input
                  id="titlebar-atm-input"
                  type="number"
                  step="0.001"
                  min="0.500"
                  max="1.200"
                  value={atmDraft}
                  onChange={(e) => setAtmDraft(e.target.value)}
                  onBlur={handleDraftBlurOrCommit}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      handleDraftBlurOrCommit();
                      setAtmOpen(false);
                    }
                  }}
                  className="flex-1 min-w-0 bg-[#090C10] border border-[#1F2937] focus:border-cyan-500 rounded px-2 py-1 text-center font-mono tabular-nums text-xs text-slate-100 outline-none"
                />
                <button
                  type="button"
                  aria-label={`${dict.titleBar.atmLabel} +0.001 ${dict.common.units.bar}`}
                  onClick={() => handleStepAtm(0.001)}
                  className="px-2 py-1 rounded bg-[#090C10] hover:bg-[#1C2533] border border-[#1F2937] text-slate-300 font-mono text-xs"
                >
                  +0.001
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right: Quick Actions + Language Switcher + Window Controls */}
      <div className="flex items-center gap-1 min-[1180px]:gap-1.5 shrink-0 flex-wrap min-[1180px]:flex-nowrap whitespace-nowrap ml-auto">
        <button
          type="button"
          onClick={onOpenRecordModal}
          className="flex items-center gap-1 px-2 min-[1180px]:px-2.5 py-1 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-[#090C10] shadow-sm transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
          <span>{dict.titleBar.recordMeasurement}</span>
        </button>

        <Tooltip content={dict.titleBar.generateReport} shortcut="Ctrl/⌘+E">
          <button
            type="button"
            onClick={onOpenReportModal}
            aria-label={dict.titleBar.generateReport}
            className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] text-slate-200 border border-[#1F2937] transition-colors whitespace-nowrap"
          >
            <FileBarChart2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="hidden min-[1500px]:inline">
              {dict.titleBar.generateReport}
            </span>
          </button>
        </Tooltip>

        <Tooltip content={dict.titleBar.copySetupSheetTitle} shortcut="Ctrl/⌘+Shift+C">
          <button
            type="button"
            onClick={handleCopyClick}
            aria-label={copied ? dict.titleBar.copied : dict.titleBar.copySetupSheet}
            className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] text-slate-200 border border-[#1F2937] transition-colors whitespace-nowrap"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <ClipboardCopy className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}
            <span className="hidden min-[1500px]:inline">
              {copied ? dict.titleBar.copied : dict.titleBar.copySetupSheet}
            </span>
          </button>
        </Tooltip>

        {onOpenSnapshots && (
          <Tooltip content={dict.snapshots.title}>
            <button
              type="button"
              onClick={onOpenSnapshots}
              aria-label={dict.snapshots.title}
              className="flex items-center justify-center px-2 py-1 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] text-slate-200 border border-[#1F2937] transition-colors whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            </button>
          </Tooltip>
        )}

        {onOpenShortcuts && (
          <Tooltip content={dict.shortcuts.title} shortcut="F1">
            <button
              type="button"
              onClick={onOpenShortcuts}
              aria-label={dict.shortcuts.title}
              className="flex items-center justify-center px-2 py-1 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] text-slate-200 border border-[#1F2937] transition-colors whitespace-nowrap"
            >
              <Keyboard className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            </button>
          </Tooltip>
        )}

        {onOpenInfo && (
          <Tooltip content={dict.appInfo.buttonTitle}>
            <button
              type="button"
              onClick={onOpenInfo}
              aria-label={dict.appInfo.buttonLabel}
              className="flex items-center justify-center px-2 py-1 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] text-slate-200 border border-[#1F2937] transition-colors whitespace-nowrap"
            >
              <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            </button>
          </Tooltip>
        )}

        {/* Data Maintenance / Database Backup */}
        <div className="relative flex items-center" ref={maintPopoverRef}>
          <Tooltip content={dict.titleBar.dataMaintenanceTitle} disabled={maintOpen}>
            <button
              type="button"
              onClick={handleToggleMaint}
              aria-label={dict.titleBar.dataMaintenanceTitle}
              aria-expanded={maintOpen}
              aria-haspopup="dialog"
              className={`flex items-center gap-1 px-2 min-[1380px]:px-2.5 py-1 rounded border text-xs font-medium transition-colors whitespace-nowrap ${
                maintOpen
                  ? "bg-cyan-500/15 border-cyan-500/60 text-cyan-300"
                  : "bg-[#121721] hover:bg-[#1A2230] border-[#1F2937] text-slate-200"
              }`}
            >
              <Database className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="hidden min-[1380px]:inline">
                {dict.titleBar.dataMaintenance}
              </span>
            </button>
          </Tooltip>

          {maintOpen && (
            <div
              role="dialog"
              aria-label={dict.titleBar.dataMaintenanceTitle}
              className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-16px)] rounded-lg bg-[#121721] border border-[#2C3A4B] shadow-2xl p-3 z-50 space-y-2.5 whitespace-normal"
            >
              <div className="text-xs font-semibold text-slate-200">
                {dict.titleBar.dataMaintenanceTitle}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-mono uppercase tracking-wider text-cyan-400">
                  {dict.titleBar.dbInfoHeading}
                </div>
                {dbInfoLoading ? (
                  <div className="text-[0.8125rem] text-slate-400">
                    {dict.titleBar.dbInfoLoading}
                  </div>
                ) : dbInfoError ? (
                  <div className="text-[0.8125rem] text-red-300 break-words">
                    {dbInfoError}
                  </div>
                ) : dbInfo ? (
                  <div className="space-y-2">
                    <div>
                      <div className="text-xs text-slate-500 mb-0.5">
                        {dict.titleBar.dbPathLabel}
                      </div>
                      <div className="text-[0.8125rem] font-mono text-slate-200 bg-[#090C10] border border-[#1F2937] rounded px-2 py-1 break-all">
                        {dbInfo.dbPath}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 mb-0.5">
                        {dict.titleBar.statePathLabel}
                      </div>
                      <div className="text-[0.8125rem] font-mono text-slate-200 bg-[#090C10] border border-[#1F2937] rounded px-2 py-1 break-all">
                        {dbInfo.statePath}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => void handleBackupDatabase()}
                disabled={backingUp}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                {backingUp
                  ? dict.titleBar.backingUpBtn
                  : dict.titleBar.backupDbBtn}
              </button>

              <button
                type="button"
                onClick={() => void handleRestoreDatabase()}
                disabled={restoring}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#121721] hover:bg-[#1A2230] border border-[#2C3A4B] text-slate-200 disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                {restoring
                  ? dict.titleBar.restoringBtn
                  : dict.titleBar.restoreDbBtn}
              </button>

              {pendingRestorePath && (
                <div
                  role="alertdialog"
                  aria-label={dict.titleBar.restoreDbBtn}
                  className="rounded border border-amber-500/50 bg-amber-500/10 p-2.5 space-y-2"
                >
                  <p className="text-[0.8125rem] leading-snug text-amber-100 break-words">
                    {fmt(dict.titleBar.restoreConfirmMessage, {
                      file: pendingRestorePath,
                    })}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleConfirmRestore()}
                      disabled={restoring}
                      className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
                    >
                      {restoring
                        ? dict.titleBar.restoringBtn
                        : dict.titleBar.restoreConfirmBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingRestorePath(null)}
                      disabled={restoring}
                      className="flex-1 flex items-center justify-center px-2.5 py-1.5 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] border border-[#1F2937] text-slate-300 disabled:opacity-50 transition-colors"
                    >
                      {dict.titleBar.restoreCancelBtn}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleImportCsv()}
                disabled={importingCsv}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#121721] hover:bg-[#1A2230] border border-[#2C3A4B] text-slate-200 disabled:opacity-50 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                {importingCsv
                  ? dict.titleBar.importingCsvBtn
                  : dict.titleBar.importCsvBtn}
              </button>

              <button
                type="button"
                onClick={() => void handleOpenDataDir()}
                disabled={openingDataDir}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#121721] hover:bg-[#1A2230] border border-[#2C3A4B] text-slate-200 disabled:opacity-50 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                {dict.titleBar.openDataDirBtn}
              </button>
            </div>
          )}
        </div>

        {/* Language Switcher */}
        <div className="relative flex items-center" ref={langPopoverRef}>
          <Tooltip content={dict.titleBar.languageSelectTitle} disabled={langOpen}>
            <button
              type="button"
              onClick={() => setLangOpen((prev) => !prev)}
              aria-label={dict.titleBar.languageSelectTitle}
              aria-expanded={langOpen}
              aria-haspopup="menu"
              className={`flex items-center gap-1 px-2 py-1 rounded border text-xs font-medium transition-colors whitespace-nowrap ${
                langOpen
                  ? "bg-cyan-500/15 border-cyan-500/60 text-cyan-300"
                  : "bg-[#121721] hover:bg-[#1A2230] border-[#1F2937] text-slate-200"
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="font-mono text-[0.8125rem]">
                {currentLocaleMeta.shortLabel}
              </span>
              <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
            </button>
          </Tooltip>

          {langOpen && (
            <div
              role="menu"
              aria-label={dict.titleBar.languageSelectTitle}
              className="absolute right-0 top-full mt-2 min-w-[196px] max-w-[calc(100vw-16px)] rounded-lg bg-[#121721] border border-[#2C3A4B] shadow-2xl p-1.5 z-50 whitespace-normal"
            >
              {locales.map((opt) => {
                const isActive = opt.code === locale;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => {
                      setLocale(opt.code);
                      setLangOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs transition-colors whitespace-nowrap ${
                      isActive
                        ? "bg-amber-500/15 text-amber-300 font-semibold"
                        : "text-slate-300 hover:bg-[#1A2230] hover:text-slate-100"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span>{opt.nativeLabel}</span>
                      <span className="font-mono text-xs text-slate-500">
                        {opt.shortLabel}
                      </span>
                    </span>
                    {isActive && (
                      <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Interface Zoom Control */}
        <div
          role="group"
          aria-label={dict.titleBar.zoomGroupAria}
          className="flex items-center rounded border border-[#1F2937] bg-[#121721] overflow-hidden shrink-0"
        >
          <Tooltip content={dict.titleBar.zoomOutAria} shortcut="Ctrl/⌘+-">
            <button
              type="button"
              onClick={uiZoom.zoomOut}
              disabled={!uiZoom.canZoomOut}
              aria-label={dict.titleBar.zoomOutAria}
              className="px-1.5 py-1 flex items-center justify-center text-slate-300 hover:text-cyan-300 hover:bg-[#1A2230] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-300 transition-colors"
            >
              <span aria-hidden="true" className="font-mono text-sm leading-none">
                -
              </span>
            </button>
          </Tooltip>
          <Tooltip
            content={fmt(dict.titleBar.zoomResetAria, {
              percent: uiZoom.percent,
            })}
            shortcut="Ctrl/⌘+0"
          >
            <button
              type="button"
              onClick={uiZoom.resetZoom}
              aria-label={fmt(dict.titleBar.zoomResetAria, {
                percent: uiZoom.percent,
              })}
              className={`px-1.5 py-1 font-mono tabular-nums text-xs leading-none border-x border-[#1F2937] hover:bg-[#1A2230] transition-colors ${
                uiZoom.percent === 100 ? "text-cyan-400" : "text-amber-300"
              }`}
            >
              {uiZoom.percent}%
            </button>
          </Tooltip>
          <Tooltip content={dict.titleBar.zoomInAria} shortcut="Ctrl/⌘++">
            <button
              type="button"
              onClick={uiZoom.zoomIn}
              disabled={!uiZoom.canZoomIn}
              aria-label={dict.titleBar.zoomInAria}
              className="px-1.5 py-1 flex items-center justify-center text-slate-300 hover:text-cyan-300 hover:bg-[#1A2230] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-300 transition-colors"
            >
              <span aria-hidden="true" className="font-mono text-sm leading-none">
                +
              </span>
            </button>
          </Tooltip>
        </div>

        <div className="flex items-center pl-1.5 ml-1 border-l border-[#1F2937] gap-0.5">
          <Tooltip content={dict.titleBar.minimizeAria}>
            <button
              type="button"
              onClick={handleMinimize}
              aria-label={dict.titleBar.minimizeAria}
              className="w-7 h-7 flex items-center justify-center rounded text-slate-400 hover:text-slate-100 hover:bg-[#1A2230] transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip content={dict.titleBar.maximizeAria}>
            <button
              type="button"
              onClick={handleToggleMaximize}
              aria-label={dict.titleBar.maximizeAria}
              className="w-7 h-7 flex items-center justify-center rounded text-slate-400 hover:text-slate-100 hover:bg-[#1A2230] transition-colors"
            >
              <Square className="w-3 h-3" />
            </button>
          </Tooltip>
          <Tooltip content={dict.titleBar.closeAria}>
            <button
              type="button"
              onClick={handleClose}
              aria-label={dict.titleBar.closeAria}
              className="w-7 h-7 flex items-center justify-center rounded text-slate-400 hover:text-white hover:bg-red-600/80 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>
    </header>
  );
});

TitleBar.displayName = "TitleBar";

export default TitleBar;
