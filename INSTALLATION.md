# LaptopLab Installation Guide (Windows Desktop v1.0.0)

- **Maintainer:** `arrhaamcoder_06`
- **Supported OS:** Windows 10 / Windows 11 (64-bit / x64)
- **Package:** `LaptopLab-Setup.exe` (NSIS installer, installs the x64 Electron desktop shell and bundled x64 Python backend)

---

## System Requirements

- **Operating System:** Windows 10 or Windows 11 (64-bit x64)
- **Memory (RAM):** 4 GB minimum (8 GB recommended)
- **Disk Space:** ~400 MB free space (installed binaries plus user SQLite data under `%APPDATA%\laptoplab`)
- **Python / Node.js Required?** No — the desktop installer bundles the runtime dependencies required for Windows execution.
- **Network:** Core hardware diagnostics work offline; internet connectivity is used only for optional network latency probes (`1.1.1.1:443`, `8.8.8.8:53`).

---

## Verify Checksum Before Installing (Recommended)

Once you obtain `LaptopLab-Setup.exe`, verify its SHA-256 checksum in Windows PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 .\LaptopLab-Setup.exe
```

Compare the output hash against the v1.0.0 release checksum:

```text
8A3CD86A6F870B2C69B1A4B5ECD603CBF9EA95C1D1C8402F0FBAC9F8BCCC177A
```

Do not run the installer if the hash does not match.

---

## Installing LaptopLab on Windows

1. Double-click `LaptopLab-Setup.exe`.
2. **Windows SmartScreen Notice:** Because `LaptopLab-Setup.exe` is an independent software release without an Authenticode code-signing certificate, Windows Defender SmartScreen may display *"Windows protected your PC"*.
   - Confirm the file's SHA-256 hash matches the release checksum above before proceeding.
   - If you trust the verified package, click **More info** -> **Run anyway**.
3. Follow the per-user NSIS setup wizard (no Administrator privileges required by default; you may customize the installation directory).
4. Complete the setup wizard (Desktop and Start Menu shortcuts are configured by default in the installer).

---

## First Launch & Data Storage

1. Launch **LaptopLab** from the Start Menu or Desktop shortcut.
2. Electron initializes a sandboxed desktop window, picks an available loopback port on `127.0.0.1`, generates a per-session authentication token in memory, and starts the local `laptoplab-backend.exe` process.
3. Once the local `/health` check returns `200 OK`, the dashboard populates live telemetry directly from your Windows machine.
4. Your SQLite database (`laptoplab.db`) and backend process log (`backend.log`) are stored outside the installation folder inside your Windows user profile:
   - `%APPDATA%\laptoplab\laptoplab.db`
   - `%APPDATA%\laptoplab\backend.log`

---

## Troubleshooting

- **Backend shows Connecting / Offline on startup:**
  - Wait 5–10 seconds on slower drives for the bundled Python process to initialize SQLite and system probes.
  - Check `%APPDATA%\laptoplab\backend.log` for startup errors.
  - Ensure local security software is not blocking `laptoplab-backend.exe` from binding to loopback `127.0.0.1`.
- **CPU or GPU temperatures show `Unavailable`:**
  - Many Windows laptops do not expose thermal zones to standard user-space queries (`CIM` `MSAcpi_ThermalZoneTemperature`).
  - NVIDIA discrete GPUs may report temperatures automatically when `nvidia-smi` is available; Intel/AMD/laptop sensors depend on OEM driver/WMI support or an optional local LibreHardwareMonitor HTTP endpoint running on loopback (`127.0.0.1:8085`). LaptopLab never estimates or invents missing temperature values.
- **Wrong RAM figure when opening the web dashboard in a browser vs Desktop App:**
  - Always use the **LaptopLab Windows Desktop App** for exact physical hardware specs (`7.9 GB` / `16 GB` / etc.). In standard web browsers (`https://laptoplab.arrhaamjain.workers.dev/`), browser privacy limits cap `navigator.deviceMemory` estimates (commonly `<= 8 GB`), so visitor RAM is explicitly marked as an approximate browser estimate rather than physical total RAM.

---

## Uninstallation

1. Open **Windows Settings -> Apps -> Installed apps** (or run the uninstaller in your chosen installation directory).
2. Select **LaptopLab** and choose **Uninstall**.
3. **Optional — Remove Local User Data:** Uninstalling preserves your saved laptop catalog entries and PDF/diagnostic history in `%APPDATA%\laptoplab\`. To remove local data completely after uninstalling, delete `%APPDATA%\laptoplab\`.

---

## Security Notes

- In desktop mode, the backend binds strictly to `127.0.0.1` and requires an ephemeral per-launch `X-LaptopLab-Token` header on `/api/*` endpoints so unrelated browser tabs or local websites cannot read hardware telemetry or delete history.
- Closing the Electron application triggers automatic termination of `laptoplab-backend.exe`.
- Do not share `%APPDATA%\laptoplab\laptoplab.db` publicly if your machine hostname or diagnostic snapshots contain details you consider private.
