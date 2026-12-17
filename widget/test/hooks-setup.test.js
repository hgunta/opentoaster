const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { configureHooks, hookCommand, scriptName, MARK_WIN, MARK_POSIX } = require("../src/hooks-setup");

function makeHome(dirs) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opentoaster-hooks-"));
  for (const d of dirs) fs.mkdirSync(path.join(home, d), { recursive: true });
  return home;
}

test("scriptName and hookCommand choose sh on macOS and PowerShell on Windows", () => {
  assert.equal(scriptName("darwin"), MARK_POSIX);
  assert.equal(scriptName("win32"), MARK_WIN);
  assert.equal(
    hookCommand("/Users/dev/Library/Application Support/LLM Thread Widget/toaster-hook.sh", "claude", "darwin"),
    'sh "/Users/dev/Library/Application Support/LLM Thread Widget/toaster-hook.sh" claude'
  );
  assert.match(hookCommand("C:\\Users\\dev\\toaster-hook.ps1", "claude", "win32"), /^powershell -NoProfile/);
});

test("macOS hook setup writes sh entries, preserves existing hooks, and disconnects cleanly", () => {
  const home = makeHome([".claude", ".codex", ".gemini", ".cursor"]);
  try {
    fs.writeFileSync(
      path.join(home, ".cursor", "hooks.json"),
      JSON.stringify({ version: 1, hooks: { stop: [{ command: "echo user-hook" }] } })
    );
    const script = "/Users/dev/Library/Application Support/LLM Thread Widget/toaster-hook.sh";
    const connected = configureHooks(script, true, home, "darwin");
    assert.deepEqual(connected, [
      "Claude Code: connected",
      "Codex: connected",
      "Gemini CLI: connected",
      "Cursor: connected"
    ]);

    const claude = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
    const claudeEntry = claude.hooks.Stop[0].hooks[0];
    assert.equal(claudeEntry.command, `sh "${script}" claude`);
    assert.equal(claudeEntry.shell, undefined);

    const codex = JSON.parse(fs.readFileSync(path.join(home, ".codex", "hooks.json"), "utf8"));
    const codexEntry = codex.hooks.Stop[0].hooks[0];
    assert.equal(codexEntry.command, `sh "${script}" codex`);
    assert.equal(codexEntry.commandWindows, undefined);

    const cursor = JSON.parse(fs.readFileSync(path.join(home, ".cursor", "hooks.json"), "utf8"));
    assert.equal(cursor.version, 1);
    assert.equal(cursor.hooks.stop.length, 2);
    assert.equal(cursor.hooks.stop[0].command, "echo user-hook");
    assert.equal(cursor.hooks.stop[1].command, `sh "${script}" cursor`);
    assert.ok(fs.existsSync(path.join(home, ".cursor", "hooks.json.toaster-backup")));

    const disconnected = configureHooks(script, false, home, "darwin");
    assert.deepEqual(disconnected, [
      "Claude Code: disconnected",
      "Codex: disconnected",
      "Gemini CLI: disconnected",
      "Cursor: disconnected"
    ]);
    const cursorAfter = JSON.parse(fs.readFileSync(path.join(home, ".cursor", "hooks.json"), "utf8"));
    assert.deepEqual(cursorAfter.hooks.stop, [{ command: "echo user-hook" }]);
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeAfter.hooks, undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Windows hook setup includes PowerShell shell and commandWindows fields", () => {
  const home = makeHome([".claude", ".codex"]);
  try {
    const script = "C:\\Users\\dev\\toaster-hook.ps1";
    configureHooks(script, true, home, "win32");
    const claude = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
    assert.equal(claude.hooks.Stop[0].hooks[0].shell, "powershell");
    const codex = JSON.parse(fs.readFileSync(path.join(home, ".codex", "hooks.json"), "utf8"));
    assert.equal(codex.hooks.Stop[0].hooks[0].commandWindows, codex.hooks.Stop[0].hooks[0].command);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("toaster-hook.sh always outputs valid JSON for Cursor and other tools", { skip: process.platform === "win32" }, () => {
  const script = path.join(__dirname, "..", "assets", "toaster-hook.sh");
  const claudeOut = execFileSync("sh", [script, "claude"], { input: "{}", encoding: "utf8" }).trim();
  assert.equal(claudeOut, "{}");
  const cursorOut = execFileSync("sh", [script, "cursor"], { input: "{}", encoding: "utf8" }).trim();
  assert.equal(cursorOut, '{"continue":true}');
});
