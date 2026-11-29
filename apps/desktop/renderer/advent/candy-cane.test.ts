import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANE, CANE_PALETTE, SUGAR, caneCursor, sugarTrail } from './candy-cane.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');

test('the cane is 16×16 pixels, red and white stripes in a deep red outline, every letter a token', () => {
  assert.equal(CANE.length, 16);
  assert.ok(CANE.every(row => row.length === 16));
  assert.deepEqual(new Set(CANE.join('').replaceAll('.', '')), new Set(['K', 'R', 'W']));
  assert.deepEqual(CANE_PALETTE, { K: '--act-advent-red-deep', R: '--act-advent-red', W: '--act-advent-snow-hi' });
  for (const token of Object.values(CANE_PALETTE)) assert.ok(tokens.includes(`${token}:`), token);
  assert.equal(CANE[0][0], 'K', 'the straight tip is the top left corner');
});

test('the cursor is the cane drawn at 2× with its hot spot at the straight tip, falling back to the system arrow', () => {
  const cursor = caneCursor({ K: '#111111', R: '#222222', W: '#333333' });
  assert.match(cursor, /^url\("data:image\/svg\+xml,.+"\) 1 1, default$/);
  const svg = decodeURIComponent(cursor.slice('url("data:image/svg+xml,'.length, cursor.indexOf('")')));
  assert.match(svg, /width="32" height="32" viewBox="0 0 16 16"/);
  for (const colour of ['#111111', '#222222', '#333333']) assert.ok(svg.includes(`fill="${colour}"`), colour);
});

test('a fast move drops a crumb every 28 px in red, white and green in turn; a slow move none; at most eight at once', () => {
  assert.deepEqual([SUGAR.every, SUGAR.most, SUGAR.life], [28, 8, .6]);
  let trail = { travelled: 0, dropped: 0 };
  const fast = (distance: number, alive = 0) => { const step = sugarTrail(trail, distance, distance / 1000, alive); trail = step.trail; return step.crumb; };
  assert.equal(fast(20), undefined);
  assert.equal(fast(10), '--act-advent-red', 'the 28th px');
  assert.equal(fast(28), '--act-advent-snow-hi');
  assert.equal(fast(28), '--act-advent-green');
  assert.equal(fast(28), '--act-advent-red');
  assert.equal(fast(28, SUGAR.most), undefined, 'eight already showing');
  const slow = sugarTrail({ travelled: 27, dropped: 0 }, 10, 10 / (SUGAR.fast / 2), 0);
  assert.equal(slow.crumb, undefined);
  assert.equal(slow.trail.travelled, 0, 'a slow move starts the count again');
});
