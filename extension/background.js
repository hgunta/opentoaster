// Tracks chat tabs reported by content.js and streams their state to the Toaster desktop widget.

let queue = Promise.resolve();
// Serializes storage read-modify-write so concurrent events don't clobber each other.
function withThreads(fn) {
  queue = queue
    .then(async () => {
      const { threads = {} } = await chrome.storage.session.get("threads");
      const result = await fn(threads);
      await chrome.storage.session.set({ threads });
      pushToWidget(threads);
      return result;
    })
    .catch((err) => console.error(err));
  return queue;
}

async function isTabFocused(tab) {
  if (!tab.active) return false;
  try {
    return (await chrome.windows.get(tab.windowId)).focused;
  } catch {
    return false;
  }
}

const TAB_EVENTS = new Set(["hello", "started", "finished", "settled", "update", "drop"]);
const rowKey = (tabId, threadId) => (threadId ? `${tabId}:${threadId}` : String(tabId));
const rowTabId = (tabId, threadId) => (threadId ? `${tabId}:${threadId}` : tabId);
const browserTabIdOf = (t) => (t.browserTabId != null ? t.browserTabId : t.tabId);

function isRowUrlViewed(row, tabUrl) {
  if (!row.threadId || !row.url || !tabUrl) return true;
  if (row.threadId.startsWith("proj:")) return false;
  return tabUrl === row.url;
}

async function isRowViewed(tab, row) {
  if (!(await isTabFocused(tab))) return false;
  return isRowUrlViewed(row, tab.url);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "status") {
    chrome.storage.session.get("threads").then(({ threads = {} }) =>
      sendResponse({ connected: widget?.readyState === WebSocket.OPEN, tracked: Object.keys(threads).length })
    );
    return true;
  }
  const tab = sender.tab;
  if (!TAB_EVENTS.has(msg.type) || !tab || tab.id == null) return;
  const pending = pendingFocus.get(tab.id);
  if (msg.type === "hello" && pending) {
    pendingFocus.delete(tab.id);
    if (Date.now() - pending.at < 15000) {
      const action = pending.url ? { type: "openThread", url: pending.url } : { type: "focusComposer" };
      chrome.tabs.sendMessage(tab.id, action).catch(() => {});
    }
  }
  withThreads(async (threads) => {
    const now = Date.now();
    // Tab-wide lifecycle events apply to all rows belonging to this tab (tab-level + sub-threads).
    if (!msg.threadId && (msg.type === "hello" || msg.type === "settled")) {
      const focused = msg.type === "settled" ? await isTabFocused(tab) : false;
      for (const entry of Object.values(threads)) {
        if (browserTabIdOf(entry) !== tab.id) continue;
        if (msg.type === "hello" && entry.status === "generating" && !entry.reviving) {
          entry.status = "idle";
          delete entry.revivedAt;
        }
        if (msg.type === "settled" && entry.status === "generating" && entry.reviving) {
          const seen = focused && isRowUrlViewed(entry, tab.url);
          Object.assign(entry, { status: "done", finishedAt: now, seen, settledFromReviveAt: now });
          delete entry.reviving;
          delete entry.revivedAt;
        }
      }
    }

    const key = rowKey(tab.id, msg.threadId);
    if (msg.type === "drop") {
      delete threads[key];
      return;
    }
    const prev = threads[key];
    const t = {
      tabId: rowTabId(tab.id, msg.threadId),
      browserTabId: tab.id,
      ...(msg.threadId ? { threadId: msg.threadId } : {}),
      status: "idle",
      seen: true,
      ...prev,
      site: msg.site,
      title: msg.title,
      url: msg.url,
      favIconUrl: tab.favIconUrl || prev?.favIconUrl || null
    };
    if (msg.type === "started") {
      const resumedAfterRevive =
        prev?.status === "done" &&
        !prev.seen &&
        prev.settledFromReviveAt != null &&
        now - prev.settledFromReviveAt < REVIVE_SETTLE_GRACE_MS;
      const startedAt = (prev?.status === "generating" || resumedAfterRevive) && prev?.startedAt ? prev.startedAt : now;
      Object.assign(t, { status: "generating", startedAt, finishedAt: null, seen: false });
      delete t.settledFromReviveAt;
    }
    if (msg.type === "finished") {
      Object.assign(t, { status: "done", finishedAt: now, seen: await isRowViewed(tab, t) });
      delete t.settledFromReviveAt;
    }
    // `reviving` lasts only until the reloaded page reports; `revivedAt` is the reload cooldown for the whole task.
    if (msg.type !== "hello" && msg.type !== "update") delete t.reviving;
    if (t.status !== "generating") delete t.revivedAt;
    threads[key] = t;
  });
});

const pendingFocus = new Map();

async function focusTab(rowId) {
  const { threads = {} } = await chrome.storage.session.get("threads");
  const entry = threads[rowId] || Object.values(threads).find((t) => t.tabId === rowId);
  const chromeTabId = entry ? browserTabIdOf(entry) : Number(rowId);
  const tab = await chrome.tabs.update(chromeTabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  if (entry?.threadId) {
    await updateWhere((t) => t.tabId === entry.tabId, { seen: true });
    const action = { type: "openThread", url: entry.url };
    chrome.tabs.sendMessage(chromeTabId, action).catch(() => pendingFocus.set(chromeTabId, { at: Date.now(), url: entry.url }));
    return;
  }
  // A discarded tab reloads on activation and has no content script yet; focus once it says hello.
  chrome.tabs.sendMessage(chromeTabId, { type: "focusComposer" }).catch(() => pendingFocus.set(chromeTabId, { at: Date.now() }));
}

function updateWhere(predicate, patch) {
  return withThreads((threads) => {
    for (const t of Object.values(threads)) if (t.status === "done" && predicate(t)) Object.assign(t, patch);
  });
}

async function markTabViewed(tabId, tabUrl) {
  let url = tabUrl;
  if (url === undefined) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    url = tab?.url;
  }
  return updateWhere((t) => browserTabIdOf(t) === tabId && isRowUrlViewed(t, url), { seen: true });
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  markTabViewed(tabId).catch(() => {});
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) markTabViewed(tab.id, tab.url).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.favIconUrl) {
    withThreads((threads) => {
      for (const t of Object.values(threads)) {
        if (browserTabIdOf(t) === tabId) t.favIconUrl = change.favIconUrl;
      }
    });
  }
  if (change.url && tab?.active) {
    isTabFocused(tab).then((focused) => {
      if (focused) markTabViewed(tabId, change.url).catch(() => {});
    });
  }
});

// Chrome gives a discarded (memory-saver) tab a new id when it reloads; keep tracking it under the new id.
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) =>
  withThreads((threads) => {
    for (const [key, t] of Object.entries(threads)) {
      if (browserTabIdOf(t) !== removedTabId) continue;
      delete threads[key];
      const nextKey = rowKey(addedTabId, t.threadId);
      threads[nextKey] = { ...t, tabId: rowTabId(addedTabId, t.threadId), browserTabId: addedTabId };
    }
  })
);

chrome.tabs.onRemoved.addListener((tabId) =>
  withThreads((threads) => {
    for (const [key, t] of Object.entries(threads)) {
      if (browserTabIdOf(t) === tabId) delete threads[key];
    }
  })
);

// Chrome can throttle, freeze, or discard a background/occluded tab, stopping content.js before it reports "finished".
// Probing via sendMessage wakes throttled tabs without reloading; if a tab is discarded, frozen, or unresponsive,
// reload it so the page reports its real state (content.js sends "settled" if it's no longer working).
const REVIVE_INTERVAL_MS = 5 * 60 * 1000;
const REVIVE_SETTLE_GRACE_MS = 60 * 1000;
const PROBE_INTERVAL_MS = 10 * 1000;
const PROBE_TIMEOUT_MS = 2000;

function probeTab(tabId) {
  if (typeof chrome.tabs.sendMessage !== "function") return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS);
    Promise.resolve(chrome.tabs.sendMessage(tabId, { type: "probe" }))
      .then((res) => finish(Boolean(res?.ok)))
      .catch(() => finish(false));
  });
}

function reviveTab(chromeTabId) {
  return withThreads((threads) => {
    const now = Date.now();
    const rows = Object.values(threads).filter((t) => browserTabIdOf(t) === chromeTabId && t.status === "generating");
    if (!rows.length || rows.some((t) => now - (t.revivedAt || 0) < REVIVE_INTERVAL_MS)) return;
    for (const t of rows) Object.assign(t, { revivedAt: now, reviving: true });
    chrome.tabs.reload(chromeTabId).catch(() => {});
  });
}

async function reviveStuckTabs() {
  const { threads = {} } = await chrome.storage.session.get("threads");
  const byTab = new Map();
  for (const t of Object.values(threads)) {
    if (t.status !== "generating") continue;
    const id = browserTabIdOf(t);
    if (!byTab.has(id)) byTab.set(id, t);
  }
  await Promise.all([...byTab.entries()].map(async ([chromeTabId, sample]) => {
    const tab = await chrome.tabs.get(chromeTabId).catch(() => null);
    // Gone, or the user navigated the tab to a site we don't track (Chrome omits url/pendingUrl outside host_permissions).
    const tabUrl = tab?.url || tab?.pendingUrl;
    if (!tab || !tabUrl || new URL(tabUrl).origin !== new URL(sample.url).origin) {
      await withThreads((cur) => {
        for (const [key, t] of Object.entries(cur)) {
          if (browserTabIdOf(t) === chromeTabId) delete cur[key];
        }
      });
      return;
    }
    if (tab.discarded || tab.frozen) {
      await reviveTab(chromeTabId);
      return;
    }
    if (tab.status === "loading") return;
    if (!(await probeTab(chromeTabId))) await reviveTab(chromeTabId);
  }));
}

chrome.runtime.onStartup.addListener(() => chrome.storage.session.set({ threads: {} }));

// Chrome only injects content scripts on page load, so pick up tabs that were already open on install/update.
chrome.runtime.onInstalled.addListener(async () => {
  const { content_scripts: [cs] } = chrome.runtime.getManifest();
  for (const tab of await chrome.tabs.query({ url: cs.matches })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: cs.js }).catch(() => {});
  }
});

// --- Desktop widget bridge -------------------------------------------------
// The Toaster widget listens on localhost. If it isn't running, connection
// attempts fail quietly and we retry every 30s.
const WIDGET_URL = "ws://127.0.0.1:47823";
const BROWSER = /Edg\//.test(navigator.userAgent) ? "Edge" : "Chrome";
let widget = null;
let widgetPing = null;
let probeTimer = null;

function pushToWidget(threads) {
  if (widget?.readyState !== WebSocket.OPEN) return;
  const list = Object.values(threads)
    .filter((t) => t.status !== "idle")
    .map(({ tabId, site, title, status, seen, startedAt, finishedAt, favIconUrl }) => ({
      tabId, site, title, status, seen, startedAt, finishedAt, favIconUrl
    }));
  widget.send(JSON.stringify({ type: "state", browser: BROWSER, threads: list }));
}

function connectWidget() {
  if (widget && widget.readyState <= WebSocket.OPEN) return;
  try {
    widget = new WebSocket(WIDGET_URL);
  } catch {
    return;
  }
  widget.onopen = async () => {
    const { threads = {} } = await chrome.storage.session.get("threads");
    pushToWidget(threads);
    // Regular traffic keeps the service worker alive while the widget is connected.
    widgetPing = setInterval(() => widget?.readyState === WebSocket.OPEN && widget.send('{"type":"ping"}'), 20000);
    probeTimer = setInterval(reviveStuckTabs, PROBE_INTERVAL_MS);
  };
  widget.onmessage = (e) => {
    let cmd;
    try {
      cmd = JSON.parse(e.data);
    } catch {
      return;
    }
    if (cmd.type === "focus") focusTab(cmd.tabId).catch(() => {});
    if (cmd.type === "markRead") updateWhere((t) => t.tabId === cmd.tabId, { seen: true });
    if (cmd.type === "markAllRead") updateWhere(() => true, { seen: true });
    if (cmd.type === "clearRead") updateWhere((t) => t.seen, { status: "idle" });
  };
  widget.onclose = () => {
    clearInterval(widgetPing);
    clearInterval(probeTimer);
    widget = null;
  };
  widget.onerror = () => {};
}

chrome.alarms.create("widget-reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== "widget-reconnect") return;
  connectWidget();
  reviveStuckTabs();
});
connectWidget();
