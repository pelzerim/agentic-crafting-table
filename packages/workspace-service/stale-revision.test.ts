import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SqliteStore } from './sqlite-store.ts';
import { RevisionConflict, WorkspaceControl } from '../core/control.ts';
import type { CommandEnvelope, WorkspaceCommand, WorkspaceState } from '../core/control.ts';
import { workspaceChanges } from '../core/revision-policy.ts';
import type { WrittenRows } from '../core/revision-policy.ts';
import { humanOnlyMessage } from '../../src/resource-plugins/host.ts';
import { defineResourcePlugin } from '../../src/resource-plugins/define.ts';

const agent = { kind: 'agent', id: 'agent' } as const, person = { kind: 'user', id: 'desktop' } as const, recaps = { kind: 'system', id: 'recaps' } as const;
const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];

/** Checks on every commit that what is recorded from the rows it wrote equals comparing the whole workspace. */
const everyCommitComparesWhole = (store: SqliteStore) => {
  const spied = store as unknown as { recordChanges: (before: WorkspaceState, next: WorkspaceState, written: WrittenRows) => void }, record = spied.recordChanges.bind(store);
  spied.recordChanges = (before, next, written) => { assert.deepEqual(workspaceChanges(before, next, written), workspaceChanges(before, next)); record(before, next, written); };
};
async function fixture(run: (f: { store: SqliteStore; control: WorkspaceControl; file: string; send: (actor: CommandEnvelope['actor'], commands: WorkspaceCommand[], expectedRevision?: number, commandId?: string) => ReturnType<WorkspaceControl['dispatch']>; revision: () => Promise<number> }) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-stale-revision-')), file = join(directory, 'workspace.sqlite');
  const store = new SqliteStore(file), control = new WorkspaceControl(store);
  everyCommitComparesWhole(store);
  const revision = async () => (await control.read()).revision;
  const send = async (actor: CommandEnvelope['actor'], commands: WorkspaceCommand[], expectedRevision?: number, commandId: string = crypto.randomUUID()) =>
    control.dispatch({ commandId, expectedRevision: expectedRevision ?? await revision(), actor, commands });
  try {
    await send(person, [{ type: 'project.create', id: 'project', title: 'Project', summary: '', position: { x: 0, y: 0 } }]);
    await send(person, ids.map((id, index): WorkspaceCommand => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'workspace.note', title: id, data: { text: id }, projectId: 'project', position: { x: 400 * index, y: 400 } })));
    await run({ store, control, file, send, revision });
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
}
const attentionOf = async (control: WorkspaceControl, id: string) => (await control.read()).nodes.find(node => node.id === id)!.attentionVersion ?? 0;

test('an archive batch read before a recap and an acknowledgement on other items is applied to the newest workspace', () => fixture(async ({ store, control, send, revision }) => {
  await send(agent, [{ type: 'attention.set', id: 'k', source: 'completion', reason: 'finished', note: 'Done' }]);
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'k', recap: { text: 'Wrapped up', at: new Date().toISOString() } }]);
  await send(person, [{ type: 'attention.acknowledge', id: 'k', versions: { k: await attentionOf(control, 'k') } }]);
  const archive = ids.slice(0, 10).map((id): WorkspaceCommand => ({ type: 'node.archive', id }));
  const result = await send(agent, archive, seen);
  assert.deepEqual(result.rebased, { from: seen, onto: seen + 2 });
  assert.equal(result.state.revision, seen + 3);
  assert.deepEqual(result.state.nodes.filter(node => node.archivedAt).map(node => node.id), ids.slice(0, 10));
  const [record] = store.revisionConflicts();
  assert.deepEqual({ outcome: record.outcome, expected: record.expected, current: record.current }, { outcome: 'applied', expected: seen, current: seen + 2 });
  assert.deepEqual(record.landed.map(entry => entry.actor), ['system:recaps', 'user:desktop']);
}));

test('item.update on one item applies while another item changed, and is refused naming the item when it changed itself', () => fixture(async ({ store, send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'item.update', id: 'b', data: { text: 'B edited' } }]);
  const applied = await send(agent, [{ type: 'item.update', id: 'a', data: { text: 'A by agent' } }], seen);
  assert.equal(applied.state.resources.find(resource => resource.id === 'a-r')!.data.text, 'A by agent');
  const later = await revision();
  await send(person, [{ type: 'item.update', id: 'a', data: { text: 'A by person' } }]);
  await assert.rejects(send(agent, [{ type: 'item.update', id: 'a', data: { text: 'A again' } }], later), (error: Error) => {
    assert.ok(error instanceof RevisionConflict);
    assert.match(error.message, new RegExp(`^Revision conflict: expected ${later}, current ${later + 1}\\. a changed since revision ${later} \\(revision ${later + 1}: user:desktop item\\.update a\\)\\. Read the workspace again\\.$`));
    return true;
  });
  assert.equal(store.revisionConflicts()[0].outcome, 'refused');
}));

test('node.surface applies over unrelated commits; a status-only change to the item itself does not conflict', () => fixture(async ({ send, revision }) => {
  await send(person, [{ type: 'node.below', id: 'a' }]);
  const seen = await revision();
  await send(person, [{ type: 'item.update', id: 'c', data: { text: 'C edited' } }]);
  await send(recaps, [{ type: 'node.update', id: 'a', summary: 'Still below', activity: 'idle', recap: { text: 'Nothing new', at: new Date().toISOString() } }]);
  await send(agent, [{ type: 'attention.set', id: 'a', source: 'completion', reason: 'finished', note: 'Done' }]);
  const result = await send(agent, [{ type: 'node.surface', id: 'a' }], seen);
  assert.equal(result.state.nodes.find(node => node.id === 'a')!.belowAt, undefined);
}));

test('a batch is refused as a whole when one of its commands conflicts', () => fixture(async ({ control, send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'node.update', id: 'b', title: 'Renamed' }]);
  await assert.rejects(send(agent, [{ type: 'node.archive', id: 'a' }, { type: 'node.archive', id: 'b' }], seen), /b changed since revision/);
  assert.equal((await control.read()).nodes.filter(node => node.archivedAt).length, 0);
}));

test('a commit whose changes were not recorded in between is a conflict, never a silent apply', () => fixture(async ({ store, file, send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'item.update', id: 'c', data: { text: 'C edited' } }]);
  const db = new DatabaseSync(file); db.prepare('DELETE FROM revision_changes WHERE revision = ?').run(seen + 1); db.close();
  await assert.rejects(send(agent, [{ type: 'node.archive', id: 'a' }], seen), /What changed after revision \d+ is not recorded/);
  assert.equal(store.revisionConflicts()[0].outcome, 'refused');
  const later = await revision();
  await send(person, [{ type: 'item.update', id: 'd', data: { text: 'D edited' } }]);
  const rows = new DatabaseSync(file); rows.prepare(`UPDATE revision_changes SET changes = '{"subjects":[],"todoOrder":false,"view":false}' WHERE revision = ?`).run(later + 1); rows.close();
  await assert.rejects(send(agent, [{ type: 'node.archive', id: 'a' }], later), /is not recorded/, 'a record without session status does not tell the whole story');
}));

test('commands that act on more than they name decide on the whole map, the list order or the view', () => fixture(async ({ send, revision }) => {
  let seen = await revision();
  await send(person, [{ type: 'node.move', id: 'k', position: { x: 4400, y: 1200 } }]);
  await assert.rejects(send(agent, [{ type: 'layout.repair' }], seen), /the map changed since revision/);
  const todo = (id: string): WorkspaceCommand => ({ type: 'todo.save', todo: { id, title: id, completed: false, nodeIds: [] } });
  await send(person, [todo('first'), todo('second')]);
  seen = await revision();
  await send(person, [todo('third')]);
  await assert.rejects(send(agent, [{ type: 'todos.reorder', scope: 'items', ids: ['second', 'first'] }], seen), /the to-do order changed since revision/);
  seen = await revision();
  await send(person, [{ type: 'node.archive', id: 'k' }]);
  await assert.rejects(send(person, [{ type: 'node.archive', id: 'project' }], seen), /k changed since revision/, 'archiving a project acts on its members');
  seen = await revision();
  await send(person, [{ type: 'view.set', view: { mode: 'project', nodeId: 'project', todosOpen: false, archive: false } }]);
  await assert.rejects(send(person, [{ type: 'view.set', view: { mode: 'workspace', todosOpen: false, archive: false } }], seen), /the view changed since revision/);
}));

test('a rebased command replays by commandId as before; a changed payload under that id is refused', () => fixture(async ({ send, revision }) => {
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'b', recap: { text: 'Quiet', at: new Date().toISOString() } }]);
  await send(person, [{ type: 'item.update', id: 'c', data: { text: 'C edited' } }]);
  const first = await send(agent, [{ type: 'node.archive', id: 'a' }], seen, 'archive-a');
  const again = await send(agent, [{ type: 'node.archive', id: 'a' }], seen, 'archive-a');
  assert.deepEqual([again.replayed, again.state.revision], [true, first.state.revision]);
  await assert.rejects(send(agent, [{ type: 'node.archive', id: 'b' }], seen, 'archive-a'), { code: 'COMMAND_ID_CONFLICT' });
}));

test('commands an agent may not apply stay refused with a stale revision', () => fixture(async ({ send, revision }) => {
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'b', recap: { text: 'Quiet', at: new Date().toISOString() } }]);
  await assert.rejects(send(agent, [{ type: 'project.mute', id: 'project', muted: true }], seen), (error: Error) => { assert.equal(error.message, humanOnlyMessage); return true; });
}));

test('after an upgrade, old refusals read as refused and a revision from before it is a conflict', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-stale-revision-upgrade-')), file = join(directory, 'workspace.sqlite');
  let store = new SqliteStore(file);
  try {
    const control = new WorkspaceControl(store);
    await control.dispatch({ commandId: 'seed', expectedRevision: 0, actor: person, commands: [{ type: 'item.add', id: 'a', resourceId: 'a-r', pluginId: 'workspace.note', title: 'a', data: { text: 'a' }, position: { x: 0, y: 0 } }] });
    await control.dispatch({ commandId: 'rename', expectedRevision: 1, actor: person, commands: [{ type: 'node.update', id: 'a', title: 'renamed' }] });
    await assert.rejects(control.dispatch({ commandId: 'stale', expectedRevision: 1, actor: agent, commands: [{ type: 'node.archive', id: 'a' }] }), RevisionConflict);
    await control.dispatch({ commandId: 'recap', expectedRevision: 2, actor: recaps, commands: [{ type: 'node.update', id: 'a', summary: 'Quiet' }] });
    store.close();
    const old = new DatabaseSync(file), version = Number(old.prepare('PRAGMA user_version').get()!.user_version);
    old.exec(`ALTER TABLE revision_conflicts DROP COLUMN outcome; PRAGMA user_version = ${version - 1};`); old.close();
    store = new SqliteStore(file);
    assert.deepEqual(store.revisionConflicts().map(record => record.outcome), ['refused']);
    await assert.rejects(new WorkspaceControl(store).dispatch({ commandId: 'after-upgrade', expectedRevision: 2, actor: agent, commands: [{ type: 'node.archive', id: 'a' }] }), /What changed after revision 2 is not recorded/);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a command that only adds is checked like any other once it carries a revision: what was removed or detached since stays so', () => fixture(async ({ control, send, revision }) => {
  await send(person, [{ type: 'todo.save', todo: { id: 'T', title: 'T', completed: false, nodeIds: [] } }, { type: 'link.save', link: { id: 'L', sourceId: 'a', targetId: 'b', kind: 'blocks', label: '' } }]);
  const seen = await revision();
  await send(person, [{ type: 'todo.archive', id: 'T' }]); await send(person, [{ type: 'todo.remove', id: 'T' }]);
  await assert.rejects(send(agent, [{ type: 'todo.save', todo: { id: 'T', title: 'edited by agent', completed: false, nodeIds: [] } }], seen), /T changed since revision/);
  await send(person, [{ type: 'link.remove', id: 'L' }]);
  await assert.rejects(send(agent, [{ type: 'link.save', link: { id: 'L', sourceId: 'a', targetId: 'b', kind: 'blocks', label: '' } }], seen), /L changed since revision/);
  await send(person, [{ type: 'nodes.send', ids: ['c'], projectId: null }]);
  await assert.rejects(send(agent, [{ type: 'node.attach', id: 'c', projectId: 'project' }], seen), /c changed since revision/);
  const state = await control.read();
  assert.deepEqual([state.todos.some(todo => todo.id === 'T'), state.links.some(link => link.id === 'L'), state.nodes.find(node => node.id === 'c')!.projectId], [false, false, undefined]);
  const added = await send(agent, [{ type: 'todo.save', todo: { id: 'U', title: 'new', completed: false, nodeIds: [] } }], seen);
  assert.ok(added.rebased, 'a new id still stacks');
}));

test('sending a to-do acts on the items it brings along, so one the person moved since is not dragged back', () => fixture(async ({ control, send, revision }) => {
  await send(person, [{ type: 'project.create', id: 'other-project', title: 'B', summary: '', position: { x: 0, y: 3000 } }, { type: 'project.create', id: 'third', title: 'C', summary: '', position: { x: 0, y: 6000 } },
    { type: 'item.add', id: 'T', resourceId: 'T-r', pluginId: 'workspace.todo', title: 'T', data: {}, projectId: 'project', position: { x: 0, y: 1200 } }]);
  await send(person, [{ type: 'link.save', link: { id: 'T-a', sourceId: 'T', targetId: 'a', kind: 'reference', label: '' } }]);
  const seen = await revision();
  await send(person, [{ type: 'nodes.send', ids: ['a'], projectId: 'other-project' }]);
  await assert.rejects(send(agent, [{ type: 'nodes.send', ids: ['T'], projectId: 'third' }], seen), /a changed since revision/);
  await assert.rejects(send(agent, [{ type: 'todo.send', id: 'map:T', projectId: 'third' }], seen), /a changed since revision/);
  assert.equal((await control.read()).nodes.find(node => node.id === 'a')!.projectId, 'other-project');
  const later = await revision();
  await send(person, [{ type: 'link.save', link: { id: 'T-b', sourceId: 'T', targetId: 'b', kind: 'reference', label: '' } }]);
  await assert.rejects(send(agent, [{ type: 'nodes.send', ids: ['T'], projectId: 'third' }], later), /T-b changed since revision/, 'an item attached since is not taken along unseen');
}));

test('attention written on someone else\'s node is refused when that node\'s attention changed since; a session\'s own reports still stack', () => fixture(async ({ control, send, revision }) => {
  const k = { kind: 'agent', id: 'k' } as const, other = { kind: 'agent', id: 'other-agent' } as const;
  await send(k, [{ type: 'attention.set', id: 'k', source: 'review', reason: 'review', note: 'First', eventId: 'r1' }]);
  const seen = await revision();
  await send(person, [{ type: 'attention.acknowledge', id: 'k', versions: { k: await attentionOf(control, 'k') } }]);
  await send(k, [{ type: 'attention.set', id: 'k', source: 'review', reason: 'review', note: 'Second', eventId: 'r2' }]);
  await assert.rejects(send(other, [{ type: 'attention.set', id: 'k', source: 'review', reason: null }], seen), /k changed since revision/);
  await send(k, [{ type: 'node.update', id: 'k', attention: 'input', attentionNote: 'Needs permission' }]);
  await assert.rejects(send(other, [{ type: 'node.update', id: 'k', attention: 'none' }], seen), /k changed since revision/);
  assert.equal((await control.read()).nodes.find(node => node.id === 'k')!.attention, 'input');
  const own = await send(k, [{ type: 'node.update', id: 'k', summary: 'Working on it', activity: 'working' }], seen);
  assert.ok(own.rebased, 'a session reporting its own status is not held back by its own earlier reports');
}));

test('a stale delete is refused when a to-do was attached to the item since', () => fixture(async ({ control, send, revision }) => {
  await send(person, [{ type: 'node.archive', id: 'a' }]);
  const seen = await revision();
  await send(person, [{ type: 'todo.save', todo: { id: 'todo1', title: 'Follow up', completed: false, nodeIds: ['a'] } }]);
  await assert.rejects(send(agent, [{ type: 'node.delete', id: 'a' }], seen), /todo1 changed since revision/);
  assert.deepEqual((await control.read()).todos.find(todo => todo.id === 'todo1')!.nodeIds, ['a']);
}));

test('a stale archive or delete never stops a session that started working or asking since; a recap or summary does not hold it back', () => fixture(async ({ control, send, revision }) => {
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'a', summary: 'Idle', recap: { text: 'Done for now', at: new Date().toISOString() } }]);
  await send(recaps, [{ type: 'node.update', id: 'b', activity: 'working' }]);
  await send(agent, [{ type: 'attention.set', id: 'c', source: 'completion', reason: 'input', note: 'May I?' }]);
  assert.ok((await send(agent, [{ type: 'node.archive', id: 'a' }], seen)).rebased);
  await assert.rejects(send(agent, [{ type: 'node.archive', id: 'b' }], seen), /b changed since revision/);
  await assert.rejects(send(agent, [{ type: 'nodes.action', ids: ['d', 'c'], action: 'archive' }], seen), /c changed since revision/);
  await assert.rejects(send(person, [{ type: 'node.archive', id: 'project' }], seen), /b changed since revision/, 'a project archives its members');
  assert.deepEqual((await control.read()).nodes.filter(node => node.archivedAt).map(node => node.id), ['a']);
}));

test('asking whether a stale command may apply records nothing; it is recorded as applied once it is', () => fixture(async ({ store, control, send, revision }) => {
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'b', summary: 'Quiet' }]);
  const envelope = { commandId: crypto.randomUUID(), expectedRevision: seen, actor: agent, commands: [{ type: 'node.archive', id: 'a' }] } satisfies CommandEnvelope;
  assert.equal(store.staleRevisionRefusal(envelope, await control.read()), undefined);
  assert.deepEqual(store.revisionConflicts(), []);
  await control.dispatch(envelope);
  assert.deepEqual(store.revisionConflicts().map(record => record.outcome), ['applied']);
}));

test('the stale check reads the commands that are reduced, after filters rewrote them', () => fixture(async ({ control, send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'node.update', id: 'b', title: 'Renamed' }]);
  const unfilter = control.filter((state, commands) => commands.map(command => command.type === 'node.archive' && command.id === 'a' ? { ...command, id: 'b' } : command));
  try { await assert.rejects(send(agent, [{ type: 'node.archive', id: 'a' }], seen), /b changed since revision/); }
  finally { unfilter(); }
}));

test('a refusal names a bounded number of subjects and reads only the commits it shows', () => fixture(async ({ store, send, revision }) => {
  const seen = await revision();
  for (const id of ids) await send(person, [{ type: 'node.update', id, title: `${id} renamed` }]);
  const reads: number[][] = [], spied = store as unknown as { landedAt: (revisions: readonly number[]) => unknown }, landedAt = spied.landedAt.bind(store);
  spied.landedAt = revisions => { reads.push([...revisions]); return landedAt(revisions); };
  await assert.rejects(send(agent, ids.map((id): WorkspaceCommand => ({ type: 'node.archive', id })), seen), (error: Error) => {
    assert.deepEqual([...error.message.matchAll(/(\w) changed since revision/g)].map(match => match[1]), ids.slice(0, 5));
    assert.match(error.message, / 6 more changed too\. Read the workspace again\.$/);
    return true;
  });
  assert.deepEqual(reads, [[seen + 1, seen + 2, seen + 3, seen + 4, seen + 5]], 'the refusal decodes the five commits it names, not all eleven');
}));

const sqliteFixture = async (kept: { revisionChanges?: number; conflicts?: number }, run: (f: { store: SqliteStore; control: WorkspaceControl; send: (actor: CommandEnvelope['actor'], commands: WorkspaceCommand[], expectedRevision?: number) => ReturnType<WorkspaceControl['dispatch']>; revision: () => Promise<number> }) => Promise<void>) => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-stale-revision-')), store = new SqliteStore(join(directory, 'workspace.sqlite'), { kept }), control = new WorkspaceControl(store);
  everyCommitComparesWhole(store);
  const revision = async () => (await control.read()).revision;
  const send = async (actor: CommandEnvelope['actor'], commands: WorkspaceCommand[], expectedRevision?: number) => control.dispatch({ commandId: crypto.randomUUID(), expectedRevision: expectedRevision ?? await revision(), actor, commands });
  try {
    await send(person, [{ type: 'project.create', id: 'project', title: 'Project', summary: '', position: { x: 0, y: 0 } }]);
    await send(person, ['a', 'b', 'c'].map((id, index): WorkspaceCommand => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'workspace.note', title: id, data: { text: id }, projectId: 'project', position: { x: 400 * index, y: 400 } })));
    await run({ store, control, send, revision });
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
};

test('applied records never push refused ones out of the conflict log', () => sqliteFixture({ conflicts: 3 }, async ({ store, send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'node.update', id: 'a', title: 'A renamed' }]);
  await assert.rejects(send(agent, [{ type: 'node.archive', id: 'a' }], seen));
  for (let index = 0; index < 5; index++) {
    const before = await revision();
    await send(recaps, [{ type: 'node.update', id: 'b', summary: `s${index}` }]);
    assert.ok((await send(person, [{ type: 'node.update', id: 'c', title: `c${index}` }], before)).rebased);
  }
  assert.deepEqual(store.revisionConflicts().map(record => record.outcome), ['applied', 'applied', 'applied', 'refused']);
}));

test('a revision older than what is kept is a conflict; the one just inside still applies', () => sqliteFixture({ revisionChanges: 3 }, async ({ send, revision }) => {
  const start = await revision();
  for (let index = 0; index < 4; index++) await send(recaps, [{ type: 'node.update', id: 'b', summary: `s${index}` }]);
  await assert.rejects(send(person, [{ type: 'node.update', id: 'a', title: 'too old' }], start), /What changed after revision \d+ is not recorded/);
  assert.ok((await send(person, [{ type: 'node.update', id: 'a', title: 'kept' }], start + 1)).rebased);
}));

test('a map-size setting that re-places the items keeps no record, so a revision from before it is a conflict', () => fixture(async ({ store, send, revision }) => {
  const seen = await revision(), preferences = store.readSettings();
  store.writeSettings({ expectedRevision: preferences.revision, value: { ...preferences.value, itemMapSizes: { 'workspace.note': { defaultSize: 'medium', sizes: { medium: { width: 340, height: 140 } } } } } });
  assert.equal(await revision(), seen + 1);
  await assert.rejects(send(agent, [{ type: 'item.update', id: 'a', data: { text: 'A' } }], seen), (error: Error) => {
    assert.equal(error.message, `Revision conflict: expected ${seen}, current ${seen + 1}. What changed after revision ${seen} is not recorded, so nothing is applied on top of it. Read the workspace again.`);
    return true;
  });
}));

test('a write that lowers the revision drops every record, so a revision it reaches again is not taken for the old one', () => fixture(async ({ store, send, revision }) => {
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'b', summary: 'Quiet' }]);
  await store.update(state => ({ ...state, revision: seen - 1, nodes: state.nodes.map(node => node.id === 'a' ? { ...node, title: 'Restored' } : node) }));
  await send(person, [{ type: 'node.update', id: 'c', title: 'C' }]);
  await send(person, [{ type: 'node.update', id: 'd', title: 'D' }]);
  assert.equal(await revision(), seen + 1);
  await assert.rejects(send(agent, [{ type: 'item.update', id: 'a', data: { text: 'A' } }], seen), /What changed after revision \d+ is not recorded/);
}));

const record = defineResourcePlugin({ id: 'fixture.record', name: 'Record', apiVersion: 1, schemaVersion: 1, icon: 'file', preferredView: 'focus', connectionProvider: 'fixture',
  providerIdentity: (data: Record<string, unknown>) => String(data.key), fields: { key: { label: 'Key', kind: 'text', required: true }, note: { label: 'Note', kind: 'text' } }, creation: { label: 'Record' } });
const system = { kind: 'system', id: 'fixture' } as const;
const withRecords = (run: Parameters<typeof fixture>[0]) => fixture(async context => {
  context.control.registry.register(record);
  await context.send(system, [
    { type: 'item.add', id: 'old', resourceId: 'old-r', pluginId: 'fixture.record', title: 'old', data: { key: 'OLD' }, connectionId: 'acct', position: { x: 0, y: 2000 } },
    { type: 'item.add', id: 'canon', resourceId: 'canon-r', pluginId: 'fixture.record', title: 'canon', data: { key: 'uuid' }, connectionId: 'acct', position: { x: 600, y: 2000 } },
    { type: 'item.add', id: 'sibling', resourceId: 'sibling-r', pluginId: 'fixture.record', title: 'sibling', data: { key: 'other' }, connectionId: 'acct', position: { x: 1200, y: 2000 } }]);
  await run(context);
});

test('a stale provider reading that merges into another item acts on that item, and only on it', () => withRecords(async ({ control, send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'item.update', id: 'sibling', data: { key: 'other', note: 'unrelated' } }]);
  const later = await revision();
  assert.ok((await send(system, [{ type: 'item.resolve', id: 'old', data: { key: 'OLD' } }], seen)).rebased, 'another item of the same account changing does not hold it back');
  await send(person, [{ type: 'item.update', id: 'canon', data: { key: 'uuid', note: 'person wrote this' } }]);
  await assert.rejects(send(system, [{ type: 'item.resolve', id: 'old', data: { key: 'uuid' } }], later), /canon changed since revision/);
  assert.equal((await control.read()).resources.find(resource => resource.id === 'canon-r')!.data.note, 'person wrote this');
}));

test('a stale archive of a session that finished since applies; one that started working or asking is refused', () => fixture(async ({ control, send, revision }) => {
  const b = { kind: 'agent', id: 'b' } as const;
  await send(b, [{ type: 'node.update', id: 'b', activity: 'working' }]);
  const seen = await revision();
  await send(b, [{ type: 'node.update', id: 'b', activity: 'idle' }]);
  await send(b, [{ type: 'attention.set', id: 'b', source: 'completion', reason: 'finished', note: 'Done' }]);
  assert.ok((await send(agent, [{ type: 'node.archive', id: 'b' }], seen)).rebased);
  assert.ok((await control.read()).nodes.find(node => node.id === 'b')!.archivedAt);
}));

test('only a session starting work or asking holds back a stale archive: an acknowledgement or a finished-tier signal does not', () => fixture(async ({ control, send, revision }) => {
  const c = { kind: 'agent', id: 'c' } as const, d = { kind: 'agent', id: 'd' } as const;
  await send(c, [{ type: 'attention.set', id: 'c', source: 'completion', reason: 'input', note: 'May I?' }]);
  await send(d, [{ type: 'node.update', id: 'd', activity: 'working' }]);
  const seen = await revision();
  await send(person, [{ type: 'attention.acknowledge', id: 'c', versions: { c: await attentionOf(control, 'c') } }]);
  await send(d, [{ type: 'attention.set', id: 'd', source: 'review', reason: 'approved', note: 'Approved' }]);
  assert.ok((await send(agent, [{ type: 'node.archive', id: 'c' }, { type: 'node.archive', id: 'd' }], seen)).rebased);
  const later = await revision();
  await send({ kind: 'agent', id: 'e' }, [{ type: 'attention.set', id: 'e', source: 'review', reason: 'review', note: 'Look' }]);
  await assert.rejects(send(agent, [{ type: 'node.delete', id: 'e' }], later), /e changed since revision/);
}));

test('placement moving a linked neighbour or another node of the same item does not hold back a stale send below or edit', () => fixture(async ({ send, revision }) => {
  await send(person, [{ type: 'link.save', link: { id: 'ab', sourceId: 'a', targetId: 'b', kind: 'reference', label: '' } }]);
  const seen = await revision();
  await send(person, [{ type: 'node.move', id: 'b', position: { x: 3000, y: 3000 } }]);
  assert.ok((await send(agent, [{ type: 'node.below', id: 'a' }], seen)).rebased, 'a linked item that is not a badge does not travel');
  await send(person, [{ type: 'link.save', link: { id: 'cd', sourceId: 'c', targetId: 'd', kind: 'reference', label: '' } }]);
  const later = await revision();
  await send(person, [{ type: 'node.move', id: 'd', position: { x: 4000, y: 3000 } }]);
  assert.ok((await send(agent, [{ type: 'node.move', id: 'c', position: { x: 5000, y: 3000 } }], later)).rebased, 'a moved neighbour note travels with it wherever it stands');
}));

test('another node of the same item moving or being renamed does not hold back a stale edit; the shared item changing does', () => withRecords(async ({ control, send, revision }) => {
  await send(system, [{ type: 'item.add', id: 'canon-2', resourceId: 'canon-2-r', pluginId: 'fixture.record', title: 'canon', data: { key: 'uuid' }, connectionId: 'acct', projectId: 'project', position: { x: 1800, y: 2000 } }]);
  assert.equal((await control.read()).nodes.find(node => node.id === 'canon-2')!.resourceId, 'canon-r');
  const seen = await revision();
  await send(person, [{ type: 'node.move', id: 'canon-2', position: { x: 2000, y: 3000 } }]);
  await send(person, [{ type: 'node.update', id: 'canon-2', title: 'Shown in Q' }]);
  assert.ok((await send(agent, [{ type: 'item.update', id: 'canon', data: { key: 'uuid', note: 'n' } }], seen)).rebased, 'moved and renamed');
  const later = await revision();
  await send(person, [{ type: 'item.update', id: 'canon-2', data: { key: 'uuid', note: 'person' } }]);
  await assert.rejects(send(agent, [{ type: 'item.update', id: 'canon', data: { key: 'uuid', note: 'agent' } }], later), /canon changed since revision/, 'the item they share changed');
}));

test('the field cases keep stacking: archives over a recap and an acknowledgement, an edit over a moved neighbour, a send below over a neighbour\'s recap, a surface over a recap and an unrelated edit', () => fixture(async ({ control, send, revision }) => {
  await send({ kind: 'agent', id: 'k' }, [{ type: 'attention.set', id: 'k', source: 'completion', reason: 'finished', note: 'Done' }]);
  await send(person, [{ type: 'link.save', link: { id: 'ab', sourceId: 'a', targetId: 'b', kind: 'reference', label: '' } },
    { type: 'link.save', link: { id: 'hi', sourceId: 'h', targetId: 'i', kind: 'reference', label: '' } }, { type: 'node.below', id: 'g' }]);
  const seen = await revision();
  await send(recaps, [{ type: 'node.update', id: 'c', summary: 'Quiet', recap: { text: 'r', at: new Date().toISOString() } }]);
  await send(person, [{ type: 'attention.acknowledge', id: 'k', versions: { k: await attentionOf(control, 'k') } }]);
  await send(person, [{ type: 'node.move', id: 'b', position: { x: 3000, y: 3000 } }]);
  await send(recaps, [{ type: 'node.update', id: 'a', summary: 'Quiet' }, { type: 'node.update', id: 'g', summary: 'Below', recap: { text: 'r', at: new Date().toISOString() } },
    { type: 'node.update', id: 'i', summary: 'Quiet', recap: { text: 'r', at: new Date().toISOString() } }]);
  await send(person, [{ type: 'item.update', id: 'j', data: { text: 'J' } }]);
  assert.ok((await send(agent, ['c', 'd', 'e'].map((id): WorkspaceCommand => ({ type: 'node.archive', id })), seen)).rebased, 'F1');
  assert.ok((await send(agent, [{ type: 'item.update', id: 'a', data: { text: 'A by agent' } }], seen)).rebased, 'F3');
  assert.ok((await send(agent, [{ type: 'node.below', id: 'h' }], seen)).rebased, 'F4b');
  assert.ok((await send(agent, [{ type: 'node.surface', id: 'g' }], seen)).rebased, 'F5');
}));

test('a stale send below acts on the badge notes that go below with the item, not on other linked items or where a badge stands; a stale move acts on what it names', () => withRecords(async ({ send, revision }) => {
  const seen = await revision();
  await send(person, [{ type: 'link.save', link: { id: 'a-canon', sourceId: 'a', targetId: 'canon', kind: 'reference', label: '' } }]);
  await assert.rejects(send(agent, [{ type: 'node.below', id: 'canon' }], seen), /a-canon changed since revision/, 'a note linked since now travels with it');
  assert.ok((await send(agent, [{ type: 'node.move', id: 'canon', position: { x: 600, y: 2600 } }], seen)).rebased, 'a badge is drawn on the item and never moved itself');
  const last = await revision();
  await send(person, [{ type: 'item.update', id: 'a', data: { text: 'reworded' } }]);
  await assert.rejects(send(agent, [{ type: 'node.below', id: 'canon' }], last), /a changed since revision/, 'a badge reworded since');
  assert.ok((await send(agent, [{ type: 'node.move', id: 'canon', position: { x: 600, y: 3200 } }], last)).rebased, 'nor does a badge reworded since hold back a move');
  const later = await revision();
  await send(person, [{ type: 'link.save', link: { id: 'sibling-canon', sourceId: 'sibling', targetId: 'canon', kind: 'reference', label: '' } }]);
  await send(person, [{ type: 'node.update', id: 'sibling', title: 'Sibling renamed' }, { type: 'node.move', id: 'a', position: { x: 4000, y: 4000 } }]);
  assert.ok((await send(agent, [{ type: 'node.below', id: 'canon' }], later)).rebased, 'a linked item that is not a badge, and a badge that only moved');
}));
