"use strict";

const { contextBridge, ipcRenderer } = require("electron");

let initialApiBaseUrl = null;
try {
  initialApiBaseUrl = ipcRenderer.sendSync("laptoplab:get-api-url");
} catch {
  initialApiBaseUrl = null;
}

contextBridge.exposeInMainWorld("laptoplabDesktop", {
  isDesktop: true,
  platform: process.platform,
  apiBaseUrl: typeof initialApiBaseUrl === "string" && initialApiBaseUrl ? initialApiBaseUrl : null,
  getApiBaseUrl: () => ipcRenderer.invoke("laptoplab:get-api-url-async"),
  getBackendStatus: () => ipcRenderer.invoke("laptoplab:backend-status"),
  restartBackend: () => ipcRenderer.invoke("laptoplab:restart-backend"),
  getAppInfo: () => ipcRenderer.invoke("laptoplab:app-info"),
  onBackendStatus: (listener) => {
    if (typeof listener !== "function") {
      return () => {};
    }
    const handler = (_event, payload) => {
      listener(payload);
    };
    ipcRenderer.on("laptoplab:backend-status-changed", handler);
    return () => {
      ipcRenderer.removeListener("laptoplab:backend-status-changed", handler);
    };
  },
});
