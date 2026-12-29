const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, dialog, globalShortcut, nativeTheme, shell } = require("electron");

const SHORTCUT_MOD = process.platform === "darwin" ? "Control+Command" : "Control+Alt";
const TOGGLE_SHORTCUT = `${SHORTCUT_MOD}+T`;
const CYCLE_SHORTCUT = `${SHORTCUT_MOD}+R`;
const path = require("path");
const fs = require("fs");
const { startBridge } = require("./bridge");
const { activateBrowser, createCommandHandler } = require("./focus-browser");
const { configureHooks, scriptName } = require("./hooks-setup");
const HOOK_SCRIPT = scriptName();
const { watchClaudeDesktop, SCRIPT: DESKTOP_SCRIPT } = require("./claude-desktop");
const { initUpdater, checkForUpdatesNow } = require("./updater");
const { clampToWorkArea, resizeAnchored } = require("./window-position");
const { setupPrompt, setupDestination } = require("./setup");

const FULL_WIDTH = 320;
const PILL = { width: 80, height: 80 };
const MAX_HEIGHT = 560;

let win;
let tray;
let bridge;
let prefs = { x: null, y: null, collapsed: false, startWithWindows: true, theme: "system" };
const prefsFile = () => path.join(app.getPath("userData"), "prefs.json");

const focusLog = () => path.join(app.getPath("userData"), "focus.log");
function logFocus(browser, result) {
  try { fs.appendFileSync(focusLog(), `${new Date().toISOString()} ${browser} ${result}\n`); } catch {}
}
function openFocusLog() {
  try { if (!fs.existsSync(focusLog())) fs.writeFileSync(focusLog(), "No browser focus attempts recorded.\n"); } catch {}
  shell.openPath(focusLog());
}

function loadPrefs() {
  try {
    prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile(), "utf8")) };
  } catch {}
}
function savePrefs() {
  try {
    fs.mkdirSync(path.dirname(prefsFile()), { recursive: true });
    fs.writeFileSync(prefsFile(), JSON.stringify(prefs));
  } catch {}
}

function defaultPosition(width) {
  const { workArea } = screen.getPrimaryDisplay();
  return { x: workArea.x + workArea.width - width - 16, y: workArea.y + 16 };
}

function createWindow() {
  const width = prefs.collapsed ? PILL.width : FULL_WIDTH;
  const pos = prefs.x != null && prefs.y != null ? { x: prefs.x, y: prefs.y } : defaultPosition(width);
  const bounds = { ...pos, width, height: prefs.collapsed ? PILL.height : 200 };
  // Recover a previously saved off-screen mini toaster on launch.
  const initialBounds = prefs.collapsed
    ? clampToWorkArea(bounds, screen.getDisplayMatching(bounds).workArea)
    : bounds;
  win = new BrowserWindow({
    ...initialBounds,
    frame: false,
    transparent: process.platform !== "linux",
    hasShadow: process.platform !== "darwin",
    backgroundColor: process.platform === "linux" ? "#17181c" : "#00000000",
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    maximizable: false,
    show: false,
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, autoplayPolicy: "no-user-gesture-required" }
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.webContents.once("did-finish-load", sendTheme);
  win.once("ready-to-show", () => win.showInactive());
  win.on("moved", () => {
    const [x, y] = win.getPosition();
    Object.assign(prefs, { x, y });
    savePrefs();
  });
}

function toggleWindow() {
  if (win.isVisible()) win.hide();
  else win.showInactive();
}

// Global shortcut: switch between the full widget and the mini toaster.
function toggleCollapsed() {
  if (!win.isVisible()) {
    win.showInactive();
    win.webContents.send("collapse", false);
  } else win.webContents.send("collapse", !prefs.collapsed);
}

// Global shortcut: step a highlight through the finished chats and bring each one to the front.
function cycleChats() {
  if (!win.isVisible()) win.showInactive();
  win.webContents.send("cycle");
}

let stopDesktopWatch;
function setDesktopWatch(enable) {
  if (stopDesktopWatch) stopDesktopWatch();
  stopDesktopWatch = undefined;
  if (!enable || process.platform !== "win32") return bridge.desktopWindows([]);
  try {
    // PowerShell can't run a script from inside the app's asar archive.
    const script = path.join(app.getPath("userData"), DESKTOP_SCRIPT);
    fs.copyFileSync(path.join(__dirname, "..", "assets", DESKTOP_SCRIPT), script);
    stopDesktopWatch = watchClaudeDesktop(script, bridge.desktopWindows);
  } catch (err) {
    console.error("Claude Desktop watcher:", err.message);
  }
}

function setupTerminalHooks(enable) {
  let results;
  try {
    const script = path.join(app.getPath("userData"), HOOK_SCRIPT);
    if (enable) {
      fs.copyFileSync(path.join(__dirname, "..", "assets", HOOK_SCRIPT), script);
      if (process.platform !== "win32") fs.chmodSync(script, 0o755);
    }
    results = configureHooks(script, enable);
  } catch (err) {
    results = [`Failed: ${err.message}`];
  }
  const tips = enable
    ? "\n\nStart a new session in each tool (restart Cursor) to pick this up. In Codex, run /hooks once and trust the Toaster hooks."
    : "";
  dialog.showMessageBox({ type: "info", title: "OpenToaster", message: "Coding tools", detail: results.join("\n") + tips });
}

const currentTheme = () =>
  prefs.theme === "light" || prefs.theme === "dark" ? prefs.theme : nativeTheme.shouldUseDarkColors ? "dark" : "light";
function sendTheme() {
  if (!win) return;
  // Linux has no transparent window, so match the corners to the card colour.
  if (process.platform === "linux") win.setBackgroundColor(currentTheme() === "light" ? "#ffffff" : "#17181c");
  win.webContents.send("theme", currentTheme());
}

async function showBrowserSetup() {
  const { response } = await dialog.showMessageBox(setupPrompt(bridge.browserConnected()));
  const destination = setupDestination(response);
  if (destination) {
    try { await shell.openExternal(destination); }
    catch { dialog.showErrorBox("OpenToaster", `Open this link in your browser:\n${destination}`); }
  }
}

// Shared by the tray icon and right-clicking the widget.
function menuTemplate() {
  return [
    { label: "Expand / shrink to toaster", accelerator: TOGGLE_SHORTCUT, click: toggleCollapsed },
    { label: "Cycle through finished chats", accelerator: CYCLE_SHORTCUT, click: cycleChats },
    { label: "Show / hide completely", click: toggleWindow },
    {
      label: process.platform === "darwin" ? "Start at login" : "Start with Windows",
      type: "checkbox",
      visible: process.platform !== "linux",
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        prefs.startWithWindows = item.checked;
        savePrefs();
        refreshTray();
      }
    },
    {
      label: "Watch Claude Desktop chats",
      type: "checkbox",
      visible: process.platform === "win32",
      checked: prefs.watchClaudeDesktop !== false,
      click: (item) => {
        prefs.watchClaudeDesktop = item.checked;
        savePrefs();
        setDesktopWatch(item.checked);
      }
    },
    {
      label: "Theme",
      submenu: [
        ["system", process.platform === "darwin" ? "Match macOS" : process.platform === "win32" ? "Match Windows" : "Match system"],
        ["light", "Light"],
        ["dark", "Dark"]
      ].map(([value, label]) => ({
        label,
        type: "radio",
        checked: (prefs.theme || "system") === value,
        click: () => {
          prefs.theme = value;
          savePrefs();
          sendTheme();
        }
      }))
    },
    { type: "separator" },
    {
      label: "Connect Claude Code, Codex, Gemini CLI and Cursor",
      visible: process.platform === "win32" || process.platform === "darwin",
      click: () => setupTerminalHooks(true)
    },
    {
      label: "Disconnect coding tools",
      visible: process.platform === "win32" || process.platform === "darwin",
      click: () => setupTerminalHooks(false)
    },
    { type: "separator" },
    { label: "Browser setup", click: showBrowserSetup },
    { label: "Open focus diagnostics", visible: process.platform === "win32" || process.platform === "darwin", click: openFocusLog },
    { label: `Check for updates (v${app.getVersion()})`, visible: process.platform === "win32" || process.platform === "darwin", click: checkForUpdatesNow },
    { label: "Quit", click: () => app.quit() }
  ];
}

function refreshTray() {
  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate()));
}

function showWidgetMenu() {
  Menu.buildFromTemplate(menuTemplate()).popup({ window: win });
}

function buildTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, "..", "assets", "tray.png"));
  if (process.platform === "darwin") icon = icon.resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip("OpenToaster");
  refreshTray();
  // On macOS, clicking the menu bar icon opens the context menu natively.
  if (process.platform !== "darwin") tray.on("click", toggleWindow);
}

ipcMain.on("context-menu", showWidgetMenu);
ipcMain.on("browser-setup", () => { if (bridge) showBrowserSetup(); });

// Dragging is done by hand rather than with -webkit-app-region, because native drag
// regions on Windows swallow right-clicks.
let dragOrigin = null;
ipcMain.on("drag-start", () => {
  const [x, y] = win.getPosition();
  const [width, height] = win.getSize();
  dragOrigin = { x, y, width, height, cursor: screen.getCursorScreenPoint() };
});
ipcMain.on("drag-move", () => {
  if (!dragOrigin) return;
  const c = screen.getCursorScreenPoint();
  // setBounds keeps the size fixed; setPosition can drift it on scaled Windows displays.
  const { x, y, width, height, cursor } = dragOrigin;
  win.setBounds({ x: x + c.x - cursor.x, y: y + c.y - cursor.y, width, height });
});
ipcMain.on("drag-end", () => {
  dragOrigin = null;
  const [x, y] = win.getPosition();
  Object.assign(prefs, { x, y });
  savePrefs();
});
ipcMain.handle("get-state", () => ({ collapsed: prefs.collapsed, theme: currentTheme(), ...bridge.snapshot() }));
nativeTheme.on("updated", sendTheme);
ipcMain.on("set-collapsed", (_, collapsed) => {
  prefs.collapsed = collapsed;
  savePrefs();
  const bounds = win.getBounds();
  const newW = collapsed ? PILL.width : FULL_WIDTH;
  // Keep the right edge when possible, but use the original window's display
  // so a partly off-screen window cannot shrink into an unreachable toaster.
  const { workArea } = screen.getDisplayMatching(bounds);
  const next = resizeAnchored(bounds, newW, collapsed ? PILL.height : bounds.height, workArea);
  win.setResizable(true);
  win.setBounds(next);
  win.setResizable(false);
  const [x, y] = win.getPosition();
  Object.assign(prefs, { x, y });
  savePrefs();
});
ipcMain.on("fit-height", (_, height) => {
  if (prefs.collapsed) return;
  const h = Math.min(MAX_HEIGHT, Math.max(80, Math.ceil(height)));
  const bounds = win.getBounds();
  if (h === bounds.height) return;
  // Expansion can increase height after the renderer measures the card.
  // Keep that growth within the current display, including its taskbar.
  const next = h > bounds.height
    ? clampToWorkArea({ ...bounds, height: h }, screen.getDisplayMatching(bounds).workArea)
    : { ...bounds, height: h };
  win.setResizable(true);
  win.setBounds(next);
  win.setResizable(false);
});
let handleCommand;
ipcMain.on("command", (_, cmd) => handleCommand(cmd));

if (process.platform === "win32") app.setAppUserModelId("com.hgunta.llmthreadwidget");
// Keep the settings folder from before the OpenToaster rename (prefs, hook script, update log).
app.setPath("userData", path.join(app.getPath("appData"), "LLM Thread Widget"));

if (process.argv.includes("--remove-hooks")) {
  // Run by the uninstaller so terminal tools aren't left calling a deleted script.
  try {
    configureHooks(path.join(app.getPath("userData"), HOOK_SCRIPT), false);
  } catch {}
  app.exit(0);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => win && win.showInactive());
  app.whenReady().then(() => {
    if (process.platform === "darwin" && app.dock) app.dock.hide();
    loadPrefs();
    if (process.platform === "win32" && !prefs.runKeyMigrated) {
      // Older builds registered the Run key under Electron's default name.
      app.setLoginItemSettings({ openAtLogin: false, name: "electron.app.Electron" });
      prefs.runKeyMigrated = true;
      savePrefs();
    }
    // Re-applied on every launch: updating from 1.0.0/1.0.1 runs their uninstaller, which deletes the Run key.
    if (process.platform !== "linux") app.setLoginItemSettings({ openAtLogin: prefs.startWithWindows !== false });
    bridge = startBridge((state) => win && win.webContents.send("state", state));
    handleCommand = createCommandHandler(bridge, {
      prepare: () => win.focus(),
      activate: (browser, options) => activateBrowser(browser, {
        ...options,
        helper: app.isPackaged ? path.join(process.resourcesPath, "foreground-helper.exe") : undefined
      }),
      log: logFocus
    });
    createWindow();
    buildTray();
    setDesktopWatch(prefs.watchClaudeDesktop !== false);
    const mac = process.platform === "darwin";
    const shortcuts = [
      [TOGGLE_SHORTCUT, toggleCollapsed, mac ? "Ctrl+Cmd+T" : "Ctrl+Alt+T", "expand or shrink the widget"],
      [CYCLE_SHORTCUT, cycleChats, mac ? "Ctrl+Cmd+R" : "Ctrl+Alt+R", "cycle through finished chats"]
    ];
    const taken = shortcuts.filter(([accel, fn]) => !globalShortcut.register(accel, fn));
    if (taken.length) {
      dialog.showMessageBox({
        type: "warning",
        title: "OpenToaster",
        message: `${taken.map(([, , label]) => label).join(" and ")} ${taken.length > 1 ? "are" : "is"} already used by another app.`,
        detail: `Use the Toaster tray menu to ${taken.map(([, , , what]) => what).join(" or ")}.`
      });
    }
    initUpdater();
  });
  app.on("window-all-closed", (e) => e.preventDefault());
}

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  if (stopDesktopWatch) stopDesktopWatch();
});
