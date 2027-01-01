import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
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

function parseNumericInput(raw: string): number {
  if (raw.trim() === "") return Number.NaN;
  return Number(raw);
}

function numericInputValue(val: number): string | number {
  return Number.isFinite(val) ? val : "";
}

function formatSigned(val: number | null | undefined, digits: number): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return `${val >= 0 ? "+" : ""}${val.toFixed(digits)}`;
}

function formatFixed(val: number | null | undefined, digits: number): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return val.toFixed(digits);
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
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isTitleDirtyRef = useRef<boolean>(false);
  const prevLocaleRef = useRef(locale);
  const wasOpenRef = useRef<boolean>(false);
  const previewRequestIdRef = useRef<number>(0);
  const exportingHtmlRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);

  const [tyreSets, setTyreSets] = useState<TyreSetSummary[]>([]);
  const [eventTitle, setEventTitle] = useState<string>(dict.reportModal.defaultEventTitle);
  const eventTitleRef = useRef<string>(eventTitle);
  eventTitleRef.current = eventTitle;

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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
      if (!Number.isFinite(filterToRun.refAmbientTempC) || filterToRun.refAmbientTempC <= -273.15) {
        onNotify("error", dict.toasts.reportTempInvalid);
        return;
      }
      const reqId = ++previewRequestIdRef.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await previewEventReport(filterToRun);
        if (!mountedRef.current || reqId !== previewRequestIdRef.current) return;
        setPreview(res);
      } catch (err) {
        if (!mountedRef.current || reqId !== previewRequestIdRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        onNotify("error", fmt(dict.toasts.reportPreviewFailed, { err: msg }));
      } finally {
        if (mountedRef.current && reqId === previewRequestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [onNotify, dict.toasts.reportPreviewFailed, dict.toasts.reportTempInvalid, fmt]
  );

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      previewRequestIdRef.current += 1;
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

      const setsReqId = previewRequestIdRef.current;
      void getTyreSetsSummary()
        .then((sets) => {
          if (mountedRef.current && wasOpenRef.current && previewRequestIdRef.current >= setsReqId) {
            setTyreSets(sets);
          }
        })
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
      ? eventTitleRef.current
      : dict.reportModal.defaultEventTitle;
    if (!isTitleDirtyRef.current) {
      setEventTitle(nextTitle);
    }
    void fetchPreview(buildFilter({ locale, eventTitle: nextTitle }));
  }, [isOpen, locale, dict.reportModal.defaultEventTitle, buildFilter, fetchPreview]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !exportingHtmlRef.current) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const setOptions = useMemo(() => {
    const codes = new Set<string>();
    if (tyreSetCode) codes.add(tyreSetCode);
    if (activeSetCode) codes.add(activeSetCode);
    tyreSets.forEach((s) => codes.add(s.setCode));
    return Array.from(codes);
  }, [tyreSets, tyreSetCode, activeSetCode]);

  const hasInvalidDateRange = Boolean(
    startDate.trim() && endDate.trim() && startDate.trim() > endDate.trim()
  );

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
    try {
      win.focus();
      win.print();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.reportPrintFailed, { err: msg }));
    }
  };

  const handleSaveHtml = async () => {
    if (exportingHtmlRef.current) return;
    if (!Number.isFinite(refAmbientTempC) || refAmbientTempC <= -273.15) {
      onNotify("error", dict.toasts.reportTempInvalid);
      return;
    }
    exportingHtmlRef.current = true;
    setExportingHtml(true);
    try {
      const safeCode = (tyreSetCode || "SET").replace(/[^a-zA-Z0-9_-]/g, "_");
      const filePath = await save({
        defaultPath: `PitWall_Report_${safeCode}.html`,
        filters: [{ name: "HTML", extensions: ["html"] }],
      });
      if (!filePath) {
        return;
      }
      await exportEventReportHtml(buildFilter(), filePath);
      onNotify("success", dict.toasts.savedReportHtml);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.saveReportHtmlFailed, { err: msg }));
    } finally {
      exportingHtmlRef.current = false;
      if (mountedRef.current) {
        setExportingHtml(false);
      }
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !exportingHtmlRef.current) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 qlf-modal-backdrop flex items-center justify-center p-4"
      onClick={handleBackdropClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-qlf-surface border border-qlf-border-strong border-t-2 border-t-qlf-ink rounded-[2px] w-full max-w-6xl h-[90vh] flex flex-col shadow-qlf"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-qlf-border bg-qlf-surface-alt shrink-0">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-qlf-accent-text" />
            <div>
              <h2 id={titleId} className="font-display text-sm font-bold text-qlf-ink">
                {dict.reportModal.title}
              </h2>
              <p className="text-[0.8125rem] text-qlf-muted">
                {dict.reportModal.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={exportingHtml}
            aria-label={dict.common.actions.close}
            onClick={onClose}
            className="p-1.5 rounded-[2px] text-qlf-muted hover:text-qlf-ink hover:bg-qlf-surface-subtle disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Split Body: Left Config + Right A4 Live Preview */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
          {/* Left Config Panel */}
          <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-qlf-border p-4 overflow-y-auto space-y-3.5 bg-qlf-surface-alt">
            <div>
              <label
                htmlFor={`${baseId}-eventTitle`}
                className="block text-[0.8125rem] text-qlf-muted mb-1"
              >
                {dict.reportModal.eventTitleLabel}
              </label>
              <input
                id={`${baseId}-eventTitle`}
                type="text"
                value={eventTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  isTitleDirtyRef.current =
                    val.trim() !== "" && val !== dict.reportModal.defaultEventTitle;
                  setEventTitle(val);
                }}
                className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={`${baseId}-tyreSet`}
                className="block text-[0.8125rem] text-qlf-muted mb-1"
              >
                {dict.reportModal.tyreSetLabel}
              </label>
              <div className="flex gap-2">
                <input
                  id={`${baseId}-tyreSet`}
                  type="text"
                  list={`${baseId}-tyre-sets`}
                  value={tyreSetCode}
                  onChange={(e) => setTyreSetCode(e.target.value)}
                  className="flex-1 bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono font-bold text-qlf-ink outline-none"
                />
                <datalist id={`${baseId}-tyre-sets`}>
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
                      className={`px-2 py-0.5 rounded-[2px] text-xs font-mono border ${
                        tyreSetCode === c
                          ? "bg-qlf-inv border-qlf-inv text-qlf-inv-fg font-bold"
                          : "bg-qlf-surface border-qlf-border text-qlf-secondary hover:text-qlf-ink hover:border-qlf-accent"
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
                <label
                  htmlFor={`${baseId}-track`}
                  className="text-[0.8125rem] text-qlf-muted"
                >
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
                    className="text-xs text-qlf-accent-text hover:underline"
                  >
                    {trackName === activeTrackName
                      ? dict.reportModal.switchToAllTracks
                      : fmt(dict.reportModal.fillTrack, { track: activeTrackName })}
                  </button>
                )}
              </div>
              <input
                id={`${baseId}-track`}
                type="text"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                placeholder={dict.reportModal.allTracksPlaceholder}
                className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs text-qlf-ink outline-none"
              />
            </div>

            <div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor={`${baseId}-startDate`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.reportModal.startDateLabel}
                  </label>
                  <input
                    id={`${baseId}-startDate`}
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2 py-1.5 text-xs font-mono text-qlf-ink outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-endDate`}
                    className="block text-[0.8125rem] text-qlf-muted mb-1"
                  >
                    {dict.reportModal.endDateLabel}
                  </label>
                  <input
                    id={`${baseId}-endDate`}
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2 py-1.5 text-xs font-mono text-qlf-ink outline-none"
                  />
                </div>
              </div>
              {hasInvalidDateRange && (
                <div
                  role="alert"
                  className="mt-1.5 inline-flex items-center gap-1 text-[0.8125rem] text-qlf-warn font-medium"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{dict.reportModal.invalidDateRange}</span>
                </div>
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label
                  htmlFor={`${baseId}-refTemp`}
                  className="text-[0.8125rem] text-qlf-muted"
                >
                  {dict.reportModal.refAmbientTempLabel}
                </label>
                {Number.isFinite(ambientTempC) && (
                  <button
                    type="button"
                    onClick={() => setRefAmbientTempC(Number(ambientTempC.toFixed(1)))}
                    className="text-xs font-mono text-qlf-accent-text hover:underline"
                  >
                    {fmt(dict.reportModal.useCurrentTemp, {
                      temp: ambientTempC.toFixed(1),
                    })}
                  </button>
                )}
              </div>
              <input
                id={`${baseId}-refTemp`}
                type="number"
                step="0.1"
                value={numericInputValue(refAmbientTempC)}
                onChange={(e) =>
                  setRefAmbientTempC(parseNumericInput(e.target.value))
                }
                className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold text-qlf-accent-text outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={`${baseId}-summary`}
                className="block text-[0.8125rem] text-qlf-muted mb-1"
              >
                {dict.reportModal.engineerSummaryLabel}
              </label>
              <textarea
                id={`${baseId}-summary`}
                rows={4}
                value={engineerSummary}
                onChange={(e) => setEngineerSummary(e.target.value)}
                placeholder={dict.reportModal.engineerSummaryPlaceholder}
                className="w-full bg-qlf-surface border border-qlf-border focus:border-qlf-accent rounded-[2px] px-2.5 py-2 text-xs text-qlf-ink outline-none resize-none"
              />
            </div>

            <button
              type="button"
              onClick={handleRefreshPreview}
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-[2px] bg-qlf-tint-soft border border-qlf-accent text-qlf-ink hover:bg-qlf-tint text-xs font-bold disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-qlf-accent-text ${loading ? "animate-spin" : ""}`}
              />
              {loading
                ? dict.reportModal.refreshingBtn
                : dict.reportModal.refreshPreviewBtn}
            </button>

            {/* Quick Summary Box */}
            {preview?.summary && (
              <div className="bg-qlf-surface border border-qlf-border-strong rounded-[2px] p-3 space-y-1.5 text-[0.8125rem]">
                <div className="font-mono font-bold uppercase tracking-wider text-qlf-ink pb-1 border-b border-qlf-border">
                  {dict.reportModal.summaryBoxTitle}
                </div>
                <div className="flex justify-between">
                  <span className="text-qlf-muted">
                    {dict.reportModal.summarySessionsHc}
                  </span>
                  <span className="font-mono tabular-nums text-qlf-ink font-semibold">
                    {fmt(dict.reportModal.summarySessionsValue, {
                      sessions: preview.summary.sessionCount,
                      hc: preview.summary.heatCycles,
                    })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-qlf-muted">
                    {dict.reportModal.summaryHitRate}
                  </span>
                  <span className="font-mono tabular-nums text-qlf-ok font-bold">
                    {formatFixed(preview.summary.overallHitRatePct, 1)} %
                  </span>
                </div>
                <div className="text-xs text-qlf-muted leading-snug">
                  {dict.reportModal.summaryHitRateHint}
                </div>
                <div className="flex justify-between">
                  <span className="text-qlf-muted">
                    {dict.reportModal.summaryAvgDeltaP}
                  </span>
                  <span className="font-mono tabular-nums text-qlf-accent-text font-semibold">
                    {formatSigned(preview.summary.avgDeltaPBar, 2)} {dict.common.units.bar}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-qlf-muted">
                    {dict.reportModal.summaryAvgTemps}
                  </span>
                  <span className="font-mono tabular-nums text-qlf-warn font-semibold">
                    {formatFixed(preview.summary.avgAmbientTempC, 1)} /{" "}
                    {formatFixed(preview.summary.avgTrackTempC, 1)}{" "}
                    {dict.common.units.celsius}
                  </span>
                </div>
              </div>
            )}
          </aside>

          {/* Right Live A4 Iframe Preview */}
          <main className="lg:col-span-8 bg-qlf-surface-subtle p-4 sm:p-6 overflow-hidden flex flex-col">
            {errorMsg ? (
              <div className="flex-1 flex flex-col items-center justify-center bg-qlf-surface border border-qlf-alert rounded-[2px] p-6 text-center">
                <p className="text-sm text-qlf-alert-text font-bold mb-2">
                  {dict.reportModal.previewErrorTitle}
                </p>
                <p className="text-xs text-qlf-secondary max-w-md mb-4 font-mono">
                  {errorMsg}
                </p>
                <button
                  type="button"
                  onClick={handleRefreshPreview}
                  className="text-xs font-bold px-3.5 py-1.5 rounded-[2px] bg-qlf-accent text-qlf-accent-fg hover:bg-qlf-accent-bright"
                >
                  {dict.reportModal.retryBtn}
                </button>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
                <div className="w-full max-w-[820px] h-full bg-white rounded-none shadow-qlf overflow-hidden border border-qlf-border-strong">
                  {/* Sandbox omits allow-scripts/forms/popups/top-navigation to block any injected script; allow-same-origin + allow-modals lets parent print() work without cross-origin SecurityError */}
                  <iframe
                    ref={iframeRef}
                    title={dict.reportModal.iframeTitle}
                    srcDoc={preview?.html ?? ""}
                    sandbox="allow-modals allow-same-origin"
                    className="w-full h-full border-0 bg-white"
                  />
                </div>
              </div>
            )}
          </main>
        </div>

        {/* Bottom Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-qlf-border bg-qlf-surface-alt shrink-0">
          <span className="text-[0.8125rem] text-qlf-muted">
            {dict.reportModal.footerHint}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-[2px] text-xs font-medium bg-qlf-surface border border-qlf-border text-qlf-secondary hover:text-qlf-ink transition-colors"
            >
              {dict.reportModal.closeBtn}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveHtml()}
              disabled={exportingHtml || !preview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[2px] text-xs font-bold bg-qlf-tint-soft border border-qlf-accent text-qlf-ink hover:bg-qlf-tint disabled:opacity-50 transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5 text-qlf-accent-text" />
              {exportingHtml
                ? dict.reportModal.savingHtmlBtn
                : dict.reportModal.saveHtmlBtn}
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={!preview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[2px] text-xs font-bold bg-qlf-accent hover:bg-qlf-accent-bright text-qlf-accent-fg disabled:opacity-50 transition-colors"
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
