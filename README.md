# PROJECT_LAPTOPLAB

**LAPTOPLAB** is a gaming-inspired laptop diagnostics, browser benchmarking, catalog comparison, and PDF health reporting web application built with **HTML/CSS/Vanilla JavaScript** on the frontend, **Python FastAPI** on the backend, and **SQLite** (via SQLAlchemy) for persistence.

---

## Features

- **Gaming Command Center UI & Universal RGB Engine**:
  - Dark graphite aesthetic with responsive desktop sidebar and mobile off-canvas drawer.
  - Continuous browser-based animated RGB lighting (`Rainbow`, `Cyberpunk`, `Fire`, `Ice`, `Static`) with speed, brightness, and enable/disable controls persisted in `localStorage`.
- **Live Hardware, Display & Network Diagnostics**:
  - Host OS, hostname, architecture, uptime, processor model, core counts, live CPU utilization & clock frequency, RAM/swap usage, mounted disk capacity/free space, battery charge/AC state, and GPU adapter identification via `psutil` and OS APIs.
  - Browser-based display diagnostics (resolution, viewport, DPI scaling, color depth, gamut, HDR, and `requestAnimationFrame` refresh-rate estimate).
  - Network adapter inspection, DNS lookup latency, and TCP RTT probes (`1.1.1.1:443`, `8.8.8.8:53`).
  - Honest reporting: unsupported or restricted hardware sensors are explicitly marked `Unavailable` and never fabricated.
- **Browser Benchmark Laboratory**:
  - Repeatable JavaScript CPU compute workload (`ops/s`, `rAF` FPS, live visualizer) with configurable duration (`2s–10s`) and immediate Stop control.
  - Bounded JavaScript `TypedArray` memory throughput test (`16–64 MB` strict safety cap) with immediate memory release and clear browser-runtime labeling.
  - JSON export and persistent SQLite run history.
- **Laptop Database & Side-by-Side Comparison Engine**:
  - SQLite-backed catalog (`GET /api/laptops`, `GET /api/laptops/{id}`, `POST /api/laptops`, `DELETE /api/laptops/{id}`) pre-seeded with clearly labeled `Sample / Demo` records.
  - Search and filtering by keyword, brand, CPU, GPU, and price range.
  - Side-by-side comparison matrix highlighting differing specifications and transparent numeric indicators (e.g., Highest RAM, Highest Hz, Lowest Price).
- **PDF Health Reports & Unified Test History**:
  - Generates downloadable dark-themed gaming PDF Health Reports (`fpdf2`) containing system, CPU, RAM, storage, battery, GPU, display, network, and benchmark results with timestamp and explicit `Unavailable` callouts.
  - Unified SQLite `test_history` store with category filtering, detail inspection, individual delete, and two-step confirmed clear history.

---

## Technology Stack

- **Frontend**: HTML5, CSS3 (`@property`, CSS Grid/Flexbox, custom properties), Vanilla JavaScript (ES6+), Canvas/SVG.
- **Backend**: Python 3.8+, FastAPI, Uvicorn, SQLAlchemy, Pydantic, `psutil`, `fpdf2`, `python-dotenv`.
- **Database**: SQLite (default locally; configurable via `DATABASE_URL`).
- **Testing**: `pytest` + `httpx` / FastAPI `TestClient`.

---

## Local Installation & Running

### 1. Clone and Activate Virtual Environment

Windows PowerShell:
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

macOS / Linux:
```bash
python3 -m venv .venv
source .venv/bin/activate
```

### 2. Install Dependencies

```powershell
pip install -r backend/requirements.txt
```
*(Or from project root: `pip install -r requirements.txt`.)*

### 3. Configure Environment Variables (Optional Locally)

Copy `.env.example` to `.env` and adjust if needed:
```powershell
Copy-Item .env.example .env
```

### 4. Start the Backend (Development)

```powershell
uvicorn app.main:app --app-dir backend --reload
```

### 5. Start the Frontend (Local Static Server)

```powershell
python -m http.server 5500 --directory frontend --bind 127.0.0.1
```

Open `http://127.0.0.1:5500` in your browser.

### 6. Run Tests

```powershell
pytest -v
```

---

## API Documentation

When the backend is running:
- **Swagger UI**: `http://127.0.0.1:8000/docs`
- **ReDoc**: `http://127.0.0.1:8000/redoc`
- **OpenAPI JSON**: `http://127.0.0.1:8000/openapi.json`

### Implemented Endpoints

- `GET /` — API metadata & docs link
- `GET /health` — Service & SQLite database connectivity check
- `GET /api/diagnostics/system` — Full host OS, CPU, RAM, disk, battery, GPU, and `unavailable_metrics`
- `GET /api/diagnostics/cpu` — Processor model, core counts, usage %, frequency
- `GET /api/diagnostics/memory` — Physical RAM and swap usage
- `GET /api/diagnostics/disks` — Storage partitions & free space
- `GET /api/diagnostics/battery` — Battery percentage & AC state
- `GET /api/diagnostics/gpu` — GPU adapter identification
- `GET /api/diagnostics/network` — Interfaces, DNS lookup latency, TCP RTT probes
- `GET /api/laptops` — List/search/filter laptops (`search`, `brand`, `cpu`, `gpu`, `min_price`, `max_price`)
- `GET /api/laptops/{id}` — Get laptop details
- `POST /api/laptops` — Create laptop record
- `DELETE /api/laptops/{id}` — Delete laptop record
- `GET /api/history` — List unified test history (`category`, `limit`)
- `GET /api/history/{id}` — Get history entry details
- `POST /api/history` — Save diagnostic snapshot or benchmark result
- `DELETE /api/history/{id}` — Delete a history entry
- `DELETE /api/history` — Clear all history (or by `category`)
- `POST /api/reports/pdf` — Generate & download PDF Health Report (accepts optional browser display/benchmark payload)
- `GET /api/reports/pdf` — Generate & download PDF Health Report from live backend telemetry

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `APP_ENV` | `development` | `development` or `production` |
| `DATABASE_URL` | `sqlite:///./laptoplab.db` | SQLAlchemy DB URI. In production, point to a persistent disk or managed DB. |
| `CORS_ORIGINS` | Local dev origins in dev; empty in prod | Comma-separated allowed frontend origins (e.g., `https://laptoplab-web.onrender.com`). |
| `SEED_SAMPLE_LAPTOPS` | `true` | Seeds demo laptops when `laptops` table is empty. |

---

## Production Deployment Guide (Render + Static Hosting)

> **Important**: Never store persistent production SQLite files on an ephemeral container filesystem, as redeploys and restarts will wipe it. Always attach a persistent disk (e.g. Render Disk at `/var/data`) or use a managed PostgreSQL database (adding `psycopg2-binary` to `backend/requirements.txt`).

### Option A: Deploy with Render Blueprint (`render.yaml`)

1. Push the repository to GitHub/GitLab.
2. In the Render Dashboard, choose **New + -> Blueprint** and connect the repository. Render reads [`render.yaml`](render.yaml):
   - **`laptoplab-api` (Python Web Service)**:
     - Build Command: `pip install -r backend/requirements.txt`
     - Start Command (no `--reload`): `uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT`
     - Health Check Path: `/health`
     - Persistent Disk mounted at `/var/data` with `DATABASE_URL=sqlite:////var/data/laptoplab.db`
   - **`laptoplab-web` (Static Site)**:
     - Publish directory: `./frontend`
3. Once `laptoplab-web` is assigned its live URL (e.g., `https://laptoplab-web.onrender.com`), set `CORS_ORIGINS=https://laptoplab-web.onrender.com` on the `laptoplab-api` service in Render.
4. Connect the deployed frontend to the deployed backend using any of:
   - Setting `<meta name="laptoplab-api-url" content="https://laptoplab-api.onrender.com">` in `frontend/index.html`, OR
   - Opening the site with `?api=https://laptoplab-api.onrender.com`, OR
   - Entering the backend URL in **Settings -> Backend Connection Settings**.

### Production Start Command (Self-Hosted)

```bash
uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000
```

---

## Known Limitations

- **OS Sensors**: On Windows without kernel sensor drivers (or `nvidia-smi` for NVIDIA GPUs), CPU package temperature, GPU core temperature/utilization, fan RPM, NVMe SMART wear, and battery cycle count are unavailable and displayed as `Unavailable`.
- **Browser Benchmarks**: CPU (`ops/s`) and RAM (`MB/s`) benchmarks run in JavaScript inside the browser tab; they measure browser runtime performance rather than native C++/GPU/physical RAM hardware bandwidth.
- **Browser-Only RGB**: RGB lighting affects the web dashboard UI only and does not control physical laptop keyboard LEDs or Aura Sync hardware.
- **Host vs Client Diagnostics**: When deployed on a remote cloud server (such as Render), backend `/api/diagnostics/*` endpoints inspect the **hosting server** hardware, not the visitor's local laptop (browsers restrict direct OS hardware access for security).
- **Sample Catalog Data**: Pre-seeded laptops are clearly tagged `Sample / Demo` and represent approximate demo specs rather than verified retail pricing or live benchmarks.
- **Authentication**: User login / Google OAuth is intentionally not implemented in this MVP release.
