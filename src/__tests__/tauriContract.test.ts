import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  backupDatabase,
  deleteMeasurementLogsBatch,
  deleteTyreSet,
  exportCustomPresetsJson,
  importCustomPresetsJson,
  queryMeasurementLogs,
  seedDemoTrendLogs,
  updateMeasurementLog,
  updateTyreSet,
} from "../api/tauri";
import type {
  NewMeasurementLog,
  TyreSetTrendReport,
} from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

describe("backend-core IPC contract", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
  });

  it("invokes new commands with exact names and camelCase params", async () => {
    const log: NewMeasurementLog = {
      logDate: "2026-12-30",
      logTime: "10:00",
      trackName: "Spa",
      sessionName: "FP1",
      stage: "HOT_PIT_IN",
      tyreSetCode: "SET-9",
      tyreCompound: "Pirelli P Zero DHF",
      ambientTempC: 20,
      trackTempC: 30,
      atmPressureBar: 1.013,
      fl: {
        coldBar: 1.4,
        hotTargetBar: 1.85,
        hotActualBar: 1.85,
        tempI: 90,
        tempM: 86,
        tempO: 82,
      },
      fr: {
        coldBar: 1.4,
        hotTargetBar: 1.85,
        hotActualBar: 1.85,
        tempI: 90,
        tempM: 86,
        tempO: 82,
      },
      rl: {
        coldBar: 1.4,
        hotTargetBar: 1.85,
        hotActualBar: 1.85,
        tempI: 90,
        tempM: 86,
        tempO: 82,
      },
      rr: {
        coldBar: 1.4,
        hotTargetBar: 1.85,
        hotActualBar: 1.85,
        tempI: 90,
        tempM: 86,
        tempO: 82,
      },
      notes: "updated",
    };

    await updateMeasurementLog(5, log);
    await deleteMeasurementLogsBatch([1, 2, 3]);
    await updateTyreSet(9, "SET-9", "Slick", "note");
    await deleteTyreSet(9, true);
    await backupDatabase("C:/tmp/backup.db");
    await exportCustomPresetsJson("C:/tmp/presets.json");
    await importCustomPresetsJson("C:/tmp/presets.json");

    expect(mockedInvoke.mock.calls).toEqual([
      ["update_measurement_log", { id: 5, log }],
      ["delete_measurement_logs_batch", { ids: [1, 2, 3] }],
      [
        "update_tyre_set",
        { id: 9, setCode: "SET-9", compound: "Slick", notes: "note" },
      ],
      ["delete_tyre_set", { id: 9, force: true }],
      ["backup_database", { filePath: "C:/tmp/backup.db" }],
      ["export_custom_presets_json", { filePath: "C:/tmp/presets.json" }],
      ["import_custom_presets_json", { filePath: "C:/tmp/presets.json" }],
    ]);
  });

  it("supports optional locale, stage/limit/offset filter fields and report fields", async () => {
    await seedDemoTrendLogs("SET-1");
    await seedDemoTrendLogs("SET-1", "ja-JP");
    await queryMeasurementLogs({
      stage: "HOT_PIT_IN",
      limit: 10,
      offset: 5,
    });

    expect(mockedInvoke.mock.calls).toEqual([
      ["seed_demo_trend_logs", { tyreSetCode: "SET-1" }],
      ["seed_demo_trend_logs", { tyreSetCode: "SET-1", locale: "ja-JP" }],
      [
        "query_measurement_logs",
        { filter: { stage: "HOT_PIT_IN", limit: 10, offset: 5 } },
      ],
    ]);

    const report: TyreSetTrendReport = {
      tyreSetCode: "SET-1",
      tyreCompound: "Pirelli P Zero DHF",
      totalHeatCycles: 0,
      avgDeltaPBar: 0,
      windowHitRatePct: 0,
      slopeBarPerC: null,
      slopePer10CBar: null,
      rSquared: null,
      trackTempSlopeBarPerC: null,
      nodes: [],
    };
    expect(report.rSquared).toBeNull();
    expect(report.trackTempSlopeBarPerC).toBeNull();
  });
});
