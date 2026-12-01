import * as z from 'zod/v4';

/** Where the workspace service keeps each agent item's queued messages (QUEUE-11): host storage, one record per node id. */
export const AGENT_MESSAGES_STORAGE = 'host.agent-messages';
export const AGENT_MESSAGES_COLLECTION = 'queues';
export const AGENT_MESSAGES_VERSION = 1;
export const AGENT_MESSAGE_CHARACTERS = 8000;
export const AGENT_MESSAGES_PER_ITEM = 50;
/** How long a message armed while the agent already waits counts down before it is sent (QUEUE-08). */
export const COUNTDOWN_MS = 3000;

const isoTime = z.iso.datetime();
/** Fields a later build adds are kept: a record is read loosely and written back with them. */
const failureSchema = z.looseObject({ reason: z.string().min(1).max(500), typed: z.enum(['nothing', 'partly']) });
export const agentMessageSchema = z.looseObject({
  id: z.string().uuid(), text: z.string().min(1).max(AGENT_MESSAGE_CHARACTERS), createdAt: isoTime,
  /** Armed: sent when the agent finishes a turn. */
  armedAt: isoTime.optional(),
  /** Sent at this time unless the agent's state holds it: armed while the agent already waited. */
  sendAfter: isoTime.optional(),
  sendingSince: isoTime.optional(),
  failure: failureSchema.optional(),
  /** Written by the table itself (a moved subagent's note, AGENT-HANDOFF-01): sent also while the person's queue is off. */
  fromTable: z.literal(true).optional(),
  /** Goes at the next turn end even while the agent's background work still runs (set only by the service: a moved
   * subagent's note, which asks to stop work that may be that background work). */
  sendWithBackgroundWork: z.literal(true).optional(),
});
export const agentMessagesSchema = z.looseObject({ version: z.number().int().positive(), sendInOrder: z.boolean().default(false), messages: z.array(agentMessageSchema).max(AGENT_MESSAGES_PER_ITEM) });
export type AgentMessage = z.infer<typeof agentMessageSchema>;
export type AgentMessages = z.infer<typeof agentMessagesSchema>;
export type AgentMessageFailure = z.infer<typeof failureSchema>;
export type AgentMessageState = 'waiting' | 'armed' | 'sending' | 'failed';

export const emptyAgentMessages = (): AgentMessages => ({ version: AGENT_MESSAGES_VERSION, sendInOrder: false, messages: [] });
/** A stored record, or an empty queue when there is none or it cannot be read. */
export function readAgentMessages(value: unknown): AgentMessages {
  const parsed = agentMessagesSchema.safeParse(value);
  return parsed.success ? parsed.data : emptyAgentMessages();
}

export function agentMessageState(queue: Pick<AgentMessages, 'sendInOrder'>, message: AgentMessage): AgentMessageState {
  if (message.failure) return 'failed';
  if (message.sendingSince) return 'sending';
  return message.armedAt || queue.sendInOrder ? 'armed' : 'waiting';
}
export const armedMessages = (queue: Pick<AgentMessages, 'sendInOrder' | 'messages'>) => queue.messages.filter(message => agentMessageState(queue, message) === 'armed');
/** The message the next finished turn sends: the first armed one in list order. */
export const nextArmedMessage = (queue: Pick<AgentMessages, 'sendInOrder' | 'messages'>): AgentMessage | undefined => armedMessages(queue)[0];
export const agentMessageCounts = (queue: Pick<AgentMessages, 'sendInOrder' | 'messages'>) => ({ count: queue.messages.length, armed: armedMessages(queue).length });

const id = z.string().uuid(), text = z.string().trim().min(1).max(AGENT_MESSAGE_CHARACTERS);
/** The `agent.messages` operation: the person's only, from the window (QUEUE-12). */
export const agentMessagesOperationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }).strict(),
  z.object({ operation: z.literal('add'), text, armed: z.boolean().optional() }).strict(),
  z.object({ operation: z.literal('edit'), id, text }).strict(),
  z.object({ operation: z.literal('move'), id, index: z.number().int().min(0).max(AGENT_MESSAGES_PER_ITEM) }).strict(),
  z.object({ operation: z.enum(['remove', 'arm', 'disarm', 'wait']), id }).strict(),
  z.object({ operation: z.literal('order'), sendInOrder: z.boolean() }).strict(),
  /** `goalConfirmed`: the person said yes to sending into a goal's turn; `askingConfirmed`: to sending while the agent may
   * still be asking. */
  z.object({ operation: z.literal('send'), id, goalConfirmed: z.boolean().optional(), askingConfirmed: z.boolean().optional() }).strict(),
]);
export type AgentMessagesOperation = z.infer<typeof agentMessagesOperationSchema>;
export type AgentMessagesEdit = Exclude<AgentMessagesOperation, { operation: 'list' } | { operation: 'send' }>;

/** The message without the given state fields; every other field, also one a later build added, is kept. */
const without = (message: AgentMessage, ...keys: ('armedAt' | 'sendAfter' | 'sendingSince' | 'failure')[]): AgentMessage => {
  const copy = { ...message };
  for (const key of keys) delete copy[key];
  return copy;
};
const change = (queue: AgentMessages, messageId: string, update: (message: AgentMessage) => AgentMessage, unlocked = false): AgentMessages => {
  const message = queue.messages.find(entry => entry.id === messageId);
  if (!message) throw new Error('This message is no longer queued.');
  if (!unlocked && message.sendingSince) throw new Error('This message is being typed into the terminal; wait until it is sent.');
  return { ...queue, messages: queue.messages.map(entry => entry === message ? update(entry) : entry) };
};

/** The queue after one of the person's edits at `at`; refused with a plain reason. */
export function applyAgentMessagesEdit(queue: AgentMessages, edit: AgentMessagesEdit, at: string, newId: () => string): AgentMessages {
  switch (edit.operation) {
    case 'add':
      if (queue.messages.length >= AGENT_MESSAGES_PER_ITEM) throw new Error(`An agent keeps at most ${AGENT_MESSAGES_PER_ITEM} queued messages. Send or delete one first.`);
      return { ...queue, messages: [...queue.messages, { id: newId(), text: edit.text, createdAt: at, ...(edit.armed ? { armedAt: at } : {}) }] };
    case 'edit': return change(queue, edit.id, message => ({ ...message, text: edit.text }));
    case 'remove': change(queue, edit.id, message => message); return { ...queue, messages: queue.messages.filter(message => message.id !== edit.id) };
    case 'move': {
      const message = queue.messages.find(entry => entry.id === edit.id);
      if (!message) throw new Error('This message is no longer queued.');
      const rest = queue.messages.filter(entry => entry !== message);
      return { ...queue, messages: [...rest.slice(0, edit.index), message, ...rest.slice(edit.index)] };
    }
    case 'arm': return change(queue, edit.id, message => ({ ...without(message, 'failure'), armedAt: at }));
    case 'disarm': return change(queue, edit.id, message => {
      if (!message.armedAt && queue.sendInOrder && !message.failure) throw new Error('Automatically send sends every message. Turn it off to hold this one back.');
      return without(message, 'armedAt', 'sendAfter');
    });
    case 'wait': return change(queue, edit.id, message => without(message, 'sendAfter'), true);
    case 'order': return { ...queue, sendInOrder: edit.sendInOrder, messages: edit.sendInOrder ? queue.messages : queue.messages.map(message => message.armedAt ? message : without(message, 'sendAfter')) };
  }
}

export const startCountdown = (queue: AgentMessages, messageId: string, at: string) => change(queue, messageId, message => ({ ...message, sendAfter: new Date(Date.parse(at) + COUNTDOWN_MS).toISOString() }));
export const startSending = (queue: AgentMessages, messageId: string, at: string) => change(queue, messageId, message => ({ ...without(message, 'failure', 'sendAfter'), sendingSince: at }));
export const sendFinished = (queue: AgentMessages, messageId: string): AgentMessages => ({ ...queue, messages: queue.messages.filter(message => message.id !== messageId) });
export const sendFailed = (queue: AgentMessages, messageId: string, failure: AgentMessageFailure) =>
  change(queue, messageId, message => ({ ...without(message, 'sendingSince', 'armedAt', 'sendAfter'), failure }), true);
export const PARTLY_TYPED = 'Sending stopped partway: part of the message may be typed. Check the terminal before you retry.';
/** Messages a stopped service left being typed are failed, maybe partly typed; undefined when there are none. */
export function recoverInterruptedSends(queue: AgentMessages): AgentMessages | undefined {
  if (!queue.messages.some(message => message.sendingSince)) return undefined;
  return { ...queue, messages: queue.messages.map(message => message.sendingSince ? { ...without(message, 'sendingSince'), failure: { reason: PARTLY_TYPED, typed: 'partly' as const } } : message) };
}

/** What the agent is doing, as far as its queued messages are concerned. */
export type AgentCondition = 'starting' | 'working' | 'idle' | 'asking' | 'goal' | 'stopped' | 'box' | 'unknown';
export type AgentMessageHold = { kind: 'asking' | 'goal' | 'stopped' | 'box' | 'background'; banner: string };
/** Why armed messages are not sent by themselves now (QUEUE-07). `backgroundWork` is how much background work the agent's
 * last turn end reported: while it runs an armed message waits for a turn end without it. */
export function holdOf(condition: AgentCondition, name: string, backgroundWork?: number): AgentMessageHold | undefined {
  if (condition === 'working' && backgroundWork) return { kind: 'background', banner: `Goes when ${name}’s background work ends · ${backgroundWork} running` };
  switch (condition) {
    case 'box': return { kind: 'box', banner: `Box disconnected. Armed messages wait and send after it reconnects and ${name} ends a turn.` };
    case 'stopped': return { kind: 'stopped', banner: `Session stopped. Resume to send; the first armed message goes when ${name} is ready.` };
    case 'asking': return { kind: 'asking', banner: `Held: ${name} is asking you something. Answer it first; armed messages send after the next turn end.` };
    case 'goal': return { kind: 'goal', banner: 'Held: a goal owns the turn ends while it runs or is paused. Armed messages send after the goal ends.' };
    default: return undefined;
  }
}
/** Why Send now cannot type a message now (QUEUE-04); undefined when it can. `atPrompt`: the item shows its agent ready for
 * the next prompt, which is all a supervisor without turn records can tell. */
export function sendNowRefusal(condition: AgentCondition, name: string, atPrompt = false) {
  switch (condition) {
    case 'stopped': return 'Session stopped: resume it first';
    case 'box': return 'Box disconnected: it sends once the box is back';
    case 'starting': return `${name} is starting: wait until it is ready`;
    case 'unknown': return atPrompt ? undefined : `${name} has not said it is ready yet: wait until it is`;
    default: return undefined;
  }
}
/** Asked before Send now while the agent's last turn signal was a question: a question dismissed with Escape leaves no
 * signal, so the person decides; nothing is ever sent into it by itself. */
export const ASKING_SEND_QUESTION = (name: string) => `${name} may still be asking. Send anyway?`;
export const GOAL_SEND_QUESTION = (name: string) => `${name} is working on a goal; this message joins its current turn.`;

/** What the editor shows: the queue, the agent's condition, and whether its current idle turn end was already used or
 * came before the service started (`alreadyWaiting`), so an armed message waits for a new one. */
export interface AgentMessagesView extends Pick<AgentMessages, 'sendInOrder' | 'messages'> { condition: AgentCondition; alreadyWaiting: boolean; atPrompt: boolean;
  /** Background work the agent's last turn end reported, while it is still running. */
  backgroundWork?: number }
const ordinal = (n: number) => n % 10 === 1 && n % 100 !== 11 ? `${n}st` : n % 10 === 2 && n % 100 !== 12 ? `${n}nd` : n % 10 === 3 && n % 100 !== 13 ? `${n}rd` : `${n}th`;
/** The cue line of one row (QUEUE-05, -08, -10). */
export function agentMessageCue(view: AgentMessagesView, message: AgentMessage, now: number, name: string) {
  const state = agentMessageState(view, message);
  if (state === 'sending') return 'Sending…';
  if (state === 'failed') return message.failure!.reason;
  if (state === 'waiting') return view.condition === 'working' ? 'Send now joins the current turn' : '';
  if (holdOf(view.condition, name, message.sendWithBackgroundWork ? undefined : view.backgroundWork)) return 'Armed · held';
  const position = armedMessages(view).indexOf(message);
  const inOrder = view.sendInOrder && !message.armedAt ? ' · Automatically send' : '';
  if (position > 0) return `${ordinal(position + 1)} in line, one per turn${inOrder}`;
  if (message.sendAfter && Date.parse(message.sendAfter) > now) return `${name} is already waiting · sending in ${Math.ceil((Date.parse(message.sendAfter) - now) / 1000)}`;
  if (view.condition === 'idle' && view.alreadyWaiting) return `${name} is already waiting · Send now?`;
  if (view.condition === 'starting') return `Next, when ${name} is ready${inOrder}`;
  if (view.condition === 'unknown') return `Armed · waits for ${name} to report a turn end`;
  return `${view.condition === 'idle' ? `Next, when ${name} next finishes` : `Next, when ${name} finishes this turn`}${inOrder}`;
}
