import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  TyrePreset,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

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
  {
    id: "michelin_cup2_r",
    name: "Michelin Pilot Sport Cup 2 R",
    category: "Track Day",
    hotTargetBar: 2.08,
    hotMinBar: 2.0,
    hotMaxBar: 2.15,
    coldRefBar: 1.7,
    tempMinC: 75,
    tempMaxC: 95,
    kFactor: 0.0075,
    isBuiltin: true,
    notes: "Track day",
  },
];

function computeIdealGas(input: IdealGasInput): IdealGasOutput {
  const coldK = Math.max(input.coldTempC + 273.15, 1.0);
  const hotK = Math.max(input.hotTempC + 273.15, 1.0);
  const coldPressureBar =
    input.direction === "HotToCold"
      ? (input.inputPressureBar + input.atmPressureBar) * (coldK / hotK) -
        input.atmPressureBar
      : input.inputPressureBar;
  const hotPressureBar =
    input.direction === "ColdToHot"
      ? (input.inputPressureBar + input.atmPressureBar) * (hotK / coldK) -
        input.atmPressureBar
      : input.inputPressureBar;
  return {
    coldPressureBar,
    hotPressureBar,
    deltaPBar: hotPressureBar - coldPressureBar,
    warnings: [],
  };
}

function makeWorkbench(): WorkbenchState {
  const wheel = {
    coldBar: 1.37,
    hotTargetBar: 1.85,
    hotPredictedBar: 1.85,
    hotActualBar: 1.85,
    hotTempC: 85,
    kFactor: 0.0065,
    tempI: 88,
    tempM: 84,
    tempO: 80,
  };
  return {
    locale: "en-US",
    presetId: "pirelli_gt3_dhf",
    atmPressureBar: 1.013,
    trackName: "Shanghai",
    tyreSetCode: "SET-01",
    calcDirection: "HotToCold",
    ambientTempC: 24,
    trackTempC: 36,
    baseAmbientTempC: 20,
    targetAmbientTempC: 28,
    tempCompKFactor: 0.0065,
    coldTempC: 25,
    hotTempC: 85,
    selectedWheel: "fl",
    wheels: { fl: { ...wheel }, fr: { ...wheel }, rl: { ...wheel }, rr: { ...wheel } },
  };
}

function mockBackend() {
  mockedInvoke.mockImplementation(async (cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    if (cmd === "list_tyre_presets") return TEST_PRESETS;
    if (cmd === "load_workbench_state") return makeWorkbench();
    if (cmd === "save_workbench_state") return undefined;
    if (cmd === "calc_four_wheel_ideal_gas") {
      const inputs = payload.inputs as FourWheelValues<IdealGasInput>;
      return {
        fl: computeIdealGas(inputs.fl),
        fr: computeIdealGas(inputs.fr),
        rl: computeIdealGas(inputs.rl),
        rr: computeIdealGas(inputs.rr),
      };
    }
    throw new Error(`Unexpected cmd: ${cmd}`);
  });
}

async function renderHydratedApp() {
  render(<App />);
  await waitFor(() => {
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
}

function languageButton(): HTMLElement {
  const el = document.querySelector('button[aria-haspopup="menu"]');
  if (!el) throw new Error("language menu button not found");
  return el as HTMLElement;
}

function switchLocale(nativeLabel: string) {
  fireEvent.click(languageButton());
  fireEvent.click(screen.getByRole("menuitemradio", { name: new RegExp(nativeLabel) }));
}

function toastRegion(): HTMLElement {
  return screen.getByRole("region", { name: "Notifications" });
}

describe("Toast notifications", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    window.localStorage.setItem("pitwall.locale", "en-US");
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    mockBackend();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("anchors the toast stack top-center instead of bottom-right", async () => {
    await renderHydratedApp();
    switchLocale("简体中文");

    const region = await waitFor(() => toastRegion());
    expect(region.className).toContain("top-14");
    expect(region.className).toContain("left-1/2");
    expect(region.className).toContain("-translate-x-1/2");
    expect(region.className).toContain("items-center");
    expect(region.className).toContain("pointer-events-none");
    expect(region.className).not.toContain("bottom-4");
    expect(region.className).not.toContain("right-4");

    const toast = within(region).getByRole("status");
    expect(toast.className).toContain("pointer-events-auto");
  });

  it("replaces a toast with the same key instead of stacking duplicates", async () => {
    await renderHydratedApp();

    switchLocale("简体中文");
    await waitFor(() => {
      expect(screen.getByText(/已切换界面语言至/)).toBeInTheDocument();
    });

    switchLocale("日本語");
    await waitFor(() => {
      expect(screen.getByText(/表示言語を 日本語 に切り替えました/)).toBeInTheDocument();
    });

    const region = toastRegion();
    expect(within(region).getAllByRole("status")).toHaveLength(1);
    expect(within(region).queryByText(/已切换界面语言至/)).not.toBeInTheDocument();
  });

  it("never shows more than two stacked toasts and evicts the oldest", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    await renderHydratedApp();

    fireEvent.change(within(screen.getByRole("banner")).getByRole("combobox"), {
      target: { value: "michelin_cup2_r" },
    });
    await waitFor(() => {
      expect(screen.getByText(/Switched preset to/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Copy Setup/i }));
    await waitFor(() => {
      expect(screen.getByText(/Copied 4-corner bar/i)).toBeInTheDocument();
    });

    switchLocale("简体中文");
    await waitFor(() => {
      expect(screen.getByText(/已切换界面语言至/)).toBeInTheDocument();
    });

    const region = toastRegion();
    expect(within(region).getAllByRole("status").length).toBeLessThanOrEqual(2);
    expect(within(region).getAllByRole("status")).toHaveLength(2);
    expect(within(region).queryByText(/Switched preset to/i)).not.toBeInTheDocument();
  });

  it("dismisses a toast when its close button is clicked", async () => {
    await renderHydratedApp();
    switchLocale("简体中文");
    await waitFor(() => toastRegion());

    fireEvent.click(within(toastRegion()).getByRole("button"));
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Notifications" })).not.toBeInTheDocument();
    });
  });

  it("auto-dismisses info toasts after 2400ms and error toasts after 4500ms", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) },
      configurable: true,
    });
    await renderHydratedApp();
    vi.useFakeTimers();

    switchLocale("简体中文");
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/已切换界面语言至/)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2399);
    });
    expect(screen.getByText(/已切换界面语言至/)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText(/已切换界面语言至/)).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy Setup|复制调校单/i }));
      await Promise.resolve();
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2400);
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
