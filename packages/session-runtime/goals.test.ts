import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuntimeJournal } from './journal.ts';
import { BACKGROUND_WAIT_MS, CHECK_OUTPUT_BYTES, GOAL_EVENTS_KEPT, GoalLoop, continuationLaunch, hookGoalSignal, runCheck, runningBackgroundWork } from './goals.ts';
import type { CheckOutput, GoalHost } from './goals.ts';
import type { GoalRecord, LaunchRequest, SessionRecord } from './protocol.ts';

const HOUR = 3600_000;
const check = { argv: ['make', 'test'], timeoutSeconds: 60 };

function fixture(t: { after(fn: () => void): void }, options: { instructionIntervalMs?: number; backgroundWaitMs?: number } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'craft-goals-'));
  let journal = new RuntimeJournal(join(directory, 'supervisor.sqlite'), 'first');
  const results: CheckOutput[] = [], prompts: { sessionId: string; request: string; details: string }[] = [], continued: string[] = [], changes: GoalRecord[] = [];
  const sessions = new Map<string, { nodeId: string; cwd: string; state: SessionRecord['state'] }>([['s1', { nodeId: 'n1', cwd: directory, state: 'running' }]]);
  const clock = { now: Date.parse('2026-11-25T08:00:00Z'), monotonic: 1000 };
  let checksRun = 0;
  const held: { release?: () => void } = {};
  const refusing = { prompt: false }, withoutPrompts = new Set<string>(), withoutToolReports = new Set<string>();
  const host: GoalHost = {
    now: () => clock.now,
    monotonic: () => clock.monotonic,
    session: id => sessions.get(id),
    runCheck: async () => {
      checksRun++; const result = results.shift() ?? { exitCode: 1, timedOut: false, output: `failure ${'abcdefghijklmnopqrstuvwxyz'[checksRun % 26]}` };
      if (held.release === undefined && 'hold' in held) await new Promise<void>(resolve => { held.release = resolve; });
      return result;
    },
    prompt: async (sessionId, request, details) => { if (refusing.prompt) throw new Error('Session has no live process'); prompts.push({ sessionId, request, details }); },
    canContinue: () => true,
    asksPermission: id => !withoutPrompts.has(id),
    reportsToolUse: id => !withoutToolReports.has(id),
    continueSession: id => { continued.push(id); return true; },
    changed: goal => { changes.push(goal); },
  };
  const backoff = { failureBackoffMs: [5, 10, 20], acknowledgeMs: 30, instructionIntervalMs: 0, ...options };
  let loop = new GoalLoop(journal, host, { readyDelayMs: 0, ...backoff });
  t.after(() => { loop.close(); journal.close(); rmSync(directory, { recursive: true, force: true }); });
  return {
    /** Both clocks move on together, as they do unless someone sets the wall clock. */
    advance(ms: number) { clock.now += ms; clock.monotonic += ms; },
    refusing, withoutPrompts, withoutToolReports, directory, results, prompts, continued, changes, sessions, clock, host, get loop() { return loop; }, checksRun: () => checksRun,
    /** The next check waits until `release` is called. */
    hold() { Object.assign(held, { hold: true, release: undefined }); return () => { const release = held.release; delete (held as { hold?: boolean }).hold; release?.(); }; },
    /** A supervisor restart: a new journal owner and a new loop over the same file. */
    restart() { loop.close(); journal.close(); journal = new RuntimeJournal(join(directory, 'supervisor.sqlite'), 'second'); loop = new GoalLoop(journal, host, { readyDelayMs: 0, ...backoff }); return loop; },
  };
}
const current = (f: ReturnType<typeof fixture>) => f.loop.status('s1')!;

test('a goal is met when its check exits with 0, here on the third check, after the agent was given the result twice', async t => {
  const f = fixture(t);
  f.results.push({ exitCode: 1, timedOut: false, output: 'two failing' }, { exitCode: 1, timedOut: false, output: 'one failing' }, { exitCode: 0, timedOut: false, output: 'all passing' });
  f.loop.set({ sessionId: 's1', text: 'Make the tests pass', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(f.prompts.length, 1, 'an idle agent is given the goal and the first result at once');
  assert.match(f.prompts[0].details, /Make the tests pass/); assert.match(f.prompts[0].details, /exited with 1/); assert.match(f.prompts[0].details, /two failing/);
  assert.match(f.prompts[0].details, /never your own statement/);
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  assert.equal(f.checksRun(), 3);
  assert.equal(f.prompts.length, 2);
  const goal = current(f);
  assert.equal(goal.state, 'met'); assert.equal(goal.iterations, 2); assert.equal(goal.lastCheck?.exitCode, 0); assert.ok(goal.endedAt);
  assert.equal(f.changes.at(-1)?.state, 'met');
  f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  assert.equal(f.checksRun(), 3, 'an ended goal runs no further check');
});

test('a goal stops on its iteration limit, naming it', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 2, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (let turn = 0; turn < 3; turn++) { f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  const goal = current(f);
  assert.equal(goal.state, 'stopped'); assert.equal(goal.stopReason, 'iterations'); assert.equal(goal.iterations, 2);
  assert.equal(f.prompts.length, 2);
});

test('an agent that uses no tool for its limit of turns in a row, while the check exits and prints the same, is stopped for no progress', async t => {
  const f = fixture(t);
  for (let count = 0; count < 4; count++) f.results.push({ exitCode: 2, timedOut: false, output: 'same failure' });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (let turn = 0; turn < 2; turn++) { f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  assert.equal(current(f).state, 'running', 'two idle turns are not yet the limit');
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  const goal = current(f);
  assert.equal(goal.state, 'stopped'); assert.equal(goal.stopReason, 'repeats'); assert.equal(goal.repeats, 3);
  assert.equal(f.prompts.length, 3);
});

test('a check that prints nothing never counts as no progress while the agent uses tools: the goal runs to its instruction limit, or to met', async t => {
  const f = fixture(t);
  for (let count = 0; count < 6; count++) f.results.push({ exitCode: 1, timedOut: false, output: '' });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 5, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (let turn = 0; turn < 5; turn++) { f.loop.signal('s1', 'working'); f.loop.signal('s1', 'tool-used'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  assert.equal(current(f).stopReason, 'iterations'); assert.equal(f.prompts.length, 5); assert.equal(current(f).repeats, 0);

  const g = fixture(t);
  for (let count = 0; count < 4; count++) g.results.push({ exitCode: 1, timedOut: false, output: '' });
  g.results.push({ exitCode: 0, timedOut: false, output: '' });
  g.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await g.loop.settled();
  for (let turn = 0; turn < 4; turn++) { g.loop.signal('s1', 'working'); g.loop.signal('s1', 'tool-used'); g.loop.signal('s1', 'turn-ended'); await g.loop.settled(); }
  assert.equal(g.loop.status('s1')!.state, 'met');
});

test('a tool used in one turn starts the count of idle turns again', async t => {
  const f = fixture(t);
  for (let count = 0; count < 6; count++) f.results.push({ exitCode: 2, timedOut: false, output: 'same failure' });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (const tool of [false, false, true, false, false]) { f.loop.signal('s1', 'working'); if (tool) f.loop.signal('s1', 'tool-used'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  assert.equal(current(f).state, 'running'); assert.equal(current(f).repeats, 2);
});

test('an agent whose CLI reports no tool use is never stopped for no progress; its instruction limit still holds', async t => {
  const f = fixture(t);
  f.withoutToolReports.add('s1');
  for (let count = 0; count < 6; count++) f.results.push({ exitCode: 2, timedOut: false, output: 'same failure' });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 5, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (let turn = 0; turn < 5; turn++) { f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  assert.equal(current(f).stopReason, 'iterations');
});

test('the hours limit counts on the clock, also while the agent asks the person something', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 1, repeats: 3 } });
  await f.loop.settled();
  assert.equal(f.checksRun(), 0, 'a working agent is not interrupted by a check');
  f.loop.signal('s1', 'asking');
  assert.equal(current(f).state, 'paused');
  f.advance(HOUR - 1000); f.loop.tick();
  assert.equal(current(f).state, 'paused');
  f.advance(2000); f.loop.tick();
  const goal = current(f);
  assert.equal(goal.state, 'stopped'); assert.equal(goal.stopReason, 'hours');
});

test('the agent asking pauses the loop without counting; the person answering resumes it', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  f.loop.signal('s1', 'asking');
  assert.equal(current(f).state, 'paused');
  assert.equal(f.changes.at(-1)?.state, 'paused');
  f.loop.personTyped('s1');
  assert.equal(current(f).state, 'running');
  assert.equal(current(f).iterations, 0);
  f.loop.signal('s1', 'asking'); f.loop.signal('s1', 'working');
  assert.equal(current(f).state, 'running', 'the agent working again also resumes it');
  f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  assert.equal(f.prompts.length, 1); assert.equal(current(f).iterations, 1);
});

test('an agent process that ends mid-goal is continued and counted; one that ends again before it is ready is not', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  assert.equal(f.loop.processEnded('s1'), true);
  assert.equal(current(f).iterations, 1); assert.equal(current(f).awaitingReady, true);
  await f.loop.settled();
  assert.deepEqual(f.continued, ['s1'], 'the loop starts the process again after its backoff');
  f.loop.signal('s1', 'ready'); await f.loop.settled();
  assert.equal(f.checksRun(), 1, 'a continued agent that is ready and idle is checked and given the result');
  assert.equal(f.prompts.length, 1); assert.equal(current(f).iterations, 2);
  assert.equal(f.loop.processEnded('s1'), true);
  assert.equal(f.loop.processEnded('s1'), false, 'it ended again before saying it was ready');
  assert.equal(current(f).state, 'stopped'); assert.equal(current(f).stopReason, 'not-continued');
});

test('a session stopped through the supervisor is not continued; the goal waits for the item\'s next process', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  f.loop.sessionStopped('s1');
  assert.equal(f.loop.processEnded('s1'), false);
  assert.equal(current(f).state, 'paused'); assert.ok(current(f).agentStoppedAt);
  f.sessions.set('s2', { nodeId: 'n1', cwd: f.directory, state: 'running' });
  f.loop.sessionLaunched('s2', 'n1');
  const moved = f.loop.status('s2')!;
  assert.equal(moved.sessionId, 's2'); assert.equal(moved.agentStoppedAt, undefined); assert.equal(moved.awaitingReady, true);
  f.loop.signal('s2', 'ready'); await f.loop.settled();
  assert.deepEqual(f.prompts.map(prompt => prompt.sessionId), ['s2']);
});

test('after a supervisor restart the loop continues from the journal and starts the lost agent again', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(current(f).iterations, 1);
  f.sessions.set('s1', { nodeId: 'n1', cwd: f.directory, state: 'lost' });
  const loop = f.restart();
  loop.resume();
  assert.deepEqual(f.continued, ['s1']);
  const goal = loop.status('s1')!;
  assert.equal(goal.state, 'running'); assert.equal(goal.iterations, 2); assert.equal(goal.text, 'Fix it');
  loop.signal('s1', 'ready'); await loop.settled();
  assert.equal(f.prompts.length, 2);
});

test('a second goal is refused while one runs, and a stopped goal names the person', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  assert.throws(() => f.loop.set({ sessionId: 's1', text: 'Other', check, limits: { iterations: 30, hours: 12, repeats: 3 } }), /already has a goal/);
  const stopped = f.loop.stop('s1')!;
  assert.equal(stopped.state, 'stopped'); assert.equal(stopped.stopReason, 'person');
  const next = f.loop.set({ sessionId: 's1', text: 'Other', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  assert.equal(f.loop.status('s1')!.id, next.id);
});

test('hook events and native status say when a turn ends, the agent asks, works or is ready', () => {
  assert.equal(hookGoalSignal({ event: 'Stop' }), 'turn-ended');
  assert.equal(hookGoalSignal({ event: 'StopFailure' }), 'turn-failed');
  assert.equal(hookGoalSignal({ event: 'PermissionRequest' }), 'asking');
  assert.equal(hookGoalSignal({ event: 'Notification', notificationType: 'permission_prompt' }), 'asking');
  assert.equal(hookGoalSignal({ event: 'Notification', notificationType: 'idle_prompt' }), undefined);
  assert.equal(hookGoalSignal({ event: 'PreToolUse', toolName: 'AskUserQuestion' }), 'asking');
  assert.equal(hookGoalSignal({ event: 'PreToolUse', toolName: 'Bash' }), 'tool-used');
  assert.equal(hookGoalSignal({ event: 'SubagentToolStart' }), 'tool-used', 'a subagent of the turn working is the turn working');
  assert.equal(hookGoalSignal({ event: 'UserPromptSubmit' }), 'working');
  assert.equal(hookGoalSignal({ event: 'SessionStart' }), 'ready');
  assert.equal(hookGoalSignal({ event: 'SessionStart', switched: { kind: 'new', nativeSessionId: 'x' } }), undefined);
});

test('a session continues on its own conversation: its continue arguments, or the Codex thread it reached', () => {
  const base: LaunchRequest = { sessionId: 's1', requestId: 's1', nodeId: 'n1', workspaceId: 'w', executable: '/bin/agent', args: ['--session-id', 'abc', '--', 'Do it'], continueArgs: ['--resume', 'abc'], cwd: '/tmp', cols: 80, rows: 24 };
  assert.deepEqual(continuationLaunch(base, { native: undefined })?.args, ['--resume', 'abc']);
  assert.equal(continuationLaunch({ ...base, continueArgs: undefined }, {}), undefined);
  const followed = '5d0c9f6e-2b7a-4c1d-8e3f-9a6b4c2d1e0f';
  assert.deepEqual(continuationLaunch(base, {}, followed)?.args, ['--resume', followed], 'the conversation the session follows now');
  const codex: LaunchRequest = { ...base, args: [], continueArgs: undefined, native: { provider: 'codex', instructions: 'guide', context: 'facts', config: {}, initialPrompt: 'Start', serverArguments: [] } };
  const thread = '0b6f3c2e-6a51-4c43-9f0e-2b4d6c1e7a90';
  const next = continuationLaunch(codex, { native: { provider: 'codex', nativeSessionId: thread, status: 'idle', observedAt: '2026-11-25T08:00:00.000Z' } })!;
  assert.equal(next.native?.nativeSessionId, thread); assert.equal(next.native?.initialPrompt, undefined); assert.equal(next.native?.contextDelivered, true);
  assert.equal(continuationLaunch(codex, {}), undefined, 'a Codex session that never reported its thread cannot be continued');
});

test('a check runs without a shell: an argument with a command separator is one argument', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-check-')), marker = join(directory, 'created');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const result = await runCheck({ argv: [process.execPath, '-e', 'console.log(process.argv.slice(1).join("|")); process.exit(3)', `; touch ${marker}`, '$(touch x)'], timeoutSeconds: 10 }, directory, process.env);
  assert.equal(result.exitCode, 3);
  assert.match(result.output, new RegExp(`; touch ${marker}\\|\\$\\(touch x\\)`));
  assert.equal(existsSync(marker), false); assert.equal(existsSync(join(directory, 'x')), false);
});

test('a check that runs past its timeout is ended and reported as timed out', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-check-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const started = Date.now();
  // The check starts a process of its own that would write a file after the timeout and its grace period.
  const grandchild = `require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => require('fs').writeFileSync('late', 'x'), 4000)"], { stdio: "ignore" });`;
  const result = await runCheck({ argv: [process.execPath, '-e', `${grandchild} console.log("begun"); setTimeout(() => {}, 60_000)`], timeoutSeconds: 1 }, directory, process.env);
  assert.equal(result.timedOut, true); assert.equal(result.exitCode, null);
  assert.match(result.output, /begun/);
  assert.ok(Date.now() - started < 8000);
  await new Promise(resolve => setTimeout(resolve, 4500));
  assert.equal(existsSync(join(directory, 'late')), false, 'the whole process group was ended');
});

test('a check keeps only the end of a long output', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-check-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const result = await runCheck({ argv: [process.execPath, '-e', 'process.stdout.write("x".repeat(1024 * 1024) + "\\nLAST LINE\\n")'], timeoutSeconds: 10 }, directory, process.env);
  assert.equal(result.exitCode, 0);
  assert.ok(Buffer.byteLength(result.output) <= CHECK_OUTPUT_BYTES);
  assert.match(result.output, /LAST LINE\n$/);
  assert.equal(result.truncated, true);
});

test('a check still running when the process ends neither counts nor instructs the process started after it', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  const release = f.hold();
  f.loop.signal('s1', 'turn-ended');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(f.loop.processEnded('s1'), true);
  assert.equal(current(f).iterations, 1);
  release(); await f.loop.settled();
  assert.equal(f.prompts.length, 0, 'the old check\'s result is dropped');
  assert.equal(current(f).iterations, 1);
});

test('an instruction that could not be typed is not counted; the goal waits for the agent to be ready and gives it then', async t => {
  const f = fixture(t);
  f.refusing.prompt = true;
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(current(f).iterations, 0); assert.equal(current(f).awaitingReady, true); assert.equal(current(f).state, 'running');
  f.refusing.prompt = false;
  f.loop.signal('s1', 'ready'); await f.loop.settled();
  assert.equal(f.prompts.length, 1); assert.equal(current(f).iterations, 1);
});

test('a goal set on a session still starting waits until it is ready; a process the goal could not start again stops it', async t => {
  const f = fixture(t);
  f.sessions.set('s1', { nodeId: 'n1', cwd: f.directory, state: 'starting' });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(f.checksRun(), 0); assert.equal(current(f).awaitingReady, true);
  f.loop.continuationFailed('s1');
  assert.equal(current(f).state, 'stopped'); assert.equal(current(f).stopReason, 'not-continued');
});

test('a turn that ends in an error is not a turn end: the goal checks again after a backoff, and three error ends in a row stop it', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  f.loop.signal('s1', 'turn-failed');
  assert.equal(f.checksRun(), 0, 'no check right after an error');
  await f.loop.settled();
  assert.equal(f.checksRun(), 1, 'one after the backoff'); assert.equal(current(f).state, 'running');
  f.loop.signal('s1', 'turn-failed'); await f.loop.settled();
  f.loop.signal('s1', 'turn-failed');
  assert.equal(current(f).state, 'stopped'); assert.equal(current(f).stopReason, 'agent-errors');
});

test('a successful turn end clears the run of errors; a process that died is started again only after the backoff', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  f.loop.signal('s1', 'turn-failed'); f.loop.signal('s1', 'turn-failed'); await f.loop.settled();
  f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  f.loop.signal('s1', 'turn-failed'); await f.loop.settled();
  assert.equal(current(f).state, 'running', 'the error count began again');
  assert.equal(f.loop.processEnded('s1'), true);
  assert.deepEqual(f.continued, [], 'not at once');
  await f.loop.settled();
  assert.deepEqual(f.continued, ['s1']);
});

test('outputs that differ only in their numbers (timings, timestamps) count as the same output', async t => {
  const f = fixture(t);
  f.results.push({ exitCode: 1, timedOut: false, output: '1 failing\nTime: 1.2 s at 2026-11-25T08:00:01Z\n' }, { exitCode: 1, timedOut: false, output: '1 failing\nTime: 3.4 s at 2026-11-25T08:03:11Z\n' }, { exitCode: 1, timedOut: false, output: '1 failing\nTime: 12 s at 2026-11-25T09:00:59Z\n' });
  f.results.push({ exitCode: 1, timedOut: false, output: '1 failing\nTime: 0.8 s at 2026-11-25T09:30:00Z\n' });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (let turn = 0; turn < 3; turn++) { f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  assert.equal(current(f).stopReason, 'repeats');
});

test('a session start in the middle of a turn (compaction, a cleared conversation) does not make a working agent look idle', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'ready');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(f.checksRun(), 0);
});

test('a check is ended when its supervisor closes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-check-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const closing = new AbortController(), started = Date.now();
  setTimeout(() => closing.abort(), 200);
  const result = await runCheck({ argv: [process.execPath, '-e', 'setTimeout(() => {}, 60_000)'], timeoutSeconds: 60 }, directory, process.env, closing.signal);
  assert.equal(result.exitCode, null);
  assert.ok(Date.now() - started < 5000);
});

test('the loop hands every check the signal it aborts when it closes', async t => {
  const f = fixture(t);
  let given: AbortSignal | undefined;
  f.host.runCheck = async (...args) => { given = args[2]; return { exitCode: 1, timedOut: false, output: 'x' }; };
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(given?.aborted, false);
  f.loop.close();
  assert.equal(given?.aborted, true);
});

test('an agent the person quit in its terminal is not started again; its goal waits for the item\'s next process', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  assert.equal(f.loop.processEnded('s1', { byPerson: true }), false);
  assert.equal(current(f).state, 'paused'); assert.ok(current(f).agentStoppedAt); assert.equal(current(f).iterations, 0);
  f.sessions.set('s1', { nodeId: 'n1', cwd: f.directory, state: 'exited' });
  const resumed = f.loop.resumeGoal('s1');
  assert.equal(resumed.state, 'running'); assert.equal(resumed.agentStoppedAt, undefined);
  assert.deepEqual(f.continued, ['s1'], 'resuming from the form starts the agent again at once');
});

test('a goal keeps the conversation its session\'s hooks report, so a continued process resumes the one it moved to', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  const followed = '5d0c9f6e-2b7a-4c1d-8e3f-9a6b4c2d1e0f';
  f.loop.signal('s1', 'working', followed);
  assert.equal(current(f).conversationId, followed);
});

test('a proposed goal runs no check and counts nothing until it is confirmed; its hours start then', async t => {
  const f = fixture(t);
  const proposed = f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 1, repeats: 3 }, byAgent: true });
  assert.equal(proposed.state, 'proposed');
  f.loop.signal('s1', 'turn-ended'); f.loop.signal('s1', 'asking'); f.advance(2 * HOUR); f.loop.tick();
  assert.equal(f.loop.processEnded('s1'), false);
  await f.loop.settled();
  assert.equal(f.checksRun(), 0); assert.equal(current(f).state, 'proposed');
  assert.throws(() => f.loop.set({ sessionId: 's1', text: 'Other', check, limits: { iterations: 30, hours: 1, repeats: 3 } }), /already has a goal/);
  f.loop.signal('s1', 'turn-ended');
  const confirmed = f.loop.confirm('s1')!;
  assert.equal(confirmed.state, 'running'); assert.equal(confirmed.startedAt, new Date(f.clock.now).toISOString());
  await f.loop.settled();
  assert.equal(f.prompts.length, 1);
});

test('a check command is at most 8 KB in all', async () => {
  const { goalCheckSchema } = await import('./protocol.ts');
  assert.equal(goalCheckSchema.safeParse({ argv: ['a'.repeat(4000), 'b'.repeat(4000)] }).success, true);
  assert.equal(goalCheckSchema.safeParse({ argv: ['a'.repeat(4000), 'b'.repeat(4000), 'c'.repeat(400)] }).success, false);
});

test('BOX-GOAL-10: an agent\'s goal on a session launched without permission prompts starts at once; changing a running goal is a new proposal', async t => {
  const f = fixture(t);
  f.withoutPrompts.add('s1'); f.loop.signal('s1', 'working');
  const direct = f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 1, repeats: 3 }, byAgent: true });
  assert.equal(direct.state, 'running');
  f.withoutPrompts.delete('s1');
  const changed = f.loop.set({ sessionId: 's1', text: 'Fix it differently', check: { argv: ['make', 'check'], timeoutSeconds: 60 }, limits: { iterations: 30, hours: 1, repeats: 3 }, byAgent: true });
  assert.equal(changed.state, 'proposed'); assert.notEqual(changed.id, direct.id);
  const replaced = f.changes.find(goal => goal.id === direct.id && goal.state === 'stopped');
  assert.equal(replaced?.stopReason, 'replaced');
  assert.throws(() => f.loop.set({ sessionId: 's1', text: 'Person', check, limits: { iterations: 30, hours: 1, repeats: 3 } }), /already has a goal/);
});

test('an instruction the agent does not start working on is typed once more, then the goal stops as not responding', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(f.prompts.length, 1);
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(f.prompts.length, 2); assert.equal(f.prompts[1].details, f.prompts[0].details); assert.equal(current(f).iterations, 1, 'typing it again is not another instruction');
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(current(f).state, 'stopped'); assert.equal(current(f).stopReason, 'not-responding');
});

test('an instruction the agent starts working on is not typed again; one made for an earlier process is dropped', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  f.loop.signal('s1', 'working');
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(f.prompts.length, 1); assert.equal(current(f).state, 'running');
  const generation = current(f).generation ?? 0;
  const release = f.hold();
  f.loop.signal('s1', 'turn-ended');
  await new Promise(resolve => setTimeout(resolve, 10));
  f.sessions.set('s2', { nodeId: 'n1', cwd: f.directory, state: 'running' });
  f.loop.sessionLaunched('s2', 'n1');
  assert.equal(current(f).generation, generation + 1);
  release(); await f.loop.settled();
  assert.equal(f.prompts.length, 1);
});

test('the hours run on a monotonic clock while the supervisor runs: setting the wall clock back lengthens nothing', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 1, repeats: 3 } });
  f.clock.now -= 10 * HOUR; f.clock.monotonic += HOUR + 1000; f.loop.tick();
  assert.equal(current(f).stopReason, 'hours');
});

test('across a supervisor restart the wall-clock time in between counts, never less than nothing', async t => {
  const f = fixture(t);
  f.loop.signal('s1', 'working');
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 1, repeats: 3 } });
  f.advance(30 * 60_000); f.loop.tick();
  f.clock.now -= 5 * HOUR; f.clock.monotonic = 0;
  let loop = f.restart(); loop.tick();
  assert.equal(loop.status('s1')!.state, 'running', 'a clock set back across the restart takes nothing away and adds nothing');
  f.clock.monotonic += 31 * 60_000; loop.tick();
  assert.equal(loop.status('s1')!.stopReason, 'hours', 'the half hour before the restart still counts');
  f.restart();
});

test('a notice that the machine stops pauses a running goal, tells its agent to stop at a safe point, and the goal continues after the machine starts again', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Make the tests pass', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  f.loop.signal('s1', 'working');
  const checks = f.checksRun(), prompts = f.prompts.length;
  f.loop.machineStopping('2026-11-25T08:02:00.000Z');
  await f.loop.settled();
  assert.equal(current(f).state, 'paused'); assert.equal(current(f).interruptedAt, '2026-11-25T08:00:00.000Z');
  assert.equal(f.prompts.length, prompts + 1);
  assert.match(f.prompts.at(-1)!.details, /safe point/); assert.match(f.prompts.at(-1)!.details, /08:02/);
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); f.loop.personTyped('s1'); await f.loop.settled();
  assert.equal(current(f).state, 'paused', 'the agent finishing its turn does not resume the goal');
  assert.equal(f.checksRun(), checks, 'no check runs while the machine stops');
  assert.equal(f.loop.processEnded('s1'), false, 'a process ended by the stopping machine is not started again now');
  assert.deepEqual(f.continued, []);
  f.sessions.get('s1')!.state = 'exited';
  const iterations = current(f).iterations, after = f.restart();
  after.resume();
  const goal = after.status('s1')!;
  assert.equal(goal.state, 'running'); assert.equal(goal.interruptedAt, undefined); assert.equal(goal.iterations, iterations + 1);
  assert.deepEqual(f.continued, ['s1'], 'the restarted supervisor continues the process on its conversation');
});

test('a notice the machine does not follow lets the goal run again after the hold', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Make the tests pass', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled(); f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled();
  f.loop.machineStopping('2026-11-25T08:02:00.000Z');
  assert.equal(current(f).state, 'paused');
  f.advance(9 * 60_000); f.loop.tick();
  assert.equal(current(f).state, 'paused');
  const checks = f.checksRun();
  f.advance(2 * 60_000); f.loop.tick(); await f.loop.settled();
  assert.equal(current(f).state, 'running'); assert.equal(current(f).interruptedAt, undefined);
  assert.equal(f.checksRun(), checks + 1, 'the goal is checked again at once');
});

test('a goal that is proposed or already ended is not touched by a notice', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'x', check, limits: { iterations: 30, hours: 12, repeats: 3 }, byAgent: true });
  f.loop.machineStopping('2026-11-25T08:02:00.000Z');
  assert.equal(current(f).state, 'proposed'); assert.equal(current(f).interruptedAt, undefined);
  assert.equal(f.prompts.length, 0);
});

test('a check is told which session it checks, so the box doctor asks the supervisor about that session alone', async t => {
  const f = fixture(t);
  let given: unknown;
  f.host.runCheck = async (...args: unknown[]) => { given = args[3]; return { exitCode: 1, timedOut: false, output: 'x' }; };
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(given, 's1');
});

test('a turn that ends at once after an instruction is checked no sooner than the shortest time between instructions', async t => {
  const f = fixture(t, { instructionIntervalMs: 80 });
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  assert.equal(f.prompts.length, 1);
  const ended = Date.now();
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.checksRun(), 1, 'not checked yet');
  await f.loop.settled();
  assert.equal(f.checksRun(), 2); assert.equal(f.prompts.length, 2);
  assert.ok(Date.now() - ended >= 70, 'checked once the time between instructions passed');
});

test('a turn that ends with background work still running waits for it: the next turn end checks, or the wait limit', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended', undefined, [{ type: 'shell' }]);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.checksRun(), 1, 'a turn end with a background task running is not checked');
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended', undefined, []);
  await f.loop.settled();
  assert.equal(f.checksRun(), 2, 'the turn the finished work woke is checked');

  const g = fixture(t, { backgroundWaitMs: 40 });
  g.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await g.loop.settled();
  g.loop.signal('s1', 'working'); g.loop.signal('s1', 'turn-ended', undefined, [{ type: 'shell' }, { type: 'subagent' }]);
  await g.loop.settled();
  assert.equal(g.checksRun(), 2, 'checked after the wait limit when no turn follows');
});

test('the background work a turn end reports counts only the agent\'s own unfinished work: shells, subagents and workflows said to run', () => {
  assert.equal(runningBackgroundWork({ backgroundTasks: [{ id: 'a', type: 'shell', status: 'running' }, { id: 'b', type: 'subagent', status: 'pending' }, { id: 'c', type: 'workflow', status: 'running' }] }).length, 3);
  assert.equal(runningBackgroundWork({ backgroundTasks: [{ id: 'a', type: 'shell', status: 'completed' }, { id: 'b', type: 'shell', status: 'failed' }, { id: 'c', type: 'shell', status: 'killed' }] }).length, 0, 'finished work, read or not, is not waited for');
  assert.equal(runningBackgroundWork({ backgroundTasks: [{ id: 'm', type: 'monitor', status: 'running' }, { id: 't', type: 'teammate', status: 'running' }, { id: 'x', type: 'MCP task', status: 'running' }, { id: 'y', type: 'cloud session', status: 'running' }] }).length, 0,
    'watchers, teammates, MCP tasks and cloud sessions run on without an end the turn waits for');
  assert.equal(runningBackgroundWork({ backgroundTasks: [{ id: 'a', type: 'shell' }, { id: 'b', type: 'subagent' }] }).length, 0, 'a task without a status cannot tell, and holds nothing');
  assert.equal(runningBackgroundWork({}).length, 0);
});

test('a turn end with background work waits at most two minutes, and never more than a third of the goal\'s remaining time', async t => {
  assert.equal(BACKGROUND_WAIT_MS, 2 * 60_000);
  const f = fixture(t, { backgroundWaitMs: 60_000 });
  // 180 ms of hours in all: a third of what is left is under 60 ms.
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 0.05 / 1000, repeats: 3 } });
  await f.loop.settled();
  const ended = Date.now();
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended', undefined, [{ type: 'shell' }]);
  await f.loop.settled();
  assert.ok(Date.now() - ended < 5000, 'held for a third of the remaining time, not the full wait');
  assert.equal(f.checksRun(), 2);
});

test('a turn end held for background work says so in the goal: what it waits for, since when, in its journal of events', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 30, hours: 12, repeats: 3 } });
  await f.loop.settled();
  f.loop.signal('s1', 'working'); f.loop.signal('s1', 'turn-ended', undefined, [{ type: 'shell', label: 'sleep 60 && date >> PROGRESS.txt' }]);
  const held = current(f);
  assert.deepEqual(held.waitingFor?.tasks, [{ type: 'shell', label: 'sleep 60 && date >> PROGRESS.txt' }]); assert.ok(held.waitingFor?.since);
  assert.deepEqual(held.events?.map(entry => entry.event), ['checked', 'instructed', 'waiting']);
  assert.match(held.events!.at(-1)!.detail ?? '', /1 background task: shell sleep 60 && date >> PROGRESS\.txt/);
  f.loop.signal('s1', 'working');
  assert.equal(current(f).waitingFor, undefined, 'a new turn ends the wait');
  f.loop.signal('s1', 'turn-ended', undefined, []); await f.loop.settled();
  assert.deepEqual(current(f).events?.map(entry => entry.event), ['checked', 'instructed', 'waiting', 'checked', 'instructed']);
  assert.match(current(f).events![0].detail ?? '', /exited with 1/);
});

test('a running background shell or subagent keeps a short cleaned label from its description or command', () => {
  const work = runningBackgroundWork({ backgroundTasks: [{ type: 'shell', status: 'running', label: 'npm test' }, { type: 'shell', status: 'running' }] });
  assert.deepEqual(work, [{ type: 'shell', label: 'npm test' }, { type: 'shell' }]);
});

test('the goal journal keeps its last events only', async t => {
  const f = fixture(t);
  f.loop.set({ sessionId: 's1', text: 'Fix it', check, limits: { iterations: 40, hours: 12, repeats: 3 } });
  await f.loop.settled();
  for (let turn = 0; turn < 30; turn++) { f.loop.signal('s1', 'working'); f.loop.signal('s1', 'tool-used'); f.loop.signal('s1', 'turn-ended'); await f.loop.settled(); }
  assert.equal(current(f).events?.length, GOAL_EVENTS_KEPT);
  assert.equal(current(f).events?.at(-1)?.detail, 'instruction 31');
});
