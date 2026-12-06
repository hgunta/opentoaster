const test = require("node:test");
const assert = require("node:assert/strict");
const { clampToWorkArea, resizeAnchored } = require("../src/window-position");

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const full = (x, y) => ({ x, y, width: 320, height: 300 });

test("shrinking a half-offscreen widget keeps the entire toaster visible", () => {
  assert.deepEqual(resizeAnchored(full(1760, 100), 80, 80, area),
    { x: 1840, y: 100, width: 80, height: 80 });
});

test("ordinary shrink and expand preserve the right edge", () => {
  const original = full(1584, 16);
  const mini = resizeAnchored(original, 80, 80, area);
  assert.deepEqual(mini, { x: 1824, y: 16, width: 80, height: 80 });
  assert.deepEqual(resizeAnchored(mini, 320, 300, area), original);
});

test("expanding near the left and bottom edges remains visible", () => {
  assert.deepEqual(resizeAnchored({ x: 4, y: 960, width: 80, height: 80 }, 320, 300, area),
    { x: 0, y: 740, width: 320, height: 300 });
});

test("negative monitor coordinates and taskbar offsets are respected", () => {
  const second = { x: -1920, y: -200, width: 1880, height: 1000 };
  assert.deepEqual(resizeAnchored(full(-200, -250), 80, 80, second),
    { x: -120, y: -200, width: 80, height: 80 });
});

test("saved offscreen mini toaster is recovered at startup", () => {
  assert.deepEqual(clampToWorkArea({ x: 2300, y: 1200, width: 80, height: 80 }, area),
    { x: 1840, y: 960, width: 80, height: 80 });
});

test("height growth stays above taskbar", () => {
  assert.deepEqual(clampToWorkArea({ x: 1500, y: 900, width: 320, height: 560 }, area),
    { x: 1500, y: 480, width: 320, height: 560 });
});
