import { invoke } from "@tauri-apps/api/core";
import type {
  DbInfo,
  EventReportPreview,
  FourWheelValues,
  IdealGasInput,
  IdealGasOutput,
  ImportLogsCsvResult,
  LocaleCode,
  LogFilterOptions,
  LogQueryFilter,
  MeasurementLog,
  NewMeasurementLog,
  NewSetupSnapshot,
  OmiInput,
  OmiOutput,
  PagedMeasurementLogs,
  ReportFilter,
  SetupSnapshot,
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

export function exportCustomPresetsJson(filePath: string): Promise<number> {
  return invoke<number>("export_custom_presets_json", { filePath });
}

export function importCustomPresetsJson(
  filePath: string
): Promise<TyrePreset[]> {
  return invoke<TyrePreset[]>("import_custom_presets_json", { filePath });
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

export function updateMeasurementLog(
  id: number,
  log: NewMeasurementLog
): Promise<MeasurementLog> {
  return invoke<MeasurementLog>("update_measurement_log", { id, log });
}

export function deleteMeasurementLog(id: number): Promise<void> {
  return invoke<void>("delete_measurement_log", { id });
}

export function deleteMeasurementLogsBatch(ids: number[]): Promise<number> {
  return invoke<number>("delete_measurement_logs_batch", { ids });
}

export function getTyreSetsSummary(): Promise<TyreSetSummary[]> {
  return invoke<TyreSetSummary[]>("get_tyre_sets_summary");
}

export function updateTyreSet(
  id: number,
  setCode: string,
  compound: string,
  notes: string
): Promise<TyreSetSummary> {
  return invoke<TyreSetSummary>("update_tyre_set", {
    id,
    setCode,
    compound,
    notes,
  });
}

export function deleteTyreSet(id: number, force: boolean): Promise<void> {
  return invoke<void>("delete_tyre_set", { id, force });
}

export function backupDatabase(filePath: string): Promise<void> {
  return invoke<void>("backup_database", { filePath });
}

export function restoreDatabase(
  filePath: string,
  locale?: LocaleCode
): Promise<void> {
  return invoke<void>(
    "restore_database",
    locale != null ? { filePath, locale } : { filePath }
  );
}

export function importLogsCsv(
  filePath: string,
  locale?: LocaleCode
): Promise<ImportLogsCsvResult> {
  return invoke<ImportLogsCsvResult>(
    "import_logs_csv",
    locale != null ? { filePath, locale } : { filePath }
  );
}

export function queryMeasurementLogsPaged(
  filter: LogQueryFilter
): Promise<PagedMeasurementLogs> {
  return invoke<PagedMeasurementLogs>("query_measurement_logs_paged", { filter });
}

export function listLogFilterOptions(): Promise<LogFilterOptions> {
  return invoke<LogFilterOptions>("list_log_filter_options");
}

export function openDataDir(): Promise<void> {
  return invoke<void>("open_data_dir");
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

export function seedDemoTrendLogs(
  tyreSetCode: string,
  locale?: LocaleCode | null
): Promise<number> {
  return invoke<number>(
    "seed_demo_trend_logs",
    locale != null ? { tyreSetCode, locale } : { tyreSetCode }
  );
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

export function listSetupSnapshots(): Promise<SetupSnapshot[]> {
  return invoke<SetupSnapshot[]>("list_setup_snapshots");
}

export function saveSetupSnapshot(
  snapshot: NewSetupSnapshot
): Promise<SetupSnapshot> {
  return invoke<SetupSnapshot>("save_setup_snapshot", { snapshot });
}

export function deleteSetupSnapshot(id: number): Promise<void> {
  return invoke<void>("delete_setup_snapshot", { id });
}

export function exportTrendCsv(
  filePath: string,
  tyreSetCode: string,
  trackName?: string | null,
  locale?: LocaleCode | null
): Promise<number> {
  const args: {
    filePath: string;
    tyreSetCode: string;
    trackName?: string;
    locale?: LocaleCode;
  } = { filePath, tyreSetCode };
  if (trackName != null) {
    args.trackName = trackName;
  }
  if (locale != null) {
    args.locale = locale;
  }
  return invoke<number>("export_trend_csv", args);
}

export function getDbInfo(): Promise<DbInfo> {
  return invoke<DbInfo>("get_db_info");
}
