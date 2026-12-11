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

const LOCK_PX = 12;
export const startsAtEdge = (start, viewportWidth) => start.x < SWIPE.edge || start.x > viewportWidth - SWIPE.edge;

// Decides once per touch whether it is a sideways drag ('x') or a scroll ('y'); null until it is clear.
export function dragAxis(start, point) {
  const dx = Math.abs(point.x - start.x);
  const dy = Math.abs(point.y - start.y);
  if (dx > LOCK_PX && dx > 2 * dy) return 'x';
  if (dy > LOCK_PX) return 'y';
  return null;
}

// A slow drag still counts once it has been pulled a third of the way across.
export function releaseDirection(start, end, viewportWidth, axis) {
  const quick = swipeDirection(start, end, viewportWidth);
  if (quick) return quick;
  const dx = end.x - start.x;
  if (axis === 'x' && !startsAtEdge(start, viewportWidth) && Math.abs(dx) > viewportWidth / 3) return dx < 0 ? 1 : -1;
  return 0;
}
