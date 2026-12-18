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

const TAB_EVENTS = new Set(["hello", "started", "finished", "settled", "update"]);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "status") {
    chrome.storage.session.get("threads").then(({ threads = {} }) =>
      sendResponse({ connected: widget?.readyState === WebSocket.OPEN, tracked: Object.keys(threads).length })
    );
    return true;
  }
  const tab = sender.tab;
  if (!TAB_EVENTS.has(msg.type) || !tab || tab.id == null) return;
  const focusRequestedAt = pendingFocus.get(tab.id);
  if (msg.type === "hello" && focusRequestedAt) {
    pendingFocus.delete(tab.id);
    if (Date.now() - focusRequestedAt < 15000)
      chrome.tabs.sendMessage(tab.id, { type: "focusComposer" }).catch(() => {});
  }
  withThreads(async (threads) => {
    const prev = threads[tab.id];
    const t = {
      tabId: tab.id,
      status: "idle",
      seen: true,
      ...prev,
      site: msg.site,
      title: msg.title,
      url: msg.url,
      favIconUrl: tab.favIconUrl || prev?.favIconUrl || null
    };
    // A reload the user did drops a stale Toasting row; one we did to revive the tab keeps it until the page settles.
    if (msg.type === "hello" && prev?.status === "generating" && !prev.reviving) t.status = "idle";
    if (msg.type === "started") {
      const startedAt = prev?.status === "generating" ? prev.startedAt : Date.now();
      Object.assign(t, { status: "generating", startedAt, finishedAt: null, seen: false });
    }
    if (msg.type === "finished" || (msg.type === "settled" && prev?.status === "generating" && prev.reviving)) {
      Object.assign(t, { status: "done", finishedAt: Date.now(), seen: await isTabFocused(tab) });
    }
    // `reviving` lasts only until the reloaded page reports; `revivedAt` is the reload cooldown for the whole task.
    if (msg.type !== "hello" && msg.type !== "update") delete t.reviving;
    if (t.status !== "generating") delete t.revivedAt;
    // Keep Chrome Memory Saver from discarding an active Toasting tab; restore once it finishes.
    if (prev?.status !== t.status && (prev?.status === "generating" || t.status === "generating")) {
      chrome.tabs.update?.(tab.id, { autoDiscardable: t.status !== "generating" })?.catch?.(() => {});
    }
    threads[tab.id] = t;
  });
});

const pendingFocus = new Map();

async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  // A discarded tab reloads on activation and has no content script yet; focus once it says hello.
  chrome.tabs.sendMessage(tabId, { type: "focusComposer" }).catch(() => pendingFocus.set(tabId, Date.now()));
}

function updateWhere(predicate, patch) {
  return withThreads((threads) => {
    for (const t of Object.values(threads)) if (t.status === "done" && predicate(t)) Object.assign(t, patch);
  });
}

chrome.tabs.onActivated.addListener(({ tabId }) => updateWhere((t) => t.tabId === tabId, { seen: true }));

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) updateWhere((t) => t.tabId === tab.id, { seen: true });
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.favIconUrl) return;
  withThreads((threads) => {
    if (threads[tabId]) threads[tabId].favIconUrl = change.favIconUrl;
  });
});

// Chrome gives a discarded (memory-saver) tab a new id when it reloads; keep tracking it under the new id.
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) =>
  withThreads((threads) => {
    const t = threads[removedTabId];
    if (!t) return;
    delete threads[removedTabId];
    threads[addedTabId] = { ...t, tabId: addedTabId };
  })
);

chrome.tabs.onRemoved.addListener((tabId) =>
  withThreads((threads) => {
    delete threads[tabId];
  })
);

// Chrome can unload (discard), freeze, or intensively throttle a background tab, stopping content.js from reporting "finished".
// Probe Toasting tabs on each alarm to wake throttled scripts, and reload discarded/frozen/unresponsive tabs so they settle.
const REVIVE_INTERVAL_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 2000;

function probeTab(tabId) {
  if (typeof chrome.tabs.sendMessage !== "function") return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS);
    Promise.resolve(chrome.tabs.sendMessage(tabId, { type: "probe" }))
      .then((res) => {
        clearTimeout(timer);
        resolve(Boolean(res?.ok));
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(false);
      });
  });
}

function reviveStuckTabs() {
  return withThreads(async (threads) => {
    for (const t of Object.values(threads)) {
      if (t.status !== "generating") continue;
      const tab = await chrome.tabs.get(t.tabId).catch(() => null);
      // Gone, or the user navigated the tab to a site we don't track (Chrome hides tab.url outside host_permissions).
      const currentUrl = tab?.url || tab?.pendingUrl;
      if (!tab || !currentUrl || new URL(currentUrl).origin !== new URL(t.url).origin) {
        if (tab) chrome.tabs.update?.(t.tabId, { autoDiscardable: true })?.catch?.(() => {});
        delete threads[t.tabId];
        continue;
      }
      const canReload = Date.now() - (t.revivedAt || 0) >= REVIVE_INTERVAL_MS;
      if (tab.discarded || tab.frozen) {
        if (canReload) {
          Object.assign(t, { revivedAt: Date.now(), reviving: true });
          chrome.tabs.reload(t.tabId).catch(() => {});
        }
        continue;
      }
      const alive = await probeTab(t.tabId);
      if (!alive && canReload) {
        Object.assign(t, { revivedAt: Date.now(), reviving: true });
        chrome.tabs.reload(t.tabId).catch(() => {});
      }
    }
  });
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
