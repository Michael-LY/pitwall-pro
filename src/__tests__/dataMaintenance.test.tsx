import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { open, save } from "@tauri-apps/plugin-dialog";
import App from "../App";
import {
  backupDatabase,
  calcFourWheelIdealGas,
  getDbInfo,
  importLogsCsv,
  isTauriRuntime,
  listTyrePresets,
  loadWorkbenchState,
  openDataDir,
  restoreDatabase,
  saveWorkbenchState,
} from "../api/tauri";
import { TitleBar } from "../components/TitleBar";
import { I18nProvider } from "../i18n";
import type {
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  TyrePreset,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  calcFourWheelIdealGas: vi.fn(),
  isTauriRuntime: vi.fn(),
  listTyrePresets: vi.fn(),
  loadWorkbenchState: vi.fn(),
  saveWorkbenchState: vi.fn(),
  getDbInfo: vi.fn(),
  backupDatabase: vi.fn(),
  restoreDatabase: vi.fn(),
  importLogsCsv: vi.fn(),
  openDataDir: vi.fn(),
}));

const mockedOpen = vi.mocked(open);
const mockedSave = vi.mocked(save);
const mockedIsTauri = vi.mocked(isTauriRuntime);
const mockedGetDbInfo = vi.mocked(getDbInfo);
const mockedBackupDb = vi.mocked(backupDatabase);
const mockedRestoreDb = vi.mocked(restoreDatabase);
const mockedImportCsv = vi.mocked(importLogsCsv);
const mockedOpenDataDir = vi.mocked(openDataDir);
const mockedListPresets = vi.mocked(listTyrePresets);
const mockedLoadState = vi.mocked(loadWorkbenchState);
const mockedSaveState = vi.mocked(saveWorkbenchState);
const mockedCalcFourWheel = vi.mocked(calcFourWheelIdealGas);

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

const DB_INFO = {
  dbPath: "C:/AppData/pitwall.db",
  statePath: "C:/AppData/workbench_state.json",
};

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

function mockCalcFourWheel() {
  mockedCalcFourWheel.mockImplementation(async (inputs) => {
    const out = (w: keyof FourWheelValues<IdealGasInput>) =>
      computeIdealGas(inputs[w]);
    return { fl: out("fl"), fr: out("fr"), rl: out("rl"), rr: out("rr") };
  });
}

function renderTitleBar(overrides?: {
  onNotify?: Mock<(type: "success" | "error" | "info", message: string) => void>;
  onRestoreComplete?: Mock<() => void | Promise<void>>;
  onDataChanged?: Mock<() => void>;
}) {
  const onNotify = overrides?.onNotify ?? vi.fn();
  const onRestoreComplete = overrides?.onRestoreComplete ?? vi.fn();
  const onDataChanged = overrides?.onDataChanged ?? vi.fn();
  render(
    <I18nProvider locale="en-US">
      <TitleBar
        presets={TEST_PRESETS}
        activePresetId={TEST_PRESETS[0].id}
        atmPressureBar={1.013}
        onSelectPreset={vi.fn()}
        onChangeAtmPressure={vi.fn()}
        onOpenPresetManager={vi.fn()}
        onOpenRecordModal={vi.fn()}
        onOpenReportModal={vi.fn()}
        onCopySetupSheet={vi.fn()}
        onNotify={onNotify}
        onRestoreComplete={onRestoreComplete}
        onDataChanged={onDataChanged}
      />
    </I18nProvider>
  );
  return { onNotify, onRestoreComplete, onDataChanged };
}

async function openMaintenancePopover() {
  fireEvent.click(
    screen.getByRole("button", { name: /Data Maintenance & Database Backup/i })
  );
  await waitFor(() =>
    expect(screen.getByText("C:/AppData/pitwall.db")).toBeInTheDocument()
  );
}

describe("TitleBar restore database, CSV import, and open data folder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedIsTauri.mockReturnValue(true);
    mockedGetDbInfo.mockResolvedValue(DB_INFO);
    mockedSave.mockResolvedValue("C:/tmp/backup.db");
    mockedBackupDb.mockResolvedValue(undefined);
    mockedRestoreDb.mockResolvedValue(undefined);
    mockedOpenDataDir.mockResolvedValue(undefined);
    mockedImportCsv.mockResolvedValue({
      imported: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    });
  });

  it("requires explicit second confirmation mentioning .pre-restore.bak before restoring", async () => {
    mockedOpen.mockResolvedValue("C:/tmp/good.db");
    const { onNotify, onRestoreComplete, onDataChanged } = renderTitleBar();
    await openMaintenancePopover();

    fireEvent.click(screen.getByRole("button", { name: /Restore Database/i }));

    await waitFor(() => expect(mockedOpen).toHaveBeenCalledTimes(1));
    expect(mockedOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        multiple: false,
        filters: [{ name: "SQLite DB", extensions: ["db"] }],
      })
    );

    const confirmPanel = await screen.findByRole("alertdialog");
    expect(confirmPanel).toHaveTextContent(/\.pre-restore\.bak/);
    expect(mockedRestoreDb).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: /Confirm Restore/i })
    );

    await waitFor(() => {
      expect(mockedRestoreDb).toHaveBeenCalledWith("C:/tmp/good.db", "en-US");
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("restored")
      );
      expect(onRestoreComplete).toHaveBeenCalledTimes(1);
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("cancels restore confirmation, ignores cancelled dialog, and reports restore errors", async () => {
    const { onNotify, onRestoreComplete } = renderTitleBar();
    await openMaintenancePopover();

    // Cancelled file dialog
    mockedOpen.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /Restore Database/i }));
    await waitFor(() => expect(mockedOpen).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockedRestoreDb).not.toHaveBeenCalled();

    // Cancel second confirmation
    mockedOpen.mockResolvedValueOnce("C:/tmp/good.db");
    fireEvent.click(screen.getByRole("button", { name: /Restore Database/i }));
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockedRestoreDb).not.toHaveBeenCalled();

    // Failure path
    mockedOpen.mockResolvedValueOnce("C:/tmp/bad.db");
    mockedRestoreDb.mockRejectedValueOnce(new Error("corrupt backup"));
    fireEvent.click(screen.getByRole("button", { name: /Restore Database/i }));
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", { name: /Confirm Restore/i })
    );
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("corrupt backup")
      );
    });
    expect(onRestoreComplete).not.toHaveBeenCalled();
  });

  it("imports CSV logs and reports imported/skipped/failed counts with data refresh", async () => {
    mockedOpen.mockResolvedValue("C:/tmp/logs.csv");
    mockedImportCsv.mockResolvedValueOnce({
      imported: 5,
      skipped: 2,
      failed: 1,
      errors: ["row 3: bad pressure"],
    });
    const { onNotify, onDataChanged } = renderTitleBar();
    await openMaintenancePopover();

    fireEvent.click(screen.getByRole("button", { name: /Import CSV Logs/i }));

    await waitFor(() => {
      expect(mockedOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          multiple: false,
          filters: [{ name: "CSV", extensions: ["csv"] }],
        })
      );
      expect(mockedImportCsv).toHaveBeenCalledWith("C:/tmp/logs.csv", "en-US");
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
    const [, message] = onNotify.mock.calls.find(
      (call) => call[0] === "error" && /CSV import complete/i.test(call[1])
    ) as [string, string];
    expect(message).toContain("5");
    expect(message).toContain("2");
    expect(message).toContain("1");
  });

  it("skips CSV import on dialog cancel and reports CSV import failures", async () => {
    const { onNotify, onDataChanged } = renderTitleBar();
    await openMaintenancePopover();

    mockedOpen.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /Import CSV Logs/i }));
    await waitFor(() => expect(mockedOpen).toHaveBeenCalledTimes(1));
    expect(mockedImportCsv).not.toHaveBeenCalled();
    expect(onDataChanged).not.toHaveBeenCalled();

    mockedOpen.mockResolvedValueOnce("C:/tmp/bad.csv");
    mockedImportCsv.mockRejectedValueOnce(new Error("missing columns"));
    fireEvent.click(screen.getByRole("button", { name: /Import CSV Logs/i }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("missing columns")
      );
    });
    expect(onDataChanged).not.toHaveBeenCalled();
  });

  it("opens the data directory and reports failures", async () => {
    const { onNotify } = renderTitleBar();
    await openMaintenancePopover();

    fireEvent.click(screen.getByRole("button", { name: /Open Data Folder/i }));
    await waitFor(() => expect(mockedOpenDataDir).toHaveBeenCalledTimes(1));

    mockedOpenDataDir.mockRejectedValueOnce(new Error("explorer blocked"));
    fireEvent.click(screen.getByRole("button", { name: /Open Data Folder/i }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("explorer blocked")
      );
    });
  });

  it("degrades gracefully outside the Tauri runtime for all data actions", async () => {
    mockedIsTauri.mockReturnValue(false);
    const { onNotify, onRestoreComplete, onDataChanged } = renderTitleBar();

    fireEvent.click(
      screen.getByRole("button", { name: /Data Maintenance & Database Backup/i })
    );
    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith(
        "info",
        expect.stringContaining("desktop app")
      )
    );

    fireEvent.click(screen.getByRole("button", { name: /Restore Database/i }));
    fireEvent.click(screen.getByRole("button", { name: /Import CSV Logs/i }));
    fireEvent.click(screen.getByRole("button", { name: /Open Data Folder/i }));

    expect(onNotify).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("Database restore")
    );
    expect(onNotify).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("CSV import")
    );
    expect(onNotify).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("data folder")
    );
    expect(mockedOpen).not.toHaveBeenCalled();
    expect(mockedRestoreDb).not.toHaveBeenCalled();
    expect(mockedImportCsv).not.toHaveBeenCalled();
    expect(mockedOpenDataDir).not.toHaveBeenCalled();
    expect(onRestoreComplete).not.toHaveBeenCalled();
    expect(onDataChanged).not.toHaveBeenCalled();
  });
});

describe("App data maintenance integration & localized toasts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.setItem("pitwall.locale", "en-US");
    mockedIsTauri.mockReturnValue(true);
    mockedGetDbInfo.mockResolvedValue(DB_INFO);
    mockedSaveState.mockResolvedValue(undefined);
    mockedListPresets.mockResolvedValue(TEST_PRESETS);
    mockedLoadState.mockResolvedValue(makeWorkbench());
    mockCalcFourWheel();
  });

  it("refreshes presets and workbench state after database restore", async () => {
    mockedOpen.mockResolvedValue("C:/tmp/good.db");
    mockedRestoreDb.mockResolvedValue(undefined);

    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /P_atm/i })).toBeInTheDocument()
    );
    expect(mockedListPresets).toHaveBeenCalledTimes(1);
    expect(mockedLoadState).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: /Data Maintenance & Database Backup/i })
    );
    await waitFor(() =>
      expect(screen.getByText("C:/AppData/pitwall.db")).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: /Restore Database/i }));
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", { name: /Confirm Restore/i })
    );

    await waitFor(() => {
      expect(mockedRestoreDb).toHaveBeenCalledWith("C:/tmp/good.db", "en-US");
      expect(mockedListPresets).toHaveBeenCalledTimes(2);
      expect(mockedLoadState).toHaveBeenCalledTimes(2);
      expect(screen.getByText(/Database restored from backup/i)).toBeInTheDocument();
    });
  });

  it("localizes load/save failure toasts in zh-CN", async () => {
    window.localStorage.setItem("pitwall.locale", "zh-CN");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedListPresets.mockRejectedValueOnce(new Error("DB locked"));
    mockedLoadState.mockRejectedValueOnce(new Error("Corrupt file"));

    render(<App />);
    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts.some((el) => el.textContent?.includes("加载轮胎预设失败"))).toBe(true);
      expect(alerts.some((el) => el.textContent?.includes("加载工作台状态失败"))).toBe(true);
    });
    errSpy.mockRestore();
  });
});
