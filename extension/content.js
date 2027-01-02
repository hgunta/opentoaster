// Detects whether the current chat tab is generating by looking for the site's "Stop" button.
(() => {
  const CHATGPT = {
    // Codex web lives under chatgpt.com/codex; ChatGPT Dot lives under chatgpt.com/dots.
    name: (path) => (path.startsWith("/codex") ? "Codex" : path.startsWith("/dots") ? "ChatGPT Dot" : "ChatGPT"),
    selectors: [
      '[data-testid="stop-button"]',
      'button[aria-label="Stop" i]',
      '#composer-submit-button[aria-label*="Stop" i]',
      'button[aria-label*="Stop streaming" i]',
      'form button[aria-label^="Stop" i]:not([aria-label*="record" i]):not([aria-label*="dictat" i]):not([aria-label*="voice" i])',
      '.result-streaming',
      '[data-dot-typing="true"]',
      '.working-indicator[data-visible="true"]',
      '.typing-bubble[data-active="true"][data-visible="true"]'
    ],
    composer: ['#prompt-textarea', 'textarea[name="prompt"]', '[aria-label="Message"][contenteditable="true"]']
  };
  const SITES = {
    "chatgpt.com": CHATGPT,
    "chat.openai.com": CHATGPT,
    "claude.ai": {
      // Claude Code on the web lives under claude.ai/code; Claude Duet lives under claude.ai/duet.
      name: (path) => (path.startsWith("/code") ? "Claude Code" : path.startsWith("/duet") ? "Claude Duet" : "Claude"),
      selectors: [
        'button[aria-label="Stop response" i]',
        'button[data-testid="code-prompt-stop"]',
        'button[aria-label="Stop" i]',
        '[data-is-streaming="true"]',
        '[data-testid="task-step-dots"]'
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
  // Long enough for a reloaded background/occluded SPA to hydrate and render its Stop button if it's still working.
  const SETTLE_MS = 45000;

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

  function openThreadInPage(targetUrl) {
    if (!targetUrl) return false;
    let target;
    try {
      target = new URL(targetUrl, location.href);
    } catch {
      return false;
    }
    if (target.origin !== location.origin) return false;
    const targetThread = target.searchParams.get("thread");
    const targetTask = target.searchParams.get("task");
    if (target.href === location.href) return true;
    for (const a of document.querySelectorAll("a[href]")) {
      if (!isVisible(a)) continue;
      try {
        const u = new URL(a.getAttribute("href"), location.href);
        if (
          u.href === target.href ||
          (targetThread && u.pathname === target.pathname && u.searchParams.get("thread") === targetThread) ||
          (targetTask && u.pathname === target.pathname && u.searchParams.get("task") === targetTask)
        ) {
          a.click();
          return true;
        }
      } catch {
        // Ignore malformed hrefs.
      }
    }
    location.assign(target.href);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "probe") {
      tick();
      sendResponse({ ok: true, generating: generating || activeSubThreads.size > 0 });
      return;
    }
    if (msg?.type === "openThread") {
      openThreadInPage(msg.url);
      focusComposer();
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

  function cleanText(el) {
    if (!el) return "";
    if (!el.childNodes || !el.childNodes.length) return (el.textContent || "").replace(/\s+/g, " ").trim();
    let out = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) out += node.textContent || "";
      else if (node.nodeType === 1 && !node.classList?.contains("sr-only") && node.getAttribute?.("aria-hidden") !== "true") {
        out += cleanText(node);
      }
    }
    return out.replace(/\s+/g, " ").trim();
  }

  function safeUrl(href) {
    try {
      return new URL(href, location.href);
    } catch {
      return null;
    }
  }

  function hasVisibleStopButton() {
    for (const sel of ['button[data-testid="code-prompt-stop"]', 'button[aria-label="Stop" i]', 'button[aria-label="Stop response" i]']) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el)) return true;
      }
    }
    return false;
  }

  function hasMultipleItems(container, itemSelector) {
    const els = container.querySelectorAll(itemSelector);
    if (els.length <= 1) return false;
    if (itemSelector.includes("thread=")) {
      const ids = new Set();
      for (const el of els) {
        const id = safeUrl(el.getAttribute("href"))?.searchParams.get("thread");
        if (id) ids.add(id);
        if (ids.size > 1) return true;
      }
      return false;
    }
    return true;
  }

  function isAncestorOrSelf(ancestor, node) {
    for (let cur = node; cur; cur = cur.parentElement) {
      if (cur === ancestor) return true;
    }
    return false;
  }

  function hasWorkingText(node, ignoreEl) {
    if (ignoreEl && isAncestorOrSelf(ignoreEl, node)) return false;
    if (!ignoreEl || !isAncestorOrSelf(node, ignoreEl)) {
      const t = (node.textContent || "").trim();
      if (t === "Working" || /^Working\s*[·•-]/i.test(t)) return true;
    }
    for (const child of node.childNodes || []) {
      if (child.nodeType !== 3) continue;
      const ct = (child.textContent || "").trim();
      if (ct === "Working" || /^Working\s*[·•-]/i.test(ct)) return true;
    }
    return false;
  }

  function rowHasWorkingStatus(el, itemSelector) {
    let cur = el;
    for (let depth = 0; depth < 8 && cur; depth++) {
      if (depth > 0 && /^(SECTION|MAIN|NAV|ASIDE|BODY|HTML)$/i.test(cur.tagName || "")) break;
      if (depth > 0 && cur.querySelectorAll && hasMultipleItems(cur, itemSelector)) break;
      if (hasWorkingText(cur, el)) return true;
      if (cur.querySelectorAll) {
        for (const d of cur.querySelectorAll('[data-testid="task-step-dots"]')) {
          if (isVisible(d)) return true;
        }
        for (const node of cur.querySelectorAll("span, div")) {
          if (hasWorkingText(node, el)) return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  const elementKeys = new WeakMap();
  let nextElementKey = 1;
  function getElementKey(el) {
    let key = elementKeys.get(el);
    if (!key) {
      key = `el${nextElementKey++}`;
      elementKeys.set(el, key);
    }
    return key;
  }

  // Extracts individually identifiable running threads/tasks on multi-thread surfaces
  // (Claude Code Projects and Claude Duet) so each gets its own row in OpenToaster.
  function extractSubThreads() {
    if (location.hostname !== "claude.ai") return [];
    const found = new Map();
    const overviewTitleCounts = new Map();
    const add = (item, countTitle = false) => {
      if (!item || !item.id || found.has(item.id)) return;
      found.set(item.id, item);
      if (countTitle && item.title) {
        const key = item.title.toLowerCase();
        overviewTitleCounts.set(key, (overviewTitleCounts.get(key) || 0) + 1);
      }
    };

    const pageUrl = safeUrl(location.href);
    const currentPath = pageUrl ? pageUrl.pathname : location.pathname;

    // 1. Claude Duet task list (<a href="/duet?task=..." aria-label="Title, Working, ...">)
    if (currentPath.startsWith("/duet")) {
      for (const a of document.querySelectorAll('a[href*="task="]')) {
        if (!isVisible(a)) continue;
        const aria = a.getAttribute("aria-label") || "";
        if (!/,\s*working\b/i.test(aria)) continue;
        const u = safeUrl(a.getAttribute("href"));
        const taskId = u?.searchParams.get("task");
        if (!taskId) continue;
        const title = aria.split(/,\s*working\b/i)[0].trim() || cleanText(a) || "Claude Duet task";
        add({ id: `duet:${taskId}`, site: "Claude Duet", title, url: u.href, coversCurrentView: true });
      }
      const openTask = pageUrl?.searchParams.get("task");
      if (openTask && hasVisibleStopButton()) {
        add({ id: `duet:${openTask}`, site: "Claude Duet", title: document.title, url: location.href, coversCurrentView: true });
      }
    }

    // 2. Claude Code Project threads overview (<a href="/code/project/...?thread=...">)
    if (currentPath.startsWith("/code/project/")) {
      for (const a of document.querySelectorAll('a[href*="/code/project/"][href*="thread="]')) {
        if (!isVisible(a)) continue;
        const u = safeUrl(a.getAttribute("href"));
        const threadId = u?.searchParams.get("thread");
        if (!threadId) continue;
        const aria = a.getAttribute("aria-label") || "";
        const title = cleanText(a) || aria.split(/,\s*(working|running)\b/i)[0].trim();
        if (!title) continue;
        const isWorking = /,\s*(working|running)\b/i.test(aria) || rowHasWorkingStatus(a, 'a[href*="thread="]');
        if (!isWorking) continue;
        add({ id: `thread:${threadId}`, site: "Claude Code", title, url: u.href, coversCurrentView: true }, true);
      }

      // 3. Minimized thread entries in the main project pane ([data-question-stop-entry])
      for (const el of document.querySelectorAll("[data-question-stop-entry]")) {
        if (!isVisible(el)) continue;
        const srTexts = el.querySelectorAll ? [...el.querySelectorAll(".sr-only")].map((s) => s.textContent || "") : [];
        const srRunning = srTexts.some((t) => /^\s*(step\s+\d+|working|running)\b/i.test(t) && !/\b(resolved|idle)\b/i.test(t));
        const hasDots = rowHasWorkingStatus(el, "[data-question-stop-entry]");
        if (!srRunning && !hasDots) continue;
        const title = cleanText(el) || document.title;
        const titleKey = title.toLowerCase();
        const coveredByOverview = overviewTitleCounts.get(titleKey) || 0;
        if (coveredByOverview > 0) {
          overviewTitleCounts.set(titleKey, coveredByOverview - 1);
          continue;
        }
        const entryId = el.getAttribute("id") || getElementKey(el);
        add({
          id: `proj:${currentPath}:${entryId}:${title}`,
          site: "Claude Code",
          title,
          url: pageUrl ? `${pageUrl.origin}${currentPath}` : location.href,
          coversCurrentView: true
        });
      }

      // 4. Open thread side panel (?thread=cmsg_... with Stop button visible)
      const openThread = pageUrl?.searchParams.get("thread");
      if (openThread && hasVisibleStopButton()) {
        add({
          id: `thread:${openThread}`,
          site: "Claude Code",
          title: document.title,
          url: location.href,
          coversCurrentView: true
        });
      }
    }

    // 5. Sidebar running projects (<a href="/code/project/..." aria-label="Project, Running">)
    for (const a of document.querySelectorAll('a[href*="/code/project/"][aria-label]')) {
      if (!isVisible(a)) continue;
      const aria = a.getAttribute("aria-label") || "";
      if (!/,\s*running$/i.test(aria)) continue;
      const u = safeUrl(a.getAttribute("href"));
      if (!u) continue;
      const isCurrent = u.pathname === currentPath;
      if (isCurrent && [...found.values()].some((s) => s.coversCurrentView)) continue;
      const title = aria.replace(/,\s*running$/i, "").trim() || u.pathname;
      add({
        id: `project:${u.pathname}`,
        site: "Claude Code",
        title,
        url: u.href,
        coversCurrentView: isCurrent
      });
    }

    return [...found.values()];
  }

  let generating = false;
  let idleSince = null;
  let lastTitle = "";
  let alive = true;
  let settled = false;
  const loadedAt = Date.now();
  // id -> { id, site, title, url, idleSince }
  const activeSubThreads = new Map();

  function siteName() {
    return typeof site.name === "function" ? site.name(location.pathname) : site.name;
  }

  function send(type, overrides) {
    if (!alive) return;
    try {
      chrome.runtime.sendMessage({
        type,
        site: overrides?.site || siteName(),
        title: overrides?.title ?? document.title,
        url: overrides?.url || location.href,
        ...(overrides?.threadId ? { threadId: overrides.threadId } : {})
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
    const subs = extractSubThreads();
    const currentSubIds = new Set();
    const newOverviewTitles = new Set();
    const newMinimizedTitles = new Set();

    for (const sub of subs) {
      currentSubIds.add(sub.id);
      const prev = activeSubThreads.get(sub.id);
      if (!prev) {
        activeSubThreads.set(sub.id, { ...sub, idleSince: null });
        if (sub.title) {
          if (sub.id.startsWith("thread:")) newOverviewTitles.add(sub.title.toLowerCase());
          else if (sub.id.startsWith("proj:")) newMinimizedTitles.add(sub.title.toLowerCase());
        }
        send("started", { threadId: sub.id, site: sub.site, title: sub.title, url: sub.url });
      } else {
        prev.idleSince = null;
        if (prev.title !== sub.title || prev.url !== sub.url) {
          prev.title = sub.title;
          prev.url = sub.url;
          send("update", { threadId: sub.id, site: sub.site, title: sub.title, url: sub.url });
        }
      }
    }

    const subCoversView = subs.some((s) => s.coversCurrentView);
    const pageUrl = safeUrl(location.href);
    const currentProjectId = `project:${pageUrl ? pageUrl.pathname : location.pathname}`;
    if (subCoversView && activeSubThreads.has(currentProjectId) && !currentSubIds.has(currentProjectId)) {
      activeSubThreads.delete(currentProjectId);
      send("drop", { threadId: currentProjectId });
    }

    // When a Claude Code thread hands off between minimized (`proj:`) and overview (`thread:`)
    // representations (e.g. side panel toggled or overview link rendering a moment later),
    // drop the superseded row instead of letting it fire a false completion — but only when
    // the counterpart representation newly appeared in this tick so same-title threads that
    // were already running don't suppress each other's Ready notification.
    for (const [id, entry] of [...activeSubThreads]) {
      if (currentSubIds.has(id)) continue;
      const titleKey = (entry.title || "").toLowerCase();
      if (
        (id.startsWith("proj:") && newOverviewTitles.has(titleKey)) ||
        (id.startsWith("thread:") && newMinimizedTitles.has(titleKey))
      ) {
        activeSubThreads.delete(id);
        send("drop", { threadId: id });
      }
    }

    for (const [id, entry] of activeSubThreads) {
      if (currentSubIds.has(id)) continue;
      entry.idleSince ??= now;
      if (now - entry.idleSince >= FINISH_DEBOUNCE_MS) {
        activeSubThreads.delete(id);
        send("finished", { threadId: id, site: entry.site, title: entry.title, url: entry.url });
      }
    }

    const tabGen = !subCoversView && isGenerating();
    if (tabGen) {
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
    if (!settled && (!document.readyState || document.readyState === "complete") && now - loadedAt >= SETTLE_MS) {
      settled = true;
      send("settled");
    }
    if (document.title !== lastTitle) {
      lastTitle = document.title;
      send("update");
    }
  }

  // Background/occluded tabs throttle setInterval to once per minute; observe DOM changes while
  // generating (and while hydrating before settle) so Stop button mount/unmount is detected promptly.
  let mutationPending = false;
  const observer = new MutationObserver(() => {
    const active = generating || activeSubThreads.size > 0 || !settled;
    if (!alive || !active || mutationPending) return;
    mutationPending = true;
    queueMicrotask(() => {
      mutationPending = false;
      if (alive && (generating || activeSubThreads.size > 0 || !settled)) tick();
    });
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "aria-label",
        "title",
        "data-testid",
        "data-is-streaming",
        "data-dot-typing",
        "data-visible",
        "data-active",
        "class",
        "style",
        "hidden"
      ]
    });
  }

  send("hello");
  const timer = setInterval(tick, POLL_MS);
  tick();
})();
