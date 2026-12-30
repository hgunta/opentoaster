const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../../extension/content.js"), "utf8");

function makeButton(attrs, { visible = true } = {}) {
  return {
    tagName: "BUTTON",
    attrs,
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    getClientRects: () => (visible ? [{ width: 24, height: 24 }] : [])
  };
}

function matchesSelector(el, sel) {
  if (sel.startsWith("button") && el.tagName !== "BUTTON") return false;
  const attrRe = /\[([a-z0-9-]+)(?:="([^"]*)"(\s+i)?)?\]/gi;
  let m;
  let found = false;
  while ((m = attrRe.exec(sel))) {
    found = true;
    const [, name, val, ci] = m;
    const actual = el.getAttribute(name);
    if (actual == null) return false;
    if (val !== undefined) {
      if (ci ? actual.toLowerCase() !== val.toLowerCase() : actual !== val) return false;
    }
  }
  return found;
}

function loadContent({ hostname = "claude.ai", pathname = "/code/project/chan_1", buttons = [] } = {}) {
  const sent = [];
  const listeners = [];
  const timers = [];
  let currentButtons = buttons;
  let now = 1000;

  const document = {
    title: "Snowboarding - Claude Code",
    documentElement: {},
    querySelectorAll: (sel) => {
      if (sel === "button[aria-label], button[title], button[data-testid]") {
        return currentButtons.filter((b) => b.getAttribute("aria-label") || b.getAttribute("title") || b.getAttribute("data-testid"));
      }
      return currentButtons.filter((b) => matchesSelector(b, sel));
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
    observe() {}
    disconnect() {}
  }

  const FakeDate = { now: () => now };

  vm.runInNewContext(SOURCE, {
    location: { hostname, pathname, href: `https://${hostname}${pathname}` },
    document,
    window: { addEventListener() {}, removeEventListener() {} },
    chrome,
    MutationObserver,
    Date: FakeDate,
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
    setButtons: (next) => {
      currentButtons = next;
    },
    advance: (ms) => {
      now += ms;
      timers.forEach((fn) => fn());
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
