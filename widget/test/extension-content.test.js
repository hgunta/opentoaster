const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../../extension/content.js"), "utf8");

function makeEl(tagName, attrs = {}, { visible = true, text = "", children = [], parent = null } = {}) {
  const classes = new Set((attrs.class || "").split(/\s+/).filter(Boolean));
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    attrs,
    classList: { contains: (c) => classes.has(c) },
    parentElement: parent,
    childNodes: [],
    get textContent() {
      if (this.childNodes.length) return this.childNodes.map((n) => n.textContent || "").join("");
      return text;
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    getClientRects: () => (visible ? [{ width: 24, height: 24 }] : []),
    querySelectorAll: (sel) => queryTree(el, sel),
    click: () => {
      el.clicked = true;
    }
  };
  if (text && !children.length) el.childNodes.push({ nodeType: 3, textContent: text });
  for (const ch of children) {
    if (typeof ch === "string") {
      el.childNodes.push({ nodeType: 3, textContent: ch });
    } else {
      ch.parentElement = el;
      el.childNodes.push(ch);
    }
  }
  return el;
}

function makeButton(attrs, opts) {
  return makeEl("button", attrs, opts);
}

function matchesSimple(el, sel) {
  const s = sel.trim();
  const tagMatch = /^([a-z0-9]+)/i.exec(s);
  if (tagMatch && el.tagName !== tagMatch[1].toUpperCase()) return false;
  const classRe = /\.([a-z0-9_-]+)/gi;
  let cm;
  while ((cm = classRe.exec(s))) {
    if (!el.classList?.contains(cm[1])) return false;
  }
  const attrRe = /\[([a-z0-9-]+)(?:([*^$]?=)"([^"]*)"(\s+i)?)?\]/gi;
  let m;
  let anyConstraint = Boolean(tagMatch || /\./.test(s));
  while ((m = attrRe.exec(s))) {
    anyConstraint = true;
    const [, name, op, val, ci] = m;
    const actual = el.getAttribute(name);
    if (actual == null) return false;
    if (op) {
      const a = ci ? actual.toLowerCase() : actual;
      const v = ci ? val.toLowerCase() : val;
      if (op === "=" && a !== v) return false;
      if (op === "*=" && !a.includes(v)) return false;
      if (op === "^=" && !a.startsWith(v)) return false;
      if (op === "$=" && !a.endsWith(v)) return false;
    }
  }
  return anyConstraint;
}

function matchesSelector(el, sel) {
  return sel.split(",").some((part) => matchesSimple(el, part));
}

function walkElements(nodes, out = []) {
  for (const n of nodes) {
    if (n && n.nodeType === 1) {
      out.push(n);
      if (n.childNodes?.length) walkElements(n.childNodes, out);
    }
  }
  return out;
}

function queryTree(root, sel) {
  return walkElements(root.childNodes || []).filter((el) => matchesSelector(el, sel));
}

function loadContent({ hostname = "claude.ai", pathname = "/code/project/chan_1", search = "", title = "Snowboarding - Claude Code", buttons = [], elements = [], readyState = "complete" } = {}) {
  const sent = [];
  const listeners = [];
  const timers = [];
  const mutationCallbacks = [];
  let currentElements = [...buttons, ...elements];
  let now = 1000;

  const document = {
    title,
    readyState,
    documentElement: {},
    querySelectorAll: (sel) => {
      const all = walkElements(currentElements);
      if (sel === "button[aria-label], button[title], button[data-testid]") {
        return all.filter((b) => b.tagName === "BUTTON" && (b.getAttribute("aria-label") || b.getAttribute("title") || b.getAttribute("data-testid")));
      }
      return all.filter((el) => matchesSelector(el, sel));
    },
    hasFocus: () => true
  };

  const chrome = {
    runtime: {
      sendMessage: (msg) => {
        sent.push(msg);
        return Promise.resolve();
      },
      onMessage: { addListener: (fn) => listeners.push(fn) }
    }
  };

  class MutationObserver {
    constructor(cb) {
      mutationCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  }

  const FakeDate = { now: () => now };

  const loc = { hostname, pathname, search, href: `https://${hostname}${pathname}${search}`, origin: `https://${hostname}`, assigned: null, assign(u) { this.assigned = u; } };

  vm.runInNewContext(SOURCE, {
    location: loc,
    document,
    window: { addEventListener() {}, removeEventListener() {} },
    chrome,
    MutationObserver,
    Date: FakeDate,
    URL,
    setInterval: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    queueMicrotask
  });

  return {
    sent,
    document,
    location: loc,
    setPath: (nextPath, nextSearch = "") => {
      loc.pathname = nextPath;
      loc.search = nextSearch;
      loc.href = `https://${hostname}${nextPath}${nextSearch}`;
    },
    setButtons: (next) => {
      currentElements = next;
    },
    setElements: (next) => {
      currentElements = next;
    },
    advance: (ms) => {
      now += ms;
      timers.forEach((fn) => fn());
    },
    advanceClockOnly: (ms) => {
      now += ms;
    },
    triggerMutation: async () => {
      mutationCallbacks.forEach((cb) => cb());
      await Promise.resolve();
    },
    sendMsg: (msg) => {
      let response;
      listeners.forEach((fn) => fn(msg, {}, (r) => (response = r)));
      return response;
    },
    probe: () => {
      let response;
      listeners.forEach((fn) => fn({ type: "probe" }, {}, (r) => (response = r)));
      return response;
    }
  };
}

test("Claude Code web thread stop button (code-prompt-stop + aria-label=Stop) is detected", () => {
  const stopBtn = makeButton({ "aria-label": "Stop", "data-testid": "code-prompt-stop" });
  const env = loadContent({ buttons: [stopBtn] });

  assert.ok(env.sent.some((m) => m.type === "started" && m.site === "Claude Code"));
  assert.equal(env.probe().generating, true);

  env.setButtons([]);
  env.advance(0);
  env.advance(1600);
  assert.ok(env.sent.some((m) => m.type === "finished" && m.site === "Claude Code"));
  assert.equal(env.probe().generating, false);
});

test("Claude Code web stop button matches by data-testid even with localized aria-label", () => {
  const stopBtn = makeButton({ "aria-label": "Arrêter", "data-testid": "code-prompt-stop" });
  const env = loadContent({ buttons: [stopBtn] });

  assert.ok(env.sent.some((m) => m.type === "started" && m.site === "Claude Code"));
});

test("Claude chat ignores unrelated Stop dictation button", () => {
  const micBtn = makeButton({ "aria-label": "Stop dictation" });
  const env = loadContent({ pathname: "/chat/123", buttons: [micBtn] });

  assert.equal(env.sent.some((m) => m.type === "started"), false);
  assert.equal(env.probe().generating, false);
});

test("Claude Code Project minimized thread tracks running row via task-step-dots and ignores resolved rows", () => {
  const runningRow = makeEl("div", {}, {
    children: [
      makeEl("span", { "data-question-stop-entry": "" }, {
        children: ["Run sleep 45", makeEl("span", { class: "sr-only" }, { text: "Step 1 of 2: Running" })]
      }),
      makeEl("span", { "data-testid": "task-step-dots" })
    ]
  });
  const resolvedRow = makeEl("div", {}, {
    children: [
      makeEl("span", { "data-question-stop-entry": "" }, {
        children: ["Old thread", makeEl("span", { class: "sr-only" }, { text: "Resolved" })]
      })
    ]
  });
  const env = loadContent({ pathname: "/code/project/chan_1", elements: [runningRow, resolvedRow] });

  const started = env.sent.filter((m) => m.type === "started");
  assert.equal(started.length, 1);
  assert.equal(started[0].title, "Run sleep 45");
  assert.ok(started[0].threadId);
  assert.equal(env.probe().generating, true);

  const nowResolved = makeEl("div", {}, {
    children: [
      makeEl("span", { "data-question-stop-entry": "" }, {
        children: ["Run sleep 45", makeEl("span", { class: "sr-only" }, { text: "Resolved" })]
      })
    ]
  });
  env.setElements([nowResolved, resolvedRow]);
  env.advance(0);
  env.advance(1600);
  const finished = env.sent.filter((m) => m.type === "finished");
  assert.equal(finished.length, 1);
  assert.equal(finished[0].threadId, started[0].threadId);
  assert.equal(env.probe().generating, false);
});

test("Claude Code Project threads overview tracks multiple parallel threads independently", () => {
  const makeCard = (id, title, status) =>
    makeEl("div", {}, {
      children: [
        makeEl("a", { href: `/code/project/chan_1?thread=${id}` }, { text: title }),
        makeEl("span", {}, { text: status })
      ]
    });

  const env = loadContent({
    pathname: "/code/project/chan_1",
    elements: [makeCard("cmsg_1", "Alpha task", "Working"), makeCard("cmsg_2", "Beta task", "Working")]
  });

  const started = env.sent.filter((m) => m.type === "started");
  assert.deepEqual(started.map((m) => [m.threadId, m.title]), [
    ["thread:cmsg_1", "Alpha task"],
    ["thread:cmsg_2", "Beta task"]
  ]);

  env.setElements([makeCard("cmsg_1", "Alpha task", "Resolved"), makeCard("cmsg_2", "Beta task", "Working")]);
  env.advance(0);
  env.advance(1600);
  const finished = env.sent.filter((m) => m.type === "finished");
  assert.deepEqual(finished.map((m) => m.threadId), ["thread:cmsg_1"]);
  assert.equal(env.probe().generating, true);
});

test("Claude Code sidebar tracks another running project in the same tab", () => {
  const sidebarLink = makeEl("a", { href: "/code/project/chan_other", "aria-label": "Snowboarding, Running" });
  const env = loadContent({ pathname: "/code/project/chan_current", elements: [sidebarLink] });

  const started = env.sent.filter((m) => m.type === "started");
  assert.equal(started.length, 1);
  assert.equal(started[0].threadId, "project:/code/project/chan_other");
  assert.equal(started[0].title, "Snowboarding");

  // Navigating into that running project hands off to per-thread tracking without false completion.
  env.setPath("/code/project/chan_other");
  const threadCard = makeEl("div", {}, {
    children: [
      makeEl("a", { href: "/code/project/chan_other?thread=cmsg_9" }, { text: "Live thread" }),
      makeEl("span", {}, { text: "Working" })
    ]
  });
  env.setElements([sidebarLink, threadCard]);
  env.advance(0);
  env.advance(2000);
  assert.ok(env.sent.some((m) => m.type === "drop" && m.threadId === "project:/code/project/chan_other"));
  assert.equal(env.sent.some((m) => m.type === "finished" && m.threadId === "project:/code/project/chan_other"), false);
});

test("Claude Duet tracks Working tasks individually and finishes on Ready for review", () => {
  const workingTask = makeEl("a", {
    href: "/duet?task=uf49&pane=tasks",
    "aria-label": "Explain how a toaster works, Working, Updated just now"
  });
  const idleTask = makeEl("a", {
    href: "/duet?task=u9b0&pane=tasks",
    "aria-label": "Old brief, Ready for review, Updated 2 weeks ago"
  });
  const env = loadContent({ pathname: "/duet", search: "?pane=tasks", elements: [workingTask, idleTask] });

  const started = env.sent.filter((m) => m.type === "started");
  assert.equal(started.length, 1);
  assert.equal(started[0].site, "Claude Duet");
  assert.equal(started[0].threadId, "duet:uf49");
  assert.equal(started[0].title, "Explain how a toaster works");

  const doneTask = makeEl("a", {
    href: "/duet?task=uf49&pane=tasks",
    "aria-label": "Explain how a toaster works, Ready for review, Updated just now"
  });
  env.setElements([doneTask, idleTask]);
  env.advance(0);
  env.advance(1600);
  const finished = env.sent.filter((m) => m.type === "finished");
  assert.equal(finished.length, 1);
  assert.equal(finished[0].threadId, "duet:uf49");
});

test("revived multi-thread tab still sends settled when one sub-thread remains running", () => {
  const workingTask = makeEl("a", {
    href: "/duet?task=still_running&pane=tasks",
    "aria-label": "Long task, Working, Updated just now"
  });
  const env = loadContent({ pathname: "/duet", search: "?pane=tasks", elements: [workingTask] });

  assert.ok(env.sent.some((m) => m.type === "started" && m.threadId === "duet:still_running"));
  env.advance(16000);
  assert.equal(env.sent.some((m) => m.type === "settled" && !m.threadId), false);
  env.advance(30000);
  assert.ok(env.sent.some((m) => m.type === "settled" && !m.threadId));
});

test("ChatGPT Dot detects working-indicator / data-dot-typing and finishes when idle", () => {
  const typing = makeEl("div", { "data-dot-typing": "true" }, {
    children: [makeEl("div", { class: "working-indicator", "data-visible": "true" })]
  });
  const env = loadContent({ hostname: "chatgpt.com", pathname: "/dots/abc", title: "Dot", elements: [typing] });

  assert.ok(env.sent.some((m) => m.type === "started" && m.site === "ChatGPT Dot"));
  assert.equal(env.probe().generating, true);

  const idle = makeEl("div", {}, {
    children: [makeEl("div", { class: "working-indicator", "data-visible": "false" })]
  });
  env.setElements([idle]);
  env.advance(0);
  env.advance(1600);
  assert.ok(env.sent.some((m) => m.type === "finished" && m.site === "ChatGPT Dot"));
  assert.equal(env.probe().generating, false);
});

test("openThread falls back to same-origin navigation when no visible link matches", () => {
  const env = loadContent({ pathname: "/duet", search: "?pane=everything" });
  env.sendMsg({ type: "openThread", url: "https://claude.ai/duet?task=uf49&pane=tasks" });
  assert.equal(env.location.assigned, "https://claude.ai/duet?task=uf49&pane=tasks");
});

test("minimized Claude Code threads with identical titles are tracked as separate rows", () => {
  const makeRow = (id, status) =>
    makeEl("div", {}, {
      children: [
        makeEl("span", { id, "data-question-stop-entry": "" }, {
          children: ["Fix build", makeEl("span", { class: "sr-only" }, { text: status })]
        })
      ]
    });

  const env = loadContent({
    pathname: "/code/project/chan_1",
    elements: [makeRow("entry_1", "Step 1 of 2: Running"), makeRow("entry_2", "Step 1 of 2: Running")]
  });

  const started = env.sent.filter((m) => m.type === "started");
  assert.equal(started.length, 2);
  assert.notEqual(started[0].threadId, started[1].threadId);

  env.setElements([makeRow("entry_1", "Resolved"), makeRow("entry_2", "Step 1 of 2: Running")]);
  env.advance(0);
  env.advance(1600);
  const finished = env.sent.filter((m) => m.type === "finished");
  assert.deepEqual(finished.map((m) => m.threadId), [started[0].threadId]);
});

test("Claude Code overview row with multiple links to the same thread keeps tracking with thread URL", () => {
  const row = makeEl("div", {}, {
    children: [
      makeEl("a", { href: "/code/project/chan_1?thread=cmsg_1", tabindex: "-1" }),
      makeEl("span", {}, {
        children: [
          makeEl("span", {}, {
            children: [
              makeEl("a", { href: "/code/project/chan_1?thread=cmsg_1" }, { text: "Run toast 1 sleep command" }),
              makeEl("a", { href: "/code/project/chan_1?thread=cmsg_1", tabindex: "-1" }, { text: "Sleep 15 seconds" })
            ]
          }),
          "Working"
        ]
      })
    ]
  });

  const env = loadContent({ pathname: "/code/project/chan_1", title: "OpenToaster Live Demo", elements: [row] });
  const started = env.sent.filter((m) => m.type === "started");
  assert.equal(started.length, 1);
  assert.equal(started[0].threadId, "thread:cmsg_1");
  assert.equal(started[0].title, "Run toast 1 sleep command");
  assert.equal(started[0].url, "https://claude.ai/code/project/chan_1?thread=cmsg_1");
});

test("Claude Code minimized entry drops cleanly without false completion when overview link renders", () => {
  const minimized = makeEl("div", {}, {
    children: [
      makeEl("span", { "data-question-stop-entry": "" }, {
        children: ["Run toast A", makeEl("span", { class: "sr-only" }, { text: "Working" })]
      })
    ]
  });
  const overview = makeEl("div", {}, {
    children: [
      makeEl("a", { href: "/code/project/chan_1?thread=cmsg_a" }, { text: "Run toast A" }),
      makeEl("span", {}, { text: "Working" })
    ]
  });

  const env = loadContent({ pathname: "/code/project/chan_1", elements: [minimized] });
  const projId = env.sent.find((m) => m.type === "started")?.threadId;
  assert.ok(projId.startsWith("proj:"));

  env.setElements([minimized, overview]);
  env.advance(0);
  env.advance(2000);

  assert.ok(env.sent.some((m) => m.type === "started" && m.threadId === "thread:cmsg_a"));
  assert.ok(env.sent.some((m) => m.type === "drop" && m.threadId === projId));
  assert.ok(!env.sent.some((m) => m.type === "finished" && m.threadId === projId));
});

test("finished minimized thread is not dropped when an already-running overview thread shares its title", () => {
  const overview = makeEl("div", {}, {
    children: [
      makeEl("a", { href: "/code/project/chan_1?thread=cmsg_1" }, { text: "Fix build" }),
      makeEl("span", {}, { text: "Working" })
    ]
  });
  const minimized1 = makeEl("div", {}, {
    children: [
      makeEl("span", { id: "m1", "data-question-stop-entry": "" }, {
        children: ["Fix build", makeEl("span", { class: "sr-only" }, { text: "Working" })]
      })
    ]
  });
  const minimized2 = makeEl("div", {}, {
    children: [
      makeEl("span", { id: "m2", "data-question-stop-entry": "" }, {
        children: ["Fix build", makeEl("span", { class: "sr-only" }, { text: "Working" })]
      })
    ]
  });

  const env = loadContent({ pathname: "/code/project/chan_1", elements: [overview, minimized1, minimized2] });
  const projId = env.sent.find((m) => m.type === "started" && m.threadId.startsWith("proj:"))?.threadId;
  assert.ok(projId);

  // Second minimized thread finishes while overview thread with the same title keeps running.
  env.setElements([overview, minimized1]);
  env.advance(0);
  env.advance(1600);

  assert.ok(!env.sent.some((m) => m.type === "drop" && m.threadId === projId));
  assert.ok(env.sent.some((m) => m.type === "finished" && m.threadId === projId));
});

test("resolved overview thread does not borrow working status across section boundary or from a title named Working", () => {
  const main = makeEl("main", {}, {
    children: [
      makeEl("div", {}, {
        children: [
          makeEl("span", { id: "m1", "data-question-stop-entry": "" }, {
            children: ["Other task", makeEl("div", { "data-testid": "task-step-dots" })]
          })
        ]
      }),
      makeEl("section", {}, {
        children: [
          makeEl("div", {}, {
            children: [
              makeEl("span", {}, {
                children: [makeEl("a", { href: "/code/project/chan_1?thread=cmsg_done" }, { text: "Working" })]
              }),
              makeEl("span", {}, { text: "Resolved" })
            ]
          })
        ]
      })
    ]
  });

  const env = loadContent({ pathname: "/code/project/chan_1", elements: [main] });
  const startedIds = env.sent.filter((m) => m.type === "started").map((m) => m.threadId);
  assert.ok(!startedIds.includes("thread:cmsg_done"));
  assert.ok(startedIds.some((id) => id.startsWith("proj:")));
});

test("slow-hydrating reloaded Devin tab does not false-settle at 25s and detects Stop button via MutationObserver", async () => {
  const env = loadContent({ hostname: "app.devin.ai", pathname: "/sessions/abc", title: "Devin", buttons: [] });

  env.advance(24000);
  assert.equal(env.sent.some((m) => m.type === "settled"), false, "must not settle during 25s hydration");

  // Simulate throttled background tab: Stop button mounts at 25s without setInterval firing.
  env.advanceClockOnly(1000);
  env.setButtons([makeButton({ "aria-label": "Stop Devin" })]);
  await env.triggerMutation();

  assert.ok(env.sent.some((m) => m.type === "started" && m.site === "Devin"));
  assert.equal(env.sent.some((m) => m.type === "settled"), false);

  env.advance(30000);
  assert.equal(env.sent.some((m) => m.type === "settled"), false, "once started, must never send settled");
});

test("reloaded tab waits for document.readyState === complete before sending settled", () => {
  const env = loadContent({ hostname: "app.devin.ai", pathname: "/sessions/abc", title: "Devin", readyState: "loading" });

  env.advance(50000);
  assert.equal(env.sent.some((m) => m.type === "settled"), false);

  env.document.readyState = "complete";
  env.advance(750);
  assert.ok(env.sent.some((m) => m.type === "settled"));
});
