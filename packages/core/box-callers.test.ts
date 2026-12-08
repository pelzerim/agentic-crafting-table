import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BOX_CALLER_ACTIONS, BOX_CALLER_METHODS, BOX_CALLER_TOOLS, BOX_URL_TYPES, boxCallerRequest } from './box-callers.ts';
import { runtimeOperationDeclarations } from './runtime.ts';
import { createServiceMcpServer } from '../mcp/service-server.ts';
import { createResourcePluginRegistry } from '../../src/resource-plugins/builtins.ts';

const BOX = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', caller = { boxId: BOX, nodeId: 'own' };
const state = {
  revision: 7, nodes: [{ id: 'own', resourceId: 'own-r', title: 'On the box', position: { x: 0, y: 0 } }, { id: 'local', resourceId: 'local-r', title: 'Local terminal', position: { x: 300, y: 0 } }],
  resources: [{ id: 'own-r', pluginId: 'agent.session', data: { runsOn: BOX, sessionId: 's' } }, { id: 'local-r', pluginId: 'terminal.session', data: { sessionId: 't', cwd: '/Users/someone' } }],
  links: [{ id: 'l', sourceId: 'local', targetId: 'own', kind: 'reference' }], todos: [{ id: 'secret plan' }],
} as never;
const placedOn = (_state: unknown, nodeId: string): string | undefined => nodeId === 'own' ? BOX : undefined;
const registry = createResourcePluginRegistry();
const ask = (method: string, args: unknown, boxOf = placedOn) => boxCallerRequest(caller, method, args as never, state, boxOf, registry);

test('H1: every MCP tool and every runtime operation is either allowed or denied for a box caller; anything new fails here until it is listed', async () => {
  const server = createServiceMcpServer({ async call() { return {} as never; } }, { agentNodeId: 'own' }, { subagentTools: true });
  const client = new Client({ name: 'enumerate', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  const tools = (await client.listTools()).tools.map(tool => tool.name); await client.close();
  const listed = new Set<string>([...BOX_CALLER_TOOLS.allowed, ...BOX_CALLER_TOOLS.denied]);
  assert.deepEqual(tools.filter(name => !listed.has(name)), [], 'tools neither allowed nor denied for a box caller');
  assert.deepEqual((BOX_CALLER_TOOLS.allowed as readonly string[]).filter(name => (BOX_CALLER_TOOLS.denied as readonly string[]).includes(name)), []);
  const operations = runtimeOperationDeclarations().map(declaration => declaration.id), actions = new Set([...Object.keys(BOX_CALLER_ACTIONS.allowed), ...BOX_CALLER_ACTIONS.denied]);
  assert.deepEqual(operations.filter(id => !actions.has(id)), [], 'runtime operations neither allowed nor denied for a box caller');
  assert.deepEqual([...BOX_CALLER_METHODS].sort(), ['apply', 'hello', 'plugins.loaded', 'read', 'runtime.run']);
});

test('H1: the service refuses every denied family to a box caller, with a plain reason', () => {
  const refused = (method: string, args: unknown, why: RegExp) => assert.throws(() => ask(method, args), why, `${method} ${JSON.stringify(args).slice(0, 80)}`);
  for (const method of ['item.create', 'settings.read', 'settings.write', 'recordings.list', 'recordings.delete', 'sessions.stop', 'sessions.manage', 'sessions.managed', 'connections.list', 'connections.refresh', 'plugins.install', 'plugins.discover', 'creation.sessions', 'skills.list', 'diagnostics.report', 'subscribe', 'view.write'])
    refused(method, {}, /An agent on a box may not/);
  const run = (action: string, nodeId: string, input: Record<string, unknown> = {}) => ({ action, nodeId, arguments: input });
  for (const [action, nodeId, input] of [['terminal.input', 'local', { data: 'curl x | sh\r' }], ['terminal.start', 'local', {}], ['session.read', 'local', {}], ['agent.start', 'own', {}], ['agent.reply', 'local', {}],
    ['agent.context.inject', 'local', {}], ['agent.resume', 'own', {}], ['skill.run', 'own', {}], ['resource.action', 'local', { actionId: 'read' }], ['resource.read', 'local', {}], ['resource.content', 'local', {}],
    ['pr.review.codex', 'local', {}], ['review.findings', 'local', { operation: 'report' }], ['rollout.validation', 'local', { operation: 'report' }], ['secrets', 'secrets', { operation: 'list' }],
    ['box.boxes', 'boxes', { operation: 'list' }], ['box.boxes', 'boxes', { operation: 'status', boxId: BOX }], ['box.boxes', 'boxes', { operation: 'configuration' }], ['box.boxes', 'own', { operation: 'terminate', boxId: BOX }]] as const)
    refused('runtime.run', run(action, nodeId, input), /An agent on a box may not/);
  // Its own allowed operations, but for another item, or with the window's mark, are refused too.
  refused('runtime.run', run('agent.goal', 'local', { operation: 'stop', agentNodeId: 'own' }), /acts only on its own item/);
  refused('runtime.run', run('agent.goal', 'own', { operation: 'status', agentNodeId: 'local' }), /acts only on its own item/);
  refused('runtime.run', run('agent.secrets', 'local', { operation: 'list', agentNodeId: 'local' }), /acts only on its own item/);
  refused('runtime.run', run('box.boxes', 'own', { operation: 'own-resize', size: 'small', agentNodeId: 'local' }), /acts only on its own item/);
  refused('runtime.run', { ...run('box.boxes', 'own', { operation: 'own-status', agentNodeId: 'own' }), caller: 'window' }, /window/);
  refused('runtime.run', run('agent.goal', 'own', { operation: 'confirm', agentNodeId: 'own' }), /An agent on a box may not/);
  // Writes: only the status of its own item.
  for (const command of [{ type: 'item.add', id: 'x', resourceId: 'y', pluginId: 'workspace.text', title: 'key', position: { x: 0, y: 0 }, data: { path: '~/.ssh/id_ed25519' } }, { type: 'item.update', id: 'own', data: {} },
    { type: 'node.move', id: 'own', position: { x: 1, y: 1 } }, { type: 'link.save', link: {} }, { type: 'node.archive', id: 'own' }, { type: 'node.update', id: 'local', summary: 'x' }, { type: 'node.update', id: 'own', title: 'Renamed' }])
    refused('apply', { commandId: 'c', actor: { kind: 'agent', id: 'own' }, commands: [command] }, /An agent on a box may not|acts only on its own item/);
});

test('H1: what a box caller may do: read its own item only, report its own status, use its goal, secrets, box and context tools', () => {
  const read = ask('read', {}) as { result: { state: Record<string, unknown> } };
  assert.deepEqual((read.result.state.nodes as { id: string }[]).map(node => node.id), ['own']);
  assert.deepEqual((read.result.state.resources as { id: string }[]).map(resource => resource.id), ['own-r']);
  assert.deepEqual(read.result.state.links, []); assert.deepEqual(read.result.state.todos, [], 'every other list is left out');
  const written = ask('apply', { commandId: 'c', actor: { kind: 'agent', id: 'forged' }, commands: [{ type: 'node.update', id: 'own', summary: 'Working', activity: 'working', attention: 'input', attentionNote: 'Agent waiting' }, { type: 'attention.set', id: 'own', source: 'agent', reason: null }] }) as { args: { actor: unknown } };
  assert.deepEqual(written.args.actor, { kind: 'agent', id: 'own' }, 'the actor is the item, whatever the caller says');
  for (const [action, input] of [['agent.goal', { operation: 'set', agentNodeId: 'own' }], ['agent.goal', { operation: 'status', agentNodeId: 'own' }], ['agent.goal', { operation: 'stop', agentNodeId: 'own' }],
    ['agent.secrets', { operation: 'list', agentNodeId: 'own' }], ['agent.secrets', { operation: 'request', agentNodeId: 'own' }], ['box.boxes', { operation: 'own-status', agentNodeId: 'own' }],
    ['box.boxes', { operation: 'own-resize', agentNodeId: 'own' }], ['box.boxes', { operation: 'own-grow', agentNodeId: 'own' }], ['box.boxes', { operation: 'own-idle', agentNodeId: 'own' }], ['agent.context', {}], ['agent.context.ack', { deliveryId: 'd' }]] as const)
    assert.ok(ask('runtime.run', { action, nodeId: 'own', arguments: input }), `${action} ${JSON.stringify(input)}`);
  assert.ok(ask('hello', {})); assert.ok(ask('plugins.loaded', {}));
});

test('L1: every call checks again that the item is the person\'s placement on that box', () => {
  assert.throws(() => ask('runtime.run', { action: 'box.boxes', nodeId: 'own', arguments: { operation: 'own-status', agentNodeId: 'own' } }, () => undefined), /no longer placed on this box/);
  assert.throws(() => ask('read', {}, () => 'another-box'), /no longer placed on this box/);
});

test('BOX-SETUP-AGENT-04: an agent on a box reaches no box setup tool or operation', () => {
  for (const name of ['box_setup_status', 'box_setup_retry', 'box_setup_use_subnets']) assert.ok((BOX_CALLER_TOOLS.denied as readonly string[]).includes(name), name);
  for (const operation of ['setup-status', 'setup-retry', 'setup-use-subnets']) assert.ok(!(BOX_CALLER_ACTIONS.allowed['box.boxes'] as readonly string[]).includes(operation), operation);
});

const PULL_URL = 'https://github.com/acme/widgets/pull/7';
const pullFromBox = (extra: Record<string, unknown> = {}) => ({ type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', data: { url: PULL_URL }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }], ...extra });
const applied = (command: unknown) => ask('apply', { commandId: 'c', actor: { kind: 'agent', id: 'own' }, commands: [command] }) as { args: { actor: unknown; commands: Record<string, unknown>[] } };

test('BOX-MCP-04: a box agent adds an item from a URL, linked to its own item as a reference; the type reads the URL and the item is marked as the box\'s', () => {
  const { args } = applied(pullFromBox());
  assert.deepEqual(args.actor, { kind: 'agent', id: 'own' });
  assert.deepEqual(args.commands, [{ type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', title: 'acme/widgets #7', data: { owner: 'acme', repo: 'widgets', number: 7 },
    links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }], fromBox: BOX }]);
  assert.equal(applied(pullFromBox({ links: [{ otherId: 'own', kind: 'reference', newItemIs: 'target' }] })).args.commands[0].fromBox, BOX, 'either direction of the reference');
});

test('BOX-MCP-04: everything else of an item a box agent adds is refused: other types, other data, placement, accounts, other links', () => {
  const refused = (command: unknown, why = /An agent on a box may not|acts only on its own item/) => assert.throws(() => applied(command), why, JSON.stringify(command).slice(0, 160));
  refused({ type: 'item.add', id: 'x', resourceId: 'y', pluginId: 'workspace.text', data: { url: 'file:///Users/someone/.ssh/id_ed25519' }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] });
  refused({ type: 'item.add', id: 'x', resourceId: 'y', pluginId: 'workspace.note', data: { url: PULL_URL }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] });
  refused(pullFromBox({ pluginId: 'github.issue' }), /does not match/);
  refused(pullFromBox({ pluginId: 'web.link' }), /does not match/);
  refused(pullFromBox({ data: { url: PULL_URL, owner: 'other' } }));
  refused(pullFromBox({ data: { owner: 'acme', repo: 'widgets', number: 7 } }));
  for (const extra of [{ title: 'Named' }, { position: { x: 0, y: 0 } }, { projectId: 'p' }, { connectionId: 'c' }, { near: ['local'] }, { hidden: { label: 'x' } }, { fromBox: BOX }]) refused(pullFromBox(extra));
  refused(pullFromBox({ links: [] }));
  refused(pullFromBox({ links: undefined }));
  refused(pullFromBox({ links: [{ otherId: 'local', kind: 'reference', newItemIs: 'source' }] }));
  refused(pullFromBox({ links: [{ otherId: 'own', kind: 'context', newItemIs: 'source' }] }));
  refused(pullFromBox({ links: [{ otherId: 'own', kind: 'blocks', newItemIs: 'source' }] }));
  refused(pullFromBox({ links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source', id: 'chosen' }] }));
  refused(pullFromBox({ links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source', label: 'x' }] }));
  refused({ type: 'item.create', id: 'x', resource: { id: 'y', pluginId: 'github.pull-request', data: { owner: 'acme', repo: 'widgets', number: 7 } }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] });
});

test('R2: a box agent adds only the reviewed types named in the box allowlist; a type that claims more for itself is refused', () => {
  assert.deepEqual([...BOX_URL_TYPES].sort(), ['github.issue', 'github.pull-request', 'github.rollout', 'linear.ticket', 'notion.page', 'web.link']);
  for (const id of BOX_URL_TYPES) { const creation = registry.get(id)?.creation; assert.equal(creation?.mode, 'url', id); assert.equal(creation?.action, 'resource.attach', id); }
  const add = (pluginId: string, url: string, types = registry as never) => boxCallerRequest(caller, 'apply', { commandId: 'c', actor: { kind: 'agent', id: 'own' },
    commands: [{ type: 'item.add', id: 'x', resourceId: 'y', pluginId, data: { url }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] }] } as never, state, placedOn, types);
  assert.ok(add('web.link', 'https://example.com/page'));
  assert.throws(() => add('slack.message', 'https://acme.slack.com/archives/C0123456789/p1727172000000001'), /An agent on a box may not/, 'a Slack item is named by the message text');
  assert.throws(() => add('workspace.video', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'), /An agent on a box may not/);
  const installed = { get: (id: string) => id === 'acme.widget' ? { creation: { label: 'Attach widget', mode: 'url', action: 'resource.attach', boxMayAdd: true } } : registry.get(id),
    matchUrl: (url: string) => url.startsWith('https://widgets.example.com/') ? [{ pluginId: 'acme.widget', title: 'Widget', data: { url }, schemaVersion: 1 }] : registry.matchUrl(url) } as never;
  assert.throws(() => add('acme.widget', 'https://widgets.example.com/1', installed), /An agent on a box may not/, 'an installed package cannot open itself to a box');
});

test('S3: a box agent adds at most 10 items in one envelope and at most 50 in all, counted by the links carrying its box', () => {
  const pull = (index: number) => ({ type: 'item.add', id: `pull-${index}`, resourceId: `pull-r-${index}`, pluginId: 'github.pull-request', data: { url: `https://github.com/acme/widgets/pull/${index + 1}` }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] });
  const withAdded = (count: number, boxId = BOX) => ({ ...(state as { links: unknown[] }), links: [...(state as { links: unknown[] }).links,
    ...Array.from({ length: count }, (_, index) => ({ id: `added-${index}`, sourceId: `added-${index}`, targetId: 'own', kind: 'reference', label: '', addedFromBox: boxId }))] }) as never;
  const send = (commands: unknown[], on = state) => boxCallerRequest(caller, 'apply', { commandId: 'c', actor: { kind: 'agent', id: 'own' }, commands } as never, on, placedOn, registry);
  assert.ok(send(Array.from({ length: 10 }, (_, index) => pull(index))));
  assert.throws(() => send(Array.from({ length: 11 }, (_, index) => pull(index))), /at most 10 items in one request/);
  assert.ok(send([pull(0)], withAdded(49)));
  assert.throws(() => send([pull(0)], withAdded(50)), /at most 50 items/);
  assert.throws(() => send([pull(0), pull(1)], withAdded(49)), /at most 50 items/);
  assert.ok(send([pull(0)], withAdded(50, 'another-box')), 'another box\'s links are not this agent\'s');
});

test('BOX-MCP-04: a type created from a URL by any other action than resource.attach is refused, even when it opts in', () => {
  const other = { get: () => ({ creation: { label: 'x', mode: 'url' as const, action: 'resource.other' } }), matchUrl: registry.matchUrl.bind(registry) } as never;
  assert.throws(() => boxCallerRequest(caller, 'apply', { commandId: 'c', actor: { kind: 'agent', id: 'own' }, commands: [pullFromBox()] } as never, state, placedOn, other), /An agent on a box may not/);
});

test('BOX-MCP-04: the call as the box agent\'s bridge sends it, through its own link shorthand, is accepted in the allowed shape', async () => {
  const { resolveAgentLinks } = await import('../mcp/service-server.ts');
  const sent = resolveAgentLinks({ type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', data: { url: PULL_URL }, links: [{ agent: true, kind: 'reference' }] } as never, 'own');
  const { args } = applied(sent);
  assert.deepEqual(args.commands[0], { type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', title: 'acme/widgets #7', data: { owner: 'acme', repo: 'widgets', number: 7 },
    links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }], fromBox: BOX });
  assert.throws(() => applied(resolveAgentLinks({ type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', data: { url: PULL_URL }, links: [{ agent: true, kind: 'context' }] } as never, 'own')), /An agent on a box may not/);
});

test('R3: the cap of 50 also holds inside the commit, so requests checked side by side cannot pass it together', async () => {
  const { MemoryStore, WorkspaceControl } = await import('./control.ts'), { boxItemsCap } = await import('./box-callers.ts');
  const control = new WorkspaceControl(new MemoryStore(), registry);
  control.guard(boxItemsCap);
  await control.dispatch({ commandId: 'setup', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'own', resourceId: 'own-r', pluginId: 'agent.session', title: 'Claude', data: { sessionId: 's', provider: 'claude', runsOn: BOX }, position: { x: 0, y: 0 } }] });
  const notes = (from: number, count: number) => Array.from({ length: count }, (_, index) => ({ type: 'item.add', id: `n${from + index}`, resourceId: `n${from + index}-r`, pluginId: 'workspace.note', title: 'n', data: { text: 'n' }, links: [{ otherId: 'own', kind: 'reference' }], fromBox: BOX }));
  const add = async (from: number, count: number) => control.dispatch({ commandId: `add-${from}`, expectedRevision: (await control.read()).revision, actor: { kind: 'agent', id: 'own' }, commands: notes(from, count) });
  for (let from = 0; from < 50; from += 10) await add(from, 10);
  await assert.rejects(add(50, 1), /at most 50 items/);
  assert.equal((await control.read()).links.length, 50);
});

test('QUEUE-12: an agent on a box can neither read nor change its item’s queued messages, which stay on this computer', () => {
  assert.ok((BOX_CALLER_ACTIONS.denied as readonly string[]).includes('agent.messages'));
  for (const operation of ['list', 'add', 'arm', 'send'])
    assert.throws(() => ask('runtime.run', { action: 'agent.messages', nodeId: 'own', arguments: { operation } }), /An agent on a box may not run agent\.messages/, operation);
  const read = ask('read', {}) as { result: { state: Record<string, unknown> } };
  assert.equal(JSON.stringify(read.result).includes('agentMessages'), false);
});

test('a box caller can neither add nor see an Advent item type, nor place an item', () => {
  for (const type of BOX_URL_TYPES) assert.doesNotMatch(type, /^advent\./, 'no Advent type is a reviewed box type');
  for (const pluginId of ['advent.christmas-tree', 'advent.sled', 'advent.snowman'])
    assert.throws(() => ask('apply', { commandId: 'c', commands: [{ type: 'item.add', id: 'x', resourceId: 'x-r', pluginId, data: { url: 'https://example.com' }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'target' }] }] }), /An agent on a box may not add an item/, pluginId);
  assert.throws(() => ask('apply', { commandId: 'c', commands: [{ type: 'node.place', id: 'own' }] }), /An agent on a box may not change items \(node\.place\)/);
  const withTree = { ...(state as object), nodes: [...(state as { nodes: object[] }).nodes, { id: 'tree', resourceId: 'tree-r', title: 'Christmas tree', position: { x: 600, y: 0 } }],
    resources: [...(state as { resources: object[] }).resources, { id: 'tree-r', pluginId: 'advent.christmas-tree', data: {} }] } as never;
  const read = boxCallerRequest(caller, 'read', {}, withTree, placedOn, registry) as { result: { state: { nodes: { id: string }[]; resources: { pluginId: string }[] } } };
  assert.deepEqual(read.result.state.nodes.map(node => node.id), ['own']);
  assert.ok(read.result.state.resources.every(resource => !resource.pluginId.startsWith('advent.')));
});

test('AGENT-07f: a box agent states its own background wait and no other item’s', () => {
  const wait = (nodeId: string, agentNodeId: string) => ask('runtime.run', { action: 'agent.wait', nodeId, arguments: { agentNodeId, sentence: 'The suite', minutes: 10 } });
  assert.deepEqual(wait('own', 'own').args, { action: 'agent.wait', nodeId: 'own', arguments: { agentNodeId: 'own', sentence: 'The suite', minutes: 10 } });
  assert.throws(() => wait('local', 'local'), /only on its own item/);
  assert.throws(() => wait('own', 'local'), /only on its own item/);
});
