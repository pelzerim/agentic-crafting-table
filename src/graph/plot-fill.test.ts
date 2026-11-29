import test from 'node:test';
import assert from 'node:assert/strict';
import { plotFill } from './plot-fill.ts';

const rect = (left: number, top: number, right: number, bottom: number) => [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
function cells(fill: ReturnType<typeof plotFill>) {
  const result = new Map<string, number>();
  fill.paths.forEach((path, shade) => {
    for (const match of path.matchAll(/M(-?[\d.]+),(-?[\d.]+)h([\d.]+)v([\d.]+)h-[\d.]+Z/g)) {
      const [, x, y, width, height] = match.map(Number);
      for (let dy = 0; dy < height; dy += 24) for (let dx = 0; dx < width; dx += 24) result.set(`${x + dx},${y + dy}`, shade);
    }
  });
  return result;
}

test('the patch is painted on the 24 px world grid with a lighter interior and a softer edge ring', () => {
  const painted = cells(plotFill([rect(0, 0, 120, 120)], rect(-1000, -1000, 1000, 1000)));
  assert.equal(painted.size, 25);
  assert.equal(painted.get('48,48'), 0, 'interior'); assert.equal(painted.get('0,0'), 1, 'edge'); assert.equal(painted.get('96,48'), 1);
});

test('the patch is clipped to its own project field', () => {
  const painted = cells(plotFill([rect(0, 0, 240, 120)], rect(0, -500, 120, 500)));
  assert.equal(painted.size, 25);
  assert.ok([...painted.keys()].every(key => Number(key.split(',')[0]) < 120));
  assert.deepEqual(plotFill([rect(0, 0, 120, 120)], rect(500, 500, 600, 600)).paths, ['', '']);
});

test('several shapes are painted as one ground: where they meet there is interior, not two edge rings', () => {
  const wide = rect(-1000, -1000, 2000, 2000);
  const painted = cells(plotFill([rect(0, 0, 120, 120), rect(96, 24, 480, 96), rect(456, 0, 576, 120)], wide));
  assert.equal(painted.get('96,48'), 0, 'the first patch has no edge where the band leaves it');
  assert.equal(painted.get('240,48'), 0, 'the band has an interior of its own');
  assert.equal(painted.get('240,24'), 1); assert.equal(painted.get('240,72'), 1);
  assert.equal(painted.get('456,48'), 0);
  for (let x = 0; x < 576; x += 24) assert.ok(painted.has(`${x},48`), `no gap at ${x}`);
});

test('a slanted band between two patches leaves no gap between them', () => {
  const wide = rect(-1000, -1000, 2000, 2000), band = [{ x: 60 - 25, y: 60 + 25 }, { x: 60 + 25, y: 60 - 25 }, { x: 660 + 25, y: 660 - 25 }, { x: 660 - 25, y: 660 + 25 }];
  const painted = cells(plotFill([rect(0, 0, 120, 120), band, rect(600, 600, 720, 720)], wide));
  const seen = new Set(['0,0']), queue = ['0,0'];
  while (queue.length) { const [x, y] = queue.pop()!.split(',').map(Number); for (const [dx, dy] of [[24, 0], [-24, 0], [0, 24], [0, -24]]) { const key = `${x + dx},${y + dy}`; if (painted.has(key) && !seen.has(key)) { seen.add(key); queue.push(key); } } }
  assert.ok(seen.has('696,696'), 'the far patch is reached over painted cells that share an edge');
});
