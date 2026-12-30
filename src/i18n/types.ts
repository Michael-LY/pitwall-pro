import type { LocaleCode } from "../types/telemetry";

export interface LocaleMeta {
  code: LocaleCode;
  nativeLabel: string;
  shortLabel: string;
  englishLabel: string;
}

export type BuiltinPresetId =
  | "pirelli_gt3_dhf"
  | "michelin_cup2_r"
  | "michelin_cup2"
  | "yokohama_ad09"
  | "hankook_rs4"
  | "super200_a052_crs"
  | "semi_slick_ar1_r888r"
  | "kart_soft_slick"
  | "kart_hard_slick"
  | "racing_wet_tire";

export type PresetCategoryKey =
  | "Slick"
  | "Track Day"
  | "Endurance"
  | "Time Attack"
  | "Semi-Slick"
  | "Karting"
  | "Wet"
  | "Other";

export interface WheelLabels {
  code: string;
  short: string;
  full: string;
}

export interface TranslationSchema {
  common: {
    wheels: {
      fl: WheelLabels;
      fr: WheelLabels;
      rl: WheelLabels;
      rr: WheelLabels;
    };
    units: {
      bar: string;
      celsius: string;
      barPerC: string;
      deltaP: string;
      hc: string;
    };
    actions: {
      cancel: string;
      close: string;
      save: string;
      saving: string;
      delete: string;
      confirmDelete: string;
      deleting: string;
      retry: string;
    };
    stages: {
      COLD_SET: {
        code: string;
        badge: string;
        desc: string;
      };
      HOT_PIT_IN: {
        code: string;
        badge: string;
        desc: string;
      };
      POST_BLEED: {
        code: string;
        badge: string;
        desc: string;
      };
    };
    warnings: {
      TempInversion: string;
      LowPressureRisk: string;
      HighPressureRisk: string;
    };
    defaultTrackName: string;
  };
  nav: {
    tabs: {
      ideal: { label: string; shortDesc: string };
      trial: { label: string; shortDesc: string };
      temp: { label: string; shortDesc: string };
      omi: { label: string; shortDesc: string };
      history: { label: string; shortDesc: string };
      trend: { label: string; shortDesc: string };
    };
    sessionCard: {
      sessionLabel: string;
      liveBadge: string;
      tyreSet: string;
      track: string;
      ambTrackTemp: string;
      targetWindow: string;
    };
  };
  titleBar: {
    brand: string;
    brandUnit: string;
    presetSelectTitle: string;
    managePresets: string;
    managePresetsTitle: string;
    atmButtonTitle: string;
    atmLabel: string;
    atmPopoverTitle: string;
    altitudePresets: {
      seaLevel: string;
      midLow: string;
      highland: string;
    };
    customAtmLabel: string;
    recordMeasurement: string;
    generateReport: string;
    copySetupSheet: string;
    copied: string;
    copySetupSheetTitle: string;
    languageSelectTitle: string;
    minimizeAria: string;
    maximizeAria: string;
    closeAria: string;
  };
  chassis: {
    ariaLabel: string;
    frontLabel: string;
    rearLabel: string;
    hint: string;
  };
  idealGas: {
    hotTargetWindow: string;
    tempWindow: string;
    statusRisk: string;
    statusInWindow: string;
    statusOutOfWindow: string;
    coldPressureLabel: string;
    hotPressureLabel: string;
    deltaPLabel: string;
    tuningPanelTitle: string;
    calcDirectionLabel: string;
    dirHotToCold: string;
    dirColdToHot: string;
    hotTargetInputLabel: string;
    coldSetInputLabel: string;
    stepPrecision: string;
    recommendedColdLabel: string;
    predictedHotLabel: string;
    coldTempLabel: string;
    hotTempLabel: string;
    wheelHotTempLabel: string;
    cornerHotTempBadge: string;
    trackLabel: string;
    trackPlaceholder: string;
    tyreSetLabel: string;
    tyreSetPlaceholder: string;
    syncAllWheels: string;
    syncHotTempAll: string;
    mirrorAxle: string;
    importToTrial: string;
  };
  trial: {
    title: string;
    formulaPrefix: string;
    formulaSuffix: string;
    applyAllProportional: string;
    recordHotPitIn: string;
    colWheel: string;
    colColdOld: string;
    colHotTarget: string;
    colHotActual: string;
    colPropNewCold: string;
    colLinearRef: string;
    colHotDiff: string;
    guidanceHeading: string;
    guidanceNote: string;
    actualVsTarget: string;
    guidanceBleed: string;
    guidanceAdd: string;
    guidanceOptimal: string;
  };
  tempComp: {
    title: string;
    subtitlePrefix: string;
    subtitleMid: string;
    applyToWorkbench: string;
    ambientShiftTitle: string;
    baseTempLabel: string;
    targetTempLabel: string;
    visualScaleLabel: string;
    baseMarkerTitle: string;
    targetMarkerTitle: string;
    kFactorTitle: string;
    batchKFactorTitle: string;
    applyKAll: string;
    resetAllDefaultK: string;
    wheelKLabel: string;
    mirrorAxleK: string;
    wheelPer10C: string;
    presetDefaultK: string;
    resetDefaultK: string;
    per10CLabel: string;
    scaleKart: string;
    scaleGt3: string;
    scaleStreet: string;
    tipPrefix: string;
    tipHighlight: string;
    tipSuffix: string;
    baseColdCardLabel: string;
    adjustedColdCardLabel: string;
  };
  omi: {
    title: string;
    subtitleLeft: string;
    subtitleLeftDir: string;
    subtitleRightDir: string;
    subtitleCamber: string;
    windowLabel: string;
    orientationLeft: string;
    orientationRight: string;
    colOuter: string;
    colMiddle: string;
    colInner: string;
    zoneCold: string;
    zoneOptimal: string;
    zoneOverheat: string;
    pressureDiagHeading: string;
    camberDiagHeading: string;
    pressureDiag: {
      OverInflated: string;
      UnderInflated: string;
      Optimal: string;
    };
    pressureAdvice: {
      OverInflated: string;
      UnderInflated: string;
      Optimal: string;
    };
    camberDiag: {
      ExcessiveNegative: string;
      InsufficientNegative: string;
      Optimal: string;
    };
    camberAdvice: {
      ExcessiveNegative: string;
      InsufficientNegative: string;
      Optimal: string;
    };
  };
  history: {
    ledgerTitle: string;
    setsCount: string;
    activeWorkbenchBtn: string;
    allSetsBtn: string;
    emptyLedger: string;
    unspecifiedCompound: string;
    logsCount: string;
    activeSetBadge: string;
    filterTitle: string;
    matchedCount: string;
    currentTrackOnly: string;
    resetFilters: string;
    exportCsv: string;
    exportingCsv: string;
    filterSetCodeLabel: string;
    filterSetCodePlaceholder: string;
    filterSessionLabel: string;
    filterSessionPlaceholder: string;
    filterTrackLabel: string;
    filterTrackPlaceholder: string;
    filterStartDateLabel: string;
    filterEndDateLabel: string;
    filterKeywordLabel: string;
    filterKeywordPlaceholder: string;
    loadingLogs: string;
    loadErrorTitle: string;
    invalidDateRange: string;
    sortLabel: string;
    sortNewest: string;
    sortOldest: string;
    showMoreLogs: string;
    emptyFilteredTitle: string;
    emptyAllTitle: string;
    emptyFilteredDesc: string;
    emptyAllDesc: string;
    clearAllFilters: string;
    unspecifiedTrack: string;
    backfillBtn: string;
    deleteTitle: string;
    confirmDelete: string;
    deleting: string;
    cancel: string;
    ambientTemp: string;
    trackTemp: string;
    atmPressure: string;
    colCold: string;
    colHotTarget: string;
    colHotActual: string;
    omiLabel: string;
    noteBadge: string;
    editBtn: string;
    editTitle: string;
    filterStageLabel: string;
    filterStageAll: string;
    selectLogAria: string;
    selectAll: string;
    selectedCount: string;
    batchDeleteBtn: string;
    batchDeleteWarning: string;
    batchConfirmBtn: string;
    batchDeleting: string;
    batchDeletedToast: string;
    batchDeleteFailed: string;
    editSetBtn: string;
    editSetAria: string;
    deleteSetBtn: string;
    deleteSetAria: string;
    editSetTitle: string;
    editSetCodeLabel: string;
    editSetCompoundLabel: string;
    editSetNotesLabel: string;
    editSetSaveBtn: string;
    editSetSavingBtn: string;
    deleteSetTitle: string;
    deleteSetCascadeWarning: string;
    deleteSetConfirmBtn: string;
    setDeleting: string;
    setUpdatedToast: string;
    setUpdateFailed: string;
    setDeletedToast: string;
    setDeleteFailed: string;
  };
  trend: {
    tyreSetLabel: string;
    trackFilterLabel: string;
    allTracksOption: string;
    cornerViewLabel: string;
    wheelViews: {
      avg: string;
      fl: string;
      fr: string;
      rl: string;
      rr: string;
      four: string;
    };
    xAxisModeLabel: string;
    xAxisSession: string;
    xAxisTrackTemp: string;
    kpiHeatCycles: string;
    kpiAvgDeltaP: string;
    validNodes: string;
    kpiHitRate: string;
    refWindow: string;
    kpiSlope: string;
    slopePer10C: string;
    slopeRaw: string;
    insufficientTempDiff: string;
    insufficientTempDiffHint: string;
    loadErrorTitle: string;
    emptyTitlePrefix: string;
    emptyTitleSuffix: string;
    emptyDesc: string;
    seedDemoBtn: string;
    seedingDemoBtn: string;
    chart1Title: string;
    chart1Subtitle: string;
    chart1UnitBadge: string;
    yAxisPressure: string;
    yAxisTemp: string;
    legendFlHot: string;
    legendFrHot: string;
    legendRlHot: string;
    legendRrHot: string;
    legendCold: string;
    legendHotActual: string;
    legendHotTarget: string;
    legendTrackTemp: string;
    legendAmbientTemp: string;
    chart2Title: string;
    chart2FourMode: string;
    chart2Subtitle: string;
    chart2UnitBadge: string;
    legendFlDeltaP: string;
    legendFrDeltaP: string;
    legendRlDeltaP: string;
    legendRrDeltaP: string;
    legendDeltaP: string;
  };
  recordModal: {
    title: string;
    editTitle: string;
    subtitle: string;
    stageLabel: string;
    sessionLabel: string;
    sessionPlaceholder: string;
    dateLabel: string;
    timeLabel: string;
    trackLabel: string;
    trackPlaceholder: string;
    tyreSetLabel: string;
    tyreSetPlaceholder: string;
    compoundLabel: string;
    ambientTempLabel: string;
    trackTempLabel: string;
    atmPressureLabel: string;
    matrixTitle: string;
    coldSetHint: string;
    coldBarLabel: string;
    hotTargetBarLabel: string;
    hotActualBarLabel: string;
    hotActualPlaceholder: string;
    tempILabel: string;
    tempMLabel: string;
    tempOLabel: string;
    notesLabel: string;
    notesPlaceholder: string;
    cancelBtn: string;
    saveBtn: string;
    updateBtn: string;
    updatedToast: string;
    savingBtn: string;
  };
  presetModal: {
    title: string;
    subtitle: string;
    listHeader: string;
    newCustomBtn: string;
    customGroupHeader: string;
    emptyCustomHint: string;
    builtinGroupHeader: string;
    customBadge: string;
    builtinBadge: string;
    activeTitle: string;
    targetLabel: string;
    deleteShort: string;
    deleteCustomTitle: string;
    cloneBtn: string;
    cloneTitle: string;
    readOnlyNotice: string;
    cloneAsNewBtn: string;
    creatingBanner: string;
    editingBanner: string;
    clonedNameSuffix: string;
    nameLabel: string;
    namePlaceholder: string;
    categoryLabel: string;
    hotTargetLabel: string;
    hotMinLabel: string;
    hotMaxLabel: string;
    coldRefLabel: string;
    tempMinLabel: string;
    tempMaxLabel: string;
    kFactorLabel: string;
    notesLabel: string;
    notesPlaceholder: string;
    closeBtn: string;
    saveBtn: string;
    savingBtn: string;
  };
  reportModal: {
    title: string;
    subtitle: string;
    defaultEventTitle: string;
    eventTitleLabel: string;
    tyreSetLabel: string;
    trackFilterLabel: string;
    switchToAllTracks: string;
    fillTrack: string;
    allTracksPlaceholder: string;
    startDateLabel: string;
    endDateLabel: string;
    invalidDateRange: string;
    refAmbientTempLabel: string;
    useCurrentTemp: string;
    engineerSummaryLabel: string;
    engineerSummaryPlaceholder: string;
    refreshPreviewBtn: string;
    refreshingBtn: string;
    summaryBoxTitle: string;
    summarySessionsHc: string;
    summarySessionsValue: string;
    summaryHitRate: string;
    summaryAvgDeltaP: string;
    summaryAvgTemps: string;
    previewErrorTitle: string;
    retryBtn: string;
    iframeTitle: string;
    footerHint: string;
    closeBtn: string;
    saveHtmlBtn: string;
    savingHtmlBtn: string;
    printPdfBtn: string;
  };
  presets: {
    categories: Record<PresetCategoryKey, string>;
    items: Record<BuiltinPresetId, { name: string; notes: string }>;
  };
  toasts: {
    localeSwitched: string;
    presetSwitched: string;
    setupSheetCopied: string;
    clipboardFailed: string;
    importedToTrial: string;
    appliedProportionalCold: string;
    appliedTempComp: string;
    backfilledLog: string;
    syncedAllWheels: string;
    syncedHotTempAll: string;
    mirroredAxle: string;
    appliedKAll: string;
    mirroredAxleK: string;
    loadLogsFailed: string;
    exportedCsv: string;
    exportCsvFailed: string;
    deletedLog: string;
    deleteLogFailed: string;
    loadTrendFailed: string;
    seededDemoData: string;
    seedDemoFailed: string;
    trackRequired: string;
    setCodeRequired: string;
    sessionRequired: string;
    recordDateTimeRequired: string;
    recordEnvInvalid: string;
    recordWheelInvalid: string;
    savedRecord: string;
    saveRecordFailed: string;
    presetNameRequired: string;
    presetNameDuplicate: string;
    presetNumbersInvalid: string;
    presetPressureRangeInvalid: string;
    presetTempRangeInvalid: string;
    presetKFactorInvalid: string;
    savedPreset: string;
    savePresetFailed: string;
    deletedPreset: string;
    deletePresetFailed: string;
    reportPreviewFailed: string;
    reportPreviewNotReady: string;
    reportTempInvalid: string;
    reportPrintFailed: string;
    savedReportHtml: string;
    saveReportHtmlFailed: string;
  };
  setupSheet: {
    header: string;
    metaLine: string;
    envLine: string;
    gasTempLine: string;
    wheelLine: string;
  };
}
