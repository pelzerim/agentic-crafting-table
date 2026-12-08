import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN_MS, agentMessagesOperationSchema, applyAgentMessagesEdit, emptyAgentMessages, holdOf, startCountdown, startSending } from '../core/agent-messages.ts';
import type { AgentMessages } from '../core/agent-messages.ts';
import { READY_SETTLE_MS, TURN_SETTLE_MS, TYPED_QUIET_MS, agentCondition, alreadyWaiting, armedWhileWaiting, decideSend, endedCountdowns, observeSession } from './agent-message-sender.ts';
import type { SenderMemory, SessionSight } from './agent-message-sender.ts';
import type { SessionTurn } from '../session-runtime/protocol.ts';

const start = Date.parse('2026-11-29T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
let counter = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
const edit = (queue: AgentMessages, input: unknown, at = start) => applyAgentMessagesEdit(queue, agentMessagesOperationSchema.parse(input) as never, iso(at), nextId);
const queueOf = (...entries: [string, boolean][]) => entries.reduce((queue, [text, armed]) => edit(queue, { operation: 'add', text, armed }), emptyAgentMessages());
const turn = (signal: SessionTurn['signal'], sequence: number, background?: number): SessionTurn => ({ signal, sequence, at: iso(start), ...(background ? { background } : {}) });
const running = (current?: SessionTurn, personInputAt?: number): SessionSight => ({ state: 'running', ...(current ? { turn: current } : {}), ...(personInputAt ? { personInputAt } : {}) });
/** Memory as one run builds it: the node seen at `start` with `first`, then each later sight in order. */
const seen = (sessionId: string, sights: [SessionSight | undefined, number][]) => sights.reduce<SenderMemory | undefined>((memory, [sight, at]) => observeSession(memory, sessionId, sight, at), undefined)!;

test('QUEUE-06, -07: the agent’s condition comes from its session record, its box and its goal, holds first', () => {
  assert.equal(agentCondition({ onBox: true, goalActive: false }), 'box', 'a box session this computer does not see');
  assert.equal(agentCondition({ onBox: false, goalActive: false }), 'stopped');
  assert.equal(agentCondition({ session: { state: 'exited', turn: turn('turn-ended', 3) }, onBox: false, goalActive: false }), 'stopped');
  assert.equal(agentCondition({ session: { ...running(turn('turn-ended', 3)), stopRequestedAt: iso(start) }, onBox: false, goalActive: false }), 'stopped');
  assert.equal(agentCondition({ session: { state: 'starting' }, onBox: false, goalActive: false }), 'starting');
  assert.equal(agentCondition({ session: running(turn('asking', 3)), onBox: false, goalActive: true }), 'asking');
  assert.equal(agentCondition({ session: running(turn('turn-ended', 3)), onBox: false, goalActive: true }), 'goal');
  assert.equal(agentCondition({ session: running(turn('working', 3)), onBox: false, goalActive: false }), 'working');
  assert.equal(agentCondition({ session: running(turn('turn-ended', 3, 2)), onBox: false, goalActive: false }), 'working', 'background work still runs');
  for (const signal of ['turn-ended', 'ready', 'turn-failed'] as const) assert.equal(agentCondition({ session: running(turn(signal, 3)), onBox: false, goalActive: false }), 'idle');
  assert.equal(agentCondition({ session: running(), onBox: false, goalActive: false }), 'unknown');
});

test('QUEUE-05, -06: a turn end seen in this run sends the first armed message after the settle, and only once', () => {
  const queue = queueOf(['one', false], ['two', true], ['three', true]);
  let memory = seen('s1', [[running(turn('working', 4)), start]]);
  assert.equal(decideSend(queue, 'working', memory, running(turn('working', 4)), start + 5000), undefined);
  const ended = running(turn('turn-ended', 5));
  memory = observeSession(memory, 's1', ended, start + 10_000);
  assert.deepEqual(decideSend(queue, 'idle', memory, ended, start + 10_000 + TURN_SETTLE_MS - 1), { wait: 1 });
  assert.deepEqual(decideSend(queue, 'idle', memory, ended, start + 10_000 + TURN_SETTLE_MS), { send: queue.messages[1].id, reason: 'turn', sequence: 5 });
  memory = { ...memory, handled: 5 };
  assert.equal(decideSend(queue, 'idle', memory, ended, start + 20_000), undefined, 'one message per turn');
  assert.equal(alreadyWaiting('idle', memory, ended), true);
});

test('QUEUE-06: a turn end still running background work waits for the turn that work wakes', () => {
  const queue = queueOf(['one', true]);
  const busy = running(turn('turn-ended', 2, 1));
  const memory = observeSession(seen('s1', [[running(turn('working', 1)), start]]), 's1', busy, start + 1000);
  assert.equal(decideSend(queue, agentCondition({ session: busy, onBox: false, goalActive: false }), memory, busy, start + 60_000), undefined);
});

test('QUEUE-06: the send waits ten seconds after the person last typed in the terminal', () => {
  const queue = queueOf(['one', true]);
  let memory = seen('s1', [[running(turn('working', 1)), start]]);
  memory = observeSession(memory, 's1', running(turn('working', 1), start + 2000), start + 2000);
  const ended = running(turn('turn-ended', 2), start + 2000);
  memory = observeSession(memory, 's1', ended, start + 3000);
  assert.deepEqual(decideSend(queue, 'idle', memory, ended, start + 3000 + TURN_SETTLE_MS), { wait: 2000 + TYPED_QUIET_MS - 3000 - TURN_SETTLE_MS });
  assert.equal((decideSend(queue, 'idle', memory, ended, start + 2000 + TYPED_QUIET_MS) as { send?: string }).send, queue.messages[0].id);
});

test('QUEUE-07: nothing is sent while the agent asks, a goal runs, the session is stopped or its box is away', () => {
  const queue = queueOf(['one', true]);
  const ended = running(turn('turn-ended', 2));
  const memory = observeSession(seen('s1', [[running(turn('working', 1)), start]]), 's1', ended, start + 1000);
  for (const condition of ['asking', 'goal', 'stopped', 'box'] as const) assert.equal(decideSend(queue, condition, memory, ended, start + 60_000), undefined, condition);
});

test('QUEUE-11: a turn end from before the service looked is never replayed; the row offers Send now instead', () => {
  const queue = queueOf(['one', true]);
  const ended = running(turn('turn-ended', 7));
  const memory = seen('s1', [[ended, start]]);
  assert.equal(memory.handled, 7);
  assert.equal(decideSend(queue, 'idle', memory, ended, start + 60_000), undefined);
  assert.equal(alreadyWaiting('idle', memory, ended), true);
  assert.equal(alreadyWaiting('idle', undefined, ended), true, 'a node not looked at yet has nothing new');
  const next = running(turn('turn-ended', 9));
  const later = observeSession(observeSession(memory, 's1', running(turn('working', 8)), start + 1000), 's1', next, start + 5000);
  assert.equal((decideSend(queue, 'idle', later, next, start + 5000 + TURN_SETTLE_MS) as { send?: string }).send, queue.messages[0].id, 'the next turn end does');
});

test('QUEUE-07: a box that was away: the turn end its supervisor recorded meanwhile counts once it is seen', () => {
  const queue = queueOf(['one', true]);
  let memory = seen('s1', [[running(turn('working', 3)), start], [undefined, start + 1000]]);
  assert.equal(decideSend(queue, 'box', memory, undefined, start + 2000), undefined);
  const back = running(turn('turn-ended', 4));
  memory = observeSession(memory, 's1', back, start + 30_000);
  assert.equal((decideSend(queue, 'idle', memory, back, start + 30_000 + TURN_SETTLE_MS) as { send?: string }).send, queue.messages[0].id);
});

test('QUEUE-06: after Resume, the new session’s ready sends the first armed message after the ready wait', () => {
  const queue = queueOf(['one', true]);
  let memory = seen('old', [[{ state: 'exited', turn: turn('turn-ended', 9) }, start]]);
  memory = observeSession(memory, 'new', { state: 'starting' }, start + 1000);
  assert.equal(memory.handled, 0, 'a session launched in this run counts from its start');
  const ready = running(turn('ready', 1));
  memory = observeSession(memory, 'new', ready, start + 2000);
  assert.deepEqual(decideSend(queue, 'idle', memory, ready, start + 2000 + TURN_SETTLE_MS), { wait: READY_SETTLE_MS - TURN_SETTLE_MS });
  assert.equal((decideSend(queue, 'idle', memory, ready, start + 2000 + READY_SETTLE_MS) as { send?: string }).send, queue.messages[0].id);
  const working = running(turn('working', 2));
  memory = observeSession(memory, 'new', working, start + 2500);
  assert.equal(decideSend(queue, 'working', memory, working, start + 9000), undefined, 'a prompt that started meanwhile decides again');
});

test('QUEUE-08: arming the first armed message while the agent already waits counts down; a countdown from an earlier run never fires', () => {
  const before = queueOf(['one', false]);
  const after = edit(before, { operation: 'arm', id: before.messages[0].id });
  assert.equal(armedWhileWaiting(before, after, 'idle'), before.messages[0].id);
  assert.equal(armedWhileWaiting(before, after, 'working'), undefined);
  assert.equal(armedWhileWaiting(after, edit(after, { operation: 'edit', id: after.messages[0].id, text: 'one!' }), 'idle'), undefined, 'it was already next');
  const ordered = edit(queueOf(['a', false], ['b', false]), { operation: 'order', sendInOrder: true });
  assert.equal(armedWhileWaiting(queueOf(['a', false], ['b', false]), ordered, 'idle'), ordered.messages[0].id, 'turning Automatically send on counts down too');
  const counting = startCountdown(after, after.messages[0].id, iso(start + 1000));
  const ended = running(turn('turn-ended', 3));
  const memory: SenderMemory = { sessionId: 's1', handled: 3, countdown: { messageId: after.messages[0].id, sequence: 3 } };
  assert.deepEqual(decideSend(counting, 'idle', memory, ended, start + 1000 + COUNTDOWN_MS - 500), { wait: 500 });
  assert.deepEqual(decideSend(counting, 'idle', memory, ended, start + 1000 + COUNTDOWN_MS), { send: after.messages[0].id, reason: 'countdown', sequence: 3 });
  assert.equal(decideSend(counting, 'asking', memory, ended, start + 1000 + COUNTDOWN_MS), undefined);
  assert.equal(decideSend(counting, 'idle', { sessionId: 's1', handled: 3 }, ended, start + 60_000), undefined, 'set before this run started');
  assert.deepEqual(endedCountdowns(counting, { sessionId: 's1', handled: 3 }, ended), [after.messages[0].id]);
  assert.deepEqual(endedCountdowns(counting, memory, running(turn('working', 4))), [after.messages[0].id], 'a new turn ends it');
  assert.deepEqual(endedCountdowns(counting, memory, ended), []);
});

test('QUEUE-05: nothing else is sent while a message is being typed', () => {
  const queue = queueOf(['one', true], ['two', true]);
  const typing = startSending(queue, queue.messages[0].id, iso(start));
  const ended = running(turn('turn-ended', 2));
  const memory = observeSession(seen('s1', [[running(turn('working', 1)), start]]), 's1', ended, start);
  assert.equal(decideSend(typing, 'idle', memory, ended, start + 60_000), undefined);
});

test('QUEUE-07: keys the person types while the agent asks never end the hold by themselves: a digit may be part of a free-text answer', () => {
  const asked = { ...running(turn('asking', 4)), turn: { ...turn('asking', 4), at: iso(start) }, decisiveInputAt: start + 500 } as SessionSight;
  assert.equal(agentCondition({ session: asked, onBox: false, goalActive: false }), 'asking');
});

test('QUEUE-11: an item that takes over a session already past its start counts from where that session stands, so an old turn end never sends', () => {
  const queue = queueOf(['one', true]);
  let memory = seen('old', [[running(turn('working', 3)), start]]);
  const adopted = running(turn('turn-ended', 7));
  memory = observeSession(memory, 'other', adopted, start + 1000);
  assert.equal(memory.handled, 7);
  assert.equal(decideSend(queue, 'idle', memory, adopted, start + 60_000), undefined);
  const fresh = observeSession(seen('old', [[running(turn('working', 3)), start]]), 'new', running(turn('ready', 1)), start + 1000);
  assert.equal(fresh.handled, 0, 'a session that has only said it is ready still counts from its start');
});

const marked = (queue: AgentMessages) => ({ ...queue, messages: queue.messages.map(message => ({ ...message, sendWithBackgroundWork: true as const })) });

test('QUEUE-06, AGENT-HANDOFF-01: a message marked to go with background work goes at a turn end that still runs background work; an unmarked one waits; neither while asking or replaying an old turn end', () => {
  const queue = queueOf(['note', true]), ended = running(turn('turn-ended', 5, 3));
  let memory = seen('s1', [[running(turn('working', 4)), start]]);
  memory = observeSession(memory, 's1', ended, start + 10_000);
  const condition = agentCondition({ session: ended, onBox: false, goalActive: false });
  assert.equal(condition, 'working');
  assert.deepEqual(decideSend(marked(queue), condition, memory, ended, start + 10_000 + TURN_SETTLE_MS), { send: queue.messages[0].id, reason: 'turn', sequence: 5 });
  assert.deepEqual(decideSend(marked(queue), condition, memory, ended, start + 10_000 + TURN_SETTLE_MS - 1), { wait: 1 }, 'the same settle');
  assert.equal(decideSend(queue, condition, memory, ended, start + 20_000), undefined, 'unmarked: waits for a turn end without background work');
  const asking = running(turn('asking', 6));
  assert.equal(decideSend(marked(queue), agentCondition({ session: asking, onBox: false, goalActive: false }), observeSession(memory, 's1', asking, start + 30_000), asking, start + 60_000), undefined);
  assert.equal(decideSend(marked(queue), condition, { ...memory, handled: 5 }, ended, start + 60_000), undefined, 'an old turn end is not replayed');
  const fresh = seen('s2', [[ended, start]]);
  assert.equal(decideSend(marked(queue), condition, fresh, ended, start + 60_000), undefined, 'a turn end from before this run is not replayed');
  assert.equal(armedWhileWaiting(emptyAgentMessages(), marked(queue), condition, ended), queue.messages[0].id, 'queued while the agent already waits: counts down');
  assert.equal(armedWhileWaiting(emptyAgentMessages(), queue, condition, ended), undefined);
});

test('QUEUE-06: a turn end that reports background work reads as working, one that reports none as idle; the queue adds a held wait to the count (AGENT-07f)', () => {
  const turnEnd = (background?: number): SessionSight => ({ state: 'running', turn: { signal: 'turn-ended', sequence: 4, at: '2026-12-07T10:00:00.000Z', ...(background ? { background } : {}) } });
  assert.equal(agentCondition({ session: turnEnd(1), onBox: false, goalActive: false }), 'working');
  assert.equal(holdOf('working', 'Claude', 1)?.kind, 'background');
  assert.equal(agentCondition({ session: turnEnd(), onBox: false, goalActive: false }), 'idle');
});
