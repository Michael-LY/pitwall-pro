import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  deleteSetupSnapshot,
  isTauriRuntime,
  listSetupSnapshots,
  saveSetupSnapshot,
} from "../api/tauri";
import { SetupSnapshotsModal } from "../components/SetupSnapshotsModal";
import { I18nProvider } from "../i18n";
import type {
  SetupSnapshot,
  SetupSnapshotWheel,
  WorkbenchState,
} from "../types/telemetry";

vi.mock("../api/tauri", () => ({
  listSetupSnapshots: vi.fn(),
  saveSetupSnapshot: vi.fn(),
  deleteSetupSnapshot: vi.fn(),
  isTauriRuntime: vi.fn(),
}));

const mockedList = vi.mocked(listSetupSnapshots);
const mockedSave = vi.mocked(saveSetupSnapshot);
const mockedDelete = vi.mocked(deleteSetupSnapshot);
const mockedIsTauri = vi.mocked(isTauriRuntime);

function snapshotWheel(coldBar: number): SetupSnapshotWheel {
  return { coldBar, hotTargetBar: 1.85, hotTempC: 85, kFactor: 0.0065 };
}

function makeSnapshot(overrides?: Partial<SetupSnapshot>): SetupSnapshot {
  return {
    id: 1,
    name: "Silverstone FP2",
    presetId: "pirelli_gt3_dhf",
    trackName: "Silverstone",
    tyreSetCode: "SET-07",
    calcDirection: "HotToCold",
    atmPressureBar: 1.013,
    ambientTempC: 18,
    trackTempC: 27,
    baseAmbientTempC: 20,
    targetAmbientTempC: 24,
    tempCompKFactor: 0.0065,
    coldTempC: 22,
    hotTempC: 88,
    wheels: {
      fl: snapshotWheel(1.41),
      fr: snapshotWheel(1.42),
      rl: snapshotWheel(1.43),
      rr: snapshotWheel(1.44),
    },
    notes: "stable rear",
    createdAt: "2026-12-01 09:00",
    updatedAt: "2026-12-02 10:30",
    ...overrides,
  };
}

function makeWorkbench(): WorkbenchState {
  const wheel = {
    coldBar: 1.41,
    hotTargetBar: 1.85,
    hotPredictedBar: 1.85,
    hotActualBar: 1.9,
    hotTempC: 86,
    kFactor: 0.0066,
    tempI: 88,
    tempM: 84,
    tempO: 80,
  };
  return {
    locale: "en-US",
    presetId: "pirelli_gt3_dhf",
    atmPressureBar: 0.899,
    trackName: "Spa",
    tyreSetCode: "SET-03",
    calcDirection: "ColdToHot",
    ambientTempC: 15,
    trackTempC: 22,
    baseAmbientTempC: 12,
    targetAmbientTempC: 20,
    tempCompKFactor: 0.0066,
    coldTempC: 20,
    hotTempC: 86,
    selectedWheel: "rl",
    wheels: { fl: wheel, fr: wheel, rl: wheel, rr: wheel },
  };
}

function renderModal(overrides?: {
  isOpen?: boolean;
  onNotify?: Mock<(type: "success" | "error" | "info", message: string) => void>;
  onApplySnapshot?: Mock<(snapshot: SetupSnapshot) => void>;
  onClose?: Mock<() => void>;
  activePresetId?: string;
}) {
  const onNotify =
    overrides?.onNotify ??
    vi.fn<(type: "success" | "error" | "info", message: string) => void>();
  const onApplySnapshot =
    overrides?.onApplySnapshot ?? vi.fn<(snapshot: SetupSnapshot) => void>();
  const onClose = overrides?.onClose ?? vi.fn<() => void>();
  render(
    <I18nProvider locale="en-US">
      <SetupSnapshotsModal
        isOpen={overrides?.isOpen ?? true}
        workbench={makeWorkbench()}
        onClose={onClose}
        onApplySnapshot={onApplySnapshot}
        onNotify={onNotify}
        activePresetId={overrides?.activePresetId ?? "pirelli_gt3_dhf"}
      />
    </I18nProvider>
  );
  return { onNotify, onApplySnapshot, onClose };
}

describe("SetupSnapshotsModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedIsTauri.mockReturnValue(true);
    mockedList.mockResolvedValue([makeSnapshot()]);
    mockedSave.mockResolvedValue(makeSnapshot({ id: 2, name: "Brand new" }));
    mockedDelete.mockResolvedValue(undefined);
  });

  it("renders nothing when closed and does not query snapshots", () => {
    const { container } = render(
      <I18nProvider locale="en-US">
        <SetupSnapshotsModal
          isOpen={false}
          workbench={makeWorkbench()}
          onClose={vi.fn()}
          onApplySnapshot={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );
    expect(container).toBeEmptyDOMElement();
    expect(mockedList).not.toHaveBeenCalled();
  });

  it("lists snapshots with track, tyre set, preset and 2-decimal cold pressures", async () => {
    renderModal();

    expect(await screen.findByText("Silverstone FP2")).toBeInTheDocument();
    expect(screen.getByText(/Track: Silverstone/)).toBeInTheDocument();
    expect(screen.getByText(/SET-07/)).toBeInTheDocument();
    expect(screen.getByText(/pirelli_gt3_dhf/)).toBeInTheDocument();
    expect(
      screen.getByText(/FL 1\.41.*FR 1\.42.*RL 1\.43.*RR 1\.44.*bar/)
    ).toBeInTheDocument();
    expect(screen.getByText(/2026-12-02 10:30/)).toBeInTheDocument();
    expect(mockedList).toHaveBeenCalledTimes(1);
  });

  it("saves the current workbench with the expected payload and refreshes the list", async () => {
    renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.change(screen.getByLabelText("Snapshot Name"), {
      target: { value: "  Spa Quali  " },
    });
    fireEvent.change(screen.getByLabelText("Engineering Notes"), {
      target: { value: "  softer rear  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Snapshot" }));

    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    expect(mockedSave.mock.calls[0][0]).toEqual({
      name: "Spa Quali",
      presetId: "pirelli_gt3_dhf",
      trackName: "Spa",
      tyreSetCode: "SET-03",
      calcDirection: "ColdToHot",
      atmPressureBar: 0.899,
      ambientTempC: 15,
      trackTempC: 22,
      baseAmbientTempC: 12,
      targetAmbientTempC: 20,
      tempCompKFactor: 0.0066,
      coldTempC: 20,
      hotTempC: 86,
      wheels: {
        fl: { coldBar: 1.41, hotTargetBar: 1.85, hotTempC: 86, kFactor: 0.0066 },
        fr: { coldBar: 1.41, hotTargetBar: 1.85, hotTempC: 86, kFactor: 0.0066 },
        rl: { coldBar: 1.41, hotTargetBar: 1.85, hotTempC: 86, kFactor: 0.0066 },
        rr: { coldBar: 1.41, hotTargetBar: 1.85, hotTempC: 86, kFactor: 0.0066 },
      },
      notes: "softer rear",
    });
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2));
  });

  it("rejects an empty name without calling the backend", async () => {
    const { onNotify } = renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.change(screen.getByLabelText("Snapshot Name"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Snapshot" }));

    expect(mockedSave).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith(
      "error",
      expect.stringContaining("snapshot name")
    );
  });

  it("reports save failures as an error toast", async () => {
    mockedSave.mockRejectedValueOnce(new Error("disk full"));
    const { onNotify } = renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.change(screen.getByLabelText("Snapshot Name"), {
      target: { value: "Fails" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Snapshot" }));

    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("disk full")
      )
    );
  });

  it("applies a snapshot through the callback and closes the modal", async () => {
    const { onApplySnapshot, onClose } = renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.click(screen.getByRole("button", { name: "Load" }));

    expect(onApplySnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, name: "Silverstone FP2" })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("requires explicit confirmation before deleting a snapshot", async () => {
    const { onNotify } = renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.click(
      screen.getByRole("button", { name: /Delete snapshot: Silverstone FP2/ })
    );
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(mockedDelete).toHaveBeenCalledWith(1);
      expect(mockedList).toHaveBeenCalledTimes(2);
      expect(onNotify).toHaveBeenCalledWith("success", "Setup snapshot deleted");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("cancels the delete confirmation without deleting", async () => {
    renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.click(
      screen.getByRole("button", { name: /Delete snapshot: Silverstone FP2/ })
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mockedDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("reports delete failures as an error toast", async () => {
    mockedDelete.mockRejectedValueOnce(new Error("locked"));
    const { onNotify } = renderModal();
    await screen.findByText("Silverstone FP2");

    fireEvent.click(
      screen.getByRole("button", { name: /Delete snapshot: Silverstone FP2/ })
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("locked")
      )
    );
  });

  it("shows the empty state when no snapshots exist", async () => {
    mockedList.mockResolvedValueOnce([]);
    renderModal();

    expect(
      await screen.findByText(/No setup snapshots yet/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load" })).not.toBeInTheDocument();
  });

  it("reports list loading failures as an error toast", async () => {
    mockedList.mockRejectedValueOnce(new Error("db offline"));
    const { onNotify } = renderModal();

    await waitFor(() =>
      expect(onNotify).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("db offline")
      )
    );
  });

  it("degrades gracefully outside the Tauri runtime", async () => {
    mockedIsTauri.mockReturnValue(false);
    renderModal();

    expect(
      await screen.findByText(/available in the desktop app only/i)
    ).toBeInTheDocument();
    expect(mockedList).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Snapshot Name"), {
      target: { value: "No runtime" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Snapshot" }));
    expect(mockedSave).not.toHaveBeenCalled();
  });
});
