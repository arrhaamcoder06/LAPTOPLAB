(() => {
  "use strict";

  const STORAGE_KEYS = {
    SETTINGS: "laptoplab_settings_v1",
    ACTIVITY: "laptoplab_activity_v1",
    COMPARE_IDS: "laptoplab_compare_ids_v1",
    REPORTS: "laptoplab_reports_v1",
    BENCH_HISTORY: "laptoplab_bench_history_v1",
  };

  function isDesktopMode() {
    return Boolean(window.laptoplabDesktop && window.laptoplabDesktop.isDesktop);
  }

  function isLoopbackApiUrl(url) {
    if (isDesktopMode()) {
      return true;
    }
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
    } catch {
      return false;
    }
  }

  function getQueryApiOverride() {
    try {
      const params = new URLSearchParams(window.location.search);
      const queryApi = params.get("api");
      if (queryApi) {
        const parsed = new URL(queryApi);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          return queryApi.replace(/\/+$/, "");
        }
      }
    } catch {
      // Ignore malformed query override
    }
    return null;
  }

  function isHostedWebOrigin() {
    if (isDesktopMode()) {
      return false;
    }
    const proto = window.location.protocol;
    if (proto !== "http:" && proto !== "https:") {
      return false;
    }
    const host = (window.location.hostname || "").toLowerCase();
    return host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]";
  }

  function resolveInitialApiBaseUrl() {
    if (isDesktopMode() && typeof window.laptoplabDesktop.apiBaseUrl === "string" && window.laptoplabDesktop.apiBaseUrl) {
      return window.laptoplabDesktop.apiBaseUrl.replace(/\/+$/, "");
    }
    const queryOverride = getQueryApiOverride();
    if (queryOverride) {
      return queryOverride;
    }
    const metaTag = document.querySelector('meta[name="laptoplab-api-url"]');
    const metaUrl = metaTag?.getAttribute("content")?.trim();
    if (metaUrl) {
      return metaUrl.replace(/\/+$/, "");
    }
    return "https://laptoplab.onrender.com";
  }

  const DEFAULT_SETTINGS = {
    apiBaseUrl: resolveInitialApiBaseUrl(),
    pollIntervalMs: 15000,
    rgbEnabled: true,
    rgbMode: "rainbow",
    rgbSpeed: 6,
    rgbBrightness: 85,
    staticColor: "#00f0ff",
  };

  const RGB_MODE_LABELS = {
    rainbow: "Rainbow",
    cyberpunk: "Cyberpunk",
    fire: "Fire",
    ice: "Ice",
    static: "Static",
  };

  const VIEW_META = {
    overview: {
      title: "Overview Dashboard",
      subtitle: "Live API telemetry, browser runtime probes, and hardware readiness",
    },
    diagnostics: {
      title: "Hardware Diagnostics",
      subtitle: "Verified FastAPI checks, browser capabilities, and unavailable OS sensors",
    },
    benchmark: {
      title: "Benchmark Lab",
      subtitle: "Browser JS CPU & memory throughput tests (not native hardware benchmarks)",
    },
    comparison: {
      title: "Laptop Database & Comparison",
      subtitle: "SQLite laptop catalog, search/filtering, and side-by-side spec comparison",
    },
    reports: {
      title: "Health Reports",
      subtitle: "Exportable snapshots built from verified telemetry and probes",
    },
    settings: {
      title: "Settings",
      subtitle: "Universal RGB lighting engine and FastAPI connection preferences",
    },
  };

  const state = {
    settings: loadJson(STORAGE_KEYS.SETTINGS, { ...DEFAULT_SETTINGS }),
    activity: loadJson(STORAGE_KEYS.ACTIVITY, []),
    selectedCompareIds: loadJson(STORAGE_KEYS.COMPARE_IDS, []),
    laptops: [],
    laptopsLoading: false,
    laptopsError: null,
    reports: [],
    historyLoading: false,
    historyError: null,
    historyCategory: "all",
    benchmarkHistory: loadJson(STORAGE_KEYS.BENCH_HISTORY, []),
    cpuBenchControl: { running: false, stopRequested: false, rafId: null },
    ramBenchControl: { running: false, stopRequested: false, timerId: null },
    latencyHistory: [],
    pollTimerId: null,
    systemDiagnostics: null,
    networkDiagnostics: null,
    displayDiagnostics: {
      screenResolution: `${window.screen.width}x${window.screen.height}`,
      availableArea: `${window.screen.availWidth}x${window.screen.availHeight}`,
      viewportSize: `${window.innerWidth}x${window.innerHeight}`,
      pixelRatio: window.devicePixelRatio || 1,
      colorDepth: window.screen.colorDepth || null,
      colorGamut: "Unknown",
      hdrSupported: false,
      orientation: window.screen.orientation ? window.screen.orientation.type : "Unavailable",
      estimatedRefreshHz: null,
    },
    apiStatus: {
      online: false,
      status: "checking",
      database: "unknown",
      latencyMs: null,
      lastChecked: null,
      error: null,
    },
    probes: {
      cpuThreads: null,
      deviceMemoryGb: null,
      gpuRenderer: null,
      webglSupported: false,
      batterySupported: false,
      batteryLevelPct: null,
      batteryCharging: null,
      platform: navigator.platform || "Unavailable",
      online: navigator.onLine,
      screen: `${window.screen.width}x${window.screen.height}`,
    },
  };

  const explicitQueryApi = getQueryApiOverride();
  if (isDesktopMode() && window.laptoplabDesktop.apiBaseUrl) {
    state.settings.apiBaseUrl = DEFAULT_SETTINGS.apiBaseUrl;
    saveJson(STORAGE_KEYS.SETTINGS, state.settings);
  } else if (explicitQueryApi) {
    state.settings.apiBaseUrl = explicitQueryApi;
  } else if (
    (window.location.protocol === "https:" || isHostedWebOrigin()) &&
    /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(state.settings.apiBaseUrl || "")
  ) {
    state.settings.apiBaseUrl = DEFAULT_SETTINGS.apiBaseUrl;
    saveJson(STORAGE_KEYS.SETTINGS, state.settings);
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (typeof fallback === "object" && fallback !== null && !Array.isArray(fallback)) {
        return { ...fallback, ...parsed };
      }
      return parsed;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  function formatTime(date = new Date()) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function formatDateTime(isoString) {
    try {
      return new Date(isoString).toLocaleString();
    } catch {
      return isoString;
    }
  }

  function addActivity(tag, message, level = "info") {
    const entry = {
      id: Date.now() + Math.random(),
      tag,
      message,
      level,
      time: formatTime(),
    };
    state.activity.unshift(entry);
    if (state.activity.length > 40) {
      state.activity.length = 40;
    }
    saveJson(STORAGE_KEYS.ACTIVITY, state.activity);
    renderActivity();
  }

  /* ==================== NAVIGATION ==================== */
  function switchView(viewName) {
    const sections = document.querySelectorAll(".view-section");
    const navButtons = document.querySelectorAll(".nav-item");
    const targetSection = document.getElementById(`view-${viewName}`);
    if (!targetSection) return;

    sections.forEach((sec) => sec.classList.remove("active"));
    targetSection.classList.add("active");

    navButtons.forEach((btn) => {
      const isMatch = btn.dataset.view === viewName;
      btn.classList.toggle("active", isMatch);
      if (isMatch) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    const meta = VIEW_META[viewName] || VIEW_META.overview;
    const titleEl = document.getElementById("view-title");
    const subEl = document.getElementById("view-subtitle");
    if (titleEl) titleEl.textContent = meta.title;
    if (subEl) subEl.textContent = meta.subtitle;

    closeMobileSidebar();
  }

  function openMobileSidebar() {
    document.getElementById("sidebar")?.classList.add("open");
    document.getElementById("sidebar-backdrop")?.classList.add("open");
  }

  function closeMobileSidebar() {
    document.getElementById("sidebar")?.classList.remove("open");
    document.getElementById("sidebar-backdrop")?.classList.remove("open");
  }

  /* ==================== UNIVERSAL RGB ENGINE ==================== */
  function speedToDurationSec(speed) {
    const clamped = Math.min(10, Math.max(1, Number(speed) || 6));
    return Math.max(1.2, 11 - clamped).toFixed(1);
  }

  function applyRgbSettings() {
    if (!RGB_MODE_LABELS[state.settings.rgbMode]) {
      state.settings.rgbMode = DEFAULT_SETTINGS.rgbMode;
    }

    const { rgbEnabled, rgbMode, rgbSpeed, rgbBrightness, staticColor } = state.settings;
    const durationSec = speedToDurationSec(rgbSpeed);
    const brightnessRatio = (Math.min(100, Math.max(15, Number(rgbBrightness) || 85)) / 100).toFixed(2);

    document.body.setAttribute("data-rgb-enabled", rgbEnabled ? "true" : "false");
    document.body.setAttribute("data-rgb-mode", rgbMode);
    document.documentElement.style.setProperty("--rgb-brightness", brightnessRatio);
    document.documentElement.style.setProperty("--rgb-duration", `${durationSec}s`);
    document.documentElement.style.setProperty("--rgb-static-color", staticColor || DEFAULT_SETTINGS.staticColor);

    const modeName = RGB_MODE_LABELS[rgbMode] || "Rainbow";
    const quickLabel = document.getElementById("quick-rgb-label");
    if (quickLabel) {
      quickLabel.textContent = rgbEnabled ? `RGB: ${modeName}` : "RGB: Off";
    }

    document.querySelectorAll("[data-rgb-choice]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.rgbChoice === rgbMode);
    });

    const toggleEl = document.getElementById("rgb-enabled-toggle");
    const modeSelect = document.getElementById("rgb-mode-select");
    const speedInput = document.getElementById("rgb-speed-range");
    const speedVal = document.getElementById("rgb-speed-val");
    const brightInput = document.getElementById("rgb-brightness-range");
    const brightVal = document.getElementById("rgb-brightness-val");
    const staticInput = document.getElementById("rgb-static-color");
    const staticHex = document.getElementById("rgb-static-hex");
    const staticGroup = document.getElementById("static-color-group");
    const themeBadge = document.getElementById("settings-theme-badge");

    if (toggleEl) toggleEl.checked = Boolean(rgbEnabled);
    if (modeSelect) modeSelect.value = rgbMode;
    if (speedInput) speedInput.value = String(rgbSpeed);
    if (speedVal) {
      const tag = rgbSpeed >= 8 ? "Fast" : rgbSpeed <= 3 ? "Relaxed" : "Balanced";
      speedVal.textContent = `${durationSec}s cycle (${tag})`;
    }
    if (brightInput) brightInput.value = String(rgbBrightness);
    if (brightVal) brightVal.textContent = `${rgbBrightness}%`;
    if (staticInput) staticInput.value = staticColor || DEFAULT_SETTINGS.staticColor;
    if (staticHex) staticHex.textContent = (staticColor || DEFAULT_SETTINGS.staticColor).toUpperCase();
    if (staticGroup) {
      staticGroup.style.opacity = rgbMode === "static" ? "1" : "0.65";
    }
    if (themeBadge) {
      themeBadge.textContent = rgbEnabled ? modeName : "Disabled";
      themeBadge.className = `pill ${rgbEnabled ? "pill-ok" : "pill-neutral"}`;
    }
  }

  function cycleRgbMode() {
    if (!state.settings.rgbEnabled) {
      state.settings.rgbEnabled = true;
    } else {
      const order = Object.keys(RGB_MODE_LABELS);
      const currentIndex = order.indexOf(state.settings.rgbMode);
      state.settings.rgbMode = order[(currentIndex + 1) % order.length];
    }
    saveJson(STORAGE_KEYS.SETTINGS, state.settings);
    applyRgbSettings();
    addActivity("RGB", `Switched RGB mode to ${RGB_MODE_LABELS[state.settings.rgbMode]}`);
  }

  /* ==================== BACKEND API INTEGRATION ==================== */
  async function checkBackendHealth(logSuccess = false) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const started = performance.now();
    const wasOffline = !state.apiStatus.online;

    try {
      const response = await fetch(`${baseUrl}/health`, { cache: "no-store" });
      const latency = Math.max(1, Math.round(performance.now() - started));
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();

      state.apiStatus = {
        online: true,
        status: data.status || "unknown",
        database: data.database || "unknown",
        latencyMs: latency,
        lastChecked: formatTime(),
        error: null,
      };

      state.latencyHistory.push(latency);
      if (state.latencyHistory.length > 16) {
        state.latencyHistory.shift();
      }

      if (logSuccess) {
        addActivity("API", `/health responded ${data.status} (SQLite: ${data.database}, ${latency} ms)`);
      }

      if (wasOffline && (state.laptopsError || state.historyError)) {
        fetchLaptops(false);
        fetchTestHistory(false);
      }
    } catch (err) {
      state.apiStatus = {
        online: false,
        status: "offline",
        database: "unreachable",
        latencyMs: null,
        lastChecked: formatTime(),
        error: err.message,
      };
      if (logSuccess) {
        addActivity("API", `FastAPI unreachable at ${baseUrl} (${err.message})`, "err");
      }
    }

    renderApiStatus();
    renderLatencyChart();
    renderReadinessBar();
    renderDiagnosticsView();
  }

  async function checkApiRoot() {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const started = performance.now();
    try {
      const response = await fetch(`${baseUrl}/`, { cache: "no-store" });
      const latency = Math.max(1, Math.round(performance.now() - started));
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      addActivity("API", `GET / OK (${latency} ms): "${data.message || "responded"}"`);
    } catch (err) {
      addActivity("API", `GET / failed (${err.message})`, "err");
    }
  }

  async function fetchSystemDiagnostics(logResult = false) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    try {
      const response = await fetch(`${baseUrl}/api/diagnostics/system`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.systemDiagnostics = await response.json();
      if (logResult) {
        const cpuName = state.systemDiagnostics.cpu?.processor_name || "CPU";
        const ramPct = state.systemDiagnostics.memory?.percent_used;
        addActivity("HW", `Synced host telemetry (${cpuName}, RAM ${ramPct ?? "N/A"}%)`);
      }
    } catch (err) {
      state.systemDiagnostics = null;
      if (logResult) {
        addActivity("HW", `Host diagnostics unavailable (${err.message})`, "warn");
      }
    }
    renderHardwareCards();
    renderApiStatus();
    renderReadinessBar();
    renderDiagnosticsView();
  }

  async function fetchNetworkDiagnostics(logResult = false) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const started = performance.now();
    try {
      const response = await fetch(`${baseUrl}/api/diagnostics/network`, { cache: "no-store" });
      const apiRttMs = Math.max(1, Math.round(performance.now() - started));
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      data.browser_to_api_rtt_ms = apiRttMs;
      state.networkDiagnostics = data;
      if (logResult) {
        const avg = data.average_tcp_latency_ms !== null ? `${data.average_tcp_latency_ms} ms` : "Offline";
        addActivity("NET", `Network probe: Internet ${data.internet_reachable ? "OK" : "Unavailable"}, TCP avg ${avg}`);
      }
    } catch (err) {
      state.networkDiagnostics = {
        error: err.message,
        internet_reachable: null,
        browser_to_api_rtt_ms: null,
      };
      if (logResult) {
        addActivity("NET", `Backend network test failed (${err.message})`, "err");
      }
    }
    renderDiagnosticsView();
  }

  function restartPolling() {
    if (state.pollTimerId) {
      clearInterval(state.pollTimerId);
      state.pollTimerId = null;
    }
    const interval = Number(state.settings.pollIntervalMs);
    if (interval > 0) {
      state.pollTimerId = setInterval(() => {
        checkBackendHealth(false);
        fetchSystemDiagnostics(false);
      }, interval);
    }
  }

  /* ==================== BROWSER HARDWARE PROBES (TRUTHFUL) ==================== */
  function detectWebGlRenderer() {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (!gl) return { supported: false, renderer: null };

      const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
      if (debugInfo) {
        const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
        if (renderer) return { supported: true, renderer: String(renderer) };
      }
      const fallbackRenderer = gl.getParameter(gl.RENDERER);
      return {
        supported: true,
        renderer: fallbackRenderer ? String(fallbackRenderer) : "WebGL Active (Masked)",
      };
    } catch {
      return { supported: false, renderer: null };
    }
  }

  function collectDisplayDiagnostics() {
    let colorGamut = "sRGB";
    if (window.matchMedia("(color-gamut: rec2020)").matches) colorGamut = "Rec.2020";
    else if (window.matchMedia("(color-gamut: p3)").matches) colorGamut = "Display-P3";

    const hdrSupported = window.matchMedia("(dynamic-range: high)").matches;
    state.displayDiagnostics = {
      ...state.displayDiagnostics,
      screenResolution: `${window.screen.width}x${window.screen.height}`,
      availableArea: `${window.screen.availWidth}x${window.screen.availHeight}`,
      viewportSize: `${window.innerWidth}x${window.innerHeight}`,
      pixelRatio: Number((window.devicePixelRatio || 1).toFixed(2)),
      colorDepth: window.screen.colorDepth || null,
      colorGamut,
      hdrSupported,
      orientation: window.screen.orientation ? window.screen.orientation.type : "Unavailable",
    };
  }

  function measureDisplayRefreshRate(logResult = false) {
    return new Promise((resolve) => {
      const timestamps = [];
      function sample(ts) {
        timestamps.push(ts);
        if (timestamps.length < 32) {
          requestAnimationFrame(sample);
          return;
        }
        const diffs = [];
        for (let i = 1; i < timestamps.length; i += 1) {
          const delta = timestamps[i] - timestamps[i - 1];
          if (delta > 1 && delta < 100) diffs.push(delta);
        }
        if (diffs.length > 0) {
          const avgDelta = diffs.reduce((sum, d) => sum + d, 0) / diffs.length;
          state.displayDiagnostics.estimatedRefreshHz = Math.round(1000 / avgDelta);
        } else {
          state.displayDiagnostics.estimatedRefreshHz = null;
        }
        renderDiagnosticsView();
        if (logResult && state.displayDiagnostics.estimatedRefreshHz) {
          addActivity("DISPLAY", `Measured browser rAF refresh rate ~${state.displayDiagnostics.estimatedRefreshHz} Hz`);
        }
        resolve(state.displayDiagnostics.estimatedRefreshHz);
      }
      requestAnimationFrame(sample);
    });
  }

  async function runBrowserProbes(logResult = false) {
    collectDisplayDiagnostics();
    state.probes.cpuThreads =
      typeof navigator.hardwareConcurrency === "number" ? navigator.hardwareConcurrency : null;

    state.probes.deviceMemoryGb =
      typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : null;

    const webgl = detectWebGlRenderer();
    state.probes.webglSupported = webgl.supported;
    state.probes.gpuRenderer = webgl.renderer;
    state.probes.online = navigator.onLine;
    state.probes.screen = `${window.screen.width}x${window.screen.height}`;

    if (typeof navigator.getBattery === "function") {
      try {
        const battery = await navigator.getBattery();
        state.probes.batterySupported = true;
        state.probes.batteryLevelPct = Math.round(battery.level * 100);
        state.probes.batteryCharging = Boolean(battery.charging);

        if (!battery._laptoplabBound) {
          battery._laptoplabBound = true;
          const onBatteryUpdate = () => {
            state.probes.batteryLevelPct = Math.round(battery.level * 100);
            state.probes.batteryCharging = Boolean(battery.charging);
            renderHardwareCards();
            renderDiagnosticsView();
          };
          battery.addEventListener("levelchange", onBatteryUpdate);
          battery.addEventListener("chargingchange", onBatteryUpdate);
        }
      } catch {
        state.probes.batterySupported = false;
        state.probes.batteryLevelPct = null;
        state.probes.batteryCharging = null;
      }
    } else {
      state.probes.batterySupported = false;
    }

    renderHardwareCards();
    renderReadinessBar();
    renderDiagnosticsView();

    if (logResult) {
      const threadsStr = state.probes.cpuThreads ? `${state.probes.cpuThreads} threads` : "threads N/A";
      const gpuStr = state.probes.gpuRenderer ? "WebGL OK" : "WebGL N/A";
      const batStr = state.probes.batterySupported ? `Battery ${state.probes.batteryLevelPct}%` : "Battery API N/A";
      addActivity("PROBE", `Browser capabilities scanned (${threadsStr}, ${gpuStr}, ${batStr})`);
    }
  }

  /* ==================== RENDERING ==================== */
  function renderApiStatus() {
    const { online, status, database, latencyMs, lastChecked } = state.apiStatus;
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");

    const dot = document.getElementById("sidebar-api-dot");
    const sideLabel = document.getElementById("sidebar-api-label");
    const sideDb = document.getElementById("sidebar-db-label");
    const sideLatency = document.getElementById("sidebar-latency-label");

    const topPill = document.getElementById("topbar-api-pill");
    const topText = document.getElementById("topbar-api-text");

    const healthUrl = document.getElementById("health-api-url");
    const healthApi = document.getElementById("health-api-state");
    const healthDb = document.getElementById("health-db-state");
    const healthOsHost = document.getElementById("health-os-host");
    const healthDisk = document.getElementById("health-disk-summary");
    const healthChecked = document.getElementById("health-last-checked");
    const healthHwService = document.getElementById("health-hw-service");
    const healthBadge = document.getElementById("health-overall-badge");
    const latestLatency = document.getElementById("latency-latest-readout");

    const stateClass = online ? "online" : "offline";

    if (dot) dot.className = `status-dot ${stateClass}`;
    if (sideLabel) sideLabel.textContent = online ? "FastAPI Online" : "FastAPI Offline";
    if (sideDb) sideDb.textContent = database;
    if (sideLatency) sideLatency.textContent = latencyMs !== null ? `${latencyMs} ms` : "--";

    if (topPill) topPill.className = `api-pill ${stateClass}`;
    if (topText) {
      topText.textContent = online
        ? `API: ${status.toUpperCase()} (${latencyMs} ms)`
        : "API: Offline";
    }

    if (healthUrl) healthUrl.textContent = baseUrl;
    if (healthApi) {
      healthApi.textContent = online ? `Connected (${status})` : "Unreachable";
      healthApi.className = online ? "" : "unavailable-text";
    }
    if (healthDb) {
      healthDb.textContent = online ? database : "Unavailable (API Offline)";
      healthDb.className = database === "connected" ? "" : "unavailable-text";
    }
    if (healthChecked) healthChecked.textContent = lastChecked || "--";
    if (latestLatency) latestLatency.textContent = latencyMs !== null ? `${latencyMs} ms` : "-- ms";

    const sys = state.systemDiagnostics;
    if (healthOsHost) {
      if (sys?.os) {
        healthOsHost.textContent = `${sys.os.system} ${sys.os.release} (${sys.os.hostname})`;
        healthOsHost.className = "";
      } else {
        healthOsHost.textContent = online ? "Probing..." : "Unavailable (API Offline)";
        healthOsHost.className = "unavailable-text";
      }
    }
    if (healthDisk) {
      const summary = sys?.disks?.summary;
      if (summary && summary.free_gb !== null && summary.total_gb !== null) {
        healthDisk.textContent = `${summary.free_gb} GB free / ${summary.total_gb} GB`;
        healthDisk.className = "";
      } else {
        healthDisk.textContent = online ? "Unavailable" : "Unavailable (API Offline)";
        healthDisk.className = "unavailable-text";
      }
    }
    if (healthHwService) {
      if (online && sys) {
        healthHwService.textContent = "Active (psutil + OS)";
        healthHwService.className = "";
      } else if (online) {
        healthHwService.textContent = "Connecting...";
        healthHwService.className = "";
      } else {
        healthHwService.textContent = "Offline (Browser Fallback)";
        healthHwService.className = "unavailable-text";
      }
    }

    if (healthBadge) {
      if (online && database === "connected") {
        healthBadge.textContent = "Backend Healthy";
        healthBadge.className = "pill pill-ok";
      } else if (online) {
        healthBadge.textContent = "Degraded";
        healthBadge.className = "pill pill-unavailable";
      } else {
        healthBadge.textContent = "Backend Offline";
        healthBadge.className = "pill pill-danger";
      }
    }
  }

  function setRadialMeter(radialId, fillId, valueId, percentValue) {
    const radial = document.getElementById(radialId);
    const fill = document.getElementById(fillId);
    const val = document.getElementById(valueId);
    const circumference = 201;

    if (typeof percentValue === "number" && !Number.isNaN(percentValue)) {
      const clamped = Math.min(100, Math.max(0, percentValue));
      if (radial) radial.classList.remove("unavailable");
      if (fill) fill.setAttribute("stroke-dashoffset", String(circumference * (1 - clamped / 100)));
      if (val) val.textContent = `${Math.round(clamped)}%`;
    } else {
      if (radial) radial.classList.add("unavailable");
      if (fill) fill.setAttribute("stroke-dashoffset", String(circumference));
      if (val) val.textContent = "N/A";
    }
  }

  function renderHardwareCards() {
    const sys = state.systemDiagnostics;

    // 1. CPU Card
    const cpuPill = document.getElementById("cpu-pill");
    const cpuNameEl = document.getElementById("cpu-name-value");
    const cpuTempEl = document.getElementById("cpu-temp-value");
    const cpuThreadsEl = document.getElementById("cpu-threads-value");
    const cpuSourceEl = document.getElementById("cpu-source-value");
    const cpuUpdated = sys?.cpu?.temperature_checked_at ? formatTime(new Date(sys.cpu.temperature_checked_at)) : formatTime();

    if (sys?.cpu) {
      const cpu = sys.cpu;
      setRadialMeter("cpu-radial", "cpu-meter-fill", "cpu-radial-value", cpu.usage_percent);
      if (cpuPill) {
        cpuPill.textContent = cpu.temperature_available ? `${cpu.temperature_celsius} °C` : "Temp Unavailable";
        cpuPill.className = `pill ${cpu.temperature_available ? "pill-ok" : "pill-unavailable"}`;
      }
      if (cpuNameEl) {
        cpuNameEl.textContent = cpu.processor_name || "Unavailable";
        cpuNameEl.title = cpu.processor_name || "";
        cpuNameEl.className = cpu.processor_name && cpu.processor_name !== "Unavailable" ? "truncate" : "unavailable-text";
      }
      if (cpuTempEl) {
        if (cpu.temperature_available && cpu.temperature_celsius !== null) {
          cpuTempEl.textContent = `${cpu.temperature_celsius} °C`;
          cpuTempEl.className = "";
        } else {
          cpuTempEl.textContent = "Unavailable";
          cpuTempEl.className = "unavailable-text";
        }
      }
      if (cpuThreadsEl) {
        const coresStr = cpu.physical_cores && cpu.logical_cores
          ? `${cpu.physical_cores}C / ${cpu.logical_cores}T`
          : cpu.logical_cores ? `${cpu.logical_cores}T` : "Unavailable";
        const clockStr = cpu.frequency?.current_mhz ? ` · ${Math.round(cpu.frequency.current_mhz)} MHz` : "";
        cpuThreadsEl.textContent = `${coresStr}${clockStr}`;
        cpuThreadsEl.className = "";
      }
      if (cpuSourceEl) {
        const srcText = cpu.temperature_available ? `${cpu.temperature_source} · ${cpuUpdated}` : `Unavailable · ${cpuUpdated}`;
        cpuSourceEl.textContent = srcText;
        cpuSourceEl.title = cpu.temperature_note ? `${srcText} — ${cpu.temperature_note}` : srcText;
      }
    } else {
      setRadialMeter("cpu-radial", "cpu-meter-fill", "cpu-radial-value", null);
      if (cpuPill) {
        cpuPill.textContent = "Backend Offline";
        cpuPill.className = "pill pill-unavailable";
      }
      if (cpuNameEl) {
        cpuNameEl.textContent = "Unavailable";
        cpuNameEl.className = "unavailable-text";
      }
      if (cpuTempEl) {
        cpuTempEl.textContent = "Unavailable";
        cpuTempEl.className = "unavailable-text";
      }
      if (cpuThreadsEl) {
        cpuThreadsEl.textContent = state.probes.cpuThreads !== null ? `${state.probes.cpuThreads} logical` : "Unavailable";
        cpuThreadsEl.className = state.probes.cpuThreads !== null ? "" : "unavailable-text";
      }
      if (cpuSourceEl) cpuSourceEl.textContent = "Browser API";
    }

    // 2. GPU Card
    const gpuPill = document.getElementById("gpu-pill");
    const gpuEl = document.getElementById("gpu-renderer-value");
    const gpuTempEl = document.getElementById("gpu-temp-value");
    const gpuDriverEl = document.getElementById("gpu-driver-value");
    const gpuSourceEl = document.getElementById("gpu-source-value");
    const primaryGpu = sys?.gpu?.supported && sys.gpu.adapters.length > 0 ? sys.gpu.adapters[0] : null;
    const gpuUpdated = primaryGpu?.checked_at ? formatTime(new Date(primaryGpu.checked_at)) : formatTime();

    if (primaryGpu) {
      const gpuTempAvailable = primaryGpu.temperature_available && primaryGpu.temperature_celsius !== null;
      if (gpuPill) {
        gpuPill.textContent = gpuTempAvailable ? `${primaryGpu.temperature_celsius} °C` : "Temp Unavailable";
        gpuPill.className = `pill ${gpuTempAvailable ? "pill-ok" : "pill-unavailable"}`;
      }
      if (gpuEl) {
        gpuEl.textContent = primaryGpu.name;
        gpuEl.title = `${primaryGpu.vendor || "GPU"}: ${primaryGpu.name}`;
        gpuEl.className = "truncate";
      }
      if (gpuTempEl) {
        if (gpuTempAvailable) {
          gpuTempEl.textContent = `${primaryGpu.temperature_celsius} °C`;
          gpuTempEl.className = "";
        } else {
          gpuTempEl.textContent = "Unavailable";
          gpuTempEl.className = "unavailable-text";
        }
      }
      if (gpuDriverEl) {
        gpuDriverEl.textContent = primaryGpu.driver_version || "Unavailable";
        gpuDriverEl.className = primaryGpu.driver_version ? "truncate" : "unavailable-text";
        gpuDriverEl.title = primaryGpu.driver_version || "";
      }
      if (gpuSourceEl) {
        const srcText = gpuTempAvailable
          ? `${primaryGpu.temperature_source} · ${gpuUpdated}`
          : `${primaryGpu.vendor || "GPU"} (Unavailable) · ${gpuUpdated}`;
        gpuSourceEl.textContent = srcText;
        gpuSourceEl.title = primaryGpu.temperature_note || srcText;
      }
    } else {
      if (gpuPill) {
        gpuPill.textContent = "Temp Unavailable";
        gpuPill.className = "pill pill-unavailable";
      }
      if (gpuEl) {
        if (state.probes.gpuRenderer) {
          gpuEl.textContent = state.probes.gpuRenderer;
          gpuEl.title = state.probes.gpuRenderer;
          gpuEl.className = "truncate";
        } else {
          gpuEl.textContent = "Unavailable";
          gpuEl.className = "unavailable-text";
        }
      }
      if (gpuTempEl) {
        gpuTempEl.textContent = "Unavailable";
        gpuTempEl.className = "unavailable-text";
      }
      if (gpuDriverEl) {
        gpuDriverEl.textContent = "Unavailable";
        gpuDriverEl.className = "unavailable-text";
      }
      if (gpuSourceEl) gpuSourceEl.textContent = state.probes.webglSupported ? "WebGL Context" : "Unavailable";
    }

    // 3. RAM Card
    const ramPill = document.getElementById("ram-pill");
    const ramUsageEl = document.getElementById("ram-usage-value");
    const ramEl = document.getElementById("ram-device-value");
    const ramSourceEl = document.getElementById("ram-source-value");
    const localBackendActive = isLoopbackApiUrl(state.settings.apiBaseUrl);

    if (localBackendActive && sys?.memory?.supported) {
      const mem = sys.memory;
      setRadialMeter("ram-radial", "ram-meter-fill", "ram-radial-value", mem.percent_used);
      if (ramPill) {
        ramPill.textContent = `${mem.total_gb} GB Total`;
        ramPill.className = "pill pill-ok";
      }
      if (ramUsageEl) {
        ramUsageEl.textContent = `${mem.used_gb} / ${mem.total_gb} GB`;
        ramUsageEl.className = "";
      }
      if (ramEl) {
        ramEl.textContent = `${mem.available_gb} GB free`;
        ramEl.className = "";
      }
      if (ramSourceEl) ramSourceEl.textContent = isDesktopMode() ? "Windows Host / psutil" : "FastAPI / psutil";
    } else {
      setRadialMeter("ram-radial", "ram-meter-fill", "ram-radial-value", null);
      if (ramPill) {
        ramPill.textContent = localBackendActive ? "Live Usage N/A" : "Browser Estimate";
        ramPill.className = "pill pill-unavailable";
      }
      if (ramUsageEl) {
        ramUsageEl.textContent = "Unavailable";
        ramUsageEl.className = "unavailable-text";
      }
      if (ramEl) {
        if (state.probes.deviceMemoryGb !== null) {
          ramEl.textContent = `~${state.probes.deviceMemoryGb} GB (Browser Cap)`;
          ramEl.className = "";
        } else {
          ramEl.textContent = "Unavailable";
          ramEl.className = "unavailable-text";
        }
      }
      if (ramSourceEl) {
        ramSourceEl.textContent = localBackendActive ? "Browser Hint" : "Visitor Device (Remote Host RAM Excluded)";
      }
    }

    // 4. Battery Card (prefer backend psutil, fallback to Browser Battery API)
    const batPill = document.getElementById("battery-pill");
    const batState = document.getElementById("battery-state-value");
    const batSource = document.getElementById("battery-source-value");
    const backendBat = sys?.battery;

    if (backendBat?.supported && backendBat.percent !== null) {
      setRadialMeter("battery-radial", "battery-meter-fill", "battery-radial-value", backendBat.percent);
      if (batPill) {
        batPill.textContent = backendBat.power_plugged ? "Charging / AC" : "Discharging";
        batPill.className = "pill pill-ok";
      }
      if (batState) {
        batState.textContent = backendBat.time_remaining_note || (backendBat.power_plugged ? "AC Power" : "On Battery");
        batState.className = "";
      }
      if (batSource) batSource.textContent = "FastAPI / psutil";
    } else if (state.probes.batterySupported && state.probes.batteryLevelPct !== null) {
      setRadialMeter("battery-radial", "battery-meter-fill", "battery-radial-value", state.probes.batteryLevelPct);
      if (batPill) {
        batPill.textContent = state.probes.batteryCharging ? "Charging" : "Discharging";
        batPill.className = "pill pill-ok";
      }
      if (batState) {
        batState.textContent = state.probes.batteryCharging ? "AC / Charging" : "On Battery";
        batState.className = "";
      }
      if (batSource) batSource.textContent = "Browser Battery API";
    } else {
      setRadialMeter("battery-radial", "battery-meter-fill", "battery-radial-value", null);
      if (batPill) {
        batPill.textContent = "Unavailable";
        batPill.className = "pill pill-unavailable";
      }
      if (batState) {
        batState.textContent = "Unavailable";
        batState.className = "unavailable-text";
      }
      if (batSource) batSource.textContent = "Not Detected";
    }
  }

  function renderLatencyChart() {
    const lineEl = document.getElementById("latency-line");
    const areaEl = document.getElementById("latency-area");
    const pointsEl = document.getElementById("latency-points");
    if (!lineEl || !areaEl || !pointsEl) return;

    pointsEl.innerHTML = "";
    const data = state.latencyHistory;
    if (data.length === 0) {
      lineEl.setAttribute("d", "");
      areaEl.setAttribute("d", "");
      return;
    }

    const width = 320;
    const height = 110;
    const padY = 14;
    const maxVal = Math.max(...data, 20);
    const stepX = data.length > 1 ? width / (data.length - 1) : width;

    const coords = data.map((val, idx) => {
      const x = data.length === 1 ? width / 2 : idx * stepX;
      const normalized = val / maxVal;
      const y = height - padY - normalized * (height - padY * 2);
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), val };
    });

    const linePath = coords.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ");
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${height} L ${coords[0].x} ${height} Z`;

    lineEl.setAttribute("d", linePath);
    areaEl.setAttribute("d", areaPath);

    coords.forEach((pt) => {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", String(pt.x));
      circle.setAttribute("cy", String(pt.y));
      circle.setAttribute("r", "3.2");
      circle.setAttribute("fill", "var(--accent-cyan)");
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = `${pt.val} ms`;
      circle.appendChild(title);
      pointsEl.appendChild(circle);
    });
  }

  function renderReadinessBar() {
    const sys = state.systemDiagnostics;
    const channels = [
      state.apiStatus.online,
      state.apiStatus.database === "connected",
      Boolean(sys?.cpu?.processor_name && sys.cpu.processor_name !== "Unavailable") || state.probes.cpuThreads !== null,
      Boolean(sys?.memory?.supported),
      Boolean(sys?.disks?.summary?.accessible_count > 0),
      Boolean(sys?.gpu?.supported) || state.probes.webglSupported,
      Boolean(sys?.battery?.supported) || state.probes.batterySupported,
      Boolean(state.networkDiagnostics && !state.networkDiagnostics.error),
    ];
    const activeCount = channels.filter(Boolean).length;
    const pct = Math.round((activeCount / channels.length) * 100);

    const ratioEl = document.getElementById("readiness-ratio");
    const barEl = document.getElementById("readiness-bar");
    if (ratioEl) ratioEl.textContent = `${activeCount} / ${channels.length} Active`;
    if (barEl) barEl.style.width = `${pct}%`;
  }

  function renderActivity() {
    const list = document.getElementById("recent-activity-list");
    if (!list) return;
    list.innerHTML = "";

    if (state.activity.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = "No activity recorded yet. Run a diagnostic probe or sync telemetry.";
      list.appendChild(empty);
      return;
    }

    state.activity.slice(0, 12).forEach((item) => {
      const li = document.createElement("li");
      li.className = "activity-item";

      const main = document.createElement("div");
      main.className = "activity-main";

      const tag = document.createElement("span");
      tag.className = `activity-tag ${item.level === "err" ? "err" : item.level === "warn" ? "warn" : ""}`;
      tag.textContent = item.tag;

      const msg = document.createElement("span");
      msg.textContent = item.message;

      const time = document.createElement("span");
      time.className = "activity-time";
      time.textContent = item.time;

      main.appendChild(tag);
      main.appendChild(msg);
      li.appendChild(main);
      li.appendChild(time);
      list.appendChild(li);
    });
  }

  function appendDiagRows(container, rows) {
    if (!container) return;
    container.innerHTML = "";
    rows.forEach((row) => {
      const div = document.createElement("div");
      div.className = "diag-row";

      const span = document.createElement("span");
      span.textContent = row.label;

      const strong = document.createElement("strong");
      strong.textContent = row.value;
      if (!row.available) strong.className = "unavailable-text";

      div.appendChild(span);
      div.appendChild(strong);
      container.appendChild(div);
    });
  }

  function renderDiagnosticsView() {
    const sys = state.systemDiagnostics;

    // 1. System, CPU, RAM & GPU table
    const sysPill = document.getElementById("diag-sys-pill");
    const sysTable = document.getElementById("diag-live-table");
    if (sys) {
      if (sysPill) {
        sysPill.textContent = "Live Host Telemetry";
        sysPill.className = "pill pill-ok";
      }
      const gpuList = sys.gpu?.supported
        ? sys.gpu.adapters.map((g) => `${g.name}${g.driver_version ? ` (${g.driver_version})` : ""}`).join(", ")
        : "Unavailable";
      const freqText = sys.cpu?.frequency?.current_mhz ? `${Math.round(sys.cpu.frequency.current_mhz)} MHz` : "Unavailable";

      appendDiagRows(sysTable, [
        { label: "Operating System", value: `${sys.os.system} ${sys.os.release} (${sys.os.architecture})`, available: true },
        { label: "Platform String", value: sys.os.platform, available: true },
        { label: "Hostname", value: sys.os.hostname, available: true },
        { label: "Processor", value: sys.cpu.processor_name, available: sys.cpu.processor_name !== "Unavailable" },
        {
          label: "CPU Cores & Live Load",
          value: `${sys.cpu.physical_cores ?? "?"} physical / ${sys.cpu.logical_cores ?? "?"} logical (${sys.cpu.usage_percent ?? "N/A"}%)`,
          available: sys.cpu.logical_cores !== null,
        },
        { label: "CPU Clock Frequency", value: freqText, available: Boolean(sys.cpu?.frequency?.current_mhz) },
        {
          label: isLoopbackApiUrl(state.settings.apiBaseUrl) ? "Host Memory (RAM)" : "Backend Server Memory (RAM)",
          value: sys.memory.supported ? `${sys.memory.used_gb} GB / ${sys.memory.total_gb} GB (${sys.memory.percent_used}%)` : "Unavailable",
          available: sys.memory.supported,
        },
        {
          label: "Client Memory Estimate",
          value: state.probes.deviceMemoryGb !== null ? `~${state.probes.deviceMemoryGb} GB (Browser Cap)` : "Unavailable",
          available: state.probes.deviceMemoryGb !== null,
        },
        { label: "GPU Adapter(s)", value: gpuList, available: Boolean(sys.gpu?.supported) },
        {
          label: "Battery",
          value: sys.battery.supported
            ? `${sys.battery.percent}% (${sys.battery.status}${sys.battery.time_remaining_note ? `, ${sys.battery.time_remaining_note}` : ""})`
            : "Unavailable",
          available: sys.battery.supported,
        },
      ]);
    } else {
      if (sysPill) {
        sysPill.textContent = "Backend Offline";
        sysPill.className = "pill pill-danger";
      }
      appendDiagRows(sysTable, [
        { label: "FastAPI System Diagnostics", value: "Unavailable (API Offline)", available: false },
        { label: "Browser Logical CPU Threads", value: state.probes.cpuThreads ? `${state.probes.cpuThreads} threads` : "Unavailable", available: state.probes.cpuThreads !== null },
        { label: "WebGL Renderer", value: state.probes.gpuRenderer || "Unavailable", available: state.probes.webglSupported },
      ]);
    }

    // 2. Storage & Disk Partitions
    const diskPill = document.getElementById("diag-disk-pill");
    const diskList = document.getElementById("diag-disk-list");
    if (diskList) {
      diskList.innerHTML = "";
      if (sys?.disks?.supported && sys.disks.partitions.length > 0) {
        if (diskPill) {
          diskPill.textContent = `${sys.disks.summary.accessible_count} Mounted`;
          diskPill.className = "pill pill-ok";
        }
        sys.disks.partitions.forEach((part) => {
          const item = document.createElement("div");
          item.className = "disk-item";

          const top = document.createElement("div");
          top.className = "disk-top";
          const name = document.createElement("strong");
          name.textContent = `${part.mountpoint} (${part.fstype || "No Media"})`;
          const status = document.createElement("span");
          if (part.accessible) {
            status.textContent = `${part.free_gb} GB free / ${part.total_gb} GB`;
          } else {
            status.textContent = "Unavailable (Unmounted)";
            status.className = "unavailable-text";
          }
          top.appendChild(name);
          top.appendChild(status);
          item.appendChild(top);

          if (part.accessible && part.percent_used !== null) {
            const track = document.createElement("div");
            track.className = "progress-track";
            const fill = document.createElement("div");
            fill.className = "progress-fill";
            fill.style.width = `${part.percent_used}%`;
            track.appendChild(fill);
            item.appendChild(track);

            const meta = document.createElement("div");
            meta.className = "disk-meta";
            meta.textContent = `Used: ${part.used_gb} GB (${part.percent_used}%)`;
            item.appendChild(meta);
          }

          diskList.appendChild(item);
        });
      } else {
        if (diskPill) {
          diskPill.textContent = "Unavailable";
          diskPill.className = "pill pill-unavailable";
        }
        appendDiagRows(diskList, [
          { label: "Host Disk Telemetry", value: "Unavailable (API Offline)", available: false },
        ]);
      }
    }

    // 3. Browser Display Diagnostics
    const disp = state.displayDiagnostics;
    appendDiagRows(document.getElementById("diag-display-table"), [
      { label: "Screen Resolution", value: disp.screenResolution, available: true },
      { label: "Available Desktop Area", value: disp.availableArea, available: true },
      { label: "Browser Viewport", value: disp.viewportSize, available: true },
      { label: "Pixel Ratio / Scale", value: `${disp.pixelRatio}x`, available: true },
      { label: "Color Depth", value: disp.colorDepth ? `${disp.colorDepth}-bit` : "Unavailable", available: Boolean(disp.colorDepth) },
      { label: "Color Gamut / HDR", value: `${disp.colorGamut} · HDR: ${disp.hdrSupported ? "Supported" : "SDR"}`, available: true },
      { label: "Orientation", value: disp.orientation, available: disp.orientation !== "Unavailable" },
      {
        label: "Refresh Rate (rAF Estimate)",
        value: disp.estimatedRefreshHz ? `~${disp.estimatedRefreshHz} Hz` : "Click 'Measure Hz'",
        available: Boolean(disp.estimatedRefreshHz),
      },
    ]);

    // 4. Network Connectivity & Latency
    const netPill = document.getElementById("diag-net-pill");
    const netTable = document.getElementById("diag-network-table");
    const net = state.networkDiagnostics;
    if (!net) {
      if (netPill) {
        netPill.textContent = "Pending";
        netPill.className = "pill pill-neutral";
      }
      appendDiagRows(netTable, [
        { label: "Browser Online State", value: navigator.onLine ? "Online" : "Offline", available: navigator.onLine },
        { label: "Network Latency Test", value: "Click 'Test Network Latency'", available: false },
      ]);
    } else if (net.error) {
      if (netPill) {
        netPill.textContent = "API Offline";
        netPill.className = "pill pill-danger";
      }
      appendDiagRows(netTable, [
        { label: "Backend Network Probe", value: `Unavailable (${net.error})`, available: false },
        { label: "Browser Online State", value: navigator.onLine ? "Online" : "Offline", available: navigator.onLine },
      ]);
    } else {
      if (netPill) {
        netPill.textContent = net.internet_reachable ? "Connected" : "No Internet";
        netPill.className = `pill ${net.internet_reachable ? "pill-ok" : "pill-danger"}`;
      }
      const rows = [
        { label: "Internet Reachable", value: net.internet_reachable ? "Yes" : "No", available: Boolean(net.internet_reachable) },
        {
          label: "Browser → FastAPI RTT",
          value: net.browser_to_api_rtt_ms !== null ? `${net.browser_to_api_rtt_ms} ms` : "Unavailable",
          available: net.browser_to_api_rtt_ms !== null,
        },
        {
          label: `DNS Lookup (${net.dns_probe.hostname})`,
          value: net.dns_probe.ok ? `${net.dns_probe.latency_ms} ms (${net.dns_probe.resolved_ip})` : "Failed",
          available: net.dns_probe.ok,
        },
      ];
      (net.tcp_probes || []).forEach((probe) => {
        rows.push({
          label: `TCP Probe ${probe.label} (${probe.host}:${probe.port})`,
          value: probe.ok ? `${probe.latency_ms} ms` : `Unreachable (${probe.error || "timeout"})`,
          available: probe.ok,
        });
      });
      const upIfaces = (net.interfaces?.interfaces || [])
        .filter((i) => i.is_up && i.ipv4.length > 0)
        .map((i) => `${i.name}: ${i.ipv4[0]}`);
      rows.push({
        label: "Active IPv4 Interfaces",
        value: upIfaces.length > 0 ? upIfaces.join(" | ") : "None detected",
        available: upIfaces.length > 0,
      });
      appendDiagRows(netTable, rows);
    }

    // 5. Thermal Sensors & Temperature Status
    const thermalPill = document.getElementById("diag-thermal-pill");
    const thermalUpdatedEl = document.getElementById("diag-thermal-updated");
    const thermalTable = document.getElementById("diag-thermal-table");
    if (sys) {
      const cpuTempOk = Boolean(sys.cpu?.temperature_available && sys.cpu?.temperature_celsius !== null);
      const gpus = sys.gpu?.adapters || [];
      const anyGpuTempOk = gpus.some((g) => g.temperature_available && g.temperature_celsius !== null);
      const lastUpdatedStr = sys.collected_at ? formatDateTime(sys.collected_at) : formatTime();

      if (thermalUpdatedEl) {
        thermalUpdatedEl.textContent = `Last updated: ${lastUpdatedStr}`;
      }
      if (thermalPill) {
        if (cpuTempOk && anyGpuTempOk) {
          thermalPill.textContent = "CPU & GPU Active";
          thermalPill.className = "pill pill-ok";
        } else if (cpuTempOk || anyGpuTempOk) {
          thermalPill.textContent = "Partial Sensors";
          thermalPill.className = "pill pill-ok";
        } else {
          thermalPill.textContent = "Sensors Unavailable";
          thermalPill.className = "pill pill-unavailable";
        }
      }

      const thermalRows = [
        {
          label: `CPU Thermal Reading (${sys.cpu?.temperature_scope || "Sensor"})`,
          value: cpuTempOk ? `${sys.cpu.temperature_celsius} °C` : "Unavailable",
          available: cpuTempOk,
        },
        {
          label: "CPU Sensor Source",
          value: sys.cpu?.temperature_source || "Unavailable",
          available: cpuTempOk,
        },
      ];

      if (gpus.length > 0) {
        gpus.forEach((gpu, idx) => {
          const gOk = Boolean(gpu.temperature_available && gpu.temperature_celsius !== null);
          thermalRows.push({
            label: `GPU #${idx + 1} (${gpu.vendor || "GPU"}: ${gpu.name})`,
            value: gOk ? `${gpu.temperature_celsius} °C (${gpu.temperature_source})` : "Unavailable",
            available: gOk,
          });
          if (!gOk && gpu.temperature_note) {
            thermalRows.push({
              label: `GPU #${idx + 1} Sensor Note`,
              value: gpu.temperature_note,
              available: false,
            });
          }
        });
      } else {
        thermalRows.push({ label: "GPU Thermal Sensor", value: "Unavailable", available: false });
      }

      if (sys.cpu?.temperature_note) {
        thermalRows.push({
          label: "CPU Sensor Note",
          value: sys.cpu.temperature_note,
          available: cpuTempOk,
        });
      }
      appendDiagRows(thermalTable, thermalRows);
    } else {
      if (thermalPill) {
        thermalPill.textContent = "API Offline";
        thermalPill.className = "pill pill-danger";
      }
      appendDiagRows(thermalTable, [
        { label: "CPU Temperature", value: "Unavailable (API Offline)", available: false },
        { label: "GPU Temperature", value: "Unavailable (API Offline)", available: false },
      ]);
    }

    // 6. Unavailable Hardware Sensors
    const unavailableList = sys?.unavailable_metrics || [
      "CPU package temperature (not exposed by Windows psutil)",
      "GPU core temperature & live utilization",
      "Fan RPM & thermal throttling flags",
      "NVMe / SSD SMART wear & temperature",
      "Battery wear level & cycle count",
    ];
    appendDiagRows(
      document.getElementById("diag-unavailable-table"),
      unavailableList.map((metric) => ({ label: metric, value: "Unavailable", available: false }))
    );
  }

  /* ==================== BROWSER BENCHMARK LAB (CPU + RAM) ==================== */
  function getLatestBenchmarks() {
    const latestCpu = state.benchmarkHistory.find((entry) => entry.type === "Browser CPU") || null;
    const latestRam = state.benchmarkHistory.find((entry) => entry.type === "Browser RAM") || null;
    return { latestCpu, latestRam };
  }

  function recordBenchmarkRun(entry) {
    state.benchmarkHistory.unshift(entry);
    if (state.benchmarkHistory.length > 30) {
      state.benchmarkHistory.length = 30;
    }
    saveJson(STORAGE_KEYS.BENCH_HISTORY, state.benchmarkHistory);
    renderBenchmarkSummary();
    renderBenchmarkHistory();

    const summary =
      entry.type === "Browser CPU"
        ? `${entry.opsPerSec.toLocaleString()} ops/s @ ${entry.fps} FPS (${entry.durationSec}s)`
        : `${entry.throughputMbPerSec.toLocaleString()} MB/s (${entry.bufferMb} MB cap, ${entry.durationSec}s)`;

    saveHistoryEntry({
      test_name: `${entry.type} Benchmark`,
      category: "benchmark",
      result_summary: summary,
      status: entry.status,
      details: entry,
    });
  }

  function renderBenchmarkSummary() {
    const { latestCpu, latestRam } = getLatestBenchmarks();
    const ovScore = document.getElementById("overview-bench-score");
    const ovRam = document.getElementById("overview-bench-ram");

    if (ovScore) {
      ovScore.textContent = latestCpu ? `${latestCpu.opsPerSec.toLocaleString()} ops/s` : "Not Run";
    }
    if (ovRam) {
      ovRam.textContent = latestRam ? `${latestRam.throughputMbPerSec.toLocaleString()} MB/s` : "Not Run";
    }
  }

  function renderBenchmarkHistory() {
    const wrap = document.getElementById("bench-history-wrap");
    const countPill = document.getElementById("bench-history-count");
    if (!wrap) return;
    wrap.innerHTML = "";

    if (countPill) {
      countPill.textContent = `${state.benchmarkHistory.length} Run${state.benchmarkHistory.length === 1 ? "" : "s"}`;
    }

    if (state.benchmarkHistory.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No benchmark runs saved yet. Start a Browser CPU or Browser RAM test above.";
      wrap.appendChild(empty);
      return;
    }

    const table = document.createElement("table");
    table.className = "compare-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["Test Type", "Primary Score", "Details", "Status", "Time"].forEach((col) => {
      const th = document.createElement("th");
      th.textContent = col;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    state.benchmarkHistory.slice(0, 15).forEach((run) => {
      const tr = document.createElement("tr");
      const scoreText =
        run.type === "Browser CPU"
          ? `${run.opsPerSec.toLocaleString()} ops/s`
          : `${run.throughputMbPerSec.toLocaleString()} MB/s`;
      const detailsText =
        run.type === "Browser CPU"
          ? `${run.durationSec}s · ${run.fps} FPS · ${run.totalOps.toLocaleString()} ops`
          : `${run.bufferMb} MB cap · ${run.processedMb.toLocaleString()} MB in ${run.durationSec}s`;

      [run.type, scoreText, detailsText, run.status, formatDateTime(run.timestamp)].forEach((val) => {
        const td = document.createElement("td");
        td.textContent = String(val);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
  }

  function startCpuBenchmark() {
    if (state.cpuBenchControl.running) return;
    const durationSelect = document.getElementById("bench-cpu-duration");
    const targetDurationMs = Math.min(10000, Math.max(1000, Number(durationSelect?.value || 2000)));

    state.cpuBenchControl.running = true;
    state.cpuBenchControl.stopRequested = false;

    const startBtn = document.getElementById("run-cpu-bench-btn");
    const stopBtn = document.getElementById("stop-cpu-bench-btn");
    const statusText = document.getElementById("cpu-bench-status-text");
    const elapsedText = document.getElementById("cpu-bench-elapsed");
    const bar = document.getElementById("cpu-bench-progress-bar");
    const opsSecEl = document.getElementById("bench-cpu-ops-sec");
    const fpsEl = document.getElementById("bench-cpu-fps");
    const totalOpsEl = document.getElementById("bench-cpu-total-ops");
    const canvas = document.getElementById("bench-visualizer");
    const ctx = canvas ? canvas.getContext("2d") : null;

    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;
    if (statusText) statusText.textContent = "Running repeatable JS compute workload...";

    const startTime = performance.now();
    let totalOps = 0;
    let frameCount = 0;
    const frameBars = [];

    function finish(stoppedEarly) {
      state.cpuBenchControl.running = false;
      state.cpuBenchControl.stopRequested = false;
      state.cpuBenchControl.rafId = null;

      const finalElapsedMs = Math.max(1, performance.now() - startTime);
      const durationSec = Number((finalElapsedMs / 1000).toFixed(2));
      const opsPerSec = Math.round((totalOps / finalElapsedMs) * 1000);
      const fps = Math.round((frameCount / finalElapsedMs) * 1000);
      const statusLabel = stoppedEarly ? "Stopped" : "Completed";

      if (opsSecEl) opsSecEl.textContent = `${opsPerSec.toLocaleString()} ops/s`;
      if (fpsEl) fpsEl.textContent = `${fps} FPS`;
      if (totalOpsEl) totalOpsEl.textContent = `${durationSec}s · ${totalOps.toLocaleString()}`;
      if (statusText) {
        statusText.textContent = stoppedEarly
          ? `Stopped at ${durationSec}s (${opsPerSec.toLocaleString()} ops/s)`
          : `Completed ${durationSec}s CPU workload`;
      }
      if (startBtn) startBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;

      recordBenchmarkRun({
        id: `CPU-${Date.now().toString().slice(-6)}`,
        type: "Browser CPU",
        opsPerSec,
        totalOps,
        fps,
        durationSec,
        status: statusLabel,
        note: "Browser JS compute workload (not native C++/OS CPU benchmark)",
        timestamp: new Date().toISOString(),
      });

      addActivity("BENCH", `Browser CPU (${statusLabel}): ${opsPerSec.toLocaleString()} ops/s @ ${fps} FPS`);
    }

    function step(now) {
      if (state.cpuBenchControl.stopRequested) {
        finish(true);
        return;
      }

      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / targetDurationMs);
      frameCount += 1;

      const burstStart = performance.now();
      let acc = 0;
      let burstOps = 0;
      while (performance.now() - burstStart < 6) {
        for (let i = 0; i < 2000; i += 1) {
          acc += Math.sqrt((i + 1) * 1.37) * Math.sin(i * 0.01);
          burstOps += 1;
        }
      }
      if (acc === -999999) console.log(acc);
      totalOps += burstOps;

      frameBars.push(burstOps);
      if (frameBars.length > 48) frameBars.shift();
      if (ctx && canvas) {
        drawBenchmarkCanvas(ctx, canvas.width, canvas.height, frameBars);
      }

      const pct = Math.round(progress * 100);
      const secStr = (elapsed / 1000).toFixed(2);
      if (elapsedText) elapsedText.textContent = `${secStr}s · ${pct}%`;
      if (bar) bar.style.width = `${pct}%`;

      if (elapsed < targetDurationMs) {
        state.cpuBenchControl.rafId = requestAnimationFrame(step);
      } else {
        if (elapsedText) elapsedText.textContent = `${(targetDurationMs / 1000).toFixed(2)}s · 100%`;
        if (bar) bar.style.width = "100%";
        finish(false);
      }
    }

    state.cpuBenchControl.rafId = requestAnimationFrame(step);
  }

  function stopCpuBenchmark() {
    if (!state.cpuBenchControl.running) return;
    state.cpuBenchControl.stopRequested = true;
  }

  function startRamBenchmark() {
    if (state.ramBenchControl.running) return;
    const sizeSelect = document.getElementById("bench-ram-size");
    const durationSelect = document.getElementById("bench-ram-duration");
    // Enforce strict 64 MB maximum safety allocation cap
    const bufferMb = Math.min(64, Math.max(8, Number(sizeSelect?.value || 16)));
    const targetDurationMs = Math.min(8000, Math.max(1000, Number(durationSelect?.value || 2000)));

    state.ramBenchControl.running = true;
    state.ramBenchControl.stopRequested = false;

    const startBtn = document.getElementById("run-ram-bench-btn");
    const stopBtn = document.getElementById("stop-ram-bench-btn");
    const statusText = document.getElementById("ram-bench-status-text");
    const elapsedText = document.getElementById("ram-bench-elapsed");
    const bar = document.getElementById("ram-bench-progress-bar");
    const throughputEl = document.getElementById("bench-ram-throughput");
    const processedEl = document.getElementById("bench-ram-processed");
    const durationValEl = document.getElementById("bench-ram-duration-val");

    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;
    if (statusText) statusText.textContent = `Allocating bounded ${bufferMb} MB Float64Array...`;

    let buffer = null;
    try {
      const elementCount = Math.floor((bufferMb * 1024 * 1024) / 8);
      buffer = new Float64Array(elementCount);
    } catch (err) {
      state.ramBenchControl.running = false;
      if (startBtn) startBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
      if (statusText) statusText.textContent = `Allocation blocked safely (${err.message})`;
      addActivity("BENCH", `Browser RAM test aborted (${err.message})`, "err");
      return;
    }

    const startTime = performance.now();
    let totalBytesProcessed = 0;
    let cursor = 0;
    const CHUNK_ELEMENTS = 262144; // 2 MB slice per tick to keep UI responsive

    function finish(stoppedEarly) {
      buffer = null; // Release typed array reference immediately
      state.ramBenchControl.running = false;
      state.ramBenchControl.stopRequested = false;
      state.ramBenchControl.timerId = null;

      const finalElapsedMs = Math.max(1, performance.now() - startTime);
      const durationSec = Number((finalElapsedMs / 1000).toFixed(2));
      const processedMb = Math.round(totalBytesProcessed / (1024 * 1024));
      const throughputMbPerSec = Math.round((totalBytesProcessed / (1024 * 1024)) / (finalElapsedMs / 1000));
      const statusLabel = stoppedEarly ? "Stopped" : "Completed";

      if (throughputEl) throughputEl.textContent = `${throughputMbPerSec.toLocaleString()} MB/s`;
      if (processedEl) processedEl.textContent = `${processedMb.toLocaleString()} MB`;
      if (durationValEl) durationValEl.textContent = `${bufferMb} MB · ${durationSec}s`;
      if (statusText) {
        statusText.textContent = stoppedEarly
          ? `Stopped & freed ${bufferMb} MB buffer (${throughputMbPerSec.toLocaleString()} MB/s)`
          : `Completed (${throughputMbPerSec.toLocaleString()} MB/s browser memory throughput)`;
      }
      if (startBtn) startBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;

      recordBenchmarkRun({
        id: `RAM-${Date.now().toString().slice(-6)}`,
        type: "Browser RAM",
        throughputMbPerSec,
        processedMb,
        bufferMb,
        durationSec,
        status: statusLabel,
        note: "Browser JS TypedArray throughput (not physical RAM hardware bandwidth)",
        timestamp: new Date().toISOString(),
      });

      addActivity("BENCH", `Browser RAM (${statusLabel}): ${throughputMbPerSec.toLocaleString()} MB/s (${bufferMb} MB cap)`);
    }

    function runSlice() {
      if (state.ramBenchControl.stopRequested) {
        finish(true);
        return;
      }

      const len = buffer.length;
      const end = Math.min(len, cursor + CHUNK_ELEMENTS);
      let checksum = 0;

      // Write + Read sequential pass
      for (let i = cursor; i < end; i += 1) {
        buffer[i] = (i & 255) * 0.5;
        checksum += buffer[i];
      }
      if (checksum === -999999) console.log(checksum);

      totalBytesProcessed += (end - cursor) * 8 * 2; // 8 bytes write + 8 bytes read
      cursor = end >= len ? 0 : end;

      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / targetDurationMs);
      const pct = Math.round(progress * 100);
      if (elapsedText) elapsedText.textContent = `${(elapsed / 1000).toFixed(2)}s · ${pct}%`;
      if (bar) bar.style.width = `${pct}%`;

      if (elapsed < targetDurationMs) {
        state.ramBenchControl.timerId = setTimeout(runSlice, 0);
      } else {
        if (elapsedText) elapsedText.textContent = `${(targetDurationMs / 1000).toFixed(2)}s · 100%`;
        if (bar) bar.style.width = "100%";
        finish(false);
      }
    }

    if (statusText) statusText.textContent = `Processing ${bufferMb} MB TypedArray buffer...`;
    state.ramBenchControl.timerId = setTimeout(runSlice, 0);
  }

  function stopRamBenchmark() {
    if (!state.ramBenchControl.running) return;
    state.ramBenchControl.stopRequested = true;
  }

  function exportBenchmarksJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      disclaimer: "Browser runtime JavaScript CPU and TypedArray memory metrics; not native hardware benchmarks.",
      runs: state.benchmarkHistory,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `laptoplab-benchmarks-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    addActivity("EXPORT", "Downloaded benchmark results JSON");
  }

  function drawBenchmarkCanvas(ctx, width, height, bars) {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "rgba(9, 12, 18, 0.9)";
    ctx.fillRect(0, 0, width, height);

    const maxBar = Math.max(...bars, 1);
    const slotW = width / 48;

    bars.forEach((val, idx) => {
      const h = Math.max(6, (val / maxBar) * (height - 24));
      const x = idx * slotW + 2;
      const y = height - h - 8;

      const grad = ctx.createLinearGradient(x, y, x, height);
      grad.addColorStop(0, "#00f0ff");
      grad.addColorStop(1, "#a855f7");
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, Math.max(3, slotW - 4), h);
    });
  }

  /* ==================== LAPTOP DATABASE & COMPARISON ENGINE ==================== */
  function setLaptopsBanner(message, type = "") {
    const banner = document.getElementById("laptops-status-banner");
    if (!banner) return;
    if (!message) {
      banner.hidden = true;
      banner.textContent = "";
      banner.className = "status-banner";
      return;
    }
    banner.hidden = false;
    banner.textContent = message;
    banner.className = `status-banner ${type}`.trim();
  }

  function buildLaptopQueryString() {
    const params = new URLSearchParams();
    const search = document.getElementById("filter-search")?.value.trim();
    const brand = document.getElementById("filter-brand")?.value.trim();
    const cpu = document.getElementById("filter-cpu")?.value.trim();
    const gpu = document.getElementById("filter-gpu")?.value.trim();
    const maxPrice = document.getElementById("filter-max-price")?.value.trim();

    if (search) params.set("search", search);
    if (brand) params.set("brand", brand);
    if (cpu) params.set("cpu", cpu);
    if (gpu) params.set("gpu", gpu);
    if (maxPrice !== "" && maxPrice !== undefined && !Number.isNaN(Number(maxPrice))) {
      params.set("max_price", maxPrice);
    }
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  }

  async function fetchLaptops(showBanner = false) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const pill = document.getElementById("catalog-total-pill");
    state.laptopsLoading = true;
    state.laptopsError = null;

    if (pill) {
      pill.textContent = "Loading...";
      pill.className = "pill pill-neutral";
    }
    renderLaptopCatalog();

    try {
      const qs = buildLaptopQueryString();
      const response = await fetch(`${baseUrl}/api/laptops${qs}`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.laptops = await response.json();
      state.laptopsLoading = false;
      if (showBanner) {
        setLaptopsBanner(`Loaded ${state.laptops.length} laptop(s) from SQLite.`, "ok");
      } else {
        setLaptopsBanner("");
      }
      if (pill) {
        pill.textContent = `${state.laptops.length} Laptop${state.laptops.length === 1 ? "" : "s"}`;
        pill.className = "pill pill-ok";
      }
    } catch (err) {
      state.laptopsLoading = false;
      state.laptopsError = err.message;
      state.laptops = [];
      if (pill) {
        pill.textContent = "API Error";
        pill.className = "pill pill-danger";
      }
      setLaptopsBanner(`Failed to load laptops from ${baseUrl}/api/laptops (${err.message})`, "error");
    }

    renderLaptopCatalog();
    renderComparisonTable();
  }

  async function inspectLaptop(laptopId) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const detailCard = document.getElementById("laptop-detail-card");
    const detailTitle = document.getElementById("detail-laptop-title");
    const detailSub = document.getElementById("detail-laptop-subtitle");
    const detailGrid = document.getElementById("detail-laptop-grid");
    if (!detailCard || !detailGrid) return;

    try {
      const response = await fetch(`${baseUrl}/api/laptops/${laptopId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const item = await response.json();

      if (detailTitle) detailTitle.textContent = `${item.brand} ${item.model}`;
      if (detailSub) {
        detailSub.textContent = item.is_sample
          ? "Sample / Demo catalog record (approximate specs for comparison)"
          : "User-added SQLite laptop record";
      }
      appendDiagRows(detailGrid, [
        { label: "Database ID", value: `#${item.id}`, available: true },
        { label: "CPU", value: item.cpu, available: true },
        { label: "GPU", value: item.gpu, available: true },
        { label: "RAM", value: `${item.ram_gb} GB`, available: true },
        { label: "Storage", value: `${item.storage_gb} GB (${item.storage_type})`, available: true },
        { label: "Display", value: `${item.display} @ ${item.refresh_rate_hz} Hz`, available: true },
        { label: "Battery Capacity", value: item.battery_wh ? `${item.battery_wh} Wh` : "Unavailable", available: Boolean(item.battery_wh) },
        {
          label: item.is_sample ? "Approx. Price (Sample)" : "Approx. Price",
          value: item.approx_price_usd !== null && item.approx_price_usd !== undefined ? `$${item.approx_price_usd.toLocaleString()}` : "Unavailable",
          available: item.approx_price_usd !== null && item.approx_price_usd !== undefined,
        },
        { label: "Notes", value: item.notes || "None", available: Boolean(item.notes) },
      ]);
      detailCard.hidden = false;
    } catch (err) {
      setLaptopsBanner(`Failed to fetch laptop #${laptopId} (${err.message})`, "error");
    }
  }

  async function extractHttpErrorDetail(response) {
    try {
      const payload = await response.json();
      if (payload && typeof payload.detail === "string" && payload.detail.trim()) {
        return payload.detail.trim();
      }
    } catch {
      // Ignore non-JSON error responses
    }
    return `HTTP ${response.status}`;
  }

  async function deleteLaptopRecord(laptopId, label) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    try {
      const response = await fetch(`${baseUrl}/api/laptops/${laptopId}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await extractHttpErrorDetail(response));

      state.selectedCompareIds = state.selectedCompareIds.filter((id) => id !== laptopId);
      saveJson(STORAGE_KEYS.COMPARE_IDS, state.selectedCompareIds);
      addActivity("LAPTOP", `Deleted "${label}" (#${laptopId}) from SQLite`);
      await fetchLaptops(false);
      setLaptopsBanner(`Deleted "${label}" from SQLite.`, "ok");
    } catch (err) {
      setLaptopsBanner(`Delete failed for #${laptopId} (${err.message})`, "error");
    }
  }

  function toggleCompareSelection(laptopId) {
    const idx = state.selectedCompareIds.indexOf(laptopId);
    if (idx === -1) {
      state.selectedCompareIds.push(laptopId);
    } else {
      state.selectedCompareIds.splice(idx, 1);
    }
    saveJson(STORAGE_KEYS.COMPARE_IDS, state.selectedCompareIds);
    renderLaptopCatalog();
    renderComparisonTable();
  }

  function renderLaptopCatalog() {
    const wrap = document.getElementById("laptop-catalog-wrap");
    if (!wrap) return;
    wrap.innerHTML = "";

    if (state.laptopsLoading) {
      const loading = document.createElement("div");
      loading.className = "empty-state";
      loading.textContent = "Loading laptop catalog from FastAPI + SQLite...";
      wrap.appendChild(loading);
      return;
    }

    if (state.laptopsError) {
      const errBox = document.createElement("div");
      errBox.className = "empty-state";
      errBox.textContent = `Could not connect to laptop database (${state.laptopsError}).`;
      wrap.appendChild(errBox);
      return;
    }

    if (state.laptops.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No laptops matched your filters. Reset filters or add a new laptop below.";
      wrap.appendChild(empty);
      return;
    }

    const table = document.createElement("table");
    table.className = "compare-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["Compare", "Laptop", "CPU", "GPU", "RAM / Storage", "Display", "Battery", "Price", "Actions"].forEach((col) => {
      const th = document.createElement("th");
      th.textContent = col;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    state.laptops.forEach((laptop) => {
      const tr = document.createElement("tr");
      const isSelected = state.selectedCompareIds.includes(laptop.id);

      const cmpTd = document.createElement("td");
      const cmpBtn = document.createElement("button");
      cmpBtn.type = "button";
      cmpBtn.className = `btn btn-sm ${isSelected ? "btn-primary" : "btn-ghost"}`;
      cmpBtn.textContent = isSelected ? "Selected" : "Compare";
      cmpBtn.addEventListener("click", () => toggleCompareSelection(laptop.id));
      cmpTd.appendChild(cmpBtn);
      tr.appendChild(cmpTd);

      const modelTd = document.createElement("td");
      const nameStrong = document.createElement("strong");
      nameStrong.textContent = `${laptop.brand} ${laptop.model}`;
      modelTd.appendChild(nameStrong);
      if (laptop.is_sample) {
        const badge = document.createElement("span");
        badge.className = "sample-tag";
        badge.textContent = "Sample / Demo";
        modelTd.appendChild(badge);
      }
      tr.appendChild(modelTd);

      const cells = [
        laptop.cpu,
        laptop.gpu,
        `${laptop.ram_gb} GB / ${laptop.storage_gb} GB`,
        `${laptop.display} (${laptop.refresh_rate_hz} Hz)`,
        laptop.battery_wh ? `${laptop.battery_wh} Wh` : "Unavailable",
        laptop.approx_price_usd !== null && laptop.approx_price_usd !== undefined
          ? `$${laptop.approx_price_usd.toLocaleString()}${laptop.is_sample ? " (est.)" : ""}`
          : "Unavailable",
      ];
      cells.forEach((val) => {
        const td = document.createElement("td");
        td.textContent = val;
        if (val === "Unavailable") td.className = "unavailable-text";
        tr.appendChild(td);
      });

      const actTd = document.createElement("td");
      const actWrap = document.createElement("div");
      actWrap.className = "row-actions";

      const inspectBtn = document.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.className = "btn btn-sm btn-ghost";
      inspectBtn.textContent = "Inspect";
      inspectBtn.addEventListener("click", () => inspectLaptop(laptop.id));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-sm btn-ghost";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => deleteLaptopRecord(laptop.id, `${laptop.brand} ${laptop.model}`));

      actWrap.appendChild(inspectBtn);
      actWrap.appendChild(delBtn);
      actTd.appendChild(actWrap);
      tr.appendChild(actTd);

      tbody.appendChild(tr);
    });

    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
  }

  function renderComparisonTable() {
    const wrap = document.getElementById("compare-table-wrap");
    const countPill = document.getElementById("compare-count-pill");
    const diffPill = document.getElementById("compare-diff-pill");
    if (!wrap) return;
    wrap.innerHTML = "";

    const selectedLaptops = state.selectedCompareIds
      .map((id) => state.laptops.find((item) => item.id === id))
      .filter(Boolean);

    if (countPill) {
      countPill.textContent = `${selectedLaptops.length} Selected`;
      countPill.className = `pill ${selectedLaptops.length >= 2 ? "pill-ok" : "pill-neutral"}`;
    }

    if (selectedLaptops.length < 2) {
      if (diffPill) {
        diffPill.textContent = selectedLaptops.length === 1 ? "Select 1 more laptop" : "Select 2+ laptops";
        diffPill.className = "pill pill-neutral";
      }
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent =
        selectedLaptops.length === 1
          ? `1 laptop selected (${selectedLaptops[0].brand} ${selectedLaptops[0].model}). Select at least one more laptop in the inventory table above to compare specifications.`
          : "Select two or more laptops from the SQLite inventory above to compare specifications side-by-side.";
      wrap.appendChild(empty);
      return;
    }

    const specRows = [
      {
        label: "Data Origin",
        getDisplay: (l) => (l.is_sample ? "Sample / Demo Entry" : "User Added Record"),
        getNumeric: null,
      },
      { label: "CPU", getDisplay: (l) => l.cpu, getNumeric: null },
      { label: "GPU", getDisplay: (l) => l.gpu, getNumeric: null },
      {
        label: "Memory (RAM)",
        getDisplay: (l) => `${l.ram_gb} GB`,
        getNumeric: (l) => l.ram_gb,
        mode: "max",
        badge: "Highest RAM",
      },
      {
        label: "Storage",
        getDisplay: (l) => `${l.storage_gb} GB (${l.storage_type})`,
        getNumeric: (l) => l.storage_gb,
        mode: "max",
        badge: "Largest Storage",
      },
      { label: "Display", getDisplay: (l) => l.display, getNumeric: null },
      {
        label: "Refresh Rate",
        getDisplay: (l) => `${l.refresh_rate_hz} Hz`,
        getNumeric: (l) => l.refresh_rate_hz,
        mode: "max",
        badge: "Highest Hz",
      },
      {
        label: "Battery Capacity",
        getDisplay: (l) => (l.battery_wh ? `${l.battery_wh} Wh` : "Unavailable"),
        getNumeric: (l) => l.battery_wh ?? null,
        mode: "max",
        badge: "Largest Battery",
      },
      {
        label: "Approx. Price",
        getDisplay: (l) =>
          l.approx_price_usd !== null && l.approx_price_usd !== undefined
            ? `$${l.approx_price_usd.toLocaleString()}${l.is_sample ? " (sample)" : ""}`
            : "Unavailable",
        getNumeric: (l) =>
          l.approx_price_usd !== null && l.approx_price_usd !== undefined ? l.approx_price_usd : null,
        mode: "min",
        badge: "Lowest Price",
      },
    ];

    const table = document.createElement("table");
    table.className = "compare-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    const specTh = document.createElement("th");
    specTh.textContent = "Specification";
    headRow.appendChild(specTh);

    selectedLaptops.forEach((laptop) => {
      const th = document.createElement("th");
      th.textContent = `${laptop.brand} ${laptop.model}`;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    let diffCount = 0;

    specRows.forEach((spec) => {
      const tr = document.createElement("tr");
      const rawDisplays = selectedLaptops.map((l) => spec.getDisplay(l));
      const hasDifference = new Set(rawDisplays).size > 1;
      if (hasDifference) {
        tr.className = "diff-row";
        diffCount += 1;
      }

      const labelTd = document.createElement("td");
      const labelStrong = document.createElement("strong");
      labelStrong.textContent = spec.label;
      labelTd.appendChild(labelStrong);
      if (hasDifference) {
        const diffTag = document.createElement("span");
        diffTag.className = "diff-badge";
        diffTag.textContent = "Diff";
        labelTd.appendChild(diffTag);
      }
      tr.appendChild(labelTd);

      let targetValue = null;
      if (spec.getNumeric && hasDifference) {
        const nums = selectedLaptops.map(spec.getNumeric).filter((v) => typeof v === "number" && !Number.isNaN(v));
        if (nums.length >= 2 && new Set(nums).size > 1) {
          targetValue = spec.mode === "min" ? Math.min(...nums) : Math.max(...nums);
        }
      }

      selectedLaptops.forEach((laptop, idx) => {
        const td = document.createElement("td");
        const textVal = rawDisplays[idx];
        td.textContent = textVal;
        if (textVal === "Unavailable") {
          td.className = "unavailable-text";
        }
        if (targetValue !== null && spec.getNumeric(laptop) === targetValue) {
          const chip = document.createElement("span");
          chip.className = "winner-chip";
          chip.textContent = spec.badge;
          td.appendChild(chip);
        }
        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    });

    if (diffPill) {
      diffPill.textContent = `${diffCount} Spec Difference${diffCount === 1 ? "" : "s"}`;
      diffPill.className = "pill pill-ok";
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
  }

  /* ==================== HEALTH REPORTS & SQLITE TEST HISTORY ==================== */
  function setReportsBanner(message, type = "") {
    const banner = document.getElementById("reports-status-banner");
    if (!banner) return;
    if (!message) {
      banner.hidden = true;
      banner.textContent = "";
      banner.className = "status-banner";
      return;
    }
    banner.hidden = false;
    banner.textContent = message;
    banner.className = `status-banner ${type}`.trim();
  }

  async function saveHistoryEntry(payload) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    try {
      const response = await fetch(`${baseUrl}/api/history`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      await fetchTestHistory(false);
      return await response.json();
    } catch {
      return null;
    }
  }

  async function fetchTestHistory(showBanner = false) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const countPill = document.getElementById("reports-count-pill");
    state.historyLoading = true;
    state.historyError = null;
    if (countPill) {
      countPill.textContent = "Loading...";
      countPill.className = "pill pill-neutral";
    }
    renderReports();

    try {
      const params = new URLSearchParams();
      if (state.historyCategory && state.historyCategory !== "all") {
        params.set("category", state.historyCategory);
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      const response = await fetch(`${baseUrl}/api/history${qs}`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.reports = await response.json();
      state.historyLoading = false;

      if (state.benchmarkHistory.length === 0) {
        const syncedBench = state.reports
          .filter((item) => item.category === "benchmark" && item.details && item.details.type)
          .map((item) => item.details);
        if (syncedBench.length > 0) {
          state.benchmarkHistory = syncedBench.slice(0, 30);
          saveJson(STORAGE_KEYS.BENCH_HISTORY, state.benchmarkHistory);
          renderBenchmarkSummary();
          renderBenchmarkHistory();
        }
      }

      if (showBanner) {
        setReportsBanner(`Loaded ${state.reports.length} test history record(s) from SQLite.`, "ok");
      }
    } catch (err) {
      state.historyLoading = false;
      state.historyError = err.message;
      state.reports = [];
      if (showBanner) {
        setReportsBanner(`Failed to load SQLite test history (${err.message}).`, "error");
      }
    }
    renderReports();
  }

  async function viewHistoryDetails(entryId) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const card = document.getElementById("history-detail-card");
    const title = document.getElementById("history-detail-title");
    const sub = document.getElementById("history-detail-subtitle");
    const summaryEl = document.getElementById("history-detail-summary");
    const jsonEl = document.getElementById("history-detail-json");
    if (!card || !summaryEl || !jsonEl) return;

    try {
      const response = await fetch(`${baseUrl}/api/history/${entryId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const item = await response.json();

      if (title) title.textContent = `${item.test_name} (#${item.id})`;
      if (sub) sub.textContent = `Category: ${item.category} | Recorded: ${formatDateTime(item.created_at)}`;
      appendDiagRows(summaryEl, [
        { label: "Test Name", value: item.test_name, available: true },
        { label: "Category", value: item.category, available: true },
        { label: "Result / Score", value: item.result_summary, available: true },
        { label: "Status", value: item.status, available: true },
        { label: "Timestamp", value: formatDateTime(item.created_at), available: true },
      ]);
      jsonEl.textContent = item.details ? JSON.stringify(item.details, null, 2) : "No structured JSON payload attached.";
      card.hidden = false;
    } catch (err) {
      setReportsBanner(`Unable to load history item #${entryId} (${err.message}).`, "error");
    }
  }

  async function deleteHistoryItem(entryId, label) {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    try {
      const response = await fetch(`${baseUrl}/api/history/${entryId}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await extractHttpErrorDetail(response));
      const detailCard = document.getElementById("history-detail-card");
      if (detailCard && !detailCard.hidden) detailCard.hidden = true;
      await fetchTestHistory(false);
      setReportsBanner(`Deleted "${label}" (#${entryId}) from SQLite history.`, "ok");
      addActivity("HISTORY", `Deleted history entry "${label}" (#${entryId})`);
    } catch (err) {
      setReportsBanner(`Delete failed for #${entryId} (${err.message}).`, "error");
    }
  }

  async function confirmClearHistory() {
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const confirmBar = document.getElementById("clear-history-confirm-bar");
    try {
      const qs = state.historyCategory && state.historyCategory !== "all" ? `?category=${encodeURIComponent(state.historyCategory)}` : "";
      const response = await fetch(`${baseUrl}/api/history${qs}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await extractHttpErrorDetail(response));
      const data = await response.json();
      if (confirmBar) confirmBar.hidden = true;
      const detailCard = document.getElementById("history-detail-card");
      if (detailCard) detailCard.hidden = true;
      await fetchTestHistory(false);
      setReportsBanner(`Cleared ${data.deleted_count} test history record(s) from SQLite.`, "ok");
      addActivity("HISTORY", `Cleared ${data.deleted_count} SQLite history record(s)`);
    } catch (err) {
      setReportsBanner(`Clear history failed (${err.message}).`, "error");
    }
  }

  async function generateSnapshotReport() {
    const btn = document.getElementById("generate-report-btn");
    const { latestCpu, latestRam } = getLatestBenchmarks();
    if (btn) btn.disabled = true;
    setReportsBanner("Saving diagnostic snapshot to SQLite...", "");

    try {
      await Promise.all([fetchSystemDiagnostics(false), fetchNetworkDiagnostics(false), runBrowserProbes(false)]);
      const sys = state.systemDiagnostics;
      const net = state.networkDiagnostics;

      const summaryParts = [
        sys?.os ? `${sys.os.system} ${sys.os.release}` : "OS N/A",
        sys?.cpu?.usage_percent !== null && sys?.cpu?.usage_percent !== undefined ? `CPU ${sys.cpu.usage_percent}%` : "CPU N/A",
        sys?.memory?.percent_used !== null && sys?.memory?.percent_used !== undefined ? `RAM ${sys.memory.percent_used}%` : "RAM N/A",
        net?.internet_reachable ? "Net OK" : "Net Offline",
      ];

      const saved = await saveHistoryEntry({
        test_name: "Diagnostic Snapshot",
        category: "snapshot",
        result_summary: summaryParts.join(" · "),
        status: state.apiStatus.online ? "Healthy" : "Degraded",
        details: {
          backend: { ...state.apiStatus, url: state.settings.apiBaseUrl },
          systemDiagnostics: sys,
          networkDiagnostics: net,
          displayDiagnostics: { ...state.displayDiagnostics },
          browserProbes: { ...state.probes },
          lastBrowserBenchmarks: { cpu: latestCpu, ram: latestRam },
        },
      });

      if (!saved) {
        throw new Error("Backend unavailable");
      }
      setReportsBanner(`Saved Diagnostic Snapshot (#${saved.id}) to SQLite.`, "ok");
      addActivity("REPORT", `Saved diagnostic snapshot #${saved.id} to SQLite`);
    } catch (err) {
      setReportsBanner(`Could not save diagnostic snapshot (${err.message}).`, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function downloadPdfHealthReport() {
    const btn = document.getElementById("download-pdf-report-btn");
    const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
    const { latestCpu, latestRam } = getLatestBenchmarks();

    if (btn) {
      btn.disabled = true;
      btn.textContent = "Generating PDF...";
    }
    setReportsBanner("Collecting verified diagnostics and generating PDF Health Report...", "");

    try {
      const response = await fetch(`${baseUrl}/api/reports/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "LAPTOPLAB System Health Report",
          display: { ...state.displayDiagnostics },
          network: state.networkDiagnostics && !state.networkDiagnostics.error ? state.networkDiagnostics : null,
          benchmarks: { cpu: latestCpu, ram: latestRam },
          visitor_device: {
            deviceMemoryGb: state.probes.deviceMemoryGb,
            ram_gb_approx: state.probes.deviceMemoryGb,
            ramNote:
              state.probes.deviceMemoryGb !== null
                ? "Browser navigator.deviceMemory approximate cap"
                : "Unavailable in browser",
            cpuThreads: state.probes.cpuThreads,
            gpuRenderer: state.probes.gpuRenderer,
            batterySupported: state.probes.batterySupported,
            batteryLevelPct: state.probes.batteryLevelPct,
            batteryCharging: state.probes.batteryCharging,
            platform: state.probes.platform,
            screen: state.probes.screen,
            isLocalDesktop: isLoopbackApiUrl(baseUrl),
          },
          save_snapshot: true,
        }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="?([^"]+)"?/i);
      const filename = match ? match[1] : `laptoplab-health-report-${Date.now()}.pdf`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      await fetchTestHistory(false);
      setReportsBanner(`Downloaded PDF Health Report (${filename}) and recorded snapshot in SQLite.`, "ok");
      addActivity("PDF", `Downloaded ${filename}`);
    } catch (err) {
      setReportsBanner(`PDF generation failed (${err.message}). Check FastAPI backend connection.`, "error");
      addActivity("PDF", `PDF report failed (${err.message})`, "err");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Download PDF Report";
      }
    }
  }

  function exportReportsJson() {
    const blob = new Blob([JSON.stringify(state.reports, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `laptoplab-test-history-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    addActivity("EXPORT", "Downloaded SQLite test history JSON");
  }

  function renderReports() {
    const list = document.getElementById("reports-list");
    const countPill = document.getElementById("reports-count-pill");
    if (!list) return;
    list.innerHTML = "";

    if (state.historyLoading) {
      const loading = document.createElement("div");
      loading.className = "empty-state";
      loading.textContent = "Loading testing history from SQLite...";
      list.appendChild(loading);
      return;
    }

    if (state.historyError) {
      if (countPill) {
        countPill.textContent = "API Error";
        countPill.className = "pill pill-danger";
      }
      const errBox = document.createElement("div");
      errBox.className = "empty-state";
      errBox.textContent = `Could not load SQLite test history (${state.historyError}).`;
      list.appendChild(errBox);
      return;
    }

    if (countPill) {
      countPill.textContent = `${state.reports.length} Entr${state.reports.length === 1 ? "y" : "ies"}`;
      countPill.className = "pill pill-ok";
    }

    if (state.reports.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No history entries yet. Run a benchmark, diagnostic sweep, or save a snapshot above.";
      list.appendChild(empty);
      return;
    }

    const table = document.createElement("table");
    table.className = "compare-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["Test Name", "Category", "Date & Time", "Result / Score", "Status", "Actions"].forEach((col) => {
      const th = document.createElement("th");
      th.textContent = col;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");
    state.reports.forEach((item) => {
      const tr = document.createElement("tr");

      const nameTd = document.createElement("td");
      const strongName = document.createElement("strong");
      strongName.textContent = item.test_name;
      nameTd.appendChild(strongName);
      tr.appendChild(nameTd);

      const catTd = document.createElement("td");
      catTd.textContent = item.category;
      tr.appendChild(catTd);

      const timeTd = document.createElement("td");
      timeTd.textContent = formatDateTime(item.created_at);
      tr.appendChild(timeTd);

      const resTd = document.createElement("td");
      resTd.textContent = item.result_summary;
      tr.appendChild(resTd);

      const statusTd = document.createElement("td");
      const statusPill = document.createElement("span");
      const lowerStatus = (item.status || "").toLowerCase();
      statusPill.className = `pill ${
        lowerStatus === "completed" || lowerStatus === "healthy" || lowerStatus === "generated" || lowerStatus === "ok"
          ? "pill-ok"
          : lowerStatus === "stopped" || lowerStatus === "degraded"
            ? "pill-unavailable"
            : "pill-danger"
      }`;
      statusPill.textContent = item.status;
      statusTd.appendChild(statusPill);
      tr.appendChild(statusTd);

      const actTd = document.createElement("td");
      const actWrap = document.createElement("div");
      actWrap.className = "row-actions";

      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "btn btn-sm btn-ghost";
      viewBtn.textContent = "View";
      viewBtn.addEventListener("click", () => viewHistoryDetails(item.id));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-sm btn-ghost";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => deleteHistoryItem(item.id, item.test_name));

      actWrap.appendChild(viewBtn);
      actWrap.appendChild(delBtn);
      actTd.appendChild(actWrap);
      tr.appendChild(actTd);

      tbody.appendChild(tr);
    });

    table.appendChild(thead);
    table.appendChild(tbody);
    list.appendChild(table);
  }

  /* ==================== INITIALIZATION & EVENTS ==================== */
  function bindEvents() {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.querySelectorAll("[data-jump-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.jumpView));
    });

    document.getElementById("sidebar-toggle-btn")?.addEventListener("click", openMobileSidebar);
    document.getElementById("sidebar-close-btn")?.addEventListener("click", closeMobileSidebar);
    document.getElementById("sidebar-backdrop")?.addEventListener("click", closeMobileSidebar);

    document.getElementById("quick-rgb-cycle")?.addEventListener("click", cycleRgbMode);

    document.getElementById("refresh-all-btn")?.addEventListener("click", async () => {
      await Promise.all([
        checkBackendHealth(true),
        fetchSystemDiagnostics(true),
        runBrowserProbes(false),
      ]);
    });

    document.getElementById("btn-diag-api")?.addEventListener("click", () => checkBackendHealth(true));
    document.getElementById("btn-diag-root")?.addEventListener("click", checkApiRoot);
    document.getElementById("btn-diag-browser")?.addEventListener("click", async () => {
      await runBrowserProbes(true);
      await measureDisplayRefreshRate(true);
    });

    const runSweep = async () => {
      await Promise.all([
        checkBackendHealth(true),
        fetchSystemDiagnostics(true),
        fetchNetworkDiagnostics(true),
        runBrowserProbes(true),
      ]);
      await measureDisplayRefreshRate(true);
      const sys = state.systemDiagnostics;
      const net = state.networkDiagnostics;
      const summary = `${sys?.os?.system || "Host"} | CPU ${sys?.cpu?.usage_percent ?? "N/A"}% | RAM ${sys?.memory?.percent_used ?? "N/A"}% | Net ${net?.internet_reachable ? "OK" : "Offline"}`;
      await saveHistoryEntry({
        test_name: "Full Diagnostic Sweep",
        category: "diagnostic",
        result_summary: summary,
        status: state.apiStatus.online ? "Healthy" : "Degraded",
        details: {
          system: sys,
          network: net,
          display: { ...state.displayDiagnostics },
        },
      });
      addActivity("SWEEP", "Full hardware, display & network diagnostic sweep completed");
    };

    document.getElementById("btn-diag-sweep")?.addEventListener("click", runSweep);
    document.getElementById("diag-run-all-btn")?.addEventListener("click", runSweep);
    document.getElementById("diag-run-network-btn")?.addEventListener("click", async () => {
      await fetchNetworkDiagnostics(true);
      const net = state.networkDiagnostics;
      if (net && !net.error) {
        await saveHistoryEntry({
          test_name: "Network Latency Test",
          category: "network",
          result_summary: `Internet ${net.internet_reachable ? "OK" : "Offline"} | TCP Avg ${net.average_tcp_latency_ms ?? "N/A"} ms`,
          status: net.internet_reachable ? "Completed" : "Offline",
          details: net,
        });
      }
    });
    document.getElementById("diag-refresh-hz-btn")?.addEventListener("click", () => measureDisplayRefreshRate(true));

    document.getElementById("clear-activity-btn")?.addEventListener("click", () => {
      state.activity = [];
      saveJson(STORAGE_KEYS.ACTIVITY, state.activity);
      renderActivity();
    });

    // Benchmark Lab controls
    document.getElementById("run-cpu-bench-btn")?.addEventListener("click", startCpuBenchmark);
    document.getElementById("stop-cpu-bench-btn")?.addEventListener("click", stopCpuBenchmark);
    document.getElementById("run-ram-bench-btn")?.addEventListener("click", startRamBenchmark);
    document.getElementById("stop-ram-bench-btn")?.addEventListener("click", stopRamBenchmark);
    document.getElementById("export-bench-btn")?.addEventListener("click", exportBenchmarksJson);
    document.getElementById("clear-bench-history-btn")?.addEventListener("click", () => {
      state.benchmarkHistory = [];
      saveJson(STORAGE_KEYS.BENCH_HISTORY, state.benchmarkHistory);
      renderBenchmarkSummary();
      renderBenchmarkHistory();
      addActivity("BENCH", "Cleared benchmark run history");
    });

    // Laptop Catalog & Comparison controls
    document.getElementById("laptop-filter-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await fetchLaptops(true);
    });

    document.getElementById("reset-filters-btn")?.addEventListener("click", async () => {
      document.getElementById("laptop-filter-form")?.reset();
      await fetchLaptops(true);
    });

    document.getElementById("reload-laptops-btn")?.addEventListener("click", () => fetchLaptops(true));

    document.getElementById("close-detail-btn")?.addEventListener("click", () => {
      const detailCard = document.getElementById("laptop-detail-card");
      if (detailCard) detailCard.hidden = true;
    });

    document.getElementById("compare-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const baseUrl = state.settings.apiBaseUrl.replace(/\/+$/, "");
      const submitBtn = document.getElementById("add-laptop-submit-btn");

      const batteryRaw = document.getElementById("cmp-battery").value.trim();
      const priceRaw = document.getElementById("cmp-price").value.trim();
      const notesRaw = document.getElementById("cmp-notes").value.trim();

      const payload = {
        brand: document.getElementById("cmp-brand").value.trim(),
        model: document.getElementById("cmp-name").value.trim(),
        cpu: document.getElementById("cmp-cpu").value.trim(),
        gpu: document.getElementById("cmp-gpu").value.trim(),
        ram_gb: Number(document.getElementById("cmp-ram").value),
        storage_gb: Number(document.getElementById("cmp-storage").value),
        storage_type: document.getElementById("cmp-storage-type").value.trim() || "NVMe SSD",
        display: document.getElementById("cmp-display").value.trim(),
        refresh_rate_hz: Number(document.getElementById("cmp-refresh").value),
        battery_wh: batteryRaw ? Number(batteryRaw) : null,
        approx_price_usd: priceRaw ? Number(priceRaw) : null,
        notes: notesRaw || null,
      };

      if (submitBtn) submitBtn.disabled = true;
      try {
        const response = await fetch(`${baseUrl}/api/laptops`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.detail || `HTTP ${response.status}`);
        }
        const created = await response.json();
        e.target.reset();
        const stType = document.getElementById("cmp-storage-type");
        const refInput = document.getElementById("cmp-refresh");
        if (stType) stType.value = "NVMe SSD";
        if (refInput) refInput.value = "144";

        await fetchLaptops(false);
        setLaptopsBanner(`Saved "${created.brand} ${created.model}" (#${created.id}) to SQLite.`, "ok");
        addActivity("LAPTOP", `Added "${created.brand} ${created.model}" to SQLite`);
      } catch (err) {
        setLaptopsBanner(`Could not save laptop (${err.message})`, "error");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("clear-compare-btn")?.addEventListener("click", () => {
      state.selectedCompareIds = [];
      saveJson(STORAGE_KEYS.COMPARE_IDS, state.selectedCompareIds);
      renderLaptopCatalog();
      renderComparisonTable();
    });

    document.getElementById("download-pdf-report-btn")?.addEventListener("click", downloadPdfHealthReport);
    document.getElementById("generate-report-btn")?.addEventListener("click", generateSnapshotReport);
    document.getElementById("export-report-btn")?.addEventListener("click", exportReportsJson);

    document.getElementById("history-category-filter")?.addEventListener("change", async (e) => {
      state.historyCategory = e.target.value;
      await fetchTestHistory(false);
    });
    document.getElementById("refresh-history-btn")?.addEventListener("click", () => fetchTestHistory(true));
    document.getElementById("clear-history-btn")?.addEventListener("click", () => {
      const confirmBar = document.getElementById("clear-history-confirm-bar");
      if (confirmBar) confirmBar.hidden = false;
    });
    document.getElementById("cancel-clear-history-btn")?.addEventListener("click", () => {
      const confirmBar = document.getElementById("clear-history-confirm-bar");
      if (confirmBar) confirmBar.hidden = true;
    });
    document.getElementById("confirm-clear-history-btn")?.addEventListener("click", confirmClearHistory);
    document.getElementById("close-history-detail-btn")?.addEventListener("click", () => {
      const detailCard = document.getElementById("history-detail-card");
      if (detailCard) detailCard.hidden = true;
    });

    // Settings: RGB controls
    document.getElementById("rgb-enabled-toggle")?.addEventListener("change", (e) => {
      state.settings.rgbEnabled = Boolean(e.target.checked);
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      applyRgbSettings();
      addActivity("RGB", `RGB lighting ${state.settings.rgbEnabled ? "enabled" : "disabled"}`);
    });

    document.querySelectorAll("[data-rgb-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.rgbMode = btn.dataset.rgbChoice;
        state.settings.rgbEnabled = true;
        saveJson(STORAGE_KEYS.SETTINGS, state.settings);
        applyRgbSettings();
        addActivity("RGB", `Set RGB mode to ${RGB_MODE_LABELS[state.settings.rgbMode]}`);
      });
    });

    document.getElementById("rgb-mode-select")?.addEventListener("change", (e) => {
      state.settings.rgbMode = e.target.value;
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      applyRgbSettings();
      addActivity("RGB", `Set RGB mode to ${RGB_MODE_LABELS[state.settings.rgbMode]}`);
    });

    document.getElementById("rgb-speed-range")?.addEventListener("input", (e) => {
      state.settings.rgbSpeed = Number(e.target.value);
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      applyRgbSettings();
    });

    document.getElementById("rgb-brightness-range")?.addEventListener("input", (e) => {
      state.settings.rgbBrightness = Number(e.target.value);
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      applyRgbSettings();
    });

    document.getElementById("rgb-static-color")?.addEventListener("input", (e) => {
      state.settings.staticColor = e.target.value;
      state.settings.rgbMode = "static";
      state.settings.rgbEnabled = true;
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      applyRgbSettings();
    });

    document.querySelectorAll("[data-static-swatch]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.staticColor = btn.dataset.staticSwatch;
        state.settings.rgbMode = "static";
        state.settings.rgbEnabled = true;
        saveJson(STORAGE_KEYS.SETTINGS, state.settings);
        applyRgbSettings();
      });
    });

    // Settings: Backend API form
    const apiUrlInput = document.getElementById("api-url-input");
    const pollSelect = document.getElementById("poll-interval-select");
    if (apiUrlInput) {
      apiUrlInput.value = state.settings.apiBaseUrl;
      if (isDesktopMode()) {
        apiUrlInput.readOnly = true;
        apiUrlInput.title = "Managed automatically by the LaptopLab Windows desktop launcher (127.0.0.1).";
      }
    }
    if (pollSelect) pollSelect.value = String(state.settings.pollIntervalMs);

    document.getElementById("api-settings-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      state.settings.apiBaseUrl = isDesktopMode()
        ? DEFAULT_SETTINGS.apiBaseUrl
        : apiUrlInput.value.trim().replace(/\/+$/, "") || DEFAULT_SETTINGS.apiBaseUrl;
      state.settings.pollIntervalMs = Number(pollSelect.value);
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      restartPolling();
      await Promise.all([
        checkBackendHealth(true),
        fetchSystemDiagnostics(false),
        fetchNetworkDiagnostics(false),
        fetchLaptops(false),
        fetchTestHistory(false),
      ]);
    });

    document.getElementById("reset-settings-btn")?.addEventListener("click", async () => {
      state.settings = { ...DEFAULT_SETTINGS };
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      if (apiUrlInput) apiUrlInput.value = state.settings.apiBaseUrl;
      if (pollSelect) pollSelect.value = String(state.settings.pollIntervalMs);
      applyRgbSettings();
      restartPolling();
      await Promise.all([
        checkBackendHealth(true),
        fetchSystemDiagnostics(false),
        fetchNetworkDiagnostics(false),
        fetchLaptops(false),
        fetchTestHistory(false),
      ]);
      addActivity("SETTINGS", "Restored default RGB & backend settings");
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    applyRgbSettings();
    bindEvents();
    renderActivity();
    renderBenchmarkSummary();
    renderBenchmarkHistory();
    renderLaptopCatalog();
    renderComparisonTable();
    renderReports();
    renderDiagnosticsView();

    await Promise.all([
      checkBackendHealth(true),
      fetchSystemDiagnostics(false),
      fetchNetworkDiagnostics(false),
      fetchLaptops(false),
      fetchTestHistory(false),
      runBrowserProbes(false),
    ]);
    measureDisplayRefreshRate(false);
    restartPolling();
  });
})();
