// Claude Desktop's regular chats have no hooks, so a PowerShell UI Automation script
// (assets/claude-desktop-watch.ps1) reports whether each Claude window is replying.
const { spawn } = require("node:child_process");

const SCRIPT = "claude-desktop-watch.ps1";
const PREFIX = "claude-desktop:";
const ICON = "https://www.google.com/s2/favicons?domain=claude.ai&sz=64";

// Updates rows in `threads` from one window snapshot. Returns true if anything changed.
function applyDesktopWindows(threads, windows, now = Date.now()) {
  let changed = false;
  const live = new Set();
  for (const w of windows) {
    const id = PREFIX + w.id;
    const title = String(w.title || "").trim();
    const prev = threads.get(id);
    live.add(id);
    if (w.busy) {
      if (prev && prev.status === "generating") {
        if (title && prev.title !== title) {
          prev.title = title;
          changed = true;
        }
        continue;
      }
      // A different chat in the same window: keep the previous chat's unread result as its own row.
      if (prev && !prev.seen && prev.title !== title) {
        const archived = `${id}#${prev.startedAt}`;
        threads.set(archived, { ...prev, tabId: archived });
      }
      threads.set(id, {
        tabId: id, site: "Claude", favIconUrl: ICON, browser: "Claude Desktop", title,
        status: "generating", startedAt: now, finishedAt: null, seen: false
      });
      changed = true;
    } else if (prev && prev.status === "generating") {
      Object.assign(prev, { status: "done", finishedAt: now, seen: false });
      changed = true;
    }
  }
  // A window that closed mid-reply never finished; keep its finished rows until read.
  for (const [id, t] of threads) {
    if (id.startsWith(PREFIX) && !live.has(id) && t.status === "generating") {
      threads.delete(id);
      changed = true;
    }
  }
  return changed;
}

function watchClaudeDesktop(script, onWindows, { run = spawn, restartMs = 5000 } = {}) {
  let child;
  let timer;
  let stopped = false;
  const start = () => {
    child = run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], {
      windowsHide: true
    });
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        try {
          const windows = JSON.parse(line);
          if (Array.isArray(windows)) onWindows(windows);
        } catch {
          // Ignore anything that isn't a window snapshot.
        }
      }
    });
    child.on("error", () => {});
    child.on("exit", () => {
      if (!stopped) timer = setTimeout(start, restartMs);
    });
  };
  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (child) child.kill();
  };
}

module.exports = { applyDesktopWindows, watchClaudeDesktop, SCRIPT };
