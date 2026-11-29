import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from './server.ts';
import { connectWorkspace } from './client.ts';
import { prepareWorkspace } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';

test('the Settings secrets operation is refused unless the window calls it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-runtime-callers-'));
  const service = await startWorkspaceService(directory), client = await connectWorkspace(directory);
  try {
    const secretId = '00000000-0000-4000-8000-000000000001';
    // "Agents may act for you" is on by default and lifts none of these.
    for (const operation of [{ operation: 'list' }, { operation: 'add', name: 'MINE', source: { kind: 'keychain', value: 'v' } }, { operation: 'update', secretId, source: { kind: 'command', argv: ['/bin/echo', 'x'] } },
      { operation: 'remove', secretId }, { operation: 'confirm', secretId, argv: ['/bin/echo', 'x'] }, { operation: 'grant', secretId, kind: 'agent', nodeId: 'me' }, { operation: 'withdraw', secretId, kind: 'agent', nodeId: 'me' },
      { operation: 'answer', requestId: '00000000-0000-4000-8000-000000000002', secretId }, { operation: 'place', nodeId: 'me' }, { operation: 'check', secretId }])
      await assert.rejects(client.call('runtime.run', { action: 'secrets', nodeId: 'secrets', arguments: operation }), /only for the window/);
    assert.deepEqual(await client.call('runtime.run', { action: 'secrets', nodeId: 'secrets', arguments: { operation: 'list' }, caller: 'window' }), { secrets: [], targets: [], requests: [], waiting: [] });
  } finally { client.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});

test('only the window accepts a goal: confirm through agent.goal is refused to every other caller, whatever node it names', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-runtime-callers-')), paths = prepareWorkspace(join(directory, 'runtime'));
  // Real local IPC, a stand-in supervisor with no sessions: nothing starts here.
  const runtime = await serveLocal(paths.socket, paths.secret, method => method === 'hello' ? { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' } : method.endsWith('.list') || method === 'sessions.managed' ? [] : {});
  const service = await startWorkspaceService(directory, undefined, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, { assignments: [], reviews: {}, workflows: {} });
  const client = await connectWorkspace(directory);
  try {
    await assert.rejects(client.call('runtime.run', { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'confirm' } }), /only for the window/);
    await assert.rejects(client.call('runtime.run', { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'confirm' }, caller: 'window' }), error => !/only for the window/.test((error as Error).message));
    await assert.rejects(client.call('runtime.run', { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'status' } }), error => !/only for the window/.test((error as Error).message), 'reading a goal stays open to agents');
  } finally { client.close(); await service.close(); await runtime.close(); await rm(directory, { recursive: true, force: true }); }
});

test('every box operation that changes something is refused to callers other than the window; reading is not', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-runtime-callers-'));
  const service = await startWorkspaceService(directory), client = await connectWorkspace(directory);
  try {
    const boxId = '00000000-0000-4000-8000-000000000003';
    for (const operation of [{ operation: 'configure', region: 'xx-test-1' }, { operation: 'create' }, { operation: 'start', boxId }, { operation: 'stop', boxId }, { operation: 'resize', boxId, size: 'large' },
      { operation: 'grow', boxId, diskGb: 300 }, { operation: 'market', boxId, market: 'on-demand' }, { operation: 'move', boxId }, { operation: 'restart', boxId }, { operation: 'terminate', boxId }, { operation: 'idle', boxId, minutes: 5 },
      { operation: 'connect', boxId }, { operation: 'disconnect', boxId }, { operation: 'retry', boxId }, { operation: 'inventory' }])
      await assert.rejects(client.call('runtime.run', { action: 'box.boxes', nodeId: 'boxes', arguments: operation }), /only for the window/, operation.operation);
    assert.deepEqual(await client.call('runtime.run', { action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'list' } }), []);
    await assert.rejects(client.call('runtime.run', { action: 'box.boxes', nodeId: 'boxes', arguments: { operation: 'start', boxId }, caller: 'window' }), /No such box/);
  } finally { client.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});
