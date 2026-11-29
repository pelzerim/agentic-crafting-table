import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, reduceCommands } from '../control.ts';
import type { WorkspaceState } from '../control.ts';
import { createResourcePluginRegistry } from '../../../src/resource-plugins/builtins.ts';
import { TREE_TYPE } from '../../../src/resource-plugins/items/advent/definition.ts';
import { adventItemsPlacedAgain, adventUndrawnTypes } from './undrawn.ts';
import { adventClockFromEnvironment } from './clock.ts';
import { ITEM_GAP, layoutFootprints } from '../../../src/graph/movement.ts';
import { overlaps } from '../../../src/graph/spatial.ts';

const registry = createResourcePluginRegistry(), at = { x: 400, y: 300 };
const seeded = (): WorkspaceState => {
  const state = emptyState();
  state.resources.push({ id: 'tree-r', pluginId: TREE_TYPE, schemaVersion: 1, title: 'Christmas tree', data: { ornaments: [] } });
  state.nodes.push({ id: 'tree', resourceId: 'tree-r', title: 'Christmas tree', position: { ...at } } as WorkspaceState['nodes'][number]);
  state.resources.push({ id: 'note-r', pluginId: 'linear.ticket', schemaVersion: 1, title: 'Ticket', data: { issueId: 'ticket' } });
  state.nodes.push({ id: 'note', resourceId: 'note-r', title: 'Ticket', position: { x: 0, y: 0 } } as WorkspaceState['nodes'][number]);
  return state;
};
const undrawn = { sizes: {}, undrawnTypes: new Set([TREE_TYPE]) };
const node = (state: WorkspaceState, id: string) => state.nodes.find(entry => entry.id === id)!;

test('an Advent item that is not drawn takes no part in moves, placement or Clear overlaps, and is kept as it is (ADVENT-G4)', () => {
  const before = reduceCommands(seeded(), [], 0, registry);
  const moved = reduceCommands(before, [{ type: 'node.move', id: 'note', position: { ...at } }], 0, registry, undrawn);
  assert.deepEqual(node(moved, 'note').position, at, 'dropped where the tree stands');
  assert.deepEqual(node(moved, 'tree'), node(before, 'tree'), 'the tree is neither shoved nor marked');
  const solid = reduceCommands(before, [{ type: 'node.move', id: 'note', position: { ...at } }], 0, registry, { ...undrawn, collisions: 'solid' });
  assert.deepEqual(node(solid, 'note').position, at, 'no invisible wall');
  const repaired = reduceCommands(moved, [{ type: 'layout.repair' }], moved.revision, registry, undrawn);
  assert.deepEqual(node(repaired, 'note').position, at);
  assert.deepEqual(node(repaired, 'tree'), node(before, 'tree'));
  const added = reduceCommands(before, [{ type: 'item.add', id: 'new', resourceId: 'new-r', pluginId: 'linear.ticket', title: 'New', data: { issueId: 'new' }, position: { ...at } }], 0, registry, undrawn);
  assert.deepEqual(node(added, 'new').position, at, 'a new item takes the spot');
  const drawn = reduceCommands(before, [{ type: 'node.move', id: 'note', position: { ...at } }], 0, registry, { sizes: {} });
  assert.notDeepEqual(node(drawn, 'tree').position, at, 'drawn, the tree is shoved like any item');
});

test('the Advent item types not drawn are those whose gift is not in effect: all of them out of season or with the calendar off', () => {
  const advent = { enabled: true, opened: { '2026': ['christmas-tree-item'] }, switchedOff: [] };
  assert.equal(adventUndrawnTypes(advent, new Date(2026, 11, 5, 12)).has(TREE_TYPE), false);
  assert.equal(adventUndrawnTypes(advent, new Date(2026, 11, 5, 12)).has('advent.sled'), true);
  assert.equal(adventUndrawnTypes(advent, new Date(2027, 0, 2, 12)).has(TREE_TYPE), true);
  assert.equal(adventUndrawnTypes({ ...advent, enabled: false }, new Date(2026, 11, 5, 12)).has(TREE_TYPE), true);
  assert.equal(adventUndrawnTypes(advent, undefined).has(TREE_TYPE), true, 'a test run that pinned the calendar off');
  assert.deepEqual([...adventUndrawnTypes(advent, new Date(2026, 11, 5, 12), false)], [], 'not built in: no types at all');
});

test('outside the renderer the calendar’s clock is the real time, or in a test run the pinned day and otherwise none', () => {
  assert.ok(adventClockFromEnvironment({})() instanceof Date);
  assert.deepEqual(adventClockFromEnvironment({ ACT_TEST_DATA_DIR: '/test', ACT_TEST_ADVENT_DATE: '2026-12-03' })(), new Date(2026, 11, 3, 12));
  assert.equal(adventClockFromEnvironment({ ACT_TEST_DATA_DIR: '/test' })(), undefined);
  assert.equal(adventClockFromEnvironment({ ACT_TEST_DATA_DIR: '/test', ACT_TEST_ADVENT_DATE: '2026-02-30' })(), undefined);
});

test('an Advent item drawn again moves itself to the nearest clear spot; the person’s item on that spot stays put', () => {
  const hidden = reduceCommands(seeded(), [{ type: 'node.move', id: 'note', position: { ...at } }], 0, registry, undrawn);
  assert.deepEqual(node(hidden, 'note').position, at, 'next December the two overlap');
  const placed = reduceCommands(hidden, [{ type: 'node.place', id: 'tree' }], hidden.revision, registry, { sizes: {} });
  assert.deepEqual(node(placed, 'note').position, at, 'the person’s item is not moved');
  assert.notDeepEqual(node(placed, 'tree').position, at);
  const boxes = layoutFootprints(placed.nodes, placed.resources, registry);
  assert.equal(overlaps(boxes.find(box => box.id === 'tree')!, boxes.find(box => box.id === 'note')!, ITEM_GAP), false);
  const again = reduceCommands(placed, [{ type: 'node.place', id: 'tree' }], placed.revision, registry, { sizes: {} });
  assert.deepEqual(node(again, 'tree').position, node(placed, 'tree').position, 'already clear: it stays');
});

test('an Advent item is placed clear once each season it is drawn again, and when its gift is switched on again; never out of effect', () => {
  assert.deepEqual(adventItemsPlacedAgain({ inEffect: true, wasInEffect: undefined, options: {}, season: '2026' }), { place: true, options: { placedIn: '2026' } }, 'the first time this season');
  assert.deepEqual(adventItemsPlacedAgain({ inEffect: true, wasInEffect: undefined, options: { placedIn: '2026' }, season: '2026' }), { place: false }, 'a later launch the same season');
  assert.deepEqual(adventItemsPlacedAgain({ inEffect: true, wasInEffect: false, options: { placedIn: '2026' }, season: '2026' }), { place: true }, 'switched on again');
  assert.deepEqual(adventItemsPlacedAgain({ inEffect: true, wasInEffect: true, options: { placedIn: '2026' }, season: '2026' }), { place: false });
  assert.deepEqual(adventItemsPlacedAgain({ inEffect: false, wasInEffect: true, options: {}, season: '2026' }), { place: false });
  assert.deepEqual(adventItemsPlacedAgain({ inEffect: true, wasInEffect: undefined, options: { placedIn: '2025' }, season: '2026' }), { place: true, options: { placedIn: '2026' } }, 'next December');
});
