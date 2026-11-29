import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from './server.ts';
import { WorkspaceClient, connectWorkspace } from './client.ts';
import { connectSocket, serveLocal } from './local-rpc.ts';
import { prepareWorkspace, workspacePaths } from './paths.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';
import { BOX_PLACEMENTS_STORAGE, BoxPlacements } from './box-placements.ts';

const BOX = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
async function service(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'act-box-callers-')), paths = prepareWorkspace(join(directory, 'runtime'));
  const runtime = await serveLocal(paths.socket, paths.secret, method => method === 'hello' ? { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' } : method.endsWith('.list') || method === 'sessions.managed' ? [] : {});
  const running = await startWorkspaceService(directory, undefined, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, { assignments: [], reviews: {}, workflows: {} });
  const person = await connectWorkspace(directory);
  const asBox = async (token: string) => new WorkspaceClient(await connectSocket(workspacePaths(directory).socket), token);
  t.after(async () => { person.close(); await running.close(); await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  return { running, person, asBox };
}

test('H1: a caller with a box token is held to the box allowlist by the service itself, whatever its bridge would do', async t => {
  const { running, person, asBox } = await service(t);
  const token = running.boxCallers.issue(BOX, 'own');
  assert.match(token, /^[a-f0-9]{64}$/);
  const box = await asBox(token);
  t.after(() => box.close());
  assert.ok(await box.call('hello'), 'the handshake answers');
  // The item is not placed on that box, so even its allowed tools are closed.
  await assert.rejects(box.call('runtime.run', { action: 'agent.goal', nodeId: 'own', arguments: { operation: 'status', agentNodeId: 'own' } }), /no longer placed on this box/);
  for (const [method, args] of [['settings.read', {}], ['settings.write', {}], ['item.create', {}], ['recordings.list', {}], ['connections.list', {}], ['sessions.stop', { sessionId: 'x' }],
    ['runtime.run', { action: 'terminal.input', nodeId: 'local', arguments: { data: 'x' } }], ['runtime.run', { action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'list' } }]] as const)
    await assert.rejects(box.call(method, args), /An agent on a box may not|no longer placed/, method);
  running.boxCallers.revoke(token);
  const revoked = await asBox(token);
  t.after(() => revoked.close());
  await assert.rejects(revoked.call('hello'), /authentication failed/);
  assert.ok(await person.call('settings.read'), 'the person\'s own connection is unchanged');
});

test('the box tools are refused by the service when the item they name is not the caller\'s', async t => {
  const { person } = await service(t);
  await assert.rejects(person.call('runtime.run', { action: 'box.boxes', nodeId: 'agent', arguments: { operation: 'own-status', agentNodeId: 'someone-else' } }), /only on the box the calling agent runs on/);
});

/** The person's map with an agent placed on the box and private items beside it, and a client holding that box's token. */
async function placedBox(t: test.TestContext) {
  const { running, person, asBox } = await service(t), user = { kind: 'user', id: 'test' };
  const { state } = await person.call<{ state: { revision: number } }>('read');
  await person.call('apply', { commandId: 'setup', expectedRevision: state.revision, actor: user, commands: [
    { type: 'project.create', id: 'project', title: 'Payroll', summary: 'PRIVATE PROJECT GOAL', position: { x: 0, y: 0 } },
    { type: 'item.add', id: 'own', resourceId: 'own-r', pluginId: 'agent.session', title: 'Claude', data: { sessionId: 'native', provider: 'claude', workspaceId: 'w', runsOn: BOX }, projectId: 'project', position: { x: 200, y: 0 } },
    { type: 'item.add', id: 'secret', resourceId: 'secret-r', pluginId: 'workspace.note', title: 'PRIVATE NOTE TITLE', data: { text: 'PRIVATE NOTE BODY' }, projectId: 'project', position: { x: 2000, y: 2000 } },
    { type: 'item.add', id: 'file', resourceId: 'file-r', pluginId: 'workspace.text', title: 'credentials.txt', data: { path: '/Users/someone/PRIVATE/credentials.txt' }, position: { x: 2400, y: 2000 }, links: [{ otherId: 'secret', kind: 'reference' }] },
    { type: 'todo.save', todo: { id: 'todo', title: 'PRIVATE TODO', nodeIds: [] } },
  ] });
  new BoxPlacements(running.store.pluginStorage(BOX_PLACEMENTS_STORAGE)).place((await person.call<{ state: never }>('read')).state, 'own', BOX);
  const box = await asBox(running.boxCallers.issue(BOX, 'own'));
  t.after(() => box.close());
  return { person, box };
}
const PRIVATE = /PRIVATE|secret-r|file-r|credentials/;

test('B1: what a box caller gets back from apply is its own item and the items that envelope added, never the rest of the map', async t => {
  const { box } = await placedBox(t), actor = { kind: 'agent', id: 'own' };
  const status = await box.call<{ state: { nodes: { id: string }[] } }>('apply', { commandId: 'status', actor, commands: [{ type: 'node.update', id: 'own', summary: 'Working' }] });
  assert.doesNotMatch(JSON.stringify(status), PRIVATE);
  assert.deepEqual(status.state.nodes.map(node => node.id), ['own']);
  const added = await box.call<{ state: { nodes: { id: string }[]; links: { sourceId: string; targetId: string }[] }; replayed: boolean }>('apply', { commandId: 'pull', actor, commands: [
    { type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', data: { url: 'https://github.com/acme/widgets/pull/7' }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] }] });
  assert.doesNotMatch(JSON.stringify(added), PRIVATE);
  assert.deepEqual(added.state.nodes.map(node => node.id).sort(), ['own', 'pull']);
  assert.deepEqual(added.state.links.map(link => [link.sourceId, link.targetId]), [['pull', 'own']], 'the link it saved, for its link report');
  const replay = await box.call<{ replayed: boolean }>('apply', { commandId: 'pull', actor, commands: [
    { type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', data: { url: 'https://github.com/acme/widgets/pull/7' }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] }] });
  assert.equal(replay.replayed, true); assert.doesNotMatch(JSON.stringify(replay), PRIVATE);
  assert.doesNotMatch(JSON.stringify(await box.call('read')), PRIVATE, 'read neither: no other item, no view');
});

test('R1: a URL the person already has comes back to the box as the item\'s id, type and title, never the person\'s notes on it', async t => {
  const { person, box } = await placedBox(t);
  const { state } = await person.call<{ state: { revision: number } }>('read');
  await person.call('apply', { commandId: 'mine', expectedRevision: state.revision, actor: { kind: 'user', id: 'test' }, commands: [
    { type: 'item.add', id: 'mine', resourceId: 'mine-r', pluginId: 'github.pull-request', title: 'acme/widgets #7', data: { owner: 'acme', repo: 'widgets', number: 7 }, position: { x: 4000, y: 0 } },
    { type: 'node.update', id: 'mine', summary: 'PRIVATE SUMMARY', attention: 'input', attentionNote: 'PRIVATE NOTE' },
  ] });
  const reply = await box.call<{ state: { nodes: Record<string, unknown>[]; resources: Record<string, unknown>[] } }>('apply', { commandId: 'again', actor: { kind: 'agent', id: 'own' }, commands: [
    { type: 'item.add', id: 'again', resourceId: 'again-r', pluginId: 'github.pull-request', data: { url: 'https://github.com/acme/widgets/pull/7' }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] }] });
  assert.doesNotMatch(JSON.stringify(reply), PRIVATE);
  const added = reply.state.nodes.find(node => node.id === 'again')!;
  assert.deepEqual(Object.keys(added).sort(), ['id', 'resourceId', 'title']);
  assert.deepEqual(reply.state.resources.find(resource => resource.id === added.resourceId), { id: 'mine-r', pluginId: 'github.pull-request', title: 'acme/widgets #7' });
  const copied = (await person.call<{ state: { nodes: { id: string; attention: string; attentionNote?: string; summary: string }[] } }>('read')).state.nodes.find(node => node.id === 'again')!;
  assert.equal(copied.attentionNote, undefined, 'the box\'s node does not take the person\'s note, so no context carries it either');
  assert.notEqual(copied.summary, 'PRIVATE SUMMARY');
});

test('LIVE-MCP-BOARD: the service log names what each box apply answered with and every refusal of a box caller, one clean line each', async t => {
  const { box } = await placedBox(t), actor = { kind: 'agent', id: 'own' }, lines: string[] = [], write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => { lines.push(String(chunk)); return (write as (...input: unknown[]) => boolean)(chunk, ...rest); }) as typeof process.stderr.write;
  t.after(() => { process.stderr.write = write; });
  await box.call('apply', { commandId: 'pull', actor, commands: [
    { type: 'item.add', id: 'pull', resourceId: 'pull-r', pluginId: 'github.pull-request', data: { url: 'https://github.com/acme/widgets/pull/7' }, links: [{ otherId: 'own', kind: 'reference', newItemIs: 'source' }] }] });
  await assert.rejects(box.call('apply', { commandId: 'text', actor, commands: [{ type: 'item.add', id: 'x', resourceId: 'y', pluginId: 'workspace.text', data: { url: 'https://example.com/\u001b[2Jx' }, links: [{ otherId: 'own', kind: 'reference' }] }] }));
  await assert.rejects(box.call('settings.read', {}));
  const logged = lines.join('').split('\n').filter(line => line.startsWith(`box ${BOX.slice(0, 8)} `));
  assert.deepEqual(logged, [`box ${BOX.slice(0, 8)} apply answered with nodes own,pull`,
    `box ${BOX.slice(0, 8)} refused apply: An agent on a box may not add an item other than one from a URL, with data { url } and linked to its own item as a reference: it reaches only its own item and its own box.`,
    `box ${BOX.slice(0, 8)} refused settings.read: An agent on a box may not call settings.read: it reaches only its own item and its own box.`]);
});
