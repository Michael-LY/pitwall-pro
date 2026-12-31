import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  deleteSetupSnapshot,
  exportTrendCsv,
  importLogsCsv,
  listSetupSnapshots,
  restoreDatabase,
  saveSetupSnapshot,
} from "../api/tauri";
import type {
  LogQueryFilter,
  NewSetupSnapshot,
  SetupSnapshot,
} from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

describe("v0.8 backend IPC contract", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
  });

  it("wires setup snapshot and trend CSV commands", async () => {
    const wheel = {
      coldBar: 1.44,
      hotTargetBar: 1.85,
      hotTempC: 90,
      kFactor: 0.0065,
    };
    const snapshot: NewSetupSnapshot = {
      name: "Spa Q1",
      presetId: "pirelli_dhf_gt3",
      trackName: "Spa",
      tyreSetCode: "SET-1",
      calcDirection: "HotToCold",
      atmPressureBar: 1.013,
      ambientTempC: 20,
      trackTempC: 30,
      baseAmbientTempC: 20,
      targetAmbientTempC: 25,
      tempCompKFactor: 0.0065,
      coldTempC: 22,
      hotTempC: 88,
      wheels: { fl: wheel, fr: wheel, rl: wheel, rr: wheel },
      notes: "",
    };
    const saved: SetupSnapshot = {
      ...snapshot,
      id: 7,
      createdAt: "2026-12-31T10:00:00.000",
      updatedAt: "2026-12-31T10:00:00.000",
    };
    mockedInvoke.mockResolvedValueOnce([saved]);
    mockedInvoke.mockResolvedValueOnce(saved);

    const listed = await listSetupSnapshots();
    expect(listed).toEqual([saved]);
    await saveSetupSnapshot(snapshot);
    await deleteSetupSnapshot(7);
    await exportTrendCsv("C:/tmp/trend.csv", "SET-1");
    await exportTrendCsv("C:/tmp/trend.csv", "SET-1", "Spa", "en-US");

    expect(mockedInvoke.mock.calls).toEqual([
      ["list_setup_snapshots"],
      ["save_setup_snapshot", { snapshot }],
      ["delete_setup_snapshot", { id: 7 }],
      ["export_trend_csv", { filePath: "C:/tmp/trend.csv", tyreSetCode: "SET-1" }],
      [
        "export_trend_csv",
        {
          filePath: "C:/tmp/trend.csv",
          tyreSetCode: "SET-1",
          trackName: "Spa",
          locale: "en-US",
        },
      ],
    ]);
  });

  it("passes locale to restore/import only when provided and accepts sort fields", async () => {
    await restoreDatabase("C:/tmp/backup.db");
    await restoreDatabase("C:/tmp/backup.db", "ja-JP");
    await importLogsCsv("C:/tmp/logs.csv");
    await importLogsCsv("C:/tmp/logs.csv", "de-DE");

    const filter: LogQueryFilter = {
      sortBy: "trackName",
      sortDir: "asc",
    };
    expect(filter.sortDir).toBe("asc");

    expect(mockedInvoke.mock.calls).toEqual([
      ["restore_database", { filePath: "C:/tmp/backup.db" }],
      ["restore_database", { filePath: "C:/tmp/backup.db", locale: "ja-JP" }],
      ["import_logs_csv", { filePath: "C:/tmp/logs.csv" }],
      ["import_logs_csv", { filePath: "C:/tmp/logs.csv", locale: "de-DE" }],
    ]);
  });
});
