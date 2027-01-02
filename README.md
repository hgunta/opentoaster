# <img src="brand/toaster.svg" width="40" alt=""> OpenToaster

Know when your AI chats and coding agents are done, without babysitting them.

| Tool | Tracked via | Status |
|---|---|---|
| ChatGPT, Gemini | Extension (looks for the Stop button) | Tested on the live sites |
| Claude.ai | Extension | Tested on mock pages only |
| Codex web (chatgpt.com/codex), Claude Code on the web (claude.ai/code) | Extension | Best-guess detection, unverified |
| Jules (jules.google.com), Devin (app.devin.ai) | Extension | Best-guess detection, unverified |
| Claude Desktop (regular chats, Windows) | Widget watches the app's Stop response button via Windows UI Automation (tray: **Watch Claude Desktop chats**) | Tested with a real Claude Desktop chat on Windows |
| Claude Code CLI, Codex CLI, Gemini CLI | Their hook settings, added by the widget | Hook setup and script tested on Windows; not yet with the real CLIs |
| Cursor (desktop app agent chats) | `~/.cursor/hooks.json`, added by the widget | Hook setup tested; not yet with the real app |

Two parts:

| Part | What it does | Required? |
|---|---|---|
| `widget/` (Windows app "OpenToaster") | Always-on-top toaster widget that keeps every thread in view: **Toasting** (running), **Ready** (finished, not looked at yet), **Eaten** (finished and viewed). Plays a toaster pop-and-ding when a chat finishes. Each thread shows its site's logo. |
| `extension/` (Chrome/Edge) | Runs in the background, watches chat tabs and feeds the widget. Its toolbar popup only shows whether the widget is connected. |

## Install

**[Download Windows installer](https://github.com/hgunta/opentoaster/releases/latest)** · **[Add to Chrome](https://chromewebstore.google.com/detail/opentoaster/gfgimbclndbmkmphbelphclhdaafhgal)**

Install both components once. The widget and store-installed Chrome extension update independently.

### 1. Widget (once)
Run `OpenToaster-Setup-<version>.exe`. Starting with v1.2.6, the installer uses the default per-user installation location and launches the widget automatically, with no installation-directory wizard. Windows may show a SmartScreen warning because the installer is not code-signed; only proceed if you trust the download from this repository. The installer adds Start menu and desktop shortcuts and an uninstaller (Settings → Apps). The widget starts with Windows and lives in the tray. Uninstalling removes the app, its settings and any terminal-tool hooks it added.

### 2. Extension (once)

**Chrome (recommended):** Open [OpenToaster on the Chrome Web Store](https://chromewebstore.google.com/detail/opentoaster/gfgimbclndbmkmphbelphclhdaafhgal), click **Add to Chrome**, then approve the browser prompt. Keep Chrome open and the widget will connect automatically. In widget v1.2.6 or later, **Browser setup** in the widget or tray menu opens the store listing and reports the current connection status.

If you previously loaded an unpacked copy, remove or disable it in `chrome://extensions` before adding the store version to avoid duplicate tracking. The store version updates automatically when a new extension version is published.

**Manual installation (Edge or development):** If you cannot use the store listing, follow these steps:

1. Unzip `opentoaster-extension.zip` somewhere permanent, e.g. `C:\Tools\opentoaster`.
2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode**.
3. **Load unpacked** → pick the `extension` folder.
4. Reload chat tabs that were already open. The extension finds the widget on its own.

### 3. Terminal tools (optional)
Right-click the OpenToaster tray icon → **Connect Claude Code, Codex, Gemini CLI and Cursor**. This adds hooks to `~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.gemini/settings.json` and `~/.cursor/hooks.json` (only for tools that are installed; the original file is saved next to it as `*.toaster-backup`). Start a new session in each tool (restart Cursor) afterwards. Codex asks you to trust new hooks once: run `/hooks` and trust the Toaster entries. **Disconnect coding tools** removes them again.

Terminal threads show up as `<project folder> · <your prompt>`. Clicking one marks it read (the widget can't bring a terminal window to the front). If you interrupt Claude Code with Esc, its thread stays in Toasting until your next prompt.

## Using it
- A thread moves from **Ready** to **Eaten** when you switch to its tab, click it in the widget, or hit ✓.
- Click any thread in the widget to jump to that tab. **Mark all read** / **Clear** tidy up.
- **–** shrinks the widget to a mini toaster: slices glow while chats are toasting, a slice pops up when one is ready, and badges show the counts. Click it to expand. Drag the header or the mini toaster to move it.
- Speaker button mutes the toaster sound.
- **Ctrl+Alt+T** switches between the full widget and the mini toaster from anywhere. On a Mac it is **Ctrl+Cmd+T**.
- **Ctrl+Alt+R** (Mac: **Ctrl+Cmd+R**) cycles through chats from anywhere. Each press opens the toaster, moves a highlight box to the next chat (Ready first, then Toasting, then Eaten, then back to the top) and brings that chat's tab to the front. The list holds still while you keep pressing and settles about two seconds after you stop. Terminal and Claude Desktop chats are only highlighted and marked read, because the widget can't bring those windows forward.
- Right-click the widget or the tray icon: Theme (Match Windows / Light / Dark), hide completely, toggle "Start with Windows", quit.

## How it works
- `extension/content.js` checks each chat page for the site's "Stop" button, which only exists while a reply is streaming. Gone for 1.5 s = finished. If Chrome unloads or freezes a tab that is still Toasting, the extension reloads it to check again. If a site changes its markup, update `SITES` at the top of that file.
- Terminal hooks run `toaster-hook.ps1`, which POSTs the hook's JSON to `http://127.0.0.1:47823/hook/<tool>`. Requests from web pages are rejected.
- The extension connects to the widget over `ws://127.0.0.1:47823` (localhost only; the widget only accepts browser-extension origins) and retries every 30 s if the widget isn't running.

## Updates
- **Widget:** updates itself. It checks GitHub Releases at startup and every 6 hours, downloads new versions in the background and asks to restart. Tray → **Check for updates** checks right away. The log is `%APPDATA%\LLM Thread Widget\updater.log` (the settings folder kept its pre-rename name).
- **Focus diagnostics (Windows):** right-click the widget or tray icon → **Open focus diagnostics**. This local log records only browser type, timestamp and native activation outcome (no chat text, titles or URLs).
- **Chrome Web Store extension:** Chrome updates it automatically when a new version is published to the store. A GitHub release alone does not update the store listing.
- **Manually installed extension:** replace the `extension` folder with the one from the new release's zip, then click the reload icon in `chrome://extensions` or `edge://extensions`.

## Releasing a new version
1. Make the change, then bump `"version"` in `widget/package.json` (e.g. `1.0.1`), and in `extension/manifest.json` if the extension changed.
2. Commit, then tag and push: `git tag v1.0.1 && git push origin main v1.0.1`.
3. The **Release** GitHub Action builds the installer on Windows and publishes it, with the extension zip, as a GitHub release. Installed widgets pick it up automatically.

## Building locally
```
cd widget
npm install
# On Windows, build the native focus helper once:
powershell -NoProfile -File build/build-focus-helper.ps1
npm start           # run locally
npm run dist:win    # installer + zip in widget/dist (on Linux this needs wine)
```

## License
[MIT](LICENSE)
