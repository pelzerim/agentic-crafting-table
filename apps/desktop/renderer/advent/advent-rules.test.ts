import test from 'node:test';
import assert from 'node:assert/strict';
import { presentLid, doorsOpenedWith, giftHiddenItems, giftMayDraw, giftReminderArt, giftStart, offeredItemTypes, reducedMotionStore, onPlainMap, backgroundWritesAllowed, drawnIds, drawnPlots } from './advent-rules.ts';

const shown = { inEffect: true, layer: 'map' as const, itemOpen: false, hidden: false };

test('a gift draws only in effect, on the map, while the window shows and no item is open, unless it shows while one is (G3, G4)', () => {
  assert.equal(giftMayDraw(shown), true);
  assert.equal(giftMayDraw({ ...shown, inEffect: false }), false);
  assert.equal(giftMayDraw({ ...shown, layer: 'below' }), false);
  assert.equal(giftMayDraw({ ...shown, hidden: true }), false);
  assert.equal(giftMayDraw({ ...shown, itemOpen: true }), false);
  assert.equal(giftMayDraw({ ...shown, itemOpen: true }, { whileItemOpen: true }), true);
  assert.equal(giftMayDraw({ ...shown, itemOpen: true, inEffect: false }, { whileItemOpen: true }), false);
});

test('an activity starts through its module: its own start, else its gift window; without either it has no Start', () => {
  const start = () => {};
  assert.deepEqual(giftStart({ start }), { kind: 'start', start });
  const Body = () => null;
  assert.deepEqual(giftStart({ window: { glyph: 'poem', Body } }), { kind: 'window', window: { glyph: 'poem', Body } });
  assert.equal(giftStart({}), undefined);
  assert.equal(giftStart(undefined), undefined);
});

test('a reminder a gift made is drawn its own way only while that gift is in effect', () => {
  const art = { id: 'advent:cocoa-break', Notice: () => null, Row: () => null };
  const modules = { 'cocoa-break': { reminder: art }, snow: {} };
  assert.equal(giftReminderArt(modules, new Set(['cocoa-break']), 'advent:cocoa-break'), art);
  assert.equal(giftReminderArt(modules, new Set(), 'advent:cocoa-break'), undefined, 'out of effect it is an ordinary reminder');
  assert.equal(giftReminderArt(modules, new Set(['cocoa-break']), 'water'), undefined);
});

test('an Advent item type is offered and its items are drawn only while its gift is in effect; other types never change (G4)', () => {
  const tree: { id: string; advent?: { gift: string } } = { id: 'advent.christmas-tree', advent: { gift: 'christmas-tree-item' } }, note: typeof tree = { id: 'workspace.note' };
  assert.deepEqual(offeredItemTypes([tree, note], new Set()), [note]);
  assert.deepEqual(offeredItemTypes([tree, note], new Set(['christmas-tree-item'])), [tree, note]);
  const nodes = [{ id: 'n1', resourceId: 'r1' }, { id: 'n2', resourceId: 'r2' }, { id: 'project' }, { id: 'lost', resourceId: 'missing' }];
  const resources = [{ id: 'r1', pluginId: tree.id }, { id: 'r2', pluginId: note.id }];
  const types = new Map<string, { advent?: { gift: string } }>([[tree.id, tree], [note.id, note]]);
  assert.deepEqual([...giftHiddenItems(nodes, resources, id => types.get(id), new Set())], ['n1']);
  assert.deepEqual([...giftHiddenItems(nodes, resources, id => types.get(id), new Set(['christmas-tree-item']))], []);
});

test('a door may open other doors with it, which then run their opening steps first', () => {
  assert.deepEqual(doorsOpenedWith('snow', {}), ['snow']);
  assert.deepEqual(doorsOpenedWith('star-and-card', { 'star-and-card': { opensWith: ['christmas-tree-item'] } }), ['christmas-tree-item', 'star-and-card']);
});

test('reduced motion is one query and one listener for the whole app, held only while something reads it (ADVENT-G2, G9)', () => {
  let queries = 0, listeners = 0, matches = false;
  const change = new Set<() => void>();
  const query = () => { queries += 1; return { get matches() { return matches; }, addEventListener: (type: string, listener: () => void) => { assert.equal(type, 'change'); listeners += 1; change.add(listener); }, removeEventListener: (type: string, listener: () => void) => { assert.equal(type, 'change'); listeners -= 1; change.delete(listener); } }; };
  const store = reducedMotionStore(query);
  const heard: string[] = [];
  const stop = [store.subscribe(() => heard.push('a')), store.subscribe(() => heard.push('b'))];
  assert.equal(queries, 1);
  assert.equal(listeners, 1);
  assert.equal(store.read(), false);
  matches = true; change.forEach(listener => listener());
  assert.equal(store.read(), true);
  assert.deepEqual(heard, ['a', 'b']);
  stop.forEach(unsubscribe => unsubscribe());
  assert.equal(listeners, 0);
});

test('the calendar writes in the background and shows the greeting only on the plain map, never while Settings is open (ADVENT-G9)', () => {
  const plain = { layer: 'map' as const, itemOpen: false, hidden: false, settingsOpen: false };
  assert.equal(onPlainMap(plain), true);
  assert.equal(onPlainMap({ ...plain, settingsOpen: true }), false);
  assert.equal(onPlainMap({ ...plain, itemOpen: true }), false);
  assert.equal(onPlainMap({ ...plain, layer: 'below' }), false);
  assert.equal(onPlainMap({ ...plain, hidden: true }), false);
  assert.equal(backgroundWritesAllowed({ settingsOpen: true }), false);
  assert.equal(backgroundWritesAllowed({ settingsOpen: false }), true);
});

test('a hidden Advent item is never a plot member the map shows, so Select items, Leave plot or Send to Undermap never act on it (ADVENT-G4)', () => {
  const plots = [{ id: 'plot', memberIds: ['card', 'tree'] as readonly string[], pinnedMemberIds: ['tree'] as readonly string[] }, { id: 'other', memberIds: ['x'] as readonly string[], pinnedMemberIds: [] as readonly string[] }];
  const shown = drawnPlots(plots, new Set(['tree']));
  assert.deepEqual(shown.map(plot => plot.memberIds), [['card'], ['x']]);
  assert.deepEqual(shown[0].pinnedMemberIds, ['tree'], 'kept in data');
  assert.equal(drawnPlots(plots, new Set())[1], plots[1], 'nothing hidden: the same plots');
  assert.deepEqual(drawnIds(['card', 'tree'], new Set(['tree'])), ['card'], 'nor is it ever part of a selection a bulk action takes');
});

test('the present’s lid follows the calendar sheet: open while it shows, closed otherwise', () => {
  assert.equal(presentLid(true), 'open');
  assert.equal(presentLid(false), 'closed');
});
