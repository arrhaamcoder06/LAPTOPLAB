# Security Policy

- **Project:** LaptopLab
- **Maintainer:** `arrhaamcoder_06`
- **Repository:** `https://github.com/arrhaamcoder06/LAPTOPLAB`

---

## Reporting a Vulnerability

If you discover a potential security vulnerability in the LaptopLab desktop application, FastAPI backend, web dashboard, or packaging configuration, please do **not** publish vulnerability specifics or exploit payloads in public GitHub issues.

Use **GitHub private vulnerability reporting** (Security Advisories at `https://github.com/arrhaamcoder06/LAPTOPLAB/security` if enabled). If private vulnerability reporting is unavailable, open a minimal inquiry asking only for a private reporting channel without sharing vulnerability details, affected paths, or reproduction steps publicly.

When submitting a report through a private channel, helpful details include:

- Affected component (`desktop app`, `backend API`, `frontend dashboard`, or `official website`).
- LaptopLab version or commit hash.
- Clear reproduction steps or affected endpoint/file path.
- Expected impact (e.g., local bypass, XSS, data exposure, dependency issue).

Please avoid testing denial-of-service loads, brute-force traffic, or destructive mutations against live hosted endpoints (`https://laptoplab.onrender.com`, `https://laptoplab.arrhaamjain.workers.dev/`, `https://laptoplab-8m7.pages.dev/`).

---

## Security Design & Architecture Notes

### Electron Desktop Application
- `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` are enabled on the renderer `BrowserWindow`.
- A strict Content Security Policy (CSP) restricts scripts to `'self'`.
- The bundled FastAPI backend binds only to loopback `127.0.0.1` on a dynamically selected port.
- Electron generates a fresh random per-launch secret (`LAPTOPLAB_LOCAL_TOKEN`) in main-process memory and attaches it via `session.webRequest.onBeforeSendHeaders` (`X-LaptopLab-Token`) only to requests targeting the spawned `127.0.0.1` backend port.
- The token is never written to disk, logs, URLs, or `window.laptoplabDesktop`.
- `--smoke-test` behavior is disabled when running packaged builds (`app.isPackaged`).

### Hosted Backend API (`APP_ENV=production`)
- CORS origin allowlists (`CORS_ORIGINS`) define which browser origins compliant web browsers allow to read cross-origin API responses (CORS is a browser response-sharing policy rather than authentication or a general server-side request-blocking mechanism).
- Proxy-aware rate limiting (`X-Forwarded-For`) limits diagnostic sweeps, PDF generation, and write requests.
- Unauthenticated destructive `DELETE` operations on shared public catalog and test history endpoints (`/api/laptops/{id}`, `/api/history/{id}`, `/api/history`) are blocked with `403 Forbidden` when deployed publicly without local desktop mode.

---

## Scope Boundaries & Non-Guarantees

- **Unsigned Installer Binary:** Windows v1.0.0 builds (`LaptopLab-Setup.exe`) are not signed with an Authenticode code-signing certificate. Always verify the official release SHA-256 checksum before installing or launching downloaded binaries.
- **No User Accounts in v1.0.0:** LaptopLab v1.0.0 intentionally ships without user accounts or multi-tenant authentication for public web history/catalog writes. Shared public write endpoints should not be treated as private user storage.
- **Local Subprocess Sensor Queries:** Optional temperature probing inspects local OS interfaces (Windows CIM/WMI, NVIDIA `nvidia-smi` if present, or loopback LibreHardwareMonitor HTTP on `127.0.0.1:8085`) without modifying BIOS settings or installing kernel drivers.
- **Best-Effort Software:** LaptopLab is an independent software project (`arrhaamcoder_06`) provided with no external security certifications, compliance attestations, or commercial warranties.
