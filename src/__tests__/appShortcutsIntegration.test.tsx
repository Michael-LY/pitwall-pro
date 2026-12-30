import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

const MOCK_PRESETS: TyrePreset[] = [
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
    wheels: { fl: wheel, fr: wheel, rl: wheel, rr: wheel },
  };
}

describe("App global Pitwall shortcuts integration", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    window.localStorage.setItem("pitwall.locale", "en-US");
    let savedState = makeWorkbench();
    mockedInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case "list_tyre_presets":
          return MOCK_PRESETS;
        case "load_workbench_state":
          return savedState;
        case "save_workbench_state":
          savedState = payload.state as WorkbenchState;
          return undefined;
        case "calc_ideal_gas":
          return computeIdealGas(payload.input as IdealGasInput);
        case "calc_four_wheel_ideal_gas": {
          const inputs = payload.inputs as FourWheelValues<IdealGasInput>;
          return {
            fl: computeIdealGas(inputs.fl),
            fr: computeIdealGas(inputs.fr),
            rl: computeIdealGas(inputs.rl),
            rr: computeIdealGas(inputs.rr),
          };
        }
        case "query_measurement_logs_paged":
          return { items: [], total: 0 };
        case "query_measurement_logs":
          return [];
        case "list_log_filter_options":
          return { tracks: [], sessions: [], tyreSetCodes: [] };
        case "get_tyre_sets_summary":
          return [];
        default:
          throw new Error(`Unexpected invoke command in test: ${cmd}`);
      }
    });
  });

  it("toggles the help modal with Shift+?, switches tabs with Ctrl+2, and opens the record modal with Ctrl+S", async () => {
    render(<App />);
    await waitFor(() =>
      expect(screen.getByText("4-Corner Telemetry")).toBeInTheDocument()
    );

    fireEvent.keyDown(window, { key: "?", shiftKey: true });
    expect(
      await screen.findByRole("heading", { name: "Keyboard Shortcuts" })
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Keyboard Shortcuts" })
      ).not.toBeInTheDocument()
    );

    fireEvent.keyDown(window, { key: "2", ctrlKey: true });
    await waitFor(() =>
      expect(screen.getByText("Trial Run Pit-In Correction")).toBeInTheDocument()
    );

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(await screen.findByText("Record Telemetry Log")).toBeInTheDocument();
  });
});
