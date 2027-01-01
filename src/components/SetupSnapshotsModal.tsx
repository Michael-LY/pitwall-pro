import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Layers, Save, Trash2, Upload, X } from "lucide-react";
import {
  deleteSetupSnapshot,
  isTauriRuntime,
  listSetupSnapshots,
  saveSetupSnapshot,
} from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  NewSetupSnapshot,
  SetupSnapshot,
  SetupSnapshotWheel,
  WheelWorkbenchState,
  WorkbenchState,
} from "../types/telemetry";

export interface SetupSnapshotsModalProps {
  isOpen: boolean;
  workbench: WorkbenchState;
  onClose: () => void;
  onApplySnapshot: (snapshot: SetupSnapshot) => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
  activePresetId?: string;
}

function toSnapshotWheel(wheel: WheelWorkbenchState): SetupSnapshotWheel {
  return {
    coldBar: wheel.coldBar,
    hotTargetBar: wheel.hotTargetBar,
    hotTempC: wheel.hotTempC,
    kFactor: wheel.kFactor,
  };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const SetupSnapshotsModal: React.FC<SetupSnapshotsModalProps> = ({
  isOpen,
  workbench,
  onClose,
  onApplySnapshot,
  onNotify,
  activePresetId,
}) => {
  const { dict, fmt } = useI18n();
  const titleId = useId();

  const [snapshots, setSnapshots] = useState<SetupSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const savingRef = useRef(false);
  const deletingRef = useRef(false);

  const loadSnapshots = useCallback(async () => {
    if (!isTauriRuntime()) {
      setUnavailable(true);
      setSnapshots([]);
      return;
    }
    setLoading(true);
    try {
      const items = await listSetupSnapshots();
      setSnapshots(items);
      setUnavailable(false);
    } catch (err) {
      onNotify("error", fmt(dict.snapshots.loadFailed, { err: errorText(err) }));
    } finally {
      setLoading(false);
    }
  }, [onNotify, fmt, dict]);

  useEffect(() => {
    if (!isOpen) return;
    setName("");
    setNotes("");
    setConfirmId(null);
    void loadSnapshots();
  }, [isOpen, loadSnapshots]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (savingRef.current || deletingRef.current) return;
      e.preventDefault();
      if (confirmId !== null) {
        setConfirmId(null);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, confirmId, onClose]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;

    const cleanName = name.trim();
    if (!cleanName) {
      onNotify("error", dict.snapshots.nameRequired);
      return;
    }
    if (cleanName.length > 80) {
      onNotify("error", dict.snapshots.nameTooLong);
      return;
    }
    if (!isTauriRuntime()) {
      onNotify("info", dict.snapshots.unavailable);
      return;
    }

    const payload: NewSetupSnapshot = {
      name: cleanName,
      presetId: workbench.presetId,
      trackName: workbench.trackName,
      tyreSetCode: workbench.tyreSetCode,
      calcDirection: workbench.calcDirection,
      atmPressureBar: workbench.atmPressureBar,
      ambientTempC: workbench.ambientTempC,
      trackTempC: workbench.trackTempC,
      baseAmbientTempC: workbench.baseAmbientTempC,
      targetAmbientTempC: workbench.targetAmbientTempC,
      tempCompKFactor: workbench.tempCompKFactor,
      coldTempC: workbench.coldTempC,
      hotTempC: workbench.hotTempC,
      wheels: {
        fl: toSnapshotWheel(workbench.wheels.fl),
        fr: toSnapshotWheel(workbench.wheels.fr),
        rl: toSnapshotWheel(workbench.wheels.rl),
        rr: toSnapshotWheel(workbench.wheels.rr),
      },
      notes: notes.trim(),
    };

    const exists = snapshots.some(
      (s) => s.name.trim().toLowerCase() === cleanName.toLowerCase()
    );

    savingRef.current = true;
    setSaving(true);
    try {
      await saveSetupSnapshot(payload);
      setName("");
      setNotes("");
      await loadSnapshots();
      onNotify(
        "success",
        fmt(
          exists ? dict.snapshots.updatedToast : dict.snapshots.savedToast,
          { name: cleanName }
        )
      );
    } catch (err) {
      onNotify(
        "error",
        fmt(dict.snapshots.saveFailed, { err: errorText(err) })
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (deletingRef.current) return;
    if (!isTauriRuntime()) {
      onNotify("info", dict.snapshots.unavailable);
      return;
    }
    deletingRef.current = true;
    setDeletingId(id);
    try {
      await deleteSetupSnapshot(id);
      setConfirmId(null);
      await loadSnapshots();
      onNotify("success", dict.snapshots.deletedToast);
    } catch (err) {
      onNotify(
        "error",
        fmt(dict.snapshots.deleteFailed, { err: errorText(err) })
      );
    } finally {
      deletingRef.current = false;
      setDeletingId(null);
    }
  };

  const handleApply = (snapshot: SetupSnapshot) => {
    onApplySnapshot(snapshot);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !savingRef.current) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-qlf-surface border border-qlf-border-strong border-t-2 border-t-qlf-ink rounded-[2px] w-full max-w-3xl max-h-[86vh] flex flex-col shadow-qlf"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-qlf-border bg-qlf-surface-alt shrink-0">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-qlf-accent-text shrink-0" />
            <div>
              <h2 id={titleId} className="font-display text-sm font-bold text-qlf-ink">
                {dict.snapshots.title}
              </h2>
              <p className="text-[0.8125rem] text-qlf-muted">
                {dict.snapshots.subtitle}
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

        {/* Save current workbench */}
        <form
          noValidate
          onSubmit={handleSave}
          className="px-5 py-3 border-b border-qlf-border space-y-2.5 shrink-0"
        >
          <div className="text-xs font-mono font-bold uppercase tracking-wider text-qlf-ink">
            {dict.snapshots.saveHeading}
          </div>
          <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
            <div className="flex-1 min-w-0">
              <label
                htmlFor={`${titleId}-name`}
                className="block text-[0.8125rem] text-qlf-muted mb-1"
              >
                {dict.snapshots.nameLabel}
              </label>
              <input
                id={`${titleId}-name`}
                type="text"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={dict.snapshots.namePlaceholder}
                className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-[2px] text-xs font-bold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg disabled:opacity-50 transition-colors shrink-0"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              {saving ? dict.snapshots.saving : dict.snapshots.saveBtn}
            </button>
          </div>
          <div>
            <label
              htmlFor={`${titleId}-notes`}
              className="block text-[0.8125rem] text-qlf-muted mb-1"
            >
              {dict.snapshots.notesLabel}
            </label>
            <textarea
              id={`${titleId}-notes`}
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={dict.snapshots.notesPlaceholder}
              className="w-full bg-qlf-surface-alt border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none resize-none"
            />
          </div>
        </form>

        {/* Snapshot list */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-2">
          <div className="text-xs font-mono font-bold uppercase tracking-wider text-qlf-accent-text">
            {fmt(dict.snapshots.listHeading, { count: snapshots.length })}
          </div>

          {unavailable ? (
            <div className="text-[0.8125rem] text-qlf-muted border border-dashed border-qlf-border-strong rounded-[2px] px-3 py-4">
              {dict.snapshots.unavailable}
            </div>
          ) : loading ? (
            <div className="text-[0.8125rem] text-qlf-muted px-1 py-2">
              {dict.titleBar.loadingPanel}
            </div>
          ) : snapshots.length === 0 ? (
            <div className="text-[0.8125rem] text-qlf-muted border border-dashed border-qlf-border-strong rounded-[2px] px-3 py-4 leading-relaxed">
              {dict.snapshots.empty}
            </div>
          ) : (
            <ul className="space-y-1.5">
              {snapshots.map((snapshot) => {
                const isActivePreset = snapshot.presetId === activePresetId;
                return (
                  <li
                    key={snapshot.id}
                    className="rounded-[2px] bg-qlf-surface-alt border border-qlf-border px-3 py-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-qlf-ink break-words">
                            {snapshot.name}
                          </span>
                          {isActivePreset && (
                            <span className="w-1.5 h-1.5 bg-qlf-ok shrink-0" />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-[0.8125rem] text-qlf-muted">
                          <span>
                            {dict.snapshots.trackLabel}: {snapshot.trackName || "-"}
                          </span>
                          <span className="font-mono tabular-nums">
                            {dict.snapshots.setLabel}: {snapshot.tyreSetCode || "-"}
                          </span>
                          <span className="font-mono">
                            {dict.snapshots.presetLabel}: {snapshot.presetId || "-"}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[0.8125rem] tabular-nums text-qlf-accent-text font-semibold break-words">
                          {dict.snapshots.coldLabel}:
                          {" "}
                          {["fl", "fr", "rl", "rr"]
                            .map(
                              (w) =>
                                `${w.toUpperCase()} ${snapshot.wheels[
                                  w as "fl"
                                ].coldBar.toFixed(2)}`
                            )
                            .join(" · ")}{" "}
                          {dict.common.units.bar}
                        </div>
                        <div className="text-xs text-qlf-muted mt-0.5">
                          {dict.snapshots.updatedLabel}: {snapshot.updatedAt}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {confirmId === snapshot.id ? (
                          <div
                            role="alertdialog"
                            aria-label={dict.snapshots.confirmDelete}
                            className="flex flex-wrap items-center gap-1.5 bg-qlf-alert-bg border border-qlf-alert rounded-[2px] px-1.5 py-1"
                          >
                            <span className="text-[0.8125rem] text-qlf-alert-text">
                              {fmt(dict.snapshots.confirmDelete, {
                                name: snapshot.name,
                              })}
                            </span>
                            <button
                              type="button"
                              disabled={deletingId !== null}
                              onClick={() => void handleDelete(snapshot.id)}
                              className="text-[0.8125rem] font-bold text-qlf-alert-text hover:underline disabled:opacity-50"
                            >
                              {deletingId === snapshot.id
                                ? dict.common.actions.deleting
                                : dict.snapshots.deleteConfirmBtn}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === snapshot.id}
                              onClick={() => setConfirmId(null)}
                              className="text-[0.8125rem] text-qlf-secondary hover:text-qlf-ink disabled:opacity-50"
                            >
                              {dict.snapshots.cancel}
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleApply(snapshot)}
                              className="inline-flex items-center gap-1 text-[0.8125rem] font-semibold px-2 py-1 rounded-[2px] bg-qlf-tint-soft border border-qlf-accent text-qlf-ink hover:bg-qlf-tint transition-colors"
                            >
                              <Upload className="w-3 h-3 shrink-0" />
                              {dict.snapshots.loadBtn}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId !== null}
                              title={dict.snapshots.deleteBtn}
                              aria-label={`${dict.snapshots.deleteBtn}: ${snapshot.name}`}
                              onClick={() => setConfirmId(snapshot.id)}
                              className="p-1 rounded-[2px] text-qlf-muted hover:text-qlf-alert-text hover:bg-qlf-surface disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default SetupSnapshotsModal;
