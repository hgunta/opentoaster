// Electron window bounds and display work areas use the same DIP coordinates.
function clampToWorkArea(bounds, area) {
  const { x, y, width, height } = bounds;
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height
  };
}

function resizeAnchored(bounds, width, height, area) {
  return clampToWorkArea({
    x: bounds.x + bounds.width - width,
    y: bounds.y,
    width,
    height
  }, area);
}

module.exports = { clampToWorkArea, resizeAnchored };
