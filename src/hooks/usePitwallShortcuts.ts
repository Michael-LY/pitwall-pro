import { useCallback, useEffect, useState } from "react";
import { useUiZoom } from "./useUiZoom";

export interface PitwallShortcutOptions {
  onSelectTab: (index: number) => void; // 0..5 in tab order: ideal, trial, temp, omi, history, trend
  onOpenRecordModal: () => void;
  onCopySetupSheet: () => void;
  onOpenReportModal: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomReset?: () => void;
  disabled?: boolean; // true while any modal is open
}

export interface PitwallShortcutsState {
  helpOpen: boolean;
  openHelp: () => void;
  closeHelp: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  const ce = target.closest("[contenteditable]");
  return ce !== null && ce.getAttribute("contenteditable")?.toLowerCase() !== "false";
}

export function usePitwallShortcuts(
  options: PitwallShortcutOptions
): PitwallShortcutsState {
  const {
    onSelectTab,
    onOpenRecordModal,
    onCopySetupSheet,
    onOpenReportModal,
    onZoomIn,
    onZoomOut,
    onZoomReset,
    disabled = false,
  } = options;

  const uiZoom = useUiZoom();
  const zoomIn = onZoomIn ?? uiZoom.zoomIn;
  const zoomOut = onZoomOut ?? uiZoom.zoomOut;
  const zoomReset = onZoomReset ?? uiZoom.resetZoom;

  const [helpOpen, setHelpOpen] = useState(false);
  const openHelp = useCallback(() => setHelpOpen(true), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      // F1 stays available even while a modal is open or an input is focused.
      if (key === "F1") {
        e.preventDefault();
        if (!e.repeat) {
          setHelpOpen((prev) => !prev);
        }
        return;
      }

      // Ctrl/Meta + =/+/−/0: interface zoom, always overriding native WebView zoom.
      if (mod && !e.altKey) {
        if (key === "=" || key === "+") {
          e.preventDefault();
          zoomIn();
          return;
        }
        if (key === "-" || key === "_") {
          e.preventDefault();
          zoomOut();
          return;
        }
        if (key === "0") {
          e.preventDefault();
          zoomReset();
          return;
        }
      }

      if (disabled) return;
      if (
        isEditableElement(e.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }

      // "?" must not hijack typing in notes/search fields or fire behind a modal.
      if (key === "?" && !mod && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) {
          setHelpOpen((prev) => !prev);
        }
        return;
      }

      // Ctrl/Meta + 1..6: switch engineering tabs (0..5).
      if (
        mod &&
        !e.altKey &&
        !e.shiftKey &&
        key.length === 1 &&
        key >= "1" &&
        key <= "6"
      ) {
        e.preventDefault();
        onSelectTab(Number(key) - 1);
        return;
      }

      if (!mod || e.altKey) return;

      if (e.shiftKey) {
        if (key.toLowerCase() === "c") {
          e.preventDefault();
          onCopySetupSheet();
        }
        return;
      }

      switch (key.toLowerCase()) {
        case "s":
          e.preventDefault();
          onOpenRecordModal();
          break;
        case "e":
          e.preventDefault();
          onOpenReportModal();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    onSelectTab,
    onOpenRecordModal,
    onCopySetupSheet,
    onOpenReportModal,
    zoomIn,
    zoomOut,
    zoomReset,
    disabled,
  ]);

  return { helpOpen, openHelp, closeHelp };
}
