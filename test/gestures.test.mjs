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
