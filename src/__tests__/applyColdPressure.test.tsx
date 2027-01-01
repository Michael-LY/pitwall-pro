import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  MeasurementLog,
  OmiInput,
  OmiOutput,
  PressureWarning,
  TempCompInput,
  TempCompOutput,
  TrialCorrectionInput,
  TrialCorrectionOutput,
  TyrePreset,
  TyreSetSummary,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

const MOCK_PRESETS: TyrePreset[] = [
  {
    id: "pirelli_gt3_dhf",
    name: "Pirelli P Zero DHF (GT3 光头胎)",
    category: "Slick",
    hotTargetBar: 1.85,
    hotMinBar: 1.8,
    hotMaxBar: 1.88,
    coldRefBar: 1.44,
    tempMinC: 80,
    tempMaxC: 100,
    kFactor: 0.0065,
    isBuiltin: true,
    notes: "GT3 spec slick",
  },
  {
    id: "kart_soft_slick",
    name: "卡丁车软配方光头胎 (Vega White / MG Yellow)",
    category: "Karting",
    hotTargetBar: 0.82,
    hotMinBar: 0.75,
    hotMaxBar: 0.9,
    coldRefBar: 0.62,
    tempMinC: 65,
    tempMaxC: 85,
    kFactor: 0.005,
    isBuiltin: true,
    notes: "Kart soft slick",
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
  const warnings: PressureWarning[] = [];
  if (input.hotTempC <= input.coldTempC) {
    warnings.push("TempInversion");
  }
  if (coldPressureBar < 0.4) {
    warnings.push("LowPressureRisk");
  }
  if (coldPressureBar > 3.5) {
    warnings.push("HighPressureRisk");
  }
  return {
    coldPressureBar,
    hotPressureBar,
    deltaPBar: hotPressureBar - coldPressureBar,
    warnings,
  };
}

function computeTrialCorrection(input: TrialCorrectionInput): TrialCorrectionOutput {
  const denom = Math.max(input.hotActualBar + input.atmPressureBar, 0.01);
  const coldNewProportionalBar =
    ((input.coldOldBar + input.atmPressureBar) *
      (input.hotTargetBar + input.atmPressureBar)) /
      denom -
    input.atmPressureBar;
  const adjustmentProportionalBar = coldNewProportionalBar - input.coldOldBar;
  const coldNewLinearBar =
    input.coldOldBar + (input.hotTargetBar - input.hotActualBar);
  const adjustmentLinearBar = coldNewLinearBar - input.coldOldBar;
  const bleedOrAddBar = input.hotTargetBar - input.hotActualBar;
  return {
    coldNewProportionalBar,
    adjustmentProportionalBar,
    coldNewLinearBar,
    adjustmentLinearBar,
    bleedOrAddBar,
    hotActionGuidance: "",
  };
}

function computeTempComp(input: TempCompInput): TempCompOutput {
  const deltaColdBar = -input.kFactor * (input.newTempC - input.baseTempC);
  return {
    deltaColdBar,
    coldAdjustedBar: input.coldBaseBar + deltaColdBar,
  };
}

function computeOmi(input: OmiInput): OmiOutput {
  const idealMidC =
    input.tempI !== null && input.tempO !== null
      ? input.tempI * 0.5 + input.tempO * 0.5
      : null;
  const deltaTmC =
    input.tempM !== null && idealMidC !== null ? input.tempM - idealMidC : null;
  const deltaTioC =
    input.tempI !== null && input.tempO !== null
      ? input.tempI - input.tempO
      : null;
  return {
    idealMidC,
    deltaTmC,
    deltaTioC,
    zoneStatusI: "Optimal",
    zoneStatusM: "Optimal",
    zoneStatusO: "Optimal",
    adviceGate: "Ready",
    pressureDiagnosis: "Optimal",
    pressureAdvice: "",
    camberDiagnosis: "Optimal",
    camberAdvice: "",
  };
}

function makeDefaultWorkbench(overrides?: Partial<WorkbenchState>): WorkbenchState {
  return {
    locale: "en-US",
    presetId: "pirelli_gt3_dhf",
    atmPressureBar: 1.013,
    trackName: "Shanghai International Circuit",
    tyreSetCode: "SET-01",
    calcDirection: "HotToCold",
    ambientTempC: 20,
    trackTempC: 36,
    baseAmbientTempC: 20,
    targetAmbientTempC: 28,
    tempCompKFactor: 0.0065,
    coldTempC: 25,
    hotTempC: 75,
    selectedWheel: "fl",
    wheels: {
      fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 75, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 75, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 75, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 75, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
    },
    ...overrides,
  };
}

interface MockConfig {
  workbench?: WorkbenchState;
  logs?: MeasurementLog[];
  tyreSets?: TyreSetSummary[];
}

function setupInvokeMock(config: MockConfig = {}) {
  let savedState = config.workbench ?? makeDefaultWorkbench();
  const logs = config.logs ?? [];
  const tyreSets = config.tyreSets ?? [];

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
      case "calc_trial_correction":
        return computeTrialCorrection(payload.input as TrialCorrectionInput);
      case "calc_temp_compensation":
        return computeTempComp(payload.input as TempCompInput);
      case "calc_omi_diagnosis":
        return computeOmi(payload.input as OmiInput);
      case "query_measurement_logs":
        return logs;
      case "get_tyre_sets_summary":
        return tyreSets;
      default:
        throw new Error(`Unexpected invoke command in test: ${cmd}`);
    }
  });
}

function getCornerCard(shortLabel: string): HTMLElement {
  const buttons = screen.getAllByRole("button");
  const card = buttons.find(
    (b) =>
      b.textContent?.includes(shortLabel) &&
      b.textContent?.includes("Cold Pressure (COLD)")
  );
  if (!card) {
    throw new Error(`Corner card for ${shortLabel} not found`);
  }
  return card;
}

function getCornerCardColdText(shortLabel: string): string {
  const card = getCornerCard(shortLabel);
  const coldLabelEl = within(card).getByText("Cold Pressure (COLD)");
  const coldValueEl = coldLabelEl.parentElement?.nextElementSibling;
  if (!coldValueEl) {
    throw new Error(`Cold value element for ${shortLabel} not found`);
  }
  return coldValueEl.textContent ?? "";
}

async function flushAsync() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("Cold pressure write-back & asymmetric preservation", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    window.localStorage.setItem("pitwall.locale", "en-US");
  });

  it("1) History log backfill preserves asymmetric cold pressures across IdealGasTab and TrialCorrectionTab", async () => {
    const backfillLog: MeasurementLog = {
      id: 42,
      logDate: "2026-12-10",
      logTime: "14:30",
      trackName: "Suzuka",
      sessionName: "Q1",
      stage: "HOT_PIT_IN",
      tyreSetCode: "SET-09",
      tyreCompound: "Pirelli P Zero DHF (GT3 光头胎)",
      ambientTempC: 24,
      trackTempC: 38,
      atmPressureBar: 1.013,
      fl: { coldBar: 1.26, hotTargetBar: 1.8, hotActualBar: 1.81, tempI: 90, tempM: 86, tempO: 82 },
      fr: { coldBar: 1.31, hotTargetBar: 1.8, hotActualBar: 1.82, tempI: 91, tempM: 87, tempO: 83 },
      rl: { coldBar: 1.16, hotTargetBar: 1.8, hotActualBar: 1.79, tempI: 89, tempM: 85, tempO: 81 },
      rr: { coldBar: 1.24, hotTargetBar: 1.8, hotActualBar: 1.8, tempI: 88, tempM: 84, tempO: 80 },
      notes: "Asymmetric Suzuka setup",
    };

    setupInvokeMock({
      workbench: makeDefaultWorkbench({ coldTempC: 24, hotTempC: 85 }),
      logs: [backfillLog],
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("4-Corner Telemetry")).toBeInTheDocument();
    });

    // Switch to HistoryLogTab and wait for debounced 150ms query
    fireEvent.click(screen.getByRole("button", { name: /Telemetry Logbook/i }));
    const loadBtn = await screen.findByRole("button", { name: /Load to Workbench/i });
    fireEvent.click(loadBtn);

    // Automatically returns to IdealGasTab and displays exact 4-corner cold pressures
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.26");
      expect(getCornerCardColdText("Front Right")).toContain("1.31");
      expect(getCornerCardColdText("Rear Left")).toContain("1.16");
      expect(getCornerCardColdText("Rear Right")).toContain("1.24");
    });

    // Settle any async IdealGas calculations and verify not overwritten to 1.32
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.26");
    expect(getCornerCardColdText("Front Right")).toContain("1.31");
    expect(getCornerCardColdText("Rear Left")).toContain("1.16");
    expect(getCornerCardColdText("Rear Right")).toContain("1.24");

    // Switch to TrialCorrectionTab and back to IdealGasTab
    fireEvent.click(screen.getByRole("button", { name: /Trial Run Correction/i }));
    const flRow = screen.getByText("FL").closest("tr")!;
    const flInputs = within(flRow).getAllByRole("spinbutton") as HTMLInputElement[];
    expect(flInputs[0].value).toBe("1.26");

    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.26");
    expect(getCornerCardColdText("Front Right")).toContain("1.31");
    expect(getCornerCardColdText("Rear Left")).toContain("1.16");
    expect(getCornerCardColdText("Rear Right")).toContain("1.24");
  });

  it("2) Repeated trial correction apply stores planned cold without mutating measured actuals, RecordLogModal prefills 1.44/1.98, and Start Next Session promotes plan", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({ coldTempC: 25, hotTempC: 75 }),
    });

    render(<App />);
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.44");
    });

    fireEvent.click(screen.getByRole("button", { name: /Trial Run Correction/i }));
    const flRow = screen.getByText("FL").closest("tr")!;
    const flInputs = within(flRow).getAllByRole("spinbutton") as HTMLInputElement[];
    expect(flInputs[0].value).toBe("1.44");
    expect(flInputs[1].value).toBe("1.85");

    // Set measured hotActualBar to 1.98 -> proportional cold = 1.33 bar
    fireEvent.change(flInputs[2], { target: { value: "1.98" } });
    const applyBtn = screen.getByRole("button", {
      name: /Apply Proportional Cold Bars to Workbench/i,
    });
    // Click Apply multiple times — must stay at 1.33 bar (never drop to 1.23 bar)
    fireEvent.click(applyBtn);
    fireEvent.click(applyBtn);
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.getByTestId("planned-cold-fl")).toHaveTextContent("1.33 bar");
    });
    const afterApplyInputs = within(screen.getByText("FL").closest("tr")!).getAllByRole(
      "spinbutton"
    ) as HTMLInputElement[];
    expect(afterApplyInputs[0].value).toBe("1.44");
    expect(afterApplyInputs[2].value).toBe("1.98");

    // Opening Log Hot Pit-In modal must prefill measured 1.44 / 1.98 (NOT planned 1.33)
    fireEvent.click(screen.getByRole("button", { name: /Log Hot Pit-In Check/i }));
    const dialog = await screen.findByRole("dialog");
    const coldInputs = within(dialog).getAllByLabelText("Cold (bar)") as HTMLInputElement[];
    const hotActualInputs = within(dialog).getAllByLabelText(
      "Hot Actual (bar)"
    ) as HTMLInputElement[];
    expect(coldInputs[0].value).toBe("1.44");
    expect(hotActualInputs[0].value).toBe("1.98");
    fireEvent.click(within(dialog).getByRole("button", { name: /Cancel/i }));

    // IdealGasTab measured cold pressure stays 1.44 until explicit next session start
    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.44");
    expect(getCornerCardColdText("Front Right")).toContain("1.44");

    // Explicit Start Next Session promotes planned 1.33 into measured cold pressure
    fireEvent.click(screen.getByRole("button", { name: /Trial Run Correction/i }));
    fireEvent.click(screen.getByRole("button", { name: /Start Next Session/i }));

    await waitFor(() => {
      const nextInputs = within(screen.getByText("FL").closest("tr")!).getAllByRole(
        "spinbutton"
      ) as HTMLInputElement[];
      expect(nextInputs[0].value).toBe("1.33");
      expect(screen.queryByTestId("planned-cold-fl")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.33");
  });

  it("3) Temperature compensation saves planned cold & ambient separately and promotes on Start Next Session", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({
        coldTempC: 25,
        hotTempC: 75,
        ambientTempC: 20,
        baseAmbientTempC: 20,
        targetAmbientTempC: 20,
        tempCompKFactor: 0.0065,
      }),
    });

    render(<App />);
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.44");
    });

    fireEvent.click(screen.getByRole("button", { name: /Ambient Temp Comp/i }));

    const baseInput = screen
      .getByText("Base Temp (°C)")
      .parentElement!.parentElement!.querySelector("input") as HTMLInputElement;
    const targetInput = screen
      .getByText("Target Temp (°C)")
      .parentElement!.parentElement!.querySelector("input") as HTMLInputElement;

    fireEvent.change(baseInput, { target: { value: "20" } });
    fireEvent.change(targetInput, { target: { value: "32" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply to Workbench/i }));

    await waitFor(() => {
      expect(screen.getByTestId("temp-planned-cold-fl")).toHaveTextContent("1.36 bar");
      expect(screen.getByText(/Planned Ambient: 32\.0 °C/)).toBeInTheDocument();
    });
    // Current session sidebar ambient & IdealGasTab measured cold remain unchanged
    expect(screen.getByText(/20° \/ 36°C/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.44");
    expect(getCornerCardColdText("Front Right")).toContain("1.44");

    // Promote via explicit Start Next Session
    fireEvent.click(screen.getByRole("button", { name: /Trial Run Correction/i }));
    fireEvent.click(screen.getByRole("button", { name: /Start Next Session/i }));

    await waitFor(() => {
      expect(screen.getByText(/32° \/ 36°C/)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.36");
    expect(getCornerCardColdText("Front Right")).toContain("1.36");
    expect(getCornerCardColdText("Rear Left")).toContain("1.36");
    expect(getCornerCardColdText("Rear Right")).toContain("1.36");
  });

  it("4) Direct COLD OLD edit in TrialCorrectionTab survives switching back to IdealGasTab", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({ coldTempC: 25, hotTempC: 75 }),
    });

    render(<App />);
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.44");
    });

    fireEvent.click(screen.getByRole("button", { name: /Trial Run Correction/i }));
    const flRow = screen.getByText("FL").closest("tr")!;
    const flInputs = within(flRow).getAllByRole("spinbutton") as HTMLInputElement[];

    fireEvent.change(flInputs[0], { target: { value: "1.50" } });
    expect(flInputs[0].value).toBe("1.50");

    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();

    expect(getCornerCardColdText("Front Left")).toContain("1.50");
    expect(getCornerCardColdText("Front Right")).toContain("1.44");
  });

  it("5) Tyre preset switch after ColdToHot resets calcDirection to HotToCold and computes new preset cold pressure", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({
        calcDirection: "ColdToHot",
        coldTempC: 25,
        hotTempC: 55,
        wheels: {
          fl: { coldBar: 1.26, hotTargetBar: 1.85, hotPredictedBar: 1.49, hotActualBar: 1.85, hotTempC: 55, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          fr: { coldBar: 1.31, hotTargetBar: 1.85, hotPredictedBar: 1.54, hotActualBar: 1.85, hotTempC: 55, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rl: { coldBar: 1.16, hotTargetBar: 1.85, hotPredictedBar: 1.38, hotActualBar: 1.85, hotTempC: 55, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rr: { coldBar: 1.24, hotTargetBar: 1.85, hotPredictedBar: 1.47, hotActualBar: 1.85, hotTempC: 55, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
        },
      }),
    });

    render(<App />);
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.26");
    });

    // Switch preset in TitleBar to kart_soft_slick (hotTargetBar = 0.82)
    // With coldTempC=25, hotTempC=55, atm=1.013: (0.82+1.013)*(298.15/328.15)-1.013 = 0.65 bar
    const presetSelect = screen.getByLabelText("Select Tyre Compound Preset") as HTMLSelectElement;
    fireEvent.change(presetSelect, { target: { value: "kart_soft_slick" } });

    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("0.65");
      expect(getCornerCardColdText("Front Right")).toContain("0.65");
      expect(getCornerCardColdText("Rear Left")).toContain("0.65");
      expect(getCornerCardColdText("Rear Right")).toContain("0.65");
    });

    expect(screen.getByRole("button", { name: /Hot → Cold Set/i })).toHaveClass("bg-qlf-accent");
  });

  it("6) Startup hydration with saved ColdToHot asymmetric pressures preserves all 4 exact cold pressures", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({
        calcDirection: "ColdToHot",
        coldTempC: 24,
        hotTempC: 85,
        wheels: {
          fl: { coldBar: 1.26, hotTargetBar: 1.8, hotPredictedBar: 1.73, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          fr: { coldBar: 1.31, hotTargetBar: 1.8, hotPredictedBar: 1.79, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rl: { coldBar: 1.16, hotTargetBar: 1.8, hotPredictedBar: 1.61, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rr: { coldBar: 1.24, hotTargetBar: 1.8, hotPredictedBar: 1.7, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
        },
      }),
    });

    render(<App />);
    await flushAsync();

    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.26");
      expect(getCornerCardColdText("Front Right")).toContain("1.31");
      expect(getCornerCardColdText("Rear Left")).toContain("1.16");
      expect(getCornerCardColdText("Rear Right")).toContain("1.24");
    });
  });

  it("7) Per-Wheel Hot Tyre Temp (IdealGasTab): computes distinct cold pressures and Mirror Axle copies hotTempC", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({
        calcDirection: "HotToCold",
        coldTempC: 25,
        hotTempC: 85,
        wheels: {
          fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
        },
      }),
    });

    render(<App />);
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.37");
    });

    // Set distinct per-wheel hot gas temps: FL=95, FR=85, RL=100, RR=80
    fireEvent.change(screen.getByLabelText("FL Hot Gas (°C)"), { target: { value: "95" } });
    fireEvent.click(getCornerCard("Rear Left"));
    fireEvent.change(screen.getByLabelText("RL Hot Gas (°C)"), { target: { value: "100" } });
    fireEvent.click(getCornerCard("Rear Right"));
    fireEvent.change(screen.getByLabelText("RR Hot Gas (°C)"), { target: { value: "80" } });

    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.31");
      expect(getCornerCardColdText("Front Right")).toContain("1.37");
      expect(getCornerCardColdText("Rear Left")).toContain("1.27");
      expect(getCornerCardColdText("Rear Right")).toContain("1.40");
    });

    expect(getCornerCard("Front Left")).toHaveTextContent("Hot 95°C");
    expect(getCornerCard("Front Right")).toHaveTextContent("Hot 85°C");
    expect(getCornerCard("Rear Left")).toHaveTextContent("Hot 100°C");
    expect(getCornerCard("Rear Right")).toHaveTextContent("Hot 80°C");

    // Verify RL < FL < FR < RR physically
    const rlVal = parseFloat(getCornerCardColdText("Rear Left"));
    const flVal = parseFloat(getCornerCardColdText("Front Left"));
    const frVal = parseFloat(getCornerCardColdText("Front Right"));
    const rrVal = parseFloat(getCornerCardColdText("Rear Right"));
    expect(rlVal).toBeLessThan(flVal);
    expect(flVal).toBeLessThan(frVal);
    expect(frVal).toBeLessThan(rrVal);

    // Select FL and click Mirror Axle -> copies FL hotTempC (95°C) to FR
    fireEvent.click(getCornerCard("Front Left"));
    fireEvent.click(screen.getByRole("button", { name: /Mirror Axle/i }));

    await waitFor(() => {
      expect(getCornerCard("Front Right")).toHaveTextContent("Hot 95°C");
      expect(getCornerCardColdText("Front Right")).toContain("1.31");
    });
  });

  it("8) Per-Wheel Empirical k Factor (TempCompTab -> IdealGasTab) computes per-corner compensation and preserves on write-back", async () => {
    setupInvokeMock({
      workbench: makeDefaultWorkbench({
        coldTempC: 25,
        hotTempC: 75,
        baseAmbientTempC: 20,
        targetAmbientTempC: 30,
        tempCompKFactor: 0.0065,
      }),
    });

    render(<App />);
    await waitFor(() => {
      expect(getCornerCardColdText("Front Left")).toContain("1.44");
    });

    fireEvent.click(screen.getByRole("button", { name: /Ambient Temp Comp/i }));

    fireEvent.change(screen.getByLabelText("FL k-Factor"), { target: { value: "0.0080" } });
    fireEvent.change(screen.getByLabelText("FR k-Factor"), { target: { value: "0.0060" } });
    fireEvent.change(screen.getByLabelText("RL k-Factor"), { target: { value: "0.0100" } });
    fireEvent.change(screen.getByLabelText("RR k-Factor"), { target: { value: "0.0050" } });

    await waitFor(() => {
      expect(screen.getByText("-0.08 bar")).toBeInTheDocument();
      expect(screen.getByText("-0.06 bar")).toBeInTheDocument();
      expect(screen.getByText("-0.10 bar")).toBeInTheDocument();
      expect(screen.getByText("-0.05 bar")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Apply to Workbench/i }));
    await waitFor(() => {
      expect(screen.getByTestId("temp-planned-cold-fl")).toHaveTextContent("1.36 bar");
      expect(screen.getByTestId("temp-planned-cold-fr")).toHaveTextContent("1.38 bar");
      expect(screen.getByTestId("temp-planned-cold-rl")).toHaveTextContent("1.34 bar");
      expect(screen.getByTestId("temp-planned-cold-rr")).toHaveTextContent("1.39 bar");
    });

    // Current session actuals stay 1.44 until explicit promotion
    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();
    expect(getCornerCardColdText("Front Left")).toContain("1.44");

    fireEvent.click(screen.getByRole("button", { name: /Trial Run Correction/i }));
    fireEvent.click(screen.getByRole("button", { name: /Start Next Session/i }));
    fireEvent.click(screen.getByRole("button", { name: /4-Corner Telemetry/i }));
    await flushAsync();

    expect(getCornerCardColdText("Front Left")).toContain("1.36");
    expect(getCornerCardColdText("Front Right")).toContain("1.38");
    expect(getCornerCardColdText("Rear Left")).toContain("1.34");
    expect(getCornerCardColdText("Rear Right")).toContain("1.39");
  });

  it("9) Legacy state migration hydration fills missing per-wheel hotTempC and kFactor without NaN", async () => {
    const legacyState = {
      locale: "en-US",
      presetId: "pirelli_gt3_dhf",
      atmPressureBar: 1.013,
      trackName: "Shanghai International Circuit",
      tyreSetCode: "SET-01",
      calcDirection: "HotToCold",
      ambientTempC: 25,
      trackTempC: 36,
      baseAmbientTempC: 20,
      targetAmbientTempC: 28,
      tempCompKFactor: 0.008,
      coldTempC: 25,
      hotTempC: 90,
      selectedWheel: "fl",
      wheels: {
        fl: { coldBar: 1.34, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, tempI: 88, tempM: 84, tempO: 80 },
        fr: { coldBar: 1.34, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, tempI: 88, tempM: 84, tempO: 80 },
        rl: { coldBar: 1.34, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, tempI: 88, tempM: 84, tempO: 80 },
        rr: { coldBar: 1.34, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, tempI: 88, tempM: 84, tempO: 80 },
      },
    } as unknown as WorkbenchState;

    setupInvokeMock({ workbench: legacyState });

    render(<App />);
    await flushAsync();

    await waitFor(() => {
      expect(getCornerCard("Front Left")).toHaveTextContent("Hot 90°C");
      expect(getCornerCard("Front Right")).toHaveTextContent("Hot 90°C");
      expect(getCornerCard("Rear Left")).toHaveTextContent("Hot 90°C");
      expect(getCornerCard("Rear Right")).toHaveTextContent("Hot 90°C");
      expect(getCornerCardColdText("Front Left")).toContain("1.34");
    });

    expect(document.body.textContent).not.toContain("NaN");

    fireEvent.click(screen.getByRole("button", { name: /Ambient Temp Comp/i }));
    expect((screen.getByLabelText("FL k-Factor") as HTMLInputElement).value).toBe("0.0080");
    expect((screen.getByLabelText("FR k-Factor") as HTMLInputElement).value).toBe("0.0080");
    expect((screen.getByLabelText("RL k-Factor") as HTMLInputElement).value).toBe("0.0080");
    expect((screen.getByLabelText("RR k-Factor") as HTMLInputElement).value).toBe("0.0080");
  });
});
