const $ = (sel) => document.querySelector(sel);
let state = { connected: false, threads: [] };
let collapsed = false;
let readOpen = localStorage.getItem("readOpen") === "1";
let muted = localStorage.getItem("muted") === "1";
let lastStatus = null; // key -> status, null until the first state arrives
let lastSeen = new Map();
const justPopped = new Set();
const cycle = Cycle.createCycle();
let cycleTimer;
let hideAutoOpen = null; // the highlighted Eaten chat whose auto-opened section the user closed

const BREAD = "M7 29Q6 29 6 28V15C2 14 2.5 5 10 5C12.5 3 19.5 3 22 5C29.5 5 30 14 26 15V28Q26 29 25 29Z";
const INNER = `transform="translate(16 17) scale(.76) translate(-16 -17)"`;
const ICONS = {
  running: `<svg viewBox="0 0 32 32" class="ico toaster">
    <g class="slices">
      <rect x="9" y="4" width="6" height="14" rx="2.5" class="crust"/><rect x="10.2" y="5.2" width="3.6" height="12" rx="1.6" class="bread"/>
      <rect x="17" y="4" width="6" height="14" rx="2.5" class="crust"/><rect x="18.2" y="5.2" width="3.6" height="12" rx="1.6" class="bread"/>
    </g>
    <rect x="3" y="13" width="26" height="16" rx="5" class="body"/>
    <rect x="8.5" y="14.6" width="7" height="1.8" rx=".9" class="slot"/><rect x="16.5" y="14.6" width="7" height="1.8" rx=".9" class="slot"/>
    <rect x="6" y="25" width="20" height="2" rx="1" class="glow"/>
    <rect x="28" y="18" width="3.5" height="2.4" rx="1" class="lever"/>
  </svg>`,
  new: `<svg viewBox="0 0 32 32" class="ico toast">
    <path class="steam" d="M11 4c-1.5-1.5 1.5-2.5 0-4M16 3.5c-1.5-1.5 1.5-2.5 0-4M21 4c-1.5-1.5 1.5-2.5 0-4"/>
    <path d="${BREAD}" class="crust"/><path d="${BREAD}" ${INNER} class="bread"/>
    <circle cx="12.5" cy="15" r="1" class="spot"/><circle cx="19" cy="20" r=".9" class="spot"/><circle cx="14.5" cy="23" r=".8" class="spot"/>
  </svg>`,
  read: `<svg viewBox="0 0 32 32" class="ico toast eaten">
    <defs><mask id="bite"><rect width="32" height="32" fill="#fff"/><circle cx="25.5" cy="7" r="6"/><circle cx="29.5" cy="14.5" r="4.5"/><circle cx="20" cy="2.5" r="4"/></mask></defs>
    <g mask="url(#bite)"><path d="${BREAD}" class="crust"/><path d="${BREAD}" ${INNER} class="bread"/>
    <circle cx="12.5" cy="15" r="1" class="spot"/><circle cx="14.5" cy="23" r=".8" class="spot"/></g>
  </svg>`
};
const SPEAKER_ON = `<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>`;
const SPEAKER_OFF = `<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;

// Whole minutes only; returns "" for anything under a minute so nothing ticks by the second.
function fmt(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function cleanTitle(t) {
  const title = (t.title || "").replace(/\s*[-|]\s*(ChatGPT|Claude|Gemini|Codex|Jules|Devin)\s*$/i, "").trim();
  return title && title.toLowerCase() !== t.site.toLowerCase() ? title : `${t.site} chat`;
}

function groups() {
  const running = [], fresh = [], read = [];
  for (const t of state.threads) {
    if (t.status === "generating") running.push(t);
    else if (t.status === "done") (t.seen ? read : fresh).push(t);
  }
  running.sort((a, b) => a.startedAt - b.startedAt);
  fresh.sort((a, b) => b.finishedAt - a.finishedAt);
  read.sort((a, b) => b.finishedAt - a.finishedAt);
  return { running, fresh, read };
}

function item(t, kind, now) {
  const li = document.createElement("li");
  if (t.key === cycle.current(now)) li.classList.add("cur");
  li.title = "Open this chat";
  const meta =
    kind === "running"
      ? `${t.site} · toasting${fmt(now - t.startedAt) && ` ${fmt(now - t.startedAt)}`}`
      : `${t.site} · popped ${fmt(now - t.finishedAt) ? `${fmt(now - t.finishedAt)} ago` : "just now"}${
          t.startedAt && fmt(t.finishedAt - t.startedAt) ? ` · ${fmt(t.finishedAt - t.startedAt)} in the toaster` : ""
        }`;
  li.innerHTML = `<span class="icon-wrap">${ICONS[kind]}<span class="site"></span></span><div class="info"><div class="title"></div><div class="meta"></div></div>`;
  if (kind === "new" && justPopped.has(t.key)) li.classList.add("pop");
  const badge = li.querySelector(".site");
  badge.title = t.site;
  const letter = () => {
    badge.classList.add("letter");
    badge.textContent = t.site[0];
  };
  if (t.favIconUrl) {
    const img = document.createElement("img");
    img.src = t.favIconUrl;
    img.alt = t.site;
    img.addEventListener("error", () => {
      img.remove();
      letter();
    });
    badge.append(img);
  } else {
    letter();
  }
  li.querySelector(".title").textContent = cleanTitle(t);
  li.querySelector(".meta").textContent = meta;
  if (kind === "new") {
    const mark = document.createElement("button");
    mark.className = "mark";
    mark.title = "Mark as read";
    mark.textContent = "✓";
    mark.addEventListener("click", (e) => {
      e.stopPropagation();
      window.widget.command({ type: "markRead", tabId: t.tabId, clientId: t.clientId });
    });
    li.append(mark);
  }
  li.addEventListener("click", () => window.widget.command({ type: "focus", tabId: t.tabId, clientId: t.clientId }));
  return li;
}

function fill(section, list, kind, now) {
  section.hidden = list.length === 0;
  section.querySelector(".count").textContent = list.length;
  section.querySelector("ul").replaceChildren(...list.map((t) => item(t, kind, now)));
}

function renderPill(g) {
  const mode = !state.connected ? "offline" : g.fresh.length ? "ready" : g.running.length ? "running" : "idle";
  const badge = (cls, n) => (n ? `<span class="badge ${cls}">${n}</span>` : "");
  $("#expand").className = `nodrag mini ${mode}`;
  $("#expand").title = [
    g.running.length && `${g.running.length} toasting`,
    g.fresh.length && `${g.fresh.length} ready`,
    !state.connected && "Extension offline"
  ].filter(Boolean).join(" · ") || "All eaten";
  $("#expand").innerHTML = `<svg viewBox="0 0 32 32" class="mini-toaster">
      <g class="slices">
        <path d="${BREAD}" transform="translate(5.5 1) scale(.66)" class="crust"/>
        <path d="${BREAD}" transform="translate(5.5 1) scale(.66) translate(16 17) scale(.76) translate(-16 -17)" class="bread"/>
      </g>
      <rect x="3" y="14" width="26" height="15" rx="5" class="body"/>
      <rect x="9" y="15.6" width="14" height="1.8" rx=".9" class="slot"/>
      <rect x="6" y="25" width="20" height="2" rx="1" class="glow"/>
      <rect x="28" y="19" width="3.5" height="2.4" rx="1" class="lever"/>
    </svg>${badge("running", g.running.length)}${badge("ready", g.fresh.length)}`;
}

function render() {
  const now = Date.now();
  const g = cycle.arrange(groups(), now);
  $("#offline").hidden = state.connected;
  fill($("#running"), g.running, "running", now);
  fill($("#new"), g.fresh, "new", now);
  fill($("#read"), g.read, "read", now);
  const cur = cycle.current(now);
  $("#read").classList.toggle("open", readOpen || (cur !== hideAutoOpen && g.read.some((t) => t.key === cur)));
  $("#empty").hidden = !state.connected || g.running.length + g.fresh.length + g.read.length > 0;
  const parts = [];
  if (g.running.length) parts.push(`${g.running.length} toasting`);
  if (g.fresh.length) parts.push(`${g.fresh.length} ready`);
  $("#summary").textContent = parts.join(" · ");
  renderPill(g);
  $("#sound").innerHTML = muted ? SPEAKER_OFF : SPEAKER_ON;
  $("#sound").classList.toggle("off", muted);
  $("#card").hidden = collapsed;
  $("#pill").hidden = !collapsed;
  if (!collapsed) window.widget.fitHeight($("#card").getBoundingClientRect().height);
}

function setCollapsed(v) {
  collapsed = v;
  window.widget.setCollapsed(v);
  render();
}

$("#browserSetup").addEventListener("click", () => window.widget.browserSetup());
$("#collapse").title = `Shrink to a toaster (${window.widget.platform === "darwin" ? "Cmd+Option+T" : "Ctrl+Alt+T"})`;
$("#collapse").addEventListener("click", () => setCollapsed(true));
$("#expand").addEventListener("click", () => {
  if (!justDragged) setCollapsed(false);
});

// Drag the widget by its header or the mini toaster.
let drag = null;
let justDragged = false;
for (const handle of [$("header"), $("#pill")]) {
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (e.target.closest("button") && !e.target.closest("#expand"))) return;
    drag = { x: e.screenX, y: e.screenY, moved: false };
    handle.setPointerCapture(e.pointerId);
    window.widget.dragStart();
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.screenX - drag.x;
    const dy = e.screenY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.moved) window.widget.dragMove();
  });
  handle.addEventListener("pointerup", () => {
    if (!drag) return;
    // Pointer capture retargets the click to the handle, so expand the toaster here.
    if (!drag.moved && handle.id === "pill") setCollapsed(false);
    justDragged = true;
    setTimeout(() => (justDragged = false), 0);
    drag = null;
    window.widget.dragEnd();
  });
}
window.widget.onCollapse(setCollapsed);

// Ctrl+Alt+R / Cmd+Option+R: move the highlight to the next finished chat and open it.
window.widget.onCycle(() => {
  hideAutoOpen = null; // a new press may reopen Eaten, even for the same chat
  if (collapsed) setCollapsed(false);
  const now = Date.now();
  const key = cycle.next(groups(), now);
  const t = key && state.threads.find((x) => x.key === key);
  if (t) window.widget.command({ type: "focus", tabId: t.tabId, clientId: t.clientId });
  render();
  if (t) $("li.cur")?.scrollIntoView({ block: "nearest" });
  // Drop the highlight and let the list settle into its normal order once the presses stop.
  clearTimeout(cycleTimer);
  cycleTimer = setTimeout(render, cycle.idleMs + 50);
});
window.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  window.widget.contextMenu();
});
$("#toggleRead").addEventListener("click", () => {
  // Flip what is shown, which can differ from readOpen while cycling has opened the section.
  const shown = $("#read").classList.contains("open");
  readOpen = !shown;
  if (shown) hideAutoOpen = cycle.current(Date.now());
  localStorage.setItem("readOpen", readOpen ? "1" : "0");
  render();
});
$("#markAllRead").addEventListener("click", () => window.widget.command({ type: "markAllRead" }));
$("#clearRead").addEventListener("click", () => window.widget.command({ type: "clearRead" }));

function playTransitions(threads) {
  const next = new Map(threads.map((t) => [t.key, t.status]));
  const nextSeen = new Map(threads.map((t) => [t.key, !!t.seen]));
  if (lastStatus) {
    let pops = 0;
    let clunks = 0;
    let chomps = 0;
    for (const t of threads) {
      const prev = lastStatus.get(t.key);
      if (t.status === "done" && prev === "done" && t.seen && lastSeen.get(t.key) === false) chomps++;
      if (t.status === "done" && prev === "generating") {
        pops++;
        if (!t.seen) {
          justPopped.add(t.key);
          setTimeout(() => justPopped.delete(t.key), 1200);
        }
      }
      if (t.status === "generating" && prev !== "generating") clunks++;
    }
    if (!muted) {
      for (let i = 0; i < pops; i++) setTimeout(Toaster.pop, i * 450);
      if (!pops && clunks) Toaster.clunk();
      if (!pops && !clunks && chomps) Toaster.chomp();
    }
  }
  lastStatus = next;
  lastSeen = nextSeen;
}

$("#sound").addEventListener("click", () => {
  muted = !muted;
  localStorage.setItem("muted", muted ? "1" : "0");
  if (!muted) Toaster.pop();
  render();
});

window.widget.onState((s) => {
  playTransitions(s.threads);
  state = s;
  render();
});
const applyTheme = (t) => (document.documentElement.dataset.theme = t);
window.widget.onTheme(applyTheme);
window.widget.getState().then((s) => {
  applyTheme(s.theme);
  collapsed = s.collapsed;
  state = { connected: s.connected, threads: s.threads };
  lastStatus ??= new Map(s.threads.map((t) => [t.key, t.status]));
  render();
});
setInterval(render, 15000);
