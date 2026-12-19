import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App, { ErrorBoundary } from "../App";
import {
  calcFourWheelIdealGas,
  calcIdealGas,
  calcOmiDiagnosis,
  calcTempCompensation,
  calcTrialCorrection,
  deleteCustomTyrePreset,
  deleteMeasurementLog,
  exportEventReportHtml,
  exportLogsCsv,
  getDbInfo,
  getTyreSetTrendReport,
  getTyreSetsSummary,
  isTauriRuntime,
  listTyrePresets,
  loadWorkbenchState,
  previewEventReport,
  queryMeasurementLogs,
  saveMeasurementLog,
  saveWorkbenchState,
  seedDemoTrendLogs,
  upsertCustomTyrePreset,
} from "../api/tauri";
import { CarChassisSvg } from "../components/CarChassisSvg";
import { TitleBar } from "../components/TitleBar";
import { I18nProvider } from "../i18n";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  MeasurementLog,
  NewMeasurementLog,
  TyrePreset,
  TyreSetTrendReport,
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

function makeWorkbench(overrides?: Partial<WorkbenchState>): WorkbenchState {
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
    wheels: {
      fl: { coldBar: 1.37, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      fr: { coldBar: 1.37, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rl: { coldBar: 1.37, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
      rr: { coldBar: 1.37, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88, tempM: 84, tempO: 80 },
    },
    ...overrides,
  };
}

function setTauriFlag(enabled: boolean) {
  if (enabled) {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  } else {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  }
}

describe("tauri.ts IPC contract & runtime helper", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue(undefined);
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
  });

  it("detects Tauri runtime accurately", () => {
    expect(isTauriRuntime()).toBe(false);
    setTauriFlag(true);
    expect(isTauriRuntime()).toBe(true);
  });

  it("invokes all 20 Rust IPC commands with exact command names and param keys", async () => {
    const idealInput: IdealGasInput = {
      direction: "HotToCold",
      inputPressureBar: 1.85,
      coldTempC: 25,
      hotTempC: 85,
      atmPressureBar: 1.013,
    };
    const fourInputs: FourWheelValues<IdealGasInput> = {
      fl: idealInput,
      fr: idealInput,
      rl: idealInput,
      rr: idealInput,
    };
    const newLog: NewMeasurementLog = {
      logDate: "2026-12-18",
      logTime: "10:00",
      trackName: "Spa",
      sessionName: "FP1",
      stage: "COLD_SET",
      tyreSetCode: "SET-1",
      tyreCompound: "Pirelli P Zero DHF",
      ambientTempC: 20,
      trackTempC: 30,
      atmPressureBar: 1.013,
      fl: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      fr: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      rl: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      rr: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      notes: "",
    };
    const wb = makeWorkbench();
    const filter = { tyreSetCode: "SET-1" };
    const reportFilter = {
      eventTitle: "Event",
      startDate: null,
      endDate: null,
      trackName: null,
      tyreSetCode: "SET-1",
      refAmbientTempC: 20,
      engineerSummary: "",
    };

    await calcIdealGas(idealInput);
    await calcFourWheelIdealGas(fourInputs);
    await calcTrialCorrection({ coldOldBar: 1.4, hotTargetBar: 1.85, hotActualBar: 1.9, atmPressureBar: 1.013 });
    await calcTempCompensation({ coldBaseBar: 1.4, baseTempC: 20, newTempC: 28, kFactor: 0.0065 });
    await calcOmiDiagnosis({ tempI: 88, tempM: 84, tempO: 80, windowMinC: 80, windowMaxC: 100 });
    await listTyrePresets();
    await upsertCustomTyrePreset(TEST_PRESETS[0]);
    await deleteCustomTyrePreset("custom_1");
    await loadWorkbenchState();
    await saveWorkbenchState(wb);
    await saveMeasurementLog(newLog);
    await queryMeasurementLogs(filter);
    await deleteMeasurementLog(7);
    await getTyreSetsSummary();
    await exportLogsCsv(filter, "C:/tmp/out.csv");
    await getTyreSetTrendReport("SET-1", null);
    await seedDemoTrendLogs("SET-1");
    await previewEventReport(reportFilter);
    await exportEventReportHtml(reportFilter, "C:/tmp/report.html");
    await getDbInfo();

    expect(mockedInvoke.mock.calls).toEqual([
      ["calc_ideal_gas", { input: idealInput }],
      ["calc_four_wheel_ideal_gas", { inputs: fourInputs }],
      ["calc_trial_correction", { input: { coldOldBar: 1.4, hotTargetBar: 1.85, hotActualBar: 1.9, atmPressureBar: 1.013 } }],
      ["calc_temp_compensation", { input: { coldBaseBar: 1.4, baseTempC: 20, newTempC: 28, kFactor: 0.0065 } }],
      ["calc_omi_diagnosis", { input: { tempI: 88, tempM: 84, tempO: 80, windowMinC: 80, windowMaxC: 100 } }],
      ["list_tyre_presets"],
      ["upsert_custom_tyre_preset", { preset: TEST_PRESETS[0] }],
      ["delete_custom_tyre_preset", { id: "custom_1" }],
      ["load_workbench_state"],
      ["save_workbench_state", { state: wb }],
      ["save_measurement_log", { log: newLog }],
      ["query_measurement_logs", { filter }],
      ["delete_measurement_log", { id: 7 }],
      ["get_tyre_sets_summary"],
      ["export_logs_csv", { filter, filePath: "C:/tmp/out.csv" }],
      ["get_tyre_set_trend_report", { tyreSetCode: "SET-1", trackName: null }],
      ["seed_demo_trend_logs", { tyreSetCode: "SET-1" }],
      ["preview_event_report", { filter: reportFilter }],
      ["export_event_report_html", { filter: reportFilter, filePath: "C:/tmp/report.html" }],
      ["get_db_info"],
    ]);

    // Verify slopePer10CBar uppercase C contract property exists in type
    const sampleTrend: Pick<TyreSetTrendReport, "slopePer10CBar"> = {
      slopePer10CBar: -0.065,
    };
    expect(sampleTrend.slopePer10CBar).toBe(-0.065);
  });
});

describe("TitleBar", () => {
  it("steps P_atm rapidly by ±0.001 without stale overwrites or float drift and clamps bounds", () => {
    const onChangeAtm = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <TitleBar
          presets={TEST_PRESETS}
          activePresetId="pirelli_gt3_dhf"
          atmPressureBar={1.013}
          onSelectPreset={vi.fn()}
          onChangeAtmPressure={onChangeAtm}
          onOpenPresetManager={vi.fn()}
          onOpenRecordModal={vi.fn()}
          onOpenReportModal={vi.fn()}
          onCopySetupSheet={vi.fn()}
        />
      </I18nProvider>
    );

    const atmTrigger = screen.getByRole("button", { name: /P_atm/i });
    expect(atmTrigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(atmTrigger);
    expect(atmTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    const plusBtn = screen.getByRole("button", { name: /\+0\.001/i });
    const minusBtn = screen.getByRole("button", { name: /-0\.001/i });

    // Rapid clicks without parent updating prop yet must step cumulatively
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);
    fireEvent.click(plusBtn);
    expect(onChangeAtm).toHaveBeenNthCalledWith(1, 1.014);
    expect(onChangeAtm).toHaveBeenNthCalledWith(2, 1.015);
    expect(onChangeAtm).toHaveBeenNthCalledWith(3, 1.016);

    fireEvent.click(minusBtn);
    expect(onChangeAtm).toHaveBeenNthCalledWith(4, 1.015);

    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    // Clamp high
    fireEvent.change(input, { target: { value: "2.5" } });
    fireEvent.blur(input);
    expect(onChangeAtm).toHaveBeenLastCalledWith(1.2);
    expect(input.value).toBe("1.200");

    // Clamp low
    fireEvent.change(input, { target: { value: "0.1" } });
    fireEvent.blur(input);
    expect(onChangeAtm).toHaveBeenLastCalledWith(0.5);
    expect(input.value).toBe("0.500");

    // Escape resets draft and closes popover without committing garbage
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not display Copied checkmark when onCopySetupSheet returns false", async () => {
    const onCopy = vi.fn().mockResolvedValue(false);
    render(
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
          onCopySetupSheet={onCopy}
        />
      </I18nProvider>
    );

    const copyBtn = screen.getByRole("button", { name: /Copy Setup/i });
    fireEvent.click(copyBtn);
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/^Copied$/i)).not.toBeInTheDocument();
  });

  it("exposes accessible menuitemradio roles in language dropdown", () => {
    render(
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
        />
      </I18nProvider>
    );

    const langBtn = screen.getByRole("button", { name: /Switch Interface Language/i });
    fireEvent.click(langBtn);
    const items = screen.getAllByRole("menuitemradio");
    expect(items).toHaveLength(4);
    const enItem = items.find((el) => el.textContent?.includes("English"));
    expect(enItem).toHaveAttribute("aria-checked", "true");
  });
});

describe("CarChassisSvg", () => {
  it("supports keyboard selection and guards non-finite hotBar values", () => {
    const onSelect = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <CarChassisSvg
          selectedWheel="fl"
          onSelectWheel={onSelect}
          wheels={{
            fl: { status: "optimal", coldBar: 1.4, hotBar: 1.85 },
            fr: { status: "warning", coldBar: 1.4, hotBar: Number.NaN },
            rl: { status: "danger", coldBar: 1.2, hotBar: Number.POSITIVE_INFINITY },
            rr: { status: "idle", coldBar: 1.4, hotBar: 1.82 },
          }}
        />
      </I18nProvider>
    );

    const flBtn = screen.getByRole("button", { name: /^FL -/i });
    const frBtn = screen.getByRole("button", { name: /^FR -/i });
    const rlBtn = screen.getByRole("button", { name: /^RL -/i });

    expect(flBtn).toHaveAttribute("aria-pressed", "true");
    expect(frBtn).toHaveAttribute("aria-pressed", "false");
    expect(frBtn.textContent).toContain("--");
    expect(frBtn.textContent).not.toContain("NaN");
    expect(rlBtn.textContent).toContain("--");
    expect(rlBtn.textContent).not.toContain("Infinity");

    fireEvent.keyDown(frBtn, { key: "Enter" });
    fireEvent.keyDown(rlBtn, { key: " " });
    expect(onSelect).toHaveBeenCalledWith("fr");
    expect(onSelect).toHaveBeenCalledWith("rl");
  });
});

describe("ErrorBoundary", () => {
  it("catches render exceptions and recovers on Retry", () => {
    let shouldThrow = true;
    function FlakyChild() {
      if (shouldThrow) throw new Error("Boom telemetry crash");
      return <div>Recovered OK</div>;
    }

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary fallbackTitle="Test Boundary">
        <FlakyChild />
      </ErrorBoundary>
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Boom telemetry crash");
    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("Recovered OK")).toBeInTheDocument();
    errSpy.mockRestore();
  });
});

describe("App shell resilience, races, persistence & a11y", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    window.localStorage.setItem("pitwall.locale", "en-US");
    setTauriFlag(false);
  });

  afterEach(() => {
    setTauriFlag(false);
    vi.restoreAllMocks();
  });

  it("hydrates corrupt/partial persisted state safely with zero NaN and normalizes -0 ambient temp", async () => {
    const corrupt = {
      locale: "en-US",
      presetId: "missing_preset",
      atmPressureBar: Number.NaN,
      trackName: 123,
      tyreSetCode: null,
      calcDirection: "BAD_DIR",
      ambientTempC: -0.2,
      trackTempC: Number.POSITIVE_INFINITY,
      baseAmbientTempC: undefined,
      targetAmbientTempC: Number.NaN,
      tempCompKFactor: 9.0,
      coldTempC: -999,
      hotTempC: Number.NaN,
      selectedWheel: "xx",
      wheels: {
        fl: { coldBar: Number.NaN, hotTargetBar: -5 },
      },
    } as unknown as WorkbenchState;

    mockedInvoke.mockImplementation(async (cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      if (cmd === "list_tyre_presets") return TEST_PRESETS;
      if (cmd === "load_workbench_state") return corrupt;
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

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("navigation")).toBeInTheDocument();
    });

    expect(document.body.textContent).not.toContain("NaN");
    expect(document.body.textContent).not.toContain("Infinity");
    expect(document.body.textContent).not.toContain("-0°");
    expect(screen.getByText(/0° \/ 36°C/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /4-Corner Telemetry/i })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("prevents stale out-of-order calc_four_wheel_ideal_gas from overwriting newer P_atm change", async () => {
    const resolvers: Array<(val: FourWheelValues<IdealGasOutput>) => void> = [];

    mockedInvoke.mockImplementation(async (cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      if (cmd === "list_tyre_presets") return TEST_PRESETS;
      if (cmd === "load_workbench_state") return makeWorkbench();
      if (cmd === "save_workbench_state") return undefined;
      if (cmd === "calc_four_wheel_ideal_gas") {
        const inputs = payload.inputs as FourWheelValues<IdealGasInput>;
        if (inputs.fl.atmPressureBar === 0.899) {
          return new Promise<FourWheelValues<IdealGasOutput>>((resolve) => {
            resolvers.push(resolve);
          });
        }
        return {
          fl: computeIdealGas(inputs.fl),
          fr: computeIdealGas(inputs.fr),
          rl: computeIdealGas(inputs.rl),
          rr: computeIdealGas(inputs.rr),
        };
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /P_atm/i })).toBeInTheDocument();
    });

    // Change P_atm to 0.899 (will hang in IPC)
    fireEvent.click(screen.getByRole("button", { name: /P_atm/i }));
    fireEvent.click(screen.getByRole("button", { name: /0\.899 bar/i }));

    // Immediately change P_atm again to 0.795 (resolves right away)
    fireEvent.click(screen.getByRole("button", { name: /P_atm/i }));
    fireEvent.click(screen.getByRole("button", { name: /0\.795 bar/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /P_atm/i })).toHaveTextContent("0.795 bar");
    });

    // Now resolve stale 0.899 response with obviously bogus coldBar 9.99
    await act(async () => {
      resolvers.forEach((resolve) =>
        resolve({
          fl: { coldPressureBar: 9.99, hotPressureBar: 9.99, deltaPBar: 0, warnings: [] },
          fr: { coldPressureBar: 9.99, hotPressureBar: 9.99, deltaPBar: 0, warnings: [] },
          rl: { coldPressureBar: 9.99, hotPressureBar: 9.99, deltaPBar: 0, warnings: [] },
          rr: { coldPressureBar: 9.99, hotPressureBar: 9.99, deltaPBar: 0, warnings: [] },
        })
      );
    });

    expect(screen.getByRole("button", { name: /P_atm/i })).toHaveTextContent("0.795 bar");
    expect(document.body.textContent).not.toContain("9.99");
  });

  it("flushes debounced save_workbench_state immediately on beforeunload and reports Tauri errors", async () => {
    setTauriFlag(true);
    const savedCalls: WorkbenchState[] = [];
    let shouldFailSave = true;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mockedInvoke.mockImplementation(async (cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      if (cmd === "list_tyre_presets") return TEST_PRESETS;
      if (cmd === "load_workbench_state") return makeWorkbench();
      if (cmd === "save_workbench_state") {
        savedCalls.push(payload.state as WorkbenchState);
        if (shouldFailSave) throw new Error("Disk full");
        return undefined;
      }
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

    render(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText("Circuit / Track")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Circuit / Track"), { target: { value: "Monza" } });
    // Dispatch beforeunload before the 400ms debounce fires
    act(() => {
      window.dispatchEvent(new Event("beforeunload"));
    });

    await waitFor(() => {
      expect(savedCalls.some((s) => s.trackName === "Monza")).toBe(true);
      expect(screen.getByRole("alert")).toHaveTextContent("Disk full");
    });

    // Clear failure and confirm next flush succeeds without error crash
    shouldFailSave = false;
    fireEvent.change(screen.getByLabelText("Circuit / Track"), { target: { value: "Imola" } });
    act(() => {
      window.dispatchEvent(new Event("beforeunload"));
    });
    await waitFor(() => {
      expect(savedCalls.some((s) => s.trackName === "Imola")).toBe(true);
    });
    errSpy.mockRestore();
  });

  it("shows hydration error toast in Tauri runtime when presets/state IPC fails", async () => {
    setTauriFlag(true);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mockedInvoke.mockImplementation(async (cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      if (cmd === "list_tyre_presets") throw new Error("DB locked");
      if (cmd === "load_workbench_state") throw new Error("Corrupt file");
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

    render(<App />);
    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts.some((el) => el.textContent?.includes("DB locked"))).toBe(true);
      expect(alerts.some((el) => el.textContent?.includes("Corrupt file"))).toBe(true);
    });
    errSpy.mockRestore();
  });

  it("matches backfilled tyre compound case-insensitively and handles clipboard rejection", async () => {
    const log: MeasurementLog = {
      id: 9,
      logDate: "2026-12-12",
      logTime: "11:00",
      trackName: "Suzuka",
      sessionName: "FP2",
      stage: "HOT_PIT_IN",
      tyreSetCode: "SET-7",
      tyreCompound: "  michelin pilot sport cup 2 r  ",
      ambientTempC: 22,
      trackTempC: 35,
      atmPressureBar: 1.013,
      fl: { coldBar: 1.7, hotTargetBar: 2.08, hotActualBar: 2.1, tempI: 90, tempM: 86, tempO: 82 },
      fr: { coldBar: 1.7, hotTargetBar: 2.08, hotActualBar: 2.1, tempI: 90, tempM: 86, tempO: 82 },
      rl: { coldBar: 1.7, hotTargetBar: 2.08, hotActualBar: 2.1, tempI: 90, tempM: 86, tempO: 82 },
      rr: { coldBar: 1.7, hotTargetBar: 2.08, hotActualBar: 2.1, tempI: 90, tempM: 86, tempO: 82 },
      notes: "",
    };

    mockedInvoke.mockImplementation(async (cmd, args) => {
      const payload = (args ?? {}) as Record<string, unknown>;
      if (cmd === "list_tyre_presets") return TEST_PRESETS;
      if (cmd === "load_workbench_state") return makeWorkbench();
      if (cmd === "save_workbench_state") return undefined;
      if (cmd === "query_measurement_logs") return [log];
      if (cmd === "get_tyre_sets_summary") return [];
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

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) },
      configurable: true,
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Telemetry Logbook/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Copy Setup/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/clipboard/i);
    });
    expect(screen.queryByText(/^Copied$/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Telemetry Logbook/i }));
    const loadBtn = await screen.findByRole("button", { name: /Load to Workbench/i });
    fireEvent.click(loadBtn);

    await waitFor(() => {
      const select = screen.getByLabelText("Select Tyre Compound Preset") as HTMLSelectElement;
      expect(select.value).toBe("michelin_cup2_r");
    });

    const flCard = screen
      .getAllByRole("button")
      .find((b) => b.textContent?.includes("Front Left") && b.textContent?.includes("Cold Pressure"));
    expect(flCard).toBeDefined();
    expect(within(flCard!).getByText(/1\.70/)).toBeInTheDocument();
  });

  it("auto-selects text and number inputs on focus, preserves selection on first mouseup, and skips range/date/disabled inputs", async () => {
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
      if (cmd === "calc_temp_compensation") {
        return { deltaColdBar: 0, coldAdjustedBar: 1.37 };
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    });

    render(<App />);
    const trackInput = (await screen.findByLabelText("Circuit / Track")) as HTMLInputElement;
    const selectSpy = vi.spyOn(trackInput, "select");

    act(() => {
      trackInput.focus();
    });
    expect(selectSpy).toHaveBeenCalledTimes(1);

    // First mouseup after focusin keeps the full selection
    const firstMouseUp = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 });
    trackInput.dispatchEvent(firstMouseUp);
    expect(firstMouseUp.defaultPrevented).toBe(true);

    // Second mouseup while already focused allows normal caret placement
    const secondMouseUp = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 });
    trackInput.dispatchEvent(secondMouseUp);
    expect(secondMouseUp.defaultPrevented).toBe(false);

    // Number input (cold temp) also auto-selects on focus
    const coldTempInput = screen.getByRole("spinbutton", { name: /Cold Temp/i }) as HTMLInputElement;
    const coldSelectSpy = vi.spyOn(coldTempInput, "select");
    act(() => {
      coldTempInput.focus();
    });
    expect(coldSelectSpy).toHaveBeenCalledTimes(1);

    // Typing clears justFocused so a later click can place the caret
    fireEvent.keyDown(coldTempInput, { key: "2" });
    const postTypeMouseUp = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 });
    coldTempInput.dispatchEvent(postTypeMouseUp);
    expect(postTypeMouseUp.defaultPrevented).toBe(false);

    // Range slider in TempCompTab must NOT call select()
    fireEvent.click(screen.getByRole("button", { name: /Ambient Temp Comp/i }));
    const slider = (await screen.findByRole("slider")) as HTMLInputElement;
    const sliderSelectSpy = vi.spyOn(slider, "select");
    act(() => {
      slider.focus();
    });
    expect(sliderSelectSpy).not.toHaveBeenCalled();
  });
});
