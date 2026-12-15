import { useEffect, useState } from "react";
import { ClipboardCheck, X } from "lucide-react";
import { saveMeasurementLog } from "../api/tauri";
import { useI18n } from "../i18n";
import type {
  FourWheelValues,
  MeasurementLog,
  MeasurementStage,
  NewMeasurementLog,
  TyrePreset,
  WheelId,
  WheelMeasurement,
  WorkbenchState,
} from "../types/telemetry";

export interface RecordLogModalProps {
  isOpen: boolean;
  initialStage?: MeasurementStage;
  workbench: WorkbenchState;
  activePreset: TyrePreset;
  onClose: () => void;
  onSaved: (saved: MeasurementLog) => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const SESSION_CAPSULES = [
  "FP1",
  "FP2",
  "FP3",
  "Qualifying",
  "Race 1",
  "Race 2",
  "Track Day",
];

const STAGE_IDS: MeasurementStage[] = ["COLD_SET", "HOT_PIT_IN", "POST_BLEED"];
const WHEEL_IDS: WheelId[] = ["fl", "fr", "rl", "rr"];

function getLocalDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getLocalTimeStr(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function buildWheelsFromWorkbench(
  wb: WorkbenchState,
  stage: MeasurementStage
): FourWheelValues<WheelMeasurement> {
  const isColdOnly = stage === "COLD_SET";
  const mapWheel = (w: WheelId): WheelMeasurement => {
    const src = wb.wheels[w];
    return {
      coldBar: Number(src.coldBar.toFixed(2)),
      hotTargetBar: Number(src.hotTargetBar.toFixed(2)),
      hotActualBar: isColdOnly ? null : Number(src.hotActualBar.toFixed(2)),
      tempI: isColdOnly ? null : Number(src.tempI.toFixed(1)),
      tempM: isColdOnly ? null : Number(src.tempM.toFixed(1)),
      tempO: isColdOnly ? null : Number(src.tempO.toFixed(1)),
    };
  };
  return {
    fl: mapWheel("fl"),
    fr: mapWheel("fr"),
    rl: mapWheel("rl"),
    rr: mapWheel("rr"),
  };
}

export function RecordLogModal({
  isOpen,
  initialStage,
  workbench,
  activePreset,
  onClose,
  onSaved,
  onNotify,
}: RecordLogModalProps) {
  const { dict, fmt, presetName } = useI18n();
  const [logDate, setLogDate] = useState<string>("");
  const [logTime, setLogTime] = useState<string>("");
  const [stage, setStage] = useState<MeasurementStage>("COLD_SET");
  const [sessionName, setSessionName] = useState<string>("FP1");
  const [trackName, setTrackName] = useState<string>("");
  const [tyreSetCode, setTyreSetCode] = useState<string>("");
  const [tyreCompound, setTyreCompound] = useState<string>("");
  const [ambientTempC, setAmbientTempC] = useState<number>(25);
  const [trackTempC, setTrackTempC] = useState<number>(35);
  const [atmPressureBar, setAtmPressureBar] = useState<number>(1.013);
  const [notes, setNotes] = useState<string>("");
  const [wheels, setWheels] = useState<FourWheelValues<WheelMeasurement>>(() =>
    buildWheelsFromWorkbench(workbench, initialStage ?? "COLD_SET")
  );
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    const initStage: MeasurementStage = initialStage ?? "COLD_SET";
    setLogDate(getLocalDateStr());
    setLogTime(getLocalTimeStr());
    setStage(initStage);
    setSessionName("FP1");
    setTrackName(workbench.trackName || "");
    setTyreSetCode(workbench.tyreSetCode || "SET-01");
    setTyreCompound(presetName(activePreset));
    setAmbientTempC(Number(workbench.ambientTempC.toFixed(1)));
    setTrackTempC(Number(workbench.trackTempC.toFixed(1)));
    setAtmPressureBar(Number(workbench.atmPressureBar.toFixed(3)));
    setNotes("");
    setWheels(buildWheelsFromWorkbench(workbench, initStage));
  }, [isOpen, initialStage, workbench, activePreset]);

  if (!isOpen) return null;

  const handleStageSwitch = (nextStage: MeasurementStage) => {
    setStage(nextStage);
    if (nextStage === "COLD_SET") {
      setWheels((prev) => ({
        fl: { ...prev.fl, hotActualBar: null, tempI: null, tempM: null, tempO: null },
        fr: { ...prev.fr, hotActualBar: null, tempI: null, tempM: null, tempO: null },
        rl: { ...prev.rl, hotActualBar: null, tempI: null, tempM: null, tempO: null },
        rr: { ...prev.rr, hotActualBar: null, tempI: null, tempM: null, tempO: null },
      }));
    } else {
      setWheels((prev) => {
        const fillFromWb = (w: WheelId): WheelMeasurement => ({
          ...prev[w],
          hotActualBar:
            prev[w].hotActualBar ?? Number(workbench.wheels[w].hotActualBar.toFixed(2)),
          tempI: prev[w].tempI ?? Number(workbench.wheels[w].tempI.toFixed(1)),
          tempM: prev[w].tempM ?? Number(workbench.wheels[w].tempM.toFixed(1)),
          tempO: prev[w].tempO ?? Number(workbench.wheels[w].tempO.toFixed(1)),
        });
        return {
          fl: fillFromWb("fl"),
          fr: fillFromWb("fr"),
          rl: fillFromWb("rl"),
          rr: fillFromWb("rr"),
        };
      });
    }
  };

  const updateWheelField = (
    wheelId: WheelId,
    field: keyof WheelMeasurement,
    raw: string,
    nullable: boolean
  ) => {
    setWheels((prev) => {
      const nextVal =
        nullable && raw.trim() === ""
          ? null
          : Number.isFinite(Number(raw))
            ? Number(raw)
            : prev[wheelId][field];
      return {
        ...prev,
        [wheelId]: {
          ...prev[wheelId],
          [field]: nextVal,
        },
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackName.trim()) {
      onNotify("error", dict.toasts.trackRequired);
      return;
    }
    if (!tyreSetCode.trim()) {
      onNotify("error", dict.toasts.setCodeRequired);
      return;
    }
    if (!sessionName.trim()) {
      onNotify("error", dict.toasts.sessionRequired);
      return;
    }

    const payload: NewMeasurementLog = {
      logDate,
      logTime,
      trackName: trackName.trim(),
      sessionName: sessionName.trim(),
      stage,
      tyreSetCode: tyreSetCode.trim(),
      tyreCompound: tyreCompound.trim() || presetName(activePreset),
      ambientTempC,
      trackTempC,
      atmPressureBar,
      fl: wheels.fl,
      fr: wheels.fr,
      rl: wheels.rl,
      rr: wheels.rr,
      notes: notes.trim(),
    };

    setSaving(true);
    try {
      const saved = await saveMeasurementLog(payload);
      onNotify(
        "success",
        fmt(dict.toasts.savedRecord, {
          id: saved.id,
          session: saved.sessionName,
          stage: saved.stage,
        })
      );
      onSaved(saved);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.saveRecordFailed, { err: msg }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#121721] border border-[#1F2937] rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937]">
          <div className="flex items-center gap-2.5">
            <ClipboardCheck className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {dict.recordModal.title}
              </h2>
              <p className="text-[11px] text-slate-400">
                {dict.recordModal.subtitle}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Stage & Session Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
                {dict.recordModal.stageLabel}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {STAGE_IDS.map((stageId) => {
                  const st = dict.common.stages[stageId];
                  const active = stage === stageId;
                  return (
                    <button
                      key={stageId}
                      type="button"
                      onClick={() => handleStageSwitch(stageId)}
                      className={`p-2 rounded border text-left transition-all ${
                        active
                          ? stageId === "COLD_SET"
                            ? "bg-cyan-500/15 border-cyan-500 text-cyan-300"
                            : stageId === "HOT_PIT_IN"
                              ? "bg-amber-500/15 border-amber-500 text-amber-300"
                              : "bg-emerald-500/15 border-emerald-500 text-emerald-300"
                          : "bg-carbon-900 border-[#1F2937] text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <div className="text-[11px] font-mono font-bold">
                        {st.code}
                      </div>
                      <div className="text-[10px] opacity-80 mt-0.5">
                        {st.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
                {dict.recordModal.sessionLabel}
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {SESSION_CAPSULES.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => setSessionName(cap)}
                    className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors ${
                      sessionName === cap
                        ? "bg-amber-500 border-amber-400 text-carbon-950 font-bold"
                        : "bg-carbon-900 border-[#1F2937] text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {cap}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder={dict.recordModal.sessionPlaceholder}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-3 py-1.5 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
          </div>

          {/* Metadata & Environment Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-carbon-900/70 border border-[#1F2937] rounded-lg p-3.5">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.dateLabel}
              </label>
              <input
                type="date"
                value={logDate}
                onChange={(e) => setLogDate(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.timeLabel}
              </label>
              <input
                type="time"
                value={logTime}
                onChange={(e) => setLogTime(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.trackLabel}
              </label>
              <input
                type="text"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                placeholder={dict.recordModal.trackPlaceholder}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.tyreSetLabel}
              </label>
              <input
                type="text"
                value={tyreSetCode}
                onChange={(e) => setTyreSetCode(e.target.value)}
                placeholder={dict.recordModal.tyreSetPlaceholder}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono text-amber-300 outline-none focus:border-amber-500"
              />
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.compoundLabel}
              </label>
              <input
                type="text"
                value={tyreCompound}
                onChange={(e) => setTyreCompound(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.ambientTempLabel}
              </label>
              <input
                type="number"
                step="0.5"
                value={ambientTempC}
                onChange={(e) => setAmbientTempC(Number(e.target.value))}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.trackTempLabel}
              </label>
              <input
                type="number"
                step="0.5"
                value={trackTempC}
                onChange={(e) => setTrackTempC(Number(e.target.value))}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-amber-300 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                {dict.recordModal.atmPressureLabel}
              </label>
              <input
                type="number"
                step="0.001"
                value={atmPressureBar}
                onChange={(e) => setAtmPressureBar(Number(e.target.value))}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-cyan-300 outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          {/* 4-Wheel Matrix */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                {dict.recordModal.matrixTitle}
              </span>
              {stage === "COLD_SET" && (
                <span className="text-[11px] text-cyan-400">
                  {dict.recordModal.coldSetHint}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {WHEEL_IDS.map((id) => {
                const w = wheels[id];
                const wheelMeta = dict.common.wheels[id];
                return (
                  <div
                    key={id}
                    className="bg-carbon-900 border border-[#1F2937] rounded-lg p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between border-b border-[#1F2937] pb-1.5">
                      <span className="text-xs font-mono font-bold text-slate-200">
                        {wheelMeta.code} {wheelMeta.short}
                      </span>
                      {w.hotActualBar !== null && (
                        <span className="text-[11px] font-mono tabular-nums text-cyan-400">
                          {dict.common.units.deltaP} {(w.hotActualBar - w.coldBar) >= 0 ? "+" : ""}
                          {(w.hotActualBar - w.coldBar).toFixed(2)} {dict.common.units.bar}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {dict.recordModal.coldBarLabel}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          required
                          value={w.coldBar}
                          onChange={(e) =>
                            updateWheelField(id, "coldBar", e.target.value, false)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100 outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {dict.recordModal.hotTargetBarLabel}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          required
                          value={w.hotTargetBar}
                          onChange={(e) =>
                            updateWheelField(
                              id,
                              "hotTargetBar",
                              e.target.value,
                              false
                            )
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-emerald-300 outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {dict.recordModal.hotActualBarLabel}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          placeholder={dict.recordModal.hotActualPlaceholder}
                          value={w.hotActualBar ?? ""}
                          onChange={(e) =>
                            updateWheelField(
                              id,
                              "hotActualBar",
                              e.target.value,
                              true
                            )
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-amber-300 outline-none focus:border-amber-500 placeholder:text-slate-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {dict.recordModal.tempILabel}
                        </label>
                        <input
                          type="number"
                          step="1"
                          placeholder="—"
                          value={w.tempI ?? ""}
                          onChange={(e) =>
                            updateWheelField(id, "tempI", e.target.value, true)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-200 outline-none focus:border-cyan-500 placeholder:text-slate-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {dict.recordModal.tempMLabel}
                        </label>
                        <input
                          type="number"
                          step="1"
                          placeholder="—"
                          value={w.tempM ?? ""}
                          onChange={(e) =>
                            updateWheelField(id, "tempM", e.target.value, true)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-200 outline-none focus:border-cyan-500 placeholder:text-slate-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {dict.recordModal.tempOLabel}
                        </label>
                        <input
                          type="number"
                          step="1"
                          placeholder="—"
                          value={w.tempO ?? ""}
                          onChange={(e) =>
                            updateWheelField(id, "tempO", e.target.value, true)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-200 outline-none focus:border-cyan-500 placeholder:text-slate-600"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              {dict.recordModal.notesLabel}
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={dict.recordModal.notesPlaceholder}
              className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-3 py-2 text-xs text-slate-100 outline-none resize-none"
            />
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#1F2937]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded text-xs font-medium bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white transition-colors"
            >
              {dict.recordModal.cancelBtn}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
            >
              {saving ? dict.recordModal.savingBtn : dict.recordModal.saveBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default RecordLogModal;
