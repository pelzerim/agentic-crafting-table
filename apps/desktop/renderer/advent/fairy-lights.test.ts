import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BULB_TOKENS, FAIRY_LIGHTS, fairyBulbs, fairyLinks, fairyPhases } from './fairy-lights.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');

test('a bulb hangs every 18 px along the link, in red, green, blue and warm white in turn, on whole pixels', () => {
  const bulbs = fairyBulbs({ x: 0, y: 0 }, { x: 100, y: 0 });
  assert.deepEqual(bulbs.map(bulb => bulb.x), [9, 27, 45, 63, 81]);
  assert.ok(bulbs.every(bulb => bulb.y === 0));
  assert.deepEqual(bulbs.map(bulb => bulb.token), [...BULB_TOKENS, BULB_TOKENS[0]]);
  assert.deepEqual(BULB_TOKENS, ['--act-advent-red', '--act-advent-green', '--act-advent-bulb-blue', '--act-advent-bulb-white']);
  for (const token of [...BULB_TOKENS, '--act-advent-bulb-cap']) assert.ok(tokens.includes(`${token}:`), token);
  const slanted = fairyBulbs({ x: 10.4, y: 3.6 }, { x: 70.4, y: 83.6 });
  assert.equal(slanted.length, 5, 'a 100 px link');
  assert.ok(slanted.every(bulb => Number.isInteger(bulb.x) && Number.isInteger(bulb.y)));
  assert.deepEqual(fairyBulbs({ x: 0, y: 0 }, { x: 10, y: 0 }), [], 'a link shorter than one pitch has none');
});

test('the bulbs of a link dim to 55 % and back in four groups, each at its own pace of 4.5 to 5.5 s, the same each time the link is drawn', () => {
  const bulbs = fairyBulbs({ x: 0, y: 0 }, { x: 400, y: 0 }), phases = fairyPhases('link-1');
  assert.equal(FAIRY_LIGHTS.dim, .55);
  assert.equal(phases.length, FAIRY_LIGHTS.groups);
  assert.equal(FAIRY_LIGHTS.groups, 4);
  assert.ok(phases.every(phase => phase.period >= 4.5 && phase.period <= 5.5));
  assert.ok(phases.every(phase => phase.delay <= 0 && phase.delay > -phase.period), 'already under way');
  assert.equal(new Set(phases.map(phase => phase.period)).size, 4, 'not in step');
  assert.deepEqual(bulbs.slice(0, 6).map(bulb => bulb.group), [0, 1, 2, 3, 0, 1], 'neighbours dim apart');
  assert.ok(bulbs.every(bulb => !('period' in bulb) && !('delay' in bulb)), 'no bulb has a pace of its own');
  assert.deepEqual(fairyPhases('link-1'), phases);
  assert.deepEqual(fairyBulbs({ x: 0, y: 0 }, { x: 400, y: 0 }), bulbs);
  assert.notDeepEqual(fairyPhases('link-3'), phases);
});

test('lights go only on links in view, in their order, until 300 bulbs are drawn; the other links keep their plain line (ADVENT-G9)', () => {
  const view = { x: 0, y: 0, width: 1000, height: 800 };
  const link = (id: string, x: number, length = 180) => ({ id, from: { x, y: 100 }, to: { x: x + length, y: 100 } });
  assert.equal(FAIRY_LIGHTS.most, 300);
  assert.deepEqual([...fairyLinks([link('in', 100), link('out', 2000), link('across', -100, 1300)], view)], ['in', 'across'], 'a link that only crosses the view is in it');
  const many = Array.from({ length: 40 }, (_, index) => link(`l${index}`, 10 + index, 180));
  const lit = fairyLinks(many, view);
  assert.equal(lit.size, 30, '30 links of 10 bulbs');
  assert.deepEqual([...lit], many.slice(0, 30).map(entry => entry.id));
  assert.deepEqual([...fairyLinks([], view)], []);
});

test('no bulbs at icon and board zoom, and steady under reduced motion', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/advent/advent.css'), 'utf8'), map = readFileSync(join(import.meta.dirname, '../project-map.tsx'), 'utf8');
  assert.match(map, /data-zoom-level=\{level\}/, 'the map says its zoom level');
  assert.match(css, /\.map-area:is\(\[data-zoom-level=overview\],\[data-dashboards\]\) \.advent-fairy-lights \{\s*display: none;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.advent-fairy-lights>g \{\s*animation: none;/);
});

test('every link of 40 px or more carries at least three bulbs; short links space them closer, long ones keep 18 px', () => {
  for (const length of [40, 45, 53, 54, 70, 200]) {
    const bulbs = fairyBulbs({ x: 0, y: 0 }, { x: length, y: 0 });
    assert.ok(bulbs.length >= 3, `${length} px: ${bulbs.length} bulbs`);
    assert.ok(bulbs.every(bulb => bulb.x > 0 && bulb.x < length), 'on the link');
  }
  assert.equal(fairyBulbs({ x: 0, y: 0 }, { x: 180, y: 0 }).length, 10, '18 px apart on a long link');
});
