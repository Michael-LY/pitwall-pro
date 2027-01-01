import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TitleBar } from "../components/TitleBar";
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

function renderTitleBar() {
  return render(
    <I18nProvider locale="en-US">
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
        onOpenSnapshots={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onOpenInfo={vi.fn()}
      />
    </I18nProvider>
  );
}

function hoverAndWait(button: HTMLElement) {
  fireEvent.mouseEnter(button);
  act(() => {
    vi.advanceTimersByTime(200);
  });
}

describe("TitleBar custom tooltips", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.style.zoom = "";
  });

  it("shows a delayed custom tooltip with shortcut on hover and hides on leave", () => {
    vi.useFakeTimers();
    renderTitleBar();

    const reportBtn = screen.getByRole("button", { name: "Event Report" });
    expect(reportBtn).not.toHaveAttribute("title");
    expect(reportBtn).toHaveAttribute("aria-label", "Event Report");

    fireEvent.mouseEnter(reportBtn);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(100);
    });
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Event Report");
    expect(tooltip.className).toContain("pointer-events-none");
    expect(tooltip.className).toContain("bg-[#121721]");
    expect(within(tooltip).getByText("Ctrl/⌘+E").tagName).toBe("KBD");
    expect(tooltip).toHaveAttribute("id", reportBtn.getAttribute("aria-describedby"));

    fireEvent.mouseLeave(reportBtn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(reportBtn).not.toHaveAttribute("aria-describedby");
  });

  it("hides on click, blur, and Escape, and shows on keyboard focus", () => {
    vi.useFakeTimers();
    renderTitleBar();

    const shortcutsBtn = screen.getByRole("button", { name: "Keyboard Shortcuts" });
    fireEvent.focus(shortcutsBtn);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("F1");

    fireEvent.blur(shortcutsBtn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    hoverAndWait(shortcutsBtn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.click(shortcutsBtn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    hoverAndWait(shortcutsBtn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("wires tooltips for all icon, zoom, and window controls without native title", () => {
    vi.useFakeTimers();
    renderTitleBar();

    const expectations: Array<{ name: RegExp | string; content: string; shortcut?: string }> = [
      { name: "Copy Setup", content: "Copy 4-corner bar / °C setup sheet to clipboard", shortcut: "Ctrl/⌘+Shift+C" },
      { name: "Setup Snapshots", content: "Setup Snapshots" },
      { name: "Keyboard Shortcuts", content: "Keyboard Shortcuts", shortcut: "F1" },
      { name: "About & Info", content: "View version, physics models, and local storage info" },
      { name: "Zoom out", content: "Zoom out", shortcut: "Ctrl/⌘+-" },
      { name: /Reset zoom to 100%/, content: "Reset zoom to 100% (current 100%)", shortcut: "Ctrl/⌘+0" },
      { name: "Zoom in", content: "Zoom in", shortcut: "Ctrl/⌘++" },
      { name: "Minimize", content: "Minimize" },
      { name: "Maximize / Restore", content: "Maximize / Restore" },
      { name: "Close", content: "Close" },
    ];

    for (const entry of expectations) {
      const btn = screen.getByRole("button", { name: entry.name });
      expect(btn).not.toHaveAttribute("title");
      expect(btn).toHaveAttribute("aria-label");

      hoverAndWait(btn);
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toHaveTextContent(entry.content);
      if (entry.shortcut) {
        expect(within(tooltip).getByText(entry.shortcut).tagName).toBe("KBD");
      } else {
        expect(tooltip.querySelector("kbd")).toBeNull();
      }
      fireEvent.mouseLeave(btn);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    }
  });

  it("hides the trigger tooltip while its popover is open", () => {
    vi.useFakeTimers();
    renderTitleBar();

    const atmBtn = screen.getByRole("button", { name: /P_atm/ });
    expect(atmBtn).not.toHaveAttribute("title");
    fireEvent.click(atmBtn);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    hoverAndWait(atmBtn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("clamps the tooltip horizontally within the viewport below the trigger", () => {
    vi.useFakeTimers();
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1024,
    });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("role") === "tooltip") {
          return {
            x: 0,
            y: 0,
            left: 0,
            top: 0,
            width: 220,
            height: 28,
            right: 220,
            bottom: 28,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 990,
          y: 10,
          left: 990,
          top: 10,
          width: 30,
          height: 24,
          right: 1020,
          bottom: 34,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      renderTitleBar();
      const closeBtn = screen.getByRole("button", { name: "Close" });
      hoverAndWait(closeBtn);
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip.style.top).toBe("42px");
      expect(tooltip.style.left).toBe("796px");
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalInnerWidth,
      });
    }
  });
});
