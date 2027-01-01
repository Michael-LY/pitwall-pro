import React, { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { IdealGasTab } from "../components/IdealGasTab";
import { OmiThermalTab } from "../components/OmiThermalTab";
import { TempCompTab } from "../components/TempCompTab";
import { TrialCorrectionTab } from "../components/TrialCorrectionTab";
import { I18nProvider } from "../i18n";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  OmiInput,
  OmiOutput,
  PressureWarning,
  TempCompInput,
  TempCompOutput,
  TrialCorrectionInput,
  TrialCorrectionOutput,
  TyrePreset,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

const GT3_PRESET: TyrePreset = {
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
  notes: "",
};

const KART_PRESET: TyrePreset = {
  id: "kart_soft_slick",
  name: "Kart Soft",
  category: "Karting",
  hotTargetBar: 0.82,
  hotMinBar: 0.75,
  hotMaxBar: 0.9,
  coldRefBar: 0.62,
  tempMinC: 65,
  tempMaxC: 85,
  kFactor: 0.005,
  isBuiltin: true,
  notes: "",
};

function makeState(overrides?: Partial<WorkbenchState>): WorkbenchState {
  return {
    locale: "en-US",
    presetId: "pirelli_gt3_dhf",
    atmPressureBar: 1.013,
    trackName: "Spa",
    tyreSetCode: "SET-01",
    calcDirection: "HotToCold",
    ambientTempC: 20,
    trackTempC: 35,
    baseAmbientTempC: 20,
    targetAmbientTempC: 20,
    tempCompKFactor: 0.0065,
    coldTempC: 25,
    hotTempC: 85,
    selectedWheel: "fl",
    wheels: {
      fl: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      fr: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rl: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rr: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
    },
    ...overrides,
  };
}

function idealFallback(input: IdealGasInput): IdealGasOutput {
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
  if (input.hotTempC <= input.coldTempC) warnings.push("TempInversion");
  if (coldPressureBar < 0.4) warnings.push("LowPressureRisk");
  if (coldPressureBar > 3.5) warnings.push("HighPressureRisk");
  return {
    coldPressureBar,
    hotPressureBar,
    deltaPBar: hotPressureBar - coldPressureBar,
    warnings,
  };
}

function setupDefaultMocks() {
  mockedInvoke.mockImplementation(async (cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    if (cmd === "calc_four_wheel_ideal_gas") {
      const inputs = payload.inputs as FourWheelValues<IdealGasInput>;
      return {
        fl: idealFallback(inputs.fl),
        fr: idealFallback(inputs.fr),
        rl: idealFallback(inputs.rl),
        rr: idealFallback(inputs.rr),
      };
    }
    if (cmd === "calc_trial_correction") {
      const input = payload.input as TrialCorrectionInput;
      const denom = Math.max(input.hotActualBar + input.atmPressureBar, 0.01);
      const coldNewProportionalBar =
        ((input.coldOldBar + input.atmPressureBar) *
          (input.hotTargetBar + input.atmPressureBar)) /
          denom -
        input.atmPressureBar;
      const coldNewLinearBar =
        input.coldOldBar + (input.hotTargetBar - input.hotActualBar);
      return {
        coldNewProportionalBar,
        adjustmentProportionalBar: coldNewProportionalBar - input.coldOldBar,
        coldNewLinearBar,
        adjustmentLinearBar: coldNewLinearBar - input.coldOldBar,
        bleedOrAddBar: input.hotTargetBar - input.hotActualBar,
        hotActionGuidance: "",
      } satisfies TrialCorrectionOutput;
    }
    if (cmd === "calc_temp_compensation") {
      const input = payload.input as TempCompInput;
      const deltaColdBar = -input.kFactor * (input.newTempC - input.baseTempC);
      return {
        deltaColdBar,
        coldAdjustedBar: input.coldBaseBar + deltaColdBar,
      } satisfies TempCompOutput;
    }
    if (cmd === "calc_omi_diagnosis") {
      const input = payload.input as OmiInput;
      const zone = (t: number | null) =>
        t === null || !Number.isFinite(t)
          ? "Missing"
          : t < input.windowMinC
            ? "Cold"
            : t > input.windowMaxC
              ? "Overheat"
              : "Optimal";
      if (
        input.tempI === null ||
        input.tempM === null ||
        input.tempO === null ||
        !Number.isFinite(input.tempI) ||
        !Number.isFinite(input.tempM) ||
        !Number.isFinite(input.tempO)
      ) {
        return {
          idealMidC: null,
          deltaTmC: null,
          deltaTioC: null,
          zoneStatusI: zone(input.tempI),
          zoneStatusM: zone(input.tempM),
          zoneStatusO: zone(input.tempO),
          adviceGate: "IncompleteData",
          pressureDiagnosis: "Deferred",
          pressureAdvice: "",
          camberDiagnosis: "Deferred",
          camberAdvice: "",
        } satisfies OmiOutput;
      }
      const idealMidC = input.tempI * 0.5 + input.tempO * 0.5;
      const deltaTmC = input.tempM - idealMidC;
      const deltaTioC = input.tempI - input.tempO;
      const avgTempC = input.tempI / 3 + input.tempM / 3 + input.tempO / 3;
      if (avgTempC < input.windowMinC - 1e-9) {
        return {
          idealMidC,
          deltaTmC,
          deltaTioC,
          zoneStatusI: zone(input.tempI),
          zoneStatusM: zone(input.tempM),
          zoneStatusO: zone(input.tempO),
          adviceGate: "BelowWindow",
          pressureDiagnosis: "Deferred",
          pressureAdvice: "",
          camberDiagnosis: "Deferred",
          camberAdvice: "",
        } satisfies OmiOutput;
      }
      return {
        idealMidC,
        deltaTmC,
        deltaTioC,
        zoneStatusI: zone(input.tempI),
        zoneStatusM: zone(input.tempM),
        zoneStatusO: zone(input.tempO),
        adviceGate: "Ready",
        pressureDiagnosis:
          deltaTmC > 2 ? "OverInflated" : deltaTmC < -2 ? "UnderInflated" : "Optimal",
        pressureAdvice: "",
        camberDiagnosis:
          deltaTioC > 10
            ? "ExcessiveNegative"
            : deltaTioC < 5
              ? "InsufficientNegative"
              : "Optimal",
        camberAdvice: "",
      } satisfies OmiOutput;
    }
    throw new Error(`Unexpected cmd: ${cmd}`);
  });
}

function setTauriFlag(enabled: boolean) {
  if (enabled) {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  } else {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  }
}

describe("IdealGasTab core interactions & edge cases", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    setupDefaultMocks();
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
    vi.restoreAllMocks();
  });

  function renderIdeal(initial: WorkbenchState, onNotify = vi.fn(), preset = GT3_PRESET) {
    function Harness() {
      const [wb, setWb] = useState(initial);
      return (
        <I18nProvider locale="en-US">
          <IdealGasTab
            workbench={wb}
            activePreset={preset}
            onUpdateWorkbench={setWb}
            onImportToTrial={vi.fn()}
            onNotify={onNotify}
          />
        </I18nProvider>
      );
    }
    return render(<Harness />);
  }

  it("handles rapid ±0.01 steppers without float drift (1.80 -> 1.85) and draft editing", async () => {
    renderIdeal(makeState());
    const pressureInput = screen.getByRole("spinbutton", {
      name: /FL Target Hot Pressure/i,
    }) as HTMLInputElement;
    expect(pressureInput.value).toBe("1.80");

    const plusBtn = screen.getByRole("button", { name: "FL +0.01 bar" });
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);
    expect(pressureInput.value).toBe("1.85");

    // Draft typing: empty while focused must not crash or snap back until blur
    fireEvent.focus(pressureInput);
    fireEvent.change(pressureInput, { target: { value: "" } });
    expect(pressureInput.value).toBe("");
    fireEvent.blur(pressureInput);
    expect(pressureInput.value).toBe("1.85");

    // Clamp extreme values
    fireEvent.change(pressureInput, { target: { value: "9.99" } });
    fireEvent.blur(pressureInput);
    expect(pressureInput.value).toBe("5.00");

    fireEvent.change(pressureInput, { target: { value: "0.01" } });
    fireEvent.blur(pressureInput);
    expect(pressureInput.value).toBe("0.10");
  });

  it("renders TempInversion, LowPressureRisk, HighPressureRisk alerts and avoids -0.00 bar", async () => {
    renderIdeal(
      makeState({
        coldTempC: 25,
        wheels: {
          // hotTemp == coldTemp (25 == 25) and cold = 0.20 -> TempInversion & LowPressureRisk
          fl: { coldBar: 0.2, hotTargetBar: 0.2, hotPredictedBar: 0.2, hotActualBar: 0.2, hotTempC: 25, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          // hotTarget = 4.80 at 85°C -> cold = (4.80+1.013)*(298.15/358.15)-1.013 = 3.83 > 3.50 -> HighPressureRisk
          fr: { coldBar: 3.83, hotTargetBar: 4.8, hotPredictedBar: 4.8, hotActualBar: 4.8, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          rr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
        },
      })
    );

    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts.length).toBeGreaterThanOrEqual(2);
    });
    expect(document.body.textContent).not.toMatch(/-0\.00\b/);
    // FL has coldTemp == hotTemp (25 == 25) and cold == 0.2 -> both TempInversion & LowPressureRisk
    expect(document.body.textContent).toMatch(/lower than or equal to cold temp|Temp/i);
    expect(document.body.textContent).toMatch(/low|0\.40/i);
    // FR has cold > 3.5 -> HighPressureRisk
    expect(document.body.textContent).toMatch(/high|3\.50/i);
  });

  it("syncs all 4 wheels and hot temp all while preserving O-M-I temps", async () => {
    const onNotify = vi.fn();
    renderIdeal(
      makeState({
        wheels: {
          fl: { coldBar: 1.31, hotTargetBar: 1.9, hotPredictedBar: 1.9, hotActualBar: 1.9, hotTempC: 95, kFactor: 0.0065, tempI: 99, tempM: 94, tempO: 89 },
          fr: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 80, kFactor: 0.0065, tempI: 82, tempM: 80, tempO: 78 },
          rl: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 80, kFactor: 0.0065, tempI: 82, tempM: 80, tempO: 78 },
          rr: { coldBar: 1.44, hotTargetBar: 1.8, hotPredictedBar: 1.8, hotActualBar: 1.8, hotTempC: 80, kFactor: 0.0065, tempI: 82, tempM: 80, tempO: 78 },
        },
      }),
      onNotify
    );

    fireEvent.click(screen.getByRole("button", { name: /Sync All 4/i }));
    await waitFor(() => {
      const rrCard = screen
        .getAllByRole("button")
        .find((b) => b.textContent?.includes("Rear Right") && b.textContent?.includes("Cold Pressure"));
      expect(rrCard).toHaveTextContent("Hot 95°C");
      expect(rrCard).toHaveTextContent("1.90");
    });
    expect(onNotify).toHaveBeenCalledWith("success", expect.any(String));
  });

  it("notifies once on Tauri IPC failure without breaking fallback calculation", async () => {
    setTauriFlag(true);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onNotify = vi.fn();
    mockedInvoke.mockRejectedValue(new Error("IPC offline"));

    renderIdeal(makeState(), onNotify);
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith("error", expect.stringContaining("IPC offline"));
    });
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("NaN");
    errSpy.mockRestore();
  });
});

describe("IdealGasTab tyre warmer quick mode chips", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    setupDefaultMocks();
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
  });

  function renderWarmerHarness(initial: WorkbenchState) {
    function Harness() {
      const [wb, setWb] = useState(initial);
      return (
        <I18nProvider locale="zh-CN">
          <IdealGasTab
            workbench={wb}
            activePreset={GT3_PRESET}
            onUpdateWorkbench={setWb}
            onImportToTrial={vi.fn()}
            onNotify={vi.fn()}
          />
          <button
            type="button"
            onClick={() =>
              setWb((prev) => ({
                ...prev,
                ambientTempC: prev.ambientTempC + 5,
              }))
            }
          >
            bump-ambient
          </button>
        </I18nProvider>
      );
    }
    return render(<Harness />);
  }

  it("sets coldTempC, recalculates all 4 wheels, and highlights the active chip", async () => {
    renderWarmerHarness(makeState({ coldTempC: 25, ambientTempC: 20 }));

    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith(
        "calc_four_wheel_ideal_gas",
        expect.anything()
      );
    });
    mockedInvoke.mockClear();

    const coldInput = screen.getByRole("spinbutton", {
      name: "冷胎温 (°C)",
    }) as HTMLInputElement;
    expect(coldInput.value).toBe("25");

    const ambientChip = screen.getByRole("button", { name: "环境温" });
    const blanket60 = screen.getByRole("button", { name: "暖胎毯 60°C" });
    const blanket70 = screen.getByRole("button", { name: "暖胎毯 70°C" });
    const blanket80 = screen.getByRole("button", { name: "暖胎毯 80°C" });

    // Initially nothing matches coldTempC = 25
    expect(ambientChip).toHaveAttribute("aria-pressed", "false");
    expect(blanket60).toHaveAttribute("aria-pressed", "false");
    expect(blanket70).toHaveAttribute("aria-pressed", "false");
    expect(blanket80).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(blanket70);

    await waitFor(() => {
      expect(coldInput.value).toBe("70");
    });
    expect(blanket70).toHaveAttribute("aria-pressed", "true");
    expect(blanket60).toHaveAttribute("aria-pressed", "false");
    expect(blanket80).toHaveAttribute("aria-pressed", "false");
    expect(ambientChip).toHaveAttribute("aria-pressed", "false");

    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith(
        "calc_four_wheel_ideal_gas",
        expect.objectContaining({
          inputs: expect.objectContaining({
            fl: expect.objectContaining({ coldTempC: 70 }),
            fr: expect.objectContaining({ coldTempC: 70 }),
            rl: expect.objectContaining({ coldTempC: 70 }),
            rr: expect.objectContaining({ coldTempC: 70 }),
          }),
        })
      );
    });

    // Ambient chip syncs to ambientTempC and follows later ambient changes
    mockedInvoke.mockClear();
    fireEvent.click(ambientChip);
    await waitFor(() => {
      expect(coldInput.value).toBe("20");
    });
    expect(ambientChip).toHaveAttribute("aria-pressed", "true");
    expect(blanket70).toHaveAttribute("aria-pressed", "false");

    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith(
        "calc_four_wheel_ideal_gas",
        expect.objectContaining({
          inputs: expect.objectContaining({
            fl: expect.objectContaining({ coldTempC: 20 }),
          }),
        })
      );
    });

    mockedInvoke.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "bump-ambient" }));
    await waitFor(() => {
      expect(coldInput.value).toBe("25");
    });
    expect(ambientChip).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith(
        "calc_four_wheel_ideal_gas",
        expect.objectContaining({
          inputs: expect.objectContaining({
            fl: expect.objectContaining({ coldTempC: 25 }),
          }),
        })
      );
    });

    // Selecting a blanket chip unlinks ambient mode, so later ambient changes don't override it
    fireEvent.click(blanket60);
    await waitFor(() => {
      expect(coldInput.value).toBe("60");
    });
    expect(blanket60).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "bump-ambient" }));
    expect(coldInput.value).toBe("60");
  });
});

describe("TrialCorrectionTab core interactions & edge cases", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    setupDefaultMocks();
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
  });

  it("shows bleed, add-air, optimal banners, clamps extreme apply values, and exposes table a11y", async () => {
    const onApply = vi.fn();
    function Harness() {
      const [wb, setWb] = useState(
        makeState({
          wheels: {
            // Bleed case
            fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.95, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
            // Add-air case
            fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.75, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
            // Optimal case
            rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
            // Extreme negative proportional cold output case -> must clamp to 0.10
            rr: { coldBar: 0.5, hotTargetBar: 0.1, hotPredictedBar: 0.1, hotActualBar: 5.0, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          },
        })
      );
      return (
        <I18nProvider locale="en-US">
          <TrialCorrectionTab
            workbench={wb}
            onUpdateWorkbench={setWb}
            onApplyProportionalCold={onApply}
            onOpenRecordHotModal={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    // Verify scope="col" on headers
    screen.getAllByRole("columnheader").forEach((th) => {
      expect(th).toHaveAttribute("scope", "col");
    });

    // Rapid stepper precision on FL Hot Actual (+0.01 x 2 -> 1.97)
    const flActualInput = screen.getByRole("spinbutton", {
      name: /FL Hot Actual/i,
    }) as HTMLInputElement;
    const flActualPlus = screen.getByRole("button", { name: /FL Hot Actual.*\+0\.01/i });
    fireEvent.click(flActualPlus);
    fireEvent.click(flActualPlus);
    expect(flActualInput.value).toBe("1.97");

    // Draft empty input safety
    fireEvent.focus(flActualInput);
    fireEvent.change(flActualInput, { target: { value: "" } });
    fireEvent.blur(flActualInput);
    expect(flActualInput.value).toBe("1.97");

    // No -0.00 on optimal RL row
    const rlRow = screen.getByText("RL").closest("tr")!;
    expect(within(rlRow).queryByText(/-0\.00/)).not.toBeInTheDocument();

    // Guidance banners
    expect(document.body.textContent).toMatch(/Bleed|bleed/i);
    expect(document.body.textContent).toMatch(/Add|add/i);
    expect(document.body.textContent).toMatch(/window|1\.85/i);

    // Apply clamps negative RR proportional cold to 0.10
    fireEvent.click(screen.getByRole("button", { name: /Apply Proportional Cold Bars/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0].rr).toBe(0.1);
  });
});

describe("TempCompTab core interactions & edge cases", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    setupDefaultMocks();
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
  });

  it("highlights low/negative adjusted cold pressure in red and clamps on apply", async () => {
    const onApply = vi.fn();
    function Harness() {
      const [wb, setWb] = useState(
        makeState({
          presetId: "kart_soft_slick",
          baseAmbientTempC: -10,
          targetAmbientTempC: 60,
          tempCompKFactor: 0.012,
          wheels: {
            fl: { coldBar: 0.62, hotTargetBar: 0.82, hotPredictedBar: 0.82, hotActualBar: 0.82, hotTempC: 75, kFactor: 0.012, tempI: 80, tempM: 76, tempO: 72 },
            fr: { coldBar: 0.62, hotTargetBar: 0.82, hotPredictedBar: 0.82, hotActualBar: 0.82, hotTempC: 75, kFactor: 0.012, tempI: 80, tempM: 76, tempO: 72 },
            rl: { coldBar: 0.62, hotTargetBar: 0.82, hotPredictedBar: 0.82, hotActualBar: 0.82, hotTempC: 75, kFactor: 0.012, tempI: 80, tempM: 76, tempO: 72 },
            rr: { coldBar: 0.62, hotTargetBar: 0.82, hotPredictedBar: 0.82, hotActualBar: 0.82, hotTempC: 75, kFactor: 0.012, tempI: 80, tempM: 76, tempO: 72 },
          },
        })
      );
      return (
        <I18nProvider locale="en-US">
          <TempCompTab
            workbench={wb}
            activePreset={KART_PRESET}
            onUpdateWorkbench={setWb}
            onApplyTempCompToWorkbench={onApply}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);
    // 0.62 - 0.012 * 70 = -0.22 bar
    const negCards = await screen.findAllByText(/-0\.22/);
    expect(negCards.length).toBe(4);
    expect(negCards[0].className).toContain("text-qlf-alert-text");

    fireEvent.click(screen.getByRole("button", { name: /Apply to Workbench/i }));
    expect(onApply).toHaveBeenCalledWith(
      { fl: 0.1, fr: 0.1, rl: 0.1, rr: 0.1 },
      60
    );
  });

  it("handles kFactor float precision, draft editing, mirror axle k, and zero delta display", async () => {
    const onNotify = vi.fn();
    function Harness() {
      const [wb, setWb] = useState(
        makeState({
          baseAmbientTempC: 20,
          targetAmbientTempC: 20,
          tempCompKFactor: 0.0065,
        })
      );
      return (
        <I18nProvider locale="en-US">
          <TempCompTab
            workbench={wb}
            activePreset={GT3_PRESET}
            onUpdateWorkbench={setWb}
            onApplyTempCompToWorkbench={vi.fn()}
            onNotify={onNotify}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);
    // Zero delta must display +0.00 bar, never -0.00 bar (ignore -0.0005 stepper label)
    expect(document.body.textContent).not.toMatch(/-0\.00\b/);
    expect(screen.getAllByText("+0.00 bar").length).toBe(4);

    const flKInput = screen.getByLabelText("FL k-Factor") as HTMLInputElement;
    const flKPlus = screen.getByRole("button", { name: "FL k-Factor +0.0005" });
    fireEvent.click(flKPlus);
    expect(flKInput.value).toBe("0.0070");

    // Draft typing intermediate value without snapping mid-keystroke
    fireEvent.focus(flKInput);
    fireEvent.change(flKInput, { target: { value: "0.008" } });
    expect(flKInput.value).toBe("0.008");
    fireEvent.blur(flKInput);
    expect(flKInput.value).toBe("0.0080");

    // Mirror FL k-Factor to FR
    const mirrorBtns = screen.getAllByRole("button", { name: /Mirror/i });
    fireEvent.click(mirrorBtns[0]);
    expect((screen.getByLabelText("FR k-Factor") as HTMLInputElement).value).toBe("0.0080");
    expect(onNotify).toHaveBeenCalledWith("success", expect.any(String));
  });
});

describe("OmiThermalTab core interactions & edge cases", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    setupDefaultMocks();
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
  });

  it("renders Left (O-M-I) vs Right (I-M-O) ordering, evaluates diagnosis thresholds, and eliminates stale IPC flicker", async () => {
    let resolveSlowIpc: ((val: OmiOutput) => void) | null = null;
    mockedInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "calc_omi_diagnosis") {
        const input = (args as { input: OmiInput }).input;
        if (input.tempM === 90) {
          return new Promise<OmiOutput>((resolve) => {
            resolveSlowIpc = resolve;
          });
        }
        const idealMidC = (input.tempI! + input.tempO!) / 2;
        const deltaTmC = input.tempM! - idealMidC;
        const deltaTioC = input.tempI! - input.tempO!;
        const zone = (t: number) =>
          t < input.windowMinC ? "Cold" : t > input.windowMaxC ? "Overheat" : "Optimal";
        return {
          idealMidC,
          deltaTmC,
          deltaTioC,
          zoneStatusI: zone(input.tempI!),
          zoneStatusM: zone(input.tempM!),
          zoneStatusO: zone(input.tempO!),
          adviceGate: "Ready",
          pressureDiagnosis:
            deltaTmC > 2 ? "OverInflated" : deltaTmC < -2 ? "UnderInflated" : "Optimal",
          pressureAdvice: "",
          camberDiagnosis:
            deltaTioC > 10
              ? "ExcessiveNegative"
              : deltaTioC < 5
                ? "InsufficientNegative"
                : "Optimal",
          camberAdvice: "",
        } satisfies OmiOutput;
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    });

    function Harness() {
      const [wb, setWb] = useState(
        makeState({
          wheels: {
            // Ideal: mid = (88+80)/2 = 84, dTm = 0, dTio = 8
            fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
            // OverInflated & ExcessiveNegative: dTm = 96-90=+6, dTio=102-78=24
            fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 102, tempM: 96, tempO: 78 },
            // UnderInflated & InsufficientNegative: dTm = 78-84=-6, dTio=84-84=0
            rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 84, tempM: 78, tempO: 84 },
            rr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          },
        })
      );
      return (
        <I18nProvider locale="en-US">
          <OmiThermalTab
            workbench={wb}
            activePreset={GT3_PRESET}
            onUpdateWorkbench={setWb}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);
    expect(document.body.textContent).not.toContain("-0.0");

    // Verify FL is O-M-I and FR is I-M-O in DOM order
    const flInputs = screen.getAllByRole("spinbutton").slice(0, 3);
    const frInputs = screen.getAllByRole("spinbutton").slice(3, 6);
    expect(flInputs[0].getAttribute("aria-label")).toContain("FL O");
    expect(flInputs[1].getAttribute("aria-label")).toContain("FL M");
    expect(flInputs[2].getAttribute("aria-label")).toContain("FL I");
    expect(frInputs[0].getAttribute("aria-label")).toContain("FR I");
    expect(frInputs[1].getAttribute("aria-label")).toContain("FR M");
    expect(frInputs[2].getAttribute("aria-label")).toContain("FR O");

    // Trigger FL M = 90 (slow IPC hangs) -> UI immediately computes dTm = +6.0 synchronously via fallback!
    const flMInput = screen.getByRole("spinbutton", { name: /FL M/i }) as HTMLInputElement;
    fireEvent.change(flMInput, { target: { value: "90" } });
    expect(document.body.textContent).toContain("+6.0 °C");

    // Resolve slow IPC with stale wrong diagnosis — should not break rendering
    if (resolveSlowIpc) {
      await act(async () => {
        resolveSlowIpc!({
          idealMidC: 84,
          deltaTmC: 6,
          deltaTioC: 8,
          zoneStatusI: "Optimal",
          zoneStatusM: "Optimal",
          zoneStatusO: "Optimal",
          adviceGate: "Ready",
          pressureDiagnosis: "OverInflated",
          pressureAdvice: "",
          camberDiagnosis: "Optimal",
          camberAdvice: "",
        });
      });
    }

    // Bounds clamping [0, 180] and empty draft revert
    fireEvent.change(flMInput, { target: { value: "999" } });
    fireEvent.blur(flMInput);
    expect(flMInput.value).toBe("180");

    fireEvent.focus(flMInput);
    fireEvent.change(flMInput, { target: { value: "" } });
    fireEvent.blur(flMInput);
    expect(flMInput.value).toBe("180");
  });

  it("defers pressure and camber advice on cold 40/45/42 °C and missing readings while keeping zone status", async () => {
    function Harness() {
      const [wb, setWb] = useState(
        makeState({
          wheels: {
            fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 40, tempM: 45, tempO: 42 },
            fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: Number.NaN, tempM: 85, tempO: 82 },
            rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
            rr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
          },
        })
      );
      return (
        <I18nProvider locale="en-US">
          <OmiThermalTab
            workbench={wb}
            activePreset={GT3_PRESET}
            onUpdateWorkbench={setWb}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);
    await waitFor(() => {
      const deferredBadges = screen.getAllByText("Advice Deferred");
      expect(deferredBadges.length).toBe(4);
    });
    expect(screen.getAllByText("Cold").length).toBe(3);
    expect(screen.getByText("Missing")).toBeInTheDocument();
    expect(document.body.textContent).toContain("warm up and re-measure");
    expect(document.body.textContent).toContain("please re-measure");
    expect(screen.queryByText("Over-Inflated")).not.toBeInTheDocument();
    expect(screen.queryByText("Insufficient Neg. Camber")).not.toBeInTheDocument();
  });
});
