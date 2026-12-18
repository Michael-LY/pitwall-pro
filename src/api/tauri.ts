import { invoke } from "@tauri-apps/api/core";
import type {
  DbInfo,
  EventReportPreview,
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  LogQueryFilter,
  MeasurementLog,
  NewMeasurementLog,
  OmiInput,
  OmiOutput,
  ReportFilter,
  TempCompInput,
  TempCompOutput,
  TrialCorrectionInput,
  TrialCorrectionOutput,
  TyrePreset,
  TyreSetSummary,
  TyreSetTrendReport,
  WorkbenchState,
} from "../types/telemetry";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    (window as unknown as { __TAURI_INTERNALS__?: unknown })
      .__TAURI_INTERNALS__ != null
  );
}

export function calcIdealGas(input: IdealGasInput): Promise<IdealGasOutput> {
  return invoke<IdealGasOutput>("calc_ideal_gas", { input });
}

export function calcFourWheelIdealGas(
  inputs: FourWheelValues<IdealGasInput>
): Promise<FourWheelValues<IdealGasOutput>> {
  return invoke<FourWheelValues<IdealGasOutput>>(
    "calc_four_wheel_ideal_gas",
    { inputs }
  );
}

export function calcTrialCorrection(
  input: TrialCorrectionInput
): Promise<TrialCorrectionOutput> {
  return invoke<TrialCorrectionOutput>("calc_trial_correction", { input });
}

export function calcTempCompensation(
  input: TempCompInput
): Promise<TempCompOutput> {
  return invoke<TempCompOutput>("calc_temp_compensation", { input });
}

export function calcOmiDiagnosis(input: OmiInput): Promise<OmiOutput> {
  return invoke<OmiOutput>("calc_omi_diagnosis", { input });
}

export function listTyrePresets(): Promise<TyrePreset[]> {
  return invoke<TyrePreset[]>("list_tyre_presets");
}

export function upsertCustomTyrePreset(
  preset: TyrePreset
): Promise<TyrePreset[]> {
  return invoke<TyrePreset[]>("upsert_custom_tyre_preset", { preset });
}

export function deleteCustomTyrePreset(id: string): Promise<TyrePreset[]> {
  return invoke<TyrePreset[]>("delete_custom_tyre_preset", { id });
}

export function loadWorkbenchState(): Promise<WorkbenchState> {
  return invoke<WorkbenchState>("load_workbench_state");
}

export function saveWorkbenchState(state: WorkbenchState): Promise<void> {
  return invoke<void>("save_workbench_state", { state });
}

export function saveMeasurementLog(
  log: NewMeasurementLog
): Promise<MeasurementLog> {
  return invoke<MeasurementLog>("save_measurement_log", { log });
}

export function queryMeasurementLogs(
  filter: LogQueryFilter
): Promise<MeasurementLog[]> {
  return invoke<MeasurementLog[]>("query_measurement_logs", { filter });
}

export function deleteMeasurementLog(id: number): Promise<void> {
  return invoke<void>("delete_measurement_log", { id });
}

export function getTyreSetsSummary(): Promise<TyreSetSummary[]> {
  return invoke<TyreSetSummary[]>("get_tyre_sets_summary");
}

export function exportLogsCsv(
  filter: LogQueryFilter,
  filePath: string
): Promise<number> {
  return invoke<number>("export_logs_csv", { filter, filePath });
}

export function getTyreSetTrendReport(
  tyreSetCode: string,
  trackName: string | null
): Promise<TyreSetTrendReport> {
  return invoke<TyreSetTrendReport>("get_tyre_set_trend_report", {
    tyreSetCode,
    trackName,
  });
}

export function seedDemoTrendLogs(tyreSetCode: string): Promise<number> {
  return invoke<number>("seed_demo_trend_logs", { tyreSetCode });
}

export function previewEventReport(
  filter: ReportFilter
): Promise<EventReportPreview> {
  return invoke<EventReportPreview>("preview_event_report", { filter });
}

export function exportEventReportHtml(
  filter: ReportFilter,
  filePath: string
): Promise<void> {
  return invoke<void>("export_event_report_html", { filter, filePath });
}

export function getDbInfo(): Promise<DbInfo> {
  return invoke<DbInfo>("get_db_info");
}
