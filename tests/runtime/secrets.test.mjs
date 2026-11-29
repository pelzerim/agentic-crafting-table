import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';

const standalone = resolve('dist/supervisor-node'), agent = resolve('tests/fixtures/goal-agent.mjs');
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);

async function until(fn, waitingFor = 'a condition', timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 50)); }
  throw new Error(`Timed out waiting for ${waitingFor}`);
}
/** The standalone supervisor under plain Node with a home folder of its own; `keepSecretsInFile` is the option a supervisor
 * on another machine runs with. */
async function startStandalone(directory, keepSecretsInFile) {
  // The variable is set either way: only the argument may turn the file on.
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--goal-instruction-interval-ms=0', ...(keepSecretsInFile ? ['--keep-secrets-in-file'] : [])], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb', ACT_SUPERVISOR_SECRETS_FILE: '1' } });
  let diagnostic = ''; child.stderr.on('data', data => { diagnostic += data; });
  const client = await until(() => connectSupervisor(directory).catch(() => { if (child.exitCode !== null) throw new Error(diagnostic); return undefined; }));
  return { client, async stop() { client.close(); if (child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } } };
}
async function fixture(t, keepSecretsInFile = false) {
  const supervisorDirectory = await mkdtemp(join(tmpdir(), 'craft-secret-supervisor-')), folder = await mkdtemp(join(tmpdir(), 'craft-secret-folder-'));
  const sessionId = randomUUID(), native = randomUUID();
  const hook = [process.execPath, resolve('dist/agent-hook.cjs'), join(supervisorDirectory, 'no-workspace-service'), 'node-1', sessionId, native, supervisorDirectory];
  const args = [agent, '--hook', JSON.stringify(hook), '--native', native, '--show-env', 'DEPLOY_TOKEN'];
  const launch = { sessionId, requestId: sessionId, nodeId: 'node-1', workspaceId: 'test-workspace', executable: process.execPath, args, continueArgs: [...args, '--resume'], cwd: folder, cols: 100, rows: 30 };
  const state = { supervisor: await startStandalone(supervisorDirectory, keepSecretsInFile) };
  t.after(async () => { await state.supervisor.stop(); await rm(supervisorDirectory, { recursive: true, force: true }); await rm(folder, { recursive: true, force: true }); });
  const output = async () => (await state.supervisor.client.call('sessions.read', { sessionId, history: true })).chunks.map(chunk => chunk.data).join('');
  const goal = () => state.supervisor.client.call('goals.status', { sessionId });
  await writeFile(join(folder, 'check.cjs'), `const fs = require('fs'); const done = fs.existsSync('progress') ? Number(fs.readFileSync('progress', 'utf8')) : 0; process.exit(done >= Number(process.argv[2]) ? 0 : 1);\n`);
  return { supervisorDirectory, folder, sessionId, launch, state, output, goal, secretsFile: join(supervisorDirectory, 'secrets.json'),
    provide: environment => state.supervisor.client.call('secrets.provide', { sessionId, environment }),
    check: turns => ({ argv: [process.execPath, join(folder, 'check.cjs'), String(turns)], timeoutSeconds: 30 }),
    restart: async () => { await state.supervisor.stop(); state.supervisor = await startStandalone(supervisorDirectory, keepSecretsInFile); } };
}
/** Every file under `directory`, searched for `text`. */
async function filesHolding(directory, text) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if ((await readFile(path)).includes(text)) found.push(path);
  }
  return found;
}

test('a local supervisor holds a session’s secrets in memory only; after its restart a goal’s relaunch waits until a client provides them again', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  await f.provide({ DEPLOY_TOKEN: 'first-sentinel-value' });
  await f.state.supervisor.client.call('sessions.launch', f.launch);
  await until(async () => (await f.output()).includes('READY'));
  assert.match(await f.output(), new RegExp(`ENV DEPLOY_TOKEN=${hash('first-sentinel-value')}`), 'the granted name is in the session’s environment');
  assert.equal(existsSync(f.secretsFile), false);
  assert.deepEqual(await filesHolding(f.supervisorDirectory, 'first-sentinel-value'), [], 'no file on this computer holds the value');
  await f.state.supervisor.client.call('goals.set', { sessionId: f.sessionId, text: 'Finish two turns', check: f.check(2), limits: { iterations: 10, hours: 1, repeats: 3 } });
  await until(async () => existsSync(join(f.folder, 'progress')));
  await f.restart();
  await new Promise(done => setTimeout(done, 1500));
  const waiting = (await f.state.supervisor.client.call('sessions.read', { sessionId: f.sessionId })).session;
  assert.equal(waiting.state, 'starting', 'the relaunch waits for its secrets');
  assert.equal(waiting.launchedWithSecrets, true);
  assert.doesNotMatch(await f.output(), /RESUMED/);
  await f.provide({ DEPLOY_TOKEN: 'rotated-sentinel-value' });
  await until(async () => (await f.output()).includes('RESUMED'));
  assert.match(await f.output(), new RegExp(`RESUMED\\s+ENV DEPLOY_TOKEN=${hash('rotated-sentinel-value')}`), 'the relaunch uses the set provided now');
  const met = await until(async () => { const goal = await f.goal(); return goal.state === 'met' && goal; });
  assert.equal(met.lastCheck.exitCode, 0);
  assert.equal(existsSync(f.secretsFile), false);
});

test('a session nobody provided secrets for starts and relaunches without waiting', { timeout: 60_000 }, async t => {
  const f = await fixture(t);
  await f.state.supervisor.client.call('sessions.launch', f.launch);
  await until(async () => (await f.output()).includes('READY'));
  assert.match(await f.output(), /ENV DEPLOY_TOKEN=none/);
  assert.equal((await f.state.supervisor.client.call('sessions.read', { sessionId: f.sessionId })).session.launchedWithSecrets, undefined);
});

test('with the file option a supervisor keeps the secrets in one file only its user reads: replaced on change, a withdrawn one deleted, gone when the session ends', { timeout: 90_000 }, async t => {
  const f = await fixture(t, true);
  await f.provide({ DEPLOY_TOKEN: 'file-sentinel-value', OTHER_TOKEN: 'other-sentinel-value' });
  assert.equal(statSync(f.secretsFile).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(f.secretsFile, 'utf8')), { [f.sessionId]: { DEPLOY_TOKEN: 'file-sentinel-value', OTHER_TOKEN: 'other-sentinel-value' } });
  await f.state.supervisor.client.call('sessions.launch', f.launch);
  await until(async () => (await f.output()).includes('READY'));
  await f.provide({ DEPLOY_TOKEN: 'changed-sentinel-value' });
  assert.deepEqual(JSON.parse(await readFile(f.secretsFile, 'utf8')), { [f.sessionId]: { DEPLOY_TOKEN: 'changed-sentinel-value' } }, 'the changed value replaced the old and the withdrawn one is gone');
  assert.equal(statSync(f.secretsFile).mode & 0o777, 0o600);
  await f.state.supervisor.client.call('goals.set', { sessionId: f.sessionId, text: 'Finish two turns', check: f.check(2), limits: { iterations: 10, hours: 1, repeats: 3 } });
  await until(async () => existsSync(join(f.folder, 'progress')));
  await f.restart();
  await until(async () => (await f.output()).includes('RESUMED'), 'the relaunch after the restart');
  assert.match(await f.output(), new RegExp(`RESUMED\\s+ENV DEPLOY_TOKEN=${hash('changed-sentinel-value')}`), 'after a restart the file serves the relaunch with no client');
  await until(async () => (await f.goal()).state === 'met', 'the goal to be met');
  await f.state.supervisor.client.call('sessions.stop', { sessionId: f.sessionId });
  await until(async () => (await f.state.supervisor.client.call('sessions.read', { sessionId: f.sessionId })).session.state === 'exited', 'the session to end');
  await until(async () => !existsSync(f.secretsFile), 'the secrets file to go');
  assert.deepEqual(await filesHolding(f.supervisorDirectory, 'sentinel-value'), []);
});
