const test = require("node:test");
const assert = require("node:assert/strict");
const { CHROME_STORE, INSTALL_GUIDE, setupPrompt, setupDestination } = require("../src/setup");
const pkg = require("../package.json");

test("browser setup distinguishes missing browser from a connected browser", () => {
  const disconnected = setupPrompt(false);
  const connected = setupPrompt(true);
  assert.equal(disconnected.message, "Connect your browser");
  assert.equal(connected.message, "Your browser is connected");
  assert.equal(disconnected.defaultId, 0);
  assert.equal(connected.defaultId, 2);
  for (const prompt of [disconnected, connected]) {
    assert.deepEqual(prompt.buttons, ["Open Chrome Web Store", "Installation guide", "Close"]);
    assert.equal(prompt.cancelId, 2);
  }
});

test("setup actions open only the fixed store listing or installation guide", () => {
  assert.equal(CHROME_STORE, "https://chromewebstore.google.com/detail/opentoaster/gfgimbclndbmkmphbelphclhdaafhgal");
  assert.equal(setupDestination(0), CHROME_STORE);
  assert.equal(setupDestination(1), INSTALL_GUIDE);
  for (const response of [2, -1, undefined, "https://example.com"]) {
    assert.equal(setupDestination(response), null);
  }
  const guide = new URL(INSTALL_GUIDE);
  assert.equal(guide.origin, "https://github.com");
  assert.equal(guide.pathname, "/hgunta/opentoaster");
  assert.equal(guide.hash, "#2-extension-once");
});

test("installer uses per-user one-click setup and launches automatically", () => {
  const nsis = pkg.build.nsis;
  assert.equal(nsis.oneClick, true);
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, false);
  assert.equal(nsis.runAfterFinish, true);
});

test("macOS build config packages dmg and zip for arm64 and x64 without Windows helper", () => {
  assert.equal(pkg.build.extraResources, undefined);
  assert.ok(Array.isArray(pkg.build.win.extraResources));
  assert.equal(pkg.build.mac.category, "public.app-category.productivity");
  assert.equal(pkg.build.mac.extendInfo.LSUIElement, true);
  const targets = new Map(pkg.build.mac.target.map((t) => [t.target, t.arch]));
  assert.deepEqual(targets.get("dmg"), ["arm64", "x64"]);
  assert.deepEqual(targets.get("zip"), ["arm64", "x64"]);
  assert.equal(pkg.scripts["dist:mac"], "electron-builder --mac --publish never");
  assert.equal(pkg.scripts["release:mac"], "electron-builder --mac --publish always");
});
