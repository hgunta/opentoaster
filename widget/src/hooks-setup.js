// Adds (or removes) Toaster hooks in the user-level configs of Claude Code, Codex, Gemini CLI and Cursor.
const fs = require("fs");
const os = require("os");
const path = require("path");

const MARK_WIN = "toaster-hook.ps1";
const MARK_POSIX = "toaster-hook.sh";
const MARKS = [MARK_WIN, MARK_POSIX];
const scriptName = (platform = process.platform) => (platform === "win32" ? MARK_WIN : MARK_POSIX);
const MARK = scriptName();

const TOOLS = [
  {
    name: "Claude Code",
    tool: "claude",
    file: [".claude", "settings.json"],
    events: ["UserPromptSubmit", "Stop", "StopFailure", "SessionEnd"],
    handler: (command, platform) =>
      platform === "win32"
        ? { type: "command", command, shell: "powershell", async: true, timeout: 10 }
        : { type: "command", command, async: true, timeout: 10 }
  },
  {
    name: "Codex",
    tool: "codex",
    file: [".codex", "hooks.json"],
    events: ["UserPromptSubmit", "Stop", "Interrupt", "SessionEnd"],
    handler: (command, platform) =>
      platform === "win32"
        ? { type: "command", command, commandWindows: command, async: true, timeout: 10 }
        : { type: "command", command, async: true, timeout: 10 }
  },
  {
    name: "Gemini CLI",
    tool: "gemini",
    file: [".gemini", "settings.json"],
    events: ["BeforeAgent", "AfterAgent", "SessionEnd"],
    handler: (command) => ({ name: "toaster", type: "command", command, timeout: 5000 })
  },
  {
    // Cursor's hooks.json lists hook entries directly under each event, without matcher groups.
    name: "Cursor",
    tool: "cursor",
    file: [".cursor", "hooks.json"],
    events: ["beforeSubmitPrompt", "stop", "sessionEnd"],
    flat: true,
    base: { version: 1 },
    handler: (command) => ({ command, timeout: 10 })
  }
];

const hookCommand = (script, tool, platform = process.platform) =>
  platform === "win32"
    ? `powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${script}" ${tool}`
    : `sh "${script}" ${tool}`;

const isToasterCommand = (cmd) => MARKS.some((m) => String(cmd || "").includes(m));
const hasToasterHooks = (file) => {
  if (!fs.existsSync(file)) return false;
  const content = fs.readFileSync(file, "utf8");
  return MARKS.some((m) => content.includes(m));
};

function configureHooks(scriptPath, enable, home = os.homedir(), platform = process.platform) {
  const results = [];
  for (const t of TOOLS) {
    const file = path.join(home, ...t.file);
    if (!fs.existsSync(path.dirname(file)) || (!enable && !hasToasterHooks(file))) {
      if (enable) results.push(`${t.name}: not found, skipped`);
      continue;
    }
    let cfg = { ...t.base };
    if (fs.existsSync(file)) {
      try {
        cfg = { ...t.base, ...JSON.parse(fs.readFileSync(file, "utf8") || "{}") };
      } catch {
        results.push(`${t.name}: couldn't parse ${file}, left unchanged`);
        continue;
      }
      if (!fs.existsSync(`${file}.toaster-backup`)) fs.copyFileSync(file, `${file}.toaster-backup`);
    }
    const hooks = cfg.hooks || {};
    const isOurs = (h) => isToasterCommand(h.command) || isToasterCommand(h.commandWindows);
    for (const ev of t.events) {
      const groups = t.flat
        ? (hooks[ev] || []).filter((h) => !isOurs(h))
        : (hooks[ev] || [])
            .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) }))
            .filter((g) => g.hooks.length);
      const entry = t.handler(hookCommand(scriptPath, t.tool, platform), platform);
      if (enable) groups.push(t.flat ? entry : { hooks: [entry] });
      if (groups.length) hooks[ev] = groups;
      else delete hooks[ev];
    }
    if (Object.keys(hooks).length) cfg.hooks = hooks;
    else delete cfg.hooks;
    fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`);
    results.push(`${t.name}: ${enable ? "connected" : "disconnected"}`);
  }
  return results;
}

module.exports = { configureHooks, hookCommand, scriptName, MARK, MARK_WIN, MARK_POSIX };
