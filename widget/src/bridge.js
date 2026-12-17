// Local server on 127.0.0.1:47823.
// - WebSocket: the browser extension streams chat-tab state. Each browser is its own connection.
// - POST /hook/<tool>: Claude Code, Codex, Gemini CLI and Cursor hooks report turn start/finish.
// - desktopWindows(): the Claude Desktop watcher reports which Claude windows are replying.
const http = require("http");
const { WebSocketServer } = require("ws");
const { applyDesktopWindows } = require("./claude-desktop");

const PORT = 47823;
const favicon = (domain) => `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;
const CLI_TOOLS = {
  claude: { site: "Claude Code", icon: favicon("claude.ai") },
  codex: { site: "Codex", icon: favicon("chatgpt.com") },
  gemini: { site: "Gemini CLI", icon: favicon("gemini.google.com") },
  cursor: { site: "Cursor", icon: favicon("cursor.com") }
};
// Cursor uses its own event and field names; map them onto the Claude Code shape.
const CURSOR_EVENTS = { beforeSubmitPrompt: "UserPromptSubmit", stop: "Stop", sessionEnd: "SessionEnd" };
function normalizeHook(tool, p) {
  if (tool !== "cursor") return p;
  return {
    ...p,
    session_id: p.conversation_id,
    hook_event_name: CURSOR_EVENTS[p.hook_event_name] || p.hook_event_name,
    cwd: p.cwd || (p.workspace_roots || [])[0]
  };
}
const START = new Set(["UserPromptSubmit", "BeforeAgent"]);
const FINISH = new Set(["Stop", "StopFailure", "AfterAgent", "Interrupt"]);
const END = new Set(["SessionEnd"]);

function startBridge(onChange) {
  const clients = new Map(); // id -> { ws, browser, threads }
  const cli = new Map(); // "<tool>:<session_id>" -> thread
  let nextId = 1;

  const snapshot = () => {
    const threads = [];
    for (const [cid, c] of clients) {
      for (const t of c.threads) threads.push({ ...t, key: `${cid}:${t.tabId}`, clientId: cid, browser: c.browser });
    }
    for (const t of cli.values()) threads.push({ ...t, key: `cli:${t.tabId}`, clientId: "cli", browser: t.browser || "Terminal" });
    return { connected: clients.size > 0 || cli.size > 0, threads };
  };
  const emit = () => onChange(snapshot());

  function handleHook(tool, payload) {
    const meta = CLI_TOOLS[tool];
    // Cursor can also run Claude Code's hooks; its own Cursor hook already reports that turn.
    if (tool === "claude" && payload?.cursor_version) return;
    const p = payload && normalizeHook(tool, payload);
    if (!meta || !p || !p.session_id) return;
    const id = `${tool}:${p.session_id}`;
    const ev = p.hook_event_name;
    const prev = cli.get(id);
    if (END.has(ev)) {
      // Keep finished-but-unread turns around after the session exits.
      if (prev && (prev.status === "generating" || prev.seen)) cli.delete(id);
      return emit();
    }
    const project = String(p.cwd || "").split(/[\\/]/).filter(Boolean).pop() || meta.site;
    const t = prev || { tabId: id, site: meta.site, favIconUrl: meta.icon, title: project, status: "done", seen: true };
    if (START.has(ev)) {
      const prompt = String(p.prompt || "").replace(/\s+/g, " ").trim();
      const short = prompt.length > 60 ? `${prompt.slice(0, 60)}…` : prompt;
      Object.assign(t, {
        title: short ? `${project} · ${short}` : project,
        status: "generating",
        startedAt: Date.now(),
        finishedAt: null,
        seen: false
      });
    } else if (FINISH.has(ev)) {
      if (prev && prev.status !== "generating") return;
      Object.assign(t, { status: "done", finishedAt: Date.now(), seen: false });
    } else {
      return;
    }
    cli.set(id, t);
    emit();
  }

  function applyLocal(cmd) {
    for (const [id, t] of cli) {
      if (t.status !== "done") continue;
      if ((cmd.type === "focus" || cmd.type === "markRead") && t.tabId === cmd.tabId) t.seen = true;
      if (cmd.type === "markAllRead") t.seen = true;
      if (cmd.type === "clearRead" && t.seen) cli.delete(id);
    }
    emit();
  }

  const server = http.createServer((req, res) => {
    const m = req.method === "POST" && /^\/hook\/(\w+)$/.exec(req.url);
    // Web pages can reach localhost too. Hook clients send no Origin and set X-Toaster,
    // which a page can't do without a CORS preflight that this server never answers.
    if (!m || req.headers.origin || req.headers["x-toaster"] !== "1") {
      res.writeHead(404);
      return res.end();
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      try {
        handleHook(m[1], JSON.parse(body));
      } catch {
        // Ignore malformed hook payloads.
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });
  });

  const wss = new WebSocketServer({
    server,
    verifyClient: ({ origin }) => /^(chrome|moz)-extension:\/\//.test(origin || "")
  });
  wss.on("error", (err) => console.error("bridge error:", err.message));
  server.on("error", (err) => console.error("bridge error:", err.message));
  wss.on("connection", (ws) => {
    const id = nextId++;
    clients.set(id, { ws, browser: "Browser", threads: [] });
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      const c = clients.get(id);
      if (msg.type === "state" && Array.isArray(msg.threads)) {
        c.threads = msg.threads;
        if (msg.browser) c.browser = msg.browser;
        emit();
      }
    });
    ws.on("close", () => {
      clients.delete(id);
      emit();
    });
    emit();
  });
  server.listen(PORT, "127.0.0.1");

  return {
    snapshot,
    browserConnected: () => clients.size > 0,
    desktopWindows(windows) {
      if (applyDesktopWindows(cli, windows)) emit();
    },
    sendCommand(cmd) {
      if (cmd.clientId === "cli" || !cmd.clientId) applyLocal(cmd);
      if (cmd.clientId === "cli") return;
      const targets = cmd.clientId ? [clients.get(cmd.clientId)] : [...clients.values()];
      for (const c of targets) {
        if (c && c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(cmd));
      }
    }
  };
}

module.exports = { startBridge, PORT };
