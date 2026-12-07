# Publishing the extension to the Chrome Web Store and Edge Add-ons

Upload `opentoaster-extension-store.zip` from the latest [release](https://github.com/hgunta/opentoaster/releases/latest) (manifest at the zip root). Images are in [`assets/`](assets).

## Listing

Chrome Web Store: [https://chromewebstore.google.com/detail/opentoaster/gfgimbclndbmkmphbelphclhdaafhgal](https://chromewebstore.google.com/detail/opentoaster/gfgimbclndbmkmphbelphclhdaafhgal) (extension ID `gfgimbclndbmkmphbelphclhdaafhgal`). Edge Add-ons listing not configured yet.

| Field | Value |
|---|---|
| Name | OpenToaster |
| Summary (132 chars max) | Never miss a finished AI reply. Shows which AI chat tabs are still working and which are done, in a desktop toaster widget. |
| Category | Productivity (Chrome: Workflow & Planning) |
| Language | English |
| Homepage / support URL | https://github.com/hgunta/opentoaster |
| Privacy policy URL | https://github.com/hgunta/opentoaster/blob/main/PRIVACY.md |

**Description** (don't list the supported sites or products by name: the Chrome Web Store rejects that as excessive keywords)

```
Start a long AI chat or agent task, switch to other work, and OpenToaster tells you when it's done, and keeps telling you until you look.

The extension watches your AI chat tabs and feeds the free OpenToaster desktop widget for Windows, a small always-on-top toaster:
• Toasting – replies still being generated
• Ready – finished, but you haven't looked yet (bright orange, with a toaster "pop" sound)
• Eaten – finished and read

Click a chat in the widget to jump straight to its tab, with the cursor already in the message box. The widget can shrink to a mini toaster whose slice pops up when something is ready. Ctrl+Alt+T switches between the two. Light and dark themes included.

Can also track AI coding tools running in your terminal (optional).

Requires the OpenToaster widget: https://github.com/hgunta/opentoaster/releases/latest

Private by design: everything stays on your computer. The extension only talks to the widget over localhost, never reads your conversation text, and has no servers, accounts or analytics. Open source (MIT).
```

## Privacy practices tab (Chrome)

**Single purpose:** Shows which AI chat tabs are still generating a reply and which have finished, in a desktop widget, so the user doesn't miss finished replies.

**Permission justifications**

| Permission | Justification |
|---|---|
| `storage` | Keeps the list of tracked chat tabs (status, title, timestamps) in session storage so it survives the service worker restarting. Cleared when the browser closes. |
| `alarms` | Retries the connection to the local desktop widget every 30 seconds if it isn't running yet. |
| `scripting` | When the extension is installed or updated, injects the detector into chat tabs that were already open, so the user doesn't have to reload them. |
| Host permissions (chatgpt.com, chat.openai.com, claude.ai, gemini.google.com, jules.google.com, app.devin.ai) | The content script checks these chat sites for the Stop button that appears while a reply is generating. No other sites are accessed. |

**Remote code:** No, I am not using remote code.

**Data usage:** tick **Website content**, since the extension reads the tab title and whether a Stop button is present. Then certify all three statements: data is not sold, not used for unrelated purposes, and not used for creditworthiness.

## Edge Add-ons
Use the same zip, description, privacy URL and images. Edge asks for a 300×300 logo (`assets/logo-300.png`), the 440×280 small promo tile and screenshots.

## After it's published
The Chrome listing is configured in the desktop Browser setup flow and installation guide. When an Edge listing is available, confirm its URL and ID in the dashboard before adding it. Prefer the standard store install and user approval path; it works without administrator privileges or developer mode and gives automatic browser updates. The optional registry integration in [`widget/build/installer.nsh`](../widget/build/installer.nsh) must be separately verified on clean Chrome/Edge profiles before enabling it; leave the IDs empty until that test passes. Do not use enterprise policy or force-install an extension on ordinary users' machines.

To publish an extension update later, bump `version` in `extension/manifest.json`, release, and upload the new `opentoaster-extension-store.zip` in the Chrome dashboard (and Edge when available). Check the published extension version before uploading; the GitHub release does not publish to the stores automatically.
