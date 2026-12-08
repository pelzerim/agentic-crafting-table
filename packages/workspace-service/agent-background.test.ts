import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_WAIT_MAX_MINUTES, AGENT_WAIT_QUIET_MS, NOTHING_TO_WAIT_ON, applyBackground, holdingTasks, releaseDue, turnEndOf, waitRefusal, backgroundSummary, busyHelpers, liveSubagents, outstanding, taskProgress, teammateKey, waitingOnHelpers, BACKGROUND_STALE_MS, TEAMMATE_QUIET_MS } from './agent-background.ts';
import type { BackgroundState } from './agent-background.ts';

test('background work counts launches and snapshots, and drops tasks that ended', () => {
  let state = applyBackground(undefined, { observedAt: 1, launched: { id: 'a', kind: 'subagent' } });
  state = applyBackground(state, { observedAt: 2, launched: { id: 'b', kind: 'subagent' } });
  assert.deepEqual(state.tasks.map(task => task.id), ['a', 'b']);
  state = applyBackground(state, { observedAt: 3, ended: 'a' });
  assert.deepEqual(state.tasks.map(task => task.id), ['b']);
  state = applyBackground(state, { observedAt: 4, snapshot: [
    { id: 'b', type: 'subagent', status: 'running' }, { id: 'shell-1', type: 'shell', status: 'running' },
    { id: 'm', type: 'monitor' }, { id: 'done', type: 'shell', status: 'completed' },
  ] });
  assert.deepEqual(state.tasks, [{ id: 'b', kind: 'subagent' }, { id: 'shell-1', kind: 'shell' }, { id: 'm', kind: 'monitor' }]);
  state = applyBackground(state, { observedAt: 5, snapshot: [] });
  assert.deepEqual(state.tasks, []);
});

test('duplicate and out-of-order background signals do not revive finished work', () => {
  let state = applyBackground(undefined, { observedAt: 10, ended: 'a' });
  state = applyBackground(state, { observedAt: 9, launched: { id: 'a', kind: 'subagent' } });
  assert.deepEqual(state.tasks, [], 'a stop that overtook its launch wins');
  state = applyBackground(state, { observedAt: 11, launched: { id: 'b', kind: 'subagent' } });
  state = applyBackground(state, { observedAt: 12, launched: { id: 'b', kind: 'subagent' } });
  assert.equal(state.tasks.length, 1, 'a repeated launch counts once');
  state = applyBackground(state, { observedAt: 20, snapshot: [{ id: 'c', type: 'shell', status: 'running' }] });
  state = applyBackground(state, { observedAt: 15, snapshot: [{ id: 'b', type: 'subagent', status: 'running' }] });
  assert.deepEqual(state.tasks, [{ id: 'c', kind: 'shell' }], 'an older snapshot is ignored');
  state = applyBackground(state, { observedAt: 18, launched: { id: 'late', kind: 'subagent' } });
  assert.deepEqual(state.tasks, [{ id: 'c', kind: 'shell' }], 'a newer snapshot without the task means it already finished');
  state = applyBackground(state, { observedAt: 21, snapshot: [{ id: 'a', type: 'subagent', status: 'running' }] });
  assert.deepEqual(state.tasks, [], 'a task that ended stays ended');
});

test('the main turn flag follows the latest main-thread observation', () => {
  let state = applyBackground(undefined, { observedAt: 1, turnEnded: true });
  assert.equal(state.turnEnded, true);
  state = applyBackground(state, { observedAt: 2, ended: 'x' });
  assert.equal(state.turnEnded, true, 'background-only signals keep the flag');
  state = applyBackground(state, { observedAt: 3, turnEnded: false });
  assert.equal(state.turnEnded, false); assert.equal(state.observedAt, 3);
});

test('waiting summaries name each kind of outstanding work', () => {
  assert.equal(backgroundSummary([]), undefined);
  assert.equal(backgroundSummary([{ id: 'a', kind: 'subagent' }]), 'Waiting on 1 subagent');
  assert.equal(backgroundSummary([{ id: 'a', kind: 'subagent' }, { id: 'b', kind: 'subagent' }]), 'Waiting on 2 subagents');
  assert.equal(backgroundSummary([{ id: 'm', kind: 'monitor' }, { id: 'a', kind: 'subagent' }]), 'Waiting on 1 subagent · 1 watcher');
  assert.equal(backgroundSummary([{ id: 's', kind: 'shell' }, { id: 't', kind: 'MCP task' }, { id: 'u', kind: 'cloud session' }]), 'Waiting on 1 background shell · 2 background tasks');
});

const Q = TEAMMATE_QUIET_MS, teammate = (id: string, name?: string) => ({ id, type: 'teammate', status: 'running', ...(name ? { name } : {}) });
const ids = (state: BackgroundState, now: number) => outstanding(state, now).map(task => task.id);
const signal = (state: BackgroundState, observedAt: number, key: string, phase: 'tool' | 'quiet' | 'idle') => applyBackground(state, { observedAt, teammate: { key, state: phase } });

test('a teammate that went idle no longer counts; a busy one and every other kind still do', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [teammate('t1'), teammate('t2'), { id: 'a1', type: 'subagent', status: 'running' }] });
  assert.deepEqual(ids(state, 1_500), ['t1', 't2', 'a1']);
  state = signal(state, 2_000, 'scout', 'idle');
  assert.equal(backgroundSummary(outstanding(state, 2_500)), 'Waiting on 1 subagent · 1 teammate', 'one idle, one busy counts one');
  state = signal(state, 3_000, 'builder', 'idle');
  assert.deepEqual(ids(state, 3_500), ['a1'], 'idle teammates leave the subagent outstanding');
  state = applyBackground(state, { observedAt: 4_000, ended: 'a1' });
  assert.deepEqual(ids(state, 4_500), []); assert.equal(state.tasks.length, 2, 'the teammates are still known');
  state = signal(state, 5_000, 'scout', 'tool');
  assert.deepEqual(ids(state, 5_500), ['t1'], 'a tool from an idle teammate makes it busy again');
  state = signal(state, 4_900, 'scout', 'idle');
  assert.deepEqual(ids(state, 5_500), ['t1'], 'an older idle mark does not override newer work');
});

test('an idle mark is matched to its task by name, otherwise counted against the teammates', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [teammate('t1', 'scout'), teammate('t2', 'builder')] });
  assert.deepEqual(state.tasks[0], { id: 't1', kind: 'teammate', name: 'scout' });
  state = signal(state, 2_000, 'builder', 'idle');
  assert.deepEqual(ids(state, 2_500), ['t1'], 'the named task is the idle one');
  state = signal(state, 3_000, 'someone-else', 'idle');
  assert.deepEqual(ids(state, 3_500), [], 'a mark that names no task still takes one teammate off the count');
  state = signal(state, 4_000, 'a-third', 'idle');
  assert.deepEqual(ids(state, 4_500), [], 'more marks than teammates is not negative');
  assert.equal(teammateKey('ascout-0123456789abcdef'), 'scout');
  assert.equal(teammateKey('a0123456789abcdef0'), 'a0123456789abcdef0', 'an unnamed agent keeps its id');
});

test('without any idle mark a teammate counts only while its activity is recent or a tool is in flight', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [teammate('t1')] });
  assert.deepEqual(ids(state, 1_000 + Q - 1), ['t1'], 'a teammate first seen just now gets the quiet window');
  assert.deepEqual(ids(state, 1_000 + Q), []);
  state = signal(state, 2_000, 'scout', 'tool');
  assert.deepEqual(ids(state, 2_000 + 10 * Q), ['t1'], 'a long tool call is not quiet');
  assert.deepEqual(ids(state, 2_000 + BACKGROUND_STALE_MS), [], 'a tool whose end was lost stops counting');
  state = signal(state, 3_000, 'scout', 'quiet');
  assert.deepEqual(ids(state, 3_000 + Q - 1), ['t1']); assert.deepEqual(ids(state, 3_000 + Q), []);
  state = applyBackground(state, { observedAt: 3_000 + 2 * Q, turnEnded: true, snapshot: [teammate('t1')] });
  assert.deepEqual(ids(state, 3_001 + 2 * Q), [], 'a later snapshot of the same teammate is not activity');
  state = applyBackground(state, { observedAt: 3_000 + 3 * Q, turnEnded: true, snapshot: [teammate('t1'), teammate('t9')] });
  assert.deepEqual(ids(state, 3_001 + 3 * Q), ['t1', 't9'], 'a new teammate starts the window again');
});

test('a main turn that messages a teammate makes idle teammates count again', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [teammate('t1', 'scout')] });
  state = signal(state, 2_000, 'scout', 'idle');
  state = applyBackground(state, { observedAt: 3_000, turnEnded: false });
  assert.deepEqual(ids(state, 3_500), [], 'a turn that leaves the team alone wakes nobody');
  state = applyBackground(state, { observedAt: 4_000, turnEnded: false, poked: true });
  assert.deepEqual(ids(state, 4_000 + Q - 1), ['t1']); assert.deepEqual(ids(state, 4_000 + Q), []);
});

test('teammates listed without names count by their own marks once each has reported, and a message wakes only its recipient', () => {
  const names = ['scout-1', 'scout-2', 'scout-2-v2', 'search-batching', 'scout-3', 'scout-4'];
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: false, snapshot: names.map((_, index) => teammate(`t${index}`)) });
  for (const name of names) state = signal(state, 2_000, name, name === 'scout-4' ? 'tool' : 'idle');
  state = applyBackground(state, { observedAt: 3_000, turnEnded: false, poked: true, recipient: 'scout-4' });
  assert.equal(busyHelpers(state, 3_500), 1, 'five idle teammates and one at work is one busy teammate');
  state = applyBackground(state, { observedAt: 4_000, turnEnded: false, poked: true, recipient: 'scout-1' });
  assert.equal(busyHelpers(state, 4_500), 2, 'the teammate just messaged may be at work again');
  assert.equal(busyHelpers(state, 4_000 + Q), 1, 'and goes quiet without a hook');
  state = applyBackground(state, { observedAt: 5_000, turnEnded: false, poked: true });
  assert.equal(busyHelpers(state, 5_500), 6, 'a message without a known recipient may wake any of them');
});

test('an agent that stops takes its activity with it but keeps an idle mark', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [teammate('t1')] });
  state = signal(state, 2_000, 'a0123456789abcdef0', 'tool');
  state = applyBackground(state, { observedAt: 3_000, ended: 'a0123456789abcdef0' });
  assert.deepEqual(ids(state, 1_000 + Q), [], 'a finished subagent is not a busy teammate');
  state = signal(state, 4_000, 'scout', 'idle');
  state = applyBackground(state, { observedAt: 5_000, ended: 'ascout-0123456789abcdef' });
  assert.deepEqual(ids(state, 5_500), []);
  state = applyBackground(state, { observedAt: 6_000, turnEnded: true, snapshot: [] });
  assert.equal(state.team, undefined, 'a snapshot without teammates forgets the team');
});

test('a stored row from before teammate tracking parses and stops counting once quiet', () => {
  const row: BackgroundState = JSON.parse('{"tasks":[{"id":"t1a2b3c4d","kind":"teammate"},{"id":"s1","kind":"workflow"}],"ended":["a0123456789abcdef0"],"snapshotAt":1000,"turnEnded":true,"observedAt":1000}');
  assert.deepEqual(ids(row, 1_000 + Q - 1), ['t1a2b3c4d', 's1']); assert.deepEqual(ids(row, 1_000 + Q), ['s1']);
  const next = applyBackground(row, { observedAt: 1_000 + 2 * Q, turnEnded: true, snapshot: [teammate('t1a2b3c4d')] });
  assert.deepEqual(ids(next, 1_001 + 2 * Q), [], 'the next snapshot keeps when the teammate was first seen');
  assert.deepEqual(ids(signal(row, 2_000, 'scout', 'idle'), 2_500), ['s1']);
});

test('a tracked task ending after the turn marks the main thread as about to wake', () => {
  let state = applyBackground(undefined, { observedAt: 1, turnEnded: true, snapshot: [{ id: 'a', type: 'subagent' }] });
  assert.equal(state.waking, undefined);
  state = applyBackground(state, { observedAt: 2, ended: 'unknown' }); assert.equal(state.waking, undefined);
  state = applyBackground(state, { observedAt: 3, ended: 'a' }); assert.equal(state.waking, true);
  state = signal(state, 4, 'scout', 'idle'); assert.equal(state.waking, true);
  state = applyBackground(state, { observedAt: 5, turnEnded: true }); assert.equal(state.waking, undefined);
});

test('busy helpers count background subagents and busy teammates, never an idle or quiet teammate', () => {
  assert.equal(busyHelpers(undefined, 1), 0);
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [
    { id: 'a', type: 'subagent', status: 'running' }, { id: 'sh', type: 'shell', status: 'running' }, { id: 'm', type: 'monitor' },
    { id: 't1', type: 'teammate', status: 'running', name: 'scout' }, { id: 't2', type: 'teammate', status: 'running', name: 'builder' },
  ] });
  assert.equal(busyHelpers(state, 1_001), 3, 'shells and watchers are not helpers; freshly listed teammates are busy');
  state = applyBackground(state, { observedAt: 2_000, teammate: { key: 'scout', state: 'idle' } });
  assert.equal(busyHelpers(state, 2_001), 2);
  state = applyBackground(state, { observedAt: 3_000, teammate: { key: 'builder', state: 'quiet' } });
  assert.equal(busyHelpers(state, 3_000 + TEAMMATE_QUIET_MS - 1), 2);
  assert.equal(busyHelpers(state, 3_000 + TEAMMATE_QUIET_MS), 1, 'a teammate past the quiet window no longer counts');
  state = applyBackground(state, { observedAt: 4_000, ended: 'a' });
  assert.equal(busyHelpers(state, 4_001), 1);
  assert.equal(busyHelpers(state, state.observedAt + BACKGROUND_STALE_MS), 0, 'nothing counts once the process has been silent for the stale limit');
});

test('a foreground subagent counts from its first tool hook to its stop, while the main turn is active', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: false });
  assert.equal(busyHelpers(state, 1_000), 0);
  state = applyBackground(state, { observedAt: 2_000, helper: { id: 'fg-1', state: 'tool' } });
  state = applyBackground(state, { observedAt: 2_100, helper: { id: 'fg-2', state: 'tool' } });
  assert.equal(busyHelpers(state, 2_200), 2);
  state = applyBackground(state, { observedAt: 2_300, helper: { id: 'fg-1', state: 'tool' } });
  assert.equal(busyHelpers(state, 2_400), 2, 'the same agent counts once');
  // A tool in flight keeps it busy however long it runs; between tools it counts for the quiet window.
  assert.equal(busyHelpers(state, 2_300 + 3 * TEAMMATE_QUIET_MS), 2);
  state = applyBackground(state, { observedAt: 5_000, helper: { id: 'fg-2', state: 'quiet' } });
  assert.equal(busyHelpers(state, 5_000 + TEAMMATE_QUIET_MS - 1), 2);
  assert.equal(busyHelpers(state, 5_000 + TEAMMATE_QUIET_MS), 1);
  state = applyBackground(state, { observedAt: 6_000, ended: 'fg-1' });
  assert.equal(busyHelpers(state, 6_001), 1);
  state = applyBackground(state, { observedAt: 6_500, helper: { id: 'fg-1', state: 'quiet' } });
  assert.equal(busyHelpers(state, 6_501), 1, 'a hook that arrives after the stop does not revive it');
  state = applyBackground(state, { observedAt: 7_000, turnEnded: true, snapshot: [] });
  assert.equal(busyHelpers(state, 7_001), 0, 'foreground agents do not outlive their turn');
  assert.equal(state.helpers, undefined);
  state = applyBackground(state, { observedAt: 7_500, helper: { id: 'late', state: 'tool' } });
  assert.equal(busyHelpers(state, 7_501), 0, 'nor does a late hook count once the turn has ended');
});

test('an agent is counted once: a known background task or a teammate is not also a foreground helper', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: false, launched: { id: 'bg', kind: 'subagent' } });
  state = applyBackground(state, { observedAt: 1_100, helper: { id: 'bg', state: 'tool' } });
  assert.equal(busyHelpers(state, 1_200), 1);
  state = applyBackground(state, { observedAt: 1_300, helper: { id: 'fg', state: 'tool' } });
  assert.equal(busyHelpers(state, 1_400), 2);
  // With teammates listed, an unknown agent's tool hooks are a teammate's and are counted there.
  let team = applyBackground(undefined, { observedAt: 1_000, turnEnded: false, snapshot: [{ id: 't1', type: 'teammate', status: 'running', name: 'scout' }] });
  team = applyBackground(team, { observedAt: 1_100, helper: { id: 'ascout-0123456789abcdef', state: 'tool' } });
  assert.equal(team.helpers, undefined);
  assert.equal(busyHelpers(team, 1_200), 1);
});

test('rows stored before helpers were tracked read as no foreground helpers', () => {
  const stored: BackgroundState = { tasks: [{ id: 'a', kind: 'subagent' }], ended: [], snapshotAt: 10, turnEnded: true, observedAt: 10 };
  assert.equal(busyHelpers(stored, 11), 1);
});

test('shells and watchers run beside the prompt and do not keep an ended turn working', () => {
  const state = applyBackground(undefined, { observedAt: 1, turnEnded: true, snapshot: [{ id: 's', type: 'shell', status: 'running' }, { id: 'm', type: 'monitor', status: 'running' }, { id: 'a', type: 'subagent', status: 'running' }, { id: 'w', type: 'workflow', status: 'running' }] });
  assert.deepEqual(outstanding(state, 2).map(task => task.kind), ['subagent', 'workflow']);
  assert.deepEqual(outstanding(applyBackground(undefined, { observedAt: 1, turnEnded: true, snapshot: [{ id: 's', type: 'shell' }, { id: 'm', type: 'monitor' }] }), 2), []);
});

test('a session waits on its helpers once its own turn has ended, unless it is waking or none is busy', () => {
  assert.equal(waitingOnHelpers(undefined, 1), false);
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: false, launched: { id: 'bg', kind: 'subagent' } });
  state = applyBackground(state, { observedAt: 1_100, helper: { id: 'fg', state: 'tool' } });
  assert.equal(waitingOnHelpers(state, 1_200), false, 'the main turn is active: it works alongside them');
  state = applyBackground(state, { observedAt: 2_000, turnEnded: true, snapshot: [{ id: 'bg', type: 'subagent', status: 'running' }, { id: 'bg-2', type: 'subagent', status: 'running' }, { id: 'sh', type: 'shell', status: 'running' }] });
  assert.equal(waitingOnHelpers(state, 2_001), true);
  // One helper finished: the lead wakes to read the result while the other still runs.
  state = applyBackground(state, { observedAt: 3_000, ended: 'bg' });
  assert.deepEqual([state.waking, busyHelpers(state, 3_001), waitingOnHelpers(state, 3_001)], [true, 1, false]);
  state = applyBackground(state, { observedAt: 4_000, turnEnded: true, snapshot: [{ id: 'bg-2', type: 'subagent', status: 'running' }, { id: 'sh', type: 'shell', status: 'running' }] });
  assert.equal(waitingOnHelpers(state, 4_001), true, 'its own Stop puts it back to waiting');
  state = applyBackground(state, { observedAt: 5_000, turnEnded: true, snapshot: [{ id: 'sh', type: 'shell', status: 'running' }] });
  assert.equal(waitingOnHelpers(state, 5_001), false, 'a shell is not a helper');
  const team = applyBackground(applyBackground(undefined, { observedAt: 1_000, turnEnded: true, snapshot: [{ id: 't', type: 'teammate', status: 'running', name: 'scout' }] }), { observedAt: 2_000, teammate: { key: 'scout', state: 'idle' } });
  assert.equal(waitingOnHelpers(team, 2_001), false, 'nor is an idle teammate');
  assert.equal(waitingOnHelpers(state, state.observedAt + BACKGROUND_STALE_MS), false);
});

test('a main-thread shell command is tracked from its start to its end, and the end of the turn ends it', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: false, shell: 'start' });
  assert.deepEqual(state.shell, { since: 1_000, running: 1 });
  state = applyBackground(state, { observedAt: 1_500, turnEnded: false, shell: 'start' });
  assert.deepEqual(state.shell, { since: 1_000, running: 2 }, 'parallel commands are one stretch');
  state = applyBackground(state, { observedAt: 2_000, turnEnded: false, shell: 'end' });
  assert.deepEqual(state.shell, { since: 1_000, running: 1 });
  state = applyBackground(state, { observedAt: 3_000, turnEnded: false, shell: 'end' });
  assert.deepEqual(state.shell, { since: 1_000, running: 0, until: 3_000 });
  state = applyBackground(state, { observedAt: 4_000, turnEnded: false, shell: 'start' });
  assert.deepEqual(state.shell, { since: 4_000, running: 1 });
  state = applyBackground(state, { observedAt: 5_000, turnEnded: true });
  assert.deepEqual(state.shell, { since: 4_000, running: 0, until: 5_000 }, 'a Stop without the tool result ends it');
  state = applyBackground(state, { observedAt: 6_000, shell: 'end' });
  assert.deepEqual(state.shell, { since: 4_000, running: 0, until: 5_000 });
});

test('compacting runs from its start to its end, or to the end of the turn', () => {
  let state = applyBackground(undefined, { observedAt: 1_000, turnEnded: false, compact: 'start' });
  assert.equal(state.compacting, true);
  state = applyBackground(state, { observedAt: 1_500, turnEnded: false });
  assert.equal(state.compacting, true, 'a tool hook leaves it');
  state = applyBackground(state, { observedAt: 2_000, compact: 'end' });
  assert.equal(state.compacting, undefined);
  state = applyBackground(applyBackground(state, { observedAt: 3_000, compact: 'start' }), { observedAt: 4_000, turnEnded: true });
  assert.equal(state.compacting, undefined);
});

test('the task list counts its own tasks once and starts over after it was finished', () => {
  let state = applyBackground(undefined, { observedAt: 1, task: { id: '1', state: 'created' } });
  for (const id of ['2', '3', '2']) state = applyBackground(state, { observedAt: 2, task: { id, state: 'created' } });
  assert.deepEqual(taskProgress(state), { done: 0, total: 3 });
  state = applyBackground(state, { observedAt: 3, task: { id: '1', state: 'completed' } }); state = applyBackground(state, { observedAt: 3, task: { id: '1', state: 'completed' } });
  assert.deepEqual(taskProgress(state), { done: 1, total: 3 });
  state = applyBackground(state, { observedAt: 4, task: { id: '9', state: 'completed' } });
  assert.deepEqual(taskProgress(state), { done: 2, total: 4 }, 'a task finished before its creation was seen still counts');
  for (const id of ['2', '3']) state = applyBackground(state, { observedAt: 5, task: { id, state: 'completed' } });
  assert.deepEqual(taskProgress(state), { done: 4, total: 4 });
  state = applyBackground(state, { observedAt: 6, turnEnded: true, snapshot: [] });
  assert.deepEqual(taskProgress(state), { done: 4, total: 4 }, 'a finished list stays until the next one starts');
  state = applyBackground(state, { observedAt: 7, task: { id: '10', state: 'created' } });
  assert.deepEqual(taskProgress(state), { done: 0, total: 1 }, 'the first task after a finished list starts a new one');
  assert.equal(taskProgress(undefined), undefined); assert.equal(taskProgress(applyBackground(undefined, { observedAt: 1, turnEnded: false })), undefined);
});

test('the first model seen is the session\'s own, and the working directory is the last one reported', () => {
  let state = applyBackground(undefined, { observedAt: 1, model: { to: 'opus' } });
  assert.deepEqual(state.model, { first: 'opus', now: 'opus' });
  state = applyBackground(state, { observedAt: 2, model: { to: 'haiku', from: 'opus' } });
  assert.deepEqual(state.model, { first: 'opus', now: 'haiku' });
  state = applyBackground(state, { observedAt: 3, model: { to: 'opus', from: 'haiku' } });
  assert.deepEqual(state.model, { first: 'opus', now: 'opus' });
  assert.deepEqual(applyBackground(undefined, { observedAt: 1, model: { to: 'haiku', from: 'opus' } }).model, { first: 'opus', now: 'haiku' }, 'a switch seen before any start names where it came from');
  state = applyBackground(state, { observedAt: 4, turnEnded: false, worktree: true });
  assert.equal(state.worktree, true);
  state = applyBackground(state, { observedAt: 5, turnEnded: false });
  assert.equal(state.worktree, true, 'a hook that says nothing leaves it');
  state = applyBackground(state, { observedAt: 6, turnEnded: false, worktree: false });
  assert.equal(state.worktree, undefined);
});

test('AGENT-HANDOFF-01: a subagent runs while a background launch or its own hooks are live and no SubagentStop ended it; a background one is one the session listed as a task', () => {
  let state = applyBackground(undefined, { observedAt: 1, launched: { id: 'bg', kind: 'subagent' } });
  state = applyBackground(state, { observedAt: 2, helper: { id: 'fg', state: 'tool' } });
  state = applyBackground(state, { observedAt: 3, helper: { id: 'done', state: 'quiet' } });
  state = applyBackground(state, { observedAt: 4, ended: 'done' });
  // A foreground subagent thinking without a tool for longer than the teammate quiet window still runs while the main turn does.
  const live = liveSubagents(state, 4 + TEAMMATE_QUIET_MS + 1);
  assert.deepEqual([...live.running].sort(), ['bg', 'fg']);
  assert.deepEqual([...live.background], ['bg']);
  const ended = applyBackground(state, { observedAt: 5, turnEnded: true });
  assert.deepEqual([...liveSubagents(ended, 6).running], ['bg'], 'a foreground subagent ends with the main turn');
  assert.deepEqual([...liveSubagents(state, 4 + BACKGROUND_STALE_MS).running], [], 'nothing runs once the process has been silent for the stale limit');
  assert.deepEqual([...liveSubagents(undefined, 1).running], []);
});

test('AGENT-HANDOFF-01: a foreground subagent whose SubagentStop was missed counts as running only for 10 minutes after its own last hook', async () => {
  const { FOREGROUND_SUBAGENT_QUIET_MS } = await import('./agent-background.ts');
  let state = applyBackground(undefined, { observedAt: 1_000, helper: { id: 'old', state: 'quiet' } });
  state = applyBackground(state, { observedAt: 1_000 + FOREGROUND_SUBAGENT_QUIET_MS, helper: { id: 'new', state: 'quiet' } });
  assert.deepEqual([...liveSubagents(state, 1_001 + FOREGROUND_SUBAGENT_QUIET_MS).running], ['new'], 'the other’s own hooks are older than 10 minutes');
});

test('AGENT-HANDOFF-01: a foreground subagent inside a 12-minute tool call still runs and counts as a sibling', () => {
  let state = applyBackground(undefined, { observedAt: 0, helper: { id: 'long-tool', state: 'tool' } });
  state = applyBackground(state, { observedAt: 12 * 60_000, helper: { id: 'other', state: 'quiet' } });
  const live = liveSubagents(state, 12 * 60_000 + 1);
  assert.deepEqual([...live.running].sort(), ['long-tool', 'other']);
  assert.equal(live.foreground.size, 2);
});

test('AGENT-HANDOFF-01: the session keeps the permission mode its last main-thread hook reported', () => {
  let state = applyBackground(undefined, { observedAt: 1, permissionMode: 'plan' });
  state = applyBackground(state, { observedAt: 2 });
  assert.equal(state.permissionMode, 'plan');
  assert.equal(applyBackground(state, { observedAt: 3, permissionMode: 'default' }).permissionMode, 'default');
});

test('AGENT-HANDOFF-01: a teammate runs while the session lists its task without an end; it is a background one', async () => {
  const { runsAsTeammate } = await import('./agent-background.ts');
  const open = applyBackground(undefined, { observedAt: 1, snapshot: [{ id: 'task-7', type: 'teammate', status: 'running', name: 'reviewer' }] });
  assert.equal(runsAsTeammate(liveSubagents(open, 2), 'areviewer-0123456789abcdef'), true);
  assert.equal(runsAsTeammate(liveSubagents(open, 2), 'a1b2c3d4e5f6a7b8c'), false);
  const ended = applyBackground(open, { observedAt: 3, snapshot: [] });
  assert.equal(runsAsTeammate(liveSubagents(ended, 4), 'areviewer-0123456789abcdef'), false);
});

test('AGENT-HANDOFF-01: a subagent is finished only when that is known; open tasks, its own signals or a fresh transcript say it runs; otherwise it may still be running', async () => {
  const { subagentState } = await import('./agent-background.ts');
  const now = 10 * BACKGROUND_STALE_MS, id = 'areviewer-0123456789abcdef', old = now - 3 * BACKGROUND_STALE_MS;
  const base = { agentId: id, name: 'reviewer', now, transcriptAt: old, sessionEnded: false };
  const prose = applyBackground(undefined, { observedAt: old, snapshot: [{ id: 'task-9', type: 'teammate', status: 'running' }] });
  assert.equal(subagentState({ ...base, state: prose }), 'unknown', 'a teammate task without a name: neither known finished nor seen running');
  const silent = applyBackground(undefined, { observedAt: old, snapshot: [{ id: 'task-7', type: 'teammate', status: 'running', name: 'reviewer' }] });
  assert.equal(subagentState({ ...base, state: silent }), 'running', 'its task is open, however long the session was quiet');
  const signal = applyBackground(undefined, { observedAt: now - 60_000, helper: { id, state: 'tool' } });
  assert.equal(subagentState({ ...base, state: applyBackground(signal, { observedAt: now - 30_000, turnEnded: true }) }), 'running', 'a fresh signal of its own, also after the main turn ended');
  assert.equal(subagentState({ ...base, state: undefined, transcriptAt: now - 2 * 60_000 }), 'running', 'its transcript was written two minutes ago');
  assert.equal(subagentState({ ...base, state: applyBackground(silent, { observedAt: now, ended: id }) }), 'finished', 'a stop was seen');
  assert.equal(subagentState({ ...base, state: silent, sessionEnded: true }), 'finished', 'the parent session ended');
  assert.equal(subagentState({ ...base, state: undefined }), 'unknown');
});

const MIN = 60_000;
const shell = { id: 'suite', type: 'shell', status: 'running' }, watcher = { id: 'watch', type: 'monitor', status: 'running' };
/** A turn the person starts, a background shell, and the turn's end with what still runs then. */
const personTurn = (state: BackgroundState | undefined, at: number, running: { id: string; type: string; status: string }[]) =>
  applyBackground(applyBackground(applyBackground(state, { observedAt: at, turnEnded: false, promptedBy: 'person' }), { observedAt: at + 1, launched: { id: 'suite', kind: 'shell' } }), { observedAt: at + 2, turnEnded: true, snapshot: running });

test('AGENT-07f: a turn end is held while the wait the agent stated in that turn has a shell or watcher running; a new turn ends it', () => {
  let state = applyBackground(undefined, { observedAt: 1, turnEnded: false, promptedBy: 'person' });
  assert.equal(waitRefusal(state, 2), NOTHING_TO_WAIT_ON, 'nothing runs in the background');
  state = applyBackground(state, { observedAt: 2, launched: { id: 'suite', kind: 'shell' } });
  assert.equal(waitRefusal(state, 3), undefined, 'a shell started in this turn counts before its end');
  state = applyBackground(state, { observedAt: 3, wait: { sentence: 'The contract suite', minutes: 15 } });
  state = applyBackground(state, { observedAt: 4, turnEnded: true, snapshot: [shell] });
  assert.equal(turnEndOf(state), 'held');
  state = applyBackground(state, { observedAt: 4, turnEnd: 'held' });
  assert.deepEqual(state.wait, { sentence: 'The contract suite', minutes: 15, statedAt: 3, heldAt: 4 });
  assert.equal(holdingTasks(state), 1, 'the shell and watchers that hold the turn end, as the queue counts them');
  assert.equal(applyBackground(state, { observedAt: 9, turnEnd: 'held' }).wait?.heldAt, 4, 'a second record of the same hold, from a racing pass, keeps when it began');
  state = applyBackground(state, { observedAt: 5, turnEnded: false, promptedBy: 'background' });
  assert.equal(state.wait, undefined, 'a new turn ends the hold; the agent states it again if it still waits');
  assert.equal(holdingTasks(state), 0);
  state = applyBackground(state, { observedAt: 6, turnEnded: true, snapshot: [shell] });
  assert.equal(turnEndOf(state), 'finished', 'held before, never pinged: the first finish since the person’s prompt is raised');
  const unheld = applyBackground(applyBackground(applyBackground(undefined, { observedAt: 1, turnEnded: false, promptedBy: 'person' }), { observedAt: 2, launched: { id: 'suite', kind: 'shell' } }), { observedAt: 3, wait: { sentence: 'Suite', minutes: 5 } });
  assert.equal(turnEndOf(applyBackground(unheld, { observedAt: 4, turnEnded: true, snapshot: [] })), 'finished', 'the shell ended before the turn did: nothing to hold');
  assert.equal(turnEndOf(applyBackground(unheld, { observedAt: 4, turnEnded: true, snapshot: [watcher] })), 'held', 'a watcher holds too');
});

test('AGENT-07f: the wait a tool call states starts a turn when the turn end was already seen, and is refused without a running shell or watcher', () => {
  let state = personTurn(undefined, 1, [shell]);
  state = applyBackground(state, { observedAt: 10, turnEnded: false, wait: { sentence: 'Suite', minutes: 10 } });
  assert.equal(state.turnStartedBy, 'person', 'no prompt hook said Claude Code started it');
  assert.deepEqual(state.wait, { sentence: 'Suite', minutes: 10, statedAt: 10 });
  assert.equal(waitRefusal(applyBackground(personTurn(undefined, 1, []), { observedAt: 10, turnEnded: false }), 10), NOTHING_TO_WAIT_ON);
});

test('AGENT-07f: one finish between two prompts of the person: a turn the person did not start raises nothing at once while a shell or watcher runs; with none running its finish is due after 3 quiet minutes', () => {
  let state = personTurn(undefined, 1, [shell]);
  assert.equal(turnEndOf(state), 'finished', 'AGENT-07b: a shell alone does not keep the item working; the first end pings');
  state = applyBackground(state, { observedAt: 3, turnEnd: 'finished' });
  state = applyBackground(state, { observedAt: 10, turnEnded: false, promptedBy: 'background' });
  state = applyBackground(state, { observedAt: 11, turnEnded: true, snapshot: [shell] });
  assert.equal(turnEndOf(state), 'already-finished', 'a teammate’s message woke it and the suite still runs');
  state = applyBackground(state, { observedAt: 20, turnEnded: false, promptedBy: 'background' });
  state = applyBackground(state, { observedAt: 21, turnEnded: true, snapshot: [] });
  assert.equal(turnEndOf(state), 'finish-due');
  state = applyBackground(state, { observedAt: 21, turnEnd: 'finish-due' });
  assert.equal(releaseDue(state, 21 + AGENT_WAIT_QUIET_MS - 1), undefined);
  assert.equal(releaseDue(state, 21 + AGENT_WAIT_QUIET_MS), 'finished');
  assert.equal(releaseDue(applyBackground(state, { observedAt: 100, turnEnded: false, promptedBy: 'background' }), 21 + AGENT_WAIT_QUIET_MS), undefined, 'a new turn within the 3 minutes takes it');
  state = applyBackground(state, { observedAt: 21 + AGENT_WAIT_QUIET_MS, released: 'finished' });
  assert.equal(releaseDue(state, 10 * AGENT_WAIT_QUIET_MS), undefined, 'raised once');
  const prompted = applyBackground(state, { observedAt: 300_000, turnEnded: false, promptedBy: 'person' });
  assert.equal(prompted.sincePersonPrompt, undefined, 'the person’s prompt starts the count again');
  assert.equal(turnEndOf(applyBackground(prompted, { observedAt: 300_001, turnEnded: true, snapshot: [shell] })), 'finished');
  const again = applyBackground(applyBackground(personTurn(undefined, 1, [shell]), { observedAt: 3, turnEnd: 'finished' }), { observedAt: 4, turnEnded: false, promptedBy: 'person' });
  assert.equal(turnEndOf(applyBackground(again, { observedAt: 5, turnEnded: true, snapshot: [shell] })), 'finished', 'a turn the person started always pings');
});

test('AGENT-07f: a held item is released 3 minutes after its last shell or watcher ended, and at the latest its stated minutes plus 3 after the turn end', () => {
  const held = (minutes: number) => {
    let state = applyBackground(applyBackground(applyBackground(undefined, { observedAt: 0, turnEnded: false, promptedBy: 'person' }), { observedAt: 1, launched: { id: 'suite', kind: 'shell' } }), { observedAt: 2, wait: { sentence: 'Suite', minutes } });
    state = applyBackground(state, { observedAt: 1000, turnEnded: true, snapshot: [shell, watcher] });
    return applyBackground(state, { observedAt: 1000, turnEnd: 'held' });
  };
  let state = held(15);
  assert.equal(releaseDue(state, 1000 + 15 * MIN + AGENT_WAIT_QUIET_MS - 1), undefined);
  assert.equal(releaseDue(state, 1000 + 15 * MIN + AGENT_WAIT_QUIET_MS), 'still-waiting', 'a hung suite is seen');
  state = applyBackground(state, { observedAt: 5 * MIN, snapshot: [watcher] });
  assert.equal(releaseDue(state, 9 * MIN), undefined, 'the watcher still runs');
  state = applyBackground(state, { observedAt: 6 * MIN, snapshot: [] });
  assert.equal(state.besideEndedAt, 6 * MIN);
  assert.equal(releaseDue(state, 6 * MIN + AGENT_WAIT_QUIET_MS - 1), undefined);
  assert.equal(releaseDue(state, 6 * MIN + AGENT_WAIT_QUIET_MS), 'finished');
  assert.equal(AGENT_WAIT_MAX_MINUTES, 60);
});

test('AGENT-07f: a finish due at a turn end starts the 60 minutes, and once they are used up a turn end with nothing running finishes at once', () => {
  let state = applyBackground(undefined, { observedAt: 1, turnEnded: false, promptedBy: 'person' });
  state = applyBackground(state, { observedAt: 2, turnEnded: true, snapshot: [] });
  state = applyBackground(state, { observedAt: 3, turnEnd: 'finished' });
  state = applyBackground(state, { observedAt: 10, turnEnded: false, promptedBy: 'background' });
  state = applyBackground(state, { observedAt: 11, turnEnded: true, snapshot: [] });
  assert.equal(turnEndOf(state), 'finish-due');
  state = applyBackground(state, { observedAt: 11, turnEnd: 'finish-due' });
  assert.equal(state.sincePersonPrompt?.firstWithheldAt, 11);
  state = applyBackground(state, { observedAt: 11 + 60 * 60_000, turnEnded: false, promptedBy: 'background' });
  assert.equal(state.sincePersonPrompt?.firstWithheldAt, 11, 'a new turn keeps it');
  state = applyBackground(state, { observedAt: 12 + 60 * 60_000, turnEnded: true, snapshot: [] });
  assert.equal(turnEndOf(state), 'finished');
});
