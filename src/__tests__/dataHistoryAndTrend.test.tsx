import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { save } from "@tauri-apps/plugin-dialog";
import {
  deleteMeasurementLog,
  deleteMeasurementLogsBatch,
  deleteTyreSet,
  exportLogsCsv,
  exportTrendCsv,
  getTyreSetsSummary,
  getTyreSetTrendReport,
  isTauriRuntime,
  listLogFilterOptions,
  queryMeasurementLogs,
  queryMeasurementLogsPaged,
  saveMeasurementLog,
  seedDemoTrendLogs,
  updateMeasurementLog,
  updateTyreSet,
} from "../api/tauri";
import { HistoryLogTab } from "../components/HistoryLogTab";
import { TrendAnalyticsTab } from "../components/TrendAnalyticsTab";
import { I18nProvider } from "../i18n";
import type {
  MeasurementLog,
  PagedMeasurementLogs,
  TrendNode,
  TyrePreset,
  TyreSetSummary,
  TyreSetTrendReport,
} from "../types/telemetry";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  queryMeasurementLogs: vi.fn(),
  queryMeasurementLogsPaged: vi.fn(),
  listLogFilterOptions: vi.fn(),
  getTyreSetsSummary: vi.fn(),
  deleteMeasurementLog: vi.fn(),
  deleteMeasurementLogsBatch: vi.fn(),
  deleteTyreSet: vi.fn(),
  updateTyreSet: vi.fn(),
  saveMeasurementLog: vi.fn(),
  updateMeasurementLog: vi.fn(),
  exportLogsCsv: vi.fn(),
  exportTrendCsv: vi.fn(),
  getTyreSetTrendReport: vi.fn(),
  isTauriRuntime: vi.fn(),
  seedDemoTrendLogs: vi.fn(),
}));

const mockedSave = vi.mocked(save);
const mockedQueryLogs = vi.mocked(queryMeasurementLogs);
const mockedQueryPaged = vi.mocked(queryMeasurementLogsPaged);
const mockedListOptions = vi.mocked(listLogFilterOptions);
const mockedGetSets = vi.mocked(getTyreSetsSummary);
const mockedDeleteLog = vi.mocked(deleteMeasurementLog);
const mockedDeleteBatch = vi.mocked(deleteMeasurementLogsBatch);
const mockedDeleteSet = vi.mocked(deleteTyreSet);
const mockedUpdateSet = vi.mocked(updateTyreSet);
const mockedSaveLog = vi.mocked(saveMeasurementLog);
const mockedUpdateLog = vi.mocked(updateMeasurementLog);
const mockedExportCsv = vi.mocked(exportLogsCsv);
const mockedExportTrendCsv = vi.mocked(exportTrendCsv);
const mockedGetTrend = vi.mocked(getTyreSetTrendReport);
const mockedIsTauri = vi.mocked(isTauriRuntime);
const mockedSeedDemo = vi.mocked(seedDemoTrendLogs);

function mockLogs(rows: MeasurementLog[]) {
  mockedQueryPaged.mockResolvedValue({ items: rows, total: rows.length });
  mockedQueryLogs.mockResolvedValue(rows);
}

const TEST_PRESET: TyrePreset = {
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

function makeLog(overrides: Partial<MeasurementLog> = {}): MeasurementLog {
  return {
    id: 1,
    logDate: "2026-12-10",
    logTime: "10:00",
    trackName: "Suzuka",
    sessionName: "FP1",
    stage: "HOT_PIT_IN",
    tyreSetCode: "SET-01",
    tyreCompound: "Pirelli P Zero DHF",
    ambientTempC: 24.5,
    trackTempC: 36.2,
    atmPressureBar: 1.013,
    fl: { coldBar: 1.42, hotTargetBar: 1.85, hotActualBar: 1.86, tempI: 90, tempM: 86, tempO: 82 },
    fr: { coldBar: 1.44, hotTargetBar: 1.85, hotActualBar: 1.84, tempI: 89, tempM: 85, tempO: 81 },
    rl: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: 1.82, tempI: 88, tempM: 84, tempO: 80 },
    rr: { coldBar: 1.41, hotTargetBar: 1.85, hotActualBar: 1.83, tempI: 87, tempM: 83, tempO: 79 },
    notes: "Balanced car",
    ...overrides,
  };
}

function makeSet(overrides: Partial<TyreSetSummary> = {}): TyreSetSummary {
  return {
    id: 1,
    setCode: "SET-01",
    compound: "Pirelli P Zero DHF",
    createdDate: "2026-12-01",
    notes: "",
    heatCycles: 3,
    totalLogs: 6,
    lastUsedDate: "2026-12-10",
    ...overrides,
  };
}

function makeTrendNode(index: number, overrides: Partial<TrendNode> = {}): TrendNode {
  const pt = (offset = 0) => ({
    coldBar: 1.44 + offset,
    hotTargetBar: 1.85,
    hotActualBar: 1.84 + offset,
    deltaPBar: 0.4,
    avgTyreTempC: 86,
  });
  return {
    index,
    heatCycleLabel: `HC${index + 1}`,
    logDate: `2026-12-1${index % 10}`,
    logTime: `1${index % 10}:00`,
    trackName: "Suzuka",
    sessionName: `FP${index + 1}`,
    ambientTempC: 22 + index,
    trackTempC: 32 + index * 3,
    atmPressureBar: 1.013,
    fl: pt(0.01),
    fr: pt(0.0),
    rl: pt(-0.01),
    rr: pt(0.0),
    avg: pt(0.0),
    ...overrides,
  };
}

function makeReport(overrides: Partial<TyreSetTrendReport> = {}): TyreSetTrendReport {
  return {
    tyreSetCode: "SET-01",
    tyreCompound: "Pirelli P Zero DHF",
    totalHeatCycles: 2,
    avgDeltaPBar: 0.4,
    windowHitRatePct: 80.0,
    slopeBarPerC: 0.0082,
    slopePer10CBar: 0.082,
    nodes: [makeTrendNode(0), makeTrendNode(1)],
    ...overrides,
  };
}

describe("HistoryLogTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSets.mockResolvedValue([makeSet()]);
    mockedQueryPaged.mockResolvedValue({ items: [], total: 0 });
    mockedListOptions.mockResolvedValue({
      tracks: [],
      sessions: [],
      tyreSetCodes: [],
    });
    mockedQueryLogs.mockResolvedValue([]);
    mockedDeleteLog.mockResolvedValue(undefined);
    mockedDeleteBatch.mockResolvedValue(0);
    mockedDeleteSet.mockResolvedValue(undefined);
    mockedUpdateSet.mockResolvedValue(makeSet());
    mockedSaveLog.mockResolvedValue(makeLog());
    mockedUpdateLog.mockResolvedValue(makeLog());
    mockedExportCsv.mockResolvedValue(3);
    mockedSave.mockResolvedValue("C:/tmp/export.csv");
  });

  it("links filter labels via htmlFor, supports sorting with deterministic id tie-break, and paginates large datasets", async () => {
    const manyLogs = Array.from({ length: 65 }, (_, idx) =>
      makeLog({
        id: idx + 1,
        logDate: "2026-12-10",
        logTime: "10:00",
        sessionName: `S${idx + 1}`,
      })
    );
    const serverOrder = [...manyLogs].sort((a, b) => b.id - a.id);
    mockedQueryPaged.mockImplementation(async (filter) => {
      const offset = filter.offset ?? 0;
      const limit = filter.limit ?? 50;
      return {
        items: serverOrder.slice(offset, offset + limit),
        total: serverOrder.length,
      };
    });
    mockedListOptions.mockResolvedValue({
      tracks: ["Suzuka"],
      sessions: ["S1", "S2"],
      tyreSetCodes: ["SET-01"],
    });

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/#65 · 2026-12-10 10:00/)).toBeInTheDocument();
    });

    // First backend page (limit 50, offset 0) rendered with the default server sort
    expect(mockedQueryPaged).toHaveBeenCalledTimes(1);
    expect(mockedQueryPaged.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        limit: 50,
        offset: 0,
        sortBy: "dateTime",
        sortDir: "desc",
      })
    );
    expect(screen.getAllByRole("article")).toHaveLength(50);
    expect(screen.queryByText(/#1 · 2026-12-10 10:00/)).not.toBeInTheDocument();
    expect(screen.getByText("Showing 50 of 65")).toBeInTheDocument();

    // Associated labels exist
    expect(screen.getByLabelText("Tyre Set Code")).toBeInTheDocument();
    expect(screen.getByLabelText("Session")).toBeInTheDocument();
    expect(screen.getByLabelText("Circuit")).toBeInTheDocument();
    expect(screen.getByLabelText("Start Date")).toBeInTheDocument();
    expect(screen.getByLabelText("End Date")).toBeInTheDocument();
    expect(screen.getByLabelText("Keyword (Compound / Notes)")).toBeInTheDocument();
    expect(screen.getByLabelText("Sort by")).toBeInTheDocument();

    // Changing the sort column refetches from the server at offset 0
    fireEvent.change(screen.getByLabelText("Sort by"), {
      target: { value: "trackName" },
    });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(2);
    });
    expect(mockedQueryPaged.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        limit: 50,
        offset: 0,
        sortBy: "trackName",
        sortDir: "desc",
      })
    );

    // Toggling the direction also refetches from offset 0
    fireEvent.click(screen.getByRole("button", { name: "Sort direction" }));
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(3);
    });
    expect(mockedQueryPaged.mock.calls[2][0]).toEqual(
      expect.objectContaining({
        limit: 50,
        offset: 0,
        sortBy: "trackName",
        sortDir: "asc",
      })
    );

    // Load more -> requests next page incrementally and appends, keeping the sort
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(65);
    });
    expect(mockedQueryPaged.mock.calls[3][0]).toEqual(
      expect.objectContaining({
        limit: 50,
        offset: 50,
        sortBy: "trackName",
        sortDir: "asc",
      })
    );
    expect(screen.getByText("Showing 65 of 65")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Load more" })
    ).not.toBeInTheDocument();
  });

  it("sorts the legacy fallback path client-side so browser preview ordering still matches the server whitelist", async () => {
    mockedQueryPaged.mockRejectedValue(new Error("command not found"));
    mockedQueryLogs.mockResolvedValue([
      makeLog({ id: 1, trackName: "Spa" }),
      makeLog({ id: 2, trackName: "Monza" }),
      makeLog({ id: 3, trackName: "Suzuka" }),
    ]);

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(3);
    });
    expect(screen.getAllByRole("article")[0]).toHaveTextContent("Suzuka");

    fireEvent.change(screen.getByLabelText("Sort by"), {
      target: { value: "trackName" },
    });
    await waitFor(() => {
      expect(mockedQueryLogs).toHaveBeenCalledTimes(2);
    });
    expect(mockedQueryLogs.mock.calls[1][0]).toEqual(
      expect.objectContaining({ sortBy: "trackName", sortDir: "desc" })
    );
    await waitFor(() => {
      expect(screen.getAllByRole("article")[0]).toHaveTextContent("Suzuka");
    });
    expect(screen.getAllByRole("article")[2]).toHaveTextContent("Monza");

    fireEvent.click(screen.getByRole("button", { name: "Sort direction" }));
    await waitFor(() => {
      expect(mockedQueryLogs).toHaveBeenCalledTimes(3);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("article")[0]).toHaveTextContent("Monza");
    });
  });

  it("shows invalid date range warning and preserves exact null fields on backfill", async () => {
    const coldLog = makeLog({
      id: 99,
      stage: "COLD_SET",
      fl: { coldBar: 1.38, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      fr: { coldBar: 1.4, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      rl: { coldBar: 1.35, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      rr: { coldBar: 1.36, hotTargetBar: 1.85, hotActualBar: null, tempI: null, tempM: null, tempO: null },
    });
    mockLogs([coldLog]);
    const onBackfill = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={onBackfill}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    const loadBtn = await screen.findByRole("button", { name: /Load to Workbench/i });
    fireEvent.click(loadBtn);
    expect(onBackfill).toHaveBeenCalledTimes(1);
    expect(onBackfill).toHaveBeenCalledWith(coldLog);
    expect(onBackfill.mock.calls[0][0].fl.hotActualBar).toBeNull();
    expect(onBackfill.mock.calls[0][0].fl.tempI).toBeNull();

    // Invalid date range shows inline alert
    fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("End Date"), { target: { value: "2026-12-10" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Start date is after end date"
    );
  });

  it("handles delete confirm, Escape cancel, double-click prevention, and non-finite rendering safely", async () => {
    const corruptLog = makeLog({
      id: 7,
      ambientTempC: Number.NaN,
      trackTempC: Number.POSITIVE_INFINITY,
      atmPressureBar: Number.NaN,
      fl: { coldBar: Number.NaN, hotTargetBar: 1.85, hotActualBar: Number.NaN, tempI: Number.NaN, tempM: 84, tempO: 80 },
    });
    mockLogs([corruptLog]);

    let resolveDelete!: () => void;
    mockedDeleteLog.mockImplementation(
      () => new Promise<void>((res) => { resolveDelete = res; })
    );

    const onNotify = vi.fn();
    const onDataChanged = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={onDataChanged}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    const delBtn = await screen.findByRole("button", { name: /Delete this telemetry record #7/i });
    expect(document.body.textContent).not.toContain("NaN");
    expect(document.body.textContent).not.toContain("Infinity");

    // Request delete then cancel via Escape
    fireEvent.click(delBtn);
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();

    // Request delete and double-click Confirm synchronously
    fireEvent.click(screen.getByRole("button", { name: /Delete this telemetry record #7/i }));
    const confirmBtn = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(mockedDeleteLog).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
    });
    await waitFor(() => {
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
  });

  it("shows error state with Retry on load failure and guards CSV export double-click", async () => {
    mockedQueryPaged.mockRejectedValueOnce(new Error("sqlite locked"));
    mockedQueryLogs.mockRejectedValueOnce(new Error("sqlite locked"));
    const onNotify = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to load telemetry logs");
    expect(alert).toHaveTextContent("sqlite locked");
    expect(screen.queryByText("No telemetry logs recorded yet")).not.toBeInTheDocument();

    mockedQueryPaged.mockResolvedValueOnce({ items: [makeLog()], total: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByText(/#1 · 2026-12-10 10:00/)).toBeInTheDocument();
    });

    // Double-click Export CSV -> dialog invoked only once
    let resolveSave!: (p: string | null) => void;
    mockedSave.mockImplementation(
      () => new Promise<string | null>((res) => { resolveSave = res; })
    );
    const exportBtn = screen.getByRole("button", { name: /Export Excel CSV/i });
    fireEvent.click(exportBtn);
    fireEvent.click(exportBtn);
    expect(mockedSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave(null);
    });
    expect(mockedExportCsv).not.toHaveBeenCalled();

    // Error during CSV export notifies user
    mockedSave.mockResolvedValueOnce("C:/tmp/out.csv");
    mockedExportCsv.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getByRole("button", { name: /Export Excel CSV/i }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith("error", expect.stringContaining("disk full"));
    });
  });

  it("ignores stale async query responses that resolve out of order", async () => {
    let resolveFirst!: (page: PagedMeasurementLogs) => void;
    let resolveSecond!: (page: PagedMeasurementLogs) => void;

    mockedQueryPaged
      .mockImplementationOnce(
        () => new Promise<PagedMeasurementLogs>((res) => { resolveFirst = res; })
      )
      .mockImplementationOnce(
        () => new Promise<PagedMeasurementLogs>((res) => { resolveSecond = res; })
      );

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    // Wait for first debounced query to fire
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(1);
    });

    // Trigger a newer filter query
    fireEvent.change(screen.getByLabelText("Keyword (Compound / Notes)"), {
      target: { value: "fresh" },
    });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(2);
    });

    // Second resolves first with #2
    await act(async () => {
      resolveSecond({
        items: [makeLog({ id: 2, sessionName: "NEW_RESULT" })],
        total: 1,
      });
    });
    await waitFor(() => {
      expect(screen.getByText("NEW_RESULT")).toBeInTheDocument();
    });

    // First resolves later with stale #1 -> must be ignored
    await act(async () => {
      resolveFirst({
        items: [makeLog({ id: 1, sessionName: "STALE_RESULT" })],
        total: 1,
      });
    });
    expect(screen.queryByText("STALE_RESULT")).not.toBeInTheDocument();
    expect(screen.getByText("NEW_RESULT")).toBeInTheDocument();
  });

  it("passes the selected stage filter to queryMeasurementLogsPaged", async () => {
    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(1);
    });
    expect(mockedQueryPaged.mock.calls[0][0]).toEqual(
      expect.objectContaining({ stage: null, limit: 50, offset: 0 })
    );

    fireEvent.change(screen.getByLabelText("Stage"), {
      target: { value: "HOT_PIT_IN" },
    });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(2);
    });
    expect(mockedQueryPaged.mock.calls[1][0]).toEqual(
      expect.objectContaining({ stage: "HOT_PIT_IN", limit: 50, offset: 0 })
    );

    fireEvent.change(screen.getByLabelText("Stage"), {
      target: { value: "POST_BLEED" },
    });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(3);
    });
    expect(mockedQueryPaged.mock.calls[2][0]).toEqual(
      expect.objectContaining({ stage: "POST_BLEED", limit: 50, offset: 0 })
    );
  });

  it("drives filter dropdowns from listLogFilterOptions, resets offset on filter change, and exports all filtered logs", async () => {
    mockedListOptions.mockResolvedValue({
      tracks: ["Suzuka", "Spa"],
      sessions: ["FP1", "Q1"],
      tyreSetCodes: ["SET-01", "SET-02"],
    });
    const pageOne = Array.from({ length: 50 }, (_, idx) =>
      makeLog({
        id: 60 - idx,
        trackName: "Suzuka",
        sessionName: "FP1",
        tyreSetCode: "SET-01",
      })
    );
    const pageTwo = Array.from({ length: 10 }, (_, idx) =>
      makeLog({
        id: 10 - idx,
        trackName: "Suzuka",
        sessionName: "FP1",
        tyreSetCode: "SET-01",
      })
    );
    mockedQueryPaged.mockImplementation(async (filter) => {
      const offset = filter.offset ?? 0;
      return offset === 0
        ? { items: pageOne, total: 60 }
        : { items: pageTwo, total: 60 };
    });
    const onNotify = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Showing 50 of 60")).toBeInTheDocument();
    });

    // Options come from the full database, not only the current page
    const trackSelect = screen.getByLabelText("Circuit") as HTMLSelectElement;
    expect(
      within(trackSelect).getByRole("option", { name: "Spa" })
    ).toBeInTheDocument();
    expect(
      within(screen.getByLabelText("Session")).getByRole("option", {
        name: "Q1",
      })
    ).toBeInTheDocument();
    expect(
      within(screen.getByLabelText("Tyre Set Code")).getByRole("option", {
        name: "SET-02",
      })
    ).toBeInTheDocument();

    // Load second page, then change filters -> offset resets to 0
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(60);
    });
    expect(mockedQueryPaged.mock.calls[1][0]).toEqual(
      expect.objectContaining({ limit: 50, offset: 50 })
    );

    fireEvent.change(trackSelect, { target: { value: "Spa" } });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(3);
    });
    expect(mockedQueryPaged.mock.calls[2][0]).toEqual(
      expect.objectContaining({ trackName: "Spa", limit: 50, offset: 0 })
    );

    fireEvent.change(screen.getByLabelText("Session"), {
      target: { value: "Q1" },
    });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(4);
    });
    expect(mockedQueryPaged.mock.calls[3][0]).toEqual(
      expect.objectContaining({
        trackName: "Spa",
        sessionName: "Q1",
        offset: 0,
      })
    );

    fireEvent.change(screen.getByLabelText("Tyre Set Code"), {
      target: { value: "SET-02" },
    });
    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(5);
    });
    expect(mockedQueryPaged.mock.calls[4][0]).toEqual(
      expect.objectContaining({
        trackName: "Spa",
        sessionName: "Q1",
        tyreSetCode: "SET-02",
        offset: 0,
      })
    );

    // CSV export still exports every log matching the current filter (no paging)
    fireEvent.click(screen.getByRole("button", { name: /Export Excel CSV/i }));
    await waitFor(() => {
      expect(mockedExportCsv).toHaveBeenCalledTimes(1);
    });
    const [exportFilter, exportPath] = mockedExportCsv.mock.calls[0];
    expect(exportPath).toBe("C:/tmp/export.csv");
    expect(exportFilter).toEqual(
      expect.objectContaining({
        trackName: "Spa",
        sessionName: "Q1",
        tyreSetCode: "SET-02",
        locale: "en-US",
      })
    );
    expect(exportFilter.limit).toBeUndefined();
    expect(exportFilter.offset).toBeUndefined();
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("3")
      );
    });
  });

  it("handles malformed paged responses and falls back to legacy queryMeasurementLogs when paging is unavailable", async () => {
    mockedQueryPaged.mockResolvedValueOnce({
      items: null,
      total: Number.NaN,
    } as unknown as PagedMeasurementLogs);

    const first = render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(mockedQueryPaged).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByText("No telemetry logs recorded yet")).toBeInTheDocument();
    });
    first.unmount();

    mockedQueryPaged.mockRejectedValueOnce(new Error("command not found"));
    mockedQueryLogs.mockResolvedValueOnce([
      makeLog({ id: 5, sessionName: "LEGACY" }),
    ]);

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("LEGACY")).toBeInTheDocument();
    });
    expect(screen.getByText("Showing 1 of 1")).toBeInTheDocument();
  });

  it("opens the edit modal prefilled from a log row and saves through updateMeasurementLog", async () => {
    const log = makeLog({
      id: 21,
      trackName: "Monza",
      sessionName: "FP2",
      notes: "initial note",
    });
    mockLogs([log]);
    mockedUpdateLog.mockResolvedValue({ ...log, notes: "edited note" });

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    const editBtn = await screen.findByRole("button", {
      name: /Edit this telemetry record #21/i,
    });
    fireEvent.click(editBtn);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Edit Telemetry Log")).toBeInTheDocument();
    expect(
      (within(dialog).getByLabelText("Engineer Notes / Driver Feedback") as HTMLTextAreaElement).value
    ).toBe("initial note");
    expect((within(dialog).getByLabelText("Circuit") as HTMLInputElement).value).toBe("Monza");
    expect((within(dialog).getByLabelText("Session") as HTMLInputElement).value).toBe("FP2");
    expect((within(dialog).getByLabelText("Tyre Set Code") as HTMLInputElement).value).toBe("SET-01");
    const coldInputs = within(dialog).getAllByLabelText("Cold (bar)");
    expect((coldInputs[0] as HTMLInputElement).value).toBe("1.42");

    fireEvent.change(
      within(dialog).getByLabelText("Engineer Notes / Driver Feedback"),
      { target: { value: "edited note" } }
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Update Telemetry Log" })
    );

    await waitFor(() => {
      expect(mockedUpdateLog).toHaveBeenCalledTimes(1);
    });
    expect(mockedUpdateLog).toHaveBeenCalledWith(
      21,
      expect.objectContaining({
        trackName: "Monza",
        sessionName: "FP2",
        notes: "edited note",
        stage: "HOT_PIT_IN",
      })
    );
    expect(mockedSaveLog).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("supports multi-select batch delete with a second confirmation and refreshes", async () => {
    mockLogs([
      makeLog({ id: 1, sessionName: "S1" }),
      makeLog({ id: 2, sessionName: "S2" }),
    ]);
    mockedDeleteBatch.mockResolvedValue(2);
    const onDataChanged = vi.fn();
    const onNotify = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={onDataChanged}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    await screen.findByText("S1");
    expect(screen.getByRole("button", { name: /Batch Delete \(0\)/i })).toBeDisabled();

    fireEvent.click(screen.getByLabelText("Select telemetry record #1"));
    fireEvent.click(screen.getByLabelText("Select telemetry record #2"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();

    const batchBtn = screen.getByRole("button", { name: /Batch Delete \(2\)/i });
    expect(batchBtn).toBeEnabled();
    fireEvent.click(batchBtn);
    expect(mockedDeleteBatch).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Delete 2 selected telemetry records\?/)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Confirm Batch Delete" })
    );
    await waitFor(() => {
      expect(mockedDeleteBatch).toHaveBeenCalledWith([1, 2]);
    });
    await waitFor(() => {
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
    expect(onNotify).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("Deleted 2 telemetry records")
    );
  });

  it("edits a tyre set via updateTyreSet", async () => {
    mockedGetSets.mockResolvedValue([
      makeSet({ id: 5, setCode: "SET-05", compound: "Old", notes: "old" }),
    ]);
    mockedUpdateSet.mockResolvedValue(
      makeSet({ id: 5, setCode: "SET-06", compound: "New", notes: "new" })
    );
    const onDataChanged = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={onDataChanged}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit tyre set SET-05" })
    );
    const dialog = screen.getByRole("dialog");
    expect((within(dialog).getByLabelText("Set Code") as HTMLInputElement).value).toBe("SET-05");
    expect((within(dialog).getByLabelText("Compound") as HTMLInputElement).value).toBe("Old");
    expect((within(dialog).getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("old");

    fireEvent.change(within(dialog).getByLabelText("Set Code"), {
      target: { value: "SET-06" },
    });
    fireEvent.change(within(dialog).getByLabelText("Compound"), {
      target: { value: "New" },
    });
    fireEvent.change(within(dialog).getByLabelText("Notes"), {
      target: { value: "new" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Set" }));

    await waitFor(() => {
      expect(mockedUpdateSet).toHaveBeenCalledWith(5, "SET-06", "New", "new");
    });
    await waitFor(() => {
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("deletes empty sets directly and requires explicit confirmation for cascade delete", async () => {
    mockedGetSets.mockResolvedValue([
      makeSet({ id: 1, setCode: "EMPTY-1", totalLogs: 0 }),
      makeSet({ id: 2, setCode: "FULL-1", totalLogs: 4 }),
    ]);
    mockedDeleteSet.mockResolvedValue(undefined);
    const onDataChanged = vi.fn();

    render(
      <I18nProvider locale="en-US">
        <HistoryLogTab
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onBackfillLog={vi.fn()}
          onDataChanged={onDataChanged}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete tyre set EMPTY-1" })
    );
    await waitFor(() => {
      expect(mockedDeleteSet).toHaveBeenCalledWith(1, false);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockedGetSets).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Set with logs: cancel rejects without deleting
    fireEvent.click(
      screen.getByRole("button", { name: "Delete tyre set FULL-1" })
    );
    const confirmDialog = screen.getByRole("alertdialog");
    expect(confirmDialog).toHaveTextContent("FULL-1");
    expect(confirmDialog).toHaveTextContent("4 linked telemetry logs");
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Cancel" })
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockedDeleteSet).toHaveBeenCalledTimes(1);

    // Confirm cascade delete
    fireEvent.click(
      screen.getByRole("button", { name: "Delete tyre set FULL-1" })
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Confirm Cascade Delete",
      })
    );
    await waitFor(() => {
      expect(mockedDeleteSet).toHaveBeenCalledWith(2, true);
    });
  });
});

describe("TrendAnalyticsTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSets.mockResolvedValue([makeSet()]);
    mockedGetTrend.mockResolvedValue(makeReport({ nodes: [] }));
    mockedSeedDemo.mockResolvedValue(8);
    mockedIsTauri.mockReturnValue(true);
    mockedExportTrendCsv.mockResolvedValue(12);
    mockedSave.mockResolvedValue("C:/tmp/pitwall-trend-SET-01.csv");
  });

  it("exports a trend CSV with the active locale and notifies the row count", async () => {
    const onNotify = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(mockedGetTrend).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export Trend CSV" }));

    await waitFor(() => {
      expect(mockedExportTrendCsv).toHaveBeenCalledWith(
        "C:/tmp/pitwall-trend-SET-01.csv",
        "SET-01",
        null,
        "en-US"
      );
    });
    expect(mockedSave).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultPath: "pitwall-trend-SET-01.csv",
        filters: [{ name: "CSV", extensions: ["csv"] }],
      })
    );
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("12")
      );
    });
  });

  it("notifies export failures and degrades gracefully outside the Tauri runtime", async () => {
    const onNotify = vi.fn();
    const first = render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    mockedExportTrendCsv.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getByRole("button", { name: "Export Trend CSV" }));
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("disk full")
      );
    });
    first.unmount();

    mockedIsTauri.mockReturnValue(false);
    const browserNotify = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={browserNotify}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Export Trend CSV" }));
    expect(browserNotify).toHaveBeenCalledWith(
      "info",
      "Trend CSV export is only available in the desktop app"
    );
    expect(mockedSave).toHaveBeenCalledTimes(1);
  });

  it("renders 0-node and 1-node empty states and prevents demo seed double-click", async () => {
    mockedGetTrend.mockResolvedValueOnce(makeReport({ nodes: [makeTrendNode(0)] }));
    let resolveSeed!: (count: number) => void;
    mockedSeedDemo.mockImplementation(
      () => new Promise<number>((res) => { resolveSeed = res; })
    );

    const onNotify = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={onNotify}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/min 2 required/i)).toBeInTheDocument();
    });
    expect(screen.getByText("1")).toBeInTheDocument();

    const seedBtn = screen.getByRole("button", { name: /Generate 6 Demo Sessions/i });
    fireEvent.click(seedBtn);
    fireEvent.click(seedBtn);
    expect(mockedSeedDemo).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSeed(8);
    });
    await waitFor(() => {
      expect(onNotify).toHaveBeenCalledWith(
        "success",
        expect.stringContaining("8 demo sessions")
      );
    });
  });

  it("formats slopePer10CBar, negative avgDeltaPBar without +-, and non-finite KPIs safely", async () => {
    mockedGetTrend.mockResolvedValueOnce(
      makeReport({
        avgDeltaPBar: -0.05,
        windowHitRatePct: Number.NaN,
        slopeBarPerC: -0.0042,
        slopePer10CBar: -0.042,
        nodes: [makeTrendNode(0), makeTrendNode(1)],
      })
    );

    render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("-0.04 bar per +10°C")).toBeInTheDocument();
    });
    expect(screen.getByText("-0.05")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("+-0.05");
    expect(document.body.textContent).not.toContain("NaN");

    // Toggle corner view & X-axis mode buttons with aria-pressed
    const fourBtn = screen.getByRole("button", { name: /4-Wheel Overlay/i });
    fireEvent.click(fourBtn);
    expect(fourBtn).toHaveAttribute("aria-pressed", "true");

    const trackTempBtn = screen.getByRole("button", { name: /Track Temp Asc/i });
    fireEvent.click(trackTempBtn);
    expect(trackTempBtn).toHaveAttribute("aria-pressed", "true");

    // Labels linked to selects
    expect(screen.getByLabelText("Tyre Set")).toBeInTheDocument();
    expect(screen.getByLabelText("Circuit Filter")).toBeInTheDocument();
  });

  it("shows error panel instead of demo seed button when query fails, and handles retry", async () => {
    mockedGetTrend.mockRejectedValueOnce(new Error("analytics timeout"));

    render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to load trend analytics");
    expect(alert).toHaveTextContent("analytics timeout");
    expect(
      screen.queryByRole("button", { name: /Generate 6 Demo Sessions/i })
    ).not.toBeInTheDocument();

    mockedGetTrend.mockResolvedValueOnce(
      makeReport({
        nodes: Array.from({ length: 80 }, (_, idx) => makeTrendNode(idx)),
      })
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByText(/Valid nodes: 80/i)).toBeInTheDocument();
    });
  });

  it("resets selectedTrack when activeSetCode changes and ignores stale trend responses", async () => {
    let resolveSet1!: (r: TyreSetTrendReport) => void;
    let resolveSet2!: (r: TyreSetTrendReport) => void;

    mockedGetSets.mockResolvedValue([
      makeSet({ id: 1, setCode: "SET-01" }),
      makeSet({ id: 2, setCode: "SET-02" }),
    ]);
    mockedGetTrend
      .mockImplementationOnce(
        () => new Promise<TyreSetTrendReport>((res) => { resolveSet1 = res; })
      )
      .mockImplementationOnce(
        () => new Promise<TyreSetTrendReport>((res) => { resolveSet2 = res; })
      );

    const { rerender } = render(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-01"
          activeTrackName="Suzuka"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    rerender(
      <I18nProvider locale="en-US">
        <TrendAnalyticsTab
          activePreset={TEST_PRESET}
          activeSetCode="SET-02"
          activeTrackName="Spa"
          refreshTick={0}
          onDataChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    await act(async () => {
      resolveSet2(makeReport({ tyreSetCode: "SET-02", totalHeatCycles: 9 }));
    });
    await waitFor(() => {
      expect(mockedGetTrend).toHaveBeenCalledTimes(2);
      expect(screen.getByText("9")).toBeInTheDocument();
    });
    expect(mockedGetTrend.mock.calls[0][0]).toBe("SET-01");
    expect(mockedGetTrend.mock.calls[1][0]).toBe("SET-02");

    await act(async () => {
      resolveSet1(makeReport({ tyreSetCode: "SET-01", totalHeatCycles: 99 }));
    });
    expect(screen.queryByText("99")).not.toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bpsi\b|°F|℉/i);
  });
});
