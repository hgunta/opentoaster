// Auto-update from GitHub Releases (installer builds only; the zip build can't self-update).
const { app, dialog } = require("electron");
const fs = require("fs");
const path = require("path");

function fileLogger() {
  const file = path.join(app.getPath("userData"), "updater.log");
  const write = (level) => (...args) => {
    try {
      fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${args.map(String).join(" ")}\n`);
    } catch {}
  };
  return { info: write("info"), warn: write("warn"), error: write("error"), debug: () => {} };
}

let autoUpdater = null;
let manualCheck = false;

function initUpdater() {
  if (!app.isPackaged || (process.platform !== "win32" && process.platform !== "darwin")) return;
  ({ autoUpdater } = require("electron-updater"));
  autoUpdater.logger = fileLogger();
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("update-downloaded", async ({ version }) => {
    const { response } = await dialog.showMessageBox({
      type: "info",
      title: "OpenToaster update",
      message: `Version ${version} is ready.`,
      detail: "Restart now to update, or it will install the next time Toaster quits.",
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1
    });
    if (response === 0) autoUpdater.quitAndInstall(true, true);
  });
  autoUpdater.on("update-not-available", () => {
    if (manualCheck) dialog.showMessageBox({ type: "info", title: "OpenToaster", message: `You're on the latest version (${app.getVersion()}).` });
    manualCheck = false;
  });
  autoUpdater.on("error", (err) => {
    if (manualCheck) dialog.showMessageBox({ type: "warning", title: "OpenToaster", message: "Couldn't check for updates.", detail: String(err?.message || err) });
    manualCheck = false;
  });

  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 10_000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

function checkForUpdatesNow() {
  if (!autoUpdater) {
    const installer = process.platform === "darwin" ? "OpenToaster .dmg" : "OpenToaster-Setup.exe";
    dialog.showMessageBox({ type: "info", title: "OpenToaster", message: "Updates only work in the installed version.", detail: `Install OpenToaster with ${installer} to get automatic updates.` });
    return;
  }
  manualCheck = true;
  autoUpdater.checkForUpdates().catch(() => {});
}

module.exports = { initUpdater, checkForUpdatesNow };
