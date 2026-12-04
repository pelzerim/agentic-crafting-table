import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore, WorkspaceControl } from './control.ts';
import type { CommandEnvelope, WorkspaceCommand, WorkspaceState } from './control.ts';
import { actedOn, COMMAND_REVISION_RULES, workspaceChanges } from './revision-policy.ts';
import type { RevisionRule } from './revision-policy.ts';
import { createResourcePluginRegistry } from '../../src/resource-plugins/builtins.ts';
import { defineResourcePlugin } from '../../src/resource-plugins/define.ts';
import { todoList } from '../../src/graph/todos.ts';

const person = { kind: 'user', id: 'desktop' } as const;
const note = (id: string, text: string, projectId = 'P', x = 0): WorkspaceCommand => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'workspace.note', title: id, data: { text }, projectId, position: { x, y: 0 } });
const record = (id: string, key: string, x: number, projectId?: string, connectionId = 'acct'): WorkspaceCommand =>
  ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'fixture.record', title: id, data: { key, name: id }, connectionId, ...projectId ? { projectId } : {}, position: { x, y: 6000 } });
const ticket = (number: number) => ({ source: 'linear', key: `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${number}`, label: `BIL-${number}`,
  item: { pluginId: 'linear.ticket', connectionId: 'linear-fixture', title: `BIL-${number}`, data: { issueId: `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${number}` } } });
const notionPage = 'https://app.notion.com/p/acme/Billing-Export-0123456789abcdef0123456789abcdef';

/** A map where every way a command reaches past what it names is present: a badge note and a to-do item linked to an
 * item, an item kept in the to-do list with a link, a blocking link, list-only to-dos attached to items, an archived item
 * the view shows, an item in Undermap, a hidden item, an item being reworked, a ticket waiting in the inbox, two items with
 * a provider identity (one shown twice) and a third that a reading can merge into, a placed ticket, a hidden labelled partner,
 * a link a type can claim, and a second project. */
async function fixture() {
  const registry = createResourcePluginRegistry();
  registry.register(defineResourcePlugin({ id: 'fixture.record', name: 'Record', apiVersion: 1, schemaVersion: 1, icon: 'file', preferredView: 'focus', connectionProvider: 'fixture',
    providerIdentity: (data: Record<string, unknown>) => String(data.key), generatedTitle: { field: 'name' }, fields: { key: { label: 'Key', kind: 'text', required: true }, name: { label: 'Name', kind: 'text', required: true }, note: { label: 'Note', kind: 'text' } }, creation: { label: 'Record' } }));
  const control = new WorkspaceControl(new MemoryStore(), registry);
  const send = async (...commands: WorkspaceCommand[]) => control.dispatch({ commandId: crypto.randomUUID(), expectedRevision: (await control.read()).revision, actor: person, commands });
  await send({ type: 'project.create', id: 'P', title: 'P', summary: '', position: { x: 0, y: 0 } }, { type: 'project.create', id: 'Q', title: 'Q', summary: '', position: { x: 0, y: 4000 } });
  await send({ type: 'item.add', id: 'a', resourceId: 'a-r', pluginId: 'github.pull-request', title: 'a', data: { owner: 'acme', repo: 'app', number: 1 }, projectId: 'P', position: { x: 400, y: 0 } },
    note('b', 'b', 'P', 800), note('n', 'badge', 'P', 1200), note('z', 'z', 'P', 1600), note('s', 's', 'P', 2000), note('h', 'h', 'P', 2800), note('k', 'k', 'P', 3200),
    { type: 'item.add', id: 'w', resourceId: 'w-r', pluginId: 'github.issue', title: 'w', data: { owner: 'acme', repo: 'app', number: 2 }, projectId: 'P', position: { x: 3600, y: 0 } },
    { type: 'item.add', id: 'x', resourceId: 'x-r', pluginId: 'github.issue', title: 'x', data: { owner: 'acme', repo: 'app', number: 3 }, projectId: 'P', position: { x: 4000, y: 0 } },
    { type: 'item.add', id: 'T', resourceId: 'T-r', pluginId: 'workspace.todo', title: 'T', data: {}, projectId: 'P', position: { x: 2400, y: 0 } },
    record('old', 'OLD', 0), record('canon', 'uuid', 600), record('canon-2', 'uuid', 1200, 'Q'), record('other', 'other', 1800), record('other-2', 'other', 2400, undefined, 'acct-2'),
    { type: 'item.add', id: 'L', resourceId: 'L-r', pluginId: 'web.link', title: 'Notion', data: { url: notionPage }, projectId: 'P', position: { x: 4400, y: 0 } },
    { type: 'item.add', id: 'hp', resourceId: 'hp-r', pluginId: 'workspace.note', title: 'hp', data: { text: 'partner' }, hidden: { label: 'Partner' }, projectId: 'P', position: { x: 4800, y: 0 },
      links: [{ id: 'hp-a', otherId: 'a', kind: 'reference', newItemIs: 'source' }] });
  await send({ type: 'link.save', link: { id: 'n-a', sourceId: 'n', targetId: 'a', kind: 'reference', label: '' } }, { type: 'link.save', link: { id: 'T-a', sourceId: 'T', targetId: 'a', kind: 'reference', label: '' } },
    { type: 'link.save', link: { id: 'b-z', sourceId: 'b', targetId: 'z', kind: 'reference', label: '' } }, { type: 'link.save', link: { id: 'w-blocks-a', sourceId: 'w', targetId: 'a', kind: 'blocks', label: '' } },
    { type: 'link.save', link: { id: 'k-w', sourceId: 'k', targetId: 'w', kind: 'reference', label: '' } },
    { type: 'todo.save', todo: { id: 'c', title: 'c', completed: false, nodeIds: ['b'] } }, { type: 'todo.save', todo: { id: 'd', title: 'd', completed: false, nodeIds: ['z'] } },
    { type: 'todo.save', todo: { id: 'e', title: 'e', completed: false, nodeIds: [] } }, { type: 'todo.save', todo: { id: 'pt', title: 'pt', completed: false, nodeIds: ['P'] } }, { type: 'todo.save', todo: { id: 'f', title: 'f', completed: false, nodeIds: ['b'] } },
    { type: 'todo.save', todo: { id: 'ticket', title: 'BIL-1 Ticket', completed: false, nodeIds: [], triage: ticket(1) } },
    { type: 'todo.save', todo: { id: 'ticket-2', title: 'BIL-2 Ticket', completed: false, nodeIds: [], triage: ticket(2) } }, { type: 'node.todo', id: 'w', enabled: true },
    { type: 'link.save', link: { id: 'x-a', sourceId: 'x', targetId: 'a', kind: 'reference', label: '' } }, { type: 'node.todo', id: 'x', enabled: true });
  await send({ type: 'view.set', view: { mode: 'item', nodeId: 'z', todosOpen: false, archive: false } }, { type: 'node.below', id: 's' }, { type: 'node.rework', id: 'b', note: 'Rewording' },
    { type: 'node.update', id: 'a', summary: 'Asking', activity: 'working', attention: 'input' }, { type: 'node.update', id: 'L', summary: 'app.notion.com', indicators: [{ id: 'connection', label: 'Paused', icon: 'clock', tone: 'amber' }] },
    { type: 'todo.place', id: 'ticket-2', nodeId: 'tk', resourceId: 'tk-r', position: { x: 0, y: 8000 }, projectId: 'Q' });
  await send({ type: 'node.archive', id: 'z' }, { type: 'node.archive', id: 'x' }, { type: 'node.hide', id: 'h' }, { type: 'node.complete', id: 'k' }, { type: 'todo.archive', id: 'f' });
  const state = await control.read();
  assert.equal(state.nodes.find(node => node.id === 'canon-2')!.resourceId, 'canon-r', 'the fixture shows one item twice');
  assert.ok(state.nodes.some(node => node.todoTicketId), 'a placed ticket'); assert.ok(state.nodes.find(node => node.id === 'hp')!.hideLabel, 'a hidden labelled partner');
  return { control, registry };
}

/** One command of every type that needs a revision, as the person sends them, and every selection action. */
const commands: WorkspaceCommand[] = [
  { type: 'item.update', id: 'b', data: { text: 'edited' } },
  { type: 'item.update', id: 'canon', data: { key: 'uuid', name: 'canon', note: 'edited' } },
  { type: 'item.update', id: 'canon', data: { key: 'uuid', name: 'renamed' } },
  { type: 'item.resolve', id: 'old', data: { key: 'uuid', name: 'canon', note: 'read' } },
  { type: 'item.bind', id: 'other', connectionId: 'acct-2' },
  { type: 'item.convert', id: 'L', pluginId: 'notion.page', connectionId: 'notion-1' },
  { type: 'node.archive', id: 'tk' },
  { type: 'node.archive', id: 'a' },
  { type: 'node.show', id: 'hp' },
  { type: 'nodes.move', positions: [{ id: 'tk', position: { x: 0, y: 9000 } }] },
  { type: 'node.update', id: 'a', title: 'renamed' },
  { type: 'node.update', id: 'a', summary: 'busy', attention: 'input', activity: 'working' },
  { type: 'attention.set', id: 'a', source: 'review', reason: 'review', note: 'Look' },
  { type: 'todo.move', id: 'map:T', horizon: 'later', index: 0 },
  { type: 'todo.move', id: 'c', horizon: 'done' },
  { type: 'todo.dismiss', id: 'ticket', dismissed: true },
  { type: 'node.move', id: 'a', position: { x: 400, y: 800 } },
  { type: 'nodes.move', positions: [{ id: 'b', position: { x: 800, y: 800 } }] },
  { type: 'node.resize', id: 'a', size: 'large' },
  { type: 'layout.repair' },
  { type: 'nodes.send', ids: ['T'], projectId: 'Q' },
  { type: 'nodes.send', ids: ['b'], projectId: null },
  { type: 'nodes.send', ids: ['w'], projectId: 'Q' },
  { type: 'todo.send', id: 'map:T', projectId: 'Q' },
  { type: 'todo.send', id: 'map:w', projectId: 'Q' },
  { type: 'todo.place', id: 'c', nodeId: 'c-node', resourceId: 'c-node-r', position: { x: 0, y: 2000 }, projectId: 'Q' },
  { type: 'node.archive', id: 'P' },
  { type: 'node.archive', id: 'canon' },
  { type: 'node.below', id: 'a' },
  { type: 'node.below', id: 'P' },
  { type: 'node.surface', id: 's' },
  { type: 'node.place', id: 'a' },
  { type: 'node.hide', id: 'n' },
  { type: 'node.show', id: 'h', near: ['a'] },
  { type: 'node.restore', id: 'z' },
  { type: 'node.delete', id: 'z' },
  { type: 'node.delete', id: 'x' },
  { type: 'nodes.action', ids: ['a', 'b'], action: 'archive' },
  { type: 'nodes.action', ids: ['z'], action: 'restore' },
  { type: 'nodes.action', ids: ['a'], action: 'below' },
  { type: 'nodes.action', ids: ['s'], action: 'surface' },
  { type: 'nodes.action', ids: ['a'], action: 'complete' },
  { type: 'nodes.action', ids: ['k'], action: 'reopen' },
  { type: 'nodes.action', ids: ['w'], action: 'add-todo' },
  { type: 'nodes.action', ids: ['w'], action: 'remove-todo' },
  { type: 'node.complete', id: 'T' },
  { type: 'node.reopen', id: 'k' },
  { type: 'project.merge', id: 'P', into: 'Q' },
  { type: 'project.mute', id: 'P', muted: true },
  { type: 'link.remove', id: 'n-a' },
  { type: 'link.remove', id: 'w-blocks-a' },
  { type: 'link.save', link: { id: 'n-a', sourceId: 'n', targetId: 'a', kind: 'reference', label: 'labelled' } },
  { type: 'todo.save', todo: { id: 'c', title: 'c edited', completed: false, nodeIds: ['b'] } },
  { type: 'node.todo', id: 'w', enabled: false },
  { type: 'node.attach', id: 'b', projectId: 'Q' },
  { type: 'todos.reorder', scope: 'items', ids: ['e', 'c'] },
  { type: 'todo.archive', id: 'c' },
  { type: 'todo.restore', id: 'f' },
  { type: 'todo.remove', id: 'f' },
  { type: 'view.set', view: { mode: 'workspace', todosOpen: false, archive: false } },
];
/** Commands whose reducer places items, settling overlaps against the newest map: a neighbour they move is not acted on. */
const PLACING: ReadonlySet<string> = new Set(['node.move', 'nodes.move', 'node.resize', 'node.place', 'node.surface', 'node.show', 'node.restore', 'node.reopen', 'node.complete',
  'nodes.send', 'todo.send', 'todo.place', 'project.merge', 'nodes.action', 'node.attach', 'item.convert']);

/** A node or to-do whose saved fields differ only in `fields`. */
const changedOnly = (before: WorkspaceState, after: WorkspaceState, id: string, fields: readonly string[]) => {
  const rest = (state: WorkspaceState) => {
    const found = state.nodes.find(candidate => candidate.id === id) ?? state.todos.find(candidate => candidate.id === id);
    return found && JSON.stringify(Object.fromEntries(Object.entries(found).filter(([name]) => !fields.includes(name))));
  };
  return rest(before) !== undefined && rest(before) === rest(after);
};
/** The to-do list's groups, each in order, with only the entries in `kept`. */
const orderOf = (state: WorkspaceState, kept: ReadonlySet<string>) => {
  const list = todoList(state);
  return JSON.stringify([list.inbox, list.next, list.later].map(rows => rows.map(row => row.id).filter(id => kept.has(id))));
};
const listed = (state: WorkspaceState) => { const list = todoList(state); return new Set([list.inbox, list.next, list.later].flatMap(rows => rows.map(row => row.id))); };

test('every command type that needs a revision, and every selection action, is reduced below', () => {
  const needing = Object.entries(COMMAND_REVISION_RULES).filter(([, rule]) => (rule as RevisionRule).free !== true).map(([type]) => type);
  assert.deepEqual([...new Set(commands.map(command => command.type))].sort(), needing.sort());
  assert.deepEqual([...new Set(commands.flatMap(command => command.type === 'nodes.action' ? [command.action] : []))].sort(),
    ['add-todo', 'archive', 'below', 'complete', 'remove-todo', 'reopen', 'restore', 'surface']);
});

test('what a command acts on covers everything the reducer changes for it', async () => {
  const { control, registry } = await fixture(), missed: string[] = [];
  for (const command of commands) {
    const head = await control.read(), envelope: CommandEnvelope = { commandId: crypto.randomUUID(), expectedRevision: head.revision, actor: person, commands: [command] };
    const after = control.reduce(head, envelope), changes = workspaceChanges(head, after);
    const acted = actedOn(command, { state: head, actor: person, registry });
    const label = `${command.type} ${JSON.stringify(command).slice(0, 70)}`, reached = new Set([...acted.subjects, ...acted.around ?? []]);
    const behind = new Set(head.nodes.filter(node => node.resourceId && reached.has(node.id)).map(node => node.resourceId!));
    const placed = (id: string) => PLACING.has(command.type) && changedOnly(head, after, id, ['position', 'mapPosition']);
    const renumbered = (id: string) => acted.todoOrder && changedOnly(head, after, id, ['todoOrder', 'todoHorizon']);
    // A node listed only because the item it shows changed is covered by reaching that item.
    const showsReached = (id: string) => changedOnly(head, after, id, []) && behind.has(head.nodes.find(node => node.id === id)?.resourceId ?? '');
    if (!acted.map) for (const id of changes.subjects) if (!reached.has(id) && !behind.has(id) && !showsReached(id) && !placed(id) && !renumbered(id)) missed.push(`${label} changes ${id}`);
    // Without acting on the order a command may add or take entries off the list, but every entry on it before and after keeps its group and place.
    const both = new Set([...listed(head)].filter(id => listed(after).has(id)));
    if (changes.todoOrder && !acted.todoOrder && !acted.map && orderOf(head, both) !== orderOf(after, both)) missed.push(`${label} reorders the to-do list`);
    if (changes.view && !acted.view) missed.push(`${label} changes the view`);
    // Session status a command writes on an existing node, or a session it stops, must be in what it acts on as status or as
    // sessions it stops; naming the node is not enough.
    const existed = (id: string) => head.nodes.some(node => node.id === id);
    // An item a command archives or removes has its session stopped, and the item a node is repointed to is reached.
    for (const node of head.nodes) {
      const now = after.nodes.find(candidate => candidate.id === node.id);
      if (node.resourceId && !node.archivedAt && (!now || now.archivedAt) && !acted.stops?.includes(node.id)) missed.push(`${label} stops the session on ${node.id}`);
      if (now?.resourceId && now.resourceId !== node.resourceId && !reached.has(now.resourceId)) missed.push(`${label} points ${node.id} at ${now.resourceId}`);
    }
    for (const id of changes.status) if (existed(id) && !acted.status?.includes(id) && !acted.stops?.includes(id) && !acted.map) missed.push(`${label} changes the status of ${id}`);
    for (const id of changes.started) if (existed(id) && !acted.status?.includes(id) && !acted.stops?.includes(id)) missed.push(`${label} starts the session on ${id}`);
  }
  assert.deepEqual(missed, []);
});
