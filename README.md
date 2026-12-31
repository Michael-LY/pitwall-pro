# PitWall Pro

**PitWall Pro** is a desktop racing cold/hot tyre pressure engineering dashboard and telemetry management application built with **Rust + Tauri v2 + React + TypeScript + SQLite**.

> **Metrology Standard:** All pressure calculations, logs, charts, and reports operate strictly in **bar** (UI displays and steppers use 2 decimal places, `±0.01 bar`; `P_atm` and CSV exports preserve 3 decimal places, `0.001 bar`) and temperatures in **°C**, with dynamic local atmospheric pressure compensation (`P_atm` in `bar`).

---

## Key Features

- **4-Wheel Ideal Gas Calculator (`HotToCold` / `ColdToHot`)**
  - Interactive top-down race car chassis diagram (`FL`, `FR`, `RL`, `RR`) with single-corner, axle-symmetric, and 4-wheel sync controls.
  - Dynamic atmospheric pressure (`P_atm` bar) support (e.g., sea level `1.013 bar`, `1000 m` `0.899 bar`, `2000 m` `0.795 bar`, or custom `±0.001 bar`).
  - Automatic safety alerts (`TempInversion`, `LowPressureRisk < 0.40 bar`, `HighPressureRisk > 3.50 bar`).
  - **Per-wheel independent `hotTempC` and `kFactor`** (`v0.3.0`): each corner can carry its own target hot tyre temperature (`°C`) and temperature-compensation coefficient (`bar/°C`), enabling asymmetric axle setups; legacy `workbench_state.json` files with only top-level values are migrated automatically.
  - **Auto-focus and select-all on wheel click** (`v0.5.1`): clicking a corner on the chassis diagram focuses its pressure input and selects the existing value for immediate overwrite.
  - **Omitted-decimal pressure shorthand** (`v0.5.0`): pure integers of 10 or more (or with a leading zero) are interpreted as hundredths of a bar — e.g. `185` → `1.85 bar`, `85` → `0.85 bar`, `05` → `0.05 bar` — while decimal inputs such as `1.85` are taken as `bar` directly. Single digits `0`–`9` remain `bar`.
  - **Single-line input UX** (`v0.5.2`): single-line inputs select their contents on focus/click for faster data entry.
  - **Tyre warmer quick modes** (`v0.7.0`): one-click cold-temperature quick modes fill the target cold temperature from the current ambient temperature or a tyre-warmer blanket setpoint (`°C`) across all four wheels.
- **Trial-Run Iterative Correction**
  - Computes both exact proportional next-session cold pressure and linear reference from `Cold Old`, `Hot Target`, and `Hot Actual` (`bar`).
  - Generates pitlane hot-state bleed/add-air action guidance (`bar`) and one-click workbench apply.
- **Ambient Temperature Compensation**
  - Adjusts baseline cold pressure (`bar`) across ambient temperature shifts (`°C`) using configurable tyre `k` factors (`bar/°C`) or preset defaults.
- **O-M-I 3-Point Tyre Thermal Diagnosis**
  - Evaluates Outside / Middle / Inside tread temperatures (`°C`) against the active compound's target window (`tempMinC` – `tempMaxC`).
  - Outputs real-time `ΔTm` pressure diagnosis (`UnderInflated` / `Optimal` / `OverInflated`) and `ΔTio` camber diagnosis (`InsufficientNegative` / `Optimal` / `ExcessiveNegative`).
- **10 Built-In + Custom Tyre Presets**
  - Includes 10 built-in compounds (`Pirelli P Zero DHF`, `Michelin Cup 2 R`, `Michelin Cup 2`, `Yokohama AD09`, `Hankook R-S4`, `Yokohama A052 / Nankang CR-S`, `Nankang AR-1 / Toyo R888R`, `Karting Soft/Hard Slick`, `Racing Wet`) plus custom preset cloning, editing, and deletion.
  - **Custom preset JSON import/export**: export all custom presets to a `.json` file and import them into another installation. Built-in presets are never overwritten, and imports are applied atomically.
- **SQLite Telemetry Database & UTF-8 BOM CSV Export**
  - Persistent measurement logs (`COLD_SET`, `HOT_PIT_IN`, `POST_BLEED`), tyre set heat-cycle ledgers, multi-field filtering (session, tyre set, track, date range, keyword, stage, limit/offset), one-click backfill into the workbench, and Excel-compatible UTF-8 BOM `.csv` export.
  - **Log editing and batch delete**: update any saved measurement log in place, or select multiple logs and delete them in a single atomic batch.
  - **Tyre set management**: edit a set's code, compound, and notes (the new code cascades to all linked logs), and delete empty sets directly or cascade-delete a non-empty set together with its logs.
  - **Database backup**: create a consistent single-file snapshot of the live SQLite database using `VACUUM INTO` (safe under WAL mode), written atomically to a `.db` file.
  - **Database restore** (`v0.7.0`): restore a `.db` snapshot after validating the SQLite header and required core tables; the live database is checkpointed and copied to `pitwall_telemetry.pre-restore.bak` first, and a failed replacement automatically rolls back to the pre-restore copy.
  - **CSV log import** (`v0.7.0`): import a 36-column UTF-8 BOM log CSV in any of the four supported locales; rows are validated inside a `SAVEPOINT`, duplicates are skipped, and per-row failures are reported without aborting valid rows.
  - **Backend pagination** (`v0.7.0`): the history log tab queries `query_measurement_logs_paged` in 50-row pages with a true `total` count and a "Load more" footer, while track/session/tyre-set filter dropdowns are populated from `list_log_filter_options` across the full database (not just the current page). CSV export still exports all logs matching the active filter.
  - **Server-side log sorting** (`v0.8.0`): sort history logs by date/time, track, session, tyre set code, ambient temperature, or track temperature in ascending or descending order. Sorting runs in SQL on a strict column whitelist with a deterministic `id` tie-break, and changing the sort resets paging to the first page.
  - **Setup snapshots** (`v0.8.0`): save the current workbench as a named setup snapshot (saving again under the same name updates it) and list, apply, or delete snapshots from a modal opened in the title bar.
  - **Localized restore/import errors** (`v0.8.0`): database restore and CSV import report user-facing errors in the active UI locale (`zh-CN`, `en-US`, `ja-JP`, `de-DE`) instead of a single fixed language.
  - **Schema v2 migration safety** (`v0.8.0`): upgrading an existing database automatically snapshots it to `pitwall_telemetry.pre-migrate.bak` via `VACUUM INTO` before applying schema v2, and startup runs `PRAGMA quick_check` (logged to `logs/pitwall.log`) plus `PRAGMA optimize`.
  - **One-click open data folder** (`v0.7.0`): open the application data directory (database, workbench state, logs) directly from the data maintenance panel.
  - **Rotating file log** (`v0.7.0`): startup and state-persistence failures are written to `logs/pitwall.log` with timestamped severity lines; the file rotates to `pitwall.log.1` once it reaches 2 MiB.
- **Multi-Session Trend Analytics**
  - Interactive Recharts visualizations for cold/hot pressure (`bar`), target pressure window bands, `ΔP` (`bar`), ambient/track temperature (`°C`), OLS temperature-pressure slope, and a built-in 6-session demo data generator.
  - **Regression diagnostics**: the ambient-temperature OLS fit now reports the coefficient of determination `R²` (`rSquared`) alongside the pressure-gain slope, and a separate `trackTempSlopeBarPerC` fit describes how `ΔP` responds to track temperature.
  - **Localized demo trend data**: the demo generator seeds localized track names, compounds, and notes for `zh-CN`, `en-US`, `ja-JP`, and `de-DE`, and skips re-seeding when a set already has at least two hot pit-in records.
  - **Preset-aware hit rate**: the target-window hit rate prefers the matched compound preset's `[hotMinBar, hotMaxBar]` window, falling back to `target ± 0.03 bar` when no preset matches.
  - **Trend CSV export** (`v0.8.0`): export the trend report from the trend analytics tab as a localized UTF-8 BOM CSV with one row per heat cycle, pressure in `bar` and temperature in `°C`, and formula-injection guards.
- **A4 Engineering Report Export (HTML/SVG & Print PDF)**
  - Live A4 print preview and standalone `.html` export containing 4-wheel KPI statistics, next-start cold pressure recommendations (with ambient temperature normalization), automated axle-asymmetry and O-M-I diagnostics, and two inline vector `<svg>` charts.
- **Multi-Language Support (`zh-CN`, `en-US`, `ja-JP`, `de-DE`)**
  - Built-in Simplified Chinese (`zh-CN`), English (`en-US`), Japanese (`ja-JP`), and German (`de-DE`) UI localization via the top-bar language switcher, persisted across `localStorage` and `workbench_state.json`.
  - Localized 36-column UTF-8 BOM `.csv` export headers and localized A4 HTML/SVG + Print PDF engineering reports.
  - Strict metrology enforcement across every locale: pressures are always rendered in **`bar`** (UI displays and steppers use `2` decimals, `±0.01 bar`; `P_atm` and CSV exports use `3` decimals, `0.001 bar`) and temperatures in **`°C`**.
- **Pitwall Keyboard Shortcuts** (`v0.7.0`, refined in `v0.8.0`)
  - Global shortcuts switch engineering tabs and trigger quick actions (open the telemetry log modal, copy the setup sheet, open the A4 report export), with an `F1` / `Shift+?` shortcut help overlay. Shortcuts pause while typing in inputs or while a modal is open; in those states only `F1` toggles the help overlay (`?` is left alone so it can be typed and no longer opens help over a modal).
- **Build-Size, Code-Splitting & Code-Health Optimizations** (`v0.7.0`–`v0.8.0`)
  - Vite/Rolldown splits heavy vendor dependencies (`recharts`, `lucide-react`) into separate chunks for smaller initial bundles and faster window startup.
  - The Rust release profile enables size-oriented optimization (`opt-level = "s"`, `lto = true`, `codegen-units = 1`, `strip = true`, `panic = "abort"`) to reduce the portable executable and installer size.
  - **Backend module split** (`v0.8.0`): the `db` and `analytics` modules are split into focused submodules with the public API unchanged, and the history log tab refactors and memoizes its subcomponents to keep large log sets responsive.

### Adding a New Language

Contributors can add an additional UI locale under `src/i18n/locales/`:

1. Add the new locale code to `LocaleCode` in `src/types/telemetry.ts`.
2. Create `src/i18n/locales/<locale>.ts` implementing `TranslationSchema` (from `src/i18n/types.ts`), preserving `bar` and `°C` units in all strings.
3. Register the new locale metadata (`LOCALE_OPTIONS`), translation dictionary (`TRANSLATIONS`), and `normalizeLocale` mapping in `src/i18n/index.ts`.
4. Add the locale variant to `AppLocale` (including CSV headers) in `src-tauri/src/common.rs`, and add corresponding localized labels/templates under `src-tauri/src/report/` (`i18n.rs`, `diagnostics.rs`, `svg.rs`, `html.rs`), then run `npm run typecheck`, `npm test`, and `cargo test`.

---

## Tech Stack

- **Backend:** Rust, Tauri v2 (`tauri`, `tauri-plugin-dialog`), `rusqlite` (bundled SQLite), `serde` / `serde_json`, `chrono`
- **Frontend:** React 19, TypeScript 7, Tailwind CSS v3.4, Recharts 3, Lucide Icons, Vite 8, Vitest 5

---

## Development & Build

### Prerequisites

- **Node.js** (22+, `>=22.22.2` required by dev dependencies such as `jsdom`) & **npm**
- **Rust** (`stable`, `x86_64-pc-windows-msvc` on Windows)
- **Visual Studio Build Tools** (MSVC C++ Build Tools & Windows 10 SDK on Windows)

### Commands

```bash
# Install frontend dependencies
npm install

# Run frontend TypeScript check, tests, and Vite production bundle
npm run typecheck
npm test
npm run build

# Launch desktop app in development mode
npm run tauri dev

# Build native release binary and installers
npm run tauri build

# Run Rust backend unit & integration tests
cd src-tauri && cargo test -- --nocapture
```

### Windows x64 Release Build

PitWall Pro ships as a Windows x64 desktop application. To build locally on Windows 11 x64:

1. Install **Node.js 22+**, the **Rust stable toolchain** (`x86_64-pc-windows-msvc`), and **Visual Studio Build Tools** with the MSVC C++ workload and Windows 10/11 SDK.
2. Run `npm install` from the repository root.
3. Optionally run the preflight checks: `npm run typecheck`, `npm test`, `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, and `cargo test --manifest-path src-tauri/Cargo.toml`.
4. Run `npm run tauri build` (or `npm run release` to build, tag, and publish through `scripts/release.ps1`).
5. Collect the generated assets:
   - NSIS installer: `src-tauri/target/release/bundle/nsis/PitWall Pro_<version>_x64-setup.exe`
   - MSI installer: `src-tauri/target/release/bundle/msi/PitWall Pro_<version>_x64_en-US.msi`
   - Portable executable: `src-tauri/target/release/pitwall-pro.exe` (published as `PitWall-Pro_<version>_x64-portable.exe`)
   - Checksums: `SHA256SUMS.txt` generated by the release script or CI workflow.

> The library target explicitly exports `pitwall_pro_export_anchor` to keep the `windows-gnu` cdylib export table small; do not remove it.

---

## Local Data Storage

PitWall Pro stores telemetry and workbench state in the platform application data directory (`com.pitwallpro.app`):

- **Windows:**
  - SQLite Database: `%APPDATA%\com.pitwallpro.app\pitwall_telemetry.db`
  - Workbench State: `%APPDATA%\com.pitwallpro.app\workbench_state.json`
  - Rotating Log: `%APPDATA%\com.pitwallpro.app\logs\pitwall.log` (rotates to `pitwall.log.1` at 2 MiB)
  - Pre-restore Backup: `%APPDATA%\com.pitwallpro.app\pitwall_telemetry.pre-restore.bak` (created automatically before each database restore)
  - Pre-migration Backup: `%APPDATA%\com.pitwallpro.app\pitwall_telemetry.pre-migrate.bak` (created automatically before upgrading an existing database to schema v2)

### Durability and Data Safety

- **Atomic writes**: `workbench_state.json`, CSV exports, HTML reports, preset JSON exports, and database backups are written to a uniquely named temporary file in the target directory (`create_new`), flushed with `sync_all`, and atomically renamed into place. Stale temporary files are removed on failure; on Windows, replacement retries briefly when another process holds the destination open.
- **Corrupt state backup**: if `workbench_state.json` contains invalid UTF-8, invalid JSON, a non-object root, or an incompatible schema, the original bytes (up to 10 MiB) are preserved as `workbench_state.json.corrupt` before the app falls back to defaults. Empty or whitespace-only files return defaults without creating a backup.
- **Backward-compatible state loading**: unknown or `null` keys are tolerated, missing fields fall back to defaults, legacy top-level `hotTempC` / `tempCompKFactor` values migrate to all four wheels, and out-of-range values are sanitized individually on load. Saves are validated and serialized through an in-process `state_lock`.
- **SQLite integrity**: the database runs with `journal_mode=WAL`, `foreign_keys=ON`, `synchronous=NORMAL`, `temp_store=MEMORY`, and a 5 s busy timeout. Multi-statement writes use `SAVEPOINT` transactions, and schema upgrades are versioned via `PRAGMA user_version` (current schema version `2`). Before upgrading an existing database to v2, the app writes a `VACUUM INTO` snapshot to `pitwall_telemetry.pre-migrate.bak`; startup also runs `PRAGMA quick_check` (result logged to `logs/pitwall.log`) and `PRAGMA optimize`.
- **CSV formula-injection protection**: exported text fields that begin with `=`, `@`, `+`, `-`, tab, or carriage return (including after leading spaces) are prefixed with a single quote so spreadsheet applications treat them as text. Plain signed decimal numbers such as `-5.5` or `+0.05` are preserved unchanged. CSV output is RFC 4180 quoted with a UTF-8 BOM and CRLF line endings.
- **Database backup**: the backup command executes `VACUUM INTO` into a temporary `.db` file and atomically renames it to the chosen path, producing a standalone, consistent snapshot even while the live database is in WAL mode.
- **Database restore safety**: restore validates the selected file's SQLite header, `PRAGMA integrity_check`, and required core tables before touching the live database, checkpoints WAL, snapshots the current database to `pitwall_telemetry.pre-restore.bak`, swaps connections under the database lock, and rolls back to the pre-restore snapshot if the replacement fails. Validation and failure messages follow the active UI locale (`zh-CN`, `en-US`, `ja-JP`, `de-DE`).
- **CSV log import**: imported files must be UTF-8 (optional BOM) 36-column log CSVs whose header matches one of the four locales; valid rows are inserted atomically inside a `SAVEPOINT`, duplicates are skipped, and malformed rows are reported (up to 20 error details) without aborting the batch. Import path, header, and row errors are returned in the active UI locale.
- **File logging**: startup errors and corrupt-state warnings are appended to `logs/pitwall.log` with local timestamps and severity levels; when the log exceeds 2 MiB it is rotated to `pitwall.log.1` (keeping one backup).

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for module responsibilities, the complete IPC command list, and the SQLite schema.

---

## Release Automation

PitWall Pro supports both local one-command releases and automated GitHub Actions release builds:

### Local Release (`scripts/release.ps1`)

```bash
# Run a release (defaults to the version in package.json)
npm run release

# Pass flags directly to scripts/release.ps1
npm run release -- -Version 0.5.2 -DryRun
```

Available flags for `scripts/release.ps1` (compatible with both Windows PowerShell 5.1 and PowerShell 7):

- `-Version <semver>`: Target version (`0.1.0` or `v0.1.0`; defaults to `package.json` `version`). Automatically syncs `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`, refreshes `Cargo.lock`, and commits `chore(release): bump version to v<version>` when changed.
- `-NotesFile <path>`: Optional Markdown file for custom release notes (defaults to GitHub auto-generated notes plus asset summary).
- `-SkipBuild`: Reuse existing binaries under `src-tauri/target/release/`.
- `-SkipTests`: Skip preflight `cargo test`, `cargo clippy --all-targets -- -D warnings`, `npm run typecheck`, and `npm test`.
- `-Draft`: Create the GitHub Release as a draft.
- `-Prerelease`: Mark the GitHub Release as a prerelease.
- `-DryRun`: Validate prerequisites, manifest versions, and asset paths without mutating git, files, tags, or GitHub Releases.

Each release publishes `PitWall Pro_<version>_x64-setup.exe`, `PitWall Pro_<version>_x64_en-US.msi`, `PitWall-Pro_<version>_x64-portable.exe`, and `SHA256SUMS.txt`.

### CI Release Workflow (`.github/workflows/release.yml`)

Pushing any version tag matching `v*.*.*` (or triggering **Actions -> Release -> Run workflow**) automatically verifies manifest and tag version consistency across all five version fields, runs `npm run typecheck`, `npm test`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, and `npm run tauri build` on `windows-latest`, generates `SHA256SUMS.txt`, and publishes all Windows x64 assets to GitHub Releases.

---

## Version History

See [`CHANGELOG.md`](CHANGELOG.md) for the full release history and the current unreleased changes.
