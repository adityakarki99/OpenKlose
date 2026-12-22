import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIN, edgePin, spreadPins } from '../lib/pinLayout.js';

const overlaps = (pins) => pins.some((a, i) => pins.slice(i + 1).some((b) => Math.abs(a.x - b.x) < PIN && Math.abs(a.y - b.y) < PIN));

test('pins on the same element stand side by side, the first one on its corner', () => {
  const pins = spreadPins([{ x: 100, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 50 }]);
  assert.deepEqual(pins[0], { x: 100, y: 50 });
  assert.equal(overlaps(pins), false);
  assert.ok(pins.every((p) => p.y === 50 && Math.abs(p.x - 100) <= 60));
});

test('a pin with room stays exactly where its element is', () => {
  const wanted = [{ x: 10, y: 10 }, { x: 200, y: 10 }, { x: 10, y: 90 }];
  assert.deepEqual(spreadPins(wanted), wanted);
});

test('pins on elements keep clear of the ones on the edge, however small the sketch is drawn', () => {
  const edge = [edgePin(0, 105), edgePin(1, 105)];
  const pins = spreadPins([{ x: 90, y: 19 }, { x: 90, y: 19 }], edge);
  assert.equal(overlaps([...edge, ...pins]), false);
});

test('a new comment does not move the pins that were there', () => {
  const wanted = [{ x: 100, y: 50 }, { x: 110, y: 60 }, { x: 95, y: 45 }];
  assert.deepEqual(spreadPins(wanted).slice(0, 2), spreadPins(wanted.slice(0, 2)));
});
