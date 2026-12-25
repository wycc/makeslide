import test from 'node:test';
import assert from 'node:assert/strict';
import { regionFromDrag } from './gradingRegion';

test('a drag in any direction gives an ordered region inside the photo', () => {
  assert.deepEqual(regionFromDrag(1, { x: 0.5, y: 0.6 }, { x: 0.25, y: 0.5 }), { photo: 1, left: 0.25, top: 0.5, right: 0.5, bottom: 0.6 });
  assert.deepEqual(regionFromDrag(0, { x: 0.5, y: 0.5 }, { x: 1.4, y: -0.2 }), { photo: 0, left: 0.5, top: 0, right: 1, bottom: 0.5 });
});

test('a tap without dragging keeps the previous region', () => {
  assert.equal(regionFromDrag(0, { x: 0.5, y: 0.5 }, { x: 0.501, y: 0.6 }), null);
});
