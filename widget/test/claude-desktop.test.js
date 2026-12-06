const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { applyDesktopWindows, watchClaudeDesktop } = require("../src/claude-desktop");

test("a Claude window replying toasts, then pops Ready when the reply ends", () => {
  const threads = new Map();
  assert.equal(applyDesktopWindows(threads, [{ id: "42", busy: true, title: "" }], 1000), true);
  const row = threads.get("claude-desktop:42");
  assert.deepEqual(
    { site: row.site, browser: row.browser, status: row.status, startedAt: row.startedAt, seen: row.seen },
    { site: "Claude", browser: "Claude Desktop", status: "generating", startedAt: 1000, seen: false }
  );
  assert.equal(applyDesktopWindows(threads, [{ id: "42", busy: true, title: "Toaster story" }], 2000), true);
  assert.equal(row.title, "Toaster story");
  assert.equal(row.startedAt, 1000);
  assert.equal(applyDesktopWindows(threads, [{ id: "42", busy: true, title: "Toaster story" }], 2500), false);
  assert.equal(applyDesktopWindows(threads, [{ id: "42", busy: false, title: "" }], 3000), true);
  assert.deepEqual({ status: row.status, finishedAt: row.finishedAt, title: row.title }, { status: "done", finishedAt: 3000, title: "Toaster story" });
  assert.equal(applyDesktopWindows(threads, [{ id: "42", busy: false, title: "" }], 4000), false);
});

test("a new chat in the same window keeps the previous unread result", () => {
  const threads = new Map();
  applyDesktopWindows(threads, [{ id: "42", busy: true, title: "Toaster story" }], 1000);
  applyDesktopWindows(threads, [{ id: "42", busy: false }], 2000);
  applyDesktopWindows(threads, [{ id: "42", busy: true, title: "Bread poem" }], 3000);
  const old = threads.get("claude-desktop:42#1000");
  assert.deepEqual(
    { tabId: old.tabId, title: old.title, status: old.status, seen: old.seen },
    { tabId: "claude-desktop:42#1000", title: "Toaster story", status: "done", seen: false }
  );
  assert.equal(threads.get("claude-desktop:42").title, "Bread poem");
  applyDesktopWindows(threads, [{ id: "42", busy: false }], 4000);
  applyDesktopWindows(threads, [{ id: "42", busy: true, title: "Bread poem" }], 5000);
  assert.equal(threads.size, 2);
});

test("closing a window drops its unfinished row but keeps finished ones and other rows", () => {
  const threads = new Map([
    ["claude:abc", { tabId: "claude:abc", status: "generating" }],
    ["claude-desktop:1", { tabId: "claude-desktop:1", status: "done", seen: false }]
  ]);
  applyDesktopWindows(threads, [{ id: "2", busy: true }]);
  assert.equal(applyDesktopWindows(threads, []), true);
  assert.deepEqual([...threads.keys()], ["claude:abc", "claude-desktop:1"]);
});

test("watcher parses split JSON lines, skips noise, and restarts until stopped", async () => {
  const children = [];
  const run = (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => child.emit("exit");
    children.push({ child, cmd, args });
    return child;
  };
  const seen = [];
  const stop = watchClaudeDesktop("C:\w.ps1", (w) => seen.push(w), { run, restartMs: 1 });
  assert.equal(children[0].cmd, "powershell.exe");
  assert.equal(children[0].args.at(-1), "C:\w.ps1");
  children[0].child.stdout.write('[{"id":"1","busy":tr');
  children[0].child.stdout.write('ue,"title":""}]\r\nwarning\n[]\n');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, [[{ id: "1", busy: true, title: "" }], []]);
  children[0].child.emit("exit");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(children.length, 2);
  stop();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(children.length, 2);
});
