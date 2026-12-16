# PROJECT_LAPTOPLAB

**LAPTOPLAB** is an independent Windows desktop hardware intelligence, system diagnostics, browser benchmarking, laptop comparison, and PDF health reporting suite built by **`arrhaamcoder_06`**.

It pairs a native-feeling **Electron Windows Desktop Application** (with a PyInstaller-bundled local FastAPI backend and SQLite storage) alongside a hosted **Web Dashboard** and **Official Website**.

---

## Live Links & Release Status

- **Official Website:** [https://laptoplab-8m7.pages.dev/](https://laptoplab-8m7.pages.dev/) *(Windows installer download is currently marked `Coming Soon` pending final clean-machine verification and GitHub Release publication)*
- **Live Web Dashboard:** [https://laptoplab.arrhaamjain.workers.dev/](https://laptoplab.arrhaamjain.workers.dev/)
- **Hosted API Health Check:** [https://laptoplab.onrender.com/health](https://laptoplab.onrender.com/health)
- **GitHub Repository:** [https://github.com/arrhaamcoder06/LAPTOPLAB](https://github.com/arrhaamcoder06/LAPTOPLAB)

> **Desktop App vs Web Dashboard Telemetry:** Running the **LaptopLab Windows Desktop App** reads actual hardware telemetry directly from your local Windows computer (`127.0.0.1`). Viewing the **Web Dashboard** in a standard browser queries the remote Render backend for backend diagnostics while clearly separating **Visitor Device Telemetry** using privacy-capped browser APIs (for example `navigator.deviceMemory` is capped by browsers and shown as `Browser Estimate`, never replaced with server RAM).

---

## Features

- **Windows Desktop Hardware Diagnostics (Local Mode):**
  - Detects host OS, hostname, architecture, uptime, processor model, core counts, CPU utilization & frequency, installed RAM/swap, mounted disk volumes & free space, battery percentage/AC status, GPU adapter identification, and supported CPU/GPU temperature readings.
  - Honest reporting: sensors or metrics blocked by hardware/drivers/permissions are explicitly displayed as `Unavailable` and never fabricated.
- **Gaming Command Center UI & Animated RGB Engine:**
  - Dark graphite aesthetic with responsive desktop sidebar and mobile navigation.
  - Continuous browser-based animated RGB modes (`Rainbow`, `Cyberpunk`, `Fire`, `Ice`, `Static`) with speed, brightness, enable/disable toggle, `localStorage` persistence, and `prefers-reduced-motion` support.
- **Display & Network Diagnostics:**
  - Screen resolution, viewport dimensions, DPI pixel ratio, color depth, gamut, HDR, and refresh-rate estimation.
  - Network adapter listing, DNS lookup latency, TCP RTT latency probes (`1.1.1.1:443`, `8.8.8.8:53`), and live latency trend chart.
- **Browser Benchmark Laboratory:**
  - Repeatable JavaScript CPU compute benchmark (`ops/s`, `rAF` FPS, configurable duration, start/stop controls).
  - Bounded `TypedArray` memory throughput test (capped at 64 MB) clearly labeled as browser memory performance rather than native physical RAM bandwidth.
  - JSON export and persistent SQLite test history.
- **Laptop Database & Side-by-Side Comparison:**
  - SQLite-backed catalog (`GET /api/laptops`, `GET /api/laptops/{id}`, `POST /api/laptops`, `DELETE /api/laptops/{id}`) pre-seeded with clearly marked `Sample / Demo` records.
  - Keyword & attribute filtering (`search`, `brand`, `cpu`, `gpu`, `max_price`) and multi-laptop comparison highlighting differing specs.
- **PDF Health Reports & Unified Test History:**
  - Generates downloadable PDF Health Reports (`fpdf2`) bundling verified host telemetry, visitor/browser probes, diagnostics, benchmark results, generation timestamp, and explicit `Unavailable` fields.
  - Persists history entries in SQLite (`%APPDATA%\laptoplab\laptoplab.db` on Windows desktop).
- **Desktop & Public API Security Controls:**
  - Desktop launches bind exclusively to `127.0.0.1` and enforce a per-launch random `X-LaptopLab-Token` header invisible to renderer scripts.
  - Public hosted mode (`APP_ENV=production`) applies proxy-aware IP rate limiting and blocks unauthenticated public `DELETE` mutations.

---

## Technology Stack

- **Desktop Shell:** Electron 35 + Electron Builder (Windows x64 NSIS installer)
- **Frontend:** HTML5, CSS3 (`@property`, CSS Grid/Flexbox, custom properties), Vanilla JavaScript (ES6+), Canvas/SVG
- **Backend:** Python 3.8+, FastAPI, Uvicorn, SQLAlchemy, Pydantic, `psutil`, `fpdf2`, `python-dotenv`, PyInstaller
- **Database:** SQLite (`%APPDATA%\laptoplab\laptoplab.db` in Windows desktop; configurable via `DATABASE_URL`)
- **Testing:** `pytest` + `httpx` / FastAPI `TestClient`, Electron smoke tests, `node --check`

---

## Documentation Index

- [`RELEASE_NOTES.md`](RELEASE_NOTES.md) — LaptopLab v1.0.0 overview, improvements, SHA-256 verification, and known limitations.
- [`INSTALLATION.md`](INSTALLATION.md) — Windows 10/11 desktop installation, SmartScreen notice, troubleshooting, and uninstallation.
- [`SECURITY.md`](SECURITY.md) — Security reporting guidance, desktop token architecture, public protections, and scope boundaries.

---

## Developer Setup & Packaging (Local Development)

### 1. Create and Activate Python Virtual Environment

Windows PowerShell:
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
```

### 2. Run Backend & Frontend Separately (Web Development)

```powershell
# Terminal 1 — FastAPI backend
uvicorn app.main:app --app-dir backend --reload

# Terminal 2 — Static dashboard
python -m http.server 5500 --directory frontend --bind 127.0.0.1
```

### 3. Run Electron Desktop App (Development)

```powershell
npm install
npm run dev
```

### 4. Build Bundled Windows Desktop Installer (`dist\LaptopLab-Setup.exe`)

```powershell
npm run build:backend
npm run build:win
```

### 5. Run Automated Tests

```powershell
.\.venv\Scripts\pytest.exe -v
.\.venv\Scripts\python.exe -m compileall -q backend tests
node --check frontend/js/app.js
node --check electron/main.js
node --check electron/preload.js
node --check official-website/js/main.js
```

---

## API Documentation

When running locally (default dev URL `http://127.0.0.1:8000` or dynamic desktop loopback port):
- **Swagger UI:** `/docs`
- **ReDoc:** `/redoc`
- **OpenAPI JSON:** `/openapi.json`

Main routes:
- `GET /` & `GET /health`
- `GET /api/diagnostics/system`, `/cpu`, `/memory`, `/disks`, `/battery`, `/gpu`, `/network`, `/temperatures`
- `GET /api/laptops`, `GET /api/laptops/{id}`, `POST /api/laptops`, `DELETE /api/laptops/{id}` *(public hosted `DELETE` blocked)*
- `GET /api/history`, `GET /api/history/{id}`, `POST /api/history`, `DELETE /api/history/{id}`, `DELETE /api/history` *(public hosted `DELETE` blocked)*
- `POST /api/reports/pdf` & `GET /api/reports/pdf`

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `APP_ENV` | `development` | `development` or `production` |
| `DATABASE_URL` | `sqlite:///./laptoplab.db` | SQLAlchemy DB URI (desktop stores in `%APPDATA%\laptoplab\laptoplab.db`; production requires persistent disk/managed DB) |
| `CORS_ORIGINS` | Dev origins in dev; `https://laptoplab.arrhaamjain.workers.dev` in prod | Comma-separated allowed origins (or `null,file://` in Electron) |
| `SEED_SAMPLE_LAPTOPS` | `true` | Seeds demo laptops when `laptops` table is empty |
| `LAPTOPLAB_DESKTOP` | unset | Set to `1` by Electron desktop host |
| `LAPTOPLAB_LOCAL_TOKEN` | unset | Per-launch secret token injected automatically by Electron desktop host |

---

## Known Limitations

- **NSIS Installer Clean-Machine Test & Signing:** `dist\LaptopLab-Setup.exe` does not have an Authenticode code-signing certificate (SmartScreen prompts may appear) and awaits final interactive installation verification on a separate clean Windows 10/11 VM.
- **Sensor Availability:** Temperature and vendor telemetry availability varies by laptop model, OS permissions, and driver exposure (`Unavailable` shown otherwise).
- **Browser Benchmarks & RGB:** Benchmarks measure JavaScript execution speed/throughput in the browser engine; RGB effects style only the LaptopLab UI.
- **Sample Catalog & Auth:** Pre-seeded catalog records are `Sample / Demo` data; user login/accounts are intentionally omitted in v1.0.0.
