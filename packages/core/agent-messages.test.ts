import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASKING_SEND_QUESTION, AGENT_MESSAGES_PER_ITEM, COUNTDOWN_MS, agentMessageCounts, agentMessageCue, agentMessageState, agentMessagesOperationSchema, applyAgentMessagesEdit,
  emptyAgentMessages, holdOf, nextArmedMessage, readAgentMessages, recoverInterruptedSends, sendFailed, sendFinished, sendNowRefusal, startCountdown, startSending,
} from './agent-messages.ts';
import type { AgentMessages, AgentMessagesView } from './agent-messages.ts';

const at = '2026-11-29T10:00:00.000Z', later = '2026-11-29T10:05:00.000Z';
let counter = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
const edit = (queue: AgentMessages, input: unknown, when = at) => applyAgentMessagesEdit(queue, agentMessagesOperationSchema.parse(input) as never, when, nextId);
const three = () => {
  let queue = emptyAgentMessages();
  for (const text of ['one', 'two', 'three']) queue = edit(queue, { operation: 'add', text });
  return queue;
};

test('QUEUE-01: a message is the person’s text, trimmed at its ends, one or several lines; an empty one or one too long is refused', () => {
  const queue = edit(emptyAgentMessages(), { operation: 'add', text: '  Look at signup.test.ts,\nbut change nothing.  ' });
  assert.equal(queue.messages[0].text, 'Look at signup.test.ts,\nbut change nothing.');
  assert.equal(agentMessageState(queue, queue.messages[0]), 'waiting');
  assert.throws(() => agentMessagesOperationSchema.parse({ operation: 'add', text: '   ' }));
  assert.throws(() => agentMessagesOperationSchema.parse({ operation: 'add', text: 'x'.repeat(8001) }));
});

test('QUEUE-01: an item keeps at most 50 messages', () => {
  let queue = emptyAgentMessages();
  for (let index = 0; index < AGENT_MESSAGES_PER_ITEM; index++) queue = edit(queue, { operation: 'add', text: `m${index}` });
  assert.throws(() => edit(queue, { operation: 'add', text: 'one more' }), /at most 50/);
});

test('QUEUE-03: messages are edited in place, moved and deleted; a message being typed is locked', () => {
  let queue = three();
  const [one, two, three_] = queue.messages;
  queue = edit(queue, { operation: 'edit', id: two.id, text: 'two, edited' });
  assert.equal(queue.messages[1].text, 'two, edited');
  queue = edit(queue, { operation: 'move', id: three_.id, index: 0 });
  assert.deepEqual(queue.messages.map(message => message.text), ['three', 'one', 'two, edited']);
  queue = edit(queue, { operation: 'move', id: three_.id, index: 49 });
  assert.deepEqual(queue.messages.map(message => message.text), ['one', 'two, edited', 'three'], 'an index past the end moves it last');
  queue = edit(queue, { operation: 'remove', id: one.id });
  assert.deepEqual(queue.messages.map(message => message.text), ['two, edited', 'three']);
  const sending = startSending(queue, two.id, at);
  assert.equal(agentMessageState(sending, sending.messages[0]), 'sending');
  assert.throws(() => edit(sending, { operation: 'edit', id: two.id, text: 'x' }), /being typed/);
  assert.throws(() => edit(sending, { operation: 'remove', id: two.id }), /being typed/);
  assert.throws(() => edit(queue, { operation: 'remove', id: nextId() }), /no longer queued/);
});

test('QUEUE-05: armed messages go in list order, one at a time; arming again after disarming keeps the place in the list', () => {
  let queue = three();
  const [one, two, three_] = queue.messages;
  queue = edit(queue, { operation: 'arm', id: three_.id });
  queue = edit(queue, { operation: 'arm', id: two.id }, later);
  assert.equal(nextArmedMessage(queue)?.id, two.id, 'the list order decides, not the time it was armed');
  assert.deepEqual(agentMessageCounts(queue), { count: 3, armed: 2 });
  queue = edit(queue, { operation: 'disarm', id: two.id });
  assert.equal(nextArmedMessage(queue)?.id, three_.id);
  assert.equal(agentMessageState(queue, queue.messages[0]), 'waiting');
  assert.equal(queue.messages[0].id, one.id);
  const added = edit(queue, { operation: 'add', text: 'four', armed: true }, later);
  assert.equal(added.messages[3].armedAt, later, 'Add, when finished arms it');
});

test('QUEUE-06: Automatically send treats every unsent message as armed, also ones added later; off again, only those armed on their own stay armed', () => {
  let queue = three();
  queue = edit(queue, { operation: 'arm', id: queue.messages[2].id });
  queue = edit(queue, { operation: 'order', sendInOrder: true });
  queue = edit(queue, { operation: 'add', text: 'four' });
  assert.deepEqual(queue.messages.map(message => agentMessageState(queue, message)), ['armed', 'armed', 'armed', 'armed']);
  assert.equal(nextArmedMessage(queue)?.text, 'one');
  assert.throws(() => edit(queue, { operation: 'disarm', id: queue.messages[0].id }), /Automatically send/);
  queue = startCountdown(queue, queue.messages[0].id, at);
  queue = edit(queue, { operation: 'order', sendInOrder: false });
  assert.deepEqual(queue.messages.map(message => agentMessageState(queue, message)), ['waiting', 'waiting', 'armed', 'waiting']);
  assert.equal(queue.messages[0].sendAfter, undefined, 'a countdown of a message armed only by the switch ends with it');
});

test('QUEUE-08: a countdown runs three seconds; Wait for next turn ends it and keeps the message armed', () => {
  let queue = three();
  queue = edit(queue, { operation: 'arm', id: queue.messages[0].id });
  queue = startCountdown(queue, queue.messages[0].id, at);
  assert.equal(Date.parse(queue.messages[0].sendAfter!) - Date.parse(at), COUNTDOWN_MS);
  queue = edit(queue, { operation: 'wait', id: queue.messages[0].id });
  assert.equal(queue.messages[0].sendAfter, undefined);
  assert.equal(agentMessageState(queue, queue.messages[0]), 'armed');
  queue = startCountdown(queue, queue.messages[0].id, at);
  queue = edit(queue, { operation: 'disarm', id: queue.messages[0].id });
  assert.equal(queue.messages[0].sendAfter, undefined, 'disarming ends a countdown too');
});

test('QUEUE-10: a sent message leaves the list; a failed one says whether anything was typed and is never armed by itself', () => {
  let queue = three();
  const [one, two] = queue.messages;
  queue = edit(queue, { operation: 'arm', id: one.id });
  queue = sendFinished(startSending(queue, one.id, at), one.id);
  assert.deepEqual(queue.messages.map(message => message.text), ['two', 'three']);
  queue = edit(queue, { operation: 'order', sendInOrder: true });
  queue = sendFailed(startSending(queue, two.id, at), two.id, { reason: 'Not sent: the session is not running. Nothing was typed.', typed: 'nothing' });
  assert.equal(agentMessageState(queue, queue.messages[0]), 'failed', 'Automatically send does not send a failed message again');
  assert.equal(nextArmedMessage(queue)?.text, 'three');
  queue = edit(queue, { operation: 'arm', id: two.id });
  assert.equal(agentMessageState(queue, queue.messages[0]), 'armed', 'When finished on a failed message arms it again');
  assert.equal(queue.messages[0].failure, undefined);
});

test('QUEUE-10: a message a stopped service left being typed is failed, and may be partly typed', () => {
  const queue = three(), sending = startSending(queue, queue.messages[1].id, at);
  const recovered = recoverInterruptedSends(sending)!;
  assert.equal(agentMessageState(recovered, recovered.messages[1]), 'failed');
  assert.equal(recovered.messages[1].failure?.typed, 'partly');
  assert.equal(recoverInterruptedSends(three()), undefined, 'nothing to recover changes nothing');
});

test('QUEUE-11: the stored record is additive: unknown fields are kept, a malformed one reads as empty', () => {
  const stored = { version: 1, sendInOrder: true, future: { kept: true }, messages: [{ id: nextId(), text: 'hi', createdAt: at, later: 'kept' }] };
  const read = readAgentMessages(stored);
  assert.equal(read.sendInOrder, true);
  const changed = edit(read, { operation: 'add', text: 'second' });
  assert.deepEqual((changed as unknown as { future: unknown }).future, { kept: true });
  assert.equal((changed.messages[0] as unknown as { later: string }).later, 'kept');
  assert.deepEqual(readAgentMessages({ version: 1, messages: 'not a list' }), emptyAgentMessages());
  assert.deepEqual(readAgentMessages(undefined), emptyAgentMessages());
});

test('QUEUE-07: holds name their reason in plain words, and Send now is refused only while the agent asks or its session is gone', () => {
  assert.equal(holdOf('asking', 'Claude')?.banner, 'Held: Claude is asking you something. Answer it first; armed messages send after the next turn end.');
  assert.equal(holdOf('goal', 'Claude')?.banner, 'Held: a goal owns the turn ends while it runs or is paused. Armed messages send after the goal ends.');
  assert.equal(holdOf('stopped', 'Claude')?.banner, 'Session stopped. Resume to send; the first armed message goes when Claude is ready.');
  assert.equal(holdOf('box', 'Claude')?.banner, 'Box disconnected. Armed messages wait and send after it reconnects and Claude ends a turn.');
  for (const condition of ['working', 'idle', 'unknown'] as const) assert.equal(holdOf(condition, 'Claude'), undefined);
  assert.equal(sendNowRefusal('asking', 'Claude'), undefined, 'a question dismissed with Escape leaves no signal: Send now asks the person instead');
  assert.equal(ASKING_SEND_QUESTION('Claude'), 'Claude may still be asking. Send anyway?');
  assert.equal(sendNowRefusal('stopped', 'Claude'), 'Session stopped: resume it first');
  assert.equal(sendNowRefusal('box', 'Claude'), 'Box disconnected: it sends once the box is back');
  for (const condition of ['working', 'idle', 'goal'] as const) assert.equal(sendNowRefusal(condition, 'Claude'), undefined);
});

test('QUEUE-05, -08, -11: each row says where it stands', () => {
  let queue = three();
  queue = edit(queue, { operation: 'arm', id: queue.messages[0].id });
  queue = edit(queue, { operation: 'arm', id: queue.messages[2].id });
  const view = (condition: AgentMessagesView['condition'], options: Partial<AgentMessagesView> = {}): AgentMessagesView => ({ ...queue, condition, alreadyWaiting: false, atPrompt: false, ...options });
  const cue = (current: AgentMessagesView, index: number, now = Date.parse(at)) => agentMessageCue(current, current.messages[index], now, 'Claude');
  assert.equal(cue(view('working'), 0), 'Next, when Claude finishes this turn');
  assert.equal(cue(view('working'), 1), 'Send now joins the current turn');
  assert.equal(cue(view('working'), 2), '2nd in line, one per turn');
  assert.equal(cue(view('idle'), 0), 'Next, when Claude next finishes');
  assert.equal(cue(view('idle'), 1), '');
  assert.equal(cue(view('idle', { alreadyWaiting: true }), 0), 'Claude is already waiting · Send now?');
  assert.equal(cue(view('asking'), 0), 'Armed · held');
  const counting = startCountdown(queue, queue.messages[0].id, at);
  assert.equal(cue({ ...view('idle'), messages: counting.messages }, 0, Date.parse(at) + 1200), 'Claude is already waiting · sending in 2');
  const failed = sendFailed(startSending(queue, queue.messages[1].id, at), queue.messages[1].id, { reason: 'Not sent: the session is not running. Nothing was typed.', typed: 'nothing' });
  assert.equal(cue({ ...view('idle'), messages: failed.messages }, 1), 'Not sent: the session is not running. Nothing was typed.');
  assert.equal(cue({ ...view('idle'), messages: startSending(queue, queue.messages[1].id, at).messages }, 1), 'Sending…');
  const ordered = { ...view('working'), sendInOrder: true };
  assert.equal(cue(ordered, 1), '2nd in line, one per turn · Automatically send');
});

test('QUEUE-04: Send now names why it waits while the agent starts or has not reported its turn yet', () => {
  assert.equal(sendNowRefusal('starting', 'Claude'), 'Claude is starting: wait until it is ready');
  assert.equal(sendNowRefusal('unknown', 'Claude'), 'Claude has not said it is ready yet: wait until it is');
  assert.equal(sendNowRefusal('unknown', 'Claude', true), undefined, 'its item shows it at its prompt');
  assert.equal(holdOf('starting', 'Claude'), undefined);
});
