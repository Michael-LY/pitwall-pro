import { useEffect, useId, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Copy, Download, Lock, Plus, Save, Sliders, Trash2, Upload, X } from "lucide-react";
import {
  deleteCustomTyrePreset,
  exportCustomPresetsJson,
  importCustomPresetsJson,
  isTauriRuntime,
  upsertCustomTyrePreset,
} from "../api/tauri";
import { useI18n } from "../i18n";
import type { TyrePreset } from "../types/telemetry";
import { TirePressureInput } from "./TirePressureInput";

export interface PresetManagerModalProps {
  isOpen: boolean;
  presets: TyrePreset[];
  activePresetId: string;
  onClose: () => void;
  onPresetsUpdated: (presets: TyrePreset[], selectPresetId?: string) => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const PRESET_CATEGORIES = [
  "Slick",
  "Track Day",
  "Semi-Slick",
  "Endurance",
  "Time Attack",
  "Karting",
  "Wet",
  "Other",
];

function createBlankDraft(): TyrePreset {
  return {
    id: "",
    name: "",
    category: "Track Day",
    hotTargetBar: 2.05,
    hotMinBar: 1.98,
    hotMaxBar: 2.12,
    coldRefBar: 1.68,
    tempMinC: 70,
    tempMaxC: 90,
    kFactor: 0.0075,
    isBuiltin: false,
    notes: "",
  };
}

function parseNumericInput(raw: string): number {
  if (raw.trim() === "") return Number.NaN;
  return Number(raw);
}

function numericInputValue(val: number): string | number {
  return Number.isFinite(val) ? val : "";
}

function generateCustomPresetId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `custom_${crypto.randomUUID()}`;
  }
  return `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function PresetManagerModal({
  isOpen,
  presets,
  activePresetId,
  onClose,
  onPresetsUpdated,
  onNotify,
}: PresetManagerModalProps) {
  const { dict, fmt, presetName, presetNotes, categoryLabel } = useI18n();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const wasOpenRef = useRef(false);
  const savingRef = useRef(false);
  const deletingRef = useRef(false);
  const exportingRef = useRef(false);
  const importingRef = useRef(false);

  const [selectedId, setSelectedId] = useState<string>(activePresetId);
  const [draft, setDraft] = useState<TyrePreset>(createBlankDraft);
  const [isCreatingNew, setIsCreatingNew] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setConfirmDeleteId(null);
      setIsCreatingNew(false);
      const initial =
        presets.find((p) => p.id === activePresetId) ?? presets[0] ?? null;
      if (initial) {
        setSelectedId(initial.id);
        setDraft({ ...initial });
      } else {
        setSelectedId("");
        setDraft(createBlankDraft());
        setIsCreatingNew(true);
      }
    }
  }, [isOpen, activePresetId, presets]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (savingRef.current || deletingRef.current || exportingRef.current || importingRef.current) return;
      if (confirmDeleteId !== null) {
        setConfirmDeleteId(null);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, confirmDeleteId, onClose]);

  if (!isOpen) return null;

  const builtinPresets = presets.filter((p) => p.isBuiltin);
  const customPresets = presets.filter((p) => !p.isBuiltin);

  const handleSelectPreset = (preset: TyrePreset) => {
    setIsCreatingNew(false);
    setConfirmDeleteId(null);
    setSelectedId(preset.id);
    setDraft({ ...preset });
  };

  const handleClonePreset = (source: TyrePreset) => {
    setIsCreatingNew(true);
    setConfirmDeleteId(null);
    setSelectedId("");
    setDraft({
      ...source,
      id: "",
      name: `${presetName(source)}${dict.presetModal.clonedNameSuffix}`,
      isBuiltin: false,
      notes: presetNotes(source),
    });
  };

  const handleStartBlank = () => {
    setIsCreatingNew(true);
    setConfirmDeleteId(null);
    setSelectedId("");
    setDraft(createBlankDraft());
  };

  const isReadOnly = !isCreatingNew && draft.isBuiltin;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || draft.isBuiltin || savingRef.current) return;

    const cleanName = draft.name.trim();
    if (!cleanName) {
      onNotify("error", dict.toasts.presetNameRequired);
      return;
    }

    const lowerName = cleanName.toLowerCase();
    const isDuplicate = presets.some((p) => {
      if (!isCreatingNew && p.id === draft.id) return false;
      return (
        p.name.trim().toLowerCase() === lowerName ||
        presetName(p).trim().toLowerCase() === lowerName
      );
    });
    if (isDuplicate) {
      onNotify(
        "error",
        fmt(dict.toasts.presetNameDuplicate, { name: cleanName })
      );
      return;
    }

    if (
      !Number.isFinite(draft.hotTargetBar) ||
      !Number.isFinite(draft.hotMinBar) ||
      !Number.isFinite(draft.hotMaxBar) ||
      !Number.isFinite(draft.coldRefBar) ||
      !Number.isFinite(draft.tempMinC) ||
      !Number.isFinite(draft.tempMaxC) ||
      !Number.isFinite(draft.kFactor)
    ) {
      onNotify("error", dict.toasts.presetNumbersInvalid);
      return;
    }

    if (
      draft.hotMinBar <= 0 ||
      draft.hotTargetBar <= 0 ||
      draft.hotMaxBar <= 0 ||
      draft.coldRefBar <= 0 ||
      draft.tempMinC <= -273.15 ||
      draft.tempMaxC <= -273.15
    ) {
      onNotify("error", dict.toasts.presetNumbersInvalid);
      return;
    }

    if (
      draft.hotMinBar > draft.hotTargetBar ||
      draft.hotTargetBar > draft.hotMaxBar
    ) {
      onNotify("error", dict.toasts.presetPressureRangeInvalid);
      return;
    }
    if (draft.tempMinC >= draft.tempMaxC) {
      onNotify("error", dict.toasts.presetTempRangeInvalid);
      return;
    }
    if (draft.kFactor < 0.0001 || draft.kFactor > 0.05) {
      onNotify("error", dict.toasts.presetKFactorInvalid);
      return;
    }

    const finalId =
      draft.id && draft.id.trim() !== ""
        ? draft.id.trim()
        : generateCustomPresetId();

    const payload: TyrePreset = {
      ...draft,
      id: finalId,
      name: cleanName,
      isBuiltin: false,
      notes: draft.notes.trim(),
    };

    savingRef.current = true;
    setSaving(true);
    try {
      const updated = await upsertCustomTyrePreset(payload);
      setIsCreatingNew(false);
      setSelectedId(payload.id);
      setDraft(payload);
      onPresetsUpdated(updated, payload.id);
      onNotify("success", fmt(dict.toasts.savedPreset, { name: payload.name }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.savePresetFailed, { err: msg }));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const target = presets.find((p) => p.id === id);
    if (!target || target.isBuiltin || deletingRef.current) return;

    deletingRef.current = true;
    setDeletingId(id);
    try {
      const updated = await deleteCustomTyrePreset(id);
      setConfirmDeleteId(null);
      onNotify("success", dict.toasts.deletedPreset);
      const fallback = updated.find((p) => p.id === activePresetId) ?? updated[0];
      onPresetsUpdated(updated, fallback?.id);
      if (fallback) {
        setSelectedId(fallback.id);
        setDraft({ ...fallback });
        setIsCreatingNew(false);
      } else {
        handleStartBlank();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.deletePresetFailed, { err: msg }));
    } finally {
      deletingRef.current = false;
      setDeletingId(null);
    }
  };

  const handleExportPresets = async () => {
    if (!isTauriRuntime()) {
      onNotify("info", dict.presetModal.exportUnavailable);
      return;
    }
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const filePath = await save({
        title: dict.presetModal.exportDialogTitle,
        defaultPath: "pitwall-custom-presets.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!filePath) return;
      const count = await exportCustomPresetsJson(filePath);
      onNotify("success", fmt(dict.presetModal.exportSuccess, { count }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.presetModal.exportFailed, { err: msg }));
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const handleImportPresets = async () => {
    if (!isTauriRuntime()) {
      onNotify("info", dict.presetModal.importUnavailable);
      return;
    }
    if (importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    try {
      const selected = await open({
        title: dict.presetModal.importDialogTitle,
        multiple: false,
        directory: false,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      const filePath =
        typeof selected === "string"
          ? selected
          : Array.isArray(selected)
            ? selected[0]
            : null;
      if (!filePath) return;
      const updated = await importCustomPresetsJson(filePath);
      const customCount = updated.filter((p) => !p.isBuiltin).length;
      onPresetsUpdated(updated);
      onNotify("success", fmt(dict.presetModal.importSuccess, { count: customCount }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.presetModal.importFailed, { err: msg }));
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      e.target === e.currentTarget &&
      !savingRef.current &&
      !deletingRef.current &&
      !exportingRef.current &&
      !importingRef.current
    ) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
      onClick={handleBackdropClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-qlf-surface border border-qlf-border-strong border-t-2 border-t-qlf-ink rounded-[2px] w-full max-w-5xl h-[86vh] flex flex-col shadow-qlf"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-qlf-border bg-qlf-surface-alt shrink-0">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-qlf-accent-text" />
            <div>
              <h2 id={titleId} className="font-display text-sm font-bold text-qlf-ink">
                {dict.presetModal.title}
              </h2>
              <p className="text-[0.8125rem] text-qlf-muted">
                {dict.presetModal.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || deletingId !== null}
            aria-label={dict.common.actions.close}
            className="p-1.5 rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-subtle disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left List + Right Form */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12">
          {/* Left Preset List */}
          <aside className="md:col-span-5 border-b md:border-b-0 md:border-r border-qlf-border flex flex-col min-h-0 bg-qlf-surface-alt">
            <div className="p-3 border-b border-qlf-border flex items-center justify-between">
              <span className="text-[0.8125rem] font-mono font-bold uppercase tracking-wider text-qlf-muted">
                {fmt(dict.presetModal.listHeader, { count: presets.length })}
              </span>
              <button
                type="button"
                onClick={handleStartBlank}
                className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-[2px] bg-qlf-accent text-qlf-accent-fg hover:bg-qlf-accent-bright transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                {dict.presetModal.newCustomBtn}
              </button>
            </div>

            <div className="px-3 py-2 border-b border-qlf-border flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleExportPresets()}
                disabled={exporting || importing}
                className="flex-1 inline-flex items-center justify-center gap-1 text-[0.8125rem] font-medium px-2 py-1 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-ink hover:border-qlf-accent disabled:opacity-50 transition-colors"
              >
                <Download className="w-3 h-3" />
                {exporting
                  ? dict.presetModal.exportingBtn
                  : dict.presetModal.exportJsonBtn}
              </button>
              <button
                type="button"
                onClick={() => void handleImportPresets()}
                disabled={exporting || importing}
                className="flex-1 inline-flex items-center justify-center gap-1 text-[0.8125rem] font-medium px-2 py-1 rounded-[2px] bg-qlf-surface border border-qlf-border text-qlf-ink hover:border-qlf-border-strong disabled:opacity-50 transition-colors"
              >
                <Upload className="w-3 h-3" />
                {importing
                  ? dict.presetModal.importingBtn
                  : dict.presetModal.importJsonBtn}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {/* Custom Presets Group */}
              <div>
                <div className="text-xs font-mono font-bold uppercase tracking-wider text-qlf-ink mb-1.5 px-1">
                  {fmt(dict.presetModal.customGroupHeader, { count: customPresets.length })}
                </div>
                {customPresets.length === 0 ? (
                  <div className="text-[0.8125rem] text-qlf-muted px-2 py-2 border border-dashed border-qlf-border-strong rounded-[2px]">
                    {dict.presetModal.emptyCustomHint}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {customPresets.map((p) => {
                      const selected = !isCreatingNew && selectedId === p.id;
                      const isCurrent = activePresetId === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`rounded-[2px] p-2.5 border transition-colors ${
                            selected
                              ? "bg-qlf-tint-soft border-qlf-accent border-l-[3px]"
                              : "bg-qlf-surface border-qlf-border hover:border-qlf-border-strong"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <button
                              type="button"
                              aria-pressed={selected}
                              onClick={() => handleSelectPreset(p)}
                              className="min-w-0 flex-1 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-amber-400 rounded"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-qlf-ink leading-snug break-words">
                                  {presetName(p)}
                                </span>
                                {isCurrent && (
                                  <span
                                    className="w-2 h-2 bg-qlf-ok shrink-0"
                                    title={dict.presetModal.activeTitle}
                                  />
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[0.75rem] font-mono tabular-nums text-qlf-muted">
                                <span className="text-qlf-inv-fg bg-qlf-inv px-1.5 py-0.5 rounded-[2px] text-[0.7rem]">
                                  {dict.presetModal.customBadge}
                                </span>
                                <span>{categoryLabel(p.category)}</span>
                                <span>
                                  {fmt(dict.presetModal.targetLabel, {
                                    val: p.hotTargetBar.toFixed(2),
                                  })}
                                </span>
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              {confirmDeleteId === p.id ? (
                                <div className="inline-flex flex-wrap items-center gap-1 bg-qlf-alert-bg border border-qlf-alert rounded-[2px] px-1.5 py-0.5">
                                  <button
                                    type="button"
                                    disabled={deletingId !== null}
                                    onClick={() => void handleDelete(p.id)}
                                    className="text-[0.8125rem] font-bold text-qlf-alert-text hover:underline disabled:opacity-50"
                                  >
                                    {deletingId === p.id
                                      ? dict.common.actions.deleting
                                      : dict.presetModal.deleteShort}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingId === p.id}
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="text-[0.8125rem] text-qlf-secondary hover:text-qlf-ink disabled:opacity-50"
                                  >
                                    {dict.common.actions.cancel}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={deletingId !== null}
                                  title={dict.presetModal.deleteCustomTitle}
                                  aria-label={`${dict.presetModal.deleteCustomTitle}: ${presetName(p)}`}
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  className="p-1 rounded-[2px] text-qlf-muted hover:text-qlf-alert-text hover:bg-qlf-surface-alt disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Builtin Presets Group */}
              <div>
                <div className="text-xs font-mono font-bold uppercase tracking-wider text-qlf-accent-text mb-1.5 px-1">
                  {fmt(dict.presetModal.builtinGroupHeader, { count: builtinPresets.length })}
                </div>
                <div className="space-y-1.5">
                  {builtinPresets.map((p) => {
                    const selected = !isCreatingNew && selectedId === p.id;
                    const isCurrent = activePresetId === p.id;
                    return (
                      <div
                        key={p.id}
                        className={`rounded-[2px] p-2.5 border transition-colors ${
                          selected
                            ? "bg-qlf-tint-soft border-qlf-accent border-l-[3px]"
                            : "bg-qlf-surface border-qlf-border hover:border-qlf-border-strong"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <button
                            type="button"
                            aria-pressed={selected}
                            onClick={() => handleSelectPreset(p)}
                            className="min-w-0 flex-1 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 rounded"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-qlf-ink leading-snug break-words">
                                {presetName(p)}
                              </span>
                              {isCurrent && (
                                <span
                                  className="w-2 h-2 bg-qlf-ok shrink-0"
                                  title={dict.presetModal.activeTitle}
                                />
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[0.75rem] font-mono tabular-nums text-qlf-muted">
                              <span className="text-qlf-accent-text bg-qlf-tint-faint border border-qlf-accent/40 px-1.5 py-0.5 rounded-[2px] text-[0.7rem]">
                                {dict.presetModal.builtinBadge}
                              </span>
                              <span>{categoryLabel(p.category)}</span>
                              <span>
                                {fmt(dict.presetModal.targetLabel, {
                                  val: p.hotTargetBar.toFixed(2),
                                })}
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleClonePreset(p)}
                            title={dict.presetModal.cloneTitle}
                            className="shrink-0 inline-flex items-center gap-1 text-[0.75rem] font-medium px-2 py-1 rounded-[2px] bg-qlf-surface-alt border border-qlf-border text-qlf-ink hover:border-qlf-accent transition-colors"
                          >
                            <Copy className="w-3 h-3" />
                            {dict.presetModal.cloneBtn}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </aside>

          {/* Right Detail / Edit Form */}
          <form
            noValidate
            onSubmit={handleSave}
            className="md:col-span-7 overflow-y-auto p-5 flex flex-col justify-between gap-4 bg-qlf-surface"
          >
            <div className="space-y-4">
              {isReadOnly ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-qlf-tint-faint border border-qlf-accent border-l-[3px] rounded-none px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-qlf-ink">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>{dict.presetModal.readOnlyNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleClonePreset(draft)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-[2px] bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {dict.presetModal.cloneAsNewBtn}
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between bg-qlf-surface-alt border border-qlf-border-strong border-l-[3px] border-l-qlf-ink rounded-none px-3.5 py-2">
                  <span className="text-xs font-semibold text-qlf-ink font-mono">
                    {isCreatingNew
                      ? dict.presetModal.creatingBanner
                      : fmt(dict.presetModal.editingBanner, { id: draft.id })}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-2">
                  <label
                    htmlFor={`${baseId}-name`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.nameLabel}
                  </label>
                  <input
                    id={`${baseId}-name`}
                    type="text"
                    disabled={isReadOnly}
                    value={isReadOnly ? presetName(draft) : draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder={dict.presetModal.namePlaceholder}
                    className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-3 py-2 text-xs text-qlf-ink outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-category`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.categoryLabel}
                  </label>
                  <select
                    id={`${baseId}-category`}
                    disabled={isReadOnly}
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value })
                    }
                    className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-2 text-xs text-qlf-ink outline-none disabled:opacity-70"
                  >
                    {PRESET_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {categoryLabel(cat)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Pressure Params */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3.5">
                <div>
                  <label
                    htmlFor={`${baseId}-hotTarget`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.hotTargetLabel}
                  </label>
                  <TirePressureInput
                    id={`${baseId}-hotTarget`}
                    step="0.01"
                    min={0.01}
                    allowEmpty
                    disabled={isReadOnly}
                    value={draft.hotTargetBar}
                    onCommit={(next) =>
                      setDraft((prev) => ({
                        ...prev,
                        hotTargetBar: next,
                      }))
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-ok rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold text-qlf-ok outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-hotMin`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.hotMinLabel}
                  </label>
                  <TirePressureInput
                    id={`${baseId}-hotMin`}
                    step="0.01"
                    min={0.01}
                    allowEmpty
                    disabled={isReadOnly}
                    value={draft.hotMinBar}
                    onCommit={(next) =>
                      setDraft((prev) => ({
                        ...prev,
                        hotMinBar: next,
                      }))
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums text-qlf-ink outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-hotMax`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.hotMaxLabel}
                  </label>
                  <TirePressureInput
                    id={`${baseId}-hotMax`}
                    step="0.01"
                    min={0.01}
                    allowEmpty
                    disabled={isReadOnly}
                    value={draft.hotMaxBar}
                    onCommit={(next) =>
                      setDraft((prev) => ({
                        ...prev,
                        hotMaxBar: next,
                      }))
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums text-qlf-ink outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-coldRef`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.coldRefLabel}
                  </label>
                  <TirePressureInput
                    id={`${baseId}-coldRef`}
                    step="0.01"
                    min={0.01}
                    allowEmpty
                    disabled={isReadOnly}
                    value={draft.coldRefBar}
                    onCommit={(next) =>
                      setDraft((prev) => ({
                        ...prev,
                        coldRefBar: next,
                      }))
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold text-qlf-accent-text outline-none disabled:opacity-70"
                  />
                </div>
              </div>

              {/* Temp & K-factor Params */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3.5">
                <div>
                  <label
                    htmlFor={`${baseId}-tempMin`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.tempMinLabel}
                  </label>
                  <input
                    id={`${baseId}-tempMin`}
                    type="number"
                    step="1"
                    disabled={isReadOnly}
                    value={numericInputValue(draft.tempMinC)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tempMinC: parseNumericInput(e.target.value),
                      })
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums text-qlf-ink outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-tempMax`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.tempMaxLabel}
                  </label>
                  <input
                    id={`${baseId}-tempMax`}
                    type="number"
                    step="1"
                    disabled={isReadOnly}
                    value={numericInputValue(draft.tempMaxC)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tempMaxC: parseNumericInput(e.target.value),
                      })
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums text-qlf-ink outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-kFactor`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.presetModal.kFactorLabel}
                  </label>
                  <input
                    id={`${baseId}-kFactor`}
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    max="0.05"
                    disabled={isReadOnly}
                    value={numericInputValue(draft.kFactor)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        kFactor: parseNumericInput(e.target.value),
                      })
                    }
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold text-qlf-accent-text outline-none disabled:opacity-70"
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label
                  htmlFor={`${baseId}-notes`}
                  className="block text-[0.8125rem] text-qlf-muted mb-1"
                >
                  {dict.presetModal.notesLabel}
                </label>
                <textarea
                  id={`${baseId}-notes`}
                  rows={3}
                  disabled={isReadOnly}
                  value={isReadOnly ? presetNotes(draft) : draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  placeholder={dict.presetModal.notesPlaceholder}
                  className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-3 py-2 text-xs text-qlf-ink outline-none resize-none disabled:opacity-70"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-qlf-border">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-[2px] text-xs font-medium bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink transition-colors"
              >
                {dict.presetModal.closeBtn}
              </button>
              {!isReadOnly && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-[2px] text-xs font-bold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg disabled:opacity-50 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? dict.presetModal.savingBtn : dict.presetModal.saveBtn}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export default PresetManagerModal;
