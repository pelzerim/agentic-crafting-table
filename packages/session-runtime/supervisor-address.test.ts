import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SupervisorConnection, connectSupervisorAt } from './client.ts';
import { SUPERVISOR_PROTOCOL } from './protocol.ts';
import { serveLocal } from '../workspace-service/local-rpc.ts';
import { prepareWorkspace } from '../workspace-service/paths.ts';

test('a supervisor that is already running is reached by its socket and token, never started', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-address-'));
  const paths = prepareWorkspace(directory);
  const server = await serveLocal(paths.socket, paths.secret, method => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method === 'ping') return 'remote';
    throw new Error('Unexpected fixture request');
  });
  const connection = new SupervisorConnection({ socket: paths.socket, token: paths.secret });
  try {
    assert.equal(await connection.call('ping'), 'remote');
    await assert.rejects(connectSupervisorAt({ socket: paths.socket, token: 'f'.repeat(64) }));
  } finally { connection.close(); await server.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a supervisor speaking another protocol is refused', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-protocol-'));
  const paths = prepareWorkspace(directory);
  const server = await serveLocal(paths.socket, paths.secret, method => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL + 1, service: 'sessions' };
    throw new Error('Unexpected fixture request');
  });
  try {
    await assert.rejects(connectSupervisorAt({ socket: paths.socket, token: paths.secret }), /Incompatible session supervisor/);
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }); }
});
