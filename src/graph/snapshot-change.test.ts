import test from 'node:test';
import assert from 'node:assert/strict';
import { SnapshotChanges, applySnapshotChange } from './snapshot-change.ts';
import type { SnapshotChange } from './snapshot-change.ts';
import type { WorkspaceSnapshot } from '../../packages/workspace-service/protocol.ts';

const node = (id: string, title = id) => ({ id, title, position: { x: 0, y: 0 } });
const snapshot = (cursor: number, nodes: object[], extra: object = {}): WorkspaceSnapshot => JSON.parse(JSON.stringify({ cursor, layer: 'map', state: { version: 1, revision: cursor, nodes, resources: [{ id: 'r', pluginId: 'workspace.note', schemaVersion: 1, title: 'R', data: {} }], links: [], todos: [], view: {} }, ...extra }));
const changeOf = (changes: SnapshotChanges, value: WorkspaceSnapshot) => { const message = changes.next(value); assert.ok(!('full' in message), 'a change, not the whole snapshot'); return message as SnapshotChange; };

test('the first snapshot travels whole; after it only what changed, and the receiver rebuilds the same snapshot', () => {
  const changes = new SnapshotChanges(), first = snapshot(1, [node('a'), node('b'), node('c')]);
  assert.deepEqual(changes.next(first), { full: first });
  const second = snapshot(2, [node('a'), node('b', 'B renamed'), node('c')], { plots: { list: [], hiddenProjects: [], revision: 3 } });
  const change = changeOf(changes, second);
  assert.equal(change.base, 1);
  assert.deepEqual(Object.keys(change.lists), ['nodes']);
  assert.deepEqual(change.lists.nodes, { changed: [node('b', 'B renamed')], size: 3 }, 'one member, and no id list while order and membership stay');
  const held = first, rebuilt = applySnapshotChange(held, change)!;
  assert.deepEqual(rebuilt, second);
  assert.equal(rebuilt.state.nodes[0], held.state.nodes[0], 'an unchanged member keeps its object');
  assert.equal(rebuilt.state.resources, held.state.resources, 'an unchanged list keeps its array');
  assert.notEqual(rebuilt.state.nodes[1], held.state.nodes[1]);
});

test('members added, removed and reordered arrive with the new id order', () => {
  const changes = new SnapshotChanges(), first = snapshot(1, [node('a'), node('b'), node('c')]);
  changes.next(first);
  const second = snapshot(2, [node('c'), node('a'), node('d')]), change = changeOf(changes, second);
  assert.deepEqual(change.lists.nodes, { changed: [node('d')], ids: ['c', 'a', 'd'], size: 3 });
  const rebuilt = applySnapshotChange(first, change)!;
  assert.deepEqual(rebuilt, second);
  assert.equal(rebuilt.state.nodes[1], first.state.nodes[0]);
  const third = snapshot(3, []), emptied = applySnapshotChange(rebuilt, changeOf(changes, third))!;
  assert.deepEqual(emptied, third);
});

test('a snapshot with nothing new in its lists still carries what travels whole', () => {
  const changes = new SnapshotChanges(), first = snapshot(5, [node('a')]);
  changes.next(first);
  const again = snapshot(5, [node('a')], { plots: { list: [], hiddenProjects: ['p'], revision: 9 } }), change = changeOf(changes, again);
  assert.deepEqual(change.lists, {});
  const rebuilt = applySnapshotChange(first, change)!;
  assert.deepEqual(rebuilt, again);
  assert.equal(rebuilt.state.nodes, first.state.nodes);
});

test('a receiver that is not at the change\'s base reads the workspace again, unless it already holds that state', () => {
  const changes = new SnapshotChanges();
  changes.next(snapshot(1, [node('a')]));
  const second = snapshot(2, [node('a', 'A2')]), change = changeOf(changes, second);
  assert.equal(applySnapshotChange(snapshot(0, [node('a')]), change), undefined, 'behind the base');
  assert.equal(applySnapshotChange(snapshot(7, [node('a')]), change), undefined, 'ahead of the change');
  const own = snapshot(2, [node('a', 'A2')]), taken = applySnapshotChange(own, { ...change, snapshot: { ...change.snapshot, reminders: { list: [], revision: 4 } as never } })!;
  assert.equal(taken.state.nodes, own.state.nodes, 'at the same cursor from its own command: the lists stay');
  assert.deepEqual(taken.reminders, { list: [], revision: 4 }, 'and what travels whole is taken');
  assert.equal(applySnapshotChange({ ...snapshot(1, [node('a')]), layer: 'below' }, change), undefined, 'another layer');
});

test('a change applied to a list it was not taken from is refused, not half applied', () => {
  const changes = new SnapshotChanges();
  changes.next(snapshot(1, [node('a'), node('b')]));
  const change = changeOf(changes, snapshot(2, [node('a'), node('b', 'B2')]));
  assert.equal(applySnapshotChange(snapshot(1, [node('a')]), change), undefined, 'the receiver has fewer members than the sender had');
  const reordered = changeOf(changes, snapshot(3, [node('b', 'B2'), node('a'), node('z')]));
  assert.equal(applySnapshotChange(snapshot(2, [node('b', 'B2')]), reordered), undefined, 'a member the change relies on is missing');
});

test('a layer change starts from a whole snapshot again', () => {
  const changes = new SnapshotChanges();
  changes.next(snapshot(1, [node('a')]));
  const below = { ...snapshot(2, [node('a')]), layer: 'below' as const };
  assert.deepEqual(changes.next(below), { full: below });
  assert.ok(!('full' in changes.next({ ...snapshot(3, [node('a', 'A3')]), layer: 'below' as const })));
});

test('many random edits: every change rebuilds exactly the snapshot it was taken from', () => {
  const changes = new SnapshotChanges();
  let seed = 7; const random = (below: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % below; };
  let nodes = Array.from({ length: 60 }, (_, index) => node(`n${index}`));
  let held = snapshot(0, nodes); changes.next(held);
  for (let cursor = 1; cursor <= 200; cursor++) {
    const edit = random(5), at = random(nodes.length || 1);
    if (edit === 0 && nodes.length) nodes = nodes.map((entry, index) => index === at ? { ...entry, title: `t${cursor}` } : entry);
    else if (edit === 1) nodes = [...nodes.slice(0, at), node(`new${cursor}`), ...nodes.slice(at)];
    else if (edit === 2 && nodes.length > 1) nodes = nodes.filter((_, index) => index !== at);
    else if (edit === 3 && nodes.length > 1) { const copy = [...nodes], [moved] = copy.splice(at, 1); copy.splice(random(copy.length), 0, moved); nodes = copy; }
    const next = snapshot(cursor, nodes), rebuilt = applySnapshotChange(held, changeOf(changes, next));
    assert.deepEqual(rebuilt, next, `cursor ${cursor}`);
    held = rebuilt!;
  }
});
