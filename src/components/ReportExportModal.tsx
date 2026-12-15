import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  FileCode2,
  FileText,
  Printer,
  RefreshCw,
  X,
} from "lucide-react";
import {
  exportEventReportHtml,
  getTyreSetsSummary,
  previewEventReport,
} from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  EventReportPreview,
  ReportFilter,
  TyreSetSummary,
} from "../types/telemetry";

export interface ReportExportModalProps {
  isOpen: boolean;
  activeSetCode: string;
  activeTrackName: string;
  ambientTempC: number;
  onClose: () => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

export function ReportExportModal({
  isOpen,
  activeSetCode,
  activeTrackName,
  ambientTempC,
  onClose,
  onNotify,
}: ReportExportModalProps) {
  const { dict, fmt, locale } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isTitleDirtyRef = useRef<boolean>(false);
  const prevLocaleRef = useRef(locale);
  const wasOpenRef = useRef<boolean>(false);

  const [tyreSets, setTyreSets] = useState<TyreSetSummary[]>([]);
  const [eventTitle, setEventTitle] = useState<string>(dict.reportModal.defaultEventTitle);
  const [tyreSetCode, setTyreSetCode] = useState<string>(activeSetCode || "SET-01");
  const [trackName, setTrackName] = useState<string>("");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [refAmbientTempC, setRefAmbientTempC] = useState<number>(25.0);
  const [engineerSummary, setEngineerSummary] = useState<string>("");

  const [preview, setPreview] = useState<EventReportPreview | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [exportingHtml, setExportingHtml] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const buildFilter = useCallback(
    (overrides?: Partial<ReportFilter>): ReportFilter => ({
      locale: overrides?.locale ?? locale,
      eventTitle:
        (overrides?.eventTitle ?? eventTitle).trim() ||
        dict.reportModal.defaultEventTitle,
      tyreSetCode: (overrides?.tyreSetCode ?? tyreSetCode).trim() || "SET-01",
      trackName:
        overrides?.trackName !== undefined
          ? overrides.trackName
          : trackName.trim() || null,
      startDate:
        overrides?.startDate !== undefined
          ? overrides.startDate
          : startDate.trim() || null,
      endDate:
        overrides?.endDate !== undefined
          ? overrides.endDate
          : endDate.trim() || null,
      refAmbientTempC: overrides?.refAmbientTempC ?? refAmbientTempC,
      engineerSummary:
        overrides?.engineerSummary !== undefined
          ? overrides.engineerSummary
          : engineerSummary.trim(),
    }),
    [
      locale,
      dict.reportModal.defaultEventTitle,
      eventTitle,
      tyreSetCode,
      trackName,
      startDate,
      endDate,
      refAmbientTempC,
      engineerSummary,
    ]
  );

  const fetchPreview = useCallback(
    async (filterToRun: ReportFilter) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await previewEventReport(filterToRun);
        setPreview(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        onNotify("error", fmt(dict.toasts.reportPreviewFailed, { err: msg }));
      } finally {
        setLoading(false);
      }
    },
    [onNotify, dict.toasts.reportPreviewFailed, fmt]
  );

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      prevLocaleRef.current = locale;
      isTitleDirtyRef.current = false;

      const initSetCode = activeSetCode || "SET-01";
      const initFilter: ReportFilter = {
        locale,
        eventTitle: dict.reportModal.defaultEventTitle,
        tyreSetCode: initSetCode,
        trackName: null,
        startDate: null,
        endDate: null,
        refAmbientTempC: 25.0,
        engineerSummary: "",
      };

      setEventTitle(initFilter.eventTitle);
      setTyreSetCode(initSetCode);
      setTrackName("");
      setStartDate("");
      setEndDate("");
      setRefAmbientTempC(25.0);
      setEngineerSummary("");
      setErrorMsg(null);

      void getTyreSetsSummary()
        .then((sets) => setTyreSets(sets))
        .catch(() => {
          // Non-fatal: user can still type tyreSetCode manually
        });
      void fetchPreview(initFilter);
    }
  }, [isOpen, activeSetCode, locale, dict.reportModal.defaultEventTitle, fetchPreview]);

  useEffect(() => {
    if (!isOpen) return;
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;

    const nextTitle = isTitleDirtyRef.current
      ? eventTitle
      : dict.reportModal.defaultEventTitle;
    if (!isTitleDirtyRef.current) {
      setEventTitle(nextTitle);
    }
    void fetchPreview(buildFilter({ locale, eventTitle: nextTitle }));
  }, [isOpen, locale, dict.reportModal.defaultEventTitle, eventTitle, buildFilter, fetchPreview]);

  const setOptions = useMemo(() => {
    const codes = new Set<string>();
    if (tyreSetCode) codes.add(tyreSetCode);
    if (activeSetCode) codes.add(activeSetCode);
    tyreSets.forEach((s) => codes.add(s.setCode));
    return Array.from(codes);
  }, [tyreSets, tyreSetCode, activeSetCode]);

  if (!isOpen) return null;

  const handleRefreshPreview = () => {
    void fetchPreview(buildFilter());
  };

  const handlePrintPdf = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) {
      onNotify("error", dict.toasts.reportPreviewNotReady);
      return;
    }
    win.focus();
    win.print();
  };

  const handleSaveHtml = async () => {
    setExportingHtml(true);
    try {
      const safeCode = (tyreSetCode || "SET").replace(/[^a-zA-Z0-9_-]/g, "_");
      const filePath = await save({
        defaultPath: `PitWall_Report_${safeCode}.html`,
        filters: [{ name: "HTML", extensions: ["html"] }],
      });
      if (!filePath) {
        setExportingHtml(false);
        return;
      }
      await exportEventReportHtml(buildFilter(), filePath);
      onNotify("success", dict.toasts.savedReportHtml);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.saveReportHtmlFailed, { err: msg }));
    } finally {
      setExportingHtml(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#121721] border border-[#1F2937] rounded-xl w-full max-w-6xl h-[90vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937] shrink-0">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {dict.reportModal.title}
              </h2>
              <p className="text-[11px] text-slate-400">
                {dict.reportModal.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-carbon-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Split Body: Left Config + Right A4 Live Preview */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
          {/* Left Config Panel */}
          <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#1F2937] p-4 overflow-y-auto space-y-3.5 bg-carbon-900/50">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.reportModal.eventTitleLabel}
              </label>
              <input
                type="text"
                value={eventTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  isTitleDirtyRef.current =
                    val.trim() !== "" && val !== dict.reportModal.defaultEventTitle;
                  setEventTitle(val);
                }}
                className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.reportModal.tyreSetLabel}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  list="report-tyre-sets"
                  value={tyreSetCode}
                  onChange={(e) => setTyreSetCode(e.target.value)}
                  className="flex-1 bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono text-amber-300 outline-none"
                />
                <datalist id="report-tyre-sets">
                  {setOptions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              {setOptions.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {setOptions.slice(0, 6).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setTyreSetCode(c)}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        tyreSetCode === c
                          ? "bg-amber-500/20 border-amber-500 text-amber-300"
                          : "bg-carbon-950 border-[#1F2937] text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label className="text-[11px] text-slate-400">
                  {dict.reportModal.trackFilterLabel}
                </label>
                {activeTrackName && (
                  <button
                    type="button"
                    onClick={() =>
                      setTrackName((prev) =>
                        prev === activeTrackName ? "" : activeTrackName
                      )
                    }
                    className="text-[10px] text-cyan-400 hover:underline"
                  >
                    {trackName === activeTrackName
                      ? dict.reportModal.switchToAllTracks
                      : fmt(dict.reportModal.fillTrack, { track: activeTrackName })}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                placeholder={dict.reportModal.allTracksPlaceholder}
                className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {dict.reportModal.startDateLabel}
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2 py-1.5 text-xs font-mono text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {dict.reportModal.endDateLabel}
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2 py-1.5 text-xs font-mono text-slate-100 outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label className="text-[11px] text-slate-400">
                  {dict.reportModal.refAmbientTempLabel}
                </label>
                <button
                  type="button"
                  onClick={() => setRefAmbientTempC(Number(ambientTempC.toFixed(1)))}
                  className="text-[10px] font-mono text-cyan-400 hover:underline"
                >
                  {fmt(dict.reportModal.useCurrentTemp, {
                    temp: ambientTempC.toFixed(1),
                  })}
                </button>
              </div>
              <input
                type="number"
                step="0.5"
                value={refAmbientTempC}
                onChange={(e) => setRefAmbientTempC(Number(e.target.value))}
                className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-amber-300 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.reportModal.engineerSummaryLabel}
              </label>
              <textarea
                rows={4}
                value={engineerSummary}
                onChange={(e) => setEngineerSummary(e.target.value)}
                placeholder={dict.reportModal.engineerSummaryPlaceholder}
                className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-2 text-xs text-slate-100 outline-none resize-none"
              />
            </div>

            <button
              type="button"
              onClick={handleRefreshPreview}
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 text-xs font-semibold disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              {loading
                ? dict.reportModal.refreshingBtn
                : dict.reportModal.refreshPreviewBtn}
            </button>

            {/* Quick Summary Box */}
            {preview?.summary && (
              <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3 space-y-1.5 text-[11px]">
                <div className="font-mono uppercase tracking-wider text-slate-400 mb-1">
                  {dict.reportModal.summaryBoxTitle}
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">
                    {dict.reportModal.summarySessionsHc}
                  </span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {fmt(dict.reportModal.summarySessionsValue, {
                      sessions: preview.summary.sessionCount,
                      hc: preview.summary.heatCycles,
                    })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">
                    {dict.reportModal.summaryHitRate}
                  </span>
                  <span className="font-mono tabular-nums text-emerald-400">
                    {preview.summary.overallHitRatePct.toFixed(1)} %
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">
                    {dict.reportModal.summaryAvgDeltaP}
                  </span>
                  <span className="font-mono tabular-nums text-cyan-300">
                    +{preview.summary.avgDeltaPBar.toFixed(2)} {dict.common.units.bar}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">
                    {dict.reportModal.summaryAvgTemps}
                  </span>
                  <span className="font-mono tabular-nums text-amber-300">
                    {preview.summary.avgAmbientTempC.toFixed(1)} /{" "}
                    {preview.summary.avgTrackTempC.toFixed(1)}{" "}
                    {dict.common.units.celsius}
                  </span>
                </div>
              </div>
            )}
          </aside>

          {/* Right Live A4 Iframe Preview */}
          <main className="lg:col-span-8 bg-[#1E242E] p-4 sm:p-6 overflow-hidden flex flex-col">
            {errorMsg ? (
              <div className="flex-1 flex flex-col items-center justify-center bg-[#121721] border border-[#1F2937] rounded-lg p-6 text-center">
                <p className="text-sm text-red-400 font-medium mb-2">
                  {dict.reportModal.previewErrorTitle}
                </p>
                <p className="text-xs text-slate-400 max-w-md mb-4 font-mono">
                  {errorMsg}
                </p>
                <button
                  type="button"
                  onClick={handleRefreshPreview}
                  className="text-xs px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25"
                >
                  {dict.reportModal.retryBtn}
                </button>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
                <div className="w-full max-w-[820px] h-full bg-white rounded-md shadow-2xl overflow-hidden border border-slate-700">
                  <iframe
                    ref={iframeRef}
                    title={dict.reportModal.iframeTitle}
                    srcDoc={preview?.html ?? ""}
                    className="w-full h-full border-0 bg-white"
                  />
                </div>
              </div>
            )}
          </main>
        </div>

        {/* Bottom Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-[#1F2937] bg-carbon-900/70 shrink-0">
          <span className="text-[11px] text-slate-400">
            {dict.reportModal.footerHint}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded text-xs font-medium bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white transition-colors"
            >
              {dict.reportModal.closeBtn}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveHtml()}
              disabled={exportingHtml || !preview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50 transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              {exportingHtml
                ? dict.reportModal.savingHtmlBtn
                : dict.reportModal.saveHtmlBtn}
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={!preview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              {dict.reportModal.printPdfBtn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ReportExportModal;
