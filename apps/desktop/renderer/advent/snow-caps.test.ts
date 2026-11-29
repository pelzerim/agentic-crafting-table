import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SNOW_CAP, snowCap, snowCapPaths } from './snow-caps.ts';

test('a card’s cap is 2 to 6 px of snow along its top edge between the stepped corners, thinning to 2 px at each end', () => {
  const heights = snowCap('item-1', 214);
  assert.equal(SNOW_CAP.corner, 8);
  assert.equal(heights.length, (214 - 2 * 8) / 2, 'one 2 px column each, over the straight top edge');
  assert.ok(heights.every(rows => rows >= 1 && rows <= 3), '1 to 3 rows of 2 px');
  assert.equal(heights[0], 1); assert.equal(heights.at(-1), 1);
  assert.ok(heights.some(rows => rows === 3) || heights.some(rows => rows === 2), 'uneven');
  assert.ok(heights.every((rows, index) => index === 0 || Math.abs(rows - heights[index - 1]) <= 1), 'neighbouring columns differ by a row at most');
});

test('the cap is seeded by the item: the same on every draw and wherever the card is, different from card to card', () => {
  assert.deepEqual(snowCap('item-1', 214), snowCap('item-1', 214));
  assert.notDeepEqual(snowCap('item-1', 214), snowCap('item-2', 214));
  assert.deepEqual(snowCap('item-1', 300).slice(0, 40), snowCap('item-1', 400).slice(0, 40), 'a wider card keeps the start of its cap');
  assert.deepEqual(snowCap('item-1', 16), []);
});

test('the cap is drawn as two paths in snow tokens, the top pixel of each column as its edge, standing on the card', () => {
  const paths = snowCapPaths([1, 2, 3]);
  assert.equal(paths.edge, 'M8 4h2v2h-2zM10 2h2v2h-2zM12 0h2v2h-2z');
  assert.equal(paths.body, 'M10 4h2v2h-2zM12 2h2v4h-2z');
  const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
  for (const token of [SNOW_CAP.body, SNOW_CAP.edge]) assert.ok(tokens.includes(`${token}:`), token);
});
