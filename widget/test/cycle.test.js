const test = require("node:test");
const assert = require("node:assert/strict");
const { createCycle } = require("../src/renderer/cycle");

const t = (key) => ({ key });
const groups = (running, fresh, read) => ({ running: running.map(t), fresh: fresh.map(t), read: read.map(t) });

test("steps through Ready chats, then Toasting, then Eaten, then wraps to the top", () => {
  const c = createCycle();
  const g = groups(["r"], ["a", "b"], ["x"]);
  assert.deepEqual([0, 100, 200, 300, 400].map((now) => c.next(g, now)), ["a", "b", "r", "x", "a"]);
  assert.equal(c.current(400), "a");
});

test("keeps the first press's order while cycling, even after opening a chat marks it eaten", () => {
  const c = createCycle();
  assert.equal(c.next(groups([], ["a", "b"], ["x"]), 0), "a");
  const later = groups([], ["b"], ["a", "x"]); // "a" was opened, so it is now eaten
  assert.equal(c.next(later, 500), "b");
  assert.deepEqual(c.arrange(later, 500), groups([], ["a", "b"], ["x"]));
});

test("starts over from the top after a pause, using the current order", () => {
  const c = createCycle({ idleMs: 1000 });
  c.next(groups([], ["a", "b"], []), 0);
  assert.equal(c.current(999), "a");
  assert.equal(c.current(1000), null);
  const g = groups([], ["b"], ["a"]);
  assert.equal(c.arrange(g, 1000), g);
  assert.equal(c.next(g, 1000), "b");
});

test("skips chats that were cleared and returns null when there are no chats", () => {
  const c = createCycle();
  c.next(groups([], ["a", "b"], ["x"]), 0);
  assert.equal(c.next(groups([], ["a"], ["x"]), 100), "x");
  assert.equal(createCycle().next(groups([], [], []), 0), null);
});

test("new chats that appear mid-cycle still show, after the frozen ones", () => {
  const c = createCycle();
  c.next(groups([], ["a"], []), 0);
  assert.deepEqual(c.arrange(groups(["n"], ["z", "a"], []), 100), groups(["n"], ["a", "z"], []));
});

test("an empty press does not freeze out a chat that appears moments later", () => {
  const c = createCycle();
  assert.equal(c.next(groups([], [], []), 0), null);
  assert.equal(c.active(100), false);
  assert.equal(c.next(groups(["r"], [], []), 100), "r");
});

test("restarts on newly finished chats if all previously frozen ones were cleared", () => {
  const c = createCycle();
  assert.equal(c.next(groups([], ["a"], []), 0), "a");
  assert.equal(c.next(groups([], ["b"], []), 100), "b");
});
