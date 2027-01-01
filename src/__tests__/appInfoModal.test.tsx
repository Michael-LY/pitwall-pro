import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";
import { AppInfoModal, TEAM_LOGOS } from "../components/AppInfoModal";
import { I18nProvider } from "../i18n";

describe("AppInfoModal", () => {
  afterEach(() => {
    document.documentElement.classList.remove("light");
    delete document.documentElement.dataset.theme;
  });

  it("renders author, dark-mode team logo, changelog summary, physics models, and closes cleanly", () => {
    const onClose = vi.fn();
    const onOpenShortcuts = vi.fn();

    render(
      <I18nProvider locale="zh-CN">
        <AppInfoModal
          open={true}
          onClose={onClose}
          onOpenShortcuts={onOpenShortcuts}
        />
      </I18nProvider>
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getAllByText(`v${pkg.version}`).length).toBeGreaterThanOrEqual(
      1
    );
    expect(screen.getByText("Mok Ngai")).toBeInTheDocument();
    expect(screen.getByText("PHANTOM GLOBAL")).toBeInTheDocument();

    const logoImg = screen.getByAltText("PHANTOM GLOBAL") as HTMLImageElement;
    expect(logoImg.getAttribute("data-theme-variant")).toBe("dark");
    expect(logoImg.src).toContain(TEAM_LOGOS.dark);

    expect(screen.getByText("更新日志摘要")).toBeInTheDocument();
    expect(screen.getAllByText("v0.13.1").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("v0.13.0").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("v0.12.2").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("v0.12.1").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("v0.12.0")).toBeInTheDocument();
    expect(screen.getByText("SI 国际计量规范")).toBeInTheDocument();
    expect(screen.getByText("理想气体四轮换算")).toBeInTheDocument();

    fireEvent.click(screen.getByText("键盘快捷键"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("switches to the light-mode team logo when light theme is active", () => {
    document.documentElement.dataset.theme = "light";

    render(
      <I18nProvider locale="en-US">
        <AppInfoModal open={true} onClose={vi.fn()} />
      </I18nProvider>
    );

    const logoImg = screen.getByAltText("PHANTOM GLOBAL") as HTMLImageElement;
    expect(logoImg.getAttribute("data-theme-variant")).toBe("light");
    expect(logoImg.src).toContain(TEAM_LOGOS.light);
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <I18nProvider locale="en-US">
        <AppInfoModal open={false} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(container).toBeEmptyDOMElement();
  });
});
