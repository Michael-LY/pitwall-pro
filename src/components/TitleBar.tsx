import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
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
  Palette,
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
import { THEME_OPTIONS, type QlfTheme } from "../hooks/useTheme";
import { useUiZoom } from "../hooks/useUiZoom";
import { useI18n } from "../i18n";
import { Tooltip, getRootZoomFactor } from "./Tooltip";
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
  theme?: QlfTheme;
  onSelectTheme?: (theme: QlfTheme) => void;
}

const THEME_LABEL_KEYS: Record<
  QlfTheme,
  "defaultLight" | "defaultDark" | "minimalistFlatLight" | "minimalistFlatDark"
> = {
  light: "defaultLight",
  dark: "defaultDark",
  "minimalist-flat": "minimalistFlatLight",
  "minimalist-flat-dark": "minimalistFlatDark",
};

const THEME_MENU_FALLBACK_WIDTH_PX = 216;
const THEME_MENU_TOP_OFFSET_PX = 8;
const THEME_MENU_VIEWPORT_MARGIN_PX = 8;
// Above the titlebar (z-40), modals/toasts (z-50), and tooltips (z-60).
const THEME_MENU_Z_INDEX = 70;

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
  theme = "light",
  onSelectTheme,
}) => {
  const { locale, setLocale, dict, fmt, locales, presetName, categoryLabel } =
    useI18n();
  const uiZoom = useUiZoom();
  const [atmOpen, setAtmOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [maintOpen, setMaintOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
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
  const themePopoverRef = useRef<HTMLDivElement | null>(null);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const [themeMenuPos, setThemeMenuPos] = useState<{
    top: number;
    left: number;
  } | null>(null);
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
    if (!atmOpen && !langOpen && !maintOpen && !themeOpen) return;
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
      if (themeOpen) {
        const target = e.target as Node;
        const insideTrigger = themePopoverRef.current?.contains(target) ?? false;
        const insideMenu = themeMenuRef.current?.contains(target) ?? false;
        if (!insideTrigger && !insideMenu) {
          setThemeOpen(false);
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAtmDraft(atmValueRef.current.toFixed(3));
        setAtmOpen(false);
        setLangOpen(false);
        setMaintOpen(false);
        setThemeOpen(false);
        setPendingRestorePath(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [atmOpen, langOpen, maintOpen, themeOpen]);

  const updateThemeMenuPosition = useCallback(() => {
    const trigger = themePopoverRef.current;
    if (!trigger) return;
    const triggerRect = trigger.getBoundingClientRect();
    const menuRect = themeMenuRef.current?.getBoundingClientRect();
    const menuWidth =
      menuRect && menuRect.width > 0
        ? menuRect.width
        : THEME_MENU_FALLBACK_WIDTH_PX;
    const zoom = getRootZoomFactor();
    const viewportWidth =
      window.innerWidth || document.documentElement.clientWidth || 0;
    const maxLeft = Math.max(
      THEME_MENU_VIEWPORT_MARGIN_PX,
      viewportWidth - menuWidth - THEME_MENU_VIEWPORT_MARGIN_PX
    );
    const leftVisual = Math.max(
      THEME_MENU_VIEWPORT_MARGIN_PX,
      Math.min(triggerRect.right - menuWidth, maxLeft)
    );
    const topVisual = triggerRect.bottom + THEME_MENU_TOP_OFFSET_PX;
    // getBoundingClientRect returns visual pixels under a CSS `zoom` on <html>,
    // while fixed offsets are scaled again, so normalize as Tooltip does.
    setThemeMenuPos({ top: topVisual / zoom, left: leftVisual / zoom });
  }, []);

  useLayoutEffect(() => {
    if (!themeOpen) {
      setThemeMenuPos(null);
      return;
    }
    updateThemeMenuPosition();
  }, [themeOpen, updateThemeMenuPosition]);

  useEffect(() => {
    if (!themeOpen) return;
    const onResize = () => updateThemeMenuPosition();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [themeOpen, updateThemeMenuPosition]);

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
      className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[40px_38px] items-center bg-qlf-surface border-b border-qlf-border-strong qlf-ruler-bottom xl:flex xl:flex-nowrap xl:items-center xl:h-11 xl:px-3 xl:gap-x-1.5 select-none shrink-0 z-40"
    >
      {/* Narrow mode (< 1280px): Row 1 structural hairline & full-width drag surface */}
      <div
        aria-hidden="true"
        data-tauri-drag-region
        className="col-span-full row-start-1 h-full border-b border-qlf-border z-0 xl:hidden"
      />
      {/* Narrow mode (< 1280px): Row 2 subtle drafting band */}
      <div
        aria-hidden="true"
        className="col-span-full row-start-2 h-full bg-qlf-surface-alt z-0 xl:hidden"
      />

      {/* Brand Badge (Row 1 Left | XL Order 1) */}
      <div
        data-tauri-drag-region
        className="relative z-10 col-start-1 row-start-1 flex items-center gap-2 pl-2.5 pr-2.5 h-full border-r border-qlf-border shrink-0 whitespace-nowrap xl:pl-0 xl:h-auto xl:order-1"
      >
        <span
          aria-hidden="true"
          className="w-3 h-3 bg-qlf-inv border border-qlf-border-strong inline-flex items-center justify-end p-[2px]"
        >
          <span className="w-1.5 h-1.5 bg-qlf-accent" />
        </span>
        <span
          data-tauri-drag-region
          className="font-mono text-xs font-bold tracking-wider text-qlf-ink"
        >
          {dict.titleBar.brand}{" "}
          <span className="text-qlf-accent-text">{dict.titleBar.brandUnit}</span>
        </span>
      </div>

      {/* Preset Selector + Manage Presets (Row 2 Left | XL Order 2) */}
      <div className="relative z-10 col-start-1 col-end-3 row-start-2 flex items-center gap-1.5 pl-2.5 pr-2 min-w-0 w-full max-w-[388px] xl:w-auto xl:max-w-none xl:p-0 xl:flex-initial xl:order-2">
        <div className="relative flex items-center min-w-0 flex-1 max-w-[340px] xl:w-[210px] 2xl:w-[260px] xl:max-w-[260px]">
          <select
            value={activePresetId}
            onChange={(e) => onSelectPreset(e.target.value)}
            title={dict.titleBar.presetSelectTitle}
            aria-label={dict.titleBar.presetSelectTitle}
            className="appearance-none w-full h-7 truncate bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 pr-7 text-xs text-qlf-ink outline-none transition-colors cursor-pointer xl:bg-qlf-surface-alt"
          >
            {groupedPresets.map(([category, items]) => (
              <optgroup
                key={category}
                label={categoryLabel(category)}
                className="bg-qlf-surface text-qlf-ink"
              >
                {items.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {presetName(preset)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-qlf-muted pointer-events-none absolute right-2" />
        </div>

        <Tooltip content={dict.titleBar.managePresetsTitle}>
          <button
            type="button"
            onClick={onOpenPresetManager}
            aria-label={dict.titleBar.managePresetsTitle}
            className="h-7 w-7 xl:w-auto xl:px-2 2xl:px-2.5 flex items-center justify-center gap-1 rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle text-qlf-secondary hover:text-qlf-ink border border-qlf-border hover:border-qlf-border-strong transition-colors shrink-0 whitespace-nowrap"
          >
            <Settings2 className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
            <span className="hidden 2xl:inline">
              {dict.titleBar.managePresets}
            </span>
          </button>
        </Tooltip>
      </div>

      {/* Global P_atm Altitude Popover (Row 1 Left | XL Order 3) */}
      <div
        className="relative z-10 col-start-2 row-start-1 justify-self-start flex items-center pl-2 shrink-0 xl:pl-0 xl:order-3"
        ref={popoverRef}
      >
        <Tooltip content={dict.titleBar.atmButtonTitle} disabled={atmOpen}>
          <button
            type="button"
            onClick={() => setAtmOpen((prev) => !prev)}
            aria-label={dict.titleBar.atmButtonTitle}
            aria-expanded={atmOpen}
            aria-haspopup="dialog"
            className={`h-7 flex items-center gap-1.5 px-2 xl:px-2.5 rounded-[2px] border text-xs transition-colors shrink-0 whitespace-nowrap ${
              atmOpen
                ? "bg-qlf-tint-soft border-qlf-accent text-qlf-ink font-semibold"
                : "bg-qlf-surface-alt hover:bg-qlf-surface-subtle border-qlf-border text-qlf-ink"
            }`}
          >
            <Gauge className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
            <span className="hidden xl:inline text-qlf-muted">
              {dict.titleBar.atmLabel}
            </span>
            <span className="font-mono tabular-nums font-bold text-qlf-accent-text">
              {atmPressureBar.toFixed(3)} {dict.common.units.bar}
            </span>
            <ChevronDown className="w-3 h-3 text-qlf-muted shrink-0" />
          </button>
        </Tooltip>

        {atmOpen && (
          <div
            role="dialog"
            aria-label={dict.titleBar.atmPopoverTitle}
            className="absolute left-0 xl:left-1/2 xl:-translate-x-1/2 top-full mt-2 w-72 max-w-[calc(100vw-16px)] rounded-[2px] bg-qlf-surface border border-qlf-border-strong shadow-qlf p-3 z-50 whitespace-normal"
          >
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-qlf-border">
              <span className="text-xs font-semibold text-qlf-ink">
                {dict.titleBar.atmPopoverTitle}
              </span>
              <span className="font-mono text-[0.8125rem] font-semibold text-qlf-accent-text tabular-nums">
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
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-[2px] text-xs border transition-colors ${
                      isActive
                        ? "bg-qlf-tint-soft border-qlf-accent text-qlf-ink font-semibold"
                        : "bg-qlf-surface-alt hover:bg-qlf-surface-subtle border-qlf-border text-qlf-secondary"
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

            <div className="pt-2 border-t border-qlf-border">
              <label
                htmlFor="titlebar-atm-input"
                className="block text-[0.8125rem] text-qlf-muted mb-1.5"
              >
                {dict.titleBar.customAtmLabel}
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`${dict.titleBar.atmLabel} -0.001 ${dict.common.units.bar}`}
                  onClick={() => handleStepAtm(-0.001)}
                  className="px-2 py-1 rounded-[2px] bg-qlf-surface-alt hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink font-mono text-xs"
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
                  className="flex-1 min-w-0 bg-qlf-paper border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2 py-1 text-center font-mono tabular-nums text-xs text-qlf-ink outline-none"
                />
                <button
                  type="button"
                  aria-label={`${dict.titleBar.atmLabel} +0.001 ${dict.common.units.bar}`}
                  onClick={() => handleStepAtm(0.001)}
                  className="px-2 py-1 rounded-[2px] bg-qlf-surface-alt hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink font-mono text-xs"
                >
                  +0.001
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Wide-screen elastic drag region (XL Order 4) */}
      <div
        aria-hidden="true"
        data-tauri-drag-region
        className="hidden xl:block xl:flex-1 xl:min-w-4 xl:h-full xl:order-4"
      />

      {/* Row 1 Right: Primary CTA + Theme Toggle + Window Controls (always locked top-right) */}
      <div className="relative z-10 col-start-3 row-start-1 justify-self-end flex items-center gap-1 pr-1.5 shrink-0 xl:contents">
        <button
          type="button"
          onClick={onOpenRecordModal}
          className="h-7 flex items-center gap-1 px-2.5 rounded-[2px] text-xs font-semibold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg border border-qlf-accent transition-colors shrink-0 whitespace-nowrap xl:order-5"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
          <span>{dict.titleBar.recordMeasurement}</span>
        </button>

        {onSelectTheme && (
          <div
            className="relative flex items-center shrink-0 xl:order-7"
            ref={themePopoverRef}
          >
            <Tooltip content={dict.titleBar.themeSelectTitle} disabled={themeOpen}>
              <button
                type="button"
                onClick={() => setThemeOpen((prev) => !prev)}
                aria-label={dict.titleBar.themeSelectTitle}
                aria-expanded={themeOpen}
                aria-haspopup="dialog"
                className={`h-7 w-7 flex items-center justify-center rounded-[2px] text-xs font-medium border transition-colors shrink-0 whitespace-nowrap ${
                  themeOpen
                    ? "bg-qlf-tint-soft border-qlf-accent text-qlf-ink"
                    : "bg-qlf-surface hover:bg-qlf-surface-alt text-qlf-ink border-qlf-border hover:border-qlf-border-strong"
                }`}
              >
                <Palette className="w-3.5 h-3.5 text-qlf-ink shrink-0" />
              </button>
            </Tooltip>

            {themeOpen &&
              createPortal(
                <div
                  ref={themeMenuRef}
                  role="dialog"
                  aria-label={dict.titleBar.themeSelectTitle}
                  style={{
                    position: "fixed",
                    top: themeMenuPos?.top ?? 0,
                    left: themeMenuPos?.left ?? 0,
                    zIndex: THEME_MENU_Z_INDEX,
                    visibility: themeMenuPos ? "visible" : "hidden",
                  }}
                  className="min-w-[216px] max-w-[calc(100vw-16px)] rounded-[2px] bg-qlf-surface border border-qlf-border-strong shadow-qlf p-1 whitespace-normal"
                >
                  <div
                    role="group"
                    aria-label={dict.titleBar.themeSelectTitle}
                    className="space-y-0.5"
                  >
                    {THEME_OPTIONS.map((option) => {
                      const isActive = option === theme;
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => {
                            onSelectTheme(option);
                            setThemeOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[2px] text-xs transition-colors whitespace-nowrap ${
                            isActive
                              ? "bg-qlf-tint-soft text-qlf-ink font-semibold"
                              : "text-qlf-secondary hover:bg-qlf-surface-alt hover:text-qlf-ink"
                          }`}
                        >
                          <span>
                            {dict.titleBar.themes[THEME_LABEL_KEYS[option]]}
                          </span>
                          {isActive && (
                            <Check className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>,
                document.body
              )}
          </div>
        )}

        <div className="flex items-center pl-1.5 ml-0.5 border-l border-qlf-border gap-0.5 shrink-0 xl:order-11">
          <Tooltip content={dict.titleBar.minimizeAria}>
            <button
              type="button"
              onClick={handleMinimize}
              aria-label={dict.titleBar.minimizeAria}
              className="w-7 h-7 flex items-center justify-center rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-alt transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          <Tooltip content={dict.titleBar.maximizeAria}>
            <button
              type="button"
              onClick={handleToggleMaximize}
              aria-label={dict.titleBar.maximizeAria}
              className="w-7 h-7 flex items-center justify-center rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-alt transition-colors"
            >
              <Square className="w-3 h-3" />
            </button>
          </Tooltip>
          <Tooltip content={dict.titleBar.closeAria}>
            <button
              type="button"
              onClick={handleClose}
              aria-label={dict.titleBar.closeAria}
              className="w-7 h-7 flex items-center justify-center rounded-[2px] text-qlf-muted hover:text-[#fafaf8] hover:bg-qlf-alert transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Row 2 Right: Utility Icons + Language Switcher + Zoom Control */}
      <div className="relative z-10 col-start-3 row-start-2 justify-self-end flex items-center gap-1 pr-2 min-[920px]:gap-1.5 min-[920px]:pr-2.5 shrink-0 whitespace-nowrap xl:contents">
        {/* Tool Icon Group (XL Order 6) */}
        <div className="flex items-center gap-1 shrink-0 xl:order-6">
          <Tooltip content={dict.titleBar.generateReport} shortcut="Ctrl/⌘+E">
            <button
              type="button"
              onClick={onOpenReportModal}
              aria-label={dict.titleBar.generateReport}
              className="h-7 w-7 2xl:w-auto 2xl:px-2 flex items-center justify-center gap-1 rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt text-qlf-ink border border-qlf-border hover:border-qlf-border-strong transition-colors shrink-0 whitespace-nowrap"
            >
              <FileBarChart2 className="w-3.5 h-3.5 text-qlf-ink shrink-0" />
              <span className="hidden 2xl:inline">
                {dict.titleBar.generateReport}
              </span>
            </button>
          </Tooltip>

          <Tooltip content={dict.titleBar.copySetupSheetTitle} shortcut="Ctrl/⌘+Shift+C">
            <button
              type="button"
              onClick={handleCopyClick}
              aria-label={copied ? dict.titleBar.copied : dict.titleBar.copySetupSheet}
              className="h-7 w-7 2xl:w-auto 2xl:px-2 flex items-center justify-center gap-1 rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt text-qlf-ink border border-qlf-border hover:border-qlf-border-strong transition-colors shrink-0 whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-qlf-ok shrink-0" />
              ) : (
                <ClipboardCopy className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
              )}
              <span className="hidden 2xl:inline">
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
                className="h-7 w-7 flex items-center justify-center rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt text-qlf-ink border border-qlf-border hover:border-qlf-border-strong transition-colors shrink-0 whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5 text-qlf-secondary shrink-0" />
              </button>
            </Tooltip>
          )}

          {onOpenShortcuts && (
            <Tooltip content={dict.shortcuts.title} shortcut="F1">
              <button
                type="button"
                onClick={onOpenShortcuts}
                aria-label={dict.shortcuts.title}
                className="h-7 w-7 flex items-center justify-center rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt text-qlf-ink border border-qlf-border hover:border-qlf-border-strong transition-colors shrink-0 whitespace-nowrap"
              >
                <Keyboard className="w-3.5 h-3.5 text-qlf-secondary shrink-0" />
              </button>
            </Tooltip>
          )}

          {onOpenInfo && (
            <Tooltip content={dict.appInfo.buttonTitle}>
              <button
                type="button"
                onClick={onOpenInfo}
                aria-label={dict.appInfo.buttonLabel}
                className="h-7 w-7 flex items-center justify-center rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt text-qlf-ink border border-qlf-border hover:border-qlf-border-strong transition-colors shrink-0 whitespace-nowrap"
              >
                <Info className="w-3.5 h-3.5 text-qlf-secondary shrink-0" />
              </button>
            </Tooltip>
          )}
        </div>

        {/* Data Maintenance / Database Backup (XL Order 8) */}
        <div className="relative flex items-center shrink-0 xl:order-8" ref={maintPopoverRef}>
          <Tooltip content={dict.titleBar.dataMaintenanceTitle} disabled={maintOpen}>
            <button
              type="button"
              onClick={handleToggleMaint}
              aria-label={dict.titleBar.dataMaintenanceTitle}
              aria-expanded={maintOpen}
              aria-haspopup="dialog"
              className={`h-7 w-7 2xl:w-auto 2xl:px-2.5 flex items-center justify-center gap-1 rounded-[2px] border text-xs font-medium transition-colors shrink-0 whitespace-nowrap ${
                maintOpen
                  ? "bg-qlf-tint-soft border-qlf-accent text-qlf-ink"
                  : "bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt border-qlf-border text-qlf-ink"
              }`}
            >
              <Database className="w-3.5 h-3.5 text-qlf-secondary shrink-0" />
              <span className="hidden 2xl:inline">
                {dict.titleBar.dataMaintenance}
              </span>
            </button>
          </Tooltip>

          {maintOpen && (
            <div
              role="dialog"
              aria-label={dict.titleBar.dataMaintenanceTitle}
              className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-16px)] rounded-[2px] bg-qlf-surface border border-qlf-border-strong shadow-qlf p-3 z-50 space-y-2.5 whitespace-normal"
            >
              <div className="text-xs font-semibold text-qlf-ink pb-1.5 border-b border-qlf-border">
                {dict.titleBar.dataMaintenanceTitle}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-mono uppercase tracking-wider text-qlf-accent-text">
                  {dict.titleBar.dbInfoHeading}
                </div>
                {dbInfoLoading ? (
                  <div className="text-[0.8125rem] text-qlf-muted">
                    {dict.titleBar.dbInfoLoading}
                  </div>
                ) : dbInfoError ? (
                  <div className="text-[0.8125rem] text-qlf-alert-text break-words">
                    {dbInfoError}
                  </div>
                ) : dbInfo ? (
                  <div className="space-y-2">
                    <div>
                      <div className="text-xs text-qlf-muted mb-0.5">
                        {dict.titleBar.dbPathLabel}
                      </div>
                      <div className="text-[0.8125rem] font-mono text-qlf-ink bg-qlf-surface-alt border border-qlf-border rounded-[2px] px-2 py-1 break-all">
                        {dbInfo.dbPath}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-qlf-muted mb-0.5">
                        {dict.titleBar.statePathLabel}
                      </div>
                      <div className="text-[0.8125rem] font-mono text-qlf-ink bg-qlf-surface-alt border border-qlf-border rounded-[2px] px-2 py-1 break-all">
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
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[2px] text-xs font-semibold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg disabled:opacity-50 transition-colors"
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
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[2px] text-xs font-semibold bg-qlf-surface hover:bg-qlf-surface-alt border border-qlf-border-strong text-qlf-ink disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-qlf-warn shrink-0" />
                {restoring
                  ? dict.titleBar.restoringBtn
                  : dict.titleBar.restoreDbBtn}
              </button>

              {pendingRestorePath && (
                <div
                  role="alertdialog"
                  aria-label={dict.titleBar.restoreDbBtn}
                  className="rounded-[2px] border border-qlf-warn-line bg-qlf-warn-bg p-2.5 space-y-2"
                >
                  <p className="text-[0.8125rem] leading-snug text-qlf-warn break-words">
                    {fmt(dict.titleBar.restoreConfirmMessage, {
                      file: pendingRestorePath,
                    })}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleConfirmRestore()}
                      disabled={restoring}
                      className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-[2px] text-xs font-semibold bg-qlf-alert hover:opacity-90 text-[#fafaf8] disabled:opacity-50 transition-colors"
                    >
                      {restoring
                        ? dict.titleBar.restoringBtn
                        : dict.titleBar.restoreConfirmBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingRestorePath(null)}
                      disabled={restoring}
                      className="flex-1 flex items-center justify-center px-2.5 py-1.5 rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-alt border border-qlf-border text-qlf-secondary disabled:opacity-50 transition-colors"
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
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[2px] text-xs font-semibold bg-qlf-surface hover:bg-qlf-surface-alt border border-qlf-border-strong text-qlf-ink disabled:opacity-50 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
                {importingCsv
                  ? dict.titleBar.importingCsvBtn
                  : dict.titleBar.importCsvBtn}
              </button>

              <button
                type="button"
                onClick={() => void handleOpenDataDir()}
                disabled={openingDataDir}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[2px] text-xs font-semibold bg-qlf-surface hover:bg-qlf-surface-alt border border-qlf-border-strong text-qlf-ink disabled:opacity-50 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
                {dict.titleBar.openDataDirBtn}
              </button>
            </div>
          )}
        </div>

        {/* Language Switcher (XL Order 9) */}
        <div className="relative flex items-center shrink-0 xl:order-9" ref={langPopoverRef}>
          <Tooltip content={dict.titleBar.languageSelectTitle} disabled={langOpen}>
            <button
              type="button"
              onClick={() => setLangOpen((prev) => !prev)}
              aria-label={dict.titleBar.languageSelectTitle}
              aria-expanded={langOpen}
              aria-haspopup="menu"
              className={`h-7 px-1.5 min-[920px]:px-2 flex items-center justify-center gap-1 rounded-[2px] border text-xs font-medium transition-colors shrink-0 whitespace-nowrap ${
                langOpen
                  ? "bg-qlf-tint-soft border-qlf-accent text-qlf-ink"
                  : "bg-qlf-surface hover:bg-qlf-surface-subtle xl:hover:bg-qlf-surface-alt border-qlf-border text-qlf-ink"
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-qlf-secondary shrink-0" />
              <span className="hidden min-[920px]:inline font-mono text-[0.8125rem]">
                {currentLocaleMeta.shortLabel}
              </span>
              <ChevronDown className="hidden min-[920px]:inline w-3 h-3 text-qlf-muted shrink-0" />
            </button>
          </Tooltip>

          {langOpen && (
            <div
              role="menu"
              aria-label={dict.titleBar.languageSelectTitle}
              className="absolute right-0 top-full mt-2 min-w-[196px] max-w-[calc(100vw-16px)] rounded-[2px] bg-qlf-surface border border-qlf-border-strong shadow-qlf p-1 z-50 whitespace-normal"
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
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[2px] text-xs transition-colors whitespace-nowrap ${
                      isActive
                        ? "bg-qlf-tint-soft text-qlf-ink font-semibold"
                        : "text-qlf-secondary hover:bg-qlf-surface-alt hover:text-qlf-ink"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span>{opt.nativeLabel}</span>
                      <span className="font-mono text-xs text-qlf-muted">
                        {opt.shortLabel}
                      </span>
                    </span>
                    {isActive && (
                      <Check className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Interface Zoom Control (XL Order 10) */}
        <div
          role="group"
          aria-label={dict.titleBar.zoomGroupAria}
          className="h-7 flex items-center rounded-[2px] border border-qlf-border bg-qlf-surface xl:bg-qlf-surface-alt overflow-hidden shrink-0 xl:order-10"
        >
          <Tooltip content={dict.titleBar.zoomOutAria} shortcut="Ctrl/⌘+-">
            <button
              type="button"
              onClick={uiZoom.zoomOut}
              disabled={!uiZoom.canZoomOut}
              aria-label={dict.titleBar.zoomOutAria}
              className="h-full px-1.5 flex items-center justify-center text-qlf-secondary hover:text-qlf-ink hover:bg-qlf-surface-subtle disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-qlf-secondary transition-colors"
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
              className={`h-full px-1.5 font-mono tabular-nums text-xs leading-none border-x border-qlf-border hover:bg-qlf-surface-subtle transition-colors ${
                uiZoom.percent === 100
                  ? "text-qlf-accent-text"
                  : "text-qlf-warn font-semibold"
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
              className="h-full px-1.5 flex items-center justify-center text-qlf-secondary hover:text-qlf-ink hover:bg-qlf-surface-subtle disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-qlf-secondary transition-colors"
            >
              <span aria-hidden="true" className="font-mono text-sm leading-none">
                +
              </span>
            </button>
          </Tooltip>
        </div>
      </div>
    </header>
  );
});

TitleBar.displayName = "TitleBar";

export default TitleBar;
