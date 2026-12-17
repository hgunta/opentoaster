const test = require("node:test");
const assert = require("node:assert/strict");
const { activateBrowser, createCommandHandler } = require("../src/focus-browser");

function fixture(platform, activate) {
  const calls = [];
  const threads = [
    { clientId: 1, tabId: 3, browser: "Chrome" },
    { clientId: 2, tabId: 3, browser: "Edge" },
    { clientId: "cli", tabId: "session", browser: "Terminal" }
  ];
  const bridge = { snapshot: () => ({ threads }), sendCommand: (cmd) => calls.push(cmd) };
  const handler = createCommandHandler(bridge, { platform, activate: activate || (async (browser) => calls.push(browser)) });
  return { handler, calls };
}

test("Windows click hands off to the correct browser before sending the exact tab command", async () => {
  const { handler, calls } = fixture("win32");
  const cmd = { type: "focus", clientId: 2, tabId: 3 };
  await handler(cmd);
  assert.deepEqual(calls, ["Edge", cmd]);
});

test("mark read, CLI, unknown tabs, and other platforms keep the original path", async () => {
  const { handler, calls } = fixture("win32");
  const commands = [
    { type: "markRead", clientId: 1, tabId: 3 },
    { type: "focus", clientId: "cli", tabId: "session" },
    { type: "focus", clientId: 99, tabId: 3 }
  ];
  for (const cmd of commands) await handler(cmd);
  assert.deepEqual(calls, commands);
  const other = fixture("linux");
  const focus = { type: "focus", clientId: 1, tabId: 3 };
  await other.handler(focus);
  assert.deepEqual(other.calls, [focus]);
});

test("native activation failure still sends focus", async () => {
  const { handler, calls } = fixture("win32", async () => { throw Error("failed"); });
  const cmd = { type: "focus", clientId: 1, tabId: 3 };
  await handler(cmd);
  assert.deepEqual(calls, [cmd]);
});

test("a newer click supersedes an older pending focus command", async () => {
  let release;
  const { handler, calls } = fixture("win32", (browser) =>
    browser === "Chrome" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve());
  const first = handler({ type: "focus", clientId: 1, tabId: 3 });
  const second = { type: "focus", clientId: 2, tabId: 3 };
  await handler(second);
  release();
  await first;
  assert.deepEqual(calls, [second]);
});

test("native helper uses fixed executable and allowlisted args; reports errors", async () => {
  const runs = [];
  const run = (file, args, options, callback) => {
    runs.push({ file, args, options });
    callback(Object.assign(Error("denied"), { code: 12 }));
  };
  assert.equal(await activateBrowser("Chrome", { platform: "win32", run }), "windows-denied-activation");
  assert.equal(await activateBrowser("Edge", { platform: "win32", run }), "windows-denied-activation");
  assert.equal(await activateBrowser("other", { platform: "win32", run }), "unsupported");
  assert.equal(await activateBrowser("Chrome", { platform: "linux", run }), "unsupported");
  assert.equal(runs.length, 2);
  assert.match(runs[0].file, /foreground-helper\.exe$/);
  assert.deepEqual(runs[0].args, ["chrome", String(process.pid)]);
  assert.deepEqual(runs[1].args, ["msedge", String(process.pid)]);
  assert.equal(runs[0].options.windowsHide, true);
  assert.equal(runs[0].options.timeout, 2000);
});

test("macOS click activates Chrome or Edge via /usr/bin/open before focusing the tab", async () => {
  const runs = [];
  const run = (file, args, options, callback) => {
    runs.push({ file, args, options });
    callback(null);
  };
  assert.equal(await activateBrowser("Chrome", { platform: "darwin", run }), "browser-foreground-confirmed");
  assert.equal(await activateBrowser("Edge", { platform: "darwin", run }), "browser-foreground-confirmed");
  assert.equal(await activateBrowser("Firefox", { platform: "darwin", run }), "unsupported");
  assert.equal(runs.length, 2);
  assert.equal(runs[0].file, "/usr/bin/open");
  assert.deepEqual(runs[0].args, ["-a", "Google Chrome"]);
  assert.deepEqual(runs[1].args, ["-a", "Microsoft Edge"]);

  const { handler, calls } = fixture("darwin");
  const cmd = { type: "focus", clientId: 1, tabId: 3 };
  await handler(cmd);
  assert.deepEqual(calls, ["Chrome", cmd]);
});

test("click acquires widget focus first and logs the measured native outcome", async () => {
  const calls = [];
  const bridge = {
    snapshot: () => ({ threads: [{ clientId: 1, tabId: 3, browser: "Chrome" }] }),
    sendCommand: (cmd) => calls.push(cmd)
  };
  const handler = createCommandHandler(bridge, {
    platform: "win32",
    prepare: () => calls.push("widget-focus"),
    activate: async (browser, options) => {
      assert.equal(options.signal.aborted, false);
      calls.push(browser);
      return "activation-not-confirmed";
    },
    log: (...args) => calls.push(args)
  });
  const cmd = { type: "focus", clientId: 1, tabId: 3 };
  await handler(cmd);
  assert.deepEqual(calls, ["widget-focus", "Chrome", ["Chrome", "activation-not-confirmed"], cmd]);
});

test("missing helper or denied foreground are not reported as success", async () => {
  for (const [code, expected] of [[10,"widget-not-foreground-or-user-switched"], [11,"no-browser-window"], [13,"activation-not-confirmed"], ["ENOENT","helper-missing"]]) {
    assert.equal(await activateBrowser("Chrome", { platform: "win32", run: (_, __, ___, cb) => cb({ code }) }), expected);
  }
  assert.equal(await activateBrowser("Chrome", { platform: "win32", run: (_, __, ___, cb) => cb(null) }), "browser-foreground-confirmed");
});
