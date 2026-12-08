import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SNOW, cursorOver, createSnow, flakeOnScreen, followPointer, outlineAcross, pointerRest, releaseOnPan, restAfterPan, snowPan, snowPointer, stepSnow, stillSnow } from './snowfall.ts';
import type { ElementUnderPointer, Flake, PointerRest, SnowCursor, SnowPointer } from './snowfall.ts';
import { CANE } from './candy-cane.ts';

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

const falling = (x: number, y: number, size: 2 | 4 = 2): Flake => ({ x, y, speed: 20, size, phase: 0 });
const settledFlakes = (flakes: readonly Flake[]) => flakes.filter(flake => flake.settled);
const run = (flakes: Flake[], frames: number, pointer: SnowPointer | undefined, random = sequence(.5)) => {
  for (let frame = 0; frame < frames; frame++) flakes = stepSnow(flakes, 1 / 30, 1280, 800, random, pointer);
  return flakes;
};
const caneCells = new Set(CANE.flatMap((row, y) => [...row].flatMap((cell, x) => cell === '.' ? [] : [0, 1].flatMap(dx => [0, 1].map(dy => `${x * 2 + dx - 1},${y * 2 + dy - 1}`)))));
/** Whether a flake drawn at `at` (snapped to 2 px as the canvas draws it) covers a pixel of the cursor. */
const onCursor = (cursor: SnowCursor, at: { x: number; y: number }, size: number) => {
  const left = Math.round(at.x / 2) * 2, top = Math.round(at.y / 2) * 2;
  for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) {
    if (cursor === 'cane' ? caneCells.has(`${x},${y}`) : (() => { const across = outlineAcross(SNOW.cursors[cursor].outline, y + .5, y + .5); return across && x + .5 > across.from && x + .5 < across.to; })()) return true;
  }
  return false;
};

test('the candy cane outline holds every drawn cell of the cane', () => {
  for (const cell of caneCells) {
    const [x, y] = cell.split(',').map(Number);
    for (const [cornerX, cornerY] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]]) {
      const across = outlineAcross(SNOW.cursors.cane.outline, cornerY, cornerY);
      assert.ok(across && cornerX >= across.from - 1e-9 && cornerX <= across.to + 1e-9, `corner ${cornerX},${cornerY}`);
    }
  }
});

test('a flake falling onto the pointer goes around the cursor that shows: never drawn on it, always falling, sliding and never lifted', () => {
  for (const cursor of ['hand', 'arrow', 'cane'] as const) for (let offset = -16; offset <= 40; offset++) {
    const pointer = { x: 400, y: 300, resting: false, cursor };
    let flake: Flake = { ...falling(400 + offset, 240), phase: offset };
    for (let frame = 0; frame < 150; frame++) {
      const [next] = stepSnow([flake], 1 / 30, 1280, 800, sequence(.5), pointer);
      assert.ok(next.y > flake.y, 'it keeps falling');
      assert.ok(Math.abs(next.x - flake.x) <= (SNOW.clearance.push + SNOW.drift) / 30 + 1e-9, 'it slides, it does not jump');
      flake = next;
      assert.ok(!onCursor(cursor, { x: flake.x - 400, y: flake.y - 300 }, flake.size), `${cursor}, from ${offset}: drawn on the cursor at ${flake.x - 400}, ${flake.y - 300}`);
    }
    assert.ok(flake.y > 330, 'and fell on past it');
  }
});

test('a flake goes around the arrow on the side it came from', () => {
  const pointer = { x: 400, y: 300, resting: false };
  const [left] = run([{ ...falling(397, 280), phase: Math.PI }], 90, pointer), [right] = run([{ ...falling(405, 280), phase: 0 }], 90, pointer);
  assert.ok(left.x + left.size <= 400, `left: ${left.x}`);
  assert.ok(right.x >= 400 + 8, `right: ${right.x}`);
});

test('only the cursor is in the way: a flake a little beside it falls as without a pointer', () => {
  for (const [cursor, beside] of [['hand', 10], ['arrow', 14], ['cane', 34]] as const) {
    const far = { ...falling(400 + beside, 250), phase: 0 };
    assert.deepEqual(run([far], 90, { x: 400, y: 300, resting: false, cursor }), run([far], 90, undefined));
  }
});

test('a flake on the cursor when it arrives slides off over a few frames, not in one jump', () => {
  const pointer = { x: 400, y: 300, resting: false }, start = falling(402, 306);
  const [first] = stepSnow([start], 1 / 30, 1280, 800, sequence(.5), pointer);
  assert.ok(Math.abs(first.x - start.x) <= (SNOW.clearance.push + SNOW.drift) / 30 + 1e-9 && first.x !== start.x);
  assert.ok(first.y > start.y);
});

test('at the right edge of the window a flake goes around the cursor on the inner side, not across the edge', () => {
  const pointer = { x: 1192, y: 300, resting: false };
  let flake: Flake = { ...falling(1197, 285), phase: Math.PI };
  for (let frame = 0; frame < 120; frame++) {
    const [next] = stepSnow([flake], 1 / 30, 1200, 800, sequence(.5), pointer);
    assert.ok(Math.abs(flakeOnScreen(next, { x: 0, y: 0 }, 1200, 800).x - flakeOnScreen(flake, { x: 0, y: 0 }, 1200, 800).x) < 10, 'no jump to the other side');
    flake = next;
  }
  assert.ok(flake.x < 1192, `went round on the left: ${flake.x}`);
});

test('the pointer counts as resting once it stayed within a few pixels for the rest delay; tremor does not reset it', () => {
  let rest = pointerRest(undefined, { x: 400, y: 300 }, 1000);
  assert.deepEqual(snowPointer(rest, 1000 + SNOW.pile.restDelay * 1000 - 1), { x: 400, y: 300, resting: false, cursor: 'arrow' });
  rest = pointerRest(rest, { x: 402, y: 299 }, 1200);
  rest = pointerRest(rest, { x: 398, y: 302 }, 1300);
  assert.deepEqual(snowPointer(rest, 1000 + SNOW.pile.restDelay * 1000), { x: 400, y: 300, resting: true, cursor: 'arrow' }, 'a pixel or two of tremor keeps the rest');
  rest = pointerRest(rest, { x: 404, y: 300 }, 1400);
  assert.deepEqual(snowPointer(rest, 1400 + SNOW.pile.restDelay * 1000 - 1), { x: 404, y: 300, resting: false, cursor: 'arrow' }, 'a real move starts it again');
  assert.equal(snowPointer(undefined, 5000), undefined);
  assert.equal(snowPointer(pointerRest(rest, { x: 405, y: 300 }, 5000, 'hand'), 5000)?.cursor, 'hand', 'the cursor changes with the target, the rest does not');
  assert.equal(snowPointer(pointerRest(rest, { x: 405, y: 300 }, 5000, 'hand'), 5000)?.resting, true);
  assert.deepEqual([SNOW.pile.stillWithin, SNOW.pile.restDelay], [3, .6]);
});

test('on a resting pointer small flakes settle into a heap on top of it, up to the cap, and the number of flakes is unchanged', () => {
  const pointer = { x: 400, y: 300, resting: true }, left = 400 + SNOW.cursors.arrow.baseLeft, span = SNOW.pile.base.columns * 2;
  const flakes = Array.from({ length: 40 }, (_, index) => ({ ...falling(left + (index * 7) % (span - 3), 200 - index * 9, index % 3 ? 2 : 4), phase: index * 1.3 }));
  let after = flakes, most = 0;
  for (let frame = 0; frame < 1800; frame++) {
    after = stepSnow(after, 1 / 30, 1280, 800, sequence(401 / 1280), pointer);
    most = Math.max(most, settledFlakes(after).length);
    assert.equal(after.length, flakes.length);
  }
  assert.equal(most, SNOW.pile.cap, 'it grows to the cap and never past it');
  const pile = settledFlakes(after);
  assert.ok(pile.length >= SNOW.pile.cap - 2, 'once the heap is as steep as it gets, a new flake may roll off its side');
  for (const flake of pile) {
    assert.equal(flake.size, 2, 'only small flakes settle, so none overhangs an empty column');
    assert.ok(flake.y + flake.size <= 300 + 1e-9, `on top of the pointer`);
    assert.ok(flake.x >= left - 1e-9 && flake.x + flake.size <= left + span + 1e-9, 'over its top');
  }
  const heights = Array.from({ length: SNOW.pile.base.columns }, (_, column) => {
    const over = pile.filter(flake => Math.round((flake.x - left) / 2) === column);
    return over.length ? Math.round(300 - Math.min(...over.map(flake => flake.y))) : 0;
  });
  assert.ok(heights.filter(Boolean).length >= 3, `a heap, not a column: ${heights}`);
  for (let column = 1; column < heights.length; column++) assert.ok(Math.abs(heights[column] - heights[column - 1]) <= SNOW.pile.steepest + 2, `no cliff: ${heights}`);
  const top = Math.max(...heights), highest = heights.indexOf(top);
  assert.ok(highest > 0 && highest < heights.length - 1, `highest inside, lower at the ends: ${heights}`);
  assert.ok(top <= 8, `a modest heap: ${heights}`);
});

test('a flake landing on top of a stack rolls down its side to the next column', () => {
  const pointer = { x: 400, y: 300, resting: true }, column = 400 + SNOW.cursors.arrow.baseLeft + 4;
  const flakes = run([292, 286, 280].map(y => ({ ...falling(column, y), phase: 2.6 })), 60, pointer);
  assert.ok(flakes.every(flake => flake.settled));
  assert.deepEqual(flakes.map(flake => Math.round(flake.y * 1e6) / 1e6), [298, 296, 298], 'the third one rolled off the two below it');
  assert.ok(Math.abs(flakes[1].x - flakes[0].x) < 1e-9);
  assert.ok(Math.abs(Math.abs(flakes[2].x - flakes[0].x) - 2) < 1e-9);
});

test('a resting pointer catches only what falls close to it: a small flake just above its top is steered to a column of its own, keeping its sway', () => {
  const pointer = { x: 400, y: 300, resting: true }, left = 400 + SNOW.cursors.arrow.baseLeft, { above, beside, steer } = SNOW.pile.catch;
  const near = { ...falling(left - beside + 2, 300 - above + 4), phase: 0 };
  const [steered] = stepSnow([near], 1 / 30, 1280, 800, sequence(.5), pointer), [swaying] = stepSnow([near], 1 / 30, 1280, 800, sequence(.5), undefined);
  assert.ok(Math.abs(steered.x - swaying.x - steer / 30) < 1e-9, 'towards the pile at the steer speed, on top of the sway');
  const alone = (flake: Flake) => assert.deepEqual(stepSnow([flake], 1 / 30, 1280, 800, sequence(.5), pointer), stepSnow([flake], 1 / 30, 1280, 800, sequence(.5), undefined));
  alone({ ...near, y: 300 - above - 10 });
  alone({ ...near, x: left - beside - 10 });
  alone({ ...near, x: left + SNOW.pile.base.columns * 2 + beside + 10 });
  alone({ ...near, size: 4 });
  assert.deepEqual(stepSnow([near], 1 / 30, 1280, 800, sequence(.5), { ...pointer, resting: false }), [swaying], 'only on a resting pointer');
  const columns = [0, 1.2, 2.3, 3.4, 4.5, 5.6].map(phase => {
    let flake: Flake = { ...falling(left - 10, 300 - above), phase };
    for (let frame = 0; frame < 120 && !flake.settled; frame++) [flake] = stepSnow([flake], 1 / 30, 1280, 800, sequence(.5), pointer);
    assert.ok(flake.settled, `phase ${phase} caught`);
    return Math.round((flake.x - left) / 2);
  });
  assert.ok(new Set(columns).size >= 4, `each to a column of its own, not one line: ${columns}`);
});

test('no line of snow towards a resting pointer: 15 s on, the snow above it is no denser than elsewhere', () => {
  let near = 0, away = 0;
  for (let seed = 1; seed <= 20; seed++) {
    let state = seed * 104729;
    const random = () => (state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    let flakes = createSnow(1200, 780, random);
    for (let frame = 0; frame < 450; frame++) flakes = stepSnow(flakes, 1 / 30, 1200, 780, random, { x: 600, y: 600, resting: true });
    const above = flakes.filter(flake => !flake.settled && flake.y < 580);
    near += above.filter(flake => Math.abs(flake.x - 600) <= 4).length;
    away += above.filter(flake => Math.abs(flake.x - 900) <= 4).length;
  }
  assert.ok(near <= away * 1.5 + 2, `${near} flakes in the column above the pointer, ${away} in one 300 px away`);
});

test('a settled flake stays where it is while the pointer rests', () => {
  const pointer = { x: 400, y: 300, resting: true };
  const settled = run([falling(400, 280)], 60, pointer);
  assert.ok(settled[0].settled);
  assert.deepEqual(run(settled, 60, pointer), settled);
});

test('when the pointer moves or leaves, the pile is released and its flakes fall on from where they lay', () => {
  const flakes = run(Array.from({ length: 12 }, (_, index) => falling(400 + (index % 4) * 2 - 2, 200 - index * 8)), 600, { x: 400, y: 300, resting: true });
  assert.ok(settledFlakes(flakes).length > 3);
  for (const pointer of [{ x: 600, y: 500, resting: false }, undefined]) {
    const after = stepSnow(flakes, 1 / 30, 1280, 800, sequence(.5), pointer);
    assert.equal(after.length, flakes.length);
    assert.equal(settledFlakes(after).length, 0);
    for (const [index, flake] of flakes.entries()) if (flake.settled) {
      assert.ok(after[index].y > flake.y && after[index].y - flake.y < 1, 'falling on from its place');
      assert.ok(Math.abs(after[index].x - flake.x) < 1);
    }
  }
});

test('a pile builds only on a resting pointer: a moving one lets flakes pass around it', () => {
  assert.equal(settledFlakes(run([falling(400, 280)], 120, { x: 400, y: 300, resting: false })).length, 0);
});

test('no pile above the top of the window: a pointer at the top edge lets flakes pass', () => {
  assert.equal(settledFlakes(run([falling(400, -2)], 60, { x: 400, y: 1, resting: true })).length, 0);
});

test('the pointer is on the window and the flakes are shifted by a pan: the pile lies on the pointer where the flakes are drawn', () => {
  const shift = { x: 300, y: -50 }, pointer = { x: 400, y: 300, resting: true };
  let flakes: Flake[] = [falling(100, 330)];
  for (let frame = 0; frame < 90; frame++) flakes = stepSnow(flakes, 1 / 30, 1280, 800, sequence(.5), pointer, shift);
  assert.ok(flakes[0].settled);
  assert.equal(flakeOnScreen(flakes[0], shift, 1280, 800).y + flakes[0].size, 300);
});

/** A stand-in for the window: the listeners added, by type, with their options. */
function listeners() {
  const added = new Map<string, { listener: (event: unknown) => void; options: unknown }>(), removed: [string, unknown][] = [];
  const events = {
    addEventListener: (type: string, listener: unknown, options: unknown) => { added.set(type, { listener: listener as (event: unknown) => void, options }); },
    removeEventListener: (type: string, listener: unknown) => { removed.push([type, listener]); },
    dispatchEvent: () => true,
  };
  return { events, added, removed };
}
/** A stand-in for an element under the pointer: its classes and its parent, as the map draws them. */
const element = (classes: string, parentElement: ElementUnderPointer | null = null): ElementUnderPointer => ({ classList: { contains: name => classes.split(' ').includes(name) }, parentElement });
const mapArea = element('map-area', element('live-workspace'));
const flow = element('react-flow', mapArea);
const pane = element('react-flow__pane draggable', flow), panning = element('react-flow__pane draggable dragging', flow);
const linkPath = element('react-flow__edge-path', element('react-flow__edge', element('react-flow__edges', flow)));
const card = element('map-card', element('react-flow__node', element('react-flow__nodes', flow)));
const plotSign = element('plot-sign', element('react-flow__edgelabel-renderer', flow));
const otherFlow = element('react-flow__pane', element('react-flow', element('dashboard')));
const move = (target: unknown, clientX: number, clientY: number, timeStamp: number) => ({ target, clientX, clientY, timeStamp });

test('the cursor the snow meets is the one that shows: the open hand over the ground, grabbing while it pans, the cane there while it shows, the arrow over a link', () => {
  assert.equal(cursorOver(pane, false), 'hand');
  assert.equal(cursorOver(panning, false), 'hand');
  assert.equal(cursorOver(pane, true), 'cane');
  assert.equal(cursorOver(panning, true), 'hand', 'the cane is not drawn while the map pans');
  assert.equal(cursorOver(linkPath, false), 'arrow');
  assert.equal(cursorOver(linkPath, true), 'arrow', 'the cane is not drawn over a link');
  for (const above of [card, plotSign, otherFlow, mapArea, null, undefined, {}, 'pane']) assert.equal(cursorOver(above, true), undefined, 'a card, a sign or anything off the map is above the snow or elsewhere');
});

test('the pointer counts only over the ground and the links: a move there starts a rest in the map’s pixels, a move over a card ends it', () => {
  const { events, added } = listeners(), rest: { current: PointerRest | undefined } = { current: undefined };
  let reads = 0, cane = false;
  followPointer(events, () => { reads++; return { left: 100, top: 50 }; }, rest, () => cane);
  const pointerMoved = added.get('pointermove')!.listener;
  pointerMoved(move(pane, 500.4, 350.6, 1000));
  assert.deepEqual(rest.current, { x: 400, y: 301, since: 1000, cursor: 'hand' });
  pointerMoved(move(linkPath, 501, 351, 1100));
  assert.deepEqual(rest.current, { x: 400, y: 301, since: 1000, cursor: 'arrow' }, 'a small move keeps the rest, onto a link the arrow');
  cane = true;
  pointerMoved(move(pane, 501, 351, 1150));
  assert.equal(rest.current?.cursor, 'cane');
  pointerMoved(move(card, 501, 351, 1200));
  assert.equal(rest.current, undefined, 'over a card, a title or anything above the snow there is no pointer for it');
  pointerMoved({ target: null, clientX: 0, clientY: 0, timeStamp: 1300 });
  assert.equal(rest.current, undefined);
  assert.equal(reads, 1, 'the map’s place is read when the pointer comes onto the ground, not on every move');
  pointerMoved(move(pane, 600, 400, 1400));
  assert.deepEqual(rest.current, { x: 500, y: 350, since: 1400, cursor: 'cane' });
  assert.equal(reads, 2, 'and again when it comes back from elsewhere');
});

test('the pointer leaving the window ends the rest; moving between elements does not', () => {
  const { events, added } = listeners(), rest: { current: PointerRest | undefined } = { current: undefined };
  followPointer(events, () => ({ left: 0, top: 0 }), rest);
  added.get('pointermove')!.listener(move(pane, 10, 10, 0));
  added.get('pointerout')!.listener({ relatedTarget: {} });
  assert.deepEqual(rest.current, { x: 10, y: 10, since: 0, cursor: 'hand' });
  added.get('pointerout')!.listener({ relatedTarget: null });
  assert.equal(rest.current, undefined);
});

test('the snow adds two passive window listeners and removes the same two with it', () => {
  const { events, added, removed } = listeners();
  const unfollow = followPointer(events, () => ({ left: 0, top: 0 }), { current: undefined });
  assert.deepEqual([...added.keys()], ['pointermove', 'pointerout']);
  for (const { options } of added.values()) assert.deepEqual(options, { passive: true });
  unfollow();
  assert.deepEqual(removed, [...added].map(([type, { listener }]) => [type, listener]));
});

test('a pan lets the pile fall on from where it lay on the window; the falling flakes go with the ground', () => {
  const lying = { ...falling(100, 200), settled: true as const }, other = falling(300, 300);
  const [freed, still] = releaseOnPan([lying, other], { x: 0, y: 0 }, { x: 40, y: -30 });
  assert.equal(freed.settled, undefined);
  assert.deepEqual(flakeOnScreen(freed, { x: 40, y: -30 }, 1280, 800), flakeOnScreen(lying, { x: 0, y: 0 }, 1280, 800));
  assert.equal(still, other);
});

test('after a pan the still pointer is still in the way, and its rest starts again', () => {
  const rest = { x: 400, y: 300, since: 1000, cursor: 'hand' as const };
  assert.deepEqual(restAfterPan(rest, 5000), { ...rest, since: 5000 });
  assert.equal(snowPointer(restAfterPan(rest, 5000), 5000)?.resting, false, 'the pile is let go');
  assert.equal(restAfterPan(undefined, 5000), undefined);
});

test('the layer follows the pointer only while the snow moves, and a pan restarts the rest and lets the pile go', () => {
  const layer = readFileSync(join(import.meta.dirname, 'snowfall.tsx'), 'utf8');
  assert.match(layer, /if \(still\) \{ draw\(stillSnow\(flakes\)\); return [^\n]*\n(?:(?!followPointer)[^])*followPointer\(window/, 'under reduced motion it returns before following the pointer');
  assert.match(layer, /if \(panned === shift\.current\) return;\s*releasePile\.current\?\.\(shift\.current, panned\);\s*rest\.current = restAfterPan\(rest\.current, performance\.now\(\)\);/, 'a pan releases the pile and restarts the rest');
  assert.match(layer, /cancelAnimationFrame\(frame\); unfollow\(\);/, 'the listeners go with the snow');
});

test('a pointer without a place on the window is no pointer, and time never runs backwards for the snow', () => {
  assert.equal(snowPointer({ x: Number.NaN, y: 300, since: 0, cursor: 'arrow' }, 1000), undefined);
  assert.equal(snowPointer({ x: 400, y: Infinity, since: 0, cursor: 'arrow' }, 1000), undefined);
  const flake = falling(400, 290);
  assert.deepEqual(stepSnow([flake], -.05, 1280, 800, sequence(.5), { x: 400, y: 300, resting: false }), [{ ...flake }]);
});

test('the pile lies where it is seen: on top of the open hand, on the tip of the arrow and the cane', () => {
  for (const [cursor, top] of [['hand', 292], ['arrow', 300], ['cane', 299]] as const) {
    const [flake] = run([{ ...falling(400, 240), phase: 2.6 }], 150, { x: 400, y: 300, resting: true, cursor });
    assert.ok(flake.settled, cursor);
    assert.ok(Math.abs(flake.y + flake.size - top) < 1e-9, `${cursor}: ${flake.y + flake.size}`);
  }
});
