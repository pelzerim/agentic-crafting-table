import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { readWorkspaceSecret, workspacePaths } from '../../packages/workspace-service/paths.ts';
import { SqliteStore } from '../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../packages/core/control.ts';
import { SessionCoordinator } from '../../packages/workspace-service/sessions.ts';
import { installScript, readSupervisorBundle } from '../../packages/remote-boxes/install.ts';
import { BoxPlacements } from '../../packages/workspace-service/box-placements.ts';

const standalone = resolve('dist/supervisor-node');
async function until(fn, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 50)); }
  throw new Error('Timed out');
}
/** Every file under a folder, as bytes. */
const filesUnder = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));

test('SECRET-05 on a box: granted values reach the box supervisor\'s 0600 file over its connection, a rotation arrives without a relaunch, a withdrawn grant is removed, and no value is in any other output', { timeout: 60_000 }, async t => {
  const boxDirectory = await mkdtemp(join(tmpdir(), 'craft-box-secrets-')), workspace = await mkdtemp(join(tmpdir(), 'craft-box-secrets-ws-'));
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--keep-secrets-in-file'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: boxDirectory, SHELL: '/bin/sh', ACT_DATA_DIR: boxDirectory, TERM: 'dumb' } });
  let printed = ''; child.stdout.on('data', data => { printed += data; }); child.stderr.on('data', data => { printed += data; });
  const store = new SqliteStore(join(workspace, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinator = new SessionCoordinator(store, control, { directory: join(workspace, 'no-local-supervisor'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  t.after(async () => { await coordinator.close(); store.close(); if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } for (const folder of [boxDirectory, workspace]) await rm(folder, { recursive: true, force: true }); });
  (await until(() => connectSupervisor(boxDirectory).catch(() => undefined))).close();
  const first = 'box-secret-first-0123456789', second = 'box-secret-rotated-9876543210';
  let current = { environment: { DEPLOY_TOKEN: first }, resolved: ['DEPLOY_TOKEN'], missing: [] };
  coordinator.secrets = { resolve: async () => current, launched: async () => {} };
  const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
  coordinator.boxSecrets = placements;
  coordinator.addSupervisor(boxId, { socket: workspacePaths(boxDirectory).socket, token: readWorkspaceSecret(workspacePaths(boxDirectory).token) });
  const id = 'agent-on-box', launch = { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'box:test', executable: '/bin/sh', args: ['-c', 'sleep 30'], cwd: boxDirectory, cols: 80, rows: 24 };
  placements.place(await control.read(), `node-${id}`, boxId);
  await coordinator.launchPrepared({ requestId: id, nodeId: `node-${id}`, action: 'agent.create', supervisorId: boxId, launch,
    commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'agent.session', title: id, position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: id, runsOn: boxId, cwd: boxDirectory } }] });
  const running = await until(async () => { const value = await coordinator.runtime.call('sessions.read', { sessionId: id }); return value.session.state === 'running' && value.session; });
  const file = join(boxDirectory, 'secrets.json');
  assert.equal(statSync(file).mode & 0o777, 0o600); assert.equal(statSync(boxDirectory).mode & 0o777, 0o700);
  assert.match(readFileSync(file, 'utf8'), new RegExp(first));

  current = { environment: { DEPLOY_TOKEN: second }, resolved: ['DEPLOY_TOKEN'], missing: [] };
  await coordinator.resendSecrets(boxId);
  assert.match(readFileSync(file, 'utf8'), new RegExp(second)); assert.doesNotMatch(readFileSync(file, 'utf8'), new RegExp(first));
  const after = (await coordinator.runtime.call('sessions.read', { sessionId: id })).session;
  assert.deepEqual([after.state, after.pid], ['running', running.pid], 'the rotated value arrived without a relaunch');

  current = { environment: {}, resolved: [], missing: [] };
  await coordinator.resendSecrets(boxId);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /DEPLOY_TOKEN/, 'a withdrawn grant is removed on the box');

  // Nothing else holds a value: the supervisor's output, its journal and every other file on the box, the workspace, the
  // launch's argv and the box's install script.
  const outputs = { printed, argv: JSON.stringify(launch), install: installScript(readSupervisorBundle(standalone), 60) };
  for (const path of [...filesUnder(boxDirectory).filter(path => path !== file), ...filesUnder(workspace)]) outputs[path] = readFileSync(path).toString('latin1');
  for (const [where, text] of Object.entries(outputs)) for (const value of [first, second]) assert.ok(!text.includes(value), `${value} in ${where}`);
});
