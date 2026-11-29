import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVENT_DATE_PARAMETER, adventDatePin, adventClock } from './advent-date-pin.ts';

test('a test run shows no calendar unless it pins a valid date; outside tests nothing is pinned', () => {
  assert.equal(adventDatePin(true, '2026-12-03'), '2026-12-03');
  for (const value of [undefined, '', 'today', '2026-13-01', '2026-12-32', '26-12-03']) assert.equal(adventDatePin(true, value), 'off', String(value));
  assert.equal(adventDatePin(false, '2026-12-03'), undefined);
  assert.equal(adventDatePin(false, undefined), undefined);
});

test('the renderer reads the pin from the page address: a pinned day at noon, no date when off, the real time otherwise', () => {
  const real = new Date(2026, 11, 9, 15, 30);
  const pinned = adventClock(`?spike=1&${ADVENT_DATE_PARAMETER}=2026-12-03`, () => real)();
  assert.deepEqual([pinned?.getFullYear(), pinned?.getMonth(), pinned?.getDate(), pinned?.getHours()], [2026, 11, 3, 12]);
  assert.equal(adventClock(`?${ADVENT_DATE_PARAMETER}=off`, () => real)(), undefined);
  assert.equal(adventClock(`?${ADVENT_DATE_PARAMETER}=nonsense`, () => real)(), undefined);
  assert.equal(adventClock('', () => real)(), real);
});
