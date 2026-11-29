import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { readWorkspaceSecret, workspacePaths } from '../../packages/workspace-service/paths.ts';
import { SqliteStore } from '../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../packages/core/control.ts';
import { SessionCoordinator } from '../../packages/workspace-service/sessions.ts';
import { BoxPlacements } from '../../packages/workspace-service/box-placements.ts';

const standalone = resolve('dist/supervisor-node');
async function until(fn, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 50)); }
  throw new Error('Timed out');
}
async function startStandalone(directory) {
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--keep-secrets-in-file'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  let printed = ''; child.stdout.on('data', data => { printed += data; }); child.stderr.on('data', data => { printed += data; });
  (await until(() => connectSupervisor(directory).catch(() => undefined))).close();
  return { get printed() { return printed; }, async stop() { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } } };
}

test('a box agent\'s secrets go to the box it launches on before it launches, never to the supervisor on this computer', { timeout: 60_000 }, async t => {
  const localDirectory = await mkdtemp(join(tmpdir(), 'craft-route-local-')), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-route-box-')), workspace = await mkdtemp(join(tmpdir(), 'craft-route-ws-'));
  const local = await startStandalone(localDirectory), box = await startStandalone(boxDirectory);
  const store = new SqliteStore(join(workspace, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinator = new SessionCoordinator(store, control, { directory: localDirectory, executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  t.after(async () => { await coordinator.close(); store.close(); await local.stop(); await box.stop(); for (const folder of [localDirectory, boxDirectory, workspace]) await rm(folder, { recursive: true, force: true }); });
  const value = 'route-sentinel-0123456789', boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
  coordinator.secrets = { resolve: async () => ({ environment: { DEPLOY_TOKEN: value }, resolved: ['DEPLOY_TOKEN'], missing: [] }), launched: async () => {} };
  coordinator.boxSecrets = placements;
  coordinator.addSupervisor(boxId, { socket: workspacePaths(boxDirectory).socket, token: readWorkspaceSecret(workspacePaths(boxDirectory).token) });
  const id = 'routed-agent';
  placements.place(await control.read(), `node-${id}`, boxId);
  await coordinator.launchPrepared({ requestId: id, nodeId: `node-${id}`, action: 'agent.create', supervisorId: boxId,
    launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'box:test', executable: '/bin/sh', args: ['-c', 'sleep 20'], cwd: boxDirectory, cols: 80, rows: 24 },
    commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'agent.session', title: id, position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: id, runsOn: boxId, cwd: boxDirectory } }] });
  assert.match(readFileSync(join(boxDirectory, 'secrets.json'), 'utf8'), new RegExp(value), 'the box supervisor holds the set');
  assert.equal(existsSync(join(localDirectory, 'secrets.json')), false);
  const localClient = await connectSupervisor(localDirectory);
  try { assert.deepEqual(await localClient.call('secrets.names', { sessionId: id }), { names: [] }, 'the supervisor on this computer never got it'); } finally { localClient.close(); }
  await coordinator.resendSecrets();
  const again = await connectSupervisor(localDirectory);
  try { assert.deepEqual(await again.call('secrets.names', { sessionId: id }), { names: [] }, 'nor on a resend'); } finally { again.close(); }
  assert.ok(!local.printed.includes(value) && !box.printed.includes(value));
});

test('a set the box supervisor refuses is reported with the supervisor\'s reason, never with a value', { timeout: 60_000 }, async t => {
  const boxDirectory = await mkdtemp(join(tmpdir(), 'craft-route-refused-')), workspace = await mkdtemp(join(tmpdir(), 'craft-route-refused-ws-'));
  const box = await startStandalone(boxDirectory);
  const store = new SqliteStore(join(workspace, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinator = new SessionCoordinator(store, control, { directory: join(workspace, 'no-local'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  t.after(async () => { await coordinator.close(); store.close(); await box.stop(); for (const folder of [boxDirectory, workspace]) await rm(folder, { recursive: true, force: true }); });
  const value = 'refused-sentinel-0123456789', boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
  // A name the app keeps for itself, as the live run's first throwaway name was.
  coordinator.secrets = { resolve: async () => ({ environment: { ACT_LIVE_THROWAWAY: value }, resolved: ['ACT_LIVE_THROWAWAY'], missing: [] }), launched: async () => {} };
  coordinator.boxSecrets = placements;
  coordinator.addSupervisor(boxId, { socket: workspacePaths(boxDirectory).socket, token: readWorkspaceSecret(workspacePaths(boxDirectory).token) });
  const id = 'refused-agent', written = [], write = process.stderr.write;
  placements.place(await control.read(), `node-${id}`, boxId);
  process.stderr.write = (chunk, ...rest) => { written.push(String(chunk)); return write.call(process.stderr, chunk, ...rest); };
  try {
    await coordinator.launchPrepared({ requestId: id, nodeId: `node-${id}`, action: 'agent.create', supervisorId: boxId,
      launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'box:test', executable: '/bin/sh', args: ['-c', 'true'], cwd: boxDirectory, cols: 80, rows: 24 },
      commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'agent.session', title: id, position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: id, runsOn: boxId, cwd: boxDirectory } }] });
  } finally { process.stderr.write = write; }
  const line = written.find(text => text.includes('did not take the secrets'));
  assert.match(line ?? '', /ACT_LIVE_THROWAWAY is used by the app/);
  assert.ok(!written.join('').includes(value));
});
