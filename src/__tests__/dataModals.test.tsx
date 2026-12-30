import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { save } from "@tauri-apps/plugin-dialog";
import {
  deleteCustomTyrePreset,
  exportEventReportHtml,
  getTyreSetsSummary,
  previewEventReport,
  saveMeasurementLog,
  updateMeasurementLog,
  upsertCustomTyrePreset,
} from "../api/tauri";
import { PresetManagerModal } from "../components/PresetManagerModal";
import { RecordLogModal } from "../components/RecordLogModal";
import { ReportExportModal } from "../components/ReportExportModal";
import { I18nProvider } from "../i18n";
import type {
  EventReportPreview,
  MeasurementLog,
  TyrePreset,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  upsertCustomTyrePreset: vi.fn(),
  deleteCustomTyrePreset: vi.fn(),
  saveMeasurementLog: vi.fn(),
  updateMeasurementLog: vi.fn(),
  previewEventReport: vi.fn(),
  exportEventReportHtml: vi.fn(),
  getTyreSetsSummary: vi.fn(),
}));

const mockedSave = vi.mocked(save);
const mockedUpsertPreset = vi.mocked(upsertCustomTyrePreset);
const mockedDeletePreset = vi.mocked(deleteCustomTyrePreset);
const mockedSaveLog = vi.mocked(saveMeasurementLog);
const mockedUpdateLog = vi.mocked(updateMeasurementLog);
const mockedPreviewReport = vi.mocked(previewEventReport);
const mockedExportReportHtml = vi.mocked(exportEventReportHtml);
const mockedGetSets = vi.mocked(getTyreSetsSummary);

const BUILTIN_PRESET: TyrePreset = {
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
  notes: "GT3 slick",
};

const CUSTOM_PRESET: TyrePreset = {
  id: "custom_r7",
  name: "Hoosier R7",
  category: "Slick",
  hotTargetBar: 2.05,
  hotMinBar: 1.98,
  hotMaxBar: 2.12,
  coldRefBar: 1.65,
  tempMinC: 75,
  tempMaxC: 95,
  kFactor: 0.007,
  isBuiltin: false,
  notes: "Custom note",
};

function makeWorkbench(overrides: Partial<WorkbenchState> = {}): WorkbenchState {
  return {
    locale: "en-US",
    presetId: BUILTIN_PRESET.id,
    atmPressureBar: 1.013,
    trackName: "Suzuka",
    tyreSetCode: "SET-01",
    calcDirection: "HotToCold",
    ambientTempC: 25.3,
    trackTempC: 37.8,
    baseAmbientTempC: 22,
    targetAmbientTempC: 28,
    tempCompKFactor: 0.0065,
    coldTempC: 25,
    hotTempC: 85,
    selectedWheel: "fl",
    wheels: {
      fl: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.86, hotTempC: 85, kFactor: 0.0065, tempI: 88.4, tempM: 84.2, tempO: 80.1 },
      fr: { coldBar: 1.44, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.85, hotTempC: 85, kFactor: 0.0065, tempI: 88.0, tempM: 84.0, tempO: 80.0 },
      rl: { coldBar: 1.42, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.84, hotTempC: 85, kFactor: 0.0065, tempI: 87.0, tempM: 83.0, tempO: 79.0 },
      rr: { coldBar: 1.42, hotTargetBar: 1.85, hotPredictedBar: 1.85, hotActualBar: 1.84, hotTempC: 85, kFactor: 0.0065, tempI: 87.0, tempM: 83.0, tempO: 79.0 },
    },
    ...overrides,
  };
}

function makePreview(overrides: Partial<EventReportPreview> = {}): EventReportPreview {
  return {
    html: "<!doctype html><html><body><h1>Mock Report</h1></body></html>",
    summary: {
      eventTitle: "Post-Event Report",
      trackName: "Suzuka",
      tyreSetCode: "SET-01",
      tyreCompound: "Pirelli P Zero DHF",
      dateRange: "2026-12-10",
      refAmbientTempC: 25,
      sessionCount: 3,
      heatCycles: 3,
      overallHitRatePct: 85.5,
      avgAmbientTempC: 24.5,
      avgTrackTempC: 36.0,
      avgDeltaPBar: 0.42,
      wheels: [],
      diagnostics: [],
      engineerSummary: "",
    },
    ...overrides,
  };
}

describe("PresetManagerModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUpsertPreset.mockResolvedValue([BUILTIN_PRESET, CUSTOM_PRESET]);
    mockedDeletePreset.mockResolvedValue([BUILTIN_PRESET]);
  });

  it("exposes dialog a11y, protects built-in presets, clones safely, and closes on Escape/backdrop", async () => {
    const onClose = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <PresetManagerModal
          isOpen
          presets={[BUILTIN_PRESET, CUSTOM_PRESET]}
          activePresetId={BUILTIN_PRESET.id}
          onClose={onClose}
          onPresetsUpdated={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByLabelText("Compound Name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Save Custom Preset/i })).not.toBeInTheDocument();

    // Clone built-in -> editable custom draft
    fireEvent.click(screen.getByRole("button", { name: /Clone as Custom/i }));
    expect(screen.getByLabelText("Compound Name")).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /Save Custom Preset/i })).toBeInTheDocument();

    // Escape closes modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Backdrop click closes modal
    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("validates duplicate name, NaN/bounds, kFactor < 0.0001, fine decimal kFactor, and prevents double-submit", async () => {
    const onNotify = vi.fn();
    let resolveUpsert!: (res: TyrePreset[]) => void;
    mockedUpsertPreset.mockImplementation(
      () => new Promise<TyrePreset[]>((res) => { resolveUpsert = res; })
    );

    const { rerender } = render(
      <I18nProvider locale="en-US">
        <PresetManagerModal
          isOpen
          presets={[BUILTIN_PRESET, CUSTOM_PRESET]}
          activePresetId={BUILTIN_PRESET.id}
          onClose={vi.fn()}
          onPresetsUpdated={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /New Custom Preset/i }));
    const nameInput = screen.getByLabelText("Compound Name");
    const saveBtn = screen.getByRole("button", { name: /Save Custom Preset/i });

    // Empty name
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith("error", "Please enter a preset name");

    // Duplicate name (case-insensitive)
    fireEvent.change(nameInput, { target: { value: "  hoosier r7 " } });
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("already exists")
    );

    // Rerendering parent with a new presets array reference must NOT wipe draft edits
    rerender(
      <I18nProvider locale="en-US">
        <PresetManagerModal
          isOpen
          presets={[...([BUILTIN_PRESET, CUSTOM_PRESET])]}
          activePresetId={BUILTIN_PRESET.id}
          onClose={vi.fn()}
          onPresetsUpdated={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );
    expect((screen.getByLabelText("Compound Name") as HTMLInputElement).value).toBe(
      "  hoosier r7 "
    );

    // Valid name, blank hotMin -> NaN validation error
    fireEvent.change(nameInput, { target: { value: "Unique Slick" } });
    fireEvent.change(screen.getByLabelText("Hot Min (bar)"), { target: { value: "" } });
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("valid preset numbers")
    );

    // Restore hotMin, test kFactor below 0.0001
    fireEvent.change(screen.getByLabelText("Hot Min (bar)"), { target: { value: "1.98" } });
    fireEvent.change(screen.getByLabelText("Temp Coeff. k (bar/°C)"), {
      target: { value: "0.00005" },
    });
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("0.0001")
    );

    // Fine decimal kFactor (0.0067) passes and double-submit invokes IPC only once
    fireEvent.change(screen.getByLabelText("Temp Coeff. k (bar/°C)"), {
      target: { value: "0.0067" },
    });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);
    expect(mockedUpsertPreset).toHaveBeenCalledTimes(1);
    expect(mockedUpsertPreset.mock.calls[0][0].kFactor).toBe(0.0067);
    expect(mockedUpsertPreset.mock.calls[0][0].isBuiltin).toBe(false);

    await act(async () => {
      resolveUpsert([BUILTIN_PRESET, CUSTOM_PRESET]);
    });
  });

  it("uses Escape to dismiss custom delete confirmation before closing modal", async () => {
    const onClose = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <PresetManagerModal
          isOpen
          presets={[BUILTIN_PRESET, CUSTOM_PRESET]}
          activePresetId={CUSTOM_PRESET.id}
          onClose={onClose}
          onPresetsUpdated={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Delete custom preset: Hoosier R7/i })
    );
    expect(screen.getByRole("button", { name: "Del" })).toBeInTheDocument();

    // First Escape cancels delete confirm only
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Del" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Second Escape closes modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("RecordLogModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedSaveLog.mockResolvedValue({
      id: 101,
      logDate: "2026-12-10",
      logTime: "11:00",
      trackName: "Suzuka",
      sessionName: "FP1",
      stage: "HOT_PIT_IN",
      tyreSetCode: "SET-01",
      tyreCompound: "Pirelli P Zero DHF",
      ambientTempC: 25.3,
      trackTempC: 37.8,
      atmPressureBar: 1.013,
      fl: { coldBar: 1.44, hotTargetBar: 1.85, hotActualBar: 1.86, tempI: 88.4, tempM: 84.2, tempO: 80.1 },
      fr: { coldBar: 1.44, hotTargetBar: 1.85, hotActualBar: 1.85, tempI: 88, tempM: 84, tempO: 80 },
      rl: { coldBar: 1.42, hotTargetBar: 1.85, hotActualBar: 1.84, tempI: 87, tempM: 83, tempO: 79 },
      rr: { coldBar: 1.42, hotTargetBar: 1.85, hotActualBar: 1.84, tempI: 87, tempM: 83, tempO: 79 },
      notes: "",
    } as MeasurementLog);
  });

  it("submits decimal temps from workbench cleanly, prevents double-submit, and keeps edits on workbench refresh", async () => {
    let resolveSave!: (log: MeasurementLog) => void;
    mockedSaveLog.mockImplementation(
      () => new Promise<MeasurementLog>((res) => { resolveSave = res; })
    );
    const onSaved = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <I18nProvider locale="en-US">
        <RecordLogModal
          isOpen
          initialStage="HOT_PIT_IN"
          workbench={makeWorkbench()}
          activePreset={BUILTIN_PRESET}
          onClose={onClose}
          onSaved={onSaved}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const notesInput = screen.getByLabelText("Engineer Notes / Driver Feedback");
    fireEvent.change(notesInput, { target: { value: "Keep me on refresh" } });

    // Parent updates workbench while modal is open -> user notes must remain
    rerender(
      <I18nProvider locale="en-US">
        <RecordLogModal
          isOpen
          initialStage="HOT_PIT_IN"
          workbench={makeWorkbench({ ambientTempC: 30.0 })}
          activePreset={BUILTIN_PRESET}
          onClose={onClose}
          onSaved={onSaved}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );
    expect((screen.getByLabelText("Engineer Notes / Driver Feedback") as HTMLTextAreaElement).value).toBe(
      "Keep me on refresh"
    );

    const saveBtn = screen.getByRole("button", { name: "Save Telemetry Log" });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);
    expect(mockedSaveLog).toHaveBeenCalledTimes(1);
    expect(mockedSaveLog.mock.calls[0][0].ambientTempC).toBe(25.3);
    expect(mockedSaveLog.mock.calls[0][0].fl.tempI).toBe(88.4);

    await act(async () => {
      resolveSave({
        id: 101,
        ...mockedSaveLog.mock.calls[0][0],
      });
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("validates env bounds, blank fields, and wheel pressures without submitting invalid payloads", () => {
    const onNotify = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <RecordLogModal
          isOpen
          initialStage="COLD_SET"
          workbench={makeWorkbench()}
          activePreset={BUILTIN_PRESET}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    const saveBtn = screen.getByRole("button", { name: "Save Telemetry Log" });

    fireEvent.change(screen.getByLabelText("P_atm (bar)"), { target: { value: "1013" } });
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("0–5.0 bar")
    );
    expect(mockedSaveLog).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("P_atm (bar)"), { target: { value: "1.013" } });
    fireEvent.change(screen.getByLabelText("Circuit"), { target: { value: "   " } });
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith("error", "Please enter a circuit name");
    expect(mockedSaveLog).not.toHaveBeenCalled();

    // Check first cold pressure input (FL)
    fireEvent.change(screen.getByLabelText("Circuit"), { target: { value: "Suzuka" } });
    const coldInputs = screen.getAllByLabelText("Cold (bar)");
    fireEvent.change(coldInputs[0], { target: { value: "0" } });
    fireEvent.click(saveBtn);
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("FL has invalid pressure or temp values")
    );
    expect(mockedSaveLog).not.toHaveBeenCalled();
  });

  it("prefills the form from editingLog and saves through updateMeasurementLog", async () => {
    const editingLog: MeasurementLog = {
      id: 55,
      logDate: "2026-11-20",
      logTime: "09:15",
      trackName: "Spa",
      sessionName: "Qualifying",
      stage: "POST_BLEED",
      tyreSetCode: "SET-07",
      tyreCompound: "Pirelli P Zero DHF",
      ambientTempC: 18.5,
      trackTempC: 28.4,
      atmPressureBar: 1.02,
      fl: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: 1.87, tempI: 91, tempM: 87, tempO: 83 },
      fr: { coldBar: 1.41, hotTargetBar: 1.85, hotActualBar: 1.86, tempI: 90, tempM: 86, tempO: 82 },
      rl: { coldBar: 1.38, hotTargetBar: 1.85, hotActualBar: 1.84, tempI: 89, tempM: 85, tempO: 81 },
      rr: { coldBar: 1.39, hotTargetBar: 1.85, hotActualBar: 1.83, tempI: 88, tempM: 84, tempO: 80 },
      notes: "old notes",
    };
    mockedUpdateLog.mockResolvedValue({ ...editingLog, notes: "new notes" });
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <RecordLogModal
          isOpen
          editingLog={editingLog}
          workbench={makeWorkbench()}
          activePreset={BUILTIN_PRESET}
          onClose={onClose}
          onSaved={onSaved}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Edit Telemetry Log")).toBeInTheDocument();
    expect(
      (within(dialog).getByLabelText("Engineer Notes / Driver Feedback") as HTMLTextAreaElement).value
    ).toBe("old notes");
    expect((within(dialog).getByLabelText("Circuit") as HTMLInputElement).value).toBe("Spa");
    expect((within(dialog).getByLabelText("Session") as HTMLInputElement).value).toBe("Qualifying");
    expect((within(dialog).getByLabelText("Tyre Set Code") as HTMLInputElement).value).toBe("SET-07");
    expect((within(dialog).getByLabelText("Date") as HTMLInputElement).value).toBe("2026-11-20");
    expect((within(dialog).getByLabelText("Time") as HTMLInputElement).value).toBe("09:15");
    expect(
      (within(dialog).getByLabelText("P_atm (bar)") as HTMLInputElement).value
    ).toBe("1.02");
    const coldInputs = within(dialog).getAllByLabelText("Cold (bar)");
    expect((coldInputs[0] as HTMLInputElement).value).toBe("1.40");
    expect(within(dialog).getByRole("button", { name: /POST_BLEED/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    fireEvent.change(
      within(dialog).getByLabelText("Engineer Notes / Driver Feedback"),
      { target: { value: "new notes" } }
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Update Telemetry Log" }));

    await waitFor(() => {
      expect(mockedUpdateLog).toHaveBeenCalledTimes(1);
    });
    expect(mockedUpdateLog).toHaveBeenCalledWith(
      55,
      expect.objectContaining({
        logDate: "2026-11-20",
        logTime: "09:15",
        trackName: "Spa",
        sessionName: "Qualifying",
        stage: "POST_BLEED",
        tyreSetCode: "SET-07",
        tyreCompound: "Pirelli P Zero DHF",
        ambientTempC: 18.5,
        trackTempC: 28.4,
        atmPressureBar: 1.02,
        notes: "new notes",
        fl: editingLog.fl,
      })
    );
    expect(mockedSaveLog).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ReportExportModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSets.mockResolvedValue([]);
    mockedPreviewReport.mockResolvedValue(makePreview());
    mockedExportReportHtml.mockResolvedValue(undefined);
    mockedSave.mockResolvedValue("C:/tmp/report.html");
  });

  it("sandboxes preview iframe without allow-scripts/forms/popups/top-navigation and handles print safely", async () => {
    const onNotify = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <ReportExportModal
          isOpen
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          ambientTempC={25.3}
          onClose={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const iframe = await screen.findByTitle("PitWall Pro Event Report Preview");
    const sandbox = iframe.getAttribute("sandbox") ?? "";
    expect(sandbox).toContain("allow-modals");
    expect(sandbox).toContain("allow-same-origin");
    expect(sandbox).not.toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-forms");
    expect(sandbox).not.toContain("allow-popups");
    expect(sandbox).not.toContain("allow-top-navigation");

    await waitFor(() => {
      expect(screen.getByText("+0.42 bar")).toBeInTheDocument();
    });

    // Mock contentWindow.print throwing -> caught and notified instead of crash
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: {
        focus: vi.fn(),
        print: vi.fn(() => {
          throw new Error("print blocked");
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Export \/ Print A4 PDF/i }));
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("print blocked")
    );
  });

  it("formats negative avgDeltaPBar safely, rejects invalid ref temp, prevents double HTML export, and ignores stale preview", async () => {
    let resolveFirst!: (p: EventReportPreview) => void;
    let resolveSecond!: (p: EventReportPreview) => void;
    mockedPreviewReport
      .mockImplementationOnce(
        () => new Promise<EventReportPreview>((res) => { resolveFirst = res; })
      )
      .mockImplementationOnce(
        () => new Promise<EventReportPreview>((res) => { resolveSecond = res; })
      );

    const onNotify = vi.fn();
    const { rerender } = render(
      <I18nProvider locale="en-US">
        <ReportExportModal
          isOpen
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          ambientTempC={22.4}
          onClose={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    // Trigger a newer preview request via locale switch while first request is still pending
    rerender(
      <I18nProvider locale="de-DE">
        <ReportExportModal
          isOpen
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          ambientTempC={22.4}
          onClose={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );
    await act(async () => {
      resolveSecond(
        makePreview({
          summary: {
            ...makePreview().summary,
            avgDeltaPBar: -0.05,
            overallHitRatePct: Number.NaN,
          },
        })
      );
    });
    await waitFor(() => {
      expect(screen.getByText("-0.05 bar")).toBeInTheDocument();
    });
    expect(document.body.textContent).not.toContain("+-0.05");
    expect(document.body.textContent).not.toContain("NaN");

    // Stale first response resolves with +0.99 bar -> must be ignored
    await act(async () => {
      resolveFirst(
        makePreview({
          summary: { ...makePreview().summary, avgDeltaPBar: 0.99 },
        })
      );
    });
    expect(screen.queryByText("+0.99 bar")).not.toBeInTheDocument();
    expect(screen.getByText("-0.05 bar")).toBeInTheDocument();

    // Invalid ref ambient temp blocks export & preview
    fireEvent.change(screen.getByLabelText("Referenz-Lufttemp. nächste Session (°C)"), {
      target: { value: "-300" },
    });
    fireEvent.click(screen.getByRole("button", { name: /HTML-Datei speichern/i }));
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("-273.15")
    );
    expect(mockedSave).not.toHaveBeenCalled();

    // Valid temp -> double-click Save HTML calls dialog once
    fireEvent.change(screen.getByLabelText("Referenz-Lufttemp. nächste Session (°C)"), {
      target: { value: "25.4" },
    });
    let resolveSave!: (p: string | null) => void;
    mockedSave.mockImplementation(
      () => new Promise<string | null>((res) => { resolveSave = res; })
    );
    const saveHtmlBtn = screen.getByRole("button", { name: /HTML-Datei speichern/i });
    fireEvent.click(saveHtmlBtn);
    fireEvent.click(saveHtmlBtn);
    expect(mockedSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave("C:/tmp/report.html");
    });
    await waitFor(() => {
      expect(mockedExportReportHtml).toHaveBeenCalledTimes(1);
    });
  });

  it("refreshes preview on locale change while preserving dirty custom title", async () => {
    const { rerender } = render(
      <I18nProvider locale="en-US">
        <ReportExportModal
          isOpen
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          ambientTempC={25}
          onClose={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(mockedPreviewReport).toHaveBeenCalledTimes(1);
    });

    fireEvent.change(screen.getByLabelText("Event Report Title"), {
      target: { value: "My Custom Weekend Title" },
    });

    rerender(
      <I18nProvider locale="de-DE">
        <ReportExportModal
          isOpen
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          ambientTempC={25}
          onClose={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(mockedPreviewReport).toHaveBeenCalledTimes(2);
    });
    expect(mockedPreviewReport.mock.calls[1][0].locale).toBe("de-DE");
    expect(mockedPreviewReport.mock.calls[1][0].eventTitle).toBe(
      "My Custom Weekend Title"
    );
  });
});
