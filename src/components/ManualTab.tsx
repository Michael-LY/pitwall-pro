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
import { QuantizedLineField } from "./QuantizedLineField";

interface ManualSectionSpec {
  id: ManualSectionId;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}

const SECTIONS: ManualSectionSpec[] = [
  { id: "overview", icon: BookOpen, accent: "text-qlf-ink" },
  { id: "ideal", icon: Gauge, accent: "text-qlf-accent-text" },
  { id: "trial", icon: Sliders, accent: "text-qlf-accent-text" },
  { id: "temp", icon: ThermometerSun, accent: "text-qlf-ok" },
  { id: "omi", icon: Flame, accent: "text-qlf-alert" },
  { id: "history", icon: History, accent: "text-qlf-ink" },
  { id: "trend", icon: Activity, accent: "text-qlf-accent-text" },
  { id: "snapshots", icon: Layers, accent: "text-qlf-accent-text" },
  { id: "presets", icon: Settings2, accent: "text-qlf-ink" },
  { id: "report", icon: FileBarChart2, accent: "text-qlf-ink" },
  { id: "data", icon: Database, accent: "text-qlf-accent-text" },
  { id: "shortcuts", icon: Keyboard, accent: "text-qlf-accent-text" },
  { id: "appInfo", icon: Info, accent: "text-qlf-ink" },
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
      {/* Editorial Engineering Handbook Masthead */}
      <section className="relative overflow-hidden telemetry-card rounded-none border-t-2 border-t-qlf-ink p-5 flex items-start gap-4">
        <QuantizedLineField
          variant="hero"
          interactive={true}
          className="absolute inset-0"
        />
        <div className="relative z-10 w-11 h-11 rounded-[2px] bg-qlf-inv text-qlf-inv-fg flex items-center justify-center shrink-0">
          <BookOpen className="w-5 h-5 text-qlf-tint" />
        </div>
        <div className="relative z-10 min-w-0">
          <h1 className="font-display text-xl font-bold text-qlf-ink tracking-tight">
            {manual.title}
          </h1>
          <p className="text-[0.8125rem] text-qlf-secondary leading-relaxed mt-1 max-w-3xl">
            {manual.subtitle}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 min-[1000px]:grid-cols-[232px_minmax(0,1fr)] gap-3 items-start">
        <nav
          aria-label={manual.tocLabel}
          className="telemetry-card rounded-none border-t-2 border-t-qlf-accent p-2.5 min-[1000px]:sticky min-[1000px]:top-0"
        >
          <div className="text-xs font-mono font-bold uppercase tracking-wider text-qlf-ink px-2 pb-2 mb-1.5 border-b border-qlf-border-strong">
            {manual.tocLabel}
          </div>
          <ul className="space-y-0.5">
            {SECTIONS.map((section, index) => (
              <li key={section.id}>
                <button
                  type="button"
                  onClick={() => jumpToSection(section.id)}
                  className="w-full flex items-start gap-2 px-2 py-1.5 rounded-[2px] text-left text-[0.8125rem] text-qlf-secondary border-l-2 border-l-transparent hover:border-l-qlf-accent hover:bg-qlf-tint-faint hover:text-qlf-ink transition-colors"
                >
                  <span className="font-mono text-xs font-semibold text-qlf-accent-text shrink-0 mt-0.5 tabular-nums">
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
                className="telemetry-card rounded-none p-4 scroll-mt-3"
              >
                <div className="flex items-center gap-3 pb-2.5 border-b border-qlf-border">
                  <span className="font-display text-lg font-bold text-qlf-accent-text tabular-nums leading-none shrink-0">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <Icon className={`w-4 h-4 shrink-0 ${section.accent}`} />
                  <h2
                    id={headingId}
                    className="font-display text-base font-bold text-qlf-ink min-w-0 break-words"
                  >
                    {content.title}
                  </h2>
                </div>
                <ul className="mt-3 space-y-2">
                  {content.items.map((item, itemIndex) => (
                    <li
                      key={itemIndex}
                      className="flex items-start gap-2.5 text-[0.8125rem] text-qlf-secondary leading-relaxed"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[0.55rem] w-1.5 h-1.5 bg-qlf-accent shrink-0"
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
