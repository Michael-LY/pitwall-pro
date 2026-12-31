import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getTyreSetTrendReport,
  getTyreSetsSummary,
  previewEventReport,
  seedDemoTrendLogs,
} from "../api/tauri";
import { ReportExportModal } from "../components/ReportExportModal";
import { TrendAnalyticsTab } from "../components/TrendAnalyticsTab";
import { I18nProvider } from "../i18n";
import type {
  EventReportPreview,
  TrendNode,
  TyrePreset,
  TyreSetSummary,
  TyreSetTrendReport,
} from "../types/telemetry";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  getTyreSetTrendReport: vi.fn(),
  getTyreSetsSummary: vi.fn(),
  seedDemoTrendLogs: vi.fn(),
  previewEventReport: vi.fn(),
  exportEventReportHtml: vi.fn(),
  exportTrendCsv: vi.fn(),
  isTauriRuntime: vi.fn(() => true),
}));

const mockedGetTrend = vi.mocked(getTyreSetTrendReport);
const mockedGetSets = vi.mocked(getTyreSetsSummary);
const mockedSeedDemo = vi.mocked(seedDemoTrendLogs);
const mockedPreviewReport = vi.mocked(previewEventReport);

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

function makeTrendNode(index: number): TrendNode {
  const pt = {
    coldBar: 1.44,
    hotTargetBar: 1.85,
    hotActualBar: 1.84,
    deltaPBar: 0.4,
    avgTyreTempC: 86,
  };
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
    fl: pt,
    fr: pt,
    rl: pt,
    rr: pt,
    avg: pt,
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

function makePreview(): EventReportPreview {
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
  };
}

function renderTrend(locale: "en-US" | "ja-JP" | "de-DE" | "zh-CN") {
  return render(
    <I18nProvider locale={locale}>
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
}

describe("TrendAnalyticsTab R², track temp slope, hit-rate window, and locale", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSets.mockResolvedValue([makeSet()]);
    mockedGetTrend.mockResolvedValue(makeReport({ nodes: [] }));
    mockedSeedDemo.mockResolvedValue(8);
    mockedPreviewReport.mockResolvedValue(makePreview());
  });

  it("passes the active UI locale to seedDemoTrendLogs", async () => {
    renderTrend("ja-JP");

    const seedBtn = await screen.findByRole("button", { name: /デモデータ/ });
    fireEvent.click(seedBtn);

    await waitFor(() => {
      expect(mockedSeedDemo).toHaveBeenCalledWith("SET-01", "ja-JP");
    });
  });

  it("displays R² goodness-of-fit and per-+10°C track temperature slope", async () => {
    mockedGetTrend.mockResolvedValueOnce(
      makeReport({
        rSquared: 0.9375,
        trackTempSlopeBarPerC: 0.0123,
      })
    );
    renderTrend("en-US");

    await waitFor(() => {
      expect(screen.getByText("R² = 0.94")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Track temp slope: +0.12 bar per +10°C")
    ).toBeInTheDocument();
  });

  it("shows — for R² and track temp slope when values are null or non-finite", async () => {
    mockedGetTrend.mockResolvedValueOnce(
      makeReport({
        rSquared: null,
        trackTempSlopeBarPerC: null,
        slopeBarPerC: null,
        slopePer10CBar: null,
      })
    );
    const first = renderTrend("en-US");

    await waitFor(() => {
      expect(screen.getByText("R² = —")).toBeInTheDocument();
    });
    expect(screen.getByText("Track temp slope: —")).toBeInTheDocument();
    first.unmount();

    mockedGetTrend.mockResolvedValueOnce(
      makeReport({
        rSquared: Number.NaN,
        trackTempSlopeBarPerC: Number.NaN,
        slopeBarPerC: null,
        slopePer10CBar: null,
      })
    );
    renderTrend("en-US");

    await waitFor(() => {
      expect(screen.getByText("R² = —")).toBeInTheDocument();
    });
    expect(screen.getByText("Track temp slope: —")).toBeInTheDocument();
  });

  it("states hit rate uses the current preset hot window when compound matches", async () => {
    mockedGetTrend.mockResolvedValueOnce(
      makeReport({ tyreCompound: "Pirelli P Zero DHF" })
    );
    renderTrend("en-US");

    await waitFor(() => {
      expect(
        screen.getByText("Based on current preset hot window: 1.80 – 1.88 bar")
      ).toBeInTheDocument();
    });
  });

  it("states hit rate falls back to ±0.03 bar when compound does not match", async () => {
    mockedGetTrend.mockResolvedValueOnce(
      makeReport({ tyreCompound: "Unknown Slick" })
    );
    renderTrend("en-US");

    await waitFor(() => {
      expect(
        screen.getByText("Based on default ±0.03 bar around hot target")
      ).toBeInTheDocument();
    });
  });

  it("explains the report hit-rate window rule in ReportExportModal", async () => {
    render(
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

    expect(
      await screen.findByText(
        "Uses the matched compound preset's hot-pressure window; falls back to target ±0.03 bar."
      )
    ).toBeInTheDocument();
  });
});
