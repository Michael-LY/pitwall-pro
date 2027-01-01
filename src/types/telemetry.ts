export type LocaleCode = "zh-CN" | "en-US" | "ja-JP" | "de-DE";

export type WheelId = "fl" | "fr" | "rl" | "rr";

export interface FourWheelValues<T> {
  fl: T;
  fr: T;
  rl: T;
  rr: T;
}

export type CalcDirection = "HotToCold" | "ColdToHot";

export type PressureWarning =
  | "TempInversion"
  | "LowPressureRisk"
  | "HighPressureRisk";

export interface IdealGasInput {
  direction: CalcDirection;
  inputPressureBar: number;
  coldTempC: number;
  hotTempC: number;
  atmPressureBar: number;
}

export interface IdealGasOutput {
  coldPressureBar: number;
  hotPressureBar: number;
  deltaPBar: number;
  warnings: PressureWarning[];
}

export interface TrialCorrectionInput {
  coldOldBar: number;
  hotTargetBar: number;
  hotActualBar: number;
  atmPressureBar: number;
}

export interface TrialCorrectionOutput {
  coldNewProportionalBar: number;
  adjustmentProportionalBar: number;
  coldNewLinearBar: number;
  adjustmentLinearBar: number;
  bleedOrAddBar: number;
  hotActionGuidance: string;
}

export interface TempCompInput {
  coldBaseBar: number;
  baseTempC: number;
  newTempC: number;
  kFactor: number;
}

export interface TempCompOutput {
  deltaColdBar: number;
  coldAdjustedBar: number;
}

export type OmiZoneStatus = "Cold" | "Optimal" | "Overheat" | "Missing";

export type OmiGateStatus = "Ready" | "IncompleteData" | "BelowWindow";

export type OmiPressureDiagnosis =
  | "UnderInflated"
  | "Optimal"
  | "OverInflated"
  | "Deferred";

export type OmiCamberDiagnosis =
  | "InsufficientNegative"
  | "Optimal"
  | "ExcessiveNegative"
  | "Deferred";

export interface OmiInput {
  tempI: number | null;
  tempM: number | null;
  tempO: number | null;
  windowMinC: number;
  windowMaxC: number;
}

export interface OmiOutput {
  idealMidC: number | null;
  deltaTmC: number | null;
  deltaTioC: number | null;
  zoneStatusI: OmiZoneStatus;
  zoneStatusM: OmiZoneStatus;
  zoneStatusO: OmiZoneStatus;
  adviceGate: OmiGateStatus;
  pressureDiagnosis: OmiPressureDiagnosis;
  pressureAdvice: string;
  camberDiagnosis: OmiCamberDiagnosis;
  camberAdvice: string;
}

export interface TyrePreset {
  id: string;
  name: string;
  category: string;
  hotTargetBar: number;
  hotMinBar: number;
  hotMaxBar: number;
  coldRefBar: number;
  tempMinC: number;
  tempMaxC: number;
  kFactor: number;
  isBuiltin: boolean;
  notes: string;
}

export interface WheelWorkbenchState {
  coldBar: number;
  plannedColdBar?: number | null;
  hotTargetBar: number;
  hotPredictedBar: number;
  hotActualBar: number;
  hotTempC: number;
  kFactor: number;
  tempI: number;
  tempM: number;
  tempO: number;
}

export interface WorkbenchState {
  locale?: LocaleCode;
  presetId: string;
  atmPressureBar: number;
  trackName: string;
  tyreSetCode: string;
  calcDirection: CalcDirection;
  ambientTempC: number;
  plannedAmbientTempC?: number | null;
  trackTempC: number;
  baseAmbientTempC: number;
  targetAmbientTempC: number;
  tempCompKFactor: number;
  coldTempC: number;
  hotTempC: number;
  selectedWheel: WheelId;
  wheels: FourWheelValues<WheelWorkbenchState>;
}

export type MeasurementStage = "COLD_SET" | "HOT_PIT_IN" | "POST_BLEED";

export interface WheelMeasurement {
  coldBar: number;
  hotTargetBar: number;
  hotActualBar: number | null;
  tempI: number | null;
  tempM: number | null;
  tempO: number | null;
}

export interface NewMeasurementLog {
  logDate: string;
  logTime: string;
  trackName: string;
  sessionName: string;
  stage: MeasurementStage;
  tyreSetCode: string;
  tyreCompound: string;
  presetId?: string | null;
  ambientTempC: number;
  trackTempC: number;
  atmPressureBar: number;
  fl: WheelMeasurement;
  fr: WheelMeasurement;
  rl: WheelMeasurement;
  rr: WheelMeasurement;
  notes: string;
}

export interface MeasurementLog extends NewMeasurementLog {
  id: number;
}

export interface LogQueryFilter {
  locale?: LocaleCode | null;
  sessionName?: string | null;
  tyreSetCode?: string | null;
  trackName?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  keyword?: string | null;
  stage?: MeasurementStage | null;
  limit?: number | null;
  offset?: number | null;
  sortBy?: string | null;
  sortDir?: "asc" | "desc" | null;
}

export interface TyreSetSummary {
  id: number;
  setCode: string;
  compound: string;
  createdDate: string;
  notes: string;
  heatCycles: number;
  totalLogs: number;
  lastUsedDate: string | null;
}

export interface TrendWheelPoint {
  coldBar: number;
  hotTargetBar: number;
  hotActualBar: number;
  deltaPBar: number;
  avgTyreTempC: number | null;
}

export interface TrendNode {
  index: number;
  heatCycleLabel: string;
  logDate: string;
  logTime: string;
  trackName: string;
  sessionName: string;
  ambientTempC: number;
  trackTempC: number;
  atmPressureBar: number;
  fl: TrendWheelPoint;
  fr: TrendWheelPoint;
  rl: TrendWheelPoint;
  rr: TrendWheelPoint;
  avg: TrendWheelPoint;
}

export interface TyreSetTrendReport {
  tyreSetCode: string;
  tyreCompound: string;
  totalHeatCycles: number;
  avgDeltaPBar: number;
  windowHitRatePct: number;
  slopeBarPerC: number | null;
  slopePer10CBar: number | null;
  rSquared?: number | null;
  trackTempSlopeBarPerC?: number | null;
  nodes: TrendNode[];
}

export interface ReportFilter {
  locale?: LocaleCode | null;
  eventTitle: string;
  startDate: string | null;
  endDate: string | null;
  trackName: string | null;
  tyreSetCode: string;
  refAmbientTempC: number;
  engineerSummary: string;
}

export interface WheelReportStats {
  wheel: WheelId;
  avgColdBar: number;
  hotMinBar: number;
  hotAvgBar: number;
  hotMaxBar: number;
  avgTargetErrorBar: number;
  maeBar: number;
  sessionSpreadBar: number;
  avgDeltaPBar: number;
  maxDeltaPBar: number;
  avgTempI: number | null;
  avgTempM: number | null;
  avgTempO: number | null;
  avgDeltaTmC: number | null;
  avgDeltaTioC: number | null;
  windowHitRatePct: number;
  recommendedNextColdBar: number;
}

export interface EventReportSummary {
  eventTitle: string;
  trackName: string;
  tyreSetCode: string;
  tyreCompound: string;
  dateRange: string;
  refAmbientTempC: number;
  sessionCount: number;
  heatCycles: number;
  overallHitRatePct: number;
  avgAmbientTempC: number;
  avgTrackTempC: number;
  avgDeltaPBar: number;
  wheels: WheelReportStats[];
  diagnostics: string[];
  engineerSummary: string;
}

export interface EventReportPreview {
  summary: EventReportSummary;
  html: string;
}

export interface DbInfo {
  dbPath: string;
  statePath: string;
}

export interface ImportLogsCsvResult {
  imported: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export interface PagedMeasurementLogs {
  items: MeasurementLog[];
  total: number;
}

export interface LogFilterOptions {
  tracks: string[];
  sessions: string[];
  tyreSetCodes: string[];
}

export interface SetupSnapshotWheel {
  coldBar: number;
  hotTargetBar: number;
  hotTempC: number;
  kFactor: number;
}

export interface SetupSnapshot {
  id: number;
  name: string;
  presetId: string;
  trackName: string;
  tyreSetCode: string;
  calcDirection: CalcDirection;
  atmPressureBar: number;
  ambientTempC: number;
  trackTempC: number;
  baseAmbientTempC: number;
  targetAmbientTempC: number;
  tempCompKFactor: number;
  coldTempC: number;
  hotTempC: number;
  wheels: FourWheelValues<SetupSnapshotWheel>;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface NewSetupSnapshot {
  name: string;
  presetId: string;
  trackName: string;
  tyreSetCode: string;
  calcDirection: CalcDirection;
  atmPressureBar: number;
  ambientTempC: number;
  trackTempC: number;
  baseAmbientTempC: number;
  targetAmbientTempC: number;
  tempCompKFactor: number;
  coldTempC: number;
  hotTempC: number;
  wheels: FourWheelValues<SetupSnapshotWheel>;
  notes: string;
}
