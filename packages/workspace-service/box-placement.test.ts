import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from './server.ts';
import { connectWorkspace } from './client.ts';
import { prepareWorkspace } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';

const BOX = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
async function service(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'act-box-placement-')), paths = prepareWorkspace(join(directory, 'runtime'));
  // A stand-in local supervisor with no sessions; no box supervisor is connected, so nothing starts anywhere.
  const runtime = await serveLocal(paths.socket, paths.secret, method => method === 'hello' ? { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' } : method.endsWith('.list') || method === 'sessions.managed' ? [] : {});
  const running = await startWorkspaceService(directory, undefined, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, { assignments: [], reviews: {}, workflows: {} });
  const client = await connectWorkspace(directory);
  t.after(async () => { client.close(); await running.close(); await runtime.close(); await rm(directory, { recursive: true, force: true }); });
  return { client };
}
const create = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Agent', position: { x: 0, y: 0 }, data: { provider: 'claude', ...data }, ...extra });
const apply = (commands: unknown[], actor: { kind: string; id: string }, expectedRevision?: number) => ({ commandId: randomUUID(), actor, commands, ...(expectedRevision === undefined ? {} : { expectedRevision }) });

test('BOX-RUNTIME-02: an agent cannot choose where an agent runs: creating with runsOn, from an agent or any caller but the window, is refused', async t => {
  const { client } = await service(t);
  for (const data of [{ runsOn: BOX, task: 'x' }, { boxSetupFor: 'agent', task: 'x' }, { runsOn: BOX, resumeNativeSessionId: randomUUID(), cwd: '/home/ubuntu' }]) {
    await assert.rejects(client.call('item.create', create(data, { placedBy: 'agent-node' })), /Only the person chooses where an agent runs/, JSON.stringify(data));
    await assert.rejects(client.call('item.create', create(data)), /Only the person chooses where an agent runs/, 'no caller is the window but the window');
  }
  // The window's own create is placed and goes on to the launch, which fails here only because no box is connected.
  await assert.rejects(client.call('item.create', { ...create({ runsOn: BOX, task: 'x' }), caller: 'window' }), error => !/Only the person/.test((error as Error).message));
});

test('BOX-RUNTIME-02: no command of an agent, a provider or the system sets, changes or removes runsOn on an agent item', async t => {
  const { client } = await service(t);
  const revision = async () => { const read = await client.call<{ revision?: number; state?: { revision: number } }>('read'); return read.revision ?? read.state!.revision; };
  const agentNode = randomUUID(), resourceId = randomUUID(), local = { provider: 'claude', sessionId: randomUUID(), cwd: '/tmp' };
  await client.call('apply', apply([{ type: 'item.add', id: agentNode, resourceId, pluginId: 'agent.session', title: 'Local agent', position: { x: 0, y: 0 }, data: local }], { kind: 'user', id: 'desktop' }));
  for (const kind of ['agent', 'provider', 'system']) {
    await assert.rejects(client.call('apply', apply([{ type: 'item.update', id: agentNode, data: { ...local, cwd: '/home/ubuntu', runsOn: BOX } }], { kind, id: 'someone' }, await revision())), /Only the person chooses where an agent runs/, `item.update by ${kind}`);
    await assert.rejects(client.call('apply', apply([{ type: 'item.add', id: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Copy', position: { x: 400, y: 0 }, data: { ...local, sessionId: randomUUID(), runsOn: BOX } }], { kind, id: 'someone' })), /Only the person chooses/, `item.add by ${kind}`);
  }
  // The same envelope replayed under its id gives the same refusal, not a landed change.
  const replay = apply([{ type: 'item.update', id: agentNode, data: { ...local, runsOn: BOX } }], { kind: 'agent', id: 'someone' }, await revision());
  await assert.rejects(client.call('apply', replay), /Only the person chooses/);
  await assert.rejects(client.call('apply', replay), /Only the person chooses/);
});

test('only the box package gets the placements and the box callers; every other package gets neither', async () => {
  const { boxOnlyServices } = await import('./box-placements.ts');
  const services = { placements: { place: async () => {} }, boxCallers: {} };
  assert.deepEqual(Object.keys(boxOnlyServices('box', services)), ['placements', 'boxCallers']);
  for (const pluginId of ['github', 'code.review', 'notes', 'boxes']) assert.deepEqual(boxOnlyServices(pluginId, services), {});
});
