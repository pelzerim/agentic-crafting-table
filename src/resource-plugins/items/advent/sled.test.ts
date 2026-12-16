import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRIVE_KEYS, OFF_MAP_FOCUS, SLED_HEIGHT, SLED_WIDTH, keepInView, runnerDots, sledGrid, sledKey, steer, validSledData } from './sled.ts';

const tokens = readFileSync(join(import.meta.dirname, '../../../../apps/desktop/renderer/tokens.css'), 'utf8');
const still = { x: 100, y: 100, facing: 'right' as const, moved: 0 };

test('the sled is Santa in a red sled behind one reindeer, 31×11 pixels (62×22 at 100 %), two leg frames, both ways', () => {
  assert.deepEqual([SLED_WIDTH, SLED_HEIGHT], [31, 11]);
  const right = sledGrid(0, 'right'), left = sledGrid(0, 'left'), stride = sledGrid(1, 'right');
  assert.deepEqual([right.width, right.height], [31, 11]);
  for (let y = 0; y < 11; y++) for (let x = 0; x < 31; x++) assert.equal(left.get(x, y), right.get(30 - x, y), 'facing left is the mirror');
  assert.notDeepEqual(stride.paths(), right.paths(), 'the legs alternate');
  const tones = new Set<string>(right.paths().map(path => path.token));
  for (const token of ['--act-advent-red', '--act-advent-sled', '--act-advent-runner', '--act-advent-deer', '--act-advent-antler', '--act-advent-skin']) assert.ok(tones.has(token), token);
  for (const token of tones) assert.ok(tokens.includes(`${token}:`), token);
});

test('arrow keys and W A S D steer at 110 map pixels a second, the same speed on a diagonal', () => {
  assert.deepEqual(['ArrowUp', 'KeyW', 'ArrowLeft', 'KeyA', 'ArrowDown', 'KeyS', 'ArrowRight', 'KeyD'].map(code => DRIVE_KEYS[code]), ['up', 'up', 'left', 'left', 'down', 'down', 'right', 'right']);
  assert.deepEqual(steer(still, new Set(['right']), 1).sled, { x: 210, y: 100, facing: 'right', moved: 0 });
  const diagonal = steer(still, new Set(['left', 'down']), 1).sled;
  assert.equal(Math.round(Math.hypot(diagonal.x - 100, diagonal.y - 100)), 110);
  assert.equal(diagonal.facing, 'left', 'it faces the way it last moved sideways');
  assert.equal(steer({ ...still, facing: 'left' }, new Set(['up']), .5).sled.facing, 'left', 'up and down keep the facing');
  assert.deepEqual(steer(still, new Set(['left', 'right']), 1).sled, still, 'opposite keys cancel');
  assert.deepEqual(steer(still, new Set(), 1), { sled: still, trail: 0 });
});

test('the runners leave two dots every 10 map pixels, at the back of the runners', () => {
  const first = steer(still, new Set(['right']), .05);
  assert.equal(first.trail, 0);
  assert.ok(Math.abs(first.sled.moved - 5.5) < 1e-9);
  const second = steer(first.sled, new Set(['right']), .1);
  assert.equal(second.trail, 1);
  assert.ok(second.sled.moved < 10);
  assert.deepEqual(runnerDots({ x: 100, y: 100, facing: 'right' }), [{ x: 71, y: 109 }, { x: 71, y: 105 }]);
  assert.deepEqual(runnerDots({ x: 100, y: 100, facing: 'left' }), [{ x: 127, y: 109 }, { x: 127, y: 105 }]);
});

test('the map pans to keep the sled 40 px inside the view', () => {
  const view = { width: 800, height: 600 };
  assert.deepEqual(keepInView({ left: 300, top: 300, width: 62, height: 22 }, view), { x: 0, y: 0 });
  assert.deepEqual(keepInView({ left: 10, top: 300, width: 62, height: 22 }, view), { x: 30, y: 0 });
  assert.deepEqual(keepInView({ left: 760, top: 570, width: 62, height: 22 }, view), { x: -62, y: -32 });
});

test('a sled keeps the way it faces; anything else in its data is accepted', () => {
  assert.equal(validSledData({}), true);
  assert.equal(validSledData({ facing: 'left' }), true);
  assert.equal(validSledData({ facing: 'up' }), false);
  assert.equal(validSledData({ facing: 'right', bells: 3 }), true);
});

test('the parked sled\'s Drive button is bare: the workspace\'s legacy button chrome never paints a box over the sled', () => {
  const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8');
  assert.match(css, /\.live-workspace \.advent-sled-drive,\s*\.live-workspace \.advent-sled-drive:hover \{[^}]*background: none;[^}]*border-radius: 0;/);
});

test('while driving, the arrows and W A S D steer and Escape parks, only with focus on the map and no modifier held', () => {
  const key = (code: string, extra: Partial<Parameters<typeof sledKey>[0]> = {}) => sledKey({ key: code === 'Escape' ? 'Escape' : code, code, metaKey: false, ctrlKey: false, altKey: false, ...extra }, false);
  assert.deepEqual(['ArrowUp', 'KeyW', 'ArrowLeft', 'KeyA', 'ArrowDown', 'KeyS', 'ArrowRight', 'KeyD'].map(code => key(code)), ['up', 'up', 'left', 'left', 'down', 'down', 'right', 'right']);
  assert.equal(key('Escape'), 'park');
  assert.equal(key('KeyK', { metaKey: true }), undefined, '⌘K reaches the app');
  assert.equal(key('KeyW', { ctrlKey: true }), undefined);
  assert.equal(key('KeyW', { altKey: true }), undefined);
  assert.equal(key('KeyF'), undefined);
  assert.equal(key('Enter'), undefined);
  const typing = { key: 'd', code: 'KeyD', metaKey: false, ctrlKey: false, altKey: false };
  assert.equal(sledKey(typing, true), undefined, 'a key typed in a text field, menu, dialog or terminal is left to it');
  assert.equal(sledKey({ ...typing, key: 'Escape', code: 'Escape' }, true), undefined);
});

test('while driving, the sled withholds Q and E from the map, so they do not zoom, under the same conditions as its steering keys', () => {
  const key = (code: string, extra: Partial<Parameters<typeof sledKey>[0]> = {}, offMap = false) => sledKey({ key: code.slice(3).toLowerCase(), code, metaKey: false, ctrlKey: false, altKey: false, ...extra }, offMap);
  assert.equal(key('KeyQ'), 'withhold');
  assert.equal(key('KeyE'), 'withhold');
  assert.equal(key('KeyQ', { key: 'Q' }), 'withhold', 'also with Shift');
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey'] as const) {
    assert.equal(key('KeyQ', { [modifier]: true }), undefined, `${modifier}: ⌘Q and ⌘E keep their meaning`);
    assert.equal(key('KeyE', { [modifier]: true }), undefined, modifier);
  }
  assert.equal(key('KeyQ', {}, true), undefined, 'a Q typed in a text field is left to it');
  assert.equal(key('KeyE', {}, true), undefined);
});

test('focus on a text field, menu, dialog, list or terminal is off the map', () => {
  for (const selector of ['input', 'textarea', 'select', '[contenteditable]', '[role="dialog"]', '[role="menu"]', '[role="listbox"]', '.terminal-host']) assert.ok(OFF_MAP_FOCUS.includes(selector), selector);
  assert.ok(OFF_MAP_FOCUS.includes(':not([contenteditable="false"])'));
});
