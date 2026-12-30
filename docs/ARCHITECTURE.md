# PitWall Pro Architecture

PitWall Pro is a Tauri v2 desktop application with a Rust backend (`src-tauri/`) and a React + TypeScript frontend (`src/`). The backend owns all engineering calculations, SQLite persistence, file I/O, analytics, and report generation; the frontend renders the UI and calls backend functionality exclusively through Tauri IPC commands.

All physical quantities follow a strict SI metrology standard: pressure in **bar** and temperature in **°C**.

---

## 1. Repository Layout

```text
src-tauri/
├── assets/tyre_presets.json        # 10 built-in tyre presets (embedded at compile time)
├── capabilities/default.json       # Tauri capability permissions (window + dialog open/save)
├── src/
│   ├── main.rs                     # Binary entry point -> pitwall_pro_lib::run()
│   ├── lib.rs                      # AppState, Tauri setup, invoke_handler
│   ├── common.rs                   # Shared constants, locale, CSV headers, hit-window helper
│   ├── physics.rs                  # Ideal gas, trial correction, temp compensation, O-M-I
│   ├── db.rs                       # SQLite schema/migrations, log/tyre-set CRUD, paged queries, CSV import/export, backup/restore
│   ├── presets.rs                  # Built-in/custom tyre presets + JSON import/export
│   ├── storage.rs                  # workbench_state.json load/save, atomic writes, validation, rotating log, open data dir
│   ├── analytics.rs                # Heat-cycle pairing, OLS regression, demo seeding
│   └── report/
│       ├── mod.rs                  # Report orchestration, summary types, IPC commands
│       ├── stats.rs                # Per-wheel KPI and O-M-I aggregate statistics
│       ├── diagnostics.rs          # Localized engineering diagnostics
│       ├── svg.rs                  # Inline vector pressure and O-M-I charts
│       ├── html.rs                 # A4 HTML template, escaping, HTML export
│       └── i18n.rs                 # Localized report labels and validation errors
└── tauri.conf.json                 # App metadata, window config, strict CSP
src/
├── api/tauri.ts                    # Typed invoke() wrappers for every IPC command
├── components/                     # Tabs, chassis SVG, modals, pressure input
├── i18n/                           # Locale registry and zh-CN / en-US / ja-JP / de-DE packs
├── types/telemetry.ts              # Shared TypeScript IPC types
└── utils/                          # Pressure shorthand parser and helpers
```

---

## 2. Rust Backend Modules

### `lib.rs` — Application Wiring

- Declares all backend modules (`analytics`, `common`, `db`, `physics`, `presets`, `report`, `storage`).
- Defines `AppState`:
  - `db: Arc<Mutex<Connection>>` — single shared SQLite connection guarded by a mutex.
  - `db_path: PathBuf` — `%APPDATA%\com.pitwallpro.app\pitwall_telemetry.db` (platform app-data dir).
  - `state_path: PathBuf` — `%APPDATA%\com.pitwallpro.app\workbench_state.json`.
  - `state_lock: Mutex<()>` — serializes workbench state file writes independently of the DB lock.
- `run()` registers `tauri_plugin_dialog`, creates the app data directory during setup, opens SQLite, runs `db::init_db`, manages `AppState`, and registers every command in `tauri::generate_handler![]`.
- Database open/init failures and top-level startup failures are logged to `logs/pitwall.log` via `storage::append_log` (the log directory is captured before the builder runs so startup errors can still be persisted), in addition to stderr output.
- Exports `#[no_mangle] pub extern "C" fn pitwall_pro_export_anchor() {}` to keep the `windows-gnu` cdylib export table below the 65,535 ordinal limit.
- Startup failures print to stderr and exit with status `1`.
- `main.rs` only disables the extra console window in release builds and calls `pitwall_pro_lib::run()`.

### `common.rs` — Shared Domain Constants and Localization

- Validation bounds:
  - `MIN_TEMP_C = -273.15`, `MAX_TEMP_C = 500.0`
  - `MIN_ATM_BAR = 0.1`, `MAX_ATM_BAR = 3.0`
  - `MAX_TYRE_PRESSURE_BAR = 20.0`
  - `DEFAULT_HIT_WINDOW_BAR = 0.03`, `FLOAT_EPS = 1e-9`
- `normalize_zero(f64)` converts `-0.0` to `0.0` for clean serialization.
- `is_pressure_hit(actual_bar, target_bar, preset_window)` checks a preset's `[hot_min_bar, hot_max_bar]` window first, falling back to `|actual - target| <= 0.03 bar` with a `1e-9` tolerance.
- `AppLocale` (`ZhCn`, `EnUs`, `JaJp`, `DeDe`) unifies the former CSV/report locale enums. It provides:
  - `from_opt` (prefix matching, defaulting to `zh-CN`), `code`, `html_lang`.
  - `wheel_label` / `diag_wheel_label` for localized corner names.
  - `csv_headers` — the 36-column localized CSV header row (11 metadata columns + 4 wheels × 6 measurement columns + notes).

### `physics.rs` — Engineering Calculations

Pure functions with no I/O or database access:

- **Ideal gas** (`compute_ideal_gas`): works in absolute pressure (`gauge bar + P_atm`) and Kelvin (`°C + 273.15`).
  - `HotToCold`: `P_cold = (P_hot + P_atm) × T_cold / T_hot − P_atm`.
  - `ColdToHot`: inverse transformation.
  - Emits warnings: `TempInversion` (hot ≤ cold), `LowPressureRisk` (cold < 0.40 bar), `HighPressureRisk` (cold > 3.50 bar).
  - Rejects non-finite inputs, non-positive `P_atm`, and negative absolute pressures.
- **Trial correction** (`compute_trial_correction`): computes exact proportional next-session cold pressure `(P_cold_old + P_atm) × (P_hot_target + P_atm) / (P_hot_actual + P_atm) − P_atm`, a linear reference `P_cold_old + (P_hot_target − P_hot_actual)`, and a localized hot-state bleed/add guidance string (with a `0.005 bar` deadband aligned to 2-decimal display rounding).
- **Ambient temperature compensation** (`compute_temp_compensation`): `ΔP_cold = −k × (T_new − T_base)`.
- **O-M-I diagnosis** (`compute_omi_diagnosis`): `T_mid_ideal = (T_i + T_o) / 2`, `ΔTm = T_m − T_mid_ideal`, `ΔTio = T_i − T_o`; classifies each zone against `[window_min_c, window_max_c]`; pressure diagnosis uses a `±2.0 °C` deadband; camber diagnosis treats `5.0–10.0 °C` as optimal.
- Types: `WheelId`, `FourWheelValues<T>`, `CalcDirection`, `PressureWarning`, `IdealGasInput/Output`, `TrialCorrectionInput/Output`, `TempCompInput/Output`, `OmiInput/Output`, `OmiZoneStatus`, `OmiPressureDiagnosis`, `OmiCamberDiagnosis`.
- IPC commands: `calc_ideal_gas`, `calc_four_wheel_ideal_gas`, `calc_trial_correction`, `calc_temp_compensation`, `calc_omi_diagnosis`.

### `db.rs` — SQLite Persistence and Exports

- Owns the schema, pragmas, migration, validation, CRUD helpers, paged queries, filter options, CSV import/export, and database backup/restore.
- Domain types: `MeasurementStage` (`COLD_SET`, `HOT_PIT_IN`, `POST_BLEED`), `WheelMeasurement`, `NewMeasurementLog`, `MeasurementLog`, `LogQueryFilter`, `PagedMeasurementLogs` (`items`, `total`), `LogFilterOptions` (`tracks`, `sessions`, `tyreSetCodes`), `ImportLogsCsvResult` (`imported`, `skipped`, `failed`, `errors`), `TyreSetSummary`.
- `init_db` configures pragmas, creates tables/indexes, runs `PRAGMA user_version` migrations, and seeds built-in presets.
- Validation enforces ISO dates (`YYYY-MM-DD`), times (`HH:MM` or `HH:MM:SS`), finite numbers, temperature/pressure/atmospheric bounds, non-empty identifiers, and rejects NUL characters in text fields.
- All multi-statement writes run inside named `SAVEPOINT` transactions with explicit `RELEASE` / `ROLLBACK TO SAVEPOINT`.
- Log save/update auto-registers a `tyre_sets` row and backfills an empty compound; queries escape `LIKE` wildcards (`%`, `_`, `\`) and are fully parameterized.
- Paged queries: `query_measurement_logs_paged_db` counts all rows matching the filter, then applies `LIMIT`/`OFFSET` to the same filtered query ordered by `log_date DESC, log_time DESC, id DESC`, returning `{ items, total }`. `list_log_filter_options_db` returns `SELECT DISTINCT` non-empty `track_name`, `session_name`, and `tyre_set_code` values sorted ascending.
- CSV export: UTF-8 BOM, CRLF rows, RFC 4180 quoting, 36 columns, localized headers, 3-decimal pressure values, 1-decimal temperatures, and formula-injection neutralization for text fields.
- CSV import: accepts UTF-8 text (optional BOM), detects the header against the four localized 36-column headers, validates each row with the same log validation, skips rows whose log key already exists, and records up to 20 row-level error details. All row writes run inside `SAVEPOINT sp_import_logs_csv` and roll back on fatal errors.
- Backup: `VACUUM INTO` into a unique temporary `.db` file in the destination directory, then atomic rename (safe under WAL); `backup_database` runs the work on `spawn_blocking`.
- Restore: `restore_database_with_paths` validates the source (non-empty path, no NUL, not a directory, non-empty file, `SQLite format 3\0` header, read-only `PRAGMA integrity_check = ok`, and presence of `tyre_presets`, `tyre_sets`, `measurement_logs`), refuses restoring the live database file itself, takes the DB lock, runs `PRAGMA wal_checkpoint(TRUNCATE)`, snapshots the current database to `pitwall_telemetry.pre-restore.bak` via `VACUUM INTO`, swaps the connection to an in-memory placeholder, copies the restore file over the live database after removing `-wal`/`-shm` sidecars, re-runs `init_db`, and rolls back to the pre-restore snapshot if replacement or reopen fails. `restore_database` runs on `spawn_blocking`.
- IPC commands: `save_measurement_log`, `update_measurement_log`, `query_measurement_logs`, `query_measurement_logs_paged`, `list_log_filter_options`, `delete_measurement_log`, `delete_measurement_logs_batch`, `get_tyre_sets_summary`, `update_tyre_set`, `delete_tyre_set`, `backup_database`, `restore_database`, `export_logs_csv`, `import_logs_csv`.

### `analytics.rs` — Trend Analytics and Demo Data

- Pairs a `COLD_SET` log with the following `HOT_PIT_IN` log for the same `(log_date, track_name, session_name)`; unpaired `HOT_PIT_IN` logs are treated as standalone heat cycles; `POST_BLEED` rows are ignored.
- Produces per-wheel and 4-wheel average `TrendWheelPoint` values (`coldBar`, `hotTargetBar`, `hotActualBar`, `deltaPBar`, `avgTyreTempC`) and `TrendNode` records labeled `HC #1…N`.
- Aggregates `totalHeatCycles`, `avgDeltaPBar`, `windowHitRatePct` (preset window preferred, `±0.03 bar` fallback), and regression metrics using a numerically stable Welford online covariance fit:
  - `slopeBarPerC` / `slopePer10CBar` — `ΔP` versus ambient temperature.
  - `rSquared` — coefficient of determination for the ambient fit (`None` for fewer than 2 valid points or near-zero variance).
  - `trackTempSlopeBarPerC` — `ΔP` versus track temperature.
- `get_tyre_set_trend_report_db` queries logs ascending, matches the compound against presets (exact name, then substring), and falls back to the `tyre_sets.compound` value when logs have no compound.
- `seed_demo_trend_logs_db_with_locale` inserts 8 logs producing 6 heat cycles, with localized track name, compound, and notes for `zh-CN`, `en-US`, `ja-JP`, and `de-DE`; it is idempotent (returns `0` when the set already has at least 2 `HOT_PIT_IN` rows) and replaces partial demo data atomically inside a `SAVEPOINT`.
- IPC commands: `get_tyre_set_trend_report`, `seed_demo_trend_logs`.

### `presets.rs` — Tyre Presets

- Built-in presets are embedded from `src-tauri/assets/tyre_presets.json` (10 compounds) and seeded with `INSERT OR IGNORE` so seeding is idempotent.
- Custom preset upsert validates non-empty ID/name, pressure bounds (`> 0` and `≤ 15.0 bar`), ordered hot window (`min ≤ target ≤ max`), temperature window (`-50–300 °C`, `min < max`), and `k_factor` (`0.000–0.050 bar/°C`). Built-in presets cannot be overwritten or deleted.
- `match_preset` matches a logged compound string by case-insensitive exact name, then substring containment.
- JSON export writes only non-built-in presets via `atomic_write_bytes`; JSON import validates `.json` path, accepts an optional UTF-8 BOM, runs inside a `SAVEPOINT`, and rolls back the entire import if any preset is invalid or targets a built-in ID.
- IPC commands: `list_tyre_presets`, `upsert_custom_tyre_preset`, `delete_custom_tyre_preset`, `export_custom_presets_json`, `import_custom_presets_json`.

### `storage.rs` — Workbench State Persistence

- Defines `WorkbenchState`, `WheelWorkbenchState`, and `DbInfo`, including `locale`, `presetId`, `atmPressureBar`, track/session metadata, calculation direction, temperature compensation fields, selected wheel, and per-wheel values (`coldBar`, `hotTargetBar`, `hotPredictedBar`, `hotActualBar`, `tempI/M/O`, `hotTempC`, `kFactor`).
- `atomic_write_bytes` is the shared atomic write primitive: unique temp file (`create_new`), `write_all` + `sync_all`, rename with Windows permission-denied retries, and cleanup on failure. Used by state, CSV, HTML, preset JSON, and backup output.
- `load_state_from_path` returns defaults for missing/empty/whitespace files, strips a UTF-8 BOM, strips `null` object keys, migrates legacy top-level `hotTempC` / `tempCompKFactor` into each wheel, fills missing wheels, sanitizes out-of-range values individually, and returns defaults on failure.
- Corrupt files (invalid UTF-8, invalid JSON, non-object root, deserialization failure) are copied to `<filename>.corrupt` (up to 10 MiB) before returning defaults.
- `save_state_to_path` validates the whole state before serializing pretty JSON and writing atomically; `save_workbench_state` holds `state_lock` for the duration.
- Rotating file log: `log_file_path` resolves `<app_data_dir>/logs/pitwall.log`. `append_log` writes timestamped lines (`[YYYY-MM-DD HH:MM:SS] LEVEL message`, newlines flattened) and rotates by renaming the file to `pitwall.log.1` when its size reaches `MAX_LOG_BYTES` (2 MiB), keeping one backup. Used for startup/database-init errors, corrupt-state warnings, and corrupt-state backup failures.
- `open_data_dir` resolves the application data directory from `db_path`/`state_path` and launches the platform file manager (`explorer` on Windows, `open` on macOS, `xdg-open` on Linux).
- IPC commands: `load_workbench_state`, `save_workbench_state`, `get_db_info`, `open_data_dir`.

### `report/` — A4 Engineering Report

- `mod.rs`: `ReportFilter`, `WheelReportStats`, `EventReportSummary`, `EventReportPreview`; queries logs chronologically, resolves the matched preset (window, `k_factor`, temperature window), computes per-wheel stats and diagnostics, and renders HTML. Exposes `preview_event_report` (sync) and `export_event_report_html` (async `spawn_blocking`, validates `.html` path, drops the DB lock before rendering and writing atomically).
- `stats.rs`: `compute_wheel_stats` aggregates cold average, hot min/avg/max, target error, `ΔP` average/max, O-M-I averages (`avg_temp_i/m/o`, `avg_delta_tm_c`, `avg_delta_tio_c`), window hit rate, and recommended next cold pressure (proportional trial correction plus ambient-temperature compensation relative to `ref_ambient_temp_c`). `mean_finite_iter` computes finite-only means with a fallback.
- `diagnostics.rs`: `build_diagnostics` emits localized front/rear axle pressure-gain asymmetry warnings, per-wheel hot-pressure high/low advisories, and O-M-I temperature/camber findings; returns an empty-data message when no heat cycles exist.
- `svg.rs`: `render_pressure_svg` draws cold/hot pressure trends with the target window band; `render_omi_svg` draws per-wheel O-M-I temperature distributions against the compound temperature window. Both are self-contained inline SVGs with localized labels and empty-state text.
- `html.rs`: `html_escape` escapes `& < > " '`; `render_report_html` builds the A4 portrait print layout (`@page`, repeating table headers, `overflow-wrap`) with both SVGs, wheel KPI table, and diagnostics; `validate_html_export_path` requires a `.html` path; `export_event_report_html_to_path` writes atomically.
- `i18n.rs`: localized validation errors and labels (missing set code, invalid reference ambient temperature, unspecified compound, all tracks, no records, default event title).

---

## 3. Tauri IPC Commands

The authoritative command list is `invoke_handler` in `src-tauri/src/lib.rs` (32 commands). Frontend wrappers live in `src/api/tauri.ts`. Tauri maps Rust snake_case parameters to camelCase JavaScript keys (e.g. `file_path` ↔ `filePath`, `tyre_set_code` ↔ `tyreSetCode`). Commands taking `State<'_, AppState>` receive it from Tauri and do not expose it to the frontend. Errors are returned as `Err(String)` and reject the JS promise.

### Physics (synchronous, pure)

| Command | Arguments | Returns |
| --- | --- | --- |
| `calc_ideal_gas` | `input: IdealGasInput` (`direction`, `inputPressureBar`, `coldTempC`, `hotTempC`, `atmPressureBar`) | `IdealGasOutput` (`coldPressureBar`, `hotPressureBar`, `deltaPBar`, `warnings[]`) |
| `calc_four_wheel_ideal_gas` | `inputs: FourWheelValues<IdealGasInput>` (`fl`, `fr`, `rl`, `rr`) | `FourWheelValues<IdealGasOutput>` |
| `calc_trial_correction` | `input: TrialCorrectionInput` (`coldOldBar`, `hotTargetBar`, `hotActualBar`, `atmPressureBar`) | `TrialCorrectionOutput` (`coldNewProportionalBar`, `adjustmentProportionalBar`, `coldNewLinearBar`, `adjustmentLinearBar`, `bleedOrAddBar`, `hotActionGuidance`) |
| `calc_temp_compensation` | `input: TempCompInput` (`coldBaseBar`, `baseTempC`, `newTempC`, `kFactor`) | `TempCompOutput` (`deltaColdBar`, `coldAdjustedBar`) |
| `calc_omi_diagnosis` | `input: OmiInput` (`tempI`, `tempM`, `tempO`, `windowMinC`, `windowMaxC`) | `OmiOutput` (`idealMidC`, `deltaTmC`, `deltaTioC`, zone statuses, pressure/camber diagnosis + localized advice) |

### Presets (synchronous)

| Command | Arguments | Returns |
| --- | --- | --- |
| `list_tyre_presets` | — | `TyrePreset[]` (built-ins first, then custom) |
| `upsert_custom_tyre_preset` | `preset: TyrePreset` | `TyrePreset[]` (full updated list) |
| `delete_custom_tyre_preset` | `id: string` | `TyrePreset[]` |
| `export_custom_presets_json` | `filePath: string` (must end in `.json`) | `number` (count of exported custom presets) |
| `import_custom_presets_json` | `filePath: string` (must end in `.json`) | `TyrePreset[]` (full list after atomic import) |

### Workbench State and Storage (synchronous)

| Command | Arguments | Returns |
| --- | --- | --- |
| `load_workbench_state` | — | `WorkbenchState` |
| `save_workbench_state` | `state: WorkbenchState` | `void` |
| `get_db_info` | — | `DbInfo` (`dbPath`, `statePath`) |
| `open_data_dir` | — | `void` (opens the app data directory in the OS file manager) |

### Measurement Logs and Tyre Sets (mostly synchronous)

| Command | Arguments | Returns |
| --- | --- | --- |
| `save_measurement_log` | `log: NewMeasurementLog` | `MeasurementLog` (with assigned `id`) |
| `update_measurement_log` | `id: number`, `log: NewMeasurementLog` | `MeasurementLog` |
| `query_measurement_logs` | `filter: LogQueryFilter` (`sessionName?`, `tyreSetCode?`, `trackName?`, `startDate?`, `endDate?`, `keyword?`, `locale?`, `stage?`, `limit?`, `offset?`) | `MeasurementLog[]` ordered by date/time/ID descending |
| `query_measurement_logs_paged` | `filter: LogQueryFilter` (same fields, including `limit?` / `offset?`) | `PagedMeasurementLogs` (`items: MeasurementLog[]`, `total: number`; `total` counts all rows matching the filter, `items` is the requested page ordered by date/time/ID descending) |
| `list_log_filter_options` | — | `LogFilterOptions` (`tracks: string[]`, `sessions: string[]`, `tyreSetCodes: string[]` — distinct non-empty values across all logs, sorted ascending) |
| `delete_measurement_log` | `id: number` | `void` |
| `delete_measurement_logs_batch` | `ids: number[]` | `number` (rows deleted; atomic, deduplicated) |
| `get_tyre_sets_summary` | — | `TyreSetSummary[]` (`id`, `setCode`, `compound`, `createdDate`, `notes`, `heatCycles`, `totalLogs`, `lastUsedDate`) |
| `update_tyre_set` | `id: number`, `setCode: string`, `compound: string`, `notes: string` | `TyreSetSummary` (code change cascades to logs) |
| `delete_tyre_set` | `id: number`, `force: boolean` | `void` (`force=false` rejects sets with logs; `force=true` deletes logs then set atomically) |
| `backup_database` | `filePath: string` (must end in `.db`) | `Promise<void>` (`VACUUM INTO` snapshot, atomic rename; async `spawn_blocking`) |
| `restore_database` | `filePath: string` (must be a valid SQLite `.db` snapshot) | `Promise<void>` (async `spawn_blocking`; validates header/integrity/core tables, snapshots live DB to `pitwall_telemetry.pre-restore.bak`, swaps connection, rolls back on failure) |
| `export_logs_csv` | `filter: LogQueryFilter`, `filePath: string` (must end in `.csv`) | `Promise<number>` (rows exported; async `spawn_blocking`) |
| `import_logs_csv` | `filePath: string` (UTF-8 CSV with a recognized 36-column localized header) | `Promise<ImportLogsCsvResult>` (`imported`, `skipped`, `failed`, `errors[]`; async `spawn_blocking`, atomic `SAVEPOINT`, skips duplicates, tolerates row errors) |

### Analytics (synchronous)

| Command | Arguments | Returns |
| --- | --- | --- |
| `get_tyre_set_trend_report` | `tyreSetCode: string`, `trackName?: string \| null` | `TyreSetTrendReport` (`tyreSetCode`, `tyreCompound`, `totalHeatCycles`, `avgDeltaPBar`, `windowHitRatePct`, `slopeBarPerC`, `slopePer10CBar`, `rSquared`, `trackTempSlopeBarPerC`, `nodes[]`) |
| `seed_demo_trend_logs` | `tyreSetCode: string`, `locale?: string \| null` | `number` (logs inserted; `0` when already seeded) |

### Reports

| Command | Arguments | Returns |
| --- | --- | --- |
| `preview_event_report` | `filter: ReportFilter` (`eventTitle`, `startDate?`, `endDate?`, `trackName?`, `tyreSetCode`, `refAmbientTempC`, `engineerSummary`, `locale?`) | `EventReportPreview` (`summary`, `html`) |
| `export_event_report_html` | `filter: ReportFilter`, `filePath: string` (must end in `.html`) | `Promise<void>` (async `spawn_blocking`, atomic write) |

---

## 4. SQLite Schema and Migrations

### Connection Pragmas

`db::init_db` executes the following pragmas on every startup:

| Pragma | Value | Purpose |
| --- | --- | --- |
| `journal_mode` | `WAL` | Concurrent reads and crash-safe write-ahead logging |
| `synchronous` | `NORMAL` | Durable WAL commits without per-commit full fsync overhead |
| `temp_store` | `MEMORY` | Keep temporary tables/indexes in memory |
| `busy_timeout` | `5000` | Wait up to 5 seconds on a locked database |
| `foreign_keys` | `ON` | Enforce referential integrity between logs and tyre sets |

### Tables

**`tyre_presets`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | Built-in slug or custom ID |
| `name` | `TEXT NOT NULL` | Compound display name |
| `category` | `TEXT NOT NULL` | e.g. Slick, Track Day, Wet, Custom |
| `hot_target_bar` | `REAL NOT NULL` | Target hot pressure (bar) |
| `hot_min_bar` | `REAL NOT NULL` | Hot window lower bound (bar) |
| `hot_max_bar` | `REAL NOT NULL` | Hot window upper bound (bar) |
| `cold_ref_bar` | `REAL NOT NULL` | Reference cold pressure (bar) |
| `temp_min_c` | `REAL NOT NULL` | Working temperature lower bound (°C) |
| `temp_max_c` | `REAL NOT NULL` | Working temperature upper bound (°C) |
| `k_factor` | `REAL NOT NULL` | Temperature compensation coefficient (bar/°C) |
| `is_builtin` | `INTEGER NOT NULL DEFAULT 0` | `1` for protected built-ins |
| `notes` | `TEXT NOT NULL DEFAULT ''` | Free-text notes |

**`tyre_sets`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Internal ID |
| `set_code` | `TEXT NOT NULL UNIQUE` | Human-readable set identifier |
| `compound` | `TEXT NOT NULL` | Compound name |
| `created_date` | `TEXT NOT NULL` | ISO date (`YYYY-MM-DD`) |
| `notes` | `TEXT NOT NULL DEFAULT ''` | Free-text notes |

**`measurement_logs`**

| Column group | Columns | Notes |
| --- | --- | --- |
| Identity/time | `id` (PK autoincrement), `log_date`, `log_time`, `track_name`, `session_name`, `stage` | `stage` is `COLD_SET`, `HOT_PIT_IN`, or `POST_BLEED` |
| Tyre identity | `tyre_set_code`, `tyre_compound` | FK to `tyre_sets(set_code)` |
| Ambient | `ambient_temp_c`, `track_temp_c`, `atm_pressure_bar` | `REAL NOT NULL` |
| Per wheel (`fl_`, `fr_`, `rl_`, `rr_`) | `*_cold_bar`, `*_hot_target_bar` (NOT NULL); `*_hot_actual_bar`, `*_temp_i`, `*_temp_m`, `*_temp_o` (nullable REAL) | Pressures in bar, temperatures in °C |
| Notes | `notes` | `TEXT NOT NULL DEFAULT ''` |

The foreign key is `FOREIGN KEY (tyre_set_code) REFERENCES tyre_sets(set_code) ON UPDATE CASCADE ON DELETE RESTRICT`:
- Renaming a tyre set's `set_code` updates all linked logs automatically.
- Direct deletion of a referenced tyre set is rejected; cascade deletion is performed explicitly inside a transaction by `delete_tyre_set(force=true)`.

### Indexes

- `idx_logs_date_time (log_date, log_time)`
- `idx_logs_tyre_set (tyre_set_code)`
- `idx_logs_track (track_name)`
- `idx_logs_session (session_name)`
- `idx_logs_set_date_time (tyre_set_code, log_date, log_time, id)`
- `idx_logs_set_stage (tyre_set_code, stage)`

### Migration Mechanism (`PRAGMA user_version`)

`init_db` first creates all tables/indexes with `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`, then reads `PRAGMA user_version` and applies ordered migrations:

- **Version 0 → 1**: inside `SAVEPOINT sp_schema_v1`, backfills `tyre_sets` rows for any `measurement_logs.tyre_set_code` that has no matching set (using the max compound and min log date), then sets `PRAGMA user_version = 1`. On failure it rolls back to the savepoint and returns an error. Running `init_db` again is idempotent because `user_version` is already `1`.

Future schema changes should append a new `if user_version < N { ... PRAGMA user_version = N; }` block.

### Backup

`backup_database` validates the `.db` path, creates parent directories if needed, runs `VACUUM INTO` into a hidden temporary file in the same directory, and atomically renames it over the destination. This yields a single self-contained SQLite file even while the live database uses WAL. The command executes inside `spawn_blocking` so backup I/O does not block the IPC thread.

### Restore

`restore_database` runs on `spawn_blocking` and delegates to `restore_database_with_paths`:

1. Validates the restore source: non-empty path, no NUL characters, not a directory, existing non-empty file, `SQLite format 3\0` header, read-only `PRAGMA integrity_check` returning `ok`, and presence of the `tyre_presets`, `tyre_sets`, and `measurement_logs` tables. Restoring the live database file onto itself is rejected.
2. Locks the shared connection, runs `PRAGMA wal_checkpoint(TRUNCATE)`, and snapshots the current database to `pitwall_telemetry.pre-restore.bak` in the app data directory via `VACUUM INTO`.
3. Replaces the live connection with an in-memory placeholder, removes `-wal`/`-shm` sidecars, copies the restore file over the live database, reopens it, and runs `init_db` (pragmas + migrations).
4. If replacement or reopen fails, copies the pre-restore snapshot back over the live database and reopens it; if rollback also fails, it attempts to reopen the existing file and runs `init_db`, returning a combined error.

### CSV Import

`import_logs_csv` reads a UTF-8 CSV (optional BOM), parses RFC 4180 records, matches the header against the four localized 36-column headers, and validates each row with the same rules as manual log entry. Rows matching an existing log key are counted as `skipped`; invalid rows increment `failed` and append a message to `errors` (capped at 20). All inserts run inside `SAVEPOINT sp_import_logs_csv` and roll back on fatal errors.

---

## 5. `workbench_state.json` Compatibility Strategy

### Atomic Writes

All state saves go through `storage::atomic_write_bytes`:
1. Validate the path (non-empty, no NUL, not a directory).
2. Create a unique temporary file in the destination directory with `create_new`.
3. Write all bytes and call `sync_all`.
4. Rename the temporary file onto the destination (up to 4 attempts on Windows when `PermissionDenied` occurs due to transient sharing violations).
5. Remove the temporary file if any step fails.

`save_workbench_state` additionally holds `AppState.state_lock` so concurrent IPC saves cannot interleave.

### Corrupt File Backup

On load, if the file exists and is non-empty but fails validation:
- Invalid UTF-8, invalid JSON, non-object root, or `WorkbenchState` deserialization failure → the raw bytes are written atomically to `workbench_state.json.corrupt` (skipped when empty or larger than 10 MiB), and the app returns `WorkbenchState::default()`.
- Empty or whitespace-only files return defaults without creating a `.corrupt` backup.
- A UTF-8 BOM is accepted and stripped before JSON parsing.

### Backward-Compatible Optional Fields

- Structs use `#[serde(rename_all = "camelCase", default)]`; missing fields fall back to field defaults.
- `locale` defaults to `zh-CN` when absent or `null`.
- `WheelWorkbenchState` adds `hotTempC` (default `85.0`) and `kFactor` (default `0.0065`). When loading legacy files that lack these per-wheel keys, the loader copies the top-level `hotTempC` and `tempCompKFactor` values into all four wheels. Missing wheel objects are synthesized from defaults plus those legacy values.
- `null` keys are stripped before deserialization so explicit `null` values do not break typed fields.
- A non-object `wheels` value is discarded and replaced by default wheels while other top-level fields are preserved.
- Out-of-range or non-finite values are sanitized field-by-field on load; saves validate the complete state and reject invalid input without touching the existing file.

---

## 6. SI Metrology Rules

- **Pressure:** always **bar**. No other pressure unit is accepted, stored, displayed, or exported.
  - UI inputs, steppers, and displays use **2 decimal places** (`±0.01 bar`).
  - `P_atm` inputs and CSV exports preserve **3 decimal places** (`0.001 bar`).
  - Report KPIs and recommendations use 2–3 decimals consistent with the display rules.
- **Temperature:** always **°C**.
  - UI inputs and displays use 1 decimal place where fractional values are meaningful; CSV exports use 1 decimal place.
- **Atmospheric compensation:** gauge pressures are converted to absolute pressure by adding `P_atm` (bar) before applying gas-law ratios, then converted back to gauge pressure by subtracting `P_atm`.
- **Validation bounds:** temperatures `-273.15` to `500 °C`; `P_atm` `0.1` to `3.0 bar`; logged tyre pressures up to `20.0 bar`; preset pressures up to `15.0 bar`.
- **Localization:** every locale (`zh-CN`, `en-US`, `ja-JP`, `de-DE`) renders the same `bar` and `°C` units; CSV headers and A4 HTML/SVG reports include units in localized text while keeping numeric values in SI.

---

## 7. Request Flow Summary

1. Frontend calls a typed wrapper in `src/api/tauri.ts`, which invokes the Rust command via Tauri IPC.
2. The command receives `State<'_, AppState>`, locks the SQLite connection (or `state_lock` for workbench saves), and calls the corresponding `*_db` / `*_from_path` helper.
3. Pure calculations in `physics.rs` and analytics in `analytics.rs` operate on validated domain structs with no side effects.
4. File-producing commands (CSV, HTML, preset JSON, backup, restore, state) validate paths and write atomically; async export, backup, and restore commands run on a blocking worker and drop the database lock before rendering.
5. Results serialize as camelCase JSON back to the React UI.

---

## 8. Build Optimizations

### Rust Release Profile (`src-tauri/Cargo.toml`)

```toml
[profile.release]
opt-level = "s"
lto = true
codegen-units = 1
strip = true
panic = "abort"
```

`opt-level = "s"` favors binary size over speed; `lto = true` and `codegen-units = 1` enable whole-program dead-code elimination and inlining across crates; `strip = true` removes symbol/debug tables; `panic = "abort"` removes unwind tables. Together these reduce the portable executable and installer size.

### Frontend Code Splitting (`vite.config.ts`)

Vite 8 (Rolldown) is configured with `build.rolldownOptions.output.codeSplitting.groups` that place `recharts` and `lucide-react` into separate named chunks. The heavy charting library is loaded as its own bundle instead of being folded into the entry chunk, reducing the initial JavaScript payload parsed on window startup.

### History Log Paging (`src/components/HistoryLogTab.tsx`)

The history tab no longer loads every log row at once: it calls `queryMeasurementLogsPaged` with `limit: 50` and the current `offset`, appends subsequent pages on "Load more", shows `shown / total` in the footer, and resets to `offset = 0` whenever a filter or sort changes. Filter dropdowns use `listLogFilterOptions` so options reflect the full database rather than the current page. `exportLogsCsv` still receives the unfiltered-by-paging filter and exports every matching row. If the paged command is unavailable (older backend or browser/test mocks), the tab falls back to `queryMeasurementLogs` and normalizes malformed responses defensively.
