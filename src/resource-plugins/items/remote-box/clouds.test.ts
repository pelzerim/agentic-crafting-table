import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOUD_REACH, FALLBACK_CLOUDS, boxClouds, cloudCells, cloudFits, cloudLookCells, cloudSeed } from './clouds.ts';
import type { CloudSpec } from './clouds.ts';

const SIZES = [[180, 48], [220, 84], [240, 112]] as const;
const ids = Array.from({ length: 3000 }, (_, index) => `item-${index}-${(index * 2654435761 >>> 0).toString(16)}`);

test('BOX-MAP-06: an item\'s clouds are its own: the same for the same id, at every size and every time', () => {
  assert.deepEqual(boxClouds('agent-1'), boxClouds('agent-1'));
  assert.notDeepEqual(boxClouds('agent-1'), boxClouds('agent-2'));
  assert.equal(cloudSeed('agent-1'), cloudSeed('agent-1'));
});

test('BOX-MAP-06: every rule holds over thousands of ids: three clouds (one small, two tiny), the sides, the reach, whole tiny clouds and their distance', () => {
  let fallbacks = 0;
  for (const id of ids) {
    const clouds = boxClouds(id);
    if (JSON.stringify(clouds) === JSON.stringify(FALLBACK_CLOUDS)) fallbacks++;
    assert.deepEqual(clouds.map(cloud => cloud.kind).sort(), ['small', 'tiny', 'tiny'], id);
    assert.ok(new Set(clouds.map(cloud => cloud.edge)).size >= 2, `${id}: at least two sides`);
    for (const edge of ['top', 'bottom']) assert.ok(clouds.filter(cloud => cloud.edge === edge).length <= 1, `${id}: one on ${edge}`);
    for (const edge of ['left', 'right']) {
      const on = clouds.filter(cloud => cloud.edge === edge);
      assert.ok(on.length <= 2 && (on.length < 2 || on[0].kind !== on[1].kind), `${id}: ${edge}`);
    }
    for (const cloud of clouds) {
      if (cloud.edge === 'top') assert.ok(cloud.kind === 'tiny' && (cloud.f <= 0.3 || cloud.f >= 0.7), `${id}: nothing in the middle of the top, no small cloud there`);
      if (cloud.kind === 'small' && cloud.edge === 'bottom') assert.ok(cloud.f <= 0.2 || cloud.f >= 0.8, `${id}: a small cloud only at the ends of the bottom`);
      if (cloud.kind === 'small' && (cloud.edge === 'left' || cloud.edge === 'right')) assert.ok(cloud.f >= 0.4, `${id}: a small cloud in a side's lower 60 %`);
    }
    // Each one kept the rules against those before it, distance among them.
    clouds.forEach((cloud, index) => assert.ok(cloudFits(cloud, clouds.slice(0, index)), `${id}: cloud ${index}`));
    for (const [width, height] of SIZES) for (const cloud of clouds) {
      const { fill, edge } = cloudCells(cloud, width, height), cells = [...fill, ...edge];
      assert.ok(cells.length > 0);
      for (const [x, y] of cells) assert.ok(x >= -CLOUD_REACH - 2 && y >= -CLOUD_REACH - 2 && x + 2 <= width + CLOUD_REACH + 2 && y + 2 <= height + CLOUD_REACH + 2, `${id} ${width}×${height}: within the reach`);
      if (cloud.kind === 'tiny') for (const [x, y] of cells) assert.ok(x + 2 <= 0 || y + 2 <= 0 || x >= width || y >= height, `${id} ${width}×${height}: a tiny cloud shows whole`);
    }
  }
  assert.ok(fallbacks < ids.length / 20, `${fallbacks} fallbacks`);
});

test('BOX-MAP-06: the fallback arrangement keeps the rules; the looks thin a stopped cloud and leave an interrupted one a dashed outline', () => {
  FALLBACK_CLOUDS.forEach((cloud, index) => assert.ok(cloudFits(cloud as CloudSpec, FALLBACK_CLOUDS.slice(0, index) as CloudSpec[]), String(index)));
  const cells = cloudCells(FALLBACK_CLOUDS[0] as CloudSpec, 220, 84);
  assert.deepEqual(cloudLookCells(cells, 'running'), cells);
  const stopped = cloudLookCells(cells, 'stopped'), interrupted = cloudLookCells(cells, 'interrupted');
  assert.ok(stopped.edge.length === 0 && stopped.fill.length > 0 && stopped.fill.length < cells.fill.length / 3);
  assert.ok(interrupted.fill.length === 0 && interrupted.edge.length > 0 && interrupted.edge.length < cells.edge.length);
});

test('BOX-MAP-08: a turning cloud is split left to right across its own width: the two parts make the whole, and the left part lies left of the right', () => {
  for (const cloud of FALLBACK_CLOUDS) {
    const cells = cloudCells(cloud as CloudSpec, 220, 84), all = [...cells.fill, ...cells.edge];
    assert.deepEqual(cloudLookCells(cells, 'running', [0, 1]), cells);
    assert.deepEqual(cloudLookCells(cells, 'running', [0, 0]), { fill: [], edge: [] });
    for (const fraction of [0.1, 0.4, 0.7]) {
      const left = cloudLookCells(cells, 'running', [0, fraction]), right = cloudLookCells(cells, 'running', [fraction, 1]);
      assert.equal(left.fill.length + right.fill.length, cells.fill.length); assert.equal(left.edge.length + right.edge.length, cells.edge.length);
      assert.ok(Math.max(...[...left.fill, ...left.edge].map(([x]) => x)) < Math.min(...[...right.fill, ...right.edge].map(([x]) => x)), `${fraction}`);
      const share = (left.fill.length + left.edge.length) / all.length;
      assert.ok(share > fraction - 0.25 && share < fraction + 0.25, `about ${fraction} of the cloud: ${share}`);
    }
    const stopped = cloudLookCells(cells, 'stopped'), half = cloudLookCells(cells, 'stopped', [0.5, 1]);
    assert.ok(half.fill.every(cell => stopped.fill.some(other => other[0] === cell[0] && other[1] === cell[1])), 'a part keeps the look\'s own pattern');
  }
});
