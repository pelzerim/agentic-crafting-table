import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PIXEL_DIGITS, PRESENT_LID, PRESENT_PALETTE, presentBox, spritePaths } from './advent-sprites.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');

test('the present is 16×16: an 8-row lid with its bow over an 8-row box, every letter a token', () => {
  assert.equal(PRESENT_LID.length, 8);
  for (const rows of [PRESENT_LID, presentBox(7), presentBox(24), presentBox()]) {
    assert.ok(rows.every(row => row.length === 16), rows.join('/'));
    for (const letter of new Set(rows.join('').replaceAll('.', ''))) {
      const token = PRESENT_PALETTE[letter];
      assert.ok(token, `${letter} has a colour`);
      assert.ok(tokens.includes(`${token}:`), `${token} is a token`);
    }
  }
  assert.equal(presentBox(7).length, 8);
});

test('the door number is drawn in 3×5 white digits on the box, centred for one digit and side by side for two', () => {
  for (const digit of Object.values(PIXEL_DIGITS)) assert.ok(digit.length === 5 && digit.every(row => row.length === 3));
  const white = (rows: string[]) => rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === 'W' ? [`${x},${y}`] : []));
  const seven = white(presentBox(7)), expected = PIXEL_DIGITS[7].flatMap((row, y) => [...row].flatMap((cell, x) => cell === 'X' ? [`${x + 6},${y + 1}`] : []));
  assert.deepEqual(seven, expected);
  const twelve = white(presentBox(12)).map(cell => Number(cell.split(',')[0]));
  assert.equal(Math.min(...twelve), 4); assert.equal(Math.max(...twelve), 10);
  assert.deepEqual(white(presentBox()), [], 'the opened present has no number');
});

test('a sprite becomes one path per colour, one square per pixel', () => {
  assert.deepEqual(spritePaths(['RW', '.R'], { R: '--act-advent-red', W: '--act-advent-snow-hi' }), [
    { token: '--act-advent-red', d: 'M0 0h1v1h-1zM1 1h1v1h-1z' }, { token: '--act-advent-snow-hi', d: 'M1 0h1v1h-1z' },
  ]);
});
