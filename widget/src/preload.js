const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("widget", {
  platform: process.platform,
  getState: () => ipcRenderer.invoke("get-state"),
  onState: (cb) => ipcRenderer.on("state", (_, s) => cb(s)),
  onTheme: (cb) => ipcRenderer.on("theme", (_, t) => cb(t)),
  setCollapsed: (v) => ipcRenderer.send("set-collapsed", v),
  fitHeight: (h) => ipcRenderer.send("fit-height", h),
  command: (cmd) => ipcRenderer.send("command", cmd),
  contextMenu: () => ipcRenderer.send("context-menu"),
  browserSetup: () => ipcRenderer.send("browser-setup"),
  dragStart: () => ipcRenderer.send("drag-start"),
  dragMove: () => ipcRenderer.send("drag-move"),
  dragEnd: () => ipcRenderer.send("drag-end"),
  onCollapse: (cb) => ipcRenderer.on("collapse", (_, v) => cb(v)),
  onCycle: (cb) => ipcRenderer.on("cycle", () => cb())
});
