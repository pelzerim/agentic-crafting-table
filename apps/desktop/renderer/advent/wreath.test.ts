import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRANCH, BRANCH_PALETTE, FLAME, FLAME_PALETTE, MATCH, MATCH_PALETTE, WREATH, candleHeight, wreathBottom } from './wreath.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
const lettersMapped = (rows: readonly string[], palette: Readonly<Record<string, string>>) => {
  for (const letter of new Set(rows.join('').replaceAll('.', ''))) {
    assert.ok(palette[letter], `${letter} has a colour`);
    assert.ok(tokens.includes(`${palette[letter]}:`), palette[letter]);
  }
};

test('the branch is 34×4 pixels at 2 px, needles in two greens with red berries and its wood; the wreath is about 68×50 px', () => {
  assert.equal(BRANCH.length, 4);
  assert.ok(BRANCH.every(row => row.length === 34));
  lettersMapped(BRANCH, BRANCH_PALETTE);
  assert.ok(BRANCH.join('').includes('R'), 'berries');
  assert.deepEqual([WREATH.width, WREATH.height], [68, 50]);
  assert.deepEqual(WREATH.candles, [8, 24, 40, 56], 'four candles in a row');
});

test('a flame has two 3×4 frames, the match 8×8, every letter a token', () => {
  assert.equal(FLAME.length, 2);
  for (const frame of FLAME) { assert.equal(frame.length, 4); assert.ok(frame.every(row => row.length === 3)); lettersMapped(frame, FLAME_PALETTE); }
  assert.notDeepEqual(FLAME[0], FLAME[1]);
  assert.equal(MATCH.length, 8); assert.ok(MATCH.every(row => row.length === 8));
  lettersMapped(MATCH, MATCH_PALETTE);
});

test('a candle is 8 rows of wax, one row shorter per Advent Sunday it has burnt since it could first be lit', () => {
  assert.equal(candleHeight(0), 16);
  assert.equal(candleHeight(3), 10);
});

test('the wreath stands above the zoom bar and moves up over the toasts in that corner', () => {
  assert.equal(wreathBottom(0), 62, 'the zoom bar stands 54 px tall from the bottom; 8 px of air over it');
  assert.equal(wreathBottom(10), 62);
  assert.equal(wreathBottom(60), 88, 'the toasts start 20 px up; 8 px over them');
});

test('at 100 % the wreath is drawn at 3 px a pixel so it reads as candles on a branch', () => {
  assert.equal(WREATH.pixel * WREATH.scale, 3);
});

test('the wreath takes the pointer only on its candles and the branch’s own pixels, so the ground around them still pans, opens and drops (ADVENT-G1)', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/advent/advent.css'), 'utf8');
  assert.match(css, /\.advent-wreath \{[^}]*pointer-events: none;/);
  assert.match(css, /\.advent-wreath \.advent-candle \{\s*pointer-events: auto;/);
  assert.match(css, /\.advent-wreath-branch path \{\s*pointer-events: visiblePainted;/);
  assert.doesNotMatch(css, /\.advent-wreath-branch,/, 'the branch’s box is not a target, only its painted pixels');
});
