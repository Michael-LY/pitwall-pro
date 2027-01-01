import React, { useEffect, useId, useState } from "react";
import {
  Check,
  Copy,
  Cpu,
  Database,
  Flame,
  Gauge,
  History,
  Info,
  Keyboard,
  ShieldCheck,
  Sliders,
  ThermometerSun,
  User,
  X,
} from "lucide-react";
import pkg from "../../package.json";
import { getDbInfo, isTauriRuntime } from "../api/tauri";
import phantomGlobalDarkLogo from "../assets/phantom-global-dark.png";
import phantomGlobalLightLogo from "../assets/phantom-global-light.png";
import { useI18n } from "../i18n";
import type { DbInfo } from "../types/telemetry";

const REPO_URL = "https://github.com/Michael-LY/pitwall-pro";
const AUTHOR_NAME = "Mok Ngai";
const TEAM_NAME = "PHANTOM GLOBAL";

export const APP_VERSION = pkg.version;

export const TEAM_LOGOS = {
  light: phantomGlobalLightLogo,
  dark: phantomGlobalDarkLogo,
} as const;

export function detectIsLightTheme(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  return root.classList.contains("light") || root.dataset.theme === "light";
}

function useIsLightTheme(): boolean {
  const [isLight, setIsLight] = useState<boolean>(detectIsLightTheme);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const root = document.documentElement;
    const sync = () => setIsLight(detectIsLightTheme());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  return isLight;
}

export interface AppInfoModalProps {
  open: boolean;
  onClose: () => void;
  onOpenShortcuts?: () => void;
}

export const AppInfoModal: React.FC<AppInfoModalProps> = ({
  open,
  onClose,
  onOpenShortcuts,
}) => {
  const { dict } = useI18n();
  const titleId = useId();
  const isLightTheme = useIsLightTheme();
  const [dbInfo, setDbInfo] = useState<DbInfo | null>(null);
  const [dbInfoLoading, setDbInfoLoading] = useState(false);
  const [repoCopied, setRepoCopied] = useState(false);

  const inTauri = isTauriRuntime();
  const teamLogoSrc = isLightTheme ? TEAM_LOGOS.light : TEAM_LOGOS.dark;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !inTauri) {
      setDbInfoLoading(false);
      return;
    }
    let cancelled = false;
    setDbInfoLoading(true);
    getDbInfo()
      .then((info) => {
        if (!cancelled) setDbInfo(info);
      })
      .catch(() => {
        if (!cancelled) setDbInfo(null);
      })
      .finally(() => {
        if (!cancelled) setDbInfoLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, inTauri]);

  useEffect(() => {
    if (!repoCopied) return;
    const timer = window.setTimeout(() => setRepoCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [repoCopied]);

  if (!open) return null;

  const handleCopyRepo = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(REPO_URL);
        setRepoCopied(true);
      }
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const models = [
    {
      icon: Gauge,
      accent: "text-qlf-accent-text",
      title: dict.appInfo.modelIdealTitle,
      desc: dict.appInfo.modelIdealDesc,
      formula: "(P_h + P_atm) / (T_h + 273.15) = (P_c + P_atm) / (T_c + 273.15)",
    },
    {
      icon: Sliders,
      accent: "text-qlf-ink",
      title: dict.appInfo.modelTrialTitle,
      desc: dict.appInfo.modelTrialDesc,
      formula:
        "P_c,new = (P_c,old + P_atm) × (P_h,tgt + P_atm) / (P_h,act + P_atm) − P_atm",
    },
    {
      icon: ThermometerSun,
      accent: "text-qlf-ok",
      title: dict.appInfo.modelTempTitle,
      desc: dict.appInfo.modelTempDesc,
      formula: "ΔP_cold = −k × (T_target − T_base)",
    },
    {
      icon: Flame,
      accent: "text-qlf-alert",
      title: dict.appInfo.modelOmiTitle,
      desc: dict.appInfo.modelOmiDesc,
      formula: "ΔTm = T_M − (T_I + T_O) / 2  |  ΔTio = T_I − T_O",
    },
  ];

  const changelogEntries = [
    { version: "v0.12.2", summary: dict.appInfo.changelogV0122, latest: true },
    { version: "v0.12.1", summary: dict.appInfo.changelogV0121, latest: false },
    { version: "v0.12.0", summary: dict.appInfo.changelogV0120, latest: false },
    { version: "v0.11.1", summary: dict.appInfo.changelogV0111, latest: false },
    { version: "v0.11.0", summary: dict.appInfo.changelogV0110, latest: false },
  ];

  return (
    <div
      className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-qlf-surface border border-qlf-border-strong border-t-2 border-t-qlf-ink rounded-[2px] w-full max-w-2xl max-h-[88vh] flex flex-col shadow-qlf overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-qlf-border bg-qlf-surface-alt shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[2px] bg-qlf-inv text-qlf-inv-fg flex items-center justify-center shrink-0">
              <Info className="w-5 h-5 text-qlf-tint" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id={titleId}
                  className="font-display text-base font-bold text-qlf-ink tracking-tight"
                >
                  {dict.appInfo.title}
                </h2>
                <span className="font-mono text-[0.75rem] font-bold px-2 py-0.5 rounded-[2px] bg-qlf-tint text-[#202220] border border-qlf-accent/40 tabular-nums">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="text-[0.8125rem] text-qlf-muted mt-0.5 leading-snug">
                {dict.appInfo.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.common.actions.close}
            className="p-1.5 rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-subtle transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 py-4 space-y-4 overflow-y-auto">
          {/* Team Logo & Author Banner */}
          <section className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3.5 flex flex-col sm:flex-row items-center gap-4">
            <div className="flex items-center justify-center px-3 py-2 rounded-[2px] bg-qlf-surface border border-qlf-border shrink-0">
              <img
                src={teamLogoSrc}
                alt={TEAM_NAME}
                data-theme-variant={isLightTheme ? "light" : "dark"}
                className="h-14 w-auto object-contain select-none"
              />
            </div>
            <div className="flex-1 min-w-0 w-full grid grid-cols-2 gap-2.5">
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-qlf-muted flex items-center gap-1">
                  <User className="w-3 h-3 text-qlf-accent-text shrink-0" />
                  <span>{dict.appInfo.authorLabel}</span>
                </div>
                <div className="text-xs font-bold text-qlf-ink mt-0.5">
                  {AUTHOR_NAME}
                </div>
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-qlf-muted">
                  {dict.appInfo.teamLabel}
                </div>
                <div className="text-xs font-bold text-qlf-accent-text tracking-wide mt-0.5">
                  {TEAM_NAME}
                </div>
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-qlf-muted">
                  {dict.appInfo.runtimeLabel}
                </div>
                <div className="text-xs font-medium text-qlf-ink mt-0.5">
                  {inTauri
                    ? dict.appInfo.runtimeDesktop
                    : dict.appInfo.runtimeBrowser}
                </div>
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-qlf-muted flex items-center gap-1">
                  <Cpu className="w-3 h-3 text-qlf-muted shrink-0" />
                  <span>{dict.appInfo.stackLabel}</span>
                </div>
                <div className="font-mono text-[0.75rem] text-qlf-secondary mt-0.5">
                  Rust · Tauri v2 · React 19 · SQLite
                </div>
              </div>
            </div>
          </section>

          {/* Changelog Summary */}
          <section className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-qlf-ink">
              <History className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
              <h3>{dict.appInfo.changelogHeading}</h3>
            </div>
            <ul className="space-y-1.5">
              {changelogEntries.map((entry) => (
                <li
                  key={entry.version}
                  className="flex items-start gap-2.5 text-[0.8125rem] leading-relaxed"
                >
                  <span
                    className={`font-mono text-xs font-bold px-1.5 py-0.5 min-w-[4.5rem] text-center rounded-[2px] border shrink-0 mt-0.5 tabular-nums ${
                      entry.latest
                        ? "bg-qlf-inv border-qlf-inv text-qlf-inv-fg"
                        : "bg-qlf-surface border-qlf-border text-qlf-secondary"
                    }`}
                  >
                    {entry.version}
                  </span>
                  <span className="text-qlf-secondary">{entry.summary}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* SI Metrology Standard */}
          <section className="bg-qlf-tint-faint border border-qlf-accent border-l-[3px] rounded-none p-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-qlf-ink mb-1">
              <ShieldCheck className="w-4 h-4 text-qlf-accent-text shrink-0" />
              <h3>{dict.appInfo.metrologyHeading}</h3>
            </div>
            <p className="text-[0.8125rem] text-qlf-secondary leading-relaxed">
              {dict.appInfo.metrologySummary}
            </p>
          </section>

          {/* Core Physics Models */}
          <section>
            <h3 className="text-[0.8125rem] font-mono font-bold uppercase tracking-wider text-qlf-ink mb-2">
              {dict.appInfo.modelsHeading}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {models.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-bold text-qlf-ink mb-1">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${item.accent}`} />
                        <span>{item.title}</span>
                      </div>
                      <p className="text-[0.8125rem] text-qlf-secondary leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                    <div className="font-mono text-xs text-qlf-ink bg-qlf-surface border border-qlf-border rounded-[2px] px-2 py-1 break-words">
                      {item.formula}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Local Storage & Privacy */}
          <section className="bg-qlf-surface-alt border border-qlf-border rounded-[2px] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-qlf-ink">
              <Database className="w-3.5 h-3.5 text-qlf-accent-text shrink-0" />
              <h3>{dict.appInfo.storageHeading}</h3>
            </div>
            <p className="text-[0.8125rem] text-qlf-secondary leading-relaxed">
              {dict.appInfo.storageOfflineNote}
            </p>
            {inTauri ? (
              dbInfoLoading ? (
                <div className="text-[0.8125rem] text-qlf-muted">
                  {dict.appInfo.storageLoading}
                </div>
              ) : dbInfo ? (
                <div className="grid grid-cols-1 gap-1.5 pt-1">
                  <div>
                    <div className="text-xs text-qlf-muted mb-0.5">
                      {dict.appInfo.dbPathLabel}
                    </div>
                    <div className="font-mono text-[0.8125rem] text-qlf-ink bg-qlf-surface border border-qlf-border rounded-[2px] px-2 py-1 break-all">
                      {dbInfo.dbPath}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-qlf-muted mb-0.5">
                      {dict.appInfo.statePathLabel}
                    </div>
                    <div className="font-mono text-[0.8125rem] text-qlf-ink bg-qlf-surface border border-qlf-border rounded-[2px] px-2 py-1 break-all">
                      {dbInfo.statePath}
                    </div>
                  </div>
                </div>
              ) : null
            ) : (
              <div className="text-[0.8125rem] font-mono text-qlf-muted">
                {dict.appInfo.storageUnavailable}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-qlf-border bg-qlf-surface-alt shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[0.8125rem] text-qlf-muted shrink-0">
              {dict.appInfo.repoLabel}:
            </span>
            <span className="font-mono text-[0.8125rem] text-qlf-secondary truncate">
              github.com/Michael-LY/pitwall-pro
            </span>
            <button
              type="button"
              onClick={() => void handleCopyRepo()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[2px] text-[0.8125rem] font-medium bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border text-qlf-ink transition-colors shrink-0"
            >
              {repoCopied ? (
                <Check className="w-3 h-3 text-qlf-ok" />
              ) : (
                <Copy className="w-3 h-3 text-qlf-accent-text" />
              )}
              <span>
                {repoCopied
                  ? dict.appInfo.repoCopied
                  : dict.appInfo.copyRepoBtn}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {onOpenShortcuts && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenShortcuts();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[2px] text-xs font-medium bg-qlf-surface hover:bg-qlf-surface-subtle border border-qlf-border-strong text-qlf-ink transition-colors"
              >
                <Keyboard className="w-3.5 h-3.5 text-qlf-accent-text" />
                <span>{dict.appInfo.openShortcutsBtn}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-[2px] text-xs font-bold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg transition-colors"
            >
              {dict.common.actions.close}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AppInfoModal;
