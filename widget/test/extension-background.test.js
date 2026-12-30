const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../../extension/background.js"), "utf8");
const listener = () => {
  const fns = [];
  return { addListener: (fn) => fns.push(fn), fire: (...args) => fns.forEach((fn) => fn(...args)) };
};

// Runs background.js against a fake chrome API with one Chat tab, id 7.
function loadBackground(tab, { onProbe = async () => ({ ok: true }) } = {}) {
  let stored = {};
  const reloads = [];
  const probes = [];
  const chrome = {
    storage: { session: { get: async () => structuredClone(stored), set: async (v) => (stored = structuredClone(v)) } },
    runtime: { onMessage: listener(), onStartup: listener(), onInstalled: listener() },
    tabs: {
      get: async (id) => {
        if (id !== tab.id || tab.closed) throw new Error("No tab with id");
        return { url: "https://app.devin.ai/x", ...tab };
      },
      reload: async (id) => reloads.push(id),
      sendMessage: async (id, msg) => {
        if (msg?.type === "probe") {
          probes.push(id);
          return onProbe(id, msg);
        }
      },
      onActivated: listener(),
      onUpdated: listener(),
      onReplaced: listener(),
      onRemoved: listener()
    },
    windows: { get: async () => ({ focused: false }), onFocusChanged: listener(), WINDOW_ID_NONE: -1 },
    alarms: { create: () => {}, onAlarm: listener() }
  };
  class WebSocket {
    static OPEN = 1;
    readyState = 3;
  }
  vm.runInNewContext(SOURCE, {
    chrome, WebSocket, navigator: { userAgent: "Chrome" }, console, setInterval, clearInterval, setTimeout, clearTimeout, structuredClone, URL
  });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return {
    reloads,
    probes,
    threads: () => stored.threads || {},
    send: async (type) => {
      chrome.runtime.onMessage.fire({ type, site: "Devin", title: "Session", url: "https://app.devin.ai/x" }, { tab: { id: 7, active: false, windowId: 1 } }, () => {});
      await settle();
    },
    alarm: async () => {
      chrome.alarms.onAlarm.fire({ name: "widget-reconnect" });
      await settle();
    }
  };
}

test("a discarded Toasting tab is reloaded and turns Ready once the page settles", async () => {
  const tab = { id: 7, discarded: false };
  const bg = loadBackground(tab);
  await bg.send("started");
  const startedAt = bg.threads()[7].startedAt;
  await bg.alarm();
  assert.deepEqual(bg.reloads, []);

  tab.discarded = true;
  await bg.alarm();
  assert.deepEqual(bg.reloads, [7]);
  await bg.alarm();
  assert.deepEqual(bg.reloads, [7], "doesn't reload again right away");

  await bg.send("hello");
  assert.equal(bg.threads()[7].status, "generating");
  await bg.send("settled");
  const t = bg.threads()[7];
  assert.deepEqual({ status: t.status, startedAt: t.startedAt, seen: t.seen }, { status: "done", startedAt, seen: false });
  assert.equal(t.revivedAt, undefined);
});

test("a revived tab that is still working keeps its start time and reload cooldown", async () => {
  const tab = { id: 7, frozen: true };
  const bg = loadBackground(tab);
  await bg.send("started");
  const startedAt = bg.threads()[7].startedAt;
  await bg.alarm();
  await bg.send("hello");
  await new Promise((r) => setTimeout(r, 5));
  await bg.send("started");
  const t = bg.threads()[7];
  assert.deepEqual({ status: t.status, startedAt: t.startedAt }, { status: "generating", startedAt });
  await bg.alarm();
  assert.deepEqual(bg.reloads, [7], "frozen again soon after: no second reload within the cooldown");

  await bg.send("hello");
  await bg.send("settled");
  assert.equal(bg.threads()[7].status, "idle", "a later page load in the tab is a normal reload, not a revive");
});

test("a reload the user did still drops a stale Toasting row", async () => {
  const bg = loadBackground({ id: 7 });
  await bg.send("started");
  await bg.send("hello");
  assert.equal(bg.threads()[7].status, "idle");
});

test("a Toasting row whose tab moved to another site is dropped, not reloaded", async () => {
  const tab = { id: 7, url: "https://github.com/", discarded: true };
  const bg = loadBackground(tab);
  await bg.send("started");
  await bg.alarm();
  assert.deepEqual(bg.reloads, []);
  assert.equal(bg.threads()[7], undefined);
});

test("a Toasting tab whose URL Chrome hides (outside host permissions) is dropped, not probed or reloaded", async () => {
  const tab = { id: 7, url: undefined, status: "complete" };
  const bg = loadBackground(tab, { onProbe: async () => { throw new Error("No receiver"); } });
  await bg.send("started");
  await bg.alarm();
  assert.deepEqual(bg.probes, []);
  assert.deepEqual(bg.reloads, []);
  assert.equal(bg.threads()[7], undefined);
});

test("a Toasting row whose tab is gone is dropped", async () => {
  const tab = { id: 7 };
  const bg = loadBackground(tab);
  await bg.send("started");
  tab.closed = true;
  await bg.alarm();
  assert.equal(bg.threads()[7], undefined);
});

test("a live Toasting tab is probed without reloading", async () => {
  const tab = { id: 7, status: "complete" };
  const bg = loadBackground(tab);
  await bg.send("started");
  await bg.alarm();
  assert.deepEqual(bg.probes, [7]);
  assert.deepEqual(bg.reloads, []);
});

test("an unresponsive Toasting tab is reloaded once its probe fails, unless still loading", async () => {
  const tab = { id: 7, status: "loading" };
  const bg = loadBackground(tab, { onProbe: async () => { throw new Error("No receiver"); } });
  await bg.send("started");
  await bg.alarm();
  assert.deepEqual(bg.probes, []);
  assert.deepEqual(bg.reloads, []);

  tab.status = "complete";
  await bg.alarm();
  assert.deepEqual(bg.probes, [7]);
  assert.deepEqual(bg.reloads, [7]);
  await bg.alarm();
  assert.deepEqual(bg.reloads, [7], "respects reload cooldown after unresponsive revive");
});
