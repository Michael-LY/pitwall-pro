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
      accent: "text-amber-400",
      title: dict.appInfo.modelIdealTitle,
      desc: dict.appInfo.modelIdealDesc,
      formula: "(P_h + P_atm) / (T_h + 273.15) = (P_c + P_atm) / (T_c + 273.15)",
    },
    {
      icon: Sliders,
      accent: "text-cyan-400",
      title: dict.appInfo.modelTrialTitle,
      desc: dict.appInfo.modelTrialDesc,
      formula:
        "P_c,new = (P_c,old + P_atm) × (P_h,tgt + P_atm) / (P_h,act + P_atm) − P_atm",
    },
    {
      icon: ThermometerSun,
      accent: "text-emerald-400",
      title: dict.appInfo.modelTempTitle,
      desc: dict.appInfo.modelTempDesc,
      formula: "ΔP_cold = −k × (T_target − T_base)",
    },
    {
      icon: Flame,
      accent: "text-rose-400",
      title: dict.appInfo.modelOmiTitle,
      desc: dict.appInfo.modelOmiDesc,
      formula: "ΔTm = T_M − (T_I + T_O) / 2  |  ΔTio = T_I − T_O",
    },
  ];

  const changelogEntries = [
    { version: "v0.8.2", summary: dict.appInfo.changelogV082, latest: true },
    { version: "v0.8.0", summary: dict.appInfo.changelogV080, latest: false },
    { version: "v0.7.0", summary: dict.appInfo.changelogV070, latest: false },
    { version: "v0.6.0", summary: dict.appInfo.changelogV060, latest: false },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-[#121721] border border-[#1F2937] rounded-xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937] bg-[#0B0F15] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Info className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id={titleId}
                  className="text-sm font-bold text-slate-100 tracking-wide"
                >
                  {dict.appInfo.title}
                </h2>
                <span className="font-mono text-[0.8125rem] font-semibold px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 tabular-nums">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="text-[0.8125rem] text-slate-400 mt-0.5 leading-snug">
                {dict.appInfo.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.common.actions.close}
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1C2533] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 py-4 space-y-4 overflow-y-auto">
          {/* Team Logo & Author Banner */}
          <section className="bg-[#090C10] border border-[#1F2937] rounded-lg p-3.5 flex flex-col sm:flex-row items-center gap-4">
            <div className="flex items-center justify-center px-3 py-2 rounded-lg bg-[#0E131A] border border-[#1F2937] shrink-0">
              <img
                src={teamLogoSrc}
                alt={TEAM_NAME}
                data-theme-variant={isLightTheme ? "light" : "dark"}
                className="h-14 w-auto object-contain select-none"
              />
            </div>
            <div className="flex-1 min-w-0 w-full grid grid-cols-2 gap-2.5">
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1">
                  <User className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>{dict.appInfo.authorLabel}</span>
                </div>
                <div className="text-xs font-semibold text-slate-100 mt-0.5">
                  {AUTHOR_NAME}
                </div>
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-slate-500">
                  {dict.appInfo.teamLabel}
                </div>
                <div className="text-xs font-semibold text-amber-300 tracking-wide mt-0.5">
                  {TEAM_NAME}
                </div>
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-slate-500">
                  {dict.appInfo.runtimeLabel}
                </div>
                <div className="text-xs font-medium text-cyan-300 mt-0.5">
                  {inTauri
                    ? dict.appInfo.runtimeDesktop
                    : dict.appInfo.runtimeBrowser}
                </div>
              </div>
              <div>
                <div className="text-xs font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1">
                  <Cpu className="w-3 h-3 text-slate-500 shrink-0" />
                  <span>{dict.appInfo.stackLabel}</span>
                </div>
                <div className="font-mono text-[0.8125rem] text-slate-200 mt-0.5">
                  Rust · Tauri v2 · React 19 · SQLite
                </div>
              </div>
            </div>
          </section>

          {/* Changelog Summary */}
          <section className="bg-[#090C10] border border-[#1F2937] rounded-lg p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <History className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <h3>{dict.appInfo.changelogHeading}</h3>
            </div>
            <ul className="space-y-1.5">
              {changelogEntries.map((entry) => (
                <li
                  key={entry.version}
                  className="flex items-start gap-2.5 text-[0.8125rem] leading-relaxed"
                >
                  <span
                    className={`font-mono text-xs font-semibold px-1.5 py-0.5 rounded border shrink-0 mt-0.5 tabular-nums ${
                      entry.latest
                        ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                        : "bg-[#121721] border-[#1F2937] text-slate-400"
                    }`}
                  >
                    {entry.version}
                  </span>
                  <span className="text-slate-300">{entry.summary}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* SI Metrology Standard */}
          <section className="bg-[#090C10] border border-cyan-500/25 rounded-lg p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300 mb-1">
              <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
              <h3>{dict.appInfo.metrologyHeading}</h3>
            </div>
            <p className="text-[0.8125rem] text-slate-300 leading-relaxed">
              {dict.appInfo.metrologySummary}
            </p>
          </section>

          {/* Core Physics Models */}
          <section>
            <h3 className="text-[0.8125rem] font-mono font-semibold uppercase tracking-wider text-slate-400 mb-2">
              {dict.appInfo.modelsHeading}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {models.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="bg-[#090C10] border border-[#1F2937] rounded-lg p-3 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100 mb-1">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${item.accent}`} />
                        <span>{item.title}</span>
                      </div>
                      <p className="text-[0.8125rem] text-slate-400 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                    <div className="font-mono text-xs text-slate-300 bg-[#121721] border border-[#1F2937] rounded px-2 py-1 break-words">
                      {item.formula}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Local Storage & Privacy */}
          <section className="bg-[#090C10] border border-[#1F2937] rounded-lg p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Database className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <h3>{dict.appInfo.storageHeading}</h3>
            </div>
            <p className="text-[0.8125rem] text-slate-400 leading-relaxed">
              {dict.appInfo.storageOfflineNote}
            </p>
            {inTauri ? (
              dbInfoLoading ? (
                <div className="text-[0.8125rem] text-slate-500">
                  {dict.appInfo.storageLoading}
                </div>
              ) : dbInfo ? (
                <div className="grid grid-cols-1 gap-1.5 pt-1">
                  <div>
                    <div className="text-xs text-slate-500 mb-0.5">
                      {dict.appInfo.dbPathLabel}
                    </div>
                    <div className="font-mono text-[0.8125rem] text-slate-300 bg-[#121721] border border-[#1F2937] rounded px-2 py-1 break-all">
                      {dbInfo.dbPath}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 mb-0.5">
                      {dict.appInfo.statePathLabel}
                    </div>
                    <div className="font-mono text-[0.8125rem] text-slate-300 bg-[#121721] border border-[#1F2937] rounded px-2 py-1 break-all">
                      {dbInfo.statePath}
                    </div>
                  </div>
                </div>
              ) : null
            ) : (
              <div className="text-[0.8125rem] font-mono text-slate-500">
                {dict.appInfo.storageUnavailable}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-t border-[#1F2937] bg-[#0B0F15] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[0.8125rem] text-slate-500 shrink-0">
              {dict.appInfo.repoLabel}:
            </span>
            <span className="font-mono text-[0.8125rem] text-slate-300 truncate">
              github.com/Michael-LY/pitwall-pro
            </span>
            <button
              type="button"
              onClick={() => void handleCopyRepo()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[0.8125rem] font-medium bg-[#121721] hover:bg-[#1A2230] border border-[#1F2937] text-slate-300 hover:text-slate-100 transition-colors shrink-0"
            >
              {repoCopied ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3 text-cyan-400" />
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-[#121721] hover:bg-[#1A2230] border border-[#1F2937] text-slate-200 transition-colors"
              >
                <Keyboard className="w-3.5 h-3.5 text-cyan-400" />
                <span>{dict.appInfo.openShortcutsBtn}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-[#090C10] transition-colors"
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
