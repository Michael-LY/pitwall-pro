import { useCallback, useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isTauriRuntime } from "../api/tauri";

export const UI_ZOOM_STORAGE_KEY = "pitwall.uiZoom";
export const UI_ZOOM_MIN = 0.8;
export const UI_ZOOM_MAX = 1.5;
export const UI_ZOOM_STEP = 0.1;
export const UI_ZOOM_DEFAULT = 1;

type ZoomListener = (scale: number) => void;

const listeners = new Set<ZoomListener>();
let sharedScale: number | null = null;
let zoomApplySeq = 0;

export function clampUiZoom(value: number): number {
  if (!Number.isFinite(value)) return UI_ZOOM_DEFAULT;
  const rounded = Math.round(value * 100) / 100;
  const clamped = Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, rounded));
  return Math.round(clamped * 100) / 100;
}

export function readStoredUiZoom(): number {
  if (typeof window === "undefined") return UI_ZOOM_DEFAULT;
  try {
    const raw = window.localStorage.getItem(UI_ZOOM_STORAGE_KEY);
    if (raw === null || raw.trim() === "") return UI_ZOOM_DEFAULT;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return UI_ZOOM_DEFAULT;
    return clampUiZoom(parsed);
  } catch {
    return UI_ZOOM_DEFAULT;
  }
}

function writeStoredUiZoom(scale: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(scale));
  } catch {
    // Ignore storage write errors in restricted webviews
  }
}

export function applyUiZoom(scale: number): void {
  const clamped = clampUiZoom(scale);
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.uiZoom = String(clamped);
  const seq = ++zoomApplySeq;
  const applyCssFallback = () => {
    if (seq === zoomApplySeq) {
      root.style.zoom = String(clamped);
    }
  };

  if (!isTauriRuntime()) {
    applyCssFallback();
    return;
  }

  try {
    const result = getCurrentWebview().setZoom(clamped);
    if (result && typeof result.then === "function") {
      result
        .then(() => {
          if (seq === zoomApplySeq) {
            root.style.zoom = "";
          }
        })
        .catch(applyCssFallback);
    }
  } catch {
    applyCssFallback();
  }
}

function getSharedScale(): number {
  if (sharedScale === null) {
    sharedScale = readStoredUiZoom();
  }
  return sharedScale;
}

export function getUiZoom(): number {
  return getSharedScale();
}

export function setUiZoom(next: number): number {
  const clamped = clampUiZoom(next);
  sharedScale = clamped;
  writeStoredUiZoom(clamped);
  applyUiZoom(clamped);
  for (const listener of Array.from(listeners)) {
    listener(clamped);
  }
  return clamped;
}

export interface UseUiZoomResult {
  scale: number;
  percent: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  setZoom: (scale: number) => void;
}

export function useUiZoom(): UseUiZoomResult {
  const [scale, setScale] = useState<number>(() => {
    const stored = readStoredUiZoom();
    if (sharedScale === null || sharedScale !== stored) {
      sharedScale = stored;
    }
    return sharedScale;
  });

  useEffect(() => {
    const listener: ZoomListener = (next) => setScale(next);
    listeners.add(listener);
    const synced = getSharedScale();
    setScale(synced);
    writeStoredUiZoom(synced);
    applyUiZoom(synced);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const setZoom = useCallback((next: number) => {
    setUiZoom(next);
  }, []);
  const zoomIn = useCallback(() => {
    setUiZoom(getSharedScale() + UI_ZOOM_STEP);
  }, []);
  const zoomOut = useCallback(() => {
    setUiZoom(getSharedScale() - UI_ZOOM_STEP);
  }, []);
  const resetZoom = useCallback(() => {
    setUiZoom(UI_ZOOM_DEFAULT);
  }, []);

  return {
    scale,
    percent: Math.round(scale * 100),
    canZoomIn: scale + 1e-9 < UI_ZOOM_MAX,
    canZoomOut: scale - 1e-9 > UI_ZOOM_MIN,
    zoomIn,
    zoomOut,
    resetZoom,
    setZoom,
  };
}
