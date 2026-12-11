// Android's system back gesture starts at the screen edges, so swipes starting there are left to it.
export const SWIPE = { minDistance: 60, edge: 28, maxMs: 700 };

// 1 = forward in time (finger moved left), -1 = back, 0 = not a deliberate horizontal swipe.
export function swipeDirection(start, end, viewportWidth) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (start.x < SWIPE.edge || start.x > viewportWidth - SWIPE.edge) return 0;
  if (end.t - start.t > SWIPE.maxMs) return 0;
  if (Math.abs(dx) < SWIPE.minDistance || Math.abs(dx) < 2 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}
