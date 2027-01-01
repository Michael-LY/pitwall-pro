import React from "react";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ShortcutsHelpModal } from "../components/ShortcutsHelpModal";
import { TitleBar } from "../components/TitleBar";
import {
  usePitwallShortcuts,
  type PitwallShortcutOptions,
} from "../hooks/usePitwallShortcuts";
import {
  clampUiZoom,
  UI_ZOOM_DEFAULT,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_STORAGE_KEY,
  useUiZoom,
} from "../hooks/useUiZoom";
import { I18nProvider } from "../i18n";
import type { TyrePreset } from "../types/telemetry";

const TEST_PRESETS: TyrePreset[] = [
  {
    id: "pirelli_gt3_dhf",
    name: "Pirelli P Zero DHF",
    category: "Slick",
    hotTargetBar: 1.85,
    hotMinBar: 1.8,
    hotMaxBar: 1.88,
    coldRefBar: 1.44,
    tempMinC: 80,
    tempMaxC: 100,
    kFactor: 0.0065,
    isBuiltin: true,
    notes: "GT3 slick",
  },
];

function renderTitleBar(locale: "en-US" | "zh-CN" = "en-US") {
  return render(
    <I18nProvider locale={locale}>
      <TitleBar
        presets={TEST_PRESETS}
        activePresetId="pirelli_gt3_dhf"
        atmPressureBar={1.013}
        onSelectPreset={vi.fn()}
        onChangeAtmPressure={vi.fn()}
        onOpenPresetManager={vi.fn()}
        onOpenRecordModal={vi.fn()}
        onOpenReportModal={vi.fn()}
        onCopySetupSheet={vi.fn()}
      />
    </I18nProvider>
  );
}

function dispatchKey(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("useUiZoom", () => {
  it("clamps values to the 80%–150% range and defaults invalid values to 100%", () => {
    expect(clampUiZoom(0.1)).toBe(UI_ZOOM_MIN);
    expect(clampUiZoom(9)).toBe(UI_ZOOM_MAX);
    expect(clampUiZoom(1.23)).toBe(1.23);
    expect(clampUiZoom(Number.NaN)).toBe(UI_ZOOM_DEFAULT);
  });

  it("steps in 10% increments, clamps at both bounds, and resets to 100%", () => {
    const { result } = renderHook(() => useUiZoom());

    expect(result.current.scale).toBe(1);
    expect(result.current.percent).toBe(100);
    expect(result.current.canZoomIn).toBe(true);
    expect(result.current.canZoomOut).toBe(true);

    for (let i = 0; i < 3; i += 1) {
      act(() => result.current.zoomIn());
    }
    expect(result.current.scale).toBe(1.3);
    expect(result.current.percent).toBe(130);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("1.3");

    act(() => result.current.zoomIn());
    act(() => result.current.zoomIn());
    act(() => result.current.zoomIn());
    expect(result.current.scale).toBe(UI_ZOOM_MAX);
    expect(result.current.canZoomIn).toBe(false);
    expect(result.current.zoomIn).toBeTypeOf("function");
    act(() => result.current.zoomIn());
    expect(result.current.scale).toBe(UI_ZOOM_MAX);

    for (let i = 0; i < 10; i += 1) {
      act(() => result.current.zoomOut());
    }
    expect(result.current.scale).toBe(UI_ZOOM_MIN);
    expect(result.current.canZoomOut).toBe(false);

    act(() => result.current.resetZoom());
    expect(result.current.scale).toBe(1);
    expect(result.current.percent).toBe(100);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("1");
  });

  it("restores a persisted scale on mount, clamps out-of-range storage, and applies the DOM fallback", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "1.3");
    const { result } = renderHook(() => useUiZoom());

    expect(result.current.scale).toBe(1.3);
    expect(document.documentElement.dataset.uiZoom).toBe("1.3");
    expect(document.documentElement.style.zoom).toBe("1.3");

    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "5");
    const high = renderHook(() => useUiZoom());
    expect(high.result.current.scale).toBe(UI_ZOOM_MAX);
    expect(high.result.current.percent).toBe(150);

    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "0.2");
    const low = renderHook(() => useUiZoom());
    expect(low.result.current.scale).toBe(UI_ZOOM_MIN);
    expect(low.result.current.percent).toBe(80);

    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "not-a-number");
    const invalid = renderHook(() => useUiZoom());
    expect(invalid.result.current.scale).toBe(UI_ZOOM_DEFAULT);
  });
});

describe("TitleBar zoom control", () => {
  it("zooms in/out, resets to 100%, and navigates the disabled boundary states", () => {
    renderTitleBar();

    const zoomOutBtn = screen.getByRole("button", { name: "Zoom out" });
    const zoomInBtn = screen.getByRole("button", { name: "Zoom in" });
    const resetBtn = screen.getByRole("button", { name: /Reset zoom to 100%/ });
    const value = screen.getByText("100%");

    expect(zoomOutBtn).toBeEnabled();
    expect(zoomInBtn).toBeEnabled();
    expect(value).toHaveClass("font-mono", "tabular-nums", "text-qlf-accent-text");
    expect(resetBtn).not.toHaveAttribute("title");
    expect(resetBtn).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Reset zoom to 100%")
    );

    fireEvent.click(zoomInBtn);
    expect(screen.getByText("110%")).toBeInTheDocument();
    expect(screen.getByText("110%")).toHaveClass("text-qlf-warn");
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("1.1");

    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);
    fireEvent.click(zoomInBtn);
    expect(screen.getByText("150%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Reset zoom to 100%/ }));
    expect(screen.getByText("100%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeEnabled();

    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    }
    expect(screen.getByText("80%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  });

  it("restores persisted zoom on render and disables the + button at 150%", () => {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, "1.5");
    renderTitleBar();
    expect(screen.getByText("150%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    expect(document.documentElement.dataset.uiZoom).toBe("1.5");
  });
});

describe("ShortcutsHelpModal zoom section", () => {
  it("lists the zoom shortcuts with localized descriptions", () => {
    render(
      <I18nProvider locale="en-US">
        <ShortcutsHelpModal open onClose={vi.fn()} />
      </I18nProvider>
    );

    expect(screen.getByText("View Zoom")).toBeInTheDocument();
    expect(screen.getByText("Ctrl/⌘ + = / +")).toBeInTheDocument();
    expect(screen.getByText("Ctrl/⌘ + -")).toBeInTheDocument();
    expect(screen.getByText("Ctrl/⌘ + 0")).toBeInTheDocument();
    expect(screen.getByText("Zoom in")).toBeInTheDocument();
    expect(screen.getByText("Zoom out")).toBeInTheDocument();
    expect(screen.getByText("Reset zoom to 100%")).toBeInTheDocument();
  });
});

describe("usePitwallShortcuts zoom shortcuts", () => {
  interface HarnessProps {
    disabled?: boolean;
    onZoomIn?: PitwallShortcutOptions["onZoomIn"];
    onZoomOut?: PitwallShortcutOptions["onZoomOut"];
    onZoomReset?: PitwallShortcutOptions["onZoomReset"];
  }

  function Harness({ disabled, onZoomIn, onZoomOut, onZoomReset }: HarnessProps) {
    usePitwallShortcuts({
      onSelectTab: vi.fn(),
      onOpenRecordModal: vi.fn(),
      onCopySetupSheet: vi.fn(),
      onOpenReportModal: vi.fn(),
      onZoomIn,
      onZoomOut,
      onZoomReset,
      disabled,
    });
    return <input aria-label="text-input" />;
  }

  it("triggers zoom in/out/reset with Ctrl or Meta and prevents native zoom", () => {
    const onZoomIn = vi.fn();
    const onZoomOut = vi.fn();
    const onZoomReset = vi.fn();
    render(
      <Harness
        onZoomIn={onZoomIn}
        onZoomOut={onZoomOut}
        onZoomReset={onZoomReset}
      />
    );

    const eq = dispatchKey(window, { key: "=", ctrlKey: true });
    expect(eq.defaultPrevented).toBe(true);
    expect(onZoomIn).toHaveBeenCalledTimes(1);

    const plus = dispatchKey(window, {
      key: "+",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(plus.defaultPrevented).toBe(true);
    expect(onZoomIn).toHaveBeenCalledTimes(2);

    const metaPlus = dispatchKey(window, { key: "+", metaKey: true });
    expect(metaPlus.defaultPrevented).toBe(true);
    expect(onZoomIn).toHaveBeenCalledTimes(3);

    const minus = dispatchKey(window, { key: "-", ctrlKey: true });
    expect(minus.defaultPrevented).toBe(true);
    expect(onZoomOut).toHaveBeenCalledTimes(1);

    const metaMinus = dispatchKey(window, { key: "-", metaKey: true });
    expect(metaMinus.defaultPrevented).toBe(true);
    expect(onZoomOut).toHaveBeenCalledTimes(2);

    const zero = dispatchKey(window, { key: "0", ctrlKey: true });
    expect(zero.defaultPrevented).toBe(true);
    expect(onZoomReset).toHaveBeenCalledTimes(1);

    const metaZero = dispatchKey(window, { key: "0", metaKey: true });
    expect(metaZero.defaultPrevented).toBe(true);
    expect(onZoomReset).toHaveBeenCalledTimes(2);

    // Unmodified keys and Alt combos are ignored
    dispatchKey(window, { key: "=" });
    dispatchKey(window, { key: "-" });
    dispatchKey(window, { key: "0" });
    dispatchKey(window, { key: "=", ctrlKey: true, altKey: true });
    expect(onZoomIn).toHaveBeenCalledTimes(3);
    expect(onZoomOut).toHaveBeenCalledTimes(2);
    expect(onZoomReset).toHaveBeenCalledTimes(2);
  });

  it("drives the shared zoom state even when a modal is open or an input is focused", () => {
    const { result } = renderHook(() => useUiZoom());
    render(<Harness disabled />);
    const input = screen.getByLabelText("text-input");
    input.focus();

    dispatchKey(input, { key: "=", ctrlKey: true });
    expect(result.current.scale).toBe(1.1);
    expect(localStorage.getItem(UI_ZOOM_STORAGE_KEY)).toBe("1.1");

    dispatchKey(input, { key: "-", metaKey: true });
    expect(result.current.scale).toBe(1);

    dispatchKey(window, { key: "=", ctrlKey: true });
    dispatchKey(window, { key: "=", ctrlKey: true });
    expect(result.current.scale).toBe(1.2);
    dispatchKey(window, { key: "0", ctrlKey: true });
    expect(result.current.scale).toBe(1);
  });
});
