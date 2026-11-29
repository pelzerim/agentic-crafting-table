import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GARLAND, garlandTile } from './advent-garland.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
const squares = (d: string) => [...d.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)/g)].map(([, x, y, w, h]) => ({ x: Number(x), y: Number(y), w: Number(w), h: Number(h) }));

test('a garland tile is 2 px fir needles in two greens, sagging once across, with a red bauble and a white glint every 34 px', () => {
  const tile = garlandTile(136, 'rail');
  assert.deepEqual(tile.map(part => part.token), ['--act-advent-green', '--act-advent-green-deep', '--act-advent-red', '--act-advent-snow-hi']);
  for (const { token } of tile) assert.ok(tokens.includes(`${token}:`), token);
  const [light, deep, baubles, glints] = tile.map(part => squares(part.d));
  for (const needle of [...light, ...deep]) { assert.equal(needle.w, 2); assert.equal(needle.h, 2); assert.equal(needle.x % 2, 0); assert.ok(needle.y >= 0 && needle.y + 2 <= GARLAND.height); }
  assert.deepEqual(baubles.map(bauble => bauble.x), [14, 48, 82, 116]);
  assert.ok(baubles.every(bauble => bauble.w === 4 && bauble.h === 4 && bauble.y + 4 <= GARLAND.height));
  assert.deepEqual(glints.map(glint => [glint.x, glint.w]), baubles.map(bauble => [bauble.x + 1, 1]));
  const middle = (part: typeof light) => Math.max(...part.filter(needle => needle.x === 68).map(needle => needle.y));
  const end = (part: typeof light) => Math.max(...part.filter(needle => needle.x === 0).map(needle => needle.y));
  assert.ok(middle([...light, ...deep]) > end([...light, ...deep]), 'it hangs lower in the middle');
});

test('a tile is the same each time for its seed, and a narrow tile carries fewer baubles', () => {
  assert.deepEqual(garlandTile(136, 'rail'), garlandTile(136, 'rail'));
  assert.notDeepEqual(garlandTile(136, 'rail'), garlandTile(136, 'bar'));
  assert.equal(squares(garlandTile(56, 'rail')[2].d).length, 2);
});
