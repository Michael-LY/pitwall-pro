# Changelog

All notable changes to PitWall Pro are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

All pressure values are expressed in **bar** and temperatures in **°C**.

## [v0.13.1] - 2027-01-01

### Fixed

- **Theme Selector Popover (`src/components/TitleBar.tsx`, `src/components/Tooltip.tsx`)**: The theme selector menu is now rendered through a `document.body` portal with fixed positioning, viewport clamping, zoom normalization, and `z-index: 70` plus outside-click handling. This fixes the menu being trapped in the Row-1-right `z-10` stacking context and clipped/covered by Row-2 controls in the narrow two-row title bar layout.
- Added portal and clamping coverage in `src/__tests__/themeSwitch.test.tsx`.

## [v0.13.0] - 2027-01-01

### Added

- **Minimalist Flat Theme (`src/index.css`, `src/hooks/useTheme.ts`)**: Added StyleKit-inspired `minimalist-flat` and `minimalist-flat-dark` themes built on the existing `--qlf-*` CSS tokens and `pitwall.theme` persistence key, while keeping the existing `light` / `dark` themes unchanged.
- **Title Bar Theme Picker (`src/components/TitleBar.tsx`)**: Replaced the light/dark toggle with a four-locale theme selector (`zh-CN`, `en-US`, `ja-JP`, `de-DE`) that applies immediately and restores across restarts.
- Added `src/__tests__/themeSwitch.test.tsx` covering theme switching and persistence.

## [v0.12.2] - 2027-01-01

### Fixed

- **Dual-State Responsive TitleBar (`src/components/TitleBar.tsx`)**: Replaced free `flex-wrap` wrapping with an explicit breakpoint layout — single-row engineering bar at `>= 1280px` (`xl:`) with an elastic drag region, and a fixed two-row layout below `1280px` (40px Window Bar with window controls always locked top-right + 38px Context & Utility Bar with equal-square `h-7 w-7` tool icons), plus `< 920px` compaction for the language switcher so narrow windows never leave awkward blank gaps or overflow horizontally.

### Changed

- **IdealGasTab Narrow Tuning Panel (`src/components/IdealGasTab.tsx`)**: Switched the folded precision tuning panel (`md` to `1179px`) to a balanced 2-column grid so conversion buttons and steppers are no longer stretched full-width.
- **Documentation & Info Sync**: Updated the in-app User Manual (`overview` and `ideal` sections), About & Info changelog summary (`v0.12.2`–`v0.11.0`) across all four locales (`zh-CN`, `en-US`, `ja-JP`, `de-DE`), and `CHANGELOG.md`.

## [v0.12.1] - 2027-01-01

### Changed

- Updated the in-app About & Info modal changelog summary to the latest 5 entries (`v0.12.1`, `v0.12.0`, `v0.11.1`, `v0.11.0`, `v0.10.x`) across all four locales (`zh-CN`, `en-US`, `ja-JP`, `de-DE`), aligned version badge widths, noted O-M-I thermal gating in `modelOmiDesc`, and added snapshots to `zh-CN` `storageOfflineNote`.
- Backfilled `CHANGELOG.md` for `v0.8.1` through `v0.12.0`.

## [v0.12.0] - 2027-01-01

### Added

- New `QuantizedLineField` visual component (`canvas`, `hero`, `nav`, and `badge` variants).
- New `useTheme` hook (persisted in `localStorage` under `pitwall.theme`) with paper-light (default) and Pit Night dark theme switching in `TitleBar`.

### Changed

- Redesigned the frontend with the Quantized Line Field aesthetic across `index.html`, `tailwind.config.js`, `src/index.css`, `CarChassisSvg`, `TitleBar`, and all tabs and modals, adopting semantic `qlf-*` design tokens.

## [v0.11.1] - 2027-01-01

### Added

- **Planned Next-Session Cold Pressure**: Trial Correction and Ambient Temp Compensation save `plannedColdBar` (per wheel) and `plannedAmbientTempC` without overwriting the active session baseline, paired with a "Start Next Session" action that promotes planned values and resets hot actual pressure.
- **SQLite Schema v3 (`PRAGMA user_version = 3`)**: adds nullable `preset_id` to `measurement_logs` (with pre-migration backup on existing databases) and `match_preset_by_id_or_name` so preset target windows stay linked across localized compound names.
- **37-Column CSV**: exports and imports `preset_id` as column 37 across all four locales while retaining backward compatibility with legacy 36-column CSVs.
- **O-M-I Thermal Gating**: introduces `OmiZoneStatus::Missing`, `OmiGateStatus::{Ready, IncompleteData, BelowWindow}`, and `Deferred` pressure/camber diagnoses so incomplete 3-point readings or below-window mean temperatures retain values and defer adjustment advice in both UI and HTML reports.

### Changed

- **Report Stability Diagnostics**: evaluates `mae_bar` and `session_spread_bar` (Max−Min) alongside hot window hit rate in diagnostics and HTML tables so canceling positive/negative errors are not reported as stable.

## [v0.11.0] - 2027-01-01

### Added

- In-app User Manual tab (`ManualTab`) in the sidebar navigation with a sticky table of contents, 13 workflow sections, four-language copy (`zh-CN`, `en-US`, `ja-JP`, `de-DE`), and Vitest coverage.

## [v0.10.2] - 2027-01-01

### Added

- Custom `Tooltip` component for `TitleBar` controls with Vitest coverage.

## [v0.10.1] - 2027-01-01

### Fixed

- Moved the toast notification stack to top-center with keyed deduplication and a 2-item cap.

## [v0.10.0] - 2027-01-01

### Added

- Persisted 80%–150% UI zoom hook (`useUiZoom`) with Tauri webview zoom and CSS fallback, `TitleBar` zoom controls, `Ctrl/Cmd` `+`/`-`/`0` shortcuts, and four-language copy.

### Changed

- Raised the global Tailwind type scale (+12.5%), replaced hardcoded 10/11px text, scaled Recharts/SVG labels, and adapted toolbars, cards, and modals for larger text.

## [v0.9.0] - 2026-12-31

### Added

- In-app About & Info modal (`AppInfoModal`) reachable from the `TitleBar` info button and sidebar footer version chip, showing `package.json` version, theme-aware PHANTOM GLOBAL logos, author/team/runtime/stack metadata, changelog summary, SI metrology note, core physics formulas, desktop SQLite/state paths, copy-repository-URL action, keyboard shortcuts link, four-language copy, and Vitest coverage.

## [v0.8.2] - 2026-12-31

### Fixed

- Added `whitespace-normal` to `TitleBar` popovers and switched Data Maintenance action buttons to stacked `w-full flex` layout so long paths wrap cleanly without overflow.
- Added `min-w-0 flex flex-col justify-between` and `whitespace-nowrap truncate` to `IdealGasTab` cold/hot pressure sub-cards so a two-line "Cold Pressure" label no longer misaligns bar values.

## [v0.8.1] - 2026-12-31

### Fixed

- Reduced `TitleBar` crowding and text truncation across `IdealGasTab`, `CarChassisSvg`, `TrialCorrectionTab`, `TrendAnalyticsTab`, `HistoryFilters`, and `TyreSetLedger`.
- Updated `scripts/release.ps1` to compute SHA-256 via .NET and fall back to a writable temp directory.

## [v0.8.0] - 2026-12-31

### Added

- **Backend (Rust / Tauri IPC)**
  - Setup snapshots: new `setup_snapshots` table plus `list_setup_snapshots`, `save_setup_snapshot` (upsert by name with full range/NUL/length validation), and `delete_setup_snapshot` commands.
  - `export_trend_csv` (async `spawn_blocking`): exports a tyre set's trend report (optionally filtered by track) as a localized UTF-8 BOM CSV with one row per heat cycle, `bar`/`°C` values, and formula-injection guards.
  - SQLite schema migration v2 (`PRAGMA user_version = 2`): adds the `setup_snapshots` table and indexes `idx_logs_date_time_id` and `idx_logs_stage_date_time`.
  - Pre-migration backup: upgrading an existing database to schema v2 automatically snapshots it to `pitwall_telemetry.pre-migrate.bak` via `VACUUM INTO` before applying the migration.
  - Startup health check: `PRAGMA quick_check` runs after `init_db` and logs its outcome to `logs/pitwall.log` without aborting startup; `PRAGMA optimize` runs during initialization.
  - Server-side log sorting: `LogQueryFilter` adds `sortBy` (whitelist `dateTime`, `trackName`, `sessionName`, `tyreSetCode`, `ambientTempC`, `trackTempC`; invalid values fall back to `dateTime`) and `sortDir` (`asc` / `desc`, default `desc`), applied in SQL with an `id` tie-break.
  - Localized restore/import errors: `restore_database` and `import_logs_csv` accept an optional `locale` and return user-facing errors in `zh-CN`, `en-US`, `ja-JP`, and `de-DE` for missing/invalid files, bad SQLite headers, missing core tables, integrity failures, unrecognized 36-column CSV headers, and similar failures.
- **Frontend (UI)**
  - Setup snapshots UI: save the current workbench as a named setup snapshot and list, apply, or delete snapshots from a modal opened in the title bar.
  - Trend CSV export button in the trend analytics tab.
- **Documentation**
  - Synced `README.md`, `CHANGELOG.md`, and `docs/ARCHITECTURE.md` with the v0.8.0 capabilities, IPC commands, schema v2 migration, sorting semantics, and localization behavior.

### Changed

- Backend module split with unchanged public API: `db.rs` into `db/{mod,logs,tyre_sets,csv,backup,snapshots}.rs` and `analytics.rs` into `analytics/{mod,trend,demo}.rs`.
- History log sorting now runs server-side: the sort column and direction are sent to `query_measurement_logs_paged` and the paging `offset` resets to `0` when the sort changes.
- Restore and CSV import calls pass the current UI locale so backend errors are shown in the active language.

### Fixed

- `?` no longer opens or toggles the shortcut help while typing in an input or while a modal is open; only `F1` toggles help in those states.

### Performance

- History log tab subcomponents are refactored and memoized, and server-side sorting avoids re-sorting all loaded rows on the client.

## [v0.7.0] - 2026-12-30

### Added

- **Backend (Rust / Tauri IPC)**
  - `query_measurement_logs_paged` returns `{ items, total }` for a filtered query using `limit`/`offset` (ordered by date/time/ID descending) so the UI can page through large log sets without loading every row.
  - `list_log_filter_options` returns distinct non-empty track names, session names, and tyre set codes for filter dropdowns across the full database.
  - `restore_database` safely restores a `.db` snapshot: validates the SQLite header, runs `PRAGMA integrity_check`, verifies core tables exist, checkpoints WAL, snapshots the current database to `pitwall_telemetry.pre-restore.bak`, and rolls back to that snapshot if replacement fails. Runs asynchronously via `spawn_blocking`.
  - `import_logs_csv` imports four-language 36-column UTF-8 BOM log CSVs inside a `SAVEPOINT`, skipping duplicates and reporting per-row errors without aborting valid rows.
  - `open_data_dir` opens the application data directory in the OS file manager.
  - Rotating file logging: startup errors and corrupt-state warnings are appended to `logs/pitwall.log` (timestamped severity lines); the file rotates to `pitwall.log.1` at 2 MiB, keeping one backup.
  - `backup_database` now runs asynchronously on Tauri's blocking thread pool.
  - `[profile.release]` size optimizations in `Cargo.toml` (`opt-level = "s"`, `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "abort"`).
- **Frontend (UI)**
  - True backend pagination in the history log tab: 50-row pages via `queryMeasurementLogsPaged`, a footer showing `shown / total` counts with a "Load more" button that appends the next page, offset reset on filter or sort changes, and filter dropdowns driven by `listLogFilterOptions` instead of the current page. CSV export continues to export all logs matching the active filter.
  - Database restore, CSV log import, and one-click "Open Data Folder" actions in the data maintenance UI.
  - Tyre warmer quick modes in the Ideal Gas calculator: one-click ambient or blanket setpoint cold-temperature fill across all four wheels.
  - Pitwall keyboard shortcuts (tab switching, record modal, copy setup sheet, report modal) with an `F1` / `Shift+?` shortcut help modal.
  - Vendor code splitting in `vite.config.ts` (Rolldown `codeSplitting` groups for `recharts` and `lucide-react`) to reduce initial bundle size and startup work.
- **Documentation**
  - Synced `README.md`, `CHANGELOG.md`, and `docs/ARCHITECTURE.md` with the v0.7.0 capabilities, IPC commands, rotating log mechanism, restore/import safety behavior, and build optimizations.

### Changed

- History log filter fields for tyre set code, session, and circuit are now option dropdowns populated from `list_log_filter_options`; the history log tab requests paged results and preserves edit, batch delete, backfill-to-workbench, and CSV export behavior.
- `backup_database` and `restore_database` execute on Tauri's blocking thread pool instead of the main IPC thread.

### Security

- Database restore rejects empty files, non-SQLite headers, directories, NUL paths, and snapshots missing core tables or failing `PRAGMA integrity_check`, and always creates a pre-restore backup before replacing the live database.
- CSV log import validates paths, requires a recognized 36-column localized header, validates every row, and runs inside a `SAVEPOINT` that rolls back on fatal errors.

## [v0.6.0] - 2026-12-30

### Added

- **Backend (Rust / Tauri IPC)**
  - Shared `common.rs` module with `AppLocale` (unifying CSV and report localization), validation bounds, zero normalization, and a preset-aware pressure hit helper.
  - Split the monolithic report module into `report/{mod,stats,diagnostics,svg,html,i18n}.rs` while preserving public command signatures and report output.
  - New measurement log commands: `update_measurement_log` (in-place edit with full validation) and `delete_measurement_logs_batch` (deduplicated, atomic batch delete).
  - Extended `LogQueryFilter` with optional `stage`, `limit`, and `offset` fields for stage filtering and pagination.
  - New tyre set commands: `update_tyre_set` (edit set code, compound, and notes with `ON UPDATE CASCADE` to logs) and `delete_tyre_set` (reject non-empty sets unless `force` cascade is requested).
  - New `backup_database` command using SQLite `VACUUM INTO` with a temporary file and atomic rename, producing a consistent snapshot under WAL mode.
  - New preset JSON commands: `export_custom_presets_json` and `import_custom_presets_json` (transactional import that protects built-in presets).
  - Trend analytics now return `rSquared` and `trackTempSlopeBarPerC`, and target-window hit rates prefer the matched preset's `[hotMinBar, hotMaxBar]` window.
  - Localized demo trend seeding (`seed_demo_trend_logs`) for `zh-CN`, `en-US`, `ja-JP`, and `de-DE`.
  - Added `dialog:allow-open` capability for file pickers.
  - Added `state_lock` to serialize workbench state writes, SQLite `synchronous=NORMAL` and `temp_store=MEMORY` pragmas, and async `spawn_blocking` CSV/HTML exports that release the database lock before rendering.
  - Explicit `pitwall_pro_export_anchor` cdylib export anchor to avoid GNU ld export-ordinal overflow on `windows-gnu`.
- **Frontend (UI)**
  - Log editing and multi-select batch deletion in the history tab.
  - Tyre set management UI: edit set code, compound, and notes; delete empty sets or cascade-delete non-empty sets with confirmation.
  - Custom preset JSON import/export controls in the preset manager.
  - SQLite database backup action backed by `VACUUM INTO`.
  - Trend analytics display of regression `R²` and track-temperature pressure-gain slope.
  - Localized demo trend data seeding that follows the active UI locale.
  - TypeScript types and API wrappers for all new IPC commands, plus contract tests.
- **Documentation**
  - Rewrote `README.md` to cover `v0.3.0`–`v0.5.2`, the new release features, data-safety behavior, and Windows x64 build instructions.
  - Added `CHANGELOG.md`.
  - Added `docs/ARCHITECTURE.md` documenting backend modules, IPC commands, SQLite schema, state compatibility, and SI metrology rules.

### Changed

- `export_logs_csv` and `export_event_report_html` now run on Tauri's blocking thread pool and drop the database mutex before rendering and writing output.
- Report and CSV exports share `storage::atomic_write_bytes` for atomic file replacement.
- Trend hit-rate calculation now uses the shared `is_pressure_hit` helper with preset windows and a `±0.03 bar` fallback.
- Workbench state persistence now treats `hotTempC` and `kFactor` as per-wheel fields, migrating legacy top-level values into all four wheels on load.

### Fixed

- Corrected the `slopePer10CBar` JSON field naming in trend reports and aligned Rust/TypeScript contracts.
- Preserved applied cold pressures in the workbench when recalculating, and migrated legacy state files without losing settings.
- Hardened measurement log, tyre set, preset, CSV, report, and backup validation (finite numbers, ISO dates/times, NUL characters, path extensions, and numeric bounds).

### Security

- CSV exports neutralize spreadsheet formula injection while preserving signed decimal numbers.
- Preset JSON imports run inside a `SAVEPOINT` and reject attempts to overwrite or delete built-in presets.
- Database backup, CSV export, and HTML report paths are validated for emptiness, NUL bytes, directories, and expected extensions before writing.

## [v0.5.2] - 2026-12-19

### Added

- Auto-select existing content in single-line inputs on focus/click for faster keyboard entry.

## [v0.5.1] - 2026-12-19

### Added

- Clicking a wheel on the chassis diagram auto-focuses its pressure input and selects the current value.

## [v0.5.0] - 2026-12-19

### Added

- Omitted-decimal pressure shorthand input: integers of 10 or more, or with a leading zero (e.g. `185`, `85`, `05`), are converted from hundredths of a bar to `bar`; decimal input is interpreted as `bar` directly.
- Shared `TirePressureInput` component used across the ideal-gas, trial-correction, preset, and log-entry forms.

### Changed

- Pressure entry fields across the app now normalize shorthand values to 2-decimal `bar` formatting on commit.

## [v0.4.0] - 2026-12-19

### Added

- Comprehensive automated test suite: Rust unit/integration tests plus five Vitest suites covering calculations, UI flows, history/trend, modals, and locale parity.
- SQLite foreign-key migration (`PRAGMA user_version = 1`) that backfills `tyre_sets` from existing measurement logs.
- `SAVEPOINT`-based atomicity for multi-step database writes.
- Strict Content Security Policy in `src-tauri/tauri.conf.json` and sandboxed report preview iframe.
- Five-way manifest and git tag version consistency check in the release workflow.

### Changed

- Shared `storage::atomic_write_bytes` (unique temp file, `sync_all`, Windows retry, cleanup) across state and report exports.
- Release script now syncs `package-lock.json`, guards `-DryRun`, and handles tags and detached HEAD safely.
- CI workflow scoped permissions and added clippy, typecheck, and test preflight steps.

### Fixed

- Corrected `slopePer10CBar` serialization to match the TypeScript contract.
- Tightened validation and edge-case handling across physics, analytics, presets, and IPC commands.
- Resolved async races, floating-point drift, accessibility issues, and localization gaps across tabs, modals, and locale packs.

### Security

- CSV exports guard against formula injection while keeping signed decimals intact.
- Replaced the null CSP with a strict policy suitable for React, Recharts, and Tauri IPC.
- Hardened database queries, file paths, and export validation.

## [v0.3.1] - 2026-12-16

### Fixed

- Optimized layout and eliminated text truncation across all tabs and modals.

## [v0.3.0] - 2026-12-15

### Added

- Per-wheel independent `hotTempC` and `kFactor` fields with migration from legacy top-level values.
- Vitest test configuration and `applyColdPressure` test coverage.

### Fixed

- Preserved applied cold pressures in the workbench when recalculating ideal gas and temperature compensation.
- Updated all four locale packs and TypeScript types for per-wheel parameters.

## [v0.2.0] - 2026-12-15

### Added

- Multi-language support for `zh-CN`, `en-US`, `ja-JP`, and `de-DE` with an in-app language switcher persisted to `localStorage` and `workbench_state.json`.
- Localized 36-column CSV export headers and localized A4 HTML/SVG + Print PDF engineering reports.
- Localized UI across all tabs, modals, chassis diagram, and title bar.

## [v0.1.0] - 2026-12-14

### Added

- Initial release of PitWall Pro (Rust + Tauri v2 + React + TypeScript + SQLite): 4-wheel ideal gas calculator, trial-run correction, ambient temperature compensation, O-M-I thermal diagnosis, 10 built-in tyre presets, measurement log history, trend analytics, A4 report export, and CSV export.
- Windows release script (`scripts/release.ps1`) and GitHub Actions release workflow (`.github/workflows/release.yml`).
