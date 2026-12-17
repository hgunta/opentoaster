const { execFile } = require("node:child_process");
const path = require("node:path");

const BROWSER_PROCESSES = new Map([["Chrome", "chrome"], ["Edge", "msedge"]]);
const MAC_BROWSERS = new Map([["Chrome", "Google Chrome"], ["Edge", "Microsoft Edge"]]);
const RESULTS = new Map([
  [10, "widget-not-foreground-or-user-switched"],
  [11, "no-browser-window"],
  [12, "windows-denied-activation"],
  [13, "activation-not-confirmed"],
  [20, "invalid-helper-arguments"],
  [21, "native-helper-error"]
]);

function activateBrowser(browser, {
  platform = process.platform,
  run = execFile,
  helper = path.join(__dirname, "..", "build", "native", "foreground-helper.exe"),
  signal
} = {}) {
  if (platform === "darwin") {
    const appName = MAC_BROWSERS.get(browser);
    if (!appName) return Promise.resolve("unsupported");
    return new Promise((resolve) => {
      try {
        run("/usr/bin/open", ["-a", appName], { timeout: 2000, signal }, (err) => {
          if (!err) return resolve("browser-foreground-confirmed");
          if (err.name === "AbortError") return resolve("superseded");
          if (err.killed) return resolve("helper-timeout");
          resolve("helper-launch-error");
        });
      } catch {
        resolve("helper-launch-error");
      }
    });
  }
  const browserProcess = BROWSER_PROCESSES.get(browser);
  if (platform !== "win32" || !browserProcess) return Promise.resolve("unsupported");
  return new Promise((resolve) => {
    try {
      run(helper, [browserProcess, String(process.pid)], {
        windowsHide: true, timeout: 2000, signal
      }, (err) => {
        if (!err) return resolve("browser-foreground-confirmed");
        if (err.name === "AbortError") return resolve("superseded");
        if (err.killed) return resolve("helper-timeout");
        resolve(RESULTS.get(err.code) || (err.code === "ENOENT" ? "helper-missing" : "helper-launch-error"));
      });
    } catch {
      resolve("helper-launch-error");
    }
  });
}

function createCommandHandler(bridge, {
  platform = process.platform, activate = activateBrowser, prepare = () => {}, log = () => {}
} = {}) {
  let latestFocus = 0;
  let pending;
  return async (cmd) => {
    if (cmd.type !== "focus") {
      bridge.sendCommand(cmd);
      return;
    }
    const request = ++latestFocus;
    pending?.abort();
    pending = undefined;
    const thread = bridge.snapshot().threads.find((t) => t.clientId === cmd.clientId && t.tabId === cmd.tabId);
    const canActivate =
      (platform === "win32" && BROWSER_PROCESSES.has(thread?.browser)) ||
      (platform === "darwin" && MAC_BROWSERS.has(thread?.browser));
    if (canActivate) {
      const controller = new AbortController();
      pending = controller;
      // On Windows, acquire foreground in Electron first before launching the native helper.
      try {
        if (platform === "win32") prepare();
        const result = await activate(thread.browser, { signal: controller.signal });
        log(thread.browser, result || "activation-unreported");
      } catch {
        log(thread.browser, "activation-error");
      } finally {
        if (pending === controller) pending = undefined;
      }
    }
    // Always preserve the existing exact-tab selection fallback.
    if (request === latestFocus) bridge.sendCommand(cmd);
  };
}

module.exports = { activateBrowser, createCommandHandler };
