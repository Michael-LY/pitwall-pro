import { useEffect, useId, useRef, useState } from "react";
import { ClipboardCheck, X } from "lucide-react";
import { saveMeasurementLog, updateMeasurementLog } from "../api/tauri";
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
import { TirePressureInput } from "./TirePressureInput";

export interface RecordLogModalProps {
  isOpen: boolean;
  initialStage?: MeasurementStage;
  editingLog?: MeasurementLog | null;
  workbench?: WorkbenchState;
  activePreset?: TyrePreset;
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

function emptyWheels(): FourWheelValues<WheelMeasurement> {
  const make = (): WheelMeasurement => ({
    coldBar: 0,
    hotTargetBar: 0,
    hotActualBar: null,
    tempI: null,
    tempM: null,
    tempO: null,
  });
  return { fl: make(), fr: make(), rl: make(), rr: make() };
}

function cloneWheels(
  w: FourWheelValues<WheelMeasurement>
): FourWheelValues<WheelMeasurement> {
  return {
    fl: { ...w.fl },
    fr: { ...w.fr },
    rl: { ...w.rl },
    rr: { ...w.rr },
  };
}

function parseNumericInput(raw: string): number {
  if (raw.trim() === "") return Number.NaN;
  return Number(raw);
}

function numericInputValue(val: number | null): string | number {
  return typeof val === "number" && Number.isFinite(val) ? val : "";
}

function isValidPressure(val: number): boolean {
  return Number.isFinite(val) && val > 0;
}

function isValidTemp(val: number): boolean {
  return Number.isFinite(val) && val > -273.15;
}

export function RecordLogModal({
  isOpen,
  initialStage,
  editingLog,
  workbench,
  activePreset,
  onClose,
  onSaved,
  onNotify,
}: RecordLogModalProps) {
  const { dict, fmt, presetName } = useI18n();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const initKeyRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const isEditMode = editingLog != null;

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
    workbench
      ? buildWheelsFromWorkbench(workbench, initialStage ?? "COLD_SET")
      : emptyWheels()
  );
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) {
      initKeyRef.current = null;
      return;
    }
    const initKey = editingLog ? `edit:${editingLog.id}` : "create";
    if (initKeyRef.current === initKey) return;
    initKeyRef.current = initKey;

    if (editingLog) {
      setLogDate(editingLog.logDate);
      setLogTime(editingLog.logTime);
      setStage(editingLog.stage);
      setSessionName(editingLog.sessionName);
      setTrackName(editingLog.trackName);
      setTyreSetCode(editingLog.tyreSetCode);
      setTyreCompound(editingLog.tyreCompound);
      setAmbientTempC(editingLog.ambientTempC);
      setTrackTempC(editingLog.trackTempC);
      setAtmPressureBar(editingLog.atmPressureBar);
      setNotes(editingLog.notes);
      setWheels(cloneWheels(editingLog));
      return;
    }

    const initStage: MeasurementStage = initialStage ?? "COLD_SET";
    setLogDate(getLocalDateStr());
    setLogTime(getLocalTimeStr());
    setStage(initStage);
    setSessionName("FP1");
    setNotes("");
    if (workbench) {
      setTrackName(workbench.trackName || "");
      setTyreSetCode(workbench.tyreSetCode || "SET-01");
      setTyreCompound(activePreset ? presetName(activePreset) : "");
      setAmbientTempC(Number(workbench.ambientTempC.toFixed(1)));
      setTrackTempC(Number(workbench.trackTempC.toFixed(1)));
      setAtmPressureBar(Number(workbench.atmPressureBar.toFixed(3)));
      setWheels(buildWheelsFromWorkbench(workbench, initStage));
    }
  }, [isOpen, editingLog, initialStage, workbench, activePreset, presetName]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingRef.current) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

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
        const fillFromWb = (w: WheelId): WheelMeasurement => {
          const wbWheel = workbench?.wheels[w];
          return {
            ...prev[w],
            hotActualBar:
              prev[w].hotActualBar ??
              (wbWheel ? Number(wbWheel.hotActualBar.toFixed(2)) : null),
            tempI:
              prev[w].tempI ??
              (wbWheel ? Number(wbWheel.tempI.toFixed(1)) : null),
            tempM:
              prev[w].tempM ??
              (wbWheel ? Number(wbWheel.tempM.toFixed(1)) : null),
            tempO:
              prev[w].tempO ??
              (wbWheel ? Number(wbWheel.tempO.toFixed(1)) : null),
          };
        };
        return {
          fl: fillFromWb("fl"),
          fr: fillFromWb("fr"),
          rl: fillFromWb("rl"),
          rr: fillFromWb("rr"),
        };
      });
    }
  };

  const updateWheelPressure = (
    wheelId: WheelId,
    field: "coldBar" | "hotTargetBar" | "hotActualBar",
    next: number,
    nullable: boolean
  ) => {
    setWheels((prev) => ({
      ...prev,
      [wheelId]: {
        ...prev[wheelId],
        [field]: Number.isNaN(next) && nullable ? null : next,
      },
    }));
  };

  const updateWheelField = (
    wheelId: WheelId,
    field: keyof WheelMeasurement,
    raw: string,
    nullable: boolean
  ) => {
    setWheels((prev) => {
      const nextVal =
        raw.trim() === ""
          ? nullable
            ? null
            : Number.NaN
          : Number(raw);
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
    if (savingRef.current) return;

    if (!logDate.trim() || !logTime.trim()) {
      onNotify("error", dict.toasts.recordDateTimeRequired);
      return;
    }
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
    if (
      !isValidTemp(ambientTempC) ||
      !isValidTemp(trackTempC) ||
      !Number.isFinite(atmPressureBar) ||
      atmPressureBar <= 0 ||
      atmPressureBar > 5.0
    ) {
      onNotify("error", dict.toasts.recordEnvInvalid);
      return;
    }

    for (const id of WHEEL_IDS) {
      const w = wheels[id];
      const hotActualOk = w.hotActualBar === null || isValidPressure(w.hotActualBar);
      const tempsOk =
        (w.tempI === null || isValidTemp(w.tempI)) &&
        (w.tempM === null || isValidTemp(w.tempM)) &&
        (w.tempO === null || isValidTemp(w.tempO));
      if (
        !isValidPressure(w.coldBar) ||
        !isValidPressure(w.hotTargetBar) ||
        !hotActualOk ||
        !tempsOk
      ) {
        onNotify(
          "error",
          fmt(dict.toasts.recordWheelInvalid, { code: dict.common.wheels[id].code })
        );
        return;
      }
    }

    const payload: NewMeasurementLog = {
      logDate: logDate.trim(),
      logTime: logTime.trim(),
      trackName: trackName.trim(),
      sessionName: sessionName.trim(),
      stage,
      tyreSetCode: tyreSetCode.trim(),
      tyreCompound:
        tyreCompound.trim() ||
        (activePreset ? presetName(activePreset) : editingLog?.tyreCompound ?? ""),
      presetId: editingLog
        ? (editingLog.presetId ?? null)
        : (activePreset?.id ?? null),
      ambientTempC,
      trackTempC,
      atmPressureBar,
      fl: wheels.fl,
      fr: wheels.fr,
      rl: wheels.rl,
      rr: wheels.rr,
      notes: notes.trim(),
    };

    savingRef.current = true;
    setSaving(true);
    try {
      const saved = editingLog
        ? await updateMeasurementLog(editingLog.id, payload)
        : await saveMeasurementLog(payload);
      onNotify(
        "success",
        fmt(
          editingLog ? dict.recordModal.updatedToast : dict.toasts.savedRecord,
          {
            id: saved.id,
            session: saved.sessionName,
            stage: saved.stage,
          }
        )
      );
      onSaved(saved);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", fmt(dict.toasts.saveRecordFailed, { err: msg }));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !savingRef.current) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleBackdropClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-[#121721] border border-[#1F2937] rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937]">
          <div className="flex items-center gap-2.5">
            <ClipboardCheck className="w-5 h-5 text-amber-400" />
            <div>
              <h2 id={titleId} className="text-sm font-semibold text-slate-100">
                {isEditMode ? dict.recordModal.editTitle : dict.recordModal.title}
              </h2>
              <p className="text-[0.8125rem] text-slate-400">
                {dict.recordModal.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            aria-label={dict.common.actions.close}
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-carbon-800 disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form
          noValidate
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-5 space-y-4"
        >
          {/* Stage & Session Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <span className="block text-[0.8125rem] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
                {dict.recordModal.stageLabel}
              </span>
              <div
                role="group"
                aria-label={dict.recordModal.stageLabel}
                className="grid grid-cols-3 gap-2"
              >
                {STAGE_IDS.map((stageId) => {
                  const st = dict.common.stages[stageId];
                  const active = stage === stageId;
                  return (
                    <button
                      key={stageId}
                      type="button"
                      aria-pressed={active}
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
                      <div className="text-[0.8125rem] font-mono font-bold">
                        {st.code}
                      </div>
                      <div className="text-xs opacity-80 mt-0.5 break-words leading-snug">
                        {st.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor={`${baseId}-session`}
                className="block text-[0.8125rem] font-mono uppercase tracking-wider text-slate-400 mb-1.5"
              >
                {dict.recordModal.sessionLabel}
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {SESSION_CAPSULES.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    aria-pressed={sessionName === cap}
                    onClick={() => setSessionName(cap)}
                    className={`px-2 py-1 rounded text-[0.8125rem] font-mono border transition-colors ${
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
                id={`${baseId}-session`}
                type="text"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder={dict.recordModal.sessionPlaceholder}
                className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-3 py-1.5 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
          </div>

          {/* Metadata & Environment Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end bg-carbon-900/70 border border-[#1F2937] rounded-lg p-3.5">
            <div>
              <label
                htmlFor={`${baseId}-date`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.dateLabel}
              </label>
              <input
                id={`${baseId}-date`}
                type="date"
                value={logDate}
                onChange={(e) => setLogDate(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${baseId}-time`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.timeLabel}
              </label>
              <input
                id={`${baseId}-time`}
                type="time"
                value={logTime}
                onChange={(e) => setLogTime(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${baseId}-track`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.trackLabel}
              </label>
              <input
                id={`${baseId}-track`}
                type="text"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                placeholder={dict.recordModal.trackPlaceholder}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${baseId}-setCode`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.tyreSetLabel}
              </label>
              <input
                id={`${baseId}-setCode`}
                type="text"
                value={tyreSetCode}
                onChange={(e) => setTyreSetCode(e.target.value)}
                placeholder={dict.recordModal.tyreSetPlaceholder}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono text-amber-300 outline-none focus:border-amber-500"
              />
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label
                htmlFor={`${baseId}-compound`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.compoundLabel}
              </label>
              <input
                id={`${baseId}-compound`}
                type="text"
                value={tyreCompound}
                onChange={(e) => setTyreCompound(e.target.value)}
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${baseId}-ambient`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.ambientTempLabel}
              </label>
              <input
                id={`${baseId}-ambient`}
                type="number"
                step="0.1"
                value={numericInputValue(ambientTempC)}
                onChange={(e) =>
                  setAmbientTempC(parseNumericInput(e.target.value))
                }
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${baseId}-trackTemp`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.trackTempLabel}
              </label>
              <input
                id={`${baseId}-trackTemp`}
                type="number"
                step="0.1"
                value={numericInputValue(trackTempC)}
                onChange={(e) =>
                  setTrackTempC(parseNumericInput(e.target.value))
                }
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-amber-300 outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${baseId}-atm`}
                className="block text-[0.8125rem] text-slate-400 mb-1"
              >
                {dict.recordModal.atmPressureLabel}
              </label>
              <input
                id={`${baseId}-atm`}
                type="number"
                step="0.001"
                min="0.001"
                max="5"
                value={numericInputValue(atmPressureBar)}
                onChange={(e) =>
                  setAtmPressureBar(parseNumericInput(e.target.value))
                }
                className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-cyan-300 outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          {/* 4-Wheel Matrix */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-[0.8125rem] font-mono uppercase tracking-wider text-slate-400">
                {dict.recordModal.matrixTitle}
              </span>
              {stage === "COLD_SET" && (
                <span className="text-[0.8125rem] text-cyan-400">
                  {dict.recordModal.coldSetHint}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {WHEEL_IDS.map((id) => {
                const w = wheels[id];
                const wheelMeta = dict.common.wheels[id];
                const deltaP =
                  w.hotActualBar !== null &&
                  Number.isFinite(w.hotActualBar) &&
                  Number.isFinite(w.coldBar)
                    ? w.hotActualBar - w.coldBar
                    : null;
                return (
                  <div
                    key={id}
                    className="bg-carbon-900 border border-[#1F2937] rounded-lg p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between border-b border-[#1F2937] pb-1.5">
                      <span className="text-xs font-mono font-bold text-slate-200">
                        {wheelMeta.code} {wheelMeta.short}
                      </span>
                      {deltaP !== null && (
                        <span className="text-[0.8125rem] font-mono tabular-nums text-cyan-400">
                          {dict.common.units.deltaP} {deltaP >= 0 ? "+" : ""}
                          {deltaP.toFixed(2)} {dict.common.units.bar}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 items-end">
                      <div>
                        <label
                          htmlFor={`${baseId}-${id}-cold`}
                          className="block text-xs text-slate-400 mb-0.5"
                        >
                          {dict.recordModal.coldBarLabel}
                        </label>
                        <TirePressureInput
                          id={`${baseId}-${id}-cold`}
                          step="0.01"
                          min={0.01}
                          allowEmpty
                          value={w.coldBar}
                          onCommit={(next) =>
                            updateWheelPressure(id, "coldBar", next, false)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-100 outline-none focus:border-cyan-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`${baseId}-${id}-hotTarget`}
                          className="block text-xs text-slate-400 mb-0.5"
                        >
                          {dict.recordModal.hotTargetBarLabel}
                        </label>
                        <TirePressureInput
                          id={`${baseId}-${id}-hotTarget`}
                          step="0.01"
                          min={0.01}
                          allowEmpty
                          value={w.hotTargetBar}
                          onCommit={(next) =>
                            updateWheelPressure(id, "hotTargetBar", next, false)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-emerald-300 outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`${baseId}-${id}-hotActual`}
                          className="block text-xs text-slate-400 mb-0.5"
                        >
                          {dict.recordModal.hotActualBarLabel}
                        </label>
                        <TirePressureInput
                          id={`${baseId}-${id}-hotActual`}
                          step="0.01"
                          min={0.01}
                          allowEmpty
                          placeholder={dict.recordModal.hotActualPlaceholder}
                          value={w.hotActualBar}
                          onCommit={(next) =>
                            updateWheelPressure(id, "hotActualBar", next, true)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-amber-300 outline-none focus:border-amber-500 placeholder:text-slate-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 items-end">
                      <div>
                        <label
                          htmlFor={`${baseId}-${id}-tempI`}
                          className="block text-xs text-slate-400 mb-0.5"
                        >
                          {dict.recordModal.tempILabel}
                        </label>
                        <input
                          id={`${baseId}-${id}-tempI`}
                          type="number"
                          step="0.1"
                          placeholder="—"
                          value={numericInputValue(w.tempI)}
                          onChange={(e) =>
                            updateWheelField(id, "tempI", e.target.value, true)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-200 outline-none focus:border-cyan-500 placeholder:text-slate-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`${baseId}-${id}-tempM`}
                          className="block text-xs text-slate-400 mb-0.5"
                        >
                          {dict.recordModal.tempMLabel}
                        </label>
                        <input
                          id={`${baseId}-${id}-tempM`}
                          type="number"
                          step="0.1"
                          placeholder="—"
                          value={numericInputValue(w.tempM)}
                          onChange={(e) =>
                            updateWheelField(id, "tempM", e.target.value, true)
                          }
                          className="w-full bg-carbon-950 border border-[#1F2937] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-200 outline-none focus:border-cyan-500 placeholder:text-slate-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`${baseId}-${id}-tempO`}
                          className="block text-xs text-slate-400 mb-0.5"
                        >
                          {dict.recordModal.tempOLabel}
                        </label>
                        <input
                          id={`${baseId}-${id}-tempO`}
                          type="number"
                          step="0.1"
                          placeholder="—"
                          value={numericInputValue(w.tempO)}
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
            <label
              htmlFor={`${baseId}-notes`}
              className="block text-[0.8125rem] text-slate-400 mb-1"
            >
              {dict.recordModal.notesLabel}
            </label>
            <textarea
              id={`${baseId}-notes`}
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
              {saving
                ? dict.recordModal.savingBtn
                : isEditMode
                  ? dict.recordModal.updateBtn
                  : dict.recordModal.saveBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default RecordLogModal;
