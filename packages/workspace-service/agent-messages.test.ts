import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_MESSAGES_COLLECTION, PARTLY_TYPED } from '../core/agent-messages.ts';
import type { AgentMessagesView } from '../core/agent-messages.ts';
import { messageInput } from '../session-runtime/prompt-input.ts';
import type { SessionRecord, SessionTurn } from '../session-runtime/protocol.ts';
import type { PluginRecord, PluginStorage } from '../plugin-sdk/host.ts';
import type { WorkspaceState } from '../core/control.ts';
import { AgentMessageQueues } from './agent-messages.ts';
import { TURN_SETTLE_MS } from './agent-message-sender.ts';

const NODE = 'agent-node', SESSION = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
function memoryStorage(): PluginStorage & { rows: Map<string, PluginRecord> } {
  const rows = new Map<string, PluginRecord>(), key = (collection: string, id: string) => `${collection}/${id}`;
  return {
    rows,
    get: (collection, id) => rows.get(key(collection, id)),
    put: (collection, id, value) => { const record = { key: id, value, updatedAt: Date.now() }; rows.set(key(collection, id), record); return record; },
    delete: (collection, id) => rows.delete(key(collection, id)),
    list: collection => [...rows.entries()].filter(([name]) => name.startsWith(`${collection}/`)).map(([, record]) => record),
    transaction: work => work(),
  };
}
const workspace = (data: Record<string, unknown> = {}, nodes = [NODE]): WorkspaceState => ({
  revision: 1, nodes: nodes.map(id => ({ id, resourceId: `r-${id}`, title: 'Agent', position: { x: 0, y: 0 } })),
  resources: nodes.map(id => ({ id: `r-${id}`, pluginId: 'agent.session', data: { provider: 'claude', sessionId: SESSION, ...data } })), links: [],
} as unknown as WorkspaceState);
const session = (turn?: SessionTurn, extra: Partial<SessionRecord> = {}) => ({ id: SESSION, nodeId: NODE, state: 'running', ...(turn ? { turn } : {}), ...extra }) as SessionRecord;
const turn = (signal: SessionTurn['signal'], sequence: number, background?: number): SessionTurn => ({ signal, sequence, at: new Date(0).toISOString(), ...(background ? { background } : {}) });

function harness(options: { state?: WorkspaceState; session?: SessionRecord; failInput?: (count: number) => boolean; submitDelayMs?: number; slowInput?: () => Promise<void>; heldOn?: (sessionId: string) => number } = {}) {
  let now = Date.parse('2026-11-29T10:00:00.000Z'), state = options.state ?? workspace(), current: SessionRecord | undefined = options.session ?? session(turn('working', 1));
  const storage = memoryStorage(), inputs: { sessionId: string; data: string; source?: string; at: number }[] = [];
  let calls = 0;
  const runtime = {
    async call<T>(method: string, input?: unknown): Promise<T> {
      if (method === 'sessions.read') { if (!current) throw Object.assign(new Error('not connected'), { code: 'SUPERVISOR_NOT_CONNECTED' }); return { session: current } as T; }
      if (method === 'sessions.input') {
        calls++;
        if (options.failInput?.(calls)) throw new Error('Session has no live process');
        await options.slowInput?.();
        inputs.push({ ...(input as { sessionId: string; data: string }), at: performance.now() }); return {} as T;
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  let ids = 0;
  const queues = new AgentMessageQueues(storage, { read: async () => state }, runtime, { ...(options.heldOn ? { heldOn: options.heldOn } : {}), now: () => now, newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`, ...(options.submitDelayMs === undefined ? { submitDelayMs: 0 } : options.submitDelayMs < 0 ? {} : { submitDelayMs: options.submitDelayMs }) });
  return {
    queues, storage, inputs,
    run: (input: Record<string, unknown>, nodeId = NODE) => queues.run(nodeId, input) as Promise<AgentMessagesView & { goalQuestion?: string; askingQuestion?: string }>,
    at: (ms: number) => { now += ms; },
    set: (next: { session?: SessionRecord | null; state?: WorkspaceState }) => { if (next.session !== undefined) current = next.session ?? undefined; if (next.state) state = next.state; },
    pass: async () => { await queues.observe(current ? [current] : [], state); await queues.settled(); },
    typed: () => inputs.map(entry => entry.data).join(''),
  };
}

test('QUEUE-01, -11: the person’s edits are kept per item in host storage, as an additive record', async () => {
  const h = harness();
  await h.run({ operation: 'add', text: 'one' });
  const view = await h.run({ operation: 'add', text: 'two', armed: true });
  assert.deepEqual(view.messages.map(message => message.text), ['one', 'two']);
  assert.equal(view.condition, 'working');
  const stored = h.storage.get(AGENT_MESSAGES_COLLECTION, NODE)!.value as { version: number; sendInOrder: boolean; messages: { text: string; armedAt?: string }[] };
  assert.equal(stored.version, 1);
  assert.equal(stored.sendInOrder, false);
  assert.ok(stored.messages[1].armedAt);
  await assert.rejects(h.run({ operation: 'add', text: 'x' }, 'missing'), /agent items/);
});

test('QUEUE-05, -09: a turn end sends the first armed message verbatim through the session input, then the next on the next turn end', async () => {
  const h = harness();
  await h.run({ operation: 'add', text: 'first line\nsecond line', armed: true });
  await h.run({ operation: 'add', text: 'later', armed: true });
  await h.pass();
  h.set({ session: session(turn('turn-ended', 2)) }); await h.pass();
  assert.equal(h.inputs.length, 0, 'the settle has not passed');
  h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.typed(), `${messageInput('first line\nsecond line').join('')}\r`);
  assert.ok(h.inputs.every(entry => entry.sessionId === SESSION && entry.source === undefined), 'never counted as the person’s typing');
  const after = await h.run({ operation: 'list' });
  assert.deepEqual(after.messages.map(message => message.text), ['later'], 'a sent message leaves the list');
  h.at(60_000); await h.pass();
  assert.equal(h.inputs.length, 2, 'one message per turn');
  h.set({ session: session(turn('working', 3)) }); await h.pass();
  h.set({ session: session(turn('turn-ended', 4)) }); await h.pass(); h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.inputs.at(-2)?.data, 'later');
});

test('QUEUE-04, -07: nothing goes by itself while the agent asks or a goal runs; Send now asks the person first in both cases, unless the item shows the agent back at its prompt', async () => {
  const h = harness({ session: session(turn('asking', 2)) });
  const { messages: [message] } = await h.run({ operation: 'add', text: 'one', armed: true });
  await h.pass(); h.at(60_000); await h.pass();
  assert.equal(h.inputs.length, 0);
  assert.equal((await h.run({ operation: 'list' })).condition, 'asking');
  assert.equal((await h.run({ operation: 'send', id: message.id })).askingQuestion, 'Claude may still be asking. Send anyway?');
  await h.queues.settled();
  assert.equal(h.inputs.length, 0, 'nothing typed without the person’s yes');
  h.set({ session: session(turn('turn-ended', 3)), state: workspace({ goal: { state: 'running' } }) });
  await h.pass(); h.at(60_000); await h.pass();
  assert.equal(h.inputs.length, 0, 'a running goal owns the turn ends');
  const asked = await h.run({ operation: 'send', id: message.id });
  assert.equal(asked.goalQuestion, 'Claude is working on a goal; this message joins its current turn.');
  assert.equal(h.inputs.length, 0);
  await h.run({ operation: 'send', id: message.id, goalConfirmed: true }); await h.queues.settled();
  assert.equal(h.typed(), 'one\r');
});

test('QUEUE-07, -11: a box agent whose box is away is held; a stopped session waits for Resume and its ready', async () => {
  const h = harness({ state: workspace({ runsOn: '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6' }) });
  await h.run({ operation: 'add', text: 'one', armed: true });
  h.set({ session: null }); await h.pass();
  assert.equal((await h.run({ operation: 'list' })).condition, 'box');
  h.set({ session: session(turn('turn-ended', 9), { state: 'exited' }), state: workspace() }); await h.pass();
  assert.equal((await h.run({ operation: 'list' })).condition, 'stopped');
  const resumed = { ...session(), id: '8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e' };
  h.set({ session: { ...resumed, state: 'starting' }, state: workspace({ sessionId: resumed.id }) }); await h.pass();
  h.set({ session: { ...resumed, turn: turn('ready', 1) } }); await h.pass(); h.at(2000); await h.pass();
  assert.equal(h.typed(), 'one\r');
  assert.equal(h.inputs[0].sessionId, resumed.id);
});

test('QUEUE-08: arming while the agent already waits counts down three seconds; Wait for next turn keeps it for the next turn end', async () => {
  const h = harness({ session: session(turn('turn-ended', 5)) });
  const { messages: [message] } = await h.run({ operation: 'add', text: 'one' });
  await h.pass();
  const armed = await h.run({ operation: 'arm', id: message.id });
  assert.ok(armed.messages[0].sendAfter, 'counting down');
  h.at(2999); await h.pass();
  assert.equal(h.inputs.length, 0);
  await h.run({ operation: 'wait', id: message.id });
  h.at(10_000); await h.pass();
  assert.equal(h.inputs.length, 0, 'the turn end it counted down on is used');
  assert.equal((await h.run({ operation: 'list' })).alreadyWaiting, true);
  await h.run({ operation: 'disarm', id: message.id }); await h.run({ operation: 'arm', id: message.id });
  h.at(3000); await h.pass();
  assert.equal(h.typed(), 'one\r');
});

test('QUEUE-11: after a restart a turn end from before is not replayed; the item’s next turn end sends', async () => {
  const h = harness({ session: session(turn('turn-ended', 5)) });
  h.storage.put(AGENT_MESSAGES_COLLECTION, NODE, { version: 1, sendInOrder: false, messages: [{ id: '00000000-0000-4000-8000-0000000000aa', text: 'kept', createdAt: '2026-11-28T10:00:00.000Z', armedAt: '2026-11-28T10:00:00.000Z', sendAfter: '2026-11-28T10:00:03.000Z' }] });
  await h.pass(); h.at(60_000); await h.pass();
  assert.equal(h.inputs.length, 0, 'neither the old turn end nor the old countdown fires');
  assert.equal((await h.run({ operation: 'list' })).alreadyWaiting, true);
  h.set({ session: session(turn('working', 6)) }); await h.pass();
  h.set({ session: session(turn('turn-ended', 7)) }); await h.pass(); h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.typed(), 'kept\r');
});

test('QUEUE-10: a failed send says whether anything was typed, and is never sent again by itself', async () => {
  const nothing = harness({ failInput: () => true, session: session(turn('turn-ended', 2)) });
  const { messages: [first] } = await nothing.run({ operation: 'add', text: 'one' });
  await nothing.run({ operation: 'send', id: first.id }); await nothing.queues.settled();
  const failed = (await nothing.run({ operation: 'list' })).messages[0];
  assert.deepEqual(failed.failure, { reason: 'Not sent: the session is not running. Nothing was typed.', typed: 'nothing' });
  const partly = harness({ failInput: count => count === 2, session: session(turn('working', 1)) });
  await partly.run({ operation: 'add', text: 'one\ntwo', armed: true });
  await partly.pass();
  partly.set({ session: session(turn('turn-ended', 2)) }); await partly.pass(); partly.at(TURN_SETTLE_MS); await partly.pass();
  const view = await partly.run({ operation: 'list' });
  assert.deepEqual(view.messages[0].failure, { reason: PARTLY_TYPED, typed: 'partly' });
  partly.set({ session: session(turn('working', 3)) }); await partly.pass();
  partly.set({ session: session(turn('turn-ended', 4)) }); await partly.pass(); partly.at(60_000); await partly.pass();
  assert.equal(partly.inputs.length, 1, 'not retried by itself');
});

test('QUEUE-10: a message a stopped service left being typed reads as failed, maybe partly typed', async () => {
  const h = harness();
  h.storage.put(AGENT_MESSAGES_COLLECTION, NODE, { version: 1, sendInOrder: false, messages: [{ id: '00000000-0000-4000-8000-0000000000bb', text: 'half', createdAt: '2026-11-28T10:00:00.000Z', sendingSince: '2026-11-28T10:00:01.000Z' }] });
  h.queues.recover();
  assert.equal((await h.run({ operation: 'list' })).messages[0].failure?.typed, 'partly');
});

test('QUEUE-11, -13: deleting the item deletes its queue; the counts the card mark reads are per item, armed apart', async () => {
  const h = harness({ state: workspace({}, [NODE, 'other']) });
  await h.run({ operation: 'add', text: 'one', armed: true });
  await h.run({ operation: 'add', text: 'two' });
  await h.run({ operation: 'add', text: 'x' }, 'other');
  assert.deepEqual(h.queues.counts(), { [NODE]: { count: 2, armed: 1 }, other: { count: 1, armed: 0 } });
  const { DELETED_QUEUE_KEPT_MS } = await import('./agent-messages.ts');
  h.set({ state: workspace({}, [NODE]) }); await h.pass(); h.at(DELETED_QUEUE_KEPT_MS); await h.pass();
  assert.equal(h.storage.get(AGENT_MESSAGES_COLLECTION, 'other'), undefined);
  assert.deepEqual(Object.keys(h.queues.counts()), [NODE]);
});

test('QUEUE-06: an auto-compact session start after the agent asked does not send an armed message mid-turn', async () => {
  const { nextTurn } = await import('../session-runtime/goals.ts');
  const asking = nextTurn({ signal: 'working', sequence: 1, at: new Date(0).toISOString() }, 'asking', [], new Date(0).toISOString())!;
  const h = harness({ session: session(asking) });
  await h.run({ operation: 'add', text: 'one', armed: true }); await h.pass();
  const started = nextTurn(asking, 'ready', [], new Date(1).toISOString()) ?? asking;
  h.set({ session: session(started) }); await h.pass(); h.at(5000); await h.pass();
  assert.equal(h.inputs.length, 0);
});

test('QUEUE-08: only arming counts down; deleting, disarming or moving the head message never starts a countdown on the next', async () => {
  for (const change of ['remove', 'disarm', 'move'] as const) {
    const h = harness({ session: session(turn('turn-ended', 5)) });
    await h.pass();
    const first = (await h.run({ operation: 'add', text: 'first' })).messages[0];
    const second = (await h.run({ operation: 'add', text: 'second' })).messages[1];
    await h.run({ operation: 'arm', id: first.id });
    await h.run({ operation: 'wait', id: first.id });
    await h.run({ operation: 'arm', id: second.id });
    const after = await h.run(change === 'move' ? { operation: 'move', id: second.id, index: 0 } : { operation: change, id: first.id });
    assert.equal(after.messages.find(message => message.id === second.id)?.sendAfter, undefined, change);
    h.at(10_000); await h.pass();
    assert.equal(h.inputs.length, 0, change);
  }
});

test('QUEUE-08: a turn that starts during a countdown ends it; the message stays armed for the next turn end, after its settle, never on a failed turn', async () => {
  const h = harness({ session: session(turn('turn-ended', 5)) });
  await h.pass();
  const { messages: [message] } = await h.run({ operation: 'add', text: 'one' });
  await h.run({ operation: 'arm', id: message.id });
  h.set({ session: session(turn('working', 6)) }); h.at(1000); await h.pass();
  const listed = (await h.run({ operation: 'list' })).messages[0];
  assert.equal(listed.sendAfter, undefined, 'the countdown ended with the new turn');
  assert.ok(listed.armedAt, 'still armed');
  h.at(5000); await h.pass();
  h.set({ session: session(turn('turn-failed', 7)) }); await h.pass(); h.at(10_000); await h.pass();
  assert.equal(h.inputs.length, 0, 'a failed turn sends nothing');
  h.set({ session: session(turn('working', 8)) }); await h.pass();
  h.set({ session: session(turn('turn-ended', 9)) }); await h.pass();
  assert.equal(h.inputs.length, 0, 'the settle runs first');
  h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.typed(), 'one\r');
});

test('QUEUE-07: a paused goal resumes on the next turn end, so it holds armed messages too: one of the two acts on a turn end', async () => {
  for (const goal of [{ state: 'paused' }, { state: 'paused', agentStopped: true }, { state: 'running' }]) {
    const h = harness({ session: session(turn('working', 1)), state: workspace({ goal }) });
    await h.run({ operation: 'add', text: 'one', armed: true }); await h.pass();
    h.set({ session: session(turn('turn-ended', 2)) }); await h.pass(); h.at(60_000); await h.pass();
    assert.equal(h.inputs.length, 0, JSON.stringify(goal));
    assert.equal((await h.run({ operation: 'list' })).condition, 'goal');
  }
  for (const goal of [{ state: 'met' }, { state: 'stopped' }, { state: 'proposed' }]) {
    const h = harness({ session: session(turn('working', 1)), state: workspace({ goal }) });
    await h.run({ operation: 'add', text: 'one', armed: true }); await h.pass();
    h.set({ session: session(turn('turn-ended', 2)) }); await h.pass(); h.at(TURN_SETTLE_MS); await h.pass();
    assert.equal(h.typed(), 'one\r', JSON.stringify(goal));
  }
});

test('QUEUE-04: Send now waits until the agent has said it is ready, and on a supervisor without turn records until its item shows it at its prompt', async () => {
  const starting = harness({ session: session(undefined, { state: 'starting' }) });
  const { messages: [first] } = await starting.run({ operation: 'add', text: 'yes' });
  assert.equal((await starting.run({ operation: 'list' })).condition, 'starting');
  await assert.rejects(starting.run({ operation: 'send', id: first.id }), /Claude is starting: wait until it is ready/);
  const silent = harness({ session: session() });
  const { messages: [second] } = await silent.run({ operation: 'add', text: 'yes' });
  await assert.rejects(silent.run({ operation: 'send', id: second.id }), /Claude has not said it is ready yet/);
  const prompt = workspace();
  Object.assign(prompt.nodes[0], { activity: 'idle', attention: 'none' });
  silent.set({ state: prompt });
  assert.equal((await silent.run({ operation: 'list' })).atPrompt, true);
  await silent.run({ operation: 'send', id: second.id }); await silent.queues.settled();
  assert.equal(silent.typed(), 'yes\r');
});

test('QUEUE-09: Enter follows the message after the same pause every prompt from the table gets, also for one line', async () => {
  const { SUBMIT_DELAY_MS } = await import('../session-runtime/prompt-input.ts');
  const h = harness({ session: session(turn('turn-ended', 2)), submitDelayMs: -1 });
  const { messages: [message] } = await h.run({ operation: 'add', text: 'one line' });
  await h.run({ operation: 'send', id: message.id }); await h.queues.settled();
  assert.deepEqual(h.inputs.map(entry => entry.data), ['one line', '\r']);
  assert.ok(h.inputs[1].at - h.inputs[0].at >= SUBMIT_DELAY_MS - 5, `${h.inputs[1].at - h.inputs[0].at} ms`);
});

test('QUEUE-11: an item deleted while its message is typed gets nothing more typed and no record written back', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const h = harness({ session: session(turn('turn-ended', 2)), slowInput: () => gate });
  const { messages: [message] } = await h.run({ operation: 'add', text: 'one' });
  await h.run({ operation: 'send', id: message.id });
  h.set({ state: workspace({}, []) });
  const stored = JSON.stringify(h.storage.get(AGENT_MESSAGES_COLLECTION, NODE));
  release(); await h.queues.settled();
  assert.equal(h.inputs.some(entry => entry.data === '\r'), false, 'no Enter for a deleted item');
  assert.equal(JSON.stringify(h.storage.get(AGENT_MESSAGES_COLLECTION, NODE)), stored, 'nothing written for it after the delete');
});

test('QUEUE-11: an archived item sends nothing: its armed messages wait and Send now is refused', async () => {
  const h = harness({ session: session(turn('working', 1)) });
  const { messages: [message] } = await h.run({ operation: 'add', text: 'one', armed: true });
  await h.pass();
  const archived = workspace();
  Object.assign(archived.nodes[0], { archivedAt: '2026-11-29T10:00:00.000Z' });
  h.set({ state: archived, session: session(turn('turn-ended', 2)) }); await h.pass(); h.at(60_000); await h.pass();
  assert.equal(h.inputs.length, 0);
  await assert.rejects(h.run({ operation: 'send', id: message.id }), /Restore this item/);
  assert.ok(h.storage.get(AGENT_MESSAGES_COLLECTION, NODE), 'the queue is kept with the archived item');
});

test('QUEUE-11: a deleted item’s queue is kept for a while and comes back with the item; only then is it deleted', async () => {
  const { DELETED_QUEUE_KEPT_MS } = await import('./agent-messages.ts');
  const h = harness();
  await h.run({ operation: 'add', text: 'kept' });
  h.set({ state: workspace({}, []) }); await h.pass();
  h.at(DELETED_QUEUE_KEPT_MS - 1000); await h.pass();
  assert.ok(h.storage.get(AGENT_MESSAGES_COLLECTION, NODE), 'kept while the item could come back');
  h.set({ state: workspace() }); await h.pass();
  assert.deepEqual((await h.run({ operation: 'list' })).messages.map(message => message.text), ['kept']);
  h.set({ state: workspace({}, []) }); await h.pass();
  h.at(DELETED_QUEUE_KEPT_MS); await h.pass();
  assert.equal(h.storage.get(AGENT_MESSAGES_COLLECTION, NODE), undefined);
});

test('QUEUE-10: a message an interrupted send left being typed reads failed once its item is back', async () => {
  const h = harness();
  h.storage.put(AGENT_MESSAGES_COLLECTION, NODE, { version: 1, sendInOrder: false, messages: [{ id: '00000000-0000-4000-8000-0000000000cc', text: 'half', createdAt: '2026-11-28T10:00:00.000Z', sendingSince: '2026-11-28T10:00:01.000Z' }] });
  await h.pass();
  assert.equal((await h.run({ operation: 'list' })).messages[0].failure?.typed, 'partly');
});

test('QUEUE-05: two items on one session never type two messages into one turn end', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const h = harness({ state: workspace({}, [NODE, 'alias']), session: session(turn('working', 1)), slowInput: () => gate });
  await h.run({ operation: 'add', text: 'one', armed: true });
  await h.run({ operation: 'add', text: 'two', armed: true }, 'alias');
  await h.pass();
  h.set({ session: session(turn('turn-ended', 2)) }); await h.queues.observe([session(turn('turn-ended', 2))], workspace({}, [NODE, 'alias']));
  h.at(TURN_SETTLE_MS); await h.queues.observe([session(turn('turn-ended', 2))], workspace({}, [NODE, 'alias']));
  release(); await h.queues.settled();
  assert.equal(h.inputs.filter(entry => entry.data === '\r').length, 1);
});

test('QUEUE-04: while the agent may still be asking, Send now types only after the person confirms, or at once when its item shows it back at its prompt', async () => {
  const confirmed = harness({ session: session(turn('asking', 2)) });
  const { messages: [first] } = await confirmed.run({ operation: 'add', text: 'one' });
  await confirmed.run({ operation: 'send', id: first.id, askingConfirmed: true }); await confirmed.queues.settled();
  assert.equal(confirmed.typed(), 'one\r');
  const prompt = workspace();
  Object.assign(prompt.nodes[0], { activity: 'idle', attention: 'none' });
  const settled = harness({ session: session(turn('asking', 2)), state: prompt });
  const { messages: [second] } = await settled.run({ operation: 'add', text: 'two' });
  const reply = await settled.run({ operation: 'send', id: second.id }); await settled.queues.settled();
  assert.equal(reply.askingQuestion, undefined);
  assert.equal(settled.typed(), 'two\r');
});

test('QUEUE-07: a goal the item keeps from another session (one that ran on another supervisor) holds nothing', async () => {
  const h = harness({ session: session(turn('working', 1)), state: workspace({ goal: { state: 'paused', sessionId: '00000000-0000-4000-8000-00000000ffff' } }) });
  await h.run({ operation: 'add', text: 'one', armed: true }); await h.pass();
  h.set({ session: session(turn('turn-ended', 2)) }); await h.pass(); h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.typed(), 'one\r');
  const own = harness({ session: session(turn('working', 1)), state: workspace({ goal: { state: 'paused', sessionId: SESSION } }) });
  await own.run({ operation: 'add', text: 'one', armed: true }); await own.pass();
  own.set({ session: session(turn('turn-ended', 2)) }); await own.pass(); own.at(60_000); await own.pass();
  assert.equal(own.inputs.length, 0, 'its own session’s goal holds');
});

test('QUEUE-06, AGENT-07f: a turn end held on the agent\u2019s stated wait holds armed messages like background work, also on a watcher alone', async () => {
  let held = 1;
  const h = harness({ session: session(turn('working', 1)), heldOn: sessionId => sessionId === SESSION ? held : 0 });
  await h.run({ operation: 'add', text: 'next', armed: true });
  await h.pass();
  h.set({ session: session(turn('turn-ended', 2)) }); await h.pass(); h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.inputs.length, 0, 'the watcher holds the turn end, so the message waits');
  const view = await h.run({ operation: 'list' });
  assert.deepEqual([view.condition, view.backgroundWork], ['working', 1]);
  held = 0;
  await h.pass(); h.at(TURN_SETTLE_MS); await h.pass();
  assert.equal(h.inputs.at(-2)?.data, 'next', 'released: the held turn end is finished and the message goes');
});
