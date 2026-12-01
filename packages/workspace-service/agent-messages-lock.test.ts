import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryStore, WorkspaceControl } from '../core/control.ts';
import type { SessionRecord, SessionTurn } from '../session-runtime/protocol.ts';
import type { PluginStorage } from '../plugin-sdk/host.ts';
import { applyAtHead } from './apply-at-head.ts';
import { AgentMessageQueues } from './agent-messages.ts';
import { AgentInterrupts, BEING_TOLD_NOTICE } from './agent-interrupts.ts';

function memoryStorage(): PluginStorage {
  const rows = new Map<string, Map<string, unknown>>(), of = (collection: string) => rows.get(collection) ?? rows.set(collection, new Map()).get(collection)!;
  return { get: (collection, key) => of(collection).has(key) ? { key, value: of(collection).get(key) } as never : undefined,
    put: (collection, key, value) => { of(collection).set(key, value); return { key, value } as never; }, delete: (collection, key) => of(collection).delete(key),
    list: collection => [...of(collection)].map(([key, value]) => ({ key, value })) as never, transaction: work => work() };
}

test('AGENT-HANDOFF-01, QUEUE-09: while a hand-off or a coffee holds an agent, its queue types nothing into it; the armed message goes once the hold ends', async () => {
  const control = new WorkspaceControl(new MemoryStore()), nodeId = randomUUID(), sessionId = randomUUID(), typed: string[] = [];
  await applyAtHead(control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, cwd: '/tmp' } }] });
  let turn: SessionTurn = { signal: 'working', sequence: 1, at: new Date().toISOString() };
  const record = () => ({ id: sessionId, state: 'running', turn }) as SessionRecord;
  const runtime = { async call<T>(method: string, input?: unknown): Promise<T> {
    if (method === 'sessions.read') return { session: record() } as T;
    if (method === 'sessions.input') { typed.push((input as { data: string }).data); return {} as T; }
    throw new Error(method);
  } };
  const interrupts = new AgentInterrupts();
  let clock = Date.now();
  const queues = new AgentMessageQueues(memoryStorage(), control, runtime, { submitDelayMs: 0, interrupts, now: () => clock });
  await queues.run(nodeId, { operation: 'add', text: 'Next step', armed: true });
  await queues.observe([record()], await control.read());
  interrupts.take(nodeId, 'handoff');
  turn = { signal: 'turn-ended', sequence: 2, at: new Date().toISOString() };
  await queues.observe([record()], await control.read()); clock += 60_000;
  await queues.observe([record()], await control.read()); await queues.settled();
  assert.deepEqual(typed, [], 'nothing typed while the hand-off holds the agent');
  const queued = await queues.run(nodeId, { operation: 'list' }) as { messages: { id: string }[] };
  await assert.rejects(queues.run(nodeId, { operation: 'send', id: queued.messages[0].id }), new RegExp(BEING_TOLD_NOTICE.replace(/[.;]/g, '.')));
  interrupts.release(nodeId, 'handoff'); clock += 1_000;
  await queues.observe([record()], await control.read()); await queues.settled();
  assert.deepEqual(typed.join(''), 'Next step\r');
});

test('QUEUE-02, AGENT-HANDOFF-01: while the message queue is switched off the person’s messages are held, the table’s own note still goes, and switching on resumes', async () => {
  const control = new WorkspaceControl(new MemoryStore()), nodeId = randomUUID(), sessionId = randomUUID(), typed: string[] = [];
  await applyAtHead(control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, cwd: '/tmp' } }] });
  let turn: SessionTurn = { signal: 'working', sequence: 1, at: new Date().toISOString() }, enabled = false, clock = Date.now();
  const record = () => ({ id: sessionId, state: 'running', turn }) as SessionRecord;
  const runtime = { async call<T>(method: string, input?: unknown): Promise<T> {
    if (method === 'sessions.read') return { session: record() } as T;
    if (method === 'sessions.input') { typed.push((input as { data: string }).data); return {} as T; }
    throw new Error(method);
  } };
  const queues = new AgentMessageQueues(memoryStorage(), control, runtime, { submitDelayMs: 0, now: () => clock, enabled: () => enabled });
  enabled = true; await queues.run(nodeId, { operation: 'add', text: 'Mine', armed: true }); enabled = false;
  await queues.addFromTable(nodeId, 'The subagent moved');
  await queues.observe([record()], await control.read());
  const turnEnds = async (sequence: number) => { turn = { signal: 'turn-ended', sequence, at: new Date().toISOString() }; await queues.observe([record()], await control.read()); clock += 60_000; await queues.observe([record()], await control.read()); await queues.settled(); };
  await turnEnds(2);
  assert.equal(typed.join(''), 'The subagent moved\r', 'the table’s note goes first; the person’s waits');
  await turnEnds(3);
  assert.equal(typed.join(''), 'The subagent moved\r', 'still held while the queue is off');
  enabled = true;
  await turnEnds(4);
  assert.equal(typed.join(''), 'The subagent moved\rMine\r');
});

async function offFixture() {
  const control = new WorkspaceControl(new MemoryStore()), nodeId = randomUUID(), sessionId = randomUUID(), typed: string[] = [];
  await applyAtHead(control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, cwd: '/tmp' } }] });
  const live = { turn: { signal: 'turn-ended', sequence: 1, at: new Date().toISOString() } as SessionTurn, enabled: true, clock: Date.now() };
  const record = () => ({ id: sessionId, state: 'running', turn: live.turn }) as SessionRecord;
  const runtime = { async call<T>(method: string, input?: unknown): Promise<T> {
    if (method === 'sessions.read') return { session: record() } as T;
    if (method === 'sessions.input') { typed.push((input as { data: string }).data); return {} as T; }
    throw new Error(method);
  } };
  const queues = new AgentMessageQueues(memoryStorage(), control, runtime, { submitDelayMs: 0, now: () => live.clock, enabled: () => live.enabled });
  const look = async () => { await queues.observe([record()], await control.read()); await queues.settled(); };
  return { queues, nodeId, typed, live, look, control };
}

test('QUEUE-02: while the queue is off the window may only read it; every change is refused in a plain sentence', async () => {
  const { queues, nodeId, live } = await offFixture();
  const added = await queues.run(nodeId, { operation: 'add', text: 'Mine' }) as { messages: { id: string }[] };
  live.enabled = false;
  for (const input of [{ operation: 'add', text: 'More' }, { operation: 'send', id: added.messages[0].id }, { operation: 'arm', id: added.messages[0].id }, { operation: 'remove', id: added.messages[0].id }])
    await assert.rejects(queues.run(nodeId, input), /^Error: The message queue is switched off in Settings → Agents\. Switch it on to change or send messages\.$/, input.operation);
  assert.equal((await queues.run(nodeId, { operation: 'list' }) as { messages: unknown[] }).messages.length, 1);
});

test('QUEUE-13, QUEUE-02: the counts are the person’s messages only, not the table’s own notes', async () => {
  const { queues, nodeId } = await offFixture();
  await queues.run(nodeId, { operation: 'add', text: 'Mine' });
  await queues.addFromTable(nodeId, 'The subagent moved');
  assert.deepEqual(queues.counts()[nodeId], { count: 1, armed: 0 });
});

test('QUEUE-08, QUEUE-02: switching the queue off cancels a countdown; switching it on sends nothing until the next turn end', async () => {
  const { queues, nodeId, typed, live, look } = await offFixture();
  await look();
  await queues.run(nodeId, { operation: 'add', text: 'Mine', armed: true });
  const counting = (await queues.run(nodeId, { operation: 'list' }) as { messages: { sendAfter?: string }[] }).messages[0];
  assert.ok(counting.sendAfter, 'armed while the agent waits: a countdown');
  live.enabled = false; await look();
  assert.equal((await queues.run(nodeId, { operation: 'list' }) as { messages: { sendAfter?: string }[] }).messages[0].sendAfter, undefined);
  live.clock += 60_000; live.enabled = true; await look(); live.clock += 60_000; await look();
  assert.deepEqual(typed, [], 'nothing sent by switching on');
  live.turn = { signal: 'turn-ended', sequence: 2, at: new Date().toISOString() };
  await look(); live.clock += 60_000; await look();
  assert.equal(typed.join(''), 'Mine\r');
});

test('AGENT-HANDOFF-01, QUEUE-06: the table’s note is marked to go with background work: queued while the agent already waits at such a turn end, it goes after the countdown', async () => {
  const { queues, nodeId, typed, live, look } = await offFixture();
  live.turn = { signal: 'turn-ended', sequence: 1, at: new Date().toISOString(), background: 3 };
  await look();
  await queues.addFromTable(nodeId, 'The subagent moved');
  const [note] = (await queues.run(nodeId, { operation: 'list' }) as { messages: { fromTable?: true; sendWithBackgroundWork?: true; sendAfter?: string }[]; backgroundWork?: number }).messages;
  assert.equal(note.fromTable, true); assert.equal(note.sendWithBackgroundWork, true); assert.ok(note.sendAfter, 'counts down at once');
  assert.equal((await queues.run(nodeId, { operation: 'list' }) as { backgroundWork?: number }).backgroundWork, 3);
  live.clock += 10_000; await look();
  assert.equal(typed.join(''), 'The subagent moved\r');
});
