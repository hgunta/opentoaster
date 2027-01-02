// Ctrl+Alt+R / Ctrl+Cmd+R: step a highlight through chats (Ready, then Toasting, then Eaten).
// While the user keeps pressing, the list keeps the order it had at the first press, so the
// highlighted chat doesn't jump to another section when opening it marks it as eaten.
(function (root) {
  const IDLE_MS = 2000;

  function createCycle({ idleMs = IDLE_MS } = {}) {
    let order = [];
    let frozen = null;
    let index = -1;
    let lastAt = -Infinity;

    const active = (now) => now - lastAt < idleMs;
    const keysOf = (g) => ({ running: g.running.map((t) => t.key), fresh: g.fresh.map((t) => t.key), read: g.read.map((t) => t.key) });

    // Returns the key of the chat to open, or null when there are no chats.
    function next(g, now) {
      const live = new Set([...g.fresh, ...g.running, ...g.read].map((t) => t.key));
      if (!active(now) || !order.some((k) => live.has(k))) {
        frozen = keysOf(g);
        order = [...frozen.fresh, ...frozen.running, ...frozen.read];
        index = -1;
      }
      for (let i = 0; i < order.length; i++) {
        index = (index + 1) % order.length;
        if (live.has(order[index])) {
          lastAt = now;
          return order[index];
        }
      }
      frozen = null;
      order = [];
      index = -1;
      lastAt = -Infinity;
      return null;
    }

    const current = (now) => (active(now) && index >= 0 ? order[index] : null);

    // While cycling, put each chat back in the section and position it had at the first press.
    function arrange(g, now) {
      if (!active(now) || !frozen) return g;
      const byKey = new Map([...g.running, ...g.fresh, ...g.read].map((t) => [t.key, t]));
      const placed = new Set();
      const out = {};
      for (const name of ["running", "fresh", "read"]) {
        out[name] = frozen[name].filter((k) => byKey.has(k)).map((k) => (placed.add(k), byKey.get(k)));
      }
      for (const name of ["running", "fresh", "read"]) {
        for (const t of g[name]) if (!placed.has(t.key)) out[name].push(t);
      }
      return out;
    }

    return { next, current, arrange, active, idleMs };
  }

  const api = { createCycle, IDLE_MS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Cycle = api;
})(this);
