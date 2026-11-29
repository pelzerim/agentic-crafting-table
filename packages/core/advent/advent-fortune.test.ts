import test from 'node:test';
import assert from 'node:assert/strict';
import { FORTUNES, crackCookie, fortuneOptions, todaysFortune } from './advent-fortune.ts';

test('twenty fixed fortunes, each different', () => {
  assert.equal(FORTUNES.length, 20);
  assert.equal(new Set(FORTUNES).size, 20);
  assert.equal(FORTUNES[0], 'Someone is glad you exist. They may not say so until the second mug of punch.');
  assert.equal(FORTUNES[19], 'A stranger will hold a door for you, and you will both say thank you.');
});

test('the day’s fortune is fixed once drawn: cracking again that day shows the same slip', () => {
  const first = crackCookie({}, '2026-12-21', () => .5);
  assert.deepEqual(first, { date: '2026-12-21', fortune: 10, seen: [10] });
  assert.equal(todaysFortune(first, '2026-12-21'), 10);
  assert.equal(crackCookie(first, '2026-12-21', () => 0), first, 'opening the door again shows the same slip');
  assert.equal(todaysFortune(first, '2026-12-22'), undefined, 'a new day has no fortune yet');
  assert.deepEqual(crackCookie(first, '2026-12-22', () => .5), { date: '2026-12-22', fortune: 9, seen: [10, 9] }, 'and never the one already seen');
});

test('Another cookie draws again, never the same fortune twice until all twenty were seen', () => {
  let options = {}; const drawn: number[] = [];
  for (let count = 0; count < 20; count++) { options = crackCookie(options, '2026-12-21', Math.random, { another: true }); drawn.push(todaysFortune(options, '2026-12-21')!); }
  assert.equal(new Set(drawn).size, 20);
  const next = crackCookie(options, '2026-12-21', () => 0, { another: true });
  assert.notEqual(next.fortune, drawn.at(-1), 'a new round does not start with the fortune just shown');
  assert.deepEqual(next.seen, [next.fortune]);
});

test('saved choices are read back safely: anything malformed is ignored', () => {
  assert.deepEqual(fortuneOptions({ date: '2026-12-21', fortune: 3, seen: [3, 4] }), { date: '2026-12-21', fortune: 3, seen: [3, 4] });
  assert.deepEqual(fortuneOptions({ date: 21, fortune: 'x', seen: [99, -1, 2.5, 4] }), { seen: [4] });
  assert.deepEqual(fortuneOptions(undefined), { seen: [] });
});
