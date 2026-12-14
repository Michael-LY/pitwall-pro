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
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const [tyreSets, setTyreSets] = useState<TyreSetSummary[]>([]);
  const [eventTitle, setEventTitle] = useState<string>("赛事轮胎工程总结报告");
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
      eventTitle: (overrides?.eventTitle ?? eventTitle).trim() || "赛事轮胎工程总结报告",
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
        onNotify("error", `生成赛后报告预览失败: ${msg}`);
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!isOpen) return;
    const initSetCode = activeSetCode || "SET-01";
    const initFilter: ReportFilter = {
      eventTitle: "赛事轮胎工程总结报告",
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
  }, [isOpen, activeSetCode, fetchPreview]);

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
      onNotify("error", "报告预览尚未就绪，请先刷新预览");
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
      onNotify("success", "已成功保存赛后工程报告 HTML 文件");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", `保存 HTML 报告失败: ${msg}`);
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
                赛后轮胎工程报告生成器 / EVENT REPORT STUDIO
              </h2>
              <p className="text-[11px] text-slate-400">
                纯矢量 SVG 趋势与 O-M-I 热力分析 · 严格 A4 排版 (bar / °C)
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
                报告主标题 (Event Title)
              </label>
              <input
                type="text"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                目标胎套编号 (Tyre Set Code)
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
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-slate-400">
                  赛道过滤 (留空=全部赛道)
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
                      ? "切换为全部赛道"
                      : `填入: ${activeTrackName}`}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                placeholder="全部赛道"
                className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  起始日期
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
                  结束日期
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
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-slate-400">
                  下次发车参考气温 (°C)
                </label>
                <button
                  type="button"
                  onClick={() => setRefAmbientTempC(Number(ambientTempC.toFixed(1)))}
                  className="text-[10px] font-mono text-cyan-400 hover:underline"
                >
                  使用当前气温 ({ambientTempC.toFixed(1)}°C)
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
                工程师赛后评述 (Engineer Summary)
              </label>
              <textarea
                rows={4}
                value={engineerSummary}
                onChange={(e) => setEngineerSummary(e.target.value)}
                placeholder="填写本周末轮胎工况综述、下一步冷胎压设定建议、倾角调整方向等..."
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
              {loading ? "正在渲染报告..." : "刷新预览"}
            </button>

            {/* Quick Summary Box */}
            {preview?.summary && (
              <div className="bg-[#121721] border border-[#1F2937] rounded-lg p-3 space-y-1.5 text-[11px]">
                <div className="font-mono uppercase tracking-wider text-slate-400 mb-1">
                  报告统计摘要
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">有效节次 / HC</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {preview.summary.sessionCount} 节 / {preview.summary.heatCycles} HC
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">窗口命中率</span>
                  <span className="font-mono tabular-nums text-emerald-400">
                    {preview.summary.overallHitRatePct.toFixed(1)} %
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">平均压升 ΔP</span>
                  <span className="font-mono tabular-nums text-cyan-300">
                    +{preview.summary.avgDeltaPBar.toFixed(2)} bar
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">平均环境 / 赛道</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    {preview.summary.avgAmbientTempC.toFixed(1)} /{" "}
                    {preview.summary.avgTrackTempC.toFixed(1)} °C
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
                  无法生成报告预览
                </p>
                <p className="text-xs text-slate-400 max-w-md mb-4 font-mono">
                  {errorMsg}
                </p>
                <button
                  type="button"
                  onClick={handleRefreshPreview}
                  className="text-xs px-3 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25"
                >
                  重试渲染
                </button>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
                <div className="w-full max-w-[820px] h-full bg-white rounded-md shadow-2xl overflow-hidden border border-slate-700">
                  <iframe
                    ref={iframeRef}
                    title="PitWall Pro Event Report Preview"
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
            提示：点击「导出 / 打印 A4 PDF」可在系统打印对话框中选择“另存为 PDF”，保留全部矢量图表。
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded text-xs font-medium bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white transition-colors"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={() => void handleSaveHtml()}
              disabled={exportingHtml || !preview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50 transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              {exportingHtml ? "保存中..." : "保存 HTML 文件"}
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={!preview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              导出 / 打印 A4 PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ReportExportModal;
