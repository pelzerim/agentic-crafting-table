import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVENT_DATE_PARAMETER, SNOW_SEED_PARAMETER, adventDatePin, adventClock, adventTestQuery, snowRandom } from './advent-date-pin.ts';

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

test('a test run may also seed the snow; the page address carries both pins, and nothing outside tests', () => {
  assert.deepEqual(adventTestQuery(true, { ACT_TEST_ADVENT_DATE: '2026-12-02', ACT_TEST_ADVENT_SNOW_SEED: '7' }), [[ADVENT_DATE_PARAMETER, '2026-12-02'], [SNOW_SEED_PARAMETER, '7']]);
  assert.deepEqual(adventTestQuery(true, {}), [[ADVENT_DATE_PARAMETER, 'off']]);
  for (const seed of ['', 'x', '1.5', '-3']) assert.deepEqual(adventTestQuery(true, { ACT_TEST_ADVENT_SNOW_SEED: seed }), [[ADVENT_DATE_PARAMETER, 'off']], seed);
  assert.deepEqual(adventTestQuery(false, { ACT_TEST_ADVENT_DATE: '2026-12-02', ACT_TEST_ADVENT_SNOW_SEED: '7' }), []);
});

test('the snow draws from the seed in the page address, the same numbers each run, and from Math.random without one', () => {
  const first = snowRandom(`?${SNOW_SEED_PARAMETER}=7`), second = snowRandom(`?${SNOW_SEED_PARAMETER}=7`);
  const drawn = Array.from({ length: 1000 }, () => first());
  assert.deepEqual(drawn, Array.from({ length: 1000 }, () => second()));
  assert.ok(drawn.every(value => value >= 0 && value < 1));
  assert.ok(new Set(drawn).size > 990);
  const other = snowRandom(`?${SNOW_SEED_PARAMETER}=8`);
  assert.notDeepEqual(drawn.slice(0, 5), Array.from({ length: 5 }, () => other()));
  assert.equal(snowRandom(''), Math.random);
  assert.equal(snowRandom(`?${SNOW_SEED_PARAMETER}=x`), Math.random);
});
