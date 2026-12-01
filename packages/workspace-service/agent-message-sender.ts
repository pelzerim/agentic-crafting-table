import { agentMessageState, holdOf, nextArmedMessage } from '../core/agent-messages.ts';
import type { AgentCondition, AgentMessage, AgentMessages } from '../core/agent-messages.ts';
import type { SessionRecord } from '../session-runtime/protocol.ts';

/** How long after a turn end is seen its armed message waits, in case the agent goes on by itself (QUEUE-06). */
export const TURN_SETTLE_MS = 1500;
/** How long an agent that said it is ready gets to start a turn by itself, as the goal loop gives it. */
export const READY_SETTLE_MS = 2000;
/** How long after the person last typed in the terminal nothing is typed for them. */
export const TYPED_QUIET_MS = 10_000;

export type SessionSight = Pick<SessionRecord, 'state' | 'stopRequestedAt' | 'turn' | 'personInputAt'>;

/** What the agent is doing, from its session record as the supervisor reports it, its box and its goal (QUEUE-06, -07). */
export function agentCondition(input: { session?: SessionSight; onBox: boolean; goalActive: boolean }): AgentCondition {
  const { session } = input;
  if (!session) return input.onBox ? 'box' : 'stopped';
  if (session.state === 'starting' && !session.stopRequestedAt) return 'starting';
  if (session.state !== 'running' || session.stopRequestedAt) return 'stopped';
  if (session.turn?.signal === 'asking') return 'asking';
  if (input.goalActive) return 'goal';
  switch (session.turn?.signal) {
    case 'working': return 'working';
    case 'turn-ended': return session.turn.background ? 'working' : 'idle';
    case 'ready': case 'turn-failed': return 'idle';
    default: return 'unknown';
  }
}

/**
 * What one agent item's sender has seen in this run of the service. `handled` is the last turn sequence that may not
 * send anything: the one a message was sent on, or the one the session was at when first seen. Undefined until the
 * item's session is seen. `seen` and `typed` say when this service first saw the current turn and the person's last
 * input, by its own clock.
 */
export interface SenderMemory { sessionId?: string; handled?: number; seen?: { sequence: number; at: number }; typed?: { value: number; at: number };
  /** The item got this session during this run: one first seen at its start counts from it. */
  fromStart?: boolean;
  /** The countdown this run started (QUEUE-08): its message, and the turn it counts down on. */
  countdown?: { messageId: string; sequence: number } }

/** The memory after one look at the item's session (`sight` undefined: not listed now). A session first seen with the
 * item is counted from where it stands, so a turn end from before this run is never replayed. A session the item got
 * during this run counts from its start when it is first seen there (no turn yet, or only its first ready), and from
 * where it stands otherwise, so taking over a session that already ran replays nothing. */
export function observeSession(memory: SenderMemory | undefined, sessionId: string | undefined, sight: SessionSight | undefined, now: number): SenderMemory {
  let next: SenderMemory = !memory ? { sessionId } : memory.sessionId !== sessionId ? { sessionId, fromStart: true } : memory;
  if (!sight) return next;
  const atStart = !sight.turn || (sight.turn.signal === 'ready' && sight.turn.sequence <= 1);
  if (next.handled === undefined) next = { ...next, handled: next.fromStart && atStart ? 0 : sight.turn?.sequence ?? 0 };
  if (sight.turn && next.seen?.sequence !== sight.turn.sequence) next = { ...next, seen: { sequence: sight.turn.sequence, at: now } };
  if (sight.personInputAt !== undefined && next.typed?.value !== sight.personInputAt) next = { ...next, typed: { value: sight.personInputAt, at: now } };
  return next;
}

/** The agent idles on a turn end that may not send anything by itself: one already used, or from before this run. */
export function alreadyWaiting(condition: AgentCondition, memory: SenderMemory | undefined, sight: SessionSight | undefined) {
  return condition === 'idle' && (memory?.handled === undefined || (sight?.turn?.sequence ?? 0) <= memory.handled);
}

/** Whether the agent waits at a turn end this message may go on: idle, or, for a message marked to go with background
 * work, a turn end that still runs some. */
const takesTurnEnd = (message: AgentMessage, condition: AgentCondition, sight: SessionSight | undefined) =>
  condition === 'idle' || (condition === 'working' && message.sendWithBackgroundWork === true && sight?.turn?.signal === 'turn-ended' && Boolean(sight.turn.background));
export type SendDecision = { send: string; reason: 'turn' | 'countdown'; sequence: number } | { wait: number } | undefined;
/** A countdown runs only on the turn it started on, in the run that started it. */
const countingDown = (message: AgentMessage, memory: SenderMemory | undefined, sight: SessionSight | undefined) =>
  Boolean(message.sendAfter && memory?.countdown?.messageId === message.id && memory.countdown.sequence === (sight?.turn?.sequence ?? 0));
/** Messages whose countdown no longer runs: a turn started meanwhile, or it was set by an earlier run. They stay armed. */
export const endedCountdowns = (queue: AgentMessages, memory: SenderMemory | undefined, sight: SessionSight | undefined) =>
  queue.messages.filter(message => message.sendAfter && !countingDown(message, memory, sight)).map(message => message.id);

/** Whether the item's first armed message goes now, after a wait, or not by itself (QUEUE-05 … -08). */
export function decideSend(queue: AgentMessages, condition: AgentCondition, memory: SenderMemory | undefined, sight: SessionSight | undefined, now: number): SendDecision {
  if (queue.messages.some(message => agentMessageState(queue, message) === 'sending')) return undefined;
  const next = nextArmedMessage(queue);
  if (!next || !takesTurnEnd(next, condition, sight) || holdOf(condition, '') || !memory || memory.handled === undefined) return undefined;
  const quietUntil = memory.typed ? memory.typed.at + TYPED_QUIET_MS : -Infinity, sequence = sight?.turn?.sequence ?? 0;
  const due = (at: number, reason: 'turn' | 'countdown'): SendDecision => now >= Math.max(at, quietUntil) ? { send: next.id, reason, sequence } : { wait: Math.max(at, quietUntil) - now };
  if (countingDown(next, memory, sight)) return due(Date.parse(next.sendAfter!), 'countdown');
  const turn = sight?.turn;
  if (!turn || turn.sequence <= memory.handled || !memory.seen || memory.seen.sequence !== turn.sequence) return undefined;
  if (turn.signal !== 'ready' && !(turn.signal === 'turn-ended' && (!turn.background || next.sendWithBackgroundWork))) return undefined;
  return due(memory.seen.at + (turn.signal === 'ready' ? READY_SETTLE_MS : TURN_SETTLE_MS), 'turn');
}

/** The message to count down after the person's edit: one that became the first armed message while the agent waits
 * (QUEUE-08). */
export function armedWhileWaiting(before: AgentMessages, after: AgentMessages, condition: AgentCondition, sight?: SessionSight) {
  const next = nextArmedMessage(after);
  if (!next || !takesTurnEnd(next, condition, sight) || next.sendAfter || nextArmedMessage(before)?.id === next.id) return undefined;
  return next.id;
}

