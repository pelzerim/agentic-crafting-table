import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SNOW, createSnow, flakeOnScreen, snowPan, stepSnow, stillSnow } from './snowfall.ts';

const sequence = (...values: number[]) => { let index = 0; return () => values[index++ % values.length]; };

test('snow is about one flake per 9,000 square pixels of map view, at most 200', () => {
  assert.equal(createSnow(1280, 800, Math.random).length, 114);
  assert.equal(createSnow(640, 400, Math.random).length, 28);
  assert.equal(createSnow(7680, 4320, Math.random).length, 200);
  assert.equal(createSnow(0, 0, Math.random).length, 0);
});

test('flakes are whole 2 px pixels, start anywhere on the window and fall slowly', () => {
  for (const flake of createSnow(1280, 800, sequence(0, .5, .999, .25, .75))) {
    assert.ok(flake.size === 2 || flake.size === 4, String(flake.size));
    assert.ok(flake.x >= 0 && flake.x < 1280 && flake.y >= 0 && flake.y < 800);
    assert.ok(flake.speed >= SNOW.slowest && flake.speed <= SNOW.fastest);
  }
  assert.deepEqual([SNOW.slowest, SNOW.fastest], [10, 22], 'falling 10 to 22 px a second');
});

test('a step moves flakes down and a little sideways, and a flake that leaves the bottom comes back at the top', () => {
  const [flake] = stepSnow([{ x: 100, y: 100, speed: 20, size: 2, phase: 0 }], .05, 1280, 800, sequence(.5));
  assert.equal(flake.y, 101);
  assert.ok(Math.abs(flake.x - 100) <= SNOW.drift);
  const [wrapped] = stepSnow([{ x: 100, y: 799, speed: 20, size: 4, phase: 0 }], 1, 1280, 800, sequence(.5));
  assert.equal(wrapped.y, -4);
  assert.equal(wrapped.x, 640, 'a new place across the window');
});

test('a long pause (a hidden window) does not throw the flakes far: one step covers at most a tenth of a second', () => {
  const [flake] = stepSnow([{ x: 100, y: 100, speed: 20, size: 2, phase: 0 }], 30, 1280, 800, sequence(.5));
  assert.equal(flake.y, 102);
});

test('moving the camera carries the snow with the ground: the pan adds to the flakes’ shift, a zoom leaves them where they are', () => {
  const at = { x: 10, y: 20 };
  assert.deepEqual(snowPan(at, { x: 100, y: 50, zoom: 1 }, { x: 130, y: 45, zoom: 1 }), { x: 40, y: 15 });
  assert.equal(snowPan(at, { x: 100, y: 50, zoom: 1 }, { x: 400, y: 300, zoom: 1.5 }), at);
  assert.equal(snowPan(at, { x: 100, y: 50, zoom: 1 }, { x: 100, y: 50, zoom: 1 }), at);
});

test('a shifted flake that leaves one side of the window comes back on the other, and a flake starting above the top stays above it', () => {
  const flake = { x: 100, y: 100, speed: 20, size: 2 as const, phase: 0 };
  assert.deepEqual(flakeOnScreen(flake, { x: 0, y: 0 }, 1280, 800), { x: 100, y: 100 });
  assert.deepEqual(flakeOnScreen(flake, { x: 30, y: -40 }, 1280, 800), { x: 130, y: 60 });
  assert.deepEqual(flakeOnScreen(flake, { x: 1200, y: 0 }, 1280, 800), { x: 16, y: 100 });
  assert.deepEqual(flakeOnScreen(flake, { x: -150, y: -150 }, 1280, 800), { x: 1234, y: 754 });
  assert.deepEqual(flakeOnScreen({ ...flake, y: -4 }, { x: 0, y: 0 }, 1280, 800), { x: 100, y: -4 });
  for (const shift of [-5000.5, -1, 0, 777, 12345]) {
    const shown = flakeOnScreen(flake, { x: shift, y: shift }, 1280, 800);
    assert.ok(shown.x >= -4 && shown.x < 1280 && shown.y >= -4 && shown.y < 800, `${shift}`);
  }
});

test('under reduced motion a few flakes lie still: the big ones, where they are', () => {
  const flakes = [{ x: 1, y: 1, speed: 10, size: 2 as const, phase: 0 }, { x: 5, y: 9, speed: 12, size: 4 as const, phase: 0 }];
  assert.deepEqual(stillSnow(flakes), [flakes[1]]);
});

test('the snow lies over the links and under the cards: the layer sits between the edges and the nodes, at the links’ level', () => {
  const map = readFileSync(join(import.meta.dirname, '../project-map.tsx'), 'utf8'), css = readFileSync(join(import.meta.dirname, '../styles/advent/advent.css'), 'utf8');
  assert.match(map, /<EdgeLabelRenderer>\{props\.underCards\}<\/EdgeLabelRenderer>/, 'drawn in the layer React Flow keeps between edges and nodes');
  assert.doesNotMatch(map, /<ViewportPortal>[^]*\{props\.underCards\}[^]*<\/ViewportPortal>/, 'not in the portal after the nodes');
  assert.match(css, /\.advent-snow \{[^}]*z-index: 0;/, 'at the links’ level, after them, under the cards (1)');
});
