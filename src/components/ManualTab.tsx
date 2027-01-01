import React from "react";
import {
  Activity,
  BookOpen,
  Database,
  FileBarChart2,
  Flame,
  Gauge,
  History,
  Info,
  Keyboard,
  Layers,
  Settings2,
  Sliders,
  ThermometerSun,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { ManualSectionId } from "../i18n/types";

interface ManualSectionSpec {
  id: ManualSectionId;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}

const SECTIONS: ManualSectionSpec[] = [
  { id: "overview", icon: BookOpen, accent: "text-amber-400" },
  { id: "ideal", icon: Gauge, accent: "text-cyan-400" },
  { id: "trial", icon: Sliders, accent: "text-cyan-400" },
  { id: "temp", icon: ThermometerSun, accent: "text-emerald-400" },
  { id: "omi", icon: Flame, accent: "text-rose-400" },
  { id: "history", icon: History, accent: "text-amber-400" },
  { id: "trend", icon: Activity, accent: "text-cyan-400" },
  { id: "snapshots", icon: Layers, accent: "text-cyan-400" },
  { id: "presets", icon: Settings2, accent: "text-amber-400" },
  { id: "report", icon: FileBarChart2, accent: "text-amber-400" },
  { id: "data", icon: Database, accent: "text-cyan-400" },
  { id: "shortcuts", icon: Keyboard, accent: "text-cyan-400" },
  { id: "appInfo", icon: Info, accent: "text-cyan-400" },
];

export const ManualTab: React.FC = () => {
  const { dict } = useI18n();
  const manual = dict.manual;

  const jumpToSection = (id: ManualSectionId) => {
    document
      .getElementById(`manual-${id}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="max-w-[1180px] mx-auto space-y-3">
      <section className="bg-[#121721] border border-[#1F2937] rounded-lg p-4 flex items-start gap-3">
        <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
          <BookOpen className="w-5 h-5 text-amber-400" />
        </div>
        <div className="min-w-0">
          <h1 className="text-base font-bold text-slate-100 tracking-wide">
            {manual.title}
          </h1>
          <p className="text-[0.8125rem] text-slate-400 leading-relaxed mt-1">
            {manual.subtitle}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 min-[1000px]:grid-cols-[220px_minmax(0,1fr)] gap-3 items-start">
        <nav
          aria-label={manual.tocLabel}
          className="bg-[#121721] border border-[#1F2937] rounded-lg p-2.5 min-[1000px]:sticky min-[1000px]:top-0"
        >
          <div className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-400 px-1.5 pb-1.5 mb-1 border-b border-[#1F2937]">
            {manual.tocLabel}
          </div>
          <ul className="space-y-0.5">
            {SECTIONS.map((section, index) => (
              <li key={section.id}>
                <button
                  type="button"
                  onClick={() => jumpToSection(section.id)}
                  className="w-full flex items-start gap-2 px-1.5 py-1.5 rounded text-left text-[0.8125rem] text-slate-300 hover:bg-[#1A2230] hover:text-amber-300 transition-colors"
                >
                  <span className="font-mono text-xs text-slate-500 shrink-0 mt-0.5 tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 break-words leading-snug">
                    {manual.sections[section.id].title}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="space-y-3 min-w-0">
          {SECTIONS.map((section, index) => {
            const Icon = section.icon;
            const content = manual.sections[section.id];
            const headingId = `manual-${section.id}-title`;
            return (
              <section
                key={section.id}
                id={`manual-${section.id}`}
                aria-labelledby={headingId}
                className="bg-[#121721] border border-[#1F2937] rounded-lg p-4 scroll-mt-3"
              >
                <div className="flex items-center gap-2.5 pb-2.5 border-b border-[#1F2937]">
                  <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <Icon className={`w-4 h-4 shrink-0 ${section.accent}`} />
                  <h2
                    id={headingId}
                    className="text-sm font-semibold text-slate-100 min-w-0 break-words"
                  >
                    {content.title}
                  </h2>
                </div>
                <ul className="mt-3 space-y-2">
                  {content.items.map((item, itemIndex) => (
                    <li
                      key={itemIndex}
                      className="flex items-start gap-2 text-[0.8125rem] text-slate-300 leading-relaxed"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[0.5rem] w-1.5 h-1.5 rounded-full bg-amber-500/80 shrink-0"
                      />
                      <span className="min-w-0 break-words">{item}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default ManualTab;
