import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SMALL_PRESENTS, christmasEdge, christmasPresents, garlandAlong } from './christmas-colours.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
const square = [{ x: 0, y: 0 }, { x: 96, y: 0 }, { x: 96, y: 48 }, { x: 0, y: 48 }];
const squares = (d: string) => [...d.matchAll(/M(-?\d+) (-?\d+)h(\d+)/g)].map(([, x, y, w]) => ({ x: Number(x), y: Number(y), w: Number(w) }));

test('the garland runs along the whole edge, 2 px needles in two greens just inside it, a red bauble with a glint about every fourth cell', () => {
  const parts = garlandAlong(square, 'plot-1', 24);
  assert.deepEqual(parts.map(part => part.token), ['--act-advent-green', '--act-advent-green-deep', '--act-advent-red', '--act-advent-snow-hi']);
  const needles = [...squares(parts[0].d), ...squares(parts[1].d)];
  assert.equal(needles.length, (96 + 48) * 2 / 2, 'one needle every 2 px of the edge');
  assert.ok(needles.every(needle => needle.w === 2 && needle.x >= 0 && needle.x <= 96 && needle.y >= 0 && needle.y <= 48), 'inside the edge');
  const baubles = squares(parts[2].d);
  assert.equal(baubles.length, Math.floor((96 + 48) * 2 / (24 * 4)));
  assert.ok(baubles.every(bauble => bauble.w === 4));
  assert.equal(squares(parts[3].d).length, baubles.length);
  assert.deepEqual(garlandAlong(square, 'plot-1', 24), parts, 'seeded');
  for (const { token } of parts) assert.ok(tokens.includes(`${token}:`), token);
});

test('small presents stand on seeded corners of the edge, never two on one corner, in three wrappings', () => {
  assert.equal(SMALL_PRESENTS.length, 3);
  for (const present of SMALL_PRESENTS) {
    assert.ok(present.rows.every(row => row.length === 8));
    for (const letter of new Set(present.rows.join('').replaceAll('.', ''))) assert.ok(tokens.includes(`${present.palette[letter]}:`), `${letter} → ${present.palette[letter]}`);
  }
  const two = christmasPresents(square, 'plot-1', 2);
  assert.equal(two.length, 2);
  assert.equal(new Set(two.map(present => `${present.corner.x},${present.corner.y}`)).size, 2);
  assert.ok(two.every(present => square.some(corner => corner.x === present.corner.x && corner.y === present.corner.y)));
  assert.deepEqual(christmasPresents(square, 'plot-1', 2), two);
  assert.equal(christmasPresents(square, 'project-1', 3).length, 3);
  assert.equal(christmasPresents(square.slice(0, 2), 'tiny', 3).length, 2, 'no more than the corners');
});

test('a Christmas garland and its presents are worked out once per outline, not again on every pan or zoom frame (ADVENT-G9)', () => {
  const outline = [...square], garland = christmasEdge(outline, 'plot-1', 24, 2);
  assert.equal(christmasEdge(outline, 'plot-1', 24, 2), garland);
  assert.deepEqual(garland, { parts: garlandAlong(square, 'plot-1', 24), presents: christmasPresents(square, 'plot-1', 2) });
  assert.notEqual(christmasEdge([...square], 'plot-1', 24, 2), garland, 'a new outline is a new shape');
  assert.notEqual(christmasEdge(outline, 'plot-2', 24, 2), garland);
});
