import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { SupervisorConnection, connectSupervisor } from '../session-runtime/client.ts';
import { startSupervisor } from '../session-runtime/supervisor.ts';
import { JournaledHookReader } from './journaled-hooks.ts';
import { workspacePaths, readWorkspaceSecret } from './paths.ts';

async function until(check: () => boolean, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (!check()) { if (Date.now() > deadline) throw new Error('Timed out waiting for journaled hooks'); await new Promise(resolve => setTimeout(resolve, 10)); }
}

test('hooks journaled on a supervisor reach the handler in order and once when nothing stops between handling and acknowledging, also across a dropped connection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-journaled-hooks-')), paths = workspacePaths(directory);
  let supervisor = await startSupervisor(directory);
  const address = { socket: paths.socket, token: readWorkspaceSecret(paths.token) };
  const handled: string[] = [];
  const handle = async (event: Record<string, unknown>) => { handled.push(String(event.label)); return event.event === 'UserPromptSubmit' ? { sessionTitle: `after ${event.label}` } : { ignored: true }; };
  const report = async (label: string, event = 'Stop') => {
    const client = await connectSupervisor(directory);
    try { return await client.call('hooks.report', { sessionId: 'session-a', event: { event, label } }); } finally { client.close(); }
  };
  let reader = new JournaledHookReader(new SupervisorConnection(address), handle, { pollMs: 50 });
  try {
    await report('one'); reader.start(); await report('two', 'UserPromptSubmit');
    await until(() => handled.length === 2);
    assert.deepEqual(handled, ['one', 'two']);
    await delay(150);
    assert.deepEqual(await report('three', 'UserPromptSubmit'), { sessionTitle: 'after two' }, 'the next prompt hook prints what the handler answered');

    // The machine's supervisor restarts: the reader's connection drops and comes back by itself.
    await supervisor.close();
    supervisor = await startSupervisor(directory);
    await report('four'); await report('five');
    await until(() => handled.length === 5);
    assert.deepEqual(handled, ['one', 'two', 'three', 'four', 'five']);

    // A reader on a new connection, as after a restart of the workspace service, starts after what was acknowledged.
    reader.stop();
    await report('six');
    reader = new JournaledHookReader(new SupervisorConnection(address), handle, { pollMs: 50 }); reader.start();
    await until(() => handled.length === 6);
    await delay(200);
    assert.deepEqual(handled, ['one', 'two', 'three', 'four', 'five', 'six']);
  } finally { reader.stop(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});

test('an event the handler fails on is reported and does not hold back the ones after it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-journaled-hook-failure-')), paths = workspacePaths(directory);
  const supervisor = await startSupervisor(directory);
  const handled: string[] = [], failures: string[] = [];
  const reader = new JournaledHookReader(new SupervisorConnection({ socket: paths.socket, token: readWorkspaceSecret(paths.token) }), async event => {
    if (event.label === 'bad') throw new Error('handler failed');
    handled.push(String(event.label)); return {};
  }, { pollMs: 50, failed: error => { failures.push((error as Error).message); } });
  const client = await connectSupervisor(directory);
  try {
    for (const label of ['bad', 'good']) await client.call('hooks.report', { sessionId: 'session-a', event: { event: 'Stop', label } });
    reader.start();
    await until(() => handled.length === 1);
    assert.deepEqual([handled, failures], [['good'], ['handler failed']]);
  } finally { client.close(); reader.stop(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});

/** An in-memory stand-in for a supervisor's hook journal, whose calls can be made to fail. */
function memoryJournal(journalId = 'journal-1') {
  const state = { journalId, events: [] as { sequence: number; sessionId: string; event: Record<string, unknown> }[], acknowledged: 0, droppedThrough: 0,
    replies: new Map<string, unknown>(), failReplies: 0, calls: [] as string[] };
  const connection = {
    async call(method: string, input?: Record<string, unknown>) {
      state.calls.push(method);
      if (method === 'hooks.read') return { journalId: state.journalId, acknowledgedThrough: state.acknowledged, droppedThrough: state.droppedThrough, events: state.events.filter(entry => entry.sequence > state.acknowledged) };
      if (method === 'hooks.reply') { if (state.failReplies-- > 0) throw new Error('connection dropped'); state.replies.set(String(input!.sessionId), input!.reply); return {}; }
      if (method === 'hooks.acknowledge') { state.acknowledged = Math.max(state.acknowledged, Number(input!.through)); state.events = state.events.filter(entry => entry.sequence > state.acknowledged); return {}; }
      return {};
    },
    onNotification: () => () => {}, onConnect: () => () => {}, close: () => {},
  } as unknown as ConstructorParameters<typeof JournaledHookReader>[0];
  return { state, connection };
}

test('an event is not taken as handled until the reply it produced is held on the supervisor', async () => {
  const { state, connection } = memoryJournal();
  state.events.push({ sequence: 1, sessionId: 'session-a', event: { event: 'UserPromptSubmit', label: 'prompt' } });
  state.failReplies = 1;
  let handled = 0;
  const reader = new JournaledHookReader(connection, async () => { handled++; return { sessionTitle: 'Named' }; }, { pollMs: 60_000 });
  try {
    await reader.drain();
    assert.equal(state.acknowledged, 0, 'nothing is acknowledged while the reply is not held');
    await reader.drain();
    assert.deepEqual(state.replies.get('session-a'), { sessionTitle: 'Named' });
    assert.equal(state.acknowledged, 1);
    assert.equal(handled, 2, 'the event is handled again rather than its reply lost');
  } finally { reader.stop(); }
});

test('a recreated journal starts its sequences again, and the reader handles them instead of acknowledging them unread', async () => {
  const { state, connection } = memoryJournal('journal-1');
  const handled: string[] = [];
  const reader = new JournaledHookReader(connection, async event => { handled.push(String(event.label)); return {}; }, { pollMs: 60_000 });
  try {
    state.events.push({ sequence: 1, sessionId: 's', event: { event: 'Stop', label: 'a' } }, { sequence: 2, sessionId: 's', event: { event: 'Stop', label: 'b' } });
    await reader.drain();
    Object.assign(state, { journalId: 'journal-2', acknowledged: 0, events: [{ sequence: 1, sessionId: 's', event: { event: 'Stop', label: 'c' } }] });
    await reader.drain();
    assert.deepEqual(handled, ['a', 'b', 'c']);
  } finally { reader.stop(); }
});

test('events the supervisor dropped before they were read are reported as a gap, once', async () => {
  const { state, connection } = memoryJournal();
  const gaps: unknown[] = [], handled: string[] = [];
  Object.assign(state, { droppedThrough: 5, events: [{ sequence: 6, sessionId: 's', event: { event: 'Stop', label: 'kept' } }] });
  const reader = new JournaledHookReader(connection, async event => { handled.push(String(event.label)); return {}; }, { pollMs: 60_000, gap: range => { gaps.push(range); } });
  try {
    await reader.drain(); await reader.drain();
    assert.deepEqual(gaps, [{ after: 0, through: 5 }]);
    assert.deepEqual(handled, ['kept']);
  } finally { reader.stop(); }
});
