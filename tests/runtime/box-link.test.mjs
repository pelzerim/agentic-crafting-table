import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { readWorkspaceSecret, workspacePaths } from '../../packages/workspace-service/paths.ts';
import { SqliteStore } from '../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../packages/core/control.ts';
import { SessionCoordinator } from '../../packages/workspace-service/sessions.ts';
import { BoxLink } from '../../packages/remote-boxes/link.ts';

const standalone = resolve('dist/supervisor-node'), forwarder = resolve('tests/fixtures/socket-forwarder.mjs');
async function until(fn, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 50)); }
  throw new Error('Timed out');
}
async function startStandalone(directory) {
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--keep-secrets-in-file'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  let diagnostic = ''; child.stderr.on('data', data => { diagnostic += data; });
  const client = await until(() => connectSupervisor(directory).catch(() => { if (child.exitCode !== null) throw new Error(diagnostic); return undefined; }));
  return { client, async stop() { client.close(); if (child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } } };
}

test('BOX-LINK-03: a supervisor behind a forwarded socket registers with the session coordinator and a session launches through it, also after the link drops', { timeout: 60_000 }, async t => {
  const localDirectory = await mkdtemp(join(tmpdir(), 'craft-box-local-')), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-box-remote-')), workspace = await mkdtemp(join(tmpdir(), 'craft-box-ws-'));
  const linkDirectory = await mkdtemp('/tmp/act-link-');
  const local = await startStandalone(localDirectory), box = await startStandalone(boxDirectory);
  const store = new SqliteStore(join(workspace, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinator = new SessionCoordinator(store, control, { directory: localDirectory, executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  // ssh stand-in: the link's own process management, ready probe and reconnect, with a forwarder in place of ssh.
  const forwarders = [];
  const paths = { keyFile: '/unused', knownHostsFile: join(linkDirectory, 'known_hosts'), controlPath: join(linkDirectory, 'ctl'), localSocket: join(linkDirectory, 'box.sock') };
  const link = new BoxLink(paths, { boxId: 'b0b0b0b0-0000-4000-8000-000000000001', machineId: 'machine-1', remoteSocket: workspacePaths(boxDirectory).socket, proxyCommand: ['unused'] },
    { backoffMs: [100], readyPollMs: 20, spawn: (_command, args) => { const [local, remote] = args[args.indexOf('-L') + 1].split(/:(?=\/)/); const child = spawn(process.execPath, [forwarder, local, remote], { stdio: ['pipe', 'pipe', 'pipe'] }); forwarders.push(child); return child; } });
  t.after(async () => { link.stop(); await coordinator.close(); store.close(); await local.stop(); await box.stop();
    for (const folder of [localDirectory, boxDirectory, workspace, linkDirectory]) await rm(folder, { recursive: true, force: true }); });
  link.start();
  await until(() => link.state === 'connected');
  coordinator.addSupervisor('box-1', { socket: paths.localSocket, token: readWorkspaceSecret(workspacePaths(boxDirectory).token) });
  const launch = (id, script) => ({ requestId: id, nodeId: `node-${id}`, action: 'terminal.create', supervisorId: 'box-1',
    launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'test-workspace', executable: '/bin/sh', args: ['-c', script], cwd: boxDirectory, cols: 80, rows: 24 },
    commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'terminal.session', title: id, position: { x: 0, y: 0 }, data: { sessionId: id, workspaceId: 'test-workspace', shell: '/bin/sh', cwd: boxDirectory } }] });
  await coordinator.launchPrepared(launch('on-box', 'echo ok'));
  const read = await until(async () => { const value = await coordinator.runtime.call('sessions.read', { sessionId: 'on-box' }); return value.session.state === 'exited' && value; });
  assert.match(read.chunks.map(chunk => chunk.data).join(''), /ok/);
  assert.deepEqual((await box.client.call('sessions.list')).map(session => session.id), ['on-box'], 'the session runs on the box supervisor');
  assert.deepEqual((await local.client.call('sessions.list')).map(session => session.id), [], 'not on this computer');
  forwarders[0].kill('SIGTERM');
  await until(() => link.state === 'not connected');
  await until(() => link.state === 'connected');
  assert.equal(forwarders.length, 2, 'the link started again');
  await coordinator.launchPrepared(launch('after-drop', 'echo again'));
  const again = await until(async () => { const value = await coordinator.runtime.call('sessions.read', { sessionId: 'after-drop' }); return value.session.state === 'exited' && value; });
  assert.match(again.chunks.map(chunk => chunk.data).join(''), /again/);
});

test('a session launches on a box while the local supervisor cannot be started, as in the live script', { timeout: 60_000 }, async t => {
  const boxDirectory = await mkdtemp(join(tmpdir(), 'craft-box-remote-')), workspace = await mkdtemp(join(tmpdir(), 'craft-box-ws-'));
  const box = await startStandalone(boxDirectory);
  const store = new SqliteStore(join(workspace, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinator = new SessionCoordinator(store, control, { directory: join(workspace, 'no-local-supervisor'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  t.after(async () => { await coordinator.close(); store.close(); await box.stop(); for (const folder of [boxDirectory, workspace]) await rm(folder, { recursive: true, force: true }); });
  coordinator.addSupervisor('box-1', { socket: workspacePaths(boxDirectory).socket, token: readWorkspaceSecret(workspacePaths(boxDirectory).token) });
  await coordinator.launchPrepared({ requestId: 'only-box', nodeId: 'node-only-box', action: 'terminal.create', supervisorId: 'box-1',
    launch: { sessionId: 'only-box', requestId: 'only-box', nodeId: 'node-only-box', workspaceId: 'test-workspace', executable: '/bin/sh', args: ['-c', 'echo ok'], cwd: boxDirectory, cols: 80, rows: 24 },
    commands: [{ type: 'item.add', id: 'node-only-box', resourceId: 'resource-only-box', pluginId: 'terminal.session', title: 'only-box', position: { x: 0, y: 0 }, data: { sessionId: 'only-box', workspaceId: 'test-workspace', shell: '/bin/sh', cwd: boxDirectory } }] });
  const read = await until(async () => { const value = await coordinator.runtime.call('sessions.read', { sessionId: 'only-box' }); return value.session.state === 'exited' && value; });
  assert.match(read.chunks.map(chunk => chunk.data).join(''), /ok/);
});
