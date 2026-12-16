# LaptopLab v1.0.0 — Release Notes

- **Author:** `arrhaamcoder_06`
- **Target Platform:** Windows 10 / Windows 11 (64-bit / x64)
- **Installer Artifact:** `LaptopLab-Setup.exe` (Windows NSIS installer, `106,404,550` bytes)
- **SHA-256 (`LaptopLab-Setup.exe`):** `8A3CD86A6F870B2C69B1A4B5ECD603CBF9EA95C1D1C8402F0FBAC9F8BCCC177A`

---

## Overview

LaptopLab v1.0.0 is the first desktop release candidate of **LaptopLab**, bringing together local Windows hardware diagnostics, repeatable browser-runtime CPU and memory benchmarks, a filterable laptop catalog with side-by-side specification comparisons, and downloadable PDF Health Reports in an Electron + local FastAPI application.

---

## Main Capabilities

- **Local Windows Hardware Intelligence (`127.0.0.1`):**
  - Detects host Windows OS version, hostname, architecture, processor model, logical/physical core counts, CPU utilization and frequency, installed RAM and swap usage, storage partitions and free capacity, battery charge/AC status, GPU adapter identification, and supported temperature telemetry.
  - Strictly distinguishes **local Windows desktop telemetry** (reported from your machine by the local desktop backend) from **web dashboard visitor probes** (`https://laptoplab.arrhaamjain.workers.dev/` inspects browser-exposed properties such as capped `navigator.deviceMemory` estimates rather than server hardware).
  - Clearly reports unavailable metrics and restricted hardware sensors as `Unavailable` instead of fabricating values.
- **Diagnostics Dashboard & Command Center UI:**
  - Responsive overview dashboard, Hardware Diagnostics view, API latency SVG trend chart, system readiness indicator, and customizable browser-based RGB visual modes (`Rainbow`, `Cyberpunk`, `Fire`, `Ice`, `Static`) saved in `localStorage`.
  - Network adapter inspection, DNS lookup latency, and TCP RTT probes (`1.1.1.1:443`, `8.8.8.8:53`).
  - Display diagnostics (screen resolution, viewport, DPI scale, color depth, gamut, HDR, and refresh-rate estimate).
- **Benchmark Laboratory:**
  - Repeatable JavaScript CPU compute benchmark (`ops/s`, live progress, configurable duration, stop control).
  - Bounded `TypedArray` memory throughput test (capped at 64 MB) clearly labeled as browser-runtime memory throughput rather than native hardware RAM bandwidth.
  - Exportable JSON results and saved benchmark run history.
- **Laptop Catalog & Side-by-Side Comparison:**
  - Local SQLite-backed laptop catalog pre-seeded with clearly labeled `Sample / Demo` records.
  - Filter by keyword, brand, CPU, GPU, and maximum price.
  - Select two or more laptops to inspect specification differences side by side.
- **PDF Health Reports & Unified Test History:**
  - Generates downloadable PDF Health Reports (`fpdf2`) containing verified host specs, visitor/browser telemetry, diagnostics, and recent benchmark results with timestamps and explicit `Unavailable` markers.
  - Persists diagnostic snapshots and report/benchmark history in SQLite (`%APPDATA%\laptoplab\laptoplab.db`).

---

## Important Improvements Included in v1.0.0

- **Desktop Packaging & Local Lifecycle:** Electron launches the PyInstaller-bundled FastAPI backend bound exclusively to `127.0.0.1` on a free ephemeral port, polls `/health` before surfacing desktop API state, stores persistent SQLite data outside the application install directory, and terminates child backend processes on exit.
- **Security Hardening:**
  - Per-launch random `X-LaptopLab-Token` header authentication enforced on local desktop `/api/*` endpoints, injected cleanly in Electron's main process (`session.webRequest.onBeforeSendHeaders`) without exposing raw tokens to renderer globals or logs.
  - Restricted local desktop CORS (`null,file://`).
  - IP-aware rate limiting (`X-Forwarded-For` support behind Render) and protection blocking destructive public `DELETE` mutations on `/api/laptops/*` and `/api/history/*` when running as the public hosted API (`APP_ENV=production` without `LAPTOPLAB_DESKTOP=1`).
- **Temperature Telemetry Optimization:** Shared sensor sweeps and short-lived caching avoid redundant PowerShell/CIM subprocess calls and LibreHardwareMonitor HTTP queries.
- **Visitor Telemetry PDF Parity:** Consistent normalization for both snake_case and camelCase visitor-device fields in PDF generation.

---

## Known Limitations

- **Unverified Clean-VM Interactive Setup:** While the unpacked application (`LaptopLab.exe`), bundled backend (`laptoplab-backend.exe`), database creation, security checks, and clean exit have been verified on a Windows 10 host, the interactive `LaptopLab-Setup.exe` NSIS wizard has **not yet been tested end-to-end on a separate clean Windows 10/11 VM**.
- **Unsigned Windows Installer:** `LaptopLab-Setup.exe` does **not** include an Authenticode code-signing certificate; Windows Defender SmartScreen warnings may appear until verified manually by the user.
- **Hardware & Sensor Scope:** Not every laptop model or OEM firmware exposes CPU/GPU temperatures, fan RPM, NVMe SMART wear, or battery cycle counts to user-space Windows APIs (`CIM`, `nvidia-smi`, or optional local LibreHardwareMonitor HTTP). Unsupported sensors remain `Unavailable`.
- **Browser Benchmarks vs Native Suites:** Benchmarks execute in Chromium/V8 JavaScript and reflect browser runtime performance rather than native C++/OpenCL/NVMe hardware suites.
- **Browser-Only RGB Lighting:** RGB lighting styles only the LaptopLab interface and does not control physical laptop keyboard LEDs or vendor Aura Sync hardware.
- **Public Download Button Disabled:** The official website download CTA (`https://laptoplab-8m7.pages.dev/`) remains disabled (`Coming Soon`) until clean-machine installer verification and GitHub Release publication are approved.
- **No User Authentication / Accounts:** User accounts and cloud sync are not included in v1.0.0.

---

## Installation Notes

See [`INSTALLATION.md`](INSTALLATION.md) for Windows 10/11 x64 requirements, SHA-256 verification steps, SmartScreen notes, local data storage location (`%APPDATA%\laptoplab\`), and uninstallation instructions.
