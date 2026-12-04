import test from 'node:test';
import assert from 'node:assert/strict';
import { commandSchema, emptyState } from './control.ts';
import type { WorkspaceCommand, WorkspaceState } from './control.ts';
import { applyToLatest, changedSubjects, LATEST_RETRIES, COMMAND_REVISION_RULES, REQUEST_REVISION_RULES, revisionRefusal, staleConflicts, workspaceChanges } from './revision-policy.ts';

const commandTypes = commandSchema.options.map(option => option.shape.type.value).sort();
const agent = { kind: 'agent' as const, id: 'agent' };
const state: WorkspaceState = { ...emptyState(), revision: 4,
  nodes: [
    { id: 'project', title: 'Project', position: { x: 0, y: 0 } },
    { id: 'agent', title: 'Agent', resourceId: 'agent-resource', projectId: 'project', position: { x: 0, y: 0 } },
    { id: 'other', title: 'Other', resourceId: 'other-resource', projectId: 'project', position: { x: 0, y: 0 } },
    { id: 'loose', title: 'Loose', resourceId: 'loose-resource', position: { x: 0, y: 0 } },
  ] as WorkspaceState['nodes'],
  links: [{ id: 'saved-link', sourceId: 'agent', targetId: 'other', kind: 'reference', label: '' }],
  todos: [{ id: 'saved-todo', title: 'Saved', completed: false, nodeIds: [] }] };
const refusal = (command: Record<string, unknown>, actor = agent) => revisionRefusal([commandSchema.parse(command)], { state, actor });

test('every command type is classified, and nothing else is', () => {
  assert.deepEqual(Object.keys(COMMAND_REVISION_RULES).sort(), commandTypes);
  for (const [type, rule] of Object.entries(COMMAND_REVISION_RULES)) {
    assert.ok(rule.why.trim().length > 10, `${type} states its reason`);
    if (typeof rule.free === 'function') assert.ok(rule.otherwise.trim().length > 10, `${type} states when it needs a revision`);
  }
});

test('the classification is the reviewed one', () => {
  const kind = (type: string) => { const free = COMMAND_REVISION_RULES[type as WorkspaceCommand['type']].free; return typeof free === 'function' ? 'conditional' : free ? 'free' : 'required'; };
  const grouped = { free: commandTypes.filter(type => kind(type) === 'free'), conditional: commandTypes.filter(type => kind(type) === 'conditional'), required: commandTypes.filter(type => kind(type) === 'required') };
  assert.deepEqual(grouped.free, ['attention.acknowledge', 'attention.restore', 'item.add', 'item.create', 'node.rework', 'node.title.generated', 'node.todo.label', 'project.create', 'todo.context']);
  assert.deepEqual(grouped.conditional, ['attention.set', 'link.save', 'node.attach', 'node.todo', 'node.update', 'todo.save']);
  assert.deepEqual(grouped.required, ['item.bind', 'item.convert', 'item.resolve', 'item.update', 'layout.repair', 'link.remove', 'node.archive', 'node.below', 'node.complete', 'node.delete', 'node.hide',
    'node.move', 'node.place', 'node.reopen', 'node.resize', 'node.restore', 'node.show', 'node.surface', 'nodes.action', 'nodes.move', 'nodes.send', 'project.merge', 'project.mute', 'todo.archive', 'todo.dismiss', 'todo.move', 'todo.place', 'todo.remove', 'todo.restore',
    'todo.send', 'todos.reorder', 'view.set']);
});

test('additive commands need no revision', () => {
  assert.equal(refusal({ type: 'item.add', id: 'pr', resourceId: 'pr-resource', pluginId: 'github.pull-request', data: {}, position: { x: 0, y: 0 }, links: [{ otherId: 'agent', kind: 'reference' }] }), undefined);
  assert.equal(refusal({ type: 'project.create', id: 'new-project', title: 'New', position: { x: 0, y: 0 } }), undefined);
  assert.equal(refusal({ type: 'attention.acknowledge', id: 'other', versions: { other: 1 } }), undefined);
});

test('a command that overwrites or removes work names itself and asks for the revision', () => {
  assert.equal(refusal({ type: 'node.move', id: 'other', position: { x: 1, y: 1 } }),
    'node.move needs expectedRevision: it overwrites positions the user may be changing. Pass the revision from workspace_read.');
  assert.match(refusal({ type: 'item.update', id: 'other', data: {} })!, /^item\.update needs expectedRevision: it replaces the item's data/);
  assert.match(refusal({ type: 'node.archive', id: 'other' })!, /^node\.archive needs expectedRevision/);
  assert.match(refusal({ type: 'link.remove', id: 'saved-link' })!, /^link\.remove needs expectedRevision/);
});

test('a link or to-do is revision-free only while it is new', () => {
  assert.equal(refusal({ type: 'link.save', link: { id: 'new-link', sourceId: 'agent', targetId: 'loose', kind: 'reference' } }), undefined);
  assert.match(refusal({ type: 'link.save', link: { id: 'saved-link', sourceId: 'agent', targetId: 'loose', kind: 'context' } })!, /^link\.save needs expectedRevision: it replaces a link that already exists/);
  assert.equal(refusal({ type: 'todo.save', todo: { id: 'new-todo', title: 'New' } }), undefined);
  assert.match(refusal({ type: 'todo.save', todo: { id: 'saved-todo', title: 'Renamed' } })!, /^todo\.save needs expectedRevision: it replaces a to-do that already exists/);
});

test('writing a to-do\'s context is revision-free for an agent, on a checklist or a map to-do, replacing or appending', () => {
  assert.equal(refusal({ type: 'todo.context', id: 'saved-todo', context: 'Next: rerun the backfill', mode: 'append' }), undefined);
  assert.equal(refusal({ type: 'todo.context', id: 'map:other', context: 'Summary', mode: 'replace' }), undefined);
  assert.equal(refusal({ type: 'todo.save', todo: { id: 'new-todo', title: 'New', context: 'Why this exists' } }), undefined);
  assert.match(refusal({ type: 'todo.save', todo: { id: 'saved-todo', title: 'Saved', context: 'Why this exists' } })!, /^todo\.save needs expectedRevision/);
  assert.match(COMMAND_REVISION_RULES['todo.context'].why, /never moves, completes or removes/);
});

test('adding to the list or to a first project is revision-free; taking away is not', () => {
  assert.equal(refusal({ type: 'node.todo', id: 'other', enabled: true }), undefined);
  assert.match(refusal({ type: 'node.todo', id: 'other', enabled: false })!, /^node\.todo needs expectedRevision/);
  assert.equal(refusal({ type: 'node.attach', id: 'loose', projectId: 'project' }), undefined);
  assert.match(refusal({ type: 'node.attach', id: 'other', projectId: 'project' })!, /^node\.attach needs expectedRevision/);
  assert.match(refusal({ type: 'node.attach', id: 'loose', projectId: null })!, /^node\.attach needs expectedRevision/);
});

test('an agent reports its own status without a revision, and nothing else about a node', () => {
  assert.equal(refusal({ type: 'node.update', id: 'agent', summary: 'Tests pass', activity: 'working', attention: 'input', attentionNote: 'Agent waiting' }), undefined);
  assert.equal(refusal({ type: 'attention.set', id: 'agent', source: 'agent', reason: 'input', note: 'Agent waiting' }), undefined);
  assert.match(refusal({ type: 'node.update', id: 'other', summary: 'Tests pass' })!, /^node\.update needs expectedRevision: it changes a node other than your own session/);
  assert.match(refusal({ type: 'node.update', id: 'agent', title: 'Renamed' })!, /^node\.update needs expectedRevision/);
  assert.match(refusal({ type: 'attention.set', id: 'other', source: 'agent', reason: 'input' })!, /^attention\.set needs expectedRevision/);
  assert.match(refusal({ type: 'node.update', id: 'agent', summary: 'Tests pass' }, { kind: 'agent', id: 'mcp-client' })!, /^node\.update needs expectedRevision/);
});

test('a batch is revision-free only when every member is', () => {
  const add = commandSchema.parse({ type: 'project.create', id: 'new-project', title: 'New', position: { x: 0, y: 0 } });
  const link = commandSchema.parse({ type: 'link.save', link: { id: 'new-link', sourceId: 'agent', targetId: 'loose', kind: 'reference' } });
  const move = commandSchema.parse({ type: 'node.move', id: 'other', position: { x: 1, y: 1 } });
  assert.equal(revisionRefusal([add, link], { state, actor: agent }), undefined);
  assert.match(revisionRefusal([add, move, link], { state, actor: agent })!, /^node\.move needs expectedRevision/);
});

test('requests outside the command union that take a revision are classified too', () => {
  assert.deepEqual(Object.entries(REQUEST_REVISION_RULES).map(([request, rule]) => [request, rule.free]),
    [['workspace_apply', 'per command'], ['workspace_create_item', true], ['workspace_run_skill', true], ['workspace_run skill.run', true], ['workspace_settings', false]]);
});

test('a stale command may move to the newest revision only while what it names is unchanged apart from session status', () => {
  const seen: WorkspaceState = { ...state, revision: 4, resources: [{ id: 'other-resource', pluginId: 'workspace.note', schemaVersion: 1, title: 'Other', data: { text: 'a' } }],
    links: [{ id: 'link', sourceId: 'agent', targetId: 'other', kind: 'reference', label: '' }] };
  const archive: WorkspaceCommand[] = [{ type: 'node.archive', id: 'other' }];
  const status = { ...seen, revision: 9, nodes: seen.nodes.map(node => node.id === 'other' ? { ...node, pose: 'gate' as const, summary: 'busy', indicators: [] } : node) };
  assert.deepEqual(changedSubjects(seen, status, archive), [], 'pose, summary and indicators are not what the user acted on');
  const started = { ...seen, revision: 9, nodes: seen.nodes.map(node => node.id === 'other' ? { ...node, activity: 'working' as const, attention: 'input' as const } : node) };
  assert.deepEqual(changedSubjects(seen, started, archive), ['other'], 'a session that started working or asking is not archived unseen');
  const elsewhere = { ...seen, revision: 9, nodes: seen.nodes.map(node => node.id === 'loose' ? { ...node, title: 'Renamed' } : node) };
  assert.deepEqual(changedSubjects(seen, elsewhere, archive), []);
  const renamed = { ...seen, revision: 9, nodes: seen.nodes.map(node => node.id === 'other' ? { ...node, title: 'Renamed' } : node) };
  assert.deepEqual(changedSubjects(seen, renamed, archive), ['other']);
  const edited = { ...seen, revision: 9, resources: [{ ...seen.resources[0], data: { text: 'b' } }] };
  assert.deepEqual(changedSubjects(seen, edited, archive), ['other'], 'the item behind the node counts');
  const archived = { ...seen, revision: 9, nodes: seen.nodes.filter(node => node.id !== 'other') };
  assert.deepEqual(changedSubjects(seen, archived, archive), ['other']);
  const relinked = { ...seen, revision: 9, links: [{ ...seen.links[0], kind: 'context' as const }] };
  assert.deepEqual(changedSubjects(seen, relinked, [{ type: 'link.remove', id: 'link' }]), ['link']);
  assert.deepEqual(changedSubjects(seen, relinked, [{ type: 'nodes.action', ids: ['agent', 'other'], action: 'archive' } as unknown as WorkspaceCommand]), []);
});

test('a stale user action lands on the newest workspace when only session status changed, and is refused when its subject changed', async () => {
  const conflict = () => Object.assign(new Error('Revision conflict'), { code: 'REVISION_CONFLICT' });
  const archive: WorkspaceCommand[] = [{ type: 'node.archive', id: 'other' }];
  let head: WorkspaceState = { ...state, revision: 6, nodes: state.nodes.map(node => node.id === 'other' ? { ...node, pose: 'gate' as const } : node) };
  const sent: number[] = [];
  const send = async (revision: number) => { sent.push(revision); if (revision !== head.revision) throw conflict(); return 'saved'; };
  assert.equal(await applyToLatest(state, archive, send, async () => head), 'saved');
  assert.deepEqual(sent, [4, 6]);
  head = { ...state, revision: 7, nodes: state.nodes.map(node => node.id === 'other' ? { ...node, title: 'Renamed' } : node) };
  await assert.rejects(applyToLatest(state, archive, send, async () => head), /changed elsewhere/);
  let revision = 10; const moving = async () => { revision++; throw conflict(); };
  await assert.rejects(applyToLatest(state, archive, moving, async () => ({ ...state, revision })), /Revision conflict/);
  assert.equal(revision, 10 + LATEST_RETRIES + 1, 'gives up after a bounded number of attempts');
  await assert.rejects(applyToLatest(state, archive, async () => { throw new Error('offline'); }, async () => head), /offline/);
});

test('commands that act on more than the ids they name say what else they act on', () => {
  assert.deepEqual(Object.entries(COMMAND_REVISION_RULES).filter(([, rule]) => 'actsOn' in rule).map(([type]) => type).sort(),
    ['attention.set', 'item.bind', 'item.convert', 'item.resolve', 'item.update', 'layout.repair', 'node.archive', 'node.below', 'node.delete', 'node.restore', 'node.surface', 'node.update',
      'nodes.action', 'nodes.send', 'project.merge', 'todo.move', 'todo.place', 'todo.send', 'todos.reorder', 'view.set']);
  const changes = (subjects: string[], extra: Partial<{ placed: string[]; retitled: string[]; todoOrder: boolean; view: boolean; status: string[]; started: string[] }> = {}) => ({ subjects, placed: [] as string[], retitled: [] as string[], todoOrder: false, view: false, status: [] as string[], started: [] as string[], ...extra });
  const stale = (commands: Record<string, unknown>[], changed: ReturnType<typeof changes>, actor: { kind: 'agent' | 'user'; id: string } = agent) =>
    staleConflicts(changed, commands.map(command => commandSchema.parse(command)), { state, actor });
  assert.deepEqual(stale([{ type: 'node.archive', id: 'project' }], changes(['other'])), ['other'], 'a project acts with its members');
  assert.deepEqual(stale([{ type: 'node.archive', id: 'other' }], changes(['agent'])), [], 'an item acts on itself only');
  assert.deepEqual(stale([{ type: 'node.archive', id: 'other' }], changes([], { status: ['other'] })), [], 'a recap does not hold an archive back');
  assert.deepEqual(stale([{ type: 'node.archive', id: 'other' }], changes([], { status: ['other'], started: ['other'] })), ['other'], 'a session that started working or asking is not stopped');
  assert.deepEqual(stale([{ type: 'node.delete', id: 'agent' }], changes(['saved-link'])), ['saved-link'], 'deleting removes the links it holds');
  assert.deepEqual(stale([{ type: 'layout.repair' }], changes(['loose'])), ['the map']);
  assert.deepEqual(stale([{ type: 'layout.repair' }], changes([])), []);
  assert.deepEqual(stale([{ type: 'todo.move', id: 'saved-todo', horizon: 'later', index: 0 }], changes([], { todoOrder: true })), ['the to-do order']);
  assert.deepEqual(stale([{ type: 'todo.move', id: 'saved-todo', horizon: 'done' }], changes([], { todoOrder: true })), [], 'ticking it renumbers nothing');
  assert.deepEqual(stale([{ type: 'view.set', view: { mode: 'workspace', todosOpen: false, archive: false } }], changes(['loose'], { view: true })), ['the view']);
  assert.deepEqual(stale([{ type: 'item.add', id: 'new', resourceId: 'new-r', pluginId: 'workspace.note', title: 'New', data: { text: 'n' }, links: [{ otherId: 'other', kind: 'reference' }] }], changes(['other'])), [], 'a free command never conflicts');
  assert.deepEqual(stale([{ type: 'node.update', id: 'agent', summary: 'Busy' }], changes(['agent'])), [], 'an agent reporting its own status is free');
  assert.deepEqual(stale([{ type: 'node.update', id: 'other', title: 'Renamed' }], changes(['other'])), ['other']);
  assert.deepEqual(stale([{ type: 'node.update', id: 'other', title: 'Renamed' }], changes([], { status: ['other'] })), [], 'a title is not status');
  assert.deepEqual(stale([{ type: 'attention.set', id: 'other', source: 'review', reason: null }], changes([], { status: ['other'] })), ['other'], 'attention on another node acts on its status');
  assert.deepEqual(stale([{ type: 'attention.set', id: 'agent', source: 'review', reason: null }], changes([], { status: ['agent'] })), [], 'a session clearing its own attention');
  assert.deepEqual(stale([{ type: 'todo.save', todo: { id: 'saved-todo', title: 'Back', completed: false, nodeIds: [] } }], changes(['saved-todo'])), ['saved-todo'], 'a conditional rule checks what it names');
});

test('what changed between two workspaces leaves out session status and counts the item behind a node', () => {
  const seen: WorkspaceState = { ...state, resources: [{ id: 'other-resource', pluginId: 'workspace.note', schemaVersion: 1, title: 'Other', data: { text: 'a' } }] };
  const status = { ...seen, nodes: seen.nodes.map(node => node.id === 'other' ? { ...node, summary: 'busy', activity: 'working' as const, attention: 'input' as const, attentionVersion: 3, recap: { text: 'r', at: '2026-12-03T00:00:00.000Z' } } : node) };
  assert.deepEqual(workspaceChanges(seen, status), { subjects: [], placed: [], retitled: [], todoOrder: false, view: false, status: ['other'], started: ['other'] });
  const recapped = { ...seen, nodes: seen.nodes.map(node => node.id === 'other' ? { ...node, summary: 'idle', recap: { text: 'r', at: '2026-12-03T00:00:00.000Z' } } : node) };
  assert.deepEqual(workspaceChanges(seen, recapped).started, [], 'a summary or recap is not a session starting');
  const scene = { ...seen, nodes: seen.nodes.map(node => node.id === 'other' ? { ...node, pose: 'gate' as const } : node) };
  assert.deepEqual(workspaceChanges(seen, scene).status, [], 'the scene is not recorded');
  const edited = { ...seen, resources: [{ ...seen.resources[0], data: { text: 'b' } }] };
  assert.deepEqual(workspaceChanges(seen, edited).subjects, ['other', 'other-resource']);
  const added = { ...seen, todos: [...seen.todos, { id: 'new-todo', title: 'New', completed: false, nodeIds: [] }] };
  assert.deepEqual(workspaceChanges(seen, added), { subjects: ['new-todo'], placed: [], retitled: [], todoOrder: true, view: false, status: [], started: [] });
});

test('what changed is read from the rows a commit wrote: a status-only commit on a large map reads one node', () => {
  const untouched = (id: string) => new Proxy({ id, title: id, position: { x: 0, y: 0 } }, { get: (target, name) => { if (name !== 'id') throw new Error(`read ${id}.${String(name)}`); return target.id; },
    ownKeys: () => { throw new Error(`listed ${id}`); } });
  const nodes = Array.from({ length: 3000 }, (_, index) => index === 5 ? { id: 'n5', title: 'n5', position: { x: 0, y: 0 }, summary: 'before' } : untouched(`n${index}`));
  const before = { ...emptyState(), revision: 1, nodes } as unknown as WorkspaceState;
  const after = { ...before, revision: 2, nodes: nodes.map(node => node.id === 'n5' ? { ...node, summary: 'after' } : node) } as unknown as WorkspaceState;
  const written = { nodes: new Set(['n5']), resources: new Set<string>(), links: new Set<string>(), todos: new Set<string>() };
  assert.deepEqual(workspaceChanges(before, after, written), { subjects: [], placed: [], retitled: [], todoOrder: false, view: false, status: ['n5'], started: [] });
});
