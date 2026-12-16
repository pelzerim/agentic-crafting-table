import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldKeysViewport, keyStopsHeldKeys, MAP_PAN_KEY_SPEED, MapHeldKeys, mapHeldKey, mapPanVelocity, mapZoomRate } from './map-held-keys.ts';

const key = (code: string, flags: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; isComposing: boolean; defaultPrevented: boolean }> = {}) =>
  ({ key: code.startsWith('Key') ? code.slice(3).toLowerCase() : '', code, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, defaultPrevented: false, ...flags });
const close = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-9 && Math.abs(actual.y - expected.y) < 1e-9, `${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`);
};

test('W, A, S and D are matched by their place on the keyboard', () => {
  assert.equal(mapHeldKey(key('KeyW')), 'map.panUp');
  assert.equal(mapHeldKey(key('KeyA')), 'map.panLeft');
  assert.equal(mapHeldKey(key('KeyS')), 'map.panDown');
  assert.equal(mapHeldKey(key('KeyD')), 'map.panRight');
  assert.equal(mapHeldKey(key('KeyR')), undefined);
  assert.equal(mapHeldKey(key('ArrowUp')), undefined, 'the arrow keys do not pan');
});

test('Q and E are matched by their place on the keyboard, with the same rules as the pan keys', () => {
  assert.equal(mapHeldKey(key('KeyQ')), 'map.zoomInHeld');
  assert.equal(mapHeldKey(key('KeyE')), 'map.zoomOutHeld');
  assert.equal(mapHeldKey(key('KeyQ', { key: 'Q', shiftKey: true })), 'map.zoomInHeld');
  for (const flag of ['metaKey', 'ctrlKey', 'altKey', 'isComposing', 'defaultPrevented'] as const) {
    assert.equal(mapHeldKey(key('KeyQ', { [flag]: true })), undefined, flag);
    assert.equal(mapHeldKey(key('KeyE', { [flag]: true })), undefined, flag);
  }
  assert.equal(mapHeldKey(key('KeyE', { key: ',' })), undefined, 'a one-press workspace key the layout types there wins');
  assert.equal(keyStopsHeldKeys(key('KeyQ')), false); assert.equal(keyStopsHeldKeys(key('KeyE', { key: 'E', shiftKey: true })), false);
});

test('Q doubles the zoom a second and E halves it, Shift three times as fast, both together cancel, the pan keys do not zoom', () => {
  assert.equal(mapZoomRate(new Set(['map.zoomInHeld']), false), 1);
  assert.equal(mapZoomRate(new Set(['map.zoomOutHeld']), false), -1);
  assert.equal(mapZoomRate(new Set(['map.zoomInHeld']), true), 3);
  assert.equal(mapZoomRate(new Set(['map.zoomOutHeld']), true), -3);
  assert.equal(mapZoomRate(new Set(['map.zoomInHeld', 'map.zoomOutHeld']), true), 0);
  assert.equal(mapZoomRate(new Set(['map.panUp', 'map.panLeft']), false), 0);
  close(mapPanVelocity(new Set(['map.zoomInHeld']), false), { x: 0, y: 0 });
  close(mapPanVelocity(new Set(['map.zoomInHeld', 'map.panUp']), false), { x: 0, y: MAP_PAN_KEY_SPEED });
});

test('a held Q zooms in by a factor of two over one second of frames, and Shift by eight', () => {
  const zooms: number[] = [], keys = new MapHeldKeys(by => zooms.push(by.zoom));
  keys.press('map.zoomInHeld', false);
  for (let time = 0; time <= 1000; time += 10) keys.advance(time, 1);
  keys.release('map.zoomInHeld', false);
  assert.ok(Math.abs(zooms.reduce((product, zoom) => product * zoom, 1) - 2) < 1e-9);
  zooms.length = 0;
  keys.press('map.zoomOutHeld', true);
  for (let time = 2000; time <= 3000; time += 10) keys.advance(time, 1);
  keys.release('map.zoomOutHeld', true);
  assert.ok(Math.abs(zooms.reduce((product, zoom) => product * zoom, 1) - 1 / 8) < 1e-9);
  zooms.length = 0;
  keys.press('map.zoomInHeld', false); keys.advance(4000, 1); keys.advance(6000, 1);
  assert.ok(Math.abs(zooms[0]! - 2 ** .05) < 1e-9, 'a stalled frame zooms at most one short step');
});

test('W and Q held move and zoom the map in the same frame, through one move', () => {
  const moves: { x: number; y: number; zoom: number }[] = [], keys = new MapHeldKeys(by => moves.push(by));
  keys.press('map.panUp', false); keys.press('map.zoomInHeld', false);
  keys.advance(0, 1); keys.advance(10, 1);
  assert.equal(moves.length, 1);
  close(moves[0]!, { x: 0, y: MAP_PAN_KEY_SPEED * .01 });
  assert.ok(Math.abs(moves[0]!.zoom - 2 ** .01) < 1e-9);
  keys.release('map.panUp', false);
  assert.equal(moves.length, 1, 'a release moves nothing');
  keys.advance(20, 1);
  close(moves[1]!, { x: 0, y: 0 }); assert.ok(moves[1]!.zoom > 1, 'Q still held keeps zooming');
});

test('a pan key alone moves with a zoom factor of one', () => {
  const moves: { x: number; y: number; zoom: number }[] = [], keys = new MapHeldKeys(by => moves.push(by));
  keys.press('map.panLeft', false); keys.advance(0, 1); keys.advance(16, 1);
  assert.equal(moves[0]!.zoom, 1);
});

test('a key step zooms around the centre of the view: the world point there stays put', () => {
  const before = { x: -120, y: 40, zoom: .8 }, centre = { x: 500, y: 350 }, limits = { min: .2, max: 1.35 };
  const after = heldKeysViewport(before, { x: 0, y: 0, zoom: 1.25 }, centre, limits)!;
  assert.ok(Math.abs(after.zoom - 1) < 1e-9);
  const world = (view: typeof before) => ({ x: (centre.x - view.x) / view.zoom, y: (centre.y - view.y) / view.zoom });
  close(world(after), world(before));
  const moved = heldKeysViewport(before, { x: 30, y: -10, zoom: 1 }, centre, limits)!;
  assert.deepEqual(moved, { x: -90, y: 30, zoom: .8 });
  const both = heldKeysViewport(before, { x: 30, y: -10, zoom: 2 }, centre, limits)!;
  assert.ok(Math.abs(both.zoom - 1.35) < 1e-9, 'the zoom stops at the largest level');
  close(world(both), world({ x: -90, y: 30, zoom: .8 }));
});

test('at a zoom limit a key step moves nothing', () => {
  const centre = { x: 500, y: 350 }, limits = { min: .2, max: 1.35 };
  assert.equal(heldKeysViewport({ x: 10, y: 20, zoom: 1.35 }, { x: 0, y: 0, zoom: 1.1 }, centre, limits), undefined);
  assert.equal(heldKeysViewport({ x: 10, y: 20, zoom: .2 }, { x: 0, y: 0, zoom: .9 }, centre, limits), undefined);
  assert.deepEqual(heldKeysViewport({ x: 10, y: 20, zoom: .2 }, { x: 5, y: 0, zoom: .9 }, centre, limits), { x: 15, y: 20, zoom: .2 }, 'a pan key held beside it still pans');
});

test('a pan key is ignored with Command, Control or Alt held, while composing and once consumed; Shift still pans', () => {
  for (const flag of ['metaKey', 'ctrlKey', 'altKey', 'isComposing', 'defaultPrevented'] as const) assert.equal(mapHeldKey(key('KeyS', { [flag]: true })), undefined, flag);
  assert.equal(mapHeldKey(key('KeyS', { shiftKey: true })), 'map.panDown');
});

test('a one-press workspace key wins where the layout puts it on W, A, S or D, as Dvorak puts , (Settings) on W', () => {
  assert.equal(mapHeldKey(key('KeyW', { key: ',' })), undefined);
  assert.equal(mapHeldKey(key('KeyW', { key: ',', repeat: true })), undefined, 'its repeats do not pan either');
  assert.equal(mapHeldKey(key('KeyW', { key: 'w' })), 'map.panUp');
  assert.equal(mapHeldKey(key('KeyW', { key: 'W', shiftKey: true })), 'map.panUp');
  assert.equal(mapHeldKey(key('KeyS', { key: 'o' })), 'map.panDown', 'a letter that is no workspace key still pans');
});

test('each key moves the view the way it names: W shows what is above, D what is right', () => {
  close(mapPanVelocity(new Set(['map.panUp']), false), { x: 0, y: MAP_PAN_KEY_SPEED });
  close(mapPanVelocity(new Set(['map.panDown']), false), { x: 0, y: -MAP_PAN_KEY_SPEED });
  close(mapPanVelocity(new Set(['map.panLeft']), false), { x: MAP_PAN_KEY_SPEED, y: 0 });
  close(mapPanVelocity(new Set(['map.panRight']), false), { x: -MAP_PAN_KEY_SPEED, y: 0 });
});

test('two keys move diagonally at the same speed, opposite keys cancel, Shift moves three times as fast', () => {
  const diagonal = mapPanVelocity(new Set(['map.panUp', 'map.panRight']), false);
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - MAP_PAN_KEY_SPEED) < 1e-9);
  assert.ok(diagonal.x < 0 && diagonal.y > 0);
  close(mapPanVelocity(new Set(['map.panUp', 'map.panDown']), false), { x: 0, y: 0 });
  close(mapPanVelocity(new Set(['map.panLeft', 'map.panRight', 'map.panUp']), false), { x: 0, y: MAP_PAN_KEY_SPEED });
  close(mapPanVelocity(new Set(['map.panLeft']), true), { x: 3 * MAP_PAN_KEY_SPEED, y: 0 });
  close(mapPanVelocity(new Set(), true), { x: 0, y: 0 });
});

const frameSeconds = 1 / 60;
/** The moves of `seconds` of steady frames after the first, which only records the time. */
const steadyFrames = (keys: MapHeldKeys, from: number, seconds: number, devicePixel: number) => {
  for (let frame = 0; frame <= Math.round(seconds / frameSeconds); frame++) keys.advance(from + frame * frameSeconds * 1000, devicePixel);
};
const sum = (moves: { x: number; y: number }[]) => moves.reduce((total, by) => ({ x: total.x + by.x, y: total.y + by.y }), { x: 0, y: 0 });
const wholeDevicePixels = (value: number, devicePixel: number) => Math.abs(value / devicePixel - Math.round(value / devicePixel)) < 1e-9;

test('key events alone never move the map: only frames do', () => {
  const moves: { x: number; y: number }[] = [];
  let settles = 0;
  const pan = new MapHeldKeys(by => moves.push(by), () => { settles++; });
  pan.press('map.panUp', false); pan.press('map.panLeft', false); pan.shift(true);
  pan.press('map.panUp', true, true); pan.release('map.panLeft', true); pan.shift(false); pan.release('map.panUp', false);
  assert.equal(moves.length, 0); assert.equal(settles, 0);
  pan.press('map.panUp', false); pan.advance(100, 1);
  assert.equal(moves.length, 0, 'the first frame records the time and moves nothing');
  pan.press('map.panUp', false, true); pan.shift(false);
  assert.equal(moves.length, 0);
});

test('a repeat of a held key between two frames does not change what the next frame moves', () => {
  const plain: { x: number; y: number }[] = [], repeated: { x: number; y: number }[] = [];
  const one = new MapHeldKeys(by => plain.push(by)), other = new MapHeldKeys(by => repeated.push(by));
  for (const keys of [one, other]) { keys.press('map.panRight', false); keys.advance(0, .5); keys.advance(16, .5); }
  other.press('map.panRight', false, true); other.press('map.panRight', false, true);
  one.advance(33, .5); other.advance(33, .5);
  assert.deepEqual(repeated, plain);
});

test('with steady frames every step is whole device pixels, steps differ by at most one, and a second moves the full speed', () => {
  const devicePixel = .5;
  for (const [held, fast] of [[['map.panUp'], false], [['map.panLeft'], true], [['map.panUp', 'map.panRight'], false], [['map.panDown', 'map.panLeft'], true]] as const) {
    const moves: { x: number; y: number; zoom: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
    for (const id of held) pan.press(id, fast);
    steadyFrames(pan, 1000, 1, devicePixel);
    assert.equal(moves.length, 60, held.join());
    for (const by of moves) assert.ok(wholeDevicePixels(by.x, devicePixel) && wholeDevicePixels(by.y, devicePixel) && by.zoom === 1, JSON.stringify(by));
    for (let index = 1; index < moves.length; index++) {
      assert.ok(Math.abs(moves[index]!.x - moves[index - 1]!.x) <= devicePixel + 1e-9, held.join());
      assert.ok(Math.abs(moves[index]!.y - moves[index - 1]!.y) <= devicePixel + 1e-9, held.join());
    }
    const velocity = mapPanVelocity(new Set(held), fast), total = sum(moves);
    assert.ok(Math.abs(total.x - velocity.x) <= devicePixel && Math.abs(total.y - velocity.y) <= devicePixel, `${held.join()}: ${JSON.stringify(total)}`);
  }
});

test('a held key keeps moving with the frames it is held for, and releasing it stops at once', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panUp', false);
  pan.advance(1000, 1); pan.advance(1016, 1); pan.advance(1032, 1);
  pan.release('map.panUp', false);
  pan.advance(1100, 1);
  assert.equal(moves.length, 2);
  assert.ok(Math.abs(sum(moves).y - MAP_PAN_KEY_SPEED * .032) <= 1); assert.equal(sum(moves).x, 0);
  assert.equal(pan.moving, false);
});

test('what a frame leaves over is carried into the next, and not past a stop', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panUp', false);
  steadyFrames(pan, 0, 2 * frameSeconds, 1);
  assert.deepEqual(moves.map(by => by.y), [13, 14], '13.33 and 26.67 in all');
  pan.stop(); moves.length = 0;
  pan.press('map.panUp', false);
  steadyFrames(pan, 5000, 2 * frameSeconds, 1);
  assert.deepEqual(moves.map(by => by.y), [13, 14], 'a new hold starts without the old remainder');
  pan.release('map.panUp', false); moves.length = 0;
  pan.press('map.panUp', false); pan.advance(9000, 1); pan.advance(9000 + frameSeconds * 1000, 1);
  assert.deepEqual(moves.map(by => by.y), [13], 'a release drops it too');
});

test('a frame time earlier than the last one moves nothing and does not make the next frame move further', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panLeft', false);
  pan.advance(0, 1); pan.advance(20, 1);
  pan.advance(10, 1);
  assert.equal(moves.length, 1);
  pan.advance(40, 1);
  assert.deepEqual(moves.map(by => by.x), [16, 16]);
});

test('a long pause between frames moves at most one short step, so a stall does not jump the map', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panRight', false); pan.advance(0, 1); pan.advance(2000, 1);
  assert.equal(moves.length, 1);
  assert.equal(moves[0]!.x, -MAP_PAN_KEY_SPEED * .05);
});

test('while a zoom key is held the translation is not snapped, and takes what the pan left over', () => {
  const moves: { x: number; y: number; zoom: number }[] = [], keys = new MapHeldKeys(by => moves.push(by));
  keys.press('map.panUp', false);
  keys.advance(0, 1); keys.advance(frameSeconds * 1000, 1);
  keys.press('map.zoomInHeld', false);
  keys.advance(2 * frameSeconds * 1000, 1); keys.advance(3 * frameSeconds * 1000, 1);
  assert.equal(moves[0]!.y, 13);
  assert.ok(Math.abs(moves[1]!.y - (MAP_PAN_KEY_SPEED * frameSeconds + 1 / 3)) < 1e-9, String(moves[1]!.y));
  assert.ok(Math.abs(moves[2]!.y - MAP_PAN_KEY_SPEED * frameSeconds) < 1e-9, String(moves[2]!.y));
  keys.release('map.zoomInHeld', false);
  keys.advance(4 * frameSeconds * 1000, 1);
  assert.equal(moves[3]!.y, 13, 'snapped again once the zoom key is released');
});

test('Shift pressed during a hold speeds up from the next frame on', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panLeft', false); pan.advance(0, 1); pan.advance(10, 1);
  pan.shift(true); pan.advance(20, 1);
  assert.deepEqual(moves.map(by => by.x), [MAP_PAN_KEY_SPEED * .01, 3 * MAP_PAN_KEY_SPEED * .01]);
});

test('any other key stops the movement, as Enter starting a sled drive or Command starting ⌘S; Shift and the pan keys do not', () => {
  for (const pressed of [{ key: 'Enter', code: 'Enter' }, { key: 'Meta', code: 'MetaLeft' }, { key: 'Escape', code: 'Escape' }, { key: 'ArrowUp', code: 'ArrowUp' }, { key: 's', code: 'KeyS', metaKey: true }]) assert.equal(keyStopsHeldKeys(key(pressed.code, pressed)), true, pressed.key);
  for (const pressed of [{ key: 'Shift', code: 'ShiftLeft' }, { key: 'w', code: 'KeyW' }, { key: 'D', code: 'KeyD', shiftKey: true }]) assert.equal(keyStopsHeldKeys(key(pressed.code, pressed)), false, pressed.key);
});

test('a held key does not keep panning once a sled drive starts', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panUp', false); pan.advance(0, 1); pan.advance(16, 1);
  pan.stop();
  pan.advance(32, 1); pan.advance(48, 1);
  pan.release('map.panUp', false);
  assert.equal(moves.length, 1);
  assert.equal(pan.moving, false);
});

test('after a stop, the repeats of a key still held start nothing; the key has to be pressed again', () => {
  const moves: { x: number; y: number }[] = [], pan = new MapHeldKeys(by => moves.push(by));
  pan.press('map.panRight', false); pan.advance(0, 1); pan.advance(16, 1);
  pan.stop();
  pan.press('map.panRight', false, true); pan.advance(64, 1); pan.advance(80, 1);
  assert.equal(moves.length, 1); assert.equal(pan.moving, false);
  pan.press('map.panRight', false); pan.advance(100, 1); pan.press('map.panRight', false, true); pan.advance(116, 1); pan.advance(132, 1);
  assert.equal(moves.length, 3, 'a fresh press moves, and its own repeats keep it held');
});

test('a held key settles once when it ends, after every frame moved: released or stopped, and not when nothing moved', () => {
  const moves: { x: number; y: number }[] = [];
  let settles = 0;
  const pan = new MapHeldKeys(by => moves.push(by), () => { settles++; });
  pan.press('map.panUp', false);
  for (let time = 0; time <= 1600; time += 16) pan.advance(time, 1);
  pan.press('map.panLeft', false); pan.release('map.panUp', false);
  assert.equal(settles, 0, 'a key still held keeps it moving');
  pan.advance(1616, 1);
  pan.release('map.panLeft', false);
  assert.equal(settles, 1); assert.ok(moves.length > 100);
  pan.press('map.panDown', false); pan.advance(2000, 1); pan.advance(2016, 1); pan.stop(); pan.stop();
  assert.equal(settles, 2, 'a stop settles too, once');
  pan.stop(); pan.press('map.panDown', false, true); pan.stop();
  pan.press('map.panDown', false); pan.advance(3000, 1); pan.release('map.panDown', false);
  assert.equal(settles, 2, 'nothing moved, nothing to settle');
});
