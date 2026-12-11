import test from 'node:test';
import assert from 'node:assert/strict';
import { swipeDirection } from '../js/gestures.js';

const W = 400;
const swipe = (x0, y0, x1, y1, ms = 200) => swipeDirection({ x: x0, y: y0, t: 0 }, { x: x1, y: y1, t: ms }, W);

test('a clear horizontal swipe changes period, left means forward', () => {
  assert.equal(swipe(300, 400, 150, 410), 1);
  assert.equal(swipe(100, 400, 260, 390), -1);
});

test('scrolling, taps, slow drags and edge gestures are ignored', () => {
  assert.equal(swipe(200, 600, 230, 200), 0, 'vertical scroll with drift');
  assert.equal(swipe(200, 400, 170, 400), 0, 'too short');
  assert.equal(swipe(300, 400, 150, 330), 1, 'mostly horizontal still counts');
  assert.equal(swipe(300, 400, 180, 320), 0, 'diagonal');
  assert.equal(swipe(10, 400, 200, 400), 0, 'starts at left edge');
  assert.equal(swipe(395, 400, 200, 400), 0, 'starts at right edge');
  assert.equal(swipe(300, 400, 150, 400, 1200), 0, 'slow drag');
});

import { dragAxis, releaseDirection } from '../js/gestures.js';

test('a touch locks to sideways or scrolling once it moves clearly', () => {
  const s = { x: 200, y: 400 };
  assert.equal(dragAxis(s, { x: 205, y: 403 }), null);
  assert.equal(dragAxis(s, { x: 230, y: 405 }), 'x');
  assert.equal(dragAxis(s, { x: 210, y: 430 }), 'y');
  assert.equal(dragAxis(s, { x: 220, y: 412 }), null, 'too diagonal to tell yet');
});

test('a slow sideways drag past a third of the screen still changes month, a short one springs back', () => {
  const s = { x: 300, y: 400, t: 0 };
  assert.equal(releaseDirection(s, { x: 150, y: 405, t: 1500 }, W, 'x'), 1);
  assert.equal(releaseDirection(s, { x: 220, y: 405, t: 1500 }, W, 'x'), 0);
  assert.equal(releaseDirection(s, { x: 150, y: 405, t: 1500 }, W, 'y'), 0, 'a scroll never changes month');
  assert.equal(releaseDirection({ x: 10, y: 400, t: 0 }, { x: 300, y: 400, t: 1500 }, W, 'x'), 0, 'edge stays with Android back');
  assert.equal(releaseDirection(s, { x: 150, y: 410, t: 200 }, W, null), 1, 'a quick flick still works');
});
