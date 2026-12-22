import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIN, edgePin, spreadPins } from '../lib/pinLayout.js';

const roomy = { left: -13, top: -13, right: 400, bottom: 300 };
const overlaps = (pins) => pins.some((a, i) => pins.slice(i + 1).some((b) => Math.abs(a.x - b.x) < PIN && Math.abs(a.y - b.y) < PIN));

test('pins on the same element stand side by side, the first one on its corner', () => {
  const pins = spreadPins([{ x: 100, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 50 }], [], roomy);
  assert.deepEqual(pins[0], { x: 100, y: 50 });
  assert.equal(overlaps(pins), false);
  assert.ok(pins.every((p) => p.y === 50 && Math.abs(p.x - 100) <= 60));
});

test('a pin with room stays exactly where its element is', () => {
  const wanted = [{ x: 10, y: 10 }, { x: 200, y: 10 }, { x: 10, y: 90 }];
  assert.deepEqual(spreadPins(wanted, [], roomy), wanted);
});

test('on a sketch drawn small, pins keep clear of the edge ones without leaving the sketch', () => {
  // A phone: a 420 by 300 sketch at a quarter of its size.
  const within = { left: -13, top: -13, right: 92, bottom: 62 };
  const edge = [edgePin(0, 105), edgePin(1, 105)];
  const pins = spreadPins(Array(4).fill({ x: 90, y: 30 }), edge, within);
  assert.equal(overlaps([...edge, ...pins]), false);
  assert.ok(pins.every((p) => p.x >= within.left && p.x <= within.right && p.y >= within.top && p.y <= within.bottom));
});

test('with no room left, a pin stays on its element rather than land on another sketch', () => {
  const within = { left: 0, top: 0, right: 10, bottom: 10 };
  assert.deepEqual(spreadPins([{ x: 5, y: 5 }, { x: 5, y: 5 }], [], within), [{ x: 5, y: 5 }, { x: 5, y: 5 }]);
});

test('a new comment does not move the pins that were there', () => {
  const wanted = [{ x: 100, y: 50 }, { x: 110, y: 60 }, { x: 95, y: 45 }];
  assert.deepEqual(spreadPins(wanted, [], roomy).slice(0, 2), spreadPins(wanted.slice(0, 2), [], roomy));
});
