"use strict";

const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require("electron");
const { execFileSync, spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

const LOCAL_HOST = "127.0.0.1";
const HEALTH_POLL_INTERVAL_MS = 250;
const HEALTH_TIMEOUT_MS = 30000;
const MAX_LOG_LINES = 100;

const PROJECT_ROOT = path.resolve(__dirname, "..");

let mainWindow = null;
let backendProcess = null;
let logStream = null;
let isQuitting = false;
let startInFlightPromise = null;
let localBackendToken = null;
let authHookRegistered = false;

const backendState = {
  status: "stopped", // stopped | starting | running | error
  port: null,
  apiBaseUrl: null,
  pid: null,
  error: null,
  dbPath: null,
  logPath: null,
  mode: app.isPackaged ? "packaged" : "development",
  recentLogs: [],
};

function appendLog(source, chunk) {
  const text = String(chunk || "");
  if (!text) {
    return;
  }
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  for (const line of lines) {
    const entry = `[${new Date().toISOString()}] [${source}] ${line}`;
    backendState.recentLogs.push(entry);
    if (backendState.recentLogs.length > MAX_LOG_LINES) {
      backendState.recentLogs.shift();
    }
    if (logStream) {
      try {
        logStream.write(entry + "\n");
      } catch {
        // Ignore non-fatal log write failure
      }
    }
  }
}

function broadcastBackendStatus() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send("laptoplab:backend-status-changed", getPublicBackendStatus());
}

function getPublicBackendStatus() {
  return {
    status: backendState.status,
    port: backendState.port,
    apiBaseUrl: backendState.apiBaseUrl,
    pid: backendState.pid,
    error: backendState.error,
    dbPath: backendState.dbPath,
    logPath: backendState.logPath,
    mode: backendState.mode,
  };
}

function getStoragePaths() {
  const userDataDir = app.getPath("userData");
  fs.mkdirSync(userDataDir, { recursive: true });
  const dbPath = path.join(userDataDir, "laptoplab.db");
  const databaseUrl = "sqlite:///" + dbPath.replace(/\\/g, "/");
  const logPath = path.join(userDataDir, "backend.log");
  return { userDataDir, dbPath, databaseUrl, logPath };
}

function findAvailablePort(host = LOCAL_HOST) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen({ host, port: 0 }, () => {
      const address = probe.address();
      const port = address && typeof address === "object" ? address.port : null;
      probe.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        if (!port) {
          reject(new Error("Could not allocate a free loopback port."));
          return;
        }
        resolve(port);
      });
    });
  });
}

function resolveBackendLaunchSpec(port) {
  if (app.isPackaged) {
    const exePath = path.join(process.resourcesPath, "backend", "laptoplab-backend.exe");
    if (!fs.existsSync(exePath)) {
      throw new Error(`Bundled Python backend executable not found at: ${exePath}`);
    }
    return {
      command: exePath,
      args: ["--host", LOCAL_HOST, "--port", String(port)],
      cwd: path.dirname(exePath),
    };
  }

  const entryScript = path.join(PROJECT_ROOT, "backend", "run_server.py");
  if (!fs.existsSync(entryScript)) {
    throw new Error(`Backend launcher script not found at: ${entryScript}`);
  }

  const venvPython = path.join(PROJECT_ROOT, ".venv", "Scripts", "python.exe");
  const pythonCommand = fs.existsSync(venvPython)
    ? venvPython
    : process.platform === "win32"
      ? "python.exe"
      : "python3";

  return {
    command: pythonCommand,
    args: [entryScript, "--host", LOCAL_HOST, "--port", String(port)],
    cwd: path.join(PROJECT_ROOT, "backend"),
  };
}

function httpGetJson(url, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve({ statusCode: res.statusCode, data: JSON.parse(body) });
          } catch {
            resolve({ statusCode: res.statusCode, data: body });
          }
        } else {
          reject(new Error(`Health check returned HTTP ${res.statusCode}`));
        }
      });
    });

    req.on("timeout", () => {
      req.destroy(new Error("Health check request timed out"));
    });
    req.on("error", reject);
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForBackendHealth(baseUrl, childProcess, timeoutMs = HEALTH_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let exitedEarlyError = null;

  const onEarlyExit = (code, signal) => {
    exitedEarlyError = new Error(
      `Backend process exited prematurely before becoming ready (code=${code}, signal=${signal}).`
    );
  };
  childProcess.once("exit", onEarlyExit);

  try {
    while (Date.now() < deadline) {
      if (exitedEarlyError) {
        throw exitedEarlyError;
      }
      try {
        await httpGetJson(`${baseUrl}/health`, 1200);
        return;
      } catch {
        await delay(HEALTH_POLL_INTERVAL_MS);
      }
    }
    throw new Error(`Timed out waiting for local Python backend at ${baseUrl}/health after ${timeoutMs}ms.`);
  } finally {
    childProcess.removeListener("exit", onEarlyExit);
  }
}

async function stopBackendProcess() {
  const child = backendProcess;
  backendProcess = null;
  localBackendToken = null;

  if (child && child.pid) {
    appendLog("electron", `Stopping local Python backend (PID ${child.pid})...`);
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
      } else if (!child.killed) {
        child.kill("SIGTERM");
      }
    } catch {
      try {
        if (!child.killed) {
          child.kill("SIGKILL");
        }
      } catch {
        // Process already exited
      }
    }
  }

  if (logStream) {
    try {
      logStream.end();
    } catch {
      // Ignore close error
    }
    logStream = null;
  }

  backendState.status = "stopped";
  backendState.pid = null;
  broadcastBackendStatus();
}

async function startLocalBackend() {
  if (startInFlightPromise) {
    return startInFlightPromise;
  }

  startInFlightPromise = (async () => {
    await stopBackendProcess();

    const { dbPath, databaseUrl, logPath } = getStoragePaths();
    backendState.dbPath = dbPath;
    backendState.logPath = logPath;
    backendState.error = null;
    backendState.recentLogs = [];
    backendState.status = "starting";

    try {
      logStream = fs.createWriteStream(logPath, { flags: "a", encoding: "utf8" });
    } catch {
      logStream = null;
    }

    const port = await findAvailablePort(LOCAL_HOST);
    const apiBaseUrl = `http://${LOCAL_HOST}:${port}`;
    const launchSpec = resolveBackendLaunchSpec(port);
    localBackendToken = crypto.randomBytes(32).toString("hex");

    backendState.port = port;
    backendState.apiBaseUrl = apiBaseUrl;
    broadcastBackendStatus();

    appendLog("electron", `Starting backend on ${apiBaseUrl} using ${launchSpec.command}`);
    appendLog("electron", `SQLite database path: ${dbPath}`);

    const childEnv = {
      ...process.env,
      PORT: String(port),
      LAPTOPLAB_HOST: LOCAL_HOST,
      APP_ENV: "production",
      CORS_ORIGINS: "null,file://",
      DATABASE_URL: databaseUrl,
      SEED_SAMPLE_LAPTOPS: "true",
      LAPTOPLAB_DESKTOP: "1",
      LAPTOPLAB_LOCAL_TOKEN: localBackendToken,
      PYTHONUNBUFFERED: "1",
    };

    const child = spawn(launchSpec.command, launchSpec.args, {
      cwd: launchSpec.cwd,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    backendProcess = child;
    backendState.pid = child.pid || null;

    child.stdout.on("data", (chunk) => appendLog("stdout", chunk));
    child.stderr.on("data", (chunk) => appendLog("stderr", chunk));

    child.on("error", (err) => {
      appendLog("electron", `Failed to spawn backend process: ${err.message}`);
    });

    child.on("exit", (code, signal) => {
      appendLog("electron", `Backend process exited (code=${code}, signal=${signal}).`);
      if (backendProcess === child) {
        backendProcess = null;
        backendState.pid = null;
        if (!isQuitting && backendState.status === "running") {
          backendState.status = "error";
          backendState.error = `Local backend stopped unexpectedly (exit code ${code}).`;
          broadcastBackendStatus();
        }
      }
    });

    await waitForBackendHealth(apiBaseUrl, child, HEALTH_TIMEOUT_MS);

    backendState.status = "running";
    backendState.error = null;
    appendLog("electron", `Backend healthy at ${apiBaseUrl}/health`);
    broadcastBackendStatus();
    return getPublicBackendStatus();
  })();

  try {
    return await startInFlightPromise;
  } catch (err) {
    backendState.status = "error";
    backendState.error = err instanceof Error ? err.message : String(err);
    appendLog("electron", `Backend startup error: ${backendState.error}`);
    broadcastBackendStatus();
    throw err;
  } finally {
    startInFlightPromise = null;
  }
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function loadSplashScreen(win, statusText) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>LaptopLab — Starting</title>
<style>
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    background: radial-gradient(circle at top, #132036, #0a0d14 68%);
    color: #e6edf7;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    user-select: none;
  }
  .card {
    width: min(460px, 88vw);
    padding: 32px;
    border-radius: 16px;
    background: rgba(16, 22, 34, 0.92);
    border: 1px solid rgba(0, 240, 255, 0.35);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55), 0 0 24px rgba(0, 240, 255, 0.12);
    text-align: center;
  }
  .brand {
    font-size: 1.55rem;
    font-weight: 800;
    letter-spacing: 0.12em;
    background: linear-gradient(90deg, #00f0ff, #5b8cff, #b86bff);
    -webkit-background-clip: text;
    color: transparent;
    margin-bottom: 12px;
  }
  .spinner {
    width: 42px;
    height: 42px;
    margin: 18px auto;
    border-radius: 50%;
    border: 3px solid rgba(255, 255, 255, 0.12);
    border-top-color: #00f0ff;
    animation: spin 0.85s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  p { margin: 8px 0 0; color: #9fb0cc; font-size: 0.95rem; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand">LAPTOPLAB</div>
    <div class="spinner"></div>
    <p>${escapeHtml(statusText)}</p>
  </div>
</body>
</html>`;
  return win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function loadBackendErrorScreen(win, errorMessage) {
  const logsTail = backendState.recentLogs.slice(-15).join("\n");
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>LaptopLab — Backend Startup Error</title>
<style>
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    background: #0a0d14;
    color: #e6edf7;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  .card {
    width: min(680px, 92vw);
    padding: 28px;
    border-radius: 16px;
    background: #111827;
    border: 1px solid rgba(255, 82, 119, 0.5);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
  }
  h1 { margin: 0 0 8px; font-size: 1.35rem; color: #ff6b8b; }
  p { margin: 0 0 12px; color: #b7c3d9; line-height: 1.5; }
  pre {
    margin: 12px 0;
    padding: 12px;
    border-radius: 10px;
    background: #080b11;
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: #cbd5e1;
    font-size: 0.8rem;
    max-height: 220px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .meta { font-size: 0.85rem; color: #8ea0be; margin-bottom: 16px; }
  button {
    padding: 10px 18px;
    border-radius: 10px;
    border: 1px solid rgba(0, 240, 255, 0.5);
    background: linear-gradient(90deg, #00c8ff, #3b82f6);
    color: #050911;
    font-weight: 700;
    cursor: pointer;
  }
</style>
</head>
<body>
  <div class="card">
    <h1>Local Hardware Backend Failed to Start</h1>
    <p>${escapeHtml(errorMessage)}</p>
    <div class="meta">Log file: ${escapeHtml(backendState.logPath || "Unavailable")}</div>
    <pre>${escapeHtml(logsTail || "No backend log output captured.")}</pre>
    <button id="retry-btn">Retry Local Backend</button>
  </div>
  <script>
    document.getElementById("retry-btn").addEventListener("click", async () => {
      const btn = document.getElementById("retry-btn");
      btn.disabled = true;
      btn.textContent = "Restarting...";
      try {
        if (window.laptoplabDesktop && typeof window.laptoplabDesktop.restartBackend === "function") {
          await window.laptoplabDesktop.restartBackend();
        }
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "Retry Local Backend";
      }
    });
  </script>
</body>
</html>`;
  return win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

async function loadFrontendIntoWindow(win) {
  const indexHtmlPath = path.join(PROJECT_ROOT, "frontend", "index.html");
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`Frontend entrypoint missing: ${indexHtmlPath}`);
  }
  await win.loadFile(indexHtmlPath, {
    query: {
      api: backendState.apiBaseUrl || "",
      desktop: "1",
    },
  });
}

function isAllowedNavigation(targetUrl) {
  if (!targetUrl) {
    return false;
  }
  if (targetUrl.startsWith("data:text/html")) {
    return true;
  }
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol === "file:") {
      const expectedIndex = path.resolve(PROJECT_ROOT, "frontend", "index.html").toLowerCase();
      const targetPath = path.resolve(decodeURIComponent(parsed.pathname.replace(/^\/([a-zA-Z]:)/, "$1"))).toLowerCase();
      return targetPath === expectedIndex;
    }
    return false;
  } catch {
    return false;
  }
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#0a0d14",
    title: "LaptopLab — Windows Hardware Diagnostics & Benchmark Suite",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  win.setMenuBarVisibility(false);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url && (url.startsWith("https://") || url.startsWith("http://"))) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedNavigation(targetUrl)) {
      event.preventDefault();
    }
  });

  win.once("ready-to-show", () => {
    win.show();
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

function registerIpcHandlers() {
  ipcMain.on("laptoplab:get-api-url", (event) => {
    event.returnValue = backendState.apiBaseUrl;
  });

  ipcMain.handle("laptoplab:get-api-url-async", () => backendState.apiBaseUrl);
  ipcMain.handle("laptoplab:backend-status", () => getPublicBackendStatus());
  ipcMain.handle("laptoplab:app-info", () => ({
    name: app.getName(),
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    userDataPath: app.getPath("userData"),
    dbPath: backendState.dbPath,
    logPath: backendState.logPath,
  }));

  ipcMain.handle("laptoplab:restart-backend", async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await loadSplashScreen(mainWindow, "Restarting local Python diagnostics backend...");
    }
    try {
      const status = await startLocalBackend();
      if (mainWindow && !mainWindow.isDestroyed()) {
        await loadFrontendIntoWindow(mainWindow);
      }
      return status;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (mainWindow && !mainWindow.isDestroyed()) {
        await loadBackendErrorScreen(mainWindow, message);
      }
      throw err;
    }
  });
}

async function runSmokeVerification(win, consoleErrors) {

  const probeResult = await win.webContents.executeJavaScript(`
    (async () => {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const apiText = document.getElementById("topbar-api-text")?.textContent || "";
        const cpuName = document.getElementById("cpu-name-value")?.textContent || "";
        const ramPill = document.getElementById("ram-pill")?.textContent || "";
        if ((apiText.includes("OK") || apiText.includes("HEALTHY")) && cpuName && cpuName !== "Loading..." && ramPill.includes("GB Total")) {
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      const apiUrl = window.laptoplabDesktop?.apiBaseUrl || null;
      let pdfOk = false;
      let pdfBytes = 0;
      let catalogCount = 0;
      if (apiUrl) {
        const laptopsRes = await fetch(apiUrl + "/api/laptops");
        if (laptopsRes.ok) {
          const laptopsData = await laptopsRes.json();
          catalogCount = Array.isArray(laptopsData) ? laptopsData.length : (laptopsData.items?.length || 0);
        }
        const res = await fetch(apiUrl + "/api/reports/pdf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Smoke Test Report", save_snapshot: false }),
        });
        if (res.ok) {
          const buf = await res.arrayBuffer();
          pdfBytes = buf.byteLength;
          pdfOk = pdfBytes > 500;
        }
      }

      return {
        isDesktop: Boolean(window.laptoplabDesktop?.isDesktop),
        apiUrl,
        topbarApiText: document.getElementById("topbar-api-text")?.textContent || "",
        healthApiUrl: document.getElementById("health-api-url")?.textContent || "",
        cpuName: document.getElementById("cpu-name-value")?.textContent || "",
        ramPill: document.getElementById("ram-pill")?.textContent || "",
        ramUsage: document.getElementById("ram-usage-value")?.textContent || "",
        catalogCount,
        pdfOk,
        pdfBytes,
      };
    })()
  `);

  let unauthorizedStatus = null;
  try {
    await httpGetJson(`${backendState.apiBaseUrl}/api/laptops`, 1500);
    unauthorizedStatus = 200;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const match = msg.match(/HTTP (\d+)/);
    unauthorizedStatus = match ? Number(match[1]) : null;
  }

  let tokenLeakedInLog = false;
  if (localBackendToken && backendState.logPath && fs.existsSync(backendState.logPath)) {
    const logContent = fs.readFileSync(backendState.logPath, "utf8");
    tokenLeakedInLog = logContent.includes(localBackendToken);
  }

  const dbExists = Boolean(backendState.dbPath && fs.existsSync(backendState.dbPath));
  const summary = {
    backendStatus: backendState.status,
    backendPid: backendState.pid,
    backendPort: backendState.port,
    dbPath: backendState.dbPath,
    dbExists,
    unauthorizedStatus,
    tokenLeakedInLog,
    consoleErrors,
    ...probeResult,
  };
  console.log("SMOKE_TEST_RESULT:" + JSON.stringify(summary));

  const passed =
    summary.backendStatus === "running" &&
    summary.isDesktop === true &&
    (summary.topbarApiText.includes("OK") || summary.topbarApiText.includes("HEALTHY")) &&
    summary.ramPill.includes("GB Total") &&
    summary.catalogCount > 0 &&
    summary.dbExists === true &&
    summary.pdfOk === true &&
    summary.unauthorizedStatus === 401 &&
    summary.tokenLeakedInLog === false &&
    summary.consoleErrors.length === 0;

  await stopBackendProcess();
  app.exit(passed ? 0 : 1);
}

function registerLocalAuthHeaderHook() {
  if (authHookRegistered) {
    return;
  }
  authHookRegistered = true;

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["http://127.0.0.1:*/*", "http://localhost:*/*"] },
    (details, callback) => {
      const headers = { ...details.requestHeaders };
      delete headers["X-LaptopLab-Token"];
      delete headers["x-laptoplab-token"];

      const targetBase = backendState.apiBaseUrl;
      const isExpectedWindow =
        mainWindow &&
        !mainWindow.isDestroyed() &&
        details.webContentsId === mainWindow.webContents.id;

      if (
        localBackendToken &&
        targetBase &&
        isExpectedWindow &&
        details.url.startsWith(`${targetBase}/`)
      ) {
        const currentPageUrl = mainWindow.webContents.getURL() || "";
        if (currentPageUrl.startsWith("file://") && isAllowedNavigation(currentPageUrl)) {
          headers["X-LaptopLab-Token"] = localBackendToken;
        }
      }

      callback({ requestHeaders: headers });
    }
  );
}

async function bootApplication() {
  Menu.setApplicationMenu(null);
  registerLocalAuthHeaderHook();
  registerIpcHandlers();

  const isSmokeTest =
    !app.isPackaged &&
    (process.argv.includes("--smoke-test") || process.env.LAPTOPLAB_SMOKE_TEST === "1");

  mainWindow = createMainWindow();
  await loadSplashScreen(mainWindow, "Starting local Windows hardware diagnostics engine...");

  const consoleErrors = [];
  if (isSmokeTest) {
    mainWindow.webContents.on("console-message", (details) => {
      if (details && (details.level === "error" || details.level === 3)) {
        consoleErrors.push(details.message);
      }
    });
  }

  try {
    await startLocalBackend();
    if (mainWindow && !mainWindow.isDestroyed()) {
      await loadFrontendIntoWindow(mainWindow);
      if (isSmokeTest) {
        await runSmokeVerification(mainWindow, consoleErrors);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isSmokeTest) {
      console.error("SMOKE_TEST_FAILED:" + message);
      await stopBackendProcess();
      app.exit(1);
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      await loadBackendErrorScreen(mainWindow, message);
    } else {
      dialog.showErrorBox("LaptopLab Startup Error", message);
    }
  }
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.whenReady().then(bootApplication);

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", (event) => {
    if (!isQuitting) {
      isQuitting = true;
      if (backendProcess) {
        event.preventDefault();
        stopBackendProcess().finally(() => {
          app.quit();
        });
      }
    }
  });
}
