import test from 'node:test';
import assert from 'node:assert/strict';
import { drawingGifts, giftDrawsIn, stableScene } from './advent-scene.ts';
import type { AdventScene } from './advent-scene.ts';

const active = new Set(['snow']), world = { items: () => [], view: () => ({ x: 0, y: 0, width: 0, height: 0 }), addItem: async () => {}, saveData: async () => {}, move: async () => {}, place: async () => {} };
const callbacks = { openGiftWindow: () => {}, showGreeting: () => {}, changeAdvent: () => {}, hideGift: () => {}, fail: () => {} };
const scene = (change: Partial<AdventScene> = {}): AdventScene => ({ active, layer: 'map', itemOpen: false, hidden: false, world, ...callbacks, ...change });

test('the map’s Advent context keeps its value while nothing in it changes, so cards and links do not render again', () => {
  const first = stableScene(undefined, scene());
  assert.equal(stableScene(first, scene()), first);
  for (const change of [{ active: new Set<string>() }, { layer: 'below' as const }, { itemOpen: true }, { hidden: true }]) {
    const next = stableScene(first, scene(change));
    assert.notEqual(next, first);
    assert.deepEqual({ ...next }, scene(change));
  }
});

test('cards and links read one string of the gifts that may draw now, which never changes while none is in effect (ADVENT-G9)', () => {
  const off = scene({ active: new Set() });
  const key = drawingGifts(off);
  assert.equal(key, '');
  for (const change of [{ itemOpen: true }, { hidden: true }, { layer: 'below' as const }, { advent: { enabled: false, opened: {}, switchedOff: [] } }]) assert.equal(drawingGifts({ ...off, ...change }), key);
  const lit = scene({ active: new Set(['snow-settles', 'fairy-lights']) });
  assert.equal(drawingGifts(lit), 'fairy-lights snow-settles');
  assert.equal(drawingGifts({ ...lit, advent: { enabled: true, opened: { 2026: ['snow-settles'] }, switchedOff: [] } }), 'fairy-lights snow-settles', 'a settings write is not a change');
  assert.equal(drawingGifts({ ...lit, itemOpen: true }), '');
  assert.equal(giftDrawsIn(drawingGifts(lit), 'snow-settles'), true);
  assert.equal(giftDrawsIn(drawingGifts(lit), 'snow'), false, 'a whole id, not a prefix');
});
