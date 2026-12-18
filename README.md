# PitWall Pro

**PitWall Pro** is a desktop racing cold/hot tyre pressure engineering dashboard and telemetry management application built with **Rust + Tauri v2 + React + TypeScript + SQLite**.

> **Metrology Standard:** All pressure calculations, logs, charts, and reports operate strictly in **bar** (UI displays and steppers use 2 decimal places, `±0.01 bar`; `P_atm` and CSV exports preserve 3 decimal places, `0.001 bar`) and temperatures in **°C**, with dynamic local atmospheric pressure compensation (`P_atm` in `bar`).

---

## Key Features

- **4-Wheel Ideal Gas Calculator (`HotToCold` / `ColdToHot`)**
  - Interactive top-down race car chassis diagram (`FL`, `FR`, `RL`, `RR`) with single-corner, axle-symmetric, and 4-wheel sync controls.
  - Dynamic atmospheric pressure (`P_atm` bar) support (e.g., sea level `1.013 bar`, `1000 m` `0.899 bar`, `2000 m` `0.795 bar`, or custom `±0.001 bar`).
  - Automatic safety alerts (`TempInversion`, `LowPressureRisk < 0.40 bar`, `HighPressureRisk > 3.50 bar`).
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
- **SQLite Telemetry Database & UTF-8 BOM CSV Export**
  - Persistent measurement logs (`COLD_SET`, `HOT_PIT_IN`, `POST_BLEED`), tyre set heat-cycle ledgers, multi-field filtering, one-click backfill into the workbench, and Excel-compatible UTF-8 BOM `.csv` export.
- **Multi-Session Trend Analytics**
  - Interactive Recharts visualizations for cold/hot pressure (`bar`), target pressure window bands, `ΔP` (`bar`), ambient/track temperature (`°C`), OLS temperature-pressure slope, and a built-in 6-session demo data generator.
- **A4 Engineering Report Export (HTML/SVG & Print PDF)**
  - Live A4 print preview and standalone `.html` export containing 4-wheel KPI statistics, next-start cold pressure recommendations (with ambient temperature normalization), automated axle-asymmetry and O-M-I diagnostics, and two inline vector `<svg>` charts.
- **Multi-Language Support (`zh-CN`, `en-US`, `ja-JP`, `de-DE`)**
  - Built-in Simplified Chinese (`zh-CN`), English (`en-US`), Japanese (`ja-JP`), and German (`de-DE`) UI localization via the top-bar language switcher, persisted across `localStorage` and `workbench_state.json`.
  - Localized 36-column UTF-8 BOM `.csv` export headers and localized A4 HTML/SVG + Print PDF engineering reports.
  - Strict metrology enforcement across every locale: pressures are always rendered in **`bar`** (UI displays and steppers use `2` decimals, `±0.01 bar`; `P_atm` and CSV exports use `3` decimals, `0.001 bar`) and temperatures in **`°C`** (never `psi` or `°F`).

### Adding a New Language

Contributors can add an additional UI locale under `src/i18n/locales/`:

1. Add the new locale code to `LocaleCode` in `src/types/telemetry.ts`.
2. Create `src/i18n/locales/<locale>.ts` implementing `TranslationSchema` (from `src/i18n/types.ts`), preserving `bar` and `°C` units in all strings.
3. Register the new locale metadata (`LOCALE_OPTIONS`), translation dictionary (`TRANSLATIONS`), and `normalizeLocale` mapping in `src/i18n/index.ts`.
4. Add corresponding localized CSV headers (`src-tauri/src/db.rs`) and A4 report templates (`src-tauri/src/report.rs`), then run `npm run typecheck`, `npm test`, and `cargo test`.

---

## Tech Stack

- **Backend:** Rust, Tauri v2 (`tauri`, `tauri-plugin-dialog`), `rusqlite` (bundled SQLite), `serde` / `serde_json`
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

---

## Local Data Storage

PitWall Pro stores telemetry and workbench state in the platform application data directory (`com.pitwallpro.app`):

- **Windows:**
  - SQLite Database: `%APPDATA%\com.pitwallpro.app\pitwall_telemetry.db`
  - Workbench State: `%APPDATA%\com.pitwallpro.app\workbench_state.json`

---

## Release Automation

PitWall Pro supports both local one-command releases and automated GitHub Actions release builds:

### Local Release (`scripts/release.ps1`)

```bash
# Run a release (defaults to the version in package.json)
npm run release

# Pass flags directly to scripts/release.ps1
npm run release -- -Version 0.2.0 -DryRun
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

Pushing any version tag matching `v*.*.*` (or triggering **Actions -> Release -> Run workflow**) automatically verifies manifest and tag version consistency, runs `npm run typecheck`, `npm test`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, and `npm run tauri build` on `windows-latest`, generates `SHA256SUMS.txt`, and publishes all Windows x64 assets to GitHub Releases.
