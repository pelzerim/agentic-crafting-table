import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AGENT_MESSAGES_COLLECTION, ASKING_SEND_QUESTION, GOAL_SEND_QUESTION, PARTLY_TYPED, agentMessageCounts, agentMessagesOperationSchema, applyAgentMessagesEdit, readAgentMessages,
  recoverInterruptedSends, sendFailed, sendFinished, sendNowRefusal, startCountdown, startSending,
} from '../core/agent-messages.ts';
import type { AgentCondition, AgentMessageFailure, AgentMessages, AgentMessagesOperation, AgentMessagesView } from '../core/agent-messages.ts';
import { SUBMIT_DELAY_MS, messageInput } from '../session-runtime/prompt-input.ts';
import type { SessionRecord, SessionSnapshot } from '../session-runtime/protocol.ts';
import type { PluginStorage } from '../plugin-sdk/host.ts';
import type { WorkspaceState } from '../core/control.ts';
import { GOAL_PROVIDERS } from '../../src/agents/goal-text.ts';
import { providerLabels } from '../../src/agents/display-names.ts';
import { findById } from '../../src/graph/lookup.ts';
import { isArchived } from '../../src/graph/archive.ts';
import { AgentInterrupts, BEING_TOLD_NOTICE } from './agent-interrupts.ts';
import { agentCondition, alreadyWaiting, armedWhileWaiting, decideSend, endedCountdowns, observeSession } from './agent-message-sender.ts';
import type { SenderMemory, SessionSight } from './agent-message-sender.ts';

/** How long the queue of a deleted item is kept, counted from when this run of the service first finds the item gone, so
 * an item that comes back with its node id finds its queue. */
export const DELETED_QUEUE_KEPT_MS = 10 * 60_000;
/** How long the editor's read of a session waits for a box before it shows the box as away. */
const SESSION_READ_MS = 3000;

export type AgentMessagesReply = AgentMessagesView & { goalQuestion?: string; askingQuestion?: string };
type Runtime = { call<T = unknown>(method: string, input?: unknown): Promise<T> };
type Agent = { sessionId?: string; onBox: boolean; goalActive: boolean; name: string; atPrompt: boolean; archived: boolean };

const agentOf = (state: WorkspaceState, nodeId: string): Agent | undefined => {
  const node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
  if (resource?.pluginId !== 'agent.session' || !GOAL_PROVIDERS.includes(String(resource.data.provider))) return undefined;
  // A goal summary written for another session of the item (one that ran on another supervisor, whose loop no longer
  // reports it) acts on nothing now; one from before summaries named their session is taken as the current session's.
  const goal = resource.data.goal as { state?: unknown; sessionId?: unknown } | undefined;
  const ownGoal = goal && (goal.sessionId === undefined || goal.sessionId === resource.data.sessionId);
  return { ...(typeof resource.data.sessionId === 'string' ? { sessionId: resource.data.sessionId } : {}), onBox: typeof resource.data.runsOn === 'string' && Boolean(resource.data.runsOn),
    // A paused goal goes on at the next turn end (BOX-GOAL-04, -12), so it owns that turn end as a running one does.
    goalActive: Boolean(ownGoal && (goal.state === 'running' || goal.state === 'paused')), name: providerLabels[String(resource.data.provider)] ?? 'the agent', atPrompt: node!.activity === 'idle' && (node!.attention ?? 'none') === 'none',
    archived: isArchived(node!, state.nodes) };
};
/** The item a send is for, as the workspace has it now: still there with that session, archived or moved to another
 * session, or gone. */
type Standing = 'here' | 'away' | 'gone';
const standingOf = (state: WorkspaceState, nodeId: string, sessionId: string): Standing => {
  const node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
  if (!node || !resource) return 'gone';
  return !isArchived(node, state.nodes) && resource.data.sessionId === sessionId ? 'here' : 'away';
};
const NOT_HERE = 'ITEM_NOT_HERE';
const QUEUE_OFF = 'The message queue is switched off in Settings → Agents. Switch it on to change or send messages.';
/** Why a send failed, in plain words that say whether anything was typed (QUEUE-10). */
function failureOf(error: unknown, typed: boolean): AgentMessageFailure {
  if (typed) return { reason: PARTLY_TYPED, typed: 'partly' };
  const reason = (error as { code?: string }).code === NOT_HERE ? 'Not sent: the item was archived or its session changed. Nothing was typed.'
    : (error as { code?: string }).code === 'SUPERVISOR_NOT_CONNECTED' ? 'Not sent: the box is not connected. Nothing was typed.'
    : /no live process|not running|SESSION_NOT_FOUND/i.test(`${(error as Error).message} ${(error as { code?: string }).code ?? ''}`) ? 'Not sent: the session is not running. Nothing was typed.'
      : 'Not sent: the terminal did not take it. Nothing was typed.';
  return { reason, typed: 'nothing' };
}

/**
 * Each agent item's queued messages (QUEUE-01 … -13): kept in host storage by node id, edited by the person through
 * `agent.messages`, and sent by this service on the turn signals the session supervisors record, so they go while the
 * view is closed. Each look at the sessions decides per item; a send types through the session's input, never as the
 * person's typing.
 */
export class AgentMessageQueues {
  private storage: PluginStorage;
  private control: { read(): Promise<WorkspaceState> };
  private runtime: Runtime;
  private changed: () => Promise<void>;
  private now: () => number;
  private newId: () => string;
  private submitDelayMs: number;
  private readMs: number;
  /** Held while a coffee or a moved subagent's note interrupts or types into an agent: its queue waits until it is released. */
  private interrupts: AgentInterrupts;
  /** Whether the person's message queue is on (Settings → Agents, `agentView.messageQueue`); off, only the table's own notes go. */
  private enabled: () => boolean;
  private heldOn: (sessionId: string) => number;
  private memory = new Map<string, SenderMemory>();
  private sending = new Map<string, Promise<void>>();
  /** Per session: the turn a message of any item was last sent on, and whether one is being typed, so two items that show
   * one session never type two messages for one turn end. */
  private sessionTurns = new Map<string, number>();
  private typingSessions = new Set<string>();
  /** Items with a queue found gone, and when this run first found them so. */
  private missing = new Map<string, number>();
  constructor(storage: PluginStorage, control: { read(): Promise<WorkspaceState> }, runtime: Runtime,
    options: { changed?: () => Promise<void>; now?: () => number; newId?: () => string; submitDelayMs?: number; readMs?: number; interrupts?: AgentInterrupts; enabled?: () => boolean; heldOn?: (sessionId: string) => number } = {}) {
    this.storage = storage; this.control = control; this.runtime = runtime; this.changed = options.changed ?? (async () => {});
    this.now = options.now ?? Date.now; this.newId = options.newId ?? randomUUID; this.submitDelayMs = options.submitDelayMs ?? SUBMIT_DELAY_MS;
    this.readMs = options.readMs ?? SESSION_READ_MS; this.interrupts = options.interrupts ?? new AgentInterrupts(); this.enabled = options.enabled ?? (() => true);
    this.heldOn = options.heldOn ?? (() => 0);
  }
  /** A turn end held on the agent's stated wait (AGENT-07f) is read as one that still reports its background work: what holds it,
   * a shell or a watcher, counts as running, so the queue waits as the item's card does. */
  private withHold(sight: SessionSight | undefined, sessionId: string | undefined): SessionSight | undefined {
    const held = sessionId && sight?.turn?.signal === 'turn-ended' && !sight.turn.background ? this.heldOn(sessionId) : 0;
    return held ? { ...sight!, turn: { ...sight!.turn!, background: held } } : sight;
  }
  /** Queues a note the table owes the agent, armed, marked as the table's own so it goes while the person's queue is off. */
  async addFromTable(nodeId: string, text: string) {
    await this.edit(nodeId, { operation: 'add', text, armed: true }, { fromTable: true, sendWithBackgroundWork: true });
  }
  /** A message left being typed when the service stopped is failed, maybe partly typed. */
  recover() {
    for (const record of this.storage.list(AGENT_MESSAGES_COLLECTION)) {
      const recovered = recoverInterruptedSends(readAgentMessages(record.value));
      if (recovered) this.write(record.key, recovered);
    }
  }
  /** The `agent.messages` operation, for the person's window only. */
  async run(nodeId: string, input: unknown): Promise<AgentMessagesReply> {
    const operation = agentMessagesOperationSchema.parse(input);
    if (!this.enabled() && operation.operation !== 'list') throw new Error(QUEUE_OFF);
    return this.edit(nodeId, operation);
  }
  /** `marks` are set on a message the edit adds, before anything decides when it goes: only the service sets them. */
  private async edit(nodeId: string, operation: AgentMessagesOperation, marks?: { fromTable: true; sendWithBackgroundWork: true }): Promise<AgentMessagesReply> {
    const agent = agentOf(await this.control.read(), nodeId);
    if (!agent) throw new Error('Queued messages are for Claude and Codex agent items.');
    const sight = this.withHold(await this.sight(agent.sessionId), agent.sessionId), memory = this.look(nodeId, agent, sight), condition = agentCondition({ session: sight, ...agent });
    const before = this.read(nodeId);
    if (operation.operation === 'list') return this.view(before, condition, memory, sight, agent);
    if (operation.operation === 'send') {
      const message = before.messages.find(entry => entry.id === operation.id);
      if (!message) throw new Error('This message is no longer queued.');
      const refusal = sendNowRefusal(condition, agent.name, agent.atPrompt);
      if (refusal) throw new Error(refusal);
      if (agent.archived) throw new Error('Restore this item before sending it a message.');
      if (this.sending.has(nodeId) || this.typingSessions.has(agent.sessionId ?? '')) throw new Error('Another message is being typed; wait until it is sent.');
      if (this.interrupts.held(nodeId)) throw new Error(BEING_TOLD_NOTICE);
      if (condition === 'asking' && !agent.atPrompt && !operation.askingConfirmed) return { ...this.view(before, condition, memory, sight, agent), askingQuestion: ASKING_SEND_QUESTION(agent.name) };
      if (agent.goalActive && !operation.goalConfirmed) return { ...this.view(before, condition, memory, sight, agent), goalQuestion: GOAL_SEND_QUESTION(agent.name) };
      this.deliver(nodeId, message.id, agent.sessionId!, sight?.turn?.sequence ?? 0);
      return this.view(this.read(nodeId), condition, this.memory.get(nodeId), sight, agent);
    }
    let after = applyAgentMessagesEdit(before, operation, new Date(this.now()).toISOString(), this.newId);
    if (marks) { const known = new Set(before.messages.map(message => message.id)); after = { ...after, messages: after.messages.map(message => known.has(message.id) ? message : { ...message, ...marks }) }; }
    const arming = operation.operation === 'arm' || (operation.operation === 'add' && operation.armed) || (operation.operation === 'order' && operation.sendInOrder);
    const counting = arming ? armedWhileWaiting(before, after, condition, sight) : undefined;
    if (counting) {
      after = startCountdown(after, counting, new Date(this.now()).toISOString());
      // The turn end the agent waits on is used by the countdown: Wait for next turn waits for a new one.
      this.memory.set(nodeId, { ...memory, handled: Math.max(memory.handled ?? 0, sight?.turn?.sequence ?? 0), countdown: { messageId: counting, sequence: sight?.turn?.sequence ?? 0 } });
    }
    // The item may have been deleted while its session was read.
    if (!agentOf(await this.control.read(), nodeId)) throw new Error('Queued messages are for Claude and Codex agent items.');
    this.write(nodeId, after); await this.changed();
    return this.view(after, condition, this.memory.get(nodeId), sight, agent);
  }
  /** One look at every session the supervisors list now: each item with queued messages decides whether one goes. */
  async observe(sessions: readonly SessionRecord[], state: WorkspaceState) {
    const listed = new Map(sessions.map(session => [session.id, session]));
    let changed = false;
    for (const record of this.storage.list(AGENT_MESSAGES_COLLECTION)) {
      const nodeId = record.key;
      if (!findById(state.nodes, nodeId)) {
        const since = this.missing.get(nodeId) ?? this.now();
        this.missing.set(nodeId, since);
        if (this.now() - since >= DELETED_QUEUE_KEPT_MS) { this.storage.delete(AGENT_MESSAGES_COLLECTION, nodeId); this.memory.delete(nodeId); this.missing.delete(nodeId); changed = true; }
        continue;
      }
      this.missing.delete(nodeId);
      // A send that stopped without its outcome written (its item was gone meanwhile) is failed, maybe partly typed.
      const interrupted = this.sending.has(nodeId) ? undefined : recoverInterruptedSends(readAgentMessages(record.value));
      if (interrupted) { this.write(nodeId, interrupted); changed = true; }
      const stored = interrupted ?? readAgentMessages(record.value), agent = agentOf(state, nodeId);
      // While the person's queue is off its messages are held; only the table's own notes are considered.
      const enabled = this.enabled();
      // Switched off, a person's message counting down waits for a turn end again.
      const counting = enabled ? [] : stored.messages.filter(message => !message.fromTable && message.sendAfter).map(message => message.id);
      if (counting.length) { this.write(nodeId, counting.reduce((current, id) => applyAgentMessagesEdit(current, { operation: 'wait', id }, new Date(this.now()).toISOString(), this.newId), stored)); changed = true; continue; }
      const queue = enabled ? stored : { ...stored, sendInOrder: false, messages: stored.messages.filter(message => message.fromTable) };
      if (!agent || agent.archived || !stored.messages.length) continue;
      const sight = this.withHold(agent.sessionId ? listed.get(agent.sessionId) : undefined, agent.sessionId), memory = this.look(nodeId, agent, sight);
      // A turn end that passes while the queue is off with nothing of the table's to send is spent: switching on sends
      // nothing until the next one.
      if (!queue.messages.length) { if (sight?.turn) this.memory.set(nodeId, { ...memory, handled: Math.max(memory.handled ?? 0, sight.turn.sequence) }); continue; }
      if (this.sending.has(nodeId) || this.typingSessions.has(agent.sessionId ?? '') || this.interrupts.held(nodeId)) continue;
      const ended = endedCountdowns(queue, memory, sight);
      if (ended.length) { this.write(nodeId, ended.reduce((current, id) => applyAgentMessagesEdit(current, { operation: 'wait', id }, new Date(this.now()).toISOString(), this.newId), stored)); changed = true; continue; }
      const used = this.sessionTurns.get(agent.sessionId ?? '');
      const decision = decideSend(queue, agentCondition({ session: sight, ...agent }), memory.handled !== undefined && used !== undefined ? { ...memory, handled: Math.max(memory.handled, used) } : memory, sight, this.now());
      if (decision && 'send' in decision) this.deliver(nodeId, decision.send, agent.sessionId!, decision.sequence);
    }
    if (changed) await this.changed();
  }
  /** Per item with queued messages: how many, and how many are armed. */
  counts() {
    const counts: Record<string, { count: number; armed: number }> = {};
    for (const record of this.storage.list(AGENT_MESSAGES_COLLECTION)) {
      const queue = readAgentMessages(record.value);
      // The person's messages only: a note the table owes the agent is not theirs to count.
      const own = { ...queue, messages: queue.messages.filter(message => !message.fromTable) };
      if (own.messages.length) counts[record.key] = agentMessageCounts(own);
    }
    return counts;
  }
  /** Whether one of the item's queued messages is being typed into it now. */
  isSending(nodeId: string) { return this.sending.has(nodeId); }
  /** Resolves when no message is being typed. */
  async settled() { while (this.sending.size) await Promise.allSettled([...this.sending.values()]); }

  private read(nodeId: string) { return readAgentMessages(this.storage.get(AGENT_MESSAGES_COLLECTION, nodeId)?.value); }
  private write(nodeId: string, queue: AgentMessages) { this.storage.put(AGENT_MESSAGES_COLLECTION, nodeId, queue as never); }
  private look(nodeId: string, agent: Agent, sight: SessionSight | undefined) {
    const memory = observeSession(this.memory.get(nodeId), agent.sessionId, sight, this.now());
    this.memory.set(nodeId, memory); return memory;
  }
  private view(queue: AgentMessages, condition: AgentCondition, memory: SenderMemory | undefined, sight: SessionSight | undefined, agent: Agent): AgentMessagesReply {
    const background = sight?.turn?.signal === 'turn-ended' ? sight.turn.background : undefined;
    return { sendInOrder: queue.sendInOrder, messages: queue.messages, condition, alreadyWaiting: alreadyWaiting(condition, memory, sight), atPrompt: agent.atPrompt, ...(background ? { backgroundWork: background } : {}) };
  }
  private async sight(sessionId: string | undefined): Promise<SessionSight | undefined> {
    if (!sessionId) return undefined;
    try {
      const read = await Promise.race([this.runtime.call<SessionSnapshot>('sessions.read', { sessionId, after: Number.MAX_SAFE_INTEGER }), delay(this.readMs, undefined, { ref: false })]);
      return read?.session;
    } catch { return undefined; }
  }
  /** Types one message into the session (QUEUE-09) and records the outcome; `sequence` is the turn it was sent on. */
  private deliver(nodeId: string, messageId: string, sessionId: string, sequence: number) {
    const memory = this.memory.get(nodeId);
    this.memory.set(nodeId, { ...memory, handled: Math.max(memory?.handled ?? 0, sequence) });
    this.sessionTurns.set(sessionId, Math.max(this.sessionTurns.get(sessionId) ?? 0, sequence)); this.typingSessions.add(sessionId);
    const queue = startSending(this.read(nodeId), messageId, new Date(this.now()).toISOString()), text = queue.messages.find(message => message.id === messageId)!.text;
    this.write(nodeId, queue);
    const work = (async () => {
      await this.changed();
      let typed = false;
      // Each key goes only while the item is still there with this session; a deleted item gets no record back.
      const type = async (data: string) => {
        if (standingOf(await this.control.read(), nodeId, sessionId) !== 'here') throw Object.assign(new Error('The item is not here'), { code: NOT_HERE });
        await this.runtime.call('sessions.input', { sessionId, data });
      };
      let outcome: (queue: AgentMessages) => AgentMessages;
      try {
        for (const data of messageInput(text)) { await type(data); typed = true; }
        await delay(this.submitDelayMs);
        await type('\r');
        outcome = queue => sendFinished(queue, messageId);
      } catch (error) { const failure = failureOf(error, typed); outcome = queue => sendFailed(queue, messageId, failure); }
      if (standingOf(await this.control.read(), nodeId, sessionId) === 'gone') return;
      this.write(nodeId, outcome(this.read(nodeId)));
      await this.changed();
    })().catch(error => { process.stderr.write(`A queued message could not be recorded: ${(error as Error).message}\n`); })
      .finally(() => { this.sending.delete(nodeId); this.typingSessions.delete(sessionId); });
    this.sending.set(nodeId, work);
  }
}
