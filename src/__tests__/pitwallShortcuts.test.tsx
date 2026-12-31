import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ShortcutsHelpModal } from "../components/ShortcutsHelpModal";
import {
  usePitwallShortcuts,
  type PitwallShortcutOptions,
} from "../hooks/usePitwallShortcuts";
import { I18nProvider } from "../i18n";
import type { LocaleCode } from "../types/telemetry";

interface HarnessProps {
  disabled?: boolean;
  onSelectTab: PitwallShortcutOptions["onSelectTab"];
  onOpenRecordModal: PitwallShortcutOptions["onOpenRecordModal"];
  onCopySetupSheet: PitwallShortcutOptions["onCopySetupSheet"];
  onOpenReportModal: PitwallShortcutOptions["onOpenReportModal"];
}

function HookHarness({
  disabled,
  onSelectTab,
  onOpenRecordModal,
  onCopySetupSheet,
  onOpenReportModal,
}: HarnessProps) {
  const { helpOpen, closeHelp } = usePitwallShortcuts({
    onSelectTab,
    onOpenRecordModal,
    onCopySetupSheet,
    onOpenReportModal,
    disabled,
  });
  return (
    <div>
      <span data-testid="help-state">{helpOpen ? "open" : "closed"}</span>
      <button type="button" onClick={closeHelp}>
        close-help
      </button>
      <input aria-label="text-input" />
      <textarea aria-label="text-area" />
      <select aria-label="select-input">
        <option value="a">a</option>
      </select>
      <div contentEditable suppressContentEditableWarning data-testid="editable">
        editable
      </div>
    </div>
  );
}

function renderHookHarness(overrides?: Partial<HarnessProps>) {
  const onSelectTab = vi.fn();
  const onOpenRecordModal = vi.fn();
  const onCopySetupSheet = vi.fn();
  const onOpenReportModal = vi.fn();
  const result = render(
    <HookHarness
      onSelectTab={onSelectTab}
      onOpenRecordModal={onOpenRecordModal}
      onCopySetupSheet={onCopySetupSheet}
      onOpenReportModal={onOpenReportModal}
      {...overrides}
    />
  );
  return {
    ...result,
    onSelectTab,
    onOpenRecordModal,
    onCopySetupSheet,
    onOpenReportModal,
  };
}

function dispatchKey(
  target: EventTarget,
  init: KeyboardEventInit
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("usePitwallShortcuts", () => {
  it("switches engineering tabs with Ctrl+1..6 and Meta+1..6", () => {
    const { onSelectTab } = renderHookHarness();

    for (let i = 1; i <= 6; i += 1) {
      const event = dispatchKey(window, {
        key: String(i),
        ctrlKey: true,
      });
      expect(event.defaultPrevented).toBe(true);
      expect(onSelectTab).toHaveBeenLastCalledWith(i - 1);
    }
    expect(onSelectTab).toHaveBeenCalledTimes(6);

    dispatchKey(window, { key: "2", metaKey: true });
    expect(onSelectTab).toHaveBeenLastCalledWith(1);
    expect(onSelectTab).toHaveBeenCalledTimes(7);

    // Out of range / unmodified digits are ignored
    dispatchKey(window, { key: "7", ctrlKey: true });
    dispatchKey(window, { key: "1" });
    expect(onSelectTab).toHaveBeenCalledTimes(7);
  });

  it("handles Ctrl+S with preventDefault and opens the record modal", () => {
    const { onOpenRecordModal, onSelectTab, onCopySetupSheet, onOpenReportModal } =
      renderHookHarness();

    const event = dispatchKey(window, { key: "s", ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(onOpenRecordModal).toHaveBeenCalledTimes(1);
    expect(onSelectTab).not.toHaveBeenCalled();
    expect(onCopySetupSheet).not.toHaveBeenCalled();
    expect(onOpenReportModal).not.toHaveBeenCalled();

    // Meta+S on macOS
    const metaEvent = dispatchKey(window, { key: "S", metaKey: true });
    expect(metaEvent.defaultPrevented).toBe(true);
    expect(onOpenRecordModal).toHaveBeenCalledTimes(2);
  });

  it("handles Ctrl+Shift+C to copy the setup sheet (and ignores plain Ctrl+C)", () => {
    const { onCopySetupSheet, onOpenRecordModal } = renderHookHarness();

    dispatchKey(window, { key: "c", ctrlKey: true });
    expect(onCopySetupSheet).not.toHaveBeenCalled();

    const event = dispatchKey(window, {
      key: "C",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(event.defaultPrevented).toBe(true);
    expect(onCopySetupSheet).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: "c", metaKey: true, shiftKey: true });
    expect(onCopySetupSheet).toHaveBeenCalledTimes(2);
    expect(onOpenRecordModal).not.toHaveBeenCalled();
  });

  it("handles Ctrl+E to open the report modal", () => {
    const { onOpenReportModal } = renderHookHarness();

    const event = dispatchKey(window, { key: "e", ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(onOpenReportModal).toHaveBeenCalledTimes(1);

    dispatchKey(window, { key: "e", metaKey: true });
    expect(onOpenReportModal).toHaveBeenCalledTimes(2);

    dispatchKey(window, { key: "e" });
    expect(onOpenReportModal).toHaveBeenCalledTimes(2);
  });

  it("toggles the help modal with Shift+? and F1, and closeHelp closes it", () => {
    const { onSelectTab } = renderHookHarness();
    const state = screen.getByTestId("help-state");

    expect(state).toHaveTextContent("closed");

    const qEvent = dispatchKey(window, { key: "?", shiftKey: true });
    expect(qEvent.defaultPrevented).toBe(true);
    expect(state).toHaveTextContent("open");

    dispatchKey(window, { key: "?", shiftKey: true });
    expect(state).toHaveTextContent("closed");

    dispatchKey(window, { key: "F1" });
    expect(state).toHaveTextContent("open");

    fireEvent.click(screen.getByRole("button", { name: "close-help" }));
    expect(state).toHaveTextContent("closed");

    dispatchKey(window, { key: "F1" });
    expect(state).toHaveTextContent("open");
    expect(onSelectTab).not.toHaveBeenCalled();
  });

  it("skips shortcuts while focus is in input, textarea, select, or contentEditable", () => {
    const { onSelectTab, onOpenRecordModal, onCopySetupSheet, onOpenReportModal } =
      renderHookHarness();

    const input = screen.getByLabelText("text-input");
    input.focus();
    dispatchKey(input, { key: "1", ctrlKey: true });
    dispatchKey(window, { key: "s", ctrlKey: true });
    expect(onSelectTab).not.toHaveBeenCalled();
    expect(onOpenRecordModal).not.toHaveBeenCalled();

    const textarea = screen.getByLabelText("text-area");
    textarea.focus();
    dispatchKey(textarea, { key: "e", ctrlKey: true });
    dispatchKey(window, { key: "c", ctrlKey: true, shiftKey: true });
    expect(onOpenReportModal).not.toHaveBeenCalled();
    expect(onCopySetupSheet).not.toHaveBeenCalled();

    const select = screen.getByLabelText("select-input");
    select.focus();
    dispatchKey(select, { key: "3", ctrlKey: true });
    expect(onSelectTab).not.toHaveBeenCalled();

    const editable = screen.getByTestId("editable");
    dispatchKey(editable, { key: "s", ctrlKey: true });
    expect(onOpenRecordModal).not.toHaveBeenCalled();
  });

  it("skips all action shortcuts when disabled, and only F1 toggles help", () => {
    const { onSelectTab, onOpenRecordModal, onCopySetupSheet, onOpenReportModal } =
      renderHookHarness({ disabled: true });
    const state = screen.getByTestId("help-state");

    dispatchKey(window, { key: "1", ctrlKey: true });
    dispatchKey(window, { key: "s", ctrlKey: true });
    dispatchKey(window, { key: "c", ctrlKey: true, shiftKey: true });
    dispatchKey(window, { key: "e", ctrlKey: true });

    expect(onSelectTab).not.toHaveBeenCalled();
    expect(onOpenRecordModal).not.toHaveBeenCalled();
    expect(onCopySetupSheet).not.toHaveBeenCalled();
    expect(onOpenReportModal).not.toHaveBeenCalled();

    // "?" must not open help behind a modal
    dispatchKey(window, { key: "?", shiftKey: true });
    expect(state).toHaveTextContent("closed");

    dispatchKey(window, { key: "F1" });
    expect(state).toHaveTextContent("open");
    dispatchKey(window, { key: "F1" });
    expect(state).toHaveTextContent("closed");
  });

  it("types ? into inputs normally while F1 still toggles help", () => {
    renderHookHarness();
    const state = screen.getByTestId("help-state");

    const input = screen.getByLabelText("text-input");
    input.focus();
    const qEvent = dispatchKey(input, { key: "?", shiftKey: true });
    expect(qEvent.defaultPrevented).toBe(false);
    expect(state).toHaveTextContent("closed");

    const textarea = screen.getByLabelText("text-area");
    textarea.focus();
    dispatchKey(textarea, { key: "?", shiftKey: true });
    expect(state).toHaveTextContent("closed");

    const editable = screen.getByTestId("editable");
    dispatchKey(editable, { key: "?", shiftKey: true });
    expect(state).toHaveTextContent("closed");

    dispatchKey(window, { key: "F1" });
    expect(state).toHaveTextContent("open");
  });

  it("cleans up the keydown listener on unmount", () => {
    const { onOpenRecordModal, onSelectTab, unmount } = renderHookHarness();

    unmount();
    dispatchKey(window, { key: "s", ctrlKey: true });
    dispatchKey(window, { key: "1", ctrlKey: true });

    expect(onOpenRecordModal).not.toHaveBeenCalled();
    expect(onSelectTab).not.toHaveBeenCalled();
  });
});

describe("ShortcutsHelpModal", () => {
  const LOCALES: LocaleCode[] = ["zh-CN", "en-US", "ja-JP", "de-DE"];

  it("renders nothing when closed", () => {
    const { container } = render(
      <I18nProvider locale="en-US">
        <ShortcutsHelpModal open={false} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("lists every shortcut with localized labels and closes on Escape, backdrop, and close button", () => {
    const onClose = vi.fn();
    render(
      <I18nProvider locale="en-US">
        <ShortcutsHelpModal open onClose={onClose} />
      </I18nProvider>
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("Keyboard Shortcuts")).toBeInTheDocument();

    // Tab shortcuts 1..6 and action shortcuts
    for (let i = 1; i <= 6; i += 1) {
      expect(screen.getByText(`Ctrl/⌘ + ${i}`)).toBeInTheDocument();
    }
    expect(screen.getByText("Ctrl/⌘ + S")).toBeInTheDocument();
    expect(screen.getByText("Ctrl/⌘ + Shift + C")).toBeInTheDocument();
    expect(screen.getByText("Ctrl/⌘ + E")).toBeInTheDocument();
    expect(screen.getByText("Shift + ? / F1")).toBeInTheDocument();
    expect(screen.getByText("Open telemetry log modal")).toBeInTheDocument();
    expect(screen.getByText("Copy current setup sheet")).toBeInTheDocument();
    expect(screen.getByText("Open A4 event report export")).toBeInTheDocument();
    expect(screen.getByText("Open / close shortcut help")).toBeInTheDocument();

    // Clicking inside the dialog does not close it
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // Escape closes
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Close button closes
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);

    // Backdrop click closes
    fireEvent.click(dialog.parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("renders four-language labels for all locales", () => {
    const titles = new Set<string>();
    for (const locale of LOCALES) {
      const { unmount } = render(
        <I18nProvider locale={locale}>
          <ShortcutsHelpModal open onClose={vi.fn()} />
        </I18nProvider>
      );
      const title = screen.getByRole("heading", { level: 2 }).textContent ?? "";
      expect(title.trim().length).toBeGreaterThan(0);
      titles.add(title);
      unmount();
    }
    expect(titles.size).toBe(LOCALES.length);
  });
});
