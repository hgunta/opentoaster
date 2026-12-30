// Detects whether the current chat tab is generating by looking for the site's "Stop" button.
(() => {
  const CHATGPT = {
    // Codex web lives under chatgpt.com/codex.
    name: (path) => (path.startsWith("/codex") ? "Codex" : "ChatGPT"),
    selectors: [
      '[data-testid="stop-button"]',
      'button[aria-label="Stop" i]',
      '#composer-submit-button[aria-label*="Stop" i]',
      'button[aria-label*="Stop streaming" i]',
      'form button[aria-label^="Stop" i]:not([aria-label*="record" i]):not([aria-label*="dictat" i]):not([aria-label*="voice" i])',
      '.result-streaming'
    ],
    composer: ['#prompt-textarea', 'textarea[name="prompt"]']
  };
  const SITES = {
    "chatgpt.com": CHATGPT,
    "chat.openai.com": CHATGPT,
    "claude.ai": {
      // Claude Code on the web lives under claude.ai/code.
      name: (path) => (path.startsWith("/code") ? "Claude Code" : "Claude"),
      selectors: [
        'button[aria-label="Stop response" i]',
        'button[data-testid="code-prompt-stop"]',
        'button[aria-label="Stop" i]',
        '[data-is-streaming="true"]'
      ],
      composer: ['[data-testid="chat-input"]', 'div.ProseMirror[contenteditable="true"]']
    },
    "gemini.google.com": {
      name: "Gemini",
      selectors: ['button[aria-label*="Stop response" i]', "button.send-button.stop"],
      composer: ['rich-textarea .ql-editor[contenteditable="true"]']
    },
    // Jules and Devin selectors are unverified best guesses; the generic Stop-label check also applies.
    "jules.google.com": {
      name: "Jules",
      selectors: ['button[aria-label*="Stop Jules" i]', 'button[aria-label*="Pause Jules" i]']
    },
    "app.devin.ai": {
      name: "Devin",
      selectors: ['button[aria-label*="Stop Devin" i]', 'button[aria-label*="Pause Devin" i]']
    }
  };
  const GENERIC_LABEL = /\bstop\s+(generating|streaming|response|answering|task|run|agent)\b/i;
  const POLL_MS = 750;
  const FINISH_DEBOUNCE_MS = 1500;
  // Long enough for a reloaded chat to render its Stop button if it's still working.
  const SETTLE_MS = 15000;

  const site = SITES[location.hostname];
  if (!site) return;

  const isVisible = (el) => el.getClientRects().length > 0;

  const EDITABLE = 'textarea:not([disabled]):not([readonly]), [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';

  // The chat input: the site's known composer, else the lowest visible editable box on the page.
  function findComposer() {
    for (const sel of site.composer || []) {
      const el = [...document.querySelectorAll(sel)].find(isVisible);
      if (el) return el;
    }
    const candidates = [...document.querySelectorAll(EDITABLE)].filter(
      (el) => isVisible(el) && !el.parentElement?.closest('[contenteditable="true"]')
    );
    return candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || null;
  }

  function placeCaretAtEnd(el) {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      el.setSelectionRange(el.value.length, el.value.length);
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // Called when the user opens this tab from the widget, so they can type straight away.
  // Retries briefly because a freshly reloaded chat may not have rendered its composer yet.
  function focusComposer(retries = 10) {
    const active = document.activeElement;
    if (active && active !== document.body && active.matches(EDITABLE)) return;
    const el = findComposer();
    if (!el) {
      if (retries > 0) setTimeout(() => focusComposer(retries - 1), 300);
      return;
    }
    el.focus({ preventScroll: true });
    placeCaretAtEnd(el);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "probe") {
      tick();
      sendResponse({ ok: true, generating });
      return;
    }
    if (msg?.type !== "focusComposer") return;
    focusComposer();
    // The window may not have OS focus yet; refocus once it does in case the page moved focus on activation.
    if (!document.hasFocus()) {
      const refocus = () => focusComposer(0);
      window.addEventListener("focus", refocus, { once: true });
      setTimeout(() => window.removeEventListener("focus", refocus), 3000);
    }
  });

  function isGenerating() {
    for (const sel of site.selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el)) return true;
      }
    }
    for (const el of document.querySelectorAll("button[aria-label], button[title], button[data-testid]")) {
      const label = [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid")].join(" ");
      if ((GENERIC_LABEL.test(label) || /\bstop-button\b/i.test(label)) && isVisible(el)) return true;
    }
    return false;
  }

  let generating = false;
  let idleSince = null;
  let lastTitle = "";
  let alive = true;
  let settled = false;
  const loadedAt = Date.now();

  function send(type) {
    if (!alive) return;
    try {
      chrome.runtime.sendMessage({
        type,
        site: typeof site.name === "function" ? site.name(location.pathname) : site.name,
        title: document.title,
        url: location.href
      }).catch(() => {});
    } catch {
      // Extension was reloaded or removed; stop polling in this orphaned script.
      alive = false;
      clearInterval(timer);
      observer.disconnect();
    }
  }

  function tick() {
    const now = Date.now();
    if (isGenerating()) {
      settled = true;
      idleSince = null;
      if (!generating) {
        generating = true;
        send("started");
      }
    } else if (generating) {
      idleSince ??= now;
      if (now - idleSince >= FINISH_DEBOUNCE_MS) {
        generating = false;
        idleSince = null;
        send("finished");
      }
    }
    if (!settled && now - loadedAt >= SETTLE_MS) {
      settled = true;
      send("settled");
    }
    if (document.title !== lastTitle) {
      lastTitle = document.title;
      send("update");
    }
  }

  // Background/occluded tabs throttle setInterval to once per minute; observe DOM changes while
  // generating so idleSince is stamped as soon as the Stop button disappears.
  let mutationPending = false;
  const observer = new MutationObserver(() => {
    if (!alive || !generating || mutationPending) return;
    mutationPending = true;
    queueMicrotask(() => {
      mutationPending = false;
      if (alive && generating) tick();
    });
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-label", "title", "data-testid", "data-is-streaming", "class", "style", "hidden"]
    });
  }

  send("hello");
  const timer = setInterval(tick, POLL_MS);
  tick();
})();
