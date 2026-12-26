import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hides, placeSlip, slipLine, SLIP_GAP } from '../lib/slip.js';

const size = { width: 300, height: 200 };
const frame = { width: 400, height: 300 };
const anchor = { x: 40, y: 120, width: 200, height: 40 };
/** The view around a frame, with this much room on each side of it. */
const free = ({ left, right, top = 100, bottom = 300 }) => ({ x: 0 - left, y: 0 - top, width: left + frame.width + right, height: top + frame.height + bottom });

test('the box goes outside the sketch, to the right when there is room, else to the left', () => {
  assert.deepEqual(placeSlip({ anchor, frame, free: free({ left: 400, right: 400 }), size }), { side: 'right', x: 400 + SLIP_GAP, y: 100 });
  assert.deepEqual(placeSlip({ anchor, frame, free: free({ left: 400, right: 100 }), size }), { side: 'left', x: -SLIP_GAP - 300, y: 100 });
});

test('with no room outside, it sits by the element without covering it', () => {
  const near = placeSlip({ anchor, frame, free: free({ left: 0, right: 200 }), size });
  assert.equal(near.side, 'right');
  assert.equal(near.x, 240 + SLIP_GAP);
  const phone = placeSlip({ anchor, frame, free: free({ left: 0, right: -20 }), size });
  assert.equal(phone.side, 'below');
  assert.ok(phone.y >= anchor.y + anchor.height);
  const low = placeSlip({ anchor: { ...anchor, y: 250 }, frame, free: free({ left: 0, right: -20, bottom: 0 }), size });
  assert.equal(low.side, 'above');
  assert.ok(low.y + size.height <= 250);
});

test('it keeps clear of what else the comment names, when some place does', () => {
  const area = free({ left: 400, right: 400 });
  const usual = placeSlip({ anchor, frame, free: area, size });
  assert.deepEqual(placeSlip({ anchor, frame, free: area, size, avoid: [{ x: 0, y: 0, width: 100, height: 50 }] }), usual, 'nothing in the way');
  const named = { x: 500, y: 150, width: 100, height: 40 };
  const clear = placeSlip({ anchor, frame, free: area, size, avoid: [named] });
  assert.equal(hides({ ...clear, ...size }, [named]), 0);
  // One that can't be helped is hidden before the comment's own element is.
  const tight = free({ left: 0, right: 200 });
  const near = placeSlip({ anchor, frame, free: tight, size, avoid: [{ x: -500, y: -500, width: 2000, height: 2000 }] });
  assert.equal(hides({ ...near, ...size }, [anchor]), 0);
});

test('it never leaves the free part of the view', () => {
  const area = free({ left: 0, right: 400, top: 0, bottom: 0 });
  assert.equal(placeSlip({ anchor: { ...anchor, y: 280 }, frame, free: area, size }).y, 100);
  assert.equal(placeSlip({ anchor: { ...anchor, y: 0 }, frame, free: area, size }).y, 0);
  // Taller than the view: its top stays in reach.
  assert.equal(placeSlip({ anchor, frame, free: area, size: { width: 300, height: 900 } }).y, 0);
});

test('the line is straight when it can be, bends when it cannot, and is left out when they touch', () => {
  assert.deepEqual(slipLine({ anchor, at: { side: 'right', x: 424, y: 100 }, size }), [[240, 140], [424, 140]]);
  assert.deepEqual(slipLine({ anchor, at: { side: 'left', x: -324, y: 100 }, size }), [[40, 140], [-24, 140]]);
  const bent = slipLine({ anchor, at: { side: 'right', x: 424, y: 200 }, size });
  assert.deepEqual(bent, [[240, 140], [412, 140], [412, 216], [424, 216]]);
  assert.deepEqual(slipLine({ anchor, at: { side: 'below', x: 40, y: 184 }, size }), [[140, 160], [140, 184]]);
  assert.equal(slipLine({ anchor, at: { side: 'over', x: 0, y: 0 }, size }), null);
  assert.equal(slipLine({ anchor: { x: 0, y: 0, width: 500, height: 300 }, at: { side: 'right', x: 424, y: 0 }, size }), null);
});
