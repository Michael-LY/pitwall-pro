# PitWall Pro

**PitWall Pro** is a desktop racing cold/hot tyre pressure engineering dashboard and telemetry management application built with **Rust + Tauri v2 + React + TypeScript + SQLite**.

> **Metrology Standard:** All pressure calculations, logs, charts, and reports operate strictly in **bar** (2 decimal places, `±0.01 bar` steppers) and temperatures in **°C**, with dynamic local atmospheric pressure compensation (`P_atm` in `bar`).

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

---

## Tech Stack

- **Backend:** Rust, Tauri v2 (`tauri`, `tauri-plugin-dialog`), `rusqlite` (bundled SQLite), `serde` / `serde_json`
- **Frontend:** React 18, TypeScript, Tailwind CSS v3.4, Recharts, Lucide Icons, Vite

---

## Development & Build

### Prerequisites

- **Node.js** (18+) & **npm**
- **Rust** (`stable`, `x86_64-pc-windows-msvc` on Windows)
- **Visual Studio Build Tools** (MSVC C++ Build Tools & Windows 10 SDK on Windows)

### Commands

```bash
# Install frontend dependencies
npm install

# Run frontend TypeScript check and Vite production bundle
npm run typecheck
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
