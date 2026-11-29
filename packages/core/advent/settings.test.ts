import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsSchema } from '../settings.ts';

test('the Advent calendar is on by default with nothing opened or switched off, also for settings saved before it existed', () => {
  assert.deepEqual(settingsSchema.parse({}).advent, { enabled: true, opened: {}, switchedOff: [], giftOptions: {} }, 'settings saved before the calendar existed');
  assert.deepEqual(settingsSchema.parse({ advent: { enabled: false } }).advent, { enabled: false, opened: {}, switchedOff: [], giftOptions: {} });
  assert.deepEqual(settingsSchema.parse({ advent: { giftOptions: { 'star-and-card': { twinkle: true }, 'advent-wreath': { lit: { day: '2026-12-06', candles: [0, 1] } } } } }).advent.giftOptions, { 'star-and-card': { twinkle: true }, 'advent-wreath': { lit: { day: '2026-12-06', candles: [0, 1] } } }, 'a gift keeps its own further choices');
  const saved = { enabled: true, opened: { 2026: ['santa-hats', 'snow'], 2025: ['a-door-of-a-later-build'] }, switchedOff: ['snow'], giftOptions: {} };
  assert.deepEqual(settingsSchema.parse({ advent: saved }).advent, saved, 'ids this build does not know are kept');
  for (const advent of [{ enabled: 'yes' }, { opened: { last: ['snow'] } }, { opened: { 2026: 'snow' } }, { switchedOff: [''] }, { opened: { 2026: Array.from({ length: 101 }, (_, index) => `door-${index}`) } }])
    assert.equal(settingsSchema.safeParse({ advent }).success, false, JSON.stringify(advent));
});
