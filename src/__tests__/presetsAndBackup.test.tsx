import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  backupDatabase,
  exportCustomPresetsJson,
  getDbInfo,
  importCustomPresetsJson,
  isTauriRuntime,
} from "../api/tauri";
import { PresetManagerModal } from "../components/PresetManagerModal";
import { TitleBar } from "../components/TitleBar";
import { I18nProvider } from "../i18n";
import type { TyrePreset } from "../types/telemetry";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  upsertCustomTyrePreset: vi.fn(),
  deleteCustomTyrePreset: vi.fn(),
  exportCustomPresetsJson: vi.fn(),
  importCustomPresetsJson: vi.fn(),
  isTauriRuntime: vi.fn(),
  getDbInfo: vi.fn(),
  backupDatabase: vi.fn(),
}));

const mockedOpen = vi.mocked(open);
const mockedSave = vi.mocked(save);
const mockedExportPresets = vi.mocked(exportCustomPresetsJson);
const mockedImportPresets = vi.mocked(importCustomPresetsJson);
const mockedIsTauri = vi.mocked(isTauriRuntime);
const mockedGetDbInfo = vi.mocked(getDbInfo);
const mockedBackupDb = vi.mocked(backupDatabase);

const BUILTIN_PRESET: TyrePreset = {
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

function renderPresetModal(overrides?: {
  onNotify?: (type: "success" | "error" | "info", message: string) => void;
  onPresetsUpdated?: (presets: TyrePreset[], selectPresetId?: string) => void;
}) {
  const onNotify = overrides?.onNotify ?? vi.fn();
  const onPresetsUpdated = overrides?.onPresetsUpdated ?? vi.fn();
  render(
    <I18nProvider locale="en-US">
      <PresetManagerModal
        isOpen
        presets={[BUILTIN_PRESET, CUSTOM_PRESET]}
        activePresetId={BUILTIN_PRESET.id}
        onClose={vi.fn()}
        onPresetsUpdated={onPresetsUpdated}
        onNotify={onNotify}
      />
    </I18nProvider>
  );
  return { onNotify, onPresetsUpdated };
}

function renderTitleBar(onNotify = vi.fn()) {
  render(
    <I18nProvider locale="en-US">
      <TitleBar
        presets={[BUILTIN_PRESET, CUSTOM_PRESET]}
        activePresetId={BUILTIN_PRESET.id}
        atmPressureBar={1.013}
        onSelectPreset={vi.fn()}
        onChangeAtmPressure={vi.fn()}
        onOpenPresetManager={vi.fn()}
        onOpenRecordModal={vi.fn()}
        onOpenReportModal={vi.fn()}
        onCopySetupSheet={vi.fn()}
        onNotify={onNotify}
      />
    </I18nProvider>
  );
  return { onNotify };
}

describe("PresetManagerModal JSON export/import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedIsTauri.mockReturnValue(true);
  });

  it("exports custom presets via save dialog and reports exported count", async () => {
    mockedSave.mockResolvedValue("C:/tmp/presets.json");
    mockedExportPresets.mockResolvedValue(2);
    const { onNotify } = renderPresetModal();

    fireEvent.click(screen.getByRole("button", { name: /Export JSON/i }));

    await waitFor(() => {
      expect(mockedSave).toHaveBeenCalledTimes(1);
      expect(mockedExportPresets).toHaveBeenCalledWith("C:/tmp/presets.json");
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("2")
      );
    });
  });

  it("does nothing when export dialog is cancelled and reports export failures", async () => {
    const { onNotify } = renderPresetModal();

    mockedSave.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /Export JSON/i }));
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    expect(mockedExportPresets).not.toHaveBeenCalled();
    expect(onNotify).not.toHaveBeenCalled();

    mockedSave.mockResolvedValueOnce("C:/tmp/presets.json");
    mockedExportPresets.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getByRole("button", { name: /Export JSON/i }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("disk full")
      );
    });
  });

  it("imports presets via open dialog, refreshes preset list, and reports count", async () => {
    mockedOpen.mockResolvedValue("C:/tmp/presets.json");
    const imported = [
      BUILTIN_PRESET,
      CUSTOM_PRESET,
      { ...CUSTOM_PRESET, id: "custom_r8", name: "Hoosier R8" },
    ];
    mockedImportPresets.mockResolvedValue(imported);
    const { onNotify, onPresetsUpdated } = renderPresetModal();

    fireEvent.click(screen.getByRole("button", { name: /Import JSON/i }));

    await waitFor(() => {
      expect(mockedOpen).toHaveBeenCalledTimes(1);
      expect(mockedImportPresets).toHaveBeenCalledWith("C:/tmp/presets.json");
      expect(onPresetsUpdated).toHaveBeenCalledWith(imported);
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("2")
      );
    });
  });

  it("reports import failures and ignores cancelled import dialog", async () => {
    const { onNotify, onPresetsUpdated } = renderPresetModal();

    mockedOpen.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /Import JSON/i }));
    await waitFor(() => expect(mockedOpen).toHaveBeenCalledTimes(1));
    expect(mockedImportPresets).not.toHaveBeenCalled();
    expect(onPresetsUpdated).not.toHaveBeenCalled();

    mockedOpen.mockResolvedValueOnce("C:/tmp/bad.json");
    mockedImportPresets.mockRejectedValueOnce(new Error("invalid json"));
    fireEvent.click(screen.getByRole("button", { name: /Import JSON/i }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("invalid json")
      );
    });
  });

  it("degrades gracefully outside the Tauri runtime", async () => {
    mockedIsTauri.mockReturnValue(false);
    const { onNotify } = renderPresetModal();

    fireEvent.click(screen.getByRole("button", { name: /Export JSON/i }));
    expect(onNotify).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("desktop app")
    );

    fireEvent.click(screen.getByRole("button", { name: /Import JSON/i }));
    expect(onNotify).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("desktop app")
    );
    expect(mockedSave).not.toHaveBeenCalled();
    expect(mockedOpen).not.toHaveBeenCalled();
    expect(mockedExportPresets).not.toHaveBeenCalled();
    expect(mockedImportPresets).not.toHaveBeenCalled();
  });
});

describe("TitleBar data maintenance & database backup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedIsTauri.mockReturnValue(true);
  });

  it("displays DB and state paths and backs up the database", async () => {
    mockedGetDbInfo.mockResolvedValue({
      dbPath: "C:/AppData/pitwall.db",
      statePath: "C:/AppData/workbench_state.json",
    });
    mockedSave.mockResolvedValue("C:/tmp/backup.db");
    mockedBackupDb.mockResolvedValue(undefined);
    const { onNotify } = renderTitleBar();

    fireEvent.click(
      screen.getByRole("button", { name: /Data Maintenance & Database Backup/i })
    );

    await waitFor(() => {
      expect(screen.getByText("C:/AppData/pitwall.db")).toBeInTheDocument();
      expect(
        screen.getByText("C:/AppData/workbench_state.json")
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Backup Database/i }));

    await waitFor(() => {
      expect(mockedSave).toHaveBeenCalledTimes(1);
      expect(mockedBackupDb).toHaveBeenCalledWith("C:/tmp/backup.db");
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("backup saved")
      );
    });
  });

  it("reports backup failures and skips backup on dialog cancel", async () => {
    mockedGetDbInfo.mockResolvedValue({
      dbPath: "C:/AppData/pitwall.db",
      statePath: "C:/AppData/workbench_state.json",
    });
    const { onNotify } = renderTitleBar();

    fireEvent.click(
      screen.getByRole("button", { name: /Data Maintenance & Database Backup/i })
    );
    await waitFor(() =>
      expect(screen.getByText("C:/AppData/pitwall.db")).toBeInTheDocument()
    );

    mockedSave.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /Backup Database/i }));
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    expect(mockedBackupDb).not.toHaveBeenCalled();

    mockedSave.mockResolvedValueOnce("C:/tmp/backup.db");
    mockedBackupDb.mockRejectedValueOnce(new Error("permission denied"));
    fireEvent.click(screen.getByRole("button", { name: /Backup Database/i }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("permission denied")
      );
    });
  });

  it("degrades gracefully outside the Tauri runtime", async () => {
    mockedIsTauri.mockReturnValue(false);
    const { onNotify } = renderTitleBar();

    fireEvent.click(
      screen.getByRole("button", { name: /Data Maintenance & Database Backup/i })
    );
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "info",
        expect.stringContaining("desktop app")
      );
    });
    expect(mockedGetDbInfo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Backup Database/i }));
    expect(onNotify).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("desktop app")
    );
    expect(mockedSave).not.toHaveBeenCalled();
    expect(mockedBackupDb).not.toHaveBeenCalled();
  });
});
