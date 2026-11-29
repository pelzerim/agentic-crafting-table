import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';

const standalone = resolve('dist/supervisor-node'), agent = resolve('tests/fixtures/goal-agent.mjs');

async function until(fn, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 50)); }
  throw new Error('Timed out waiting for goal state');
}
/** The standalone supervisor under plain Node, with a home folder of its own so no real profile is read. */
async function startStandalone(directory) {
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs'), '--goal-instruction-interval-ms=0'], { stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  let diagnostic = ''; child.stderr.on('data', data => { diagnostic += data; });
  const client = await until(() => connectSupervisor(directory).catch(() => { if (child.exitCode !== null) throw new Error(diagnostic); return undefined; }));
  return { child, client, async stop() { client.close(); if (child.exitCode === null && child.signalCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; } } };
}
/** A session of the stand-in agent whose hooks report as a local Claude session's do: to the workspace service (absent
 * here) and, for its turns, to this supervisor. */
async function fixture(t) {
  const supervisorDirectory = await mkdtemp(join(tmpdir(), 'craft-goal-supervisor-')), folder = await mkdtemp(join(tmpdir(), 'craft-goal-folder-'));
  const sessionId = randomUUID(), native = randomUUID();
  const hook = [process.execPath, resolve('dist/agent-hook.cjs'), join(supervisorDirectory, 'no-workspace-service'), 'node-1', sessionId, native, supervisorDirectory];
  const args = [agent, '--hook', JSON.stringify(hook), '--native', native];
  const launch = { sessionId, requestId: sessionId, nodeId: 'node-1', workspaceId: 'test-workspace', executable: process.execPath, args, continueArgs: [...args, '--resume'], cwd: folder, cols: 100, rows: 30 };
  const state = { supervisor: await startStandalone(supervisorDirectory) };
  t.after(async () => { await state.supervisor.stop(); await rm(supervisorDirectory, { recursive: true, force: true }); await rm(folder, { recursive: true, force: true }); });
  const output = async () => { const read = await state.supervisor.client.call('sessions.read', { sessionId, history: true }); return read.chunks.map(chunk => chunk.data).join(''); };
  const goal = () => state.supervisor.client.call('goals.status', { sessionId });
  return { supervisorDirectory, folder, sessionId, launch, state, output, goal,
    /** A check that passes once the agent has finished `turns` turns. It is a script file, so its argument list holds no
     * shell syntax of its own: run through a shell, an extra argument such as `; touch <file>` would run. */
    check: (turns, ...extra) => ({ argv: [process.execPath, join(folder, 'check.cjs'), String(turns), ...extra], timeoutSeconds: 30 }),
    async started() {
      await writeFile(join(folder, 'check.cjs'), `const fs = require('fs'); fs.writeFileSync('check-argv.json', JSON.stringify(process.argv.slice(2))); const done = fs.existsSync('progress') ? Number(fs.readFileSync('progress', 'utf8')) : 0; process.exit(done >= Number(process.argv[2]) ? 0 : 1);\n`);
      await state.supervisor.client.call('sessions.launch', launch); await until(async () => (await output()).includes('READY'));
    } };
}

test('a goal is met on its third check: the supervisor gives the stand-in agent the result twice, from its own hooks, and its check argument with a command separator runs no shell', { timeout: 60_000 }, async t => {
  const f = await fixture(t), marker = join(f.folder, 'created-by-a-shell');
  await f.started();
  await f.state.supervisor.client.call('goals.set', { sessionId: f.sessionId, text: 'Finish two turns', check: f.check(2, `; touch ${marker}`), limits: { iterations: 10, hours: 1, repeats: 3 } });
  const met = await until(async () => { const goal = await f.goal(); return goal.state === 'met' && goal; });
  assert.equal(met.iterations, 2); assert.equal(met.lastCheck.exitCode, 0);
  const text = await f.output();
  assert.match(text, /PROMPT 1/); assert.match(text, /PROMPT 2/); assert.doesNotMatch(text, /PROMPT 3/);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(JSON.parse(await readFile(join(f.folder, 'check-argv.json'), 'utf8')), ['2', `; touch ${marker}`], 'the argument arrived whole, as one element');
});

test('an agent process that dies mid-goal is started again on its conversation after the backoff, counted, and the goal goes on', { timeout: 120_000 }, async t => {
  const f = await fixture(t);
  await f.started();
  await writeFile(join(f.folder, 'die-once'), '');
  await f.state.supervisor.client.call('goals.set', { sessionId: f.sessionId, text: 'Finish one turn', check: f.check(1), limits: { iterations: 10, hours: 1, repeats: 3 } });
  const met = await until(async () => { const goal = await f.goal(); return goal.state === 'met' && goal; }, 90_000);
  assert.equal(met.iterations, 3, 'the first instruction, the continued process and the instruction after it');
  const text = await f.output();
  assert.match(text, /DYING[\s\S]*RESUMED[\s\S]*PROMPT 1/);
  const session = (await f.state.supervisor.client.call('sessions.read', { sessionId: f.sessionId })).session;
  assert.equal(session.state, 'running', 'the same session runs again');
});

test('after the supervisor restarts mid-goal, the goal continues from its journal and the agent is started again', { timeout: 60_000 }, async t => {
  const f = await fixture(t);
  await f.started();
  await f.state.supervisor.client.call('goals.set', { sessionId: f.sessionId, text: 'Finish two turns', check: f.check(2), limits: { iterations: 10, hours: 1, repeats: 3 } });
  await until(async () => (await f.output()).includes('PROMPT 1') && (await f.goal()).iterations === 1);
  await until(async () => existsSync(join(f.folder, 'progress')));
  await f.state.supervisor.stop();
  f.state.supervisor = await startStandalone(f.supervisorDirectory);
  const met = await until(async () => { const goal = await f.goal(); return goal.state === 'met' && goal; });
  assert.equal(met.iterations, 3, 'the first instruction, the process started after the restart and the instruction after it');
  assert.match(await f.output(), /RESUMED/);
});

test('a process that ends right after the person typed ordinary text is not taken as the person\'s stop: the goal starts it again', { timeout: 120_000 }, async t => {
  const f = await fixture(t);
  await f.started();
  await f.state.supervisor.client.call('goals.set', { sessionId: f.sessionId, text: 'Finish three turns', check: f.check(3), limits: { iterations: 10, hours: 1, repeats: 3 } });
  await until(async () => (await f.output()).includes('PROMPT 1'));
  await writeFile(join(f.folder, 'die-once'), '');
  await f.state.supervisor.client.call('sessions.input', { sessionId: f.sessionId, data: 'one more thing\r', source: 'user' });
  const met = await until(async () => { const goal = await f.goal(); return (goal.state === 'met' || goal.state === 'paused' || goal.state === 'stopped') && goal; }, 90_000);
  assert.equal(met.state, 'met', JSON.stringify(met)); assert.equal(met.agentStoppedAt, undefined);
  assert.match(await f.output(), /DYING[\s\S]*RESUMED/);
});
