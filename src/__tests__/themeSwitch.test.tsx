import React from "react";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TitleBar } from "../components/TitleBar";
import {
  getThemeMode,
  getThemeStyle,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  useTheme,
  type QlfTheme,
} from "../hooks/useTheme";
import { I18nProvider } from "../i18n";
import type { LocaleCode, TyrePreset } from "../types/telemetry";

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

function resetDocumentTheme() {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.themeStyle;
  root.classList.remove("light", "dark");
}

function renderTitleBar(
  locale: LocaleCode = "en-US",
  props: { theme?: QlfTheme; onSelectTheme?: (theme: QlfTheme) => void } = {}
) {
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
        theme={props.theme ?? "light"}
        onSelectTheme={props.onSelectTheme}
      />
    </I18nProvider>
  );
}

describe("theme model and persistence", () => {
  beforeEach(() => {
    resetDocumentTheme();
  });

  afterEach(() => {
    resetDocumentTheme();
  });

  it("maps each theme to its DOM mode and style family", () => {
    expect(THEME_OPTIONS).toEqual([
      "light",
      "dark",
      "minimalist-flat",
      "minimalist-flat-dark",
    ]);
    expect(getThemeMode("light")).toBe("light");
    expect(getThemeMode("dark")).toBe("dark");
    expect(getThemeMode("minimalist-flat")).toBe("light");
    expect(getThemeMode("minimalist-flat-dark")).toBe("dark");
    expect(getThemeStyle("light")).toBe("default");
    expect(getThemeStyle("dark")).toBe("default");
    expect(getThemeStyle("minimalist-flat")).toBe("minimalist-flat");
    expect(getThemeStyle("minimalist-flat-dark")).toBe("minimalist-flat");
  });

  it("defaults to the existing paper light theme and keeps its DOM contract", () => {
    const { result } = renderHook(() => useTheme());

    expect(result.current.theme).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themeStyle).toBe("default");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("applies minimalist-flat light and dark immediately and persists across remount", () => {
    const { result, unmount } = renderHook(() => useTheme());

    act(() => result.current.setTheme("minimalist-flat"));
    expect(result.current.theme).toBe("minimalist-flat");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themeStyle).toBe("minimalist-flat");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("minimalist-flat");

    act(() => result.current.setTheme("minimalist-flat-dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeStyle).toBe("minimalist-flat");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("minimalist-flat-dark");

    unmount();
    resetDocumentTheme();

    const restored = renderHook(() => useTheme());
    expect(restored.result.current.theme).toBe("minimalist-flat-dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeStyle).toBe("minimalist-flat");
  });

  it("restores an existing dark theme and falls back to light for unknown values", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const dark = renderHook(() => useTheme());
    expect(dark.result.current.theme).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeStyle).toBe("default");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    resetDocumentTheme();
    localStorage.setItem(THEME_STORAGE_KEY, "not-a-theme");
    const fallback = renderHook(() => useTheme());
    expect(fallback.result.current.theme).toBe("light");
    expect(document.documentElement.dataset.themeStyle).toBe("default");
  });
});

describe("TitleBar theme switcher", () => {
  beforeEach(() => {
    resetDocumentTheme();
  });

  afterEach(() => {
    resetDocumentTheme();
    document.documentElement.style.zoom = "";
  });

  it.each([
    ["zh-CN", "主题", "Minimalist Flat · 深色"],
    ["en-US", "Theme", "Minimalist Flat · Dark"],
    ["ja-JP", "テーマ", "Minimalist Flat · ダーク"],
    ["de-DE", "Design", "Minimalist Flat · Dunkel"],
  ] as const)(
    "localizes the control and menu in %s",
    (locale, title, flatDarkLabel) => {
      renderTitleBar(locale, { theme: "light", onSelectTheme: vi.fn() });

      const trigger = screen.getByRole("button", { name: title });
      fireEvent.click(trigger);

      const dialog = screen.getByRole("dialog", { name: title });
      const options = within(dialog).getAllByRole("button");
      expect(options).toHaveLength(4);
      expect(options[3]).toHaveTextContent(flatDarkLabel);
    }
  );

  it("opens the selector, marks the active theme, and emits the selected theme", () => {
    const onSelectTheme = vi.fn();
    renderTitleBar("en-US", { theme: "minimalist-flat", onSelectTheme });

    const trigger = screen.getByRole("button", { name: "Theme" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    const dialog = screen.getByRole("dialog", { name: "Theme" });
    const options = within(dialog).getAllByRole("button");
    expect(options.map((item) => item.textContent?.trim())).toEqual([
      "Quantized Line Field · Paper",
      "Pit Night · Dark",
      "Minimalist Flat · Light",
      "Minimalist Flat · Dark",
    ]);
    expect(options[2]).toHaveAttribute("aria-pressed", "true");
    expect(options[3]).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(options[3]);
    expect(onSelectTheme).toHaveBeenCalledWith("minimalist-flat-dark");
    expect(screen.queryByRole("dialog", { name: "Theme" })).not.toBeInTheDocument();
  });

  it("portals the menu above titlebar stacking contexts with all four options clickable", () => {
    const onSelectTheme = vi.fn();
    renderTitleBar("en-US", { theme: "dark", onSelectTheme });

    const trigger = screen.getByRole("button", { name: "Theme" });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Theme" });
    expect(dialog.parentElement).toBe(document.body);
    expect(trigger.closest("header")?.contains(dialog)).toBe(false);
    expect(dialog.style.position).toBe("fixed");
    expect(dialog.style.visibility).toBe("visible");
    expect(Number(dialog.style.zIndex)).toBeGreaterThan(60);

    const options = within(dialog).getAllByRole("button");
    expect(options).toHaveLength(4);
    const active = options.filter(
      (option) => option.getAttribute("aria-pressed") === "true"
    );
    expect(active).toHaveLength(1);
    expect(active[0]).toHaveTextContent("Pit Night · Dark");

    // Mouse-down inside the portaled menu is not an outside click.
    fireEvent.mouseDown(options[0]);
    expect(screen.getByRole("dialog", { name: "Theme" })).toBeInTheDocument();

    fireEvent.click(options[0]);
    expect(onSelectTheme).toHaveBeenCalledWith("light");
    expect(
      screen.queryByRole("dialog", { name: "Theme" })
    ).not.toBeInTheDocument();
  });

  it("anchors the portaled menu below its trigger and clamps across narrow widths and zoom", () => {
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1024,
    });
    let triggerRect = {
      x: 962,
      y: 6,
      left: 962,
      top: 6,
      width: 28,
      height: 28,
      right: 990,
      bottom: 34,
      toJSON: () => ({}),
    };
    const menuRect = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 232,
      height: 150,
      right: 232,
      bottom: 150,
      toJSON: () => ({}),
    };
    const emptyRect = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      right: 0,
      bottom: 0,
      toJSON: () => ({}),
    };
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("role") === "dialog") {
          return menuRect as DOMRect;
        }
        if (
          this.tagName === "DIV" &&
          this.querySelector('button[aria-label="Theme"]')
        ) {
          return triggerRect as DOMRect;
        }
        return emptyRect as DOMRect;
      });

    try {
      renderTitleBar("en-US", { theme: "light", onSelectTheme: vi.fn() });
      fireEvent.click(screen.getByRole("button", { name: "Theme" }));
      const dialog = screen.getByRole("dialog", { name: "Theme" });

      // Right-aligned to the trigger, gap below it.
      expect(dialog.style.top).toBe("42px");
      expect(dialog.style.left).toBe("758px");

      // Narrow two-row layout near the left edge: clamp inside the viewport.
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 320,
      });
      triggerRect = { ...triggerRect, left: 40, right: 68 };
      fireEvent(window, new Event("resize"));
      expect(dialog.style.left).toBe("8px");

      // CSS zoom fallback: fixed offsets are divided by the root zoom factor.
      document.documentElement.style.zoom = "1.25";
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 1024,
      });
      triggerRect = { ...triggerRect, left: 900, right: 900, top: 10, bottom: 30 };
      fireEvent(window, new Event("resize"));
      expect(dialog.style.top).toBe(`${38 / 1.25}px`);
      expect(dialog.style.left).toBe(`${(900 - 232) / 1.25}px`);
    } finally {
      rectSpy.mockRestore();
      document.documentElement.style.zoom = "";
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalInnerWidth,
      });
    }
  });

  it("closes the selector on Escape and outside click", () => {
    renderTitleBar("en-US", { theme: "light", onSelectTheme: vi.fn() });

    const trigger = screen.getByRole("button", { name: "Theme" });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Theme" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Theme" })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Theme" })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Theme" })).not.toBeInTheDocument();
  });

  it("switches the theme immediately from the title bar and restores it after restart", () => {
    function ThemeHarness() {
      const { theme, setTheme } = useTheme();
      return (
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
            theme={theme}
            onSelectTheme={setTheme}
          />
        </I18nProvider>
      );
    }

    const first = render(<ThemeHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    fireEvent.click(screen.getByRole("button", { name: "Minimalist Flat · Light" }));

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themeStyle).toBe("minimalist-flat");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("minimalist-flat");

    first.unmount();
    resetDocumentTheme();

    render(<ThemeHarness />);
    expect(document.documentElement.dataset.themeStyle).toBe("minimalist-flat");
    expect(document.documentElement.dataset.theme).toBe("light");

    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    expect(
      screen.getByRole("button", { name: "Minimalist Flat · Light" })
    ).toHaveAttribute("aria-pressed", "true");
  });
});
