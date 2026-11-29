import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SupervisorConnection, connectSupervisor } from '../../packages/session-runtime/client.ts';
import { SupervisorRouter } from '../../packages/session-runtime/supervisors.ts';
import { JournaledHookReader } from '../../packages/workspace-service/journaled-hooks.ts';
import { readWorkspaceSecret, workspacePaths } from '../../packages/workspace-service/paths.ts';

const standalone = resolve('dist/supervisor-node');

async function until(fn, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 25)); }
  throw new Error('Timed out waiting for supervisor state');
}

/** Starts the standalone supervisor under this plain Node, with a home folder of its own so no real profile is read. */
async function startStandalone(directory) {
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs')], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  let diagnostic = ''; child.stderr.on('data', data => { diagnostic += data; });
  const client = await until(() => connectSupervisor(directory).catch(() => { if (child.exitCode !== null) throw new Error(diagnostic); return undefined; }));
  return { child, client, address: { socket: workspacePaths(directory).socket, token: readWorkspaceSecret(workspacePaths(directory).token) },
    async stop() { client.close(); if (child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } } };
}

const launch = (directory, sessionId, script) => ({ sessionId, requestId: `launch-${sessionId}`, nodeId: `node-${sessionId}`, workspaceId: 'test-workspace',
  executable: '/bin/sh', args: ['-c', script], cwd: directory, cols: 80, rows: 24 });
const text = snapshot => snapshot.chunks.map(chunk => chunk.data).join('');

test('the standalone supervisor runs under plain Node: hello carries its protocol and a shell prints through it', async () => {
  const manifest = JSON.parse(await readFile(join(standalone, 'manifest.json'), 'utf8'));
  const directory = await mkdtemp(join(tmpdir(), 'craft-standalone-')), supervisor = await startStandalone(directory);
  try {
    assert.equal(process.versions.electron, undefined, 'this test runs under plain Node');
    const hello = await supervisor.client.call('hello');
    assert.equal(hello.protocol, manifest.protocol);
    await supervisor.client.call('sessions.launch', launch(directory, 'echo', `echo ok`));
    const done = await until(async () => { const value = await supervisor.client.call('sessions.read', { sessionId: 'echo' }); return value.session.state === 'exited' && value; });
    assert.match(text(done), /ok/);
    assert.equal(done.session.exitCode, 0);
  } finally { await supervisor.stop(); await rm(directory, { recursive: true, force: true }); }
});

test('two supervisors: each session\'s calls reach its own, and the second one\'s hooks arrive in order and once when nothing stops between handling and acknowledging, also across a dropped connection', async () => {
  const localDirectory = await mkdtemp(join(tmpdir(), 'craft-two-local-')), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-two-box-'));
  const local = await startStandalone(localDirectory);
  let box = await startStandalone(boxDirectory);
  const router = new SupervisorRouter(new SupervisorConnection(local.address));
  const handled = [];
  let reader;
  try {
    router.add('box-1', new SupervisorConnection(box.address));
    router.bind('on-box', 'box-1');
    const shell = 'while read line; do echo "got:$line"; done';
    await router.call('sessions.launch', launch(localDirectory, 'on-local', shell));
    await router.call('sessions.launch', launch(boxDirectory, 'on-box', shell));
    assert.equal((await local.client.call('sessions.list')).map(session => session.id).join(), 'on-local');
    assert.equal((await box.client.call('sessions.list')).map(session => session.id).join(), 'on-box');
    assert.deepEqual((await router.call('sessions.list')).map(session => session.id), ['on-local', 'on-box']);

    await router.call('sessions.input', { sessionId: 'on-local', data: 'here\r' });
    await router.call('sessions.input', { sessionId: 'on-box', data: 'there\r' });
    await until(async () => text(await box.client.call('sessions.read', { sessionId: 'on-box' })).includes('got:there'));
    await until(async () => text(await local.client.call('sessions.read', { sessionId: 'on-local' })).includes('got:here'));
    assert.ok(!text(await box.client.call('sessions.read', { sessionId: 'on-box' })).includes('got:here'));

    await router.call('sessions.resize', { sessionId: 'on-box', cols: 120, rows: 40 });
    assert.equal((await box.client.call('sessions.read', { sessionId: 'on-box' })).session.cols, 120);
    assert.equal((await local.client.call('sessions.read', { sessionId: 'on-local' })).session.cols, 80);

    await router.call('sessions.stop', { sessionId: 'on-box' });
    await until(async () => (await box.client.call('sessions.read', { sessionId: 'on-box' })).session.state === 'exited');
    assert.equal((await local.client.call('sessions.read', { sessionId: 'on-local' })).session.state, 'running');

    // The hook command on the second machine reports there; the workspace side reads the journal.
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    const hook = async name => {
      const child = spawn(process.execPath, [join(standalone, 'agent-hook.cjs'), '--supervisor', boxDirectory, 'node-on-box', processSessionId, nativeSessionId],
        { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: boxDirectory } });
      let stdout = ''; child.stdout.on('data', data => { stdout += data; });
      child.stdin.end(JSON.stringify({ hook_event_name: name, session_id: nativeSessionId }));
      const [code] = await once(child, 'exit'); assert.equal(code, 0);
      return stdout;
    };
    const handle = async event => { handled.push(event.event); return event.event === 'UserPromptSubmit' ? { sessionTitle: 'Named by the table' } : {}; };
    reader = new JournaledHookReader(new SupervisorConnection(box.address), handle, { pollMs: 50 });
    await hook('SessionStart'); reader.start(); await hook('UserPromptSubmit');
    await until(() => handled.length === 2);
    assert.deepEqual(handled, ['SessionStart', 'UserPromptSubmit']);
    await until(async () => (await box.client.call('hooks.read', {})).events.length === 0);

    // The connection drops with the second supervisor; events are made before it comes back.
    await box.stop();
    box = await startStandalone(boxDirectory);
    assert.match(await hook('UserPromptSubmit'), /Named by the table/, 'the reply held on the supervisor survives its restart');
    await hook('Stop');
    await until(() => handled.length === 4);
    reader.stop();
    await hook('Stop');
    reader = new JournaledHookReader(new SupervisorConnection(box.address), handle, { pollMs: 50 }); reader.start();
    await until(() => handled.length === 5);
    await new Promise(done => setTimeout(done, 300));
    assert.deepEqual(handled, ['SessionStart', 'UserPromptSubmit', 'UserPromptSubmit', 'Stop', 'Stop']);
  } finally {
    reader?.stop(); router.close(); await local.stop(); await box.stop();
    await rm(localDirectory, { recursive: true, force: true }); await rm(boxDirectory, { recursive: true, force: true });
  }
});
