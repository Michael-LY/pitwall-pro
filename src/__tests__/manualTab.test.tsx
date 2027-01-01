import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "../App";
import { ManualTab } from "../components/ManualTab";
import { I18nProvider, TRANSLATIONS } from "../i18n";
import type { LocaleCode } from "../types/telemetry";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

const LOCALES: LocaleCode[] = ["zh-CN", "en-US", "ja-JP", "de-DE"];

describe("ManualTab", () => {
  it.each(LOCALES)(
    "renders title, table of contents, and every section in %s",
    (locale) => {
      const dict = TRANSLATIONS[locale];
      render(
        <I18nProvider locale={locale}>
          <ManualTab />
        </I18nProvider>
      );

      expect(
        screen.getByRole("heading", { level: 1, name: dict.manual.title })
      ).toBeInTheDocument();
      const toc = screen.getByRole("navigation", {
        name: dict.manual.tocLabel,
      });
      const titles = Object.values(dict.manual.sections).map((s) => s.title);
      expect(titles.length).toBe(13);

      for (const title of titles) {
        expect(
          screen.getByRole("heading", { level: 2, name: title })
        ).toBeInTheDocument();
        expect(
          within(toc).getByRole("button", { name: new RegExp(escapeRegExp(title)) })
        ).toBeInTheDocument();
      }

      for (const section of Object.values(dict.manual.sections)) {
        expect(section.items.length).toBeGreaterThanOrEqual(4);
        for (const item of section.items) {
          expect(item.trim().length).toBeGreaterThan(0);
        }
      }
    }
  );

  it("keeps manual content grounded in real v0.10.x features", () => {
    const zh = TRANSLATIONS["zh-CN"].manual.sections;
    const text = Object.values(zh)
      .flatMap((section) => [section.title, ...section.items])
      .join("\n");

    expect(text).toContain("80%–150%");
    expect(text).toContain("Ctrl/⌘ + 0");
    expect(text).toContain("VACUUM INTO");
    expect(text).toContain("setup_snapshots");
    expect(text).toContain("每页 50 条");
    expect(text).toContain("36 列");
    expect(text).toContain("pitwall_telemetry.pre-restore.bak");
    expect(text).toContain("关于与工程信息");
  });

  it("scrolls to the target section when a table-of-contents entry is clicked", () => {
    const scrollSpy = vi
      .spyOn(HTMLElement.prototype, "scrollIntoView")
      .mockImplementation(() => {});
    const dict = TRANSLATIONS["zh-CN"];

    render(
      <I18nProvider locale="zh-CN">
        <ManualTab />
      </I18nProvider>
    );

    const toc = screen.getByRole("navigation", { name: dict.manual.tocLabel });
    const snapshotsTitle = dict.manual.sections.snapshots.title;
    fireEvent.click(
      within(toc).getByRole("button", {
        name: new RegExp(escapeRegExp(snapshotsTitle)),
      })
    );

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy.mock.instances[0]).toBe(
      document.getElementById("manual-snapshots")
    );
    expect(scrollSpy).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
    scrollSpy.mockRestore();
  });
});

describe("Manual navigation entry", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    window.localStorage.setItem("pitwall.locale", "en-US");
    mockedInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case "list_tyre_presets":
          return [];
        case "load_workbench_state":
          return {};
        case "save_workbench_state":
          return undefined;
        case "calc_four_wheel_ideal_gas": {
          const empty = { coldPressureBar: 1.85, hotPressureBar: 1.85, deltaPBar: 0, warnings: [] };
          return { fl: empty, fr: empty, rl: empty, rr: empty };
        }
        default:
          throw new Error(`Unexpected invoke command in test: ${cmd}`);
      }
    });
  });

  it("opens the manual page from the sidebar navigation", async () => {
    render(<App />);

    const navButton = await screen.findByRole("button", {
      name: /User Manual/,
    });
    fireEvent.click(navButton);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: TRANSLATIONS["en-US"].manual.title,
        })
      ).toBeInTheDocument();
    });
    expect(navButton).toHaveAttribute("aria-current", "page");
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
