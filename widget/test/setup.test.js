const test = require("node:test");
const assert = require("node:assert/strict");
const { INSTALL_GUIDE, setupPrompt } = require("../src/setup");
const pkg = require("../package.json");

test("browser setup distinguishes missing browser from a connected browser", () => {
  const disconnected = setupPrompt(false);
  const connected = setupPrompt(true);
  assert.equal(disconnected.message, "Connect Chrome or Edge");
  assert.equal(connected.message, "Your browser is connected");
  assert.equal(disconnected.defaultId, 0);
  assert.equal(connected.defaultId, 1);
  for (const prompt of [disconnected, connected]) {
    assert.deepEqual(prompt.buttons, ["Open installation guide", "Close"]);
    assert.equal(prompt.cancelId, 1);
  }
});

test("setup uses a fixed HTTPS installation guide and a per-user one-click installer", () => {
  const guide = new URL(INSTALL_GUIDE);
  assert.equal(guide.origin, "https://github.com");
  assert.equal(guide.pathname, "/hgunta/opentoaster");
  assert.equal(guide.hash, "#2-extension-once");
  const nsis = pkg.build.nsis;
  assert.equal(nsis.oneClick, true);
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, false);
  assert.equal(nsis.runAfterFinish, true);
});
