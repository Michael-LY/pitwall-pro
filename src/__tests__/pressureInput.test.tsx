import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { saveMeasurementLog, upsertCustomTyrePreset } from "../api/tauri";
import { IdealGasTab } from "../components/IdealGasTab";
import { PresetManagerModal } from "../components/PresetManagerModal";
import { RecordLogModal } from "../components/RecordLogModal";
import { TirePressureInput } from "../components/TirePressureInput";
import { TrialCorrectionTab } from "../components/TrialCorrectionTab";
import { I18nProvider } from "../i18n";
import { parseTirePressureBar } from "../utils/pressureInput";
import type {
  FourWheelValues,
  IdealGasInput,
  MeasurementLog,
  TrialCorrectionInput,
  TyrePreset,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  isTauriRuntime: vi.fn(() => false),
  calcFourWheelIdealGas: vi.fn(async (inputs: FourWheelValues<IdealGasInput>) => {
    const calc = (input: IdealGasInput) => ({
      coldPressureBar: input.inputPressureBar,
      hotPressureBar: input.inputPressureBar,
      deltaPBar: 0,
      warnings: [],
    });
    return {
      fl: calc(inputs.fl),
      fr: calc(inputs.fr),
      rl: calc(inputs.rl),
      rr: calc(inputs.rr),
    };
  }),
  calcTrialCorrection: vi.fn(async (input: TrialCorrectionInput) => ({
    coldNewProportionalBar: input.coldOldBar,
    adjustmentProportionalBar: 0,
    coldNewLinearBar: input.coldOldBar,
    adjustmentLinearBar: 0,
    bleedOrAddBar: input.hotTargetBar - input.hotActualBar,
    hotActionGuidance: "",
  })),
  saveMeasurementLog: vi.fn(),
  upsertCustomTyrePreset: vi.fn(),
  deleteCustomTyrePreset: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedSaveLog = vi.mocked(saveMeasurementLog);
const mockedUpsertPreset = vi.mocked(upsertCustomTyrePreset);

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

function makeState(): WorkbenchState {
  return {
    locale: "en-US",
    presetId: GT3_PRESET.id,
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
      fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
    },
  };
}

describe("parseTirePressureBar", () => {
  it("parses decimal bar inputs unchanged", () => {
    expect(parseTirePressureBar("1.30")).toBe(1.3);
    expect(parseTirePressureBar("1.8")).toBe(1.8);
    expect(parseTirePressureBar("0.82")).toBe(0.82);
    expect(parseTirePressureBar("0.20")).toBe(0.2);
    expect(parseTirePressureBar("0.01")).toBe(0.01);
    expect(parseTirePressureBar("9.99")).toBe(9.99);
    expect(parseTirePressureBar(".85")).toBe(0.85);
    expect(parseTirePressureBar("1.")).toBe(1);
    expect(parseTirePressureBar("1.305")).toBe(1.305);
  });

  it("converts omitted-decimal shorthand integers to bar", () => {
    expect(parseTirePressureBar("130")).toBe(1.3);
    expect(parseTirePressureBar("180")).toBe(1.8);
    expect(parseTirePressureBar("185")).toBe(1.85);
    expect(parseTirePressureBar("144")).toBe(1.44);
    expect(parseTirePressureBar("208")).toBe(2.08);
    expect(parseTirePressureBar("85")).toBe(0.85);
    expect(parseTirePressureBar("62")).toBe(0.62);
    expect(parseTirePressureBar("10")).toBe(0.1);
    expect(parseTirePressureBar("085")).toBe(0.85);
    expect(parseTirePressureBar("05")).toBe(0.05);
    expect(parseTirePressureBar("01")).toBe(0.01);
    expect(parseTirePressureBar("500")).toBe(5);
    expect(parseTirePressureBar("1500")).toBe(15);
    expect(parseTirePressureBar(" 130 ")).toBe(1.3);
  });

  it("keeps single-digit bar integers unchanged and handles empty/invalid/negative inputs", () => {
    expect(parseTirePressureBar("0")).toBe(0);
    expect(parseTirePressureBar("1")).toBe(1);
    expect(parseTirePressureBar("2")).toBe(2);
    expect(parseTirePressureBar("5")).toBe(5);
    expect(parseTirePressureBar("9")).toBe(9);
    expect(parseTirePressureBar("")).toBeNaN();
    expect(parseTirePressureBar("   ")).toBeNaN();
    expect(parseTirePressureBar("abc")).toBeNaN();
    expect(parseTirePressureBar("-1")).toBe(-1);
    expect(parseTirePressureBar("-130")).toBe(-130);
    expect(parseTirePressureBar("1e2")).toBe(100);
  });
});

describe("TirePressureInput component", () => {
  it("converts shorthand on change and formats to 2 decimals on Enter/blur", () => {
    const onCommit = vi.fn();
    function Harness() {
      const [val, setVal] = useState<number | null>(1.44);
      return (
        <TirePressureInput
          ariaLabel="Pressure"
          value={val}
          className=""
          onCommit={(next) => {
            onCommit(next);
            setVal(next);
          }}
        />
      );
    }

    render(<Harness />);
    const input = screen.getByRole("spinbutton", { name: "Pressure" }) as HTMLInputElement;
    expect(input.value).toBe("1.44");

    input.focus();
    fireEvent.change(input, { target: { value: "130" } });
    expect(onCommit).toHaveBeenLastCalledWith(1.3);
    expect(input.value).toBe("130");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("1.30");

    // Empty draft reverts when allowEmpty is false
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(input.value).toBe("1.30");
  });

  it("supports allowEmpty mode for nullable/validated inputs", () => {
    const onCommit = vi.fn();
    function Harness() {
      const [val, setVal] = useState<number | null>(1.8);
      return (
        <TirePressureInput
          ariaLabel="Nullable Pressure"
          value={val}
          allowEmpty
          className=""
          onCommit={(next) => {
            onCommit(next);
            setVal(Number.isNaN(next) ? null : next);
          }}
        />
      );
    }

    render(<Harness />);
    const input = screen.getByRole("spinbutton", { name: "Nullable Pressure" }) as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(Number.NaN);
    expect(input.value).toBe("");
  });
});

describe("Shorthand tire pressure input integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedInvoke.mockResolvedValue(undefined);
    mockedSaveLog.mockImplementation(async (log) => ({ id: 1, ...log }) as MeasurementLog);
    mockedUpsertPreset.mockResolvedValue([GT3_PRESET]);
  });

  it("converts shorthand inputs in IdealGasTab and TrialCorrectionTab", async () => {
    function Harness() {
      const [wb, setWb] = useState(makeState());
      return (
        <I18nProvider locale="en-US">
          <IdealGasTab
            workbench={wb}
            activePreset={GT3_PRESET}
            onUpdateWorkbench={setWb}
            onImportToTrial={vi.fn()}
            onNotify={vi.fn()}
          />
          <TrialCorrectionTab
            workbench={wb}
            onUpdateWorkbench={setWb}
            onApplyProportionalCold={vi.fn()}
            onOpenRecordHotModal={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    const idealInput = screen.getByRole("spinbutton", {
      name: /FL Target Hot Pressure/i,
    }) as HTMLInputElement;
    fireEvent.focus(idealInput);
    fireEvent.change(idealInput, { target: { value: "130" } });
    fireEvent.blur(idealInput);
    expect(idealInput.value).toBe("1.30");

    const flRow = within(screen.getByRole("table")).getByText("FL").closest("tr")!;
    const trialInputs = within(flRow).getAllByRole("spinbutton") as HTMLInputElement[];
    fireEvent.focus(trialInputs[2]);
    fireEvent.change(trialInputs[2], { target: { value: "180" } });
    fireEvent.blur(trialInputs[2]);
    expect(trialInputs[2].value).toBe("1.80");

    // Decimal mode still works unchanged
    fireEvent.focus(trialInputs[2]);
    fireEvent.change(trialInputs[2], { target: { value: "1.92" } });
    fireEvent.blur(trialInputs[2]);
    expect(trialInputs[2].value).toBe("1.92");
  });

  it("auto-focuses and selects the pressure input when clicking a corner card or chassis wheel", async () => {
    function Harness() {
      const [wb, setWb] = useState(makeState());
      return (
        <I18nProvider locale="en-US">
          <IdealGasTab
            workbench={wb}
            activePreset={GT3_PRESET}
            onUpdateWorkbench={setWb}
            onImportToTrial={vi.fn()}
            onNotify={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);

    // Click RR corner card -> focuses RR pressure input
    const rrCard = screen
      .getAllByRole("button")
      .find((b) => b.textContent?.includes("Rear Right") && b.textContent?.includes("Cold Pressure"))!;
    fireEvent.click(rrCard);
    const rrInput = screen.getByRole("spinbutton", {
      name: /RR Target Hot Pressure/i,
    }) as HTMLInputElement;
    expect(document.activeElement).toBe(rrInput);

    // Replace with shorthand 130 while focused, then click FL wheel on chassis SVG
    fireEvent.change(rrInput, { target: { value: "130" } });
    const flSvgWheel = screen.getByRole("button", { name: /^FL - Front Left/i });
    fireEvent.click(flSvgWheel);

    const flInput = screen.getByRole("spinbutton", {
      name: /FL Target Hot Pressure/i,
    }) as HTMLInputElement;
    expect(document.activeElement).toBe(flInput);
    expect(flInput.value).toBe("1.85");
    expect(rrCard).toHaveTextContent("1.30");

    // Directly type 140 into the newly focused FL input
    fireEvent.change(flInput, { target: { value: "140" } });
    act(() => {
      flInput.blur();
    });
    expect(flInput.value).toBe("1.40");

    // Clicking the already-selected FL wheel again refocuses and selects the input
    expect(document.activeElement).not.toBe(flInput);
    const selectSpy = vi.spyOn(flInput, "select");
    fireEvent.click(flSvgWheel);
    expect(document.activeElement).toBe(flInput);
    expect(selectSpy).toHaveBeenCalledTimes(1);
  });

  it("converts tire pressure shorthand in RecordLogModal while keeping P_atm literal and nullable hotActual", async () => {
    const onNotify = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <RecordLogModal
          isOpen
          initialStage="HOT_PIT_IN"
          workbench={makeState()}
          activePreset={GT3_PRESET}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    const coldInputs = screen.getAllByLabelText("Cold (bar)") as HTMLInputElement[];
    const hotTargetInputs = screen.getAllByLabelText("Hot Target (bar)") as HTMLInputElement[];
    const hotActualInputs = screen.getAllByLabelText("Hot Actual (bar)") as HTMLInputElement[];

    fireEvent.focus(coldInputs[0]);
    fireEvent.change(coldInputs[0], { target: { value: "130" } });
    fireEvent.blur(coldInputs[0]);
    expect(coldInputs[0].value).toBe("1.30");

    fireEvent.focus(hotTargetInputs[0]);
    fireEvent.change(hotTargetInputs[0], { target: { value: "180" } });
    fireEvent.blur(hotTargetInputs[0]);
    expect(hotTargetInputs[0].value).toBe("1.80");

    fireEvent.focus(hotActualInputs[0]);
    fireEvent.change(hotActualInputs[0], { target: { value: "185" } });
    fireEvent.blur(hotActualInputs[0]);
    expect(hotActualInputs[0].value).toBe("1.85");

    // Clear nullable hotActual on FR -> submits null
    fireEvent.focus(hotActualInputs[1]);
    fireEvent.change(hotActualInputs[1], { target: { value: "" } });
    fireEvent.blur(hotActualInputs[1]);
    expect(hotActualInputs[1].value).toBe("");

    // P_atm is atmospheric pressure, not tire pressure shorthand: 1013 must remain invalid
    const atmInput = screen.getByLabelText("P_atm (bar)") as HTMLInputElement;
    fireEvent.change(atmInput, { target: { value: "1013" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Telemetry Log" }));
    expect(onNotify).toHaveBeenCalledWith("error", expect.stringContaining("0–5.0 bar"));
    expect(mockedSaveLog).not.toHaveBeenCalled();

    fireEvent.change(atmInput, { target: { value: "1.013" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Telemetry Log" }));
    await waitFor(() => expect(mockedSaveLog).toHaveBeenCalledTimes(1));
    expect(mockedSaveLog.mock.calls[0][0].fl.coldBar).toBe(1.3);
    expect(mockedSaveLog.mock.calls[0][0].fl.hotTargetBar).toBe(1.8);
    expect(mockedSaveLog.mock.calls[0][0].fl.hotActualBar).toBe(1.85);
    expect(mockedSaveLog.mock.calls[0][0].fr.hotActualBar).toBeNull();
  });

  it("converts tire pressure shorthand in PresetManagerModal", async () => {
    render(
      <I18nProvider locale="en-US">
        <PresetManagerModal
          isOpen
          presets={[GT3_PRESET]}
          activePresetId={GT3_PRESET.id}
          onClose={vi.fn()}
          onPresetsUpdated={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /New Custom Preset/i }));
    fireEvent.change(screen.getByLabelText("Compound Name"), {
      target: { value: "Shorthand Slick" },
    });

    const hotTarget = screen.getByLabelText("Hot Target (bar)") as HTMLInputElement;
    const hotMin = screen.getByLabelText("Hot Min (bar)") as HTMLInputElement;
    const hotMax = screen.getByLabelText("Hot Max (bar)") as HTMLInputElement;
    const coldRef = screen.getByLabelText("Cold Ref (bar)") as HTMLInputElement;

    fireEvent.focus(hotTarget);
    fireEvent.change(hotTarget, { target: { value: "180" } });
    fireEvent.blur(hotTarget);

    fireEvent.focus(hotMin);
    fireEvent.change(hotMin, { target: { value: "175" } });
    fireEvent.blur(hotMin);

    fireEvent.focus(hotMax);
    fireEvent.change(hotMax, { target: { value: "188" } });
    fireEvent.blur(hotMax);

    fireEvent.focus(coldRef);
    fireEvent.change(coldRef, { target: { value: "130" } });
    fireEvent.blur(coldRef);

    expect(hotTarget.value).toBe("1.80");
    expect(hotMin.value).toBe("1.75");
    expect(hotMax.value).toBe("1.88");
    expect(coldRef.value).toBe("1.30");

    fireEvent.click(screen.getByRole("button", { name: /Save Custom Preset/i }));
    await waitFor(() => expect(mockedUpsertPreset).toHaveBeenCalledTimes(1));
    expect(mockedUpsertPreset.mock.calls[0][0]).toMatchObject({
      hotTargetBar: 1.8,
      hotMinBar: 1.75,
      hotMaxBar: 1.88,
      coldRefBar: 1.3,
    });
  });
});
