# Changelog

All notable changes to PitWall Pro are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

All pressure values are expressed in **bar** and temperatures in **°C**.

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
