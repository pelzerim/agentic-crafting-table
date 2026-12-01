import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import * as z from 'zod/v4';
import { COFFEE_PROMPT, coffeeAgent, coffeeRefusal, unreachableNotice } from '../core/agent-coffee.ts';
import type { AgentCondition } from '../core/agent-messages.ts';
import type { WorkspaceControl } from '../core/control.ts';
import { SUBMIT_DELAY_MS, messageInput } from '../session-runtime/prompt-input.ts';
import type { SessionSnapshot } from '../session-runtime/protocol.ts';
import { findById } from '../../src/graph/lookup.ts';
import { applyAtHead } from './apply-at-head.ts';
import { AgentInterrupts, BEING_TOLD_NOTICE } from './agent-interrupts.ts';
import { agentCondition } from './agent-message-sender.ts';
import type { SessionSight } from './agent-message-sender.ts';

/** How long after its Escape the agent is given to come back to its prompt before the prompt is typed anyway. */
export const HURRY_READY_MS = 3_000;
const READ_MS = 3_000, POLL_MS = 150;
const ESCAPE = '\x1b';
/** When the person typed to the agent after its turn began: that may stand in its input still. What they typed before
 * the turn is the prompt that started it. */
export function typedDuringTurn(session: SessionSight | undefined) {
  const typed = session?.personInputAt, began = Date.parse(session?.turn?.at ?? '');
  return typed !== undefined && !(typed <= began + TURN_START_SLACK_MS) ? typed : undefined;
}
const TURN_START_SLACK_MS = 1_000;
export const NOT_TYPED_TO = new Set<AgentCondition>(['asking', 'starting', 'stopped', 'box']);
/** The session's condition for a coffee: working only while its turn runs. An ended turn whose background work still
 * runs sits at its prompt and counts as idle here. */
export function turnCondition(session: SessionSight | undefined, onBox: boolean): AgentCondition {
  const condition = agentCondition({ session, onBox, goalActive: false });
  return condition === 'working' && session?.turn?.signal !== 'working' ? 'idle' : condition;
}

type Runtime = { call<T = unknown>(method: string, input?: unknown): Promise<T> };
export type HurryReply = { served: boolean; notice?: string };

/**
 * `agent.hurry` (AGENT-COFFEE-01): a coffee for a working agent, from the person's window only. It interrupts the agent's
 * turn with Escape through the session's input, records the coffee as the item's moment once that Escape was taken, waits
 * until the agent is back at its prompt (bounded), then types the prompt and Enter as a queued message is typed. An agent
 * that asks something or stops after its Escape is typed nothing. Queued messages are left alone.
 */
export class AgentHurry {
  private control: WorkspaceControl;
  private runtime: Runtime;
  private changed: () => Promise<void>;
  private now: () => number;
  private readyMs: number;
  private submitDelayMs: number;
  private serving = new Map<string, Promise<void>>();
  private deciding = new Set<string>();
  private interrupts: AgentInterrupts;
  constructor(control: WorkspaceControl, runtime: Runtime, options: { changed?: () => Promise<void>; now?: () => number; readyMs?: number; submitDelayMs?: number; interrupts?: AgentInterrupts } = {}) {
    this.control = control; this.runtime = runtime; this.changed = options.changed ?? (async () => {}); this.interrupts = options.interrupts ?? new AgentInterrupts();
    this.now = options.now ?? Date.now; this.readyMs = options.readyMs ?? HURRY_READY_MS; this.submitDelayMs = options.submitDelayMs ?? SUBMIT_DELAY_MS;
  }
  async run(nodeId: string, input: unknown): Promise<HurryReply> {
    const { along } = z.object({ along: z.number().min(0).max(1).optional() }).strict().parse(input);
    const state = await this.control.read(), agent = coffeeAgent(state, nodeId);
    if (!agent || this.serving.has(nodeId) || this.deciding.has(nodeId)) return { served: false };
    const resource = findById(state.resources, findById(state.nodes, nodeId)?.resourceId)!, sessionId = typeof resource.data.sessionId === 'string' ? resource.data.sessionId : undefined;
    const onBox = typeof resource.data.runsOn === 'string' && Boolean(resource.data.runsOn);
    // Another operation interrupting or typing into the agent (a moved subagent's note) holds it until it is done.
    if (this.interrupts.take(nodeId, 'coffee')) return { served: false, notice: BEING_TOLD_NOTICE };
    // Two pours that arrive together are one: the second finds the first deciding.
    this.deciding.add(nodeId);
    let served = false;
    try {
      const session = await this.sight(sessionId), refusal = coffeeRefusal(agent, turnCondition(session, onBox), this.now(), { personTypedAt: typedDuringTurn(session) });
      if (refusal) return { served: false, ...refusal };
      try { await this.runtime.call('sessions.input', { sessionId, data: ESCAPE }); }
      catch { return { served: false, notice: unreachableNotice(agent.name) }; }
      const at = this.now();
      await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'user', id: 'desktop' }, commands: [{ type: 'node.update', id: nodeId, moment: { kind: 'coffee', at, ...(along === undefined ? {} : { along }) } }] });
      const work = this.serve(sessionId!, onBox)
        .catch(error => { process.stderr.write(`A coffee could not be typed: ${(error as Error).message}\n`); })
        .finally(() => { this.serving.delete(nodeId); this.interrupts.release(nodeId, 'coffee'); });
      this.serving.set(nodeId, work);
      // From here the typing owns the agent and releases it when done; on every other path it is released below.
      served = true;
    } finally { this.deciding.delete(nodeId); if (!served) this.interrupts.release(nodeId, 'coffee'); }
    await this.changed();
    return { served: true };
  }
  /** Resolves when no coffee is being typed. */
  async settled() { while (this.serving.size) await Promise.allSettled([...this.serving.values()]); }

  /** After the Escape: types the prompt once the agent is back at its prompt or the wait has passed. An agent seen asking
   * something, starting or stopped meanwhile is typed nothing: Enter would answer its question or go nowhere. */
  private async serve(sessionId: string, onBox: boolean) {
    const deadline = this.now() + this.readyMs;
    for (;;) {
      const condition = turnCondition(await this.sight(sessionId), onBox);
      if (NOT_TYPED_TO.has(condition)) return;
      if (condition === 'idle' || this.now() >= deadline) break;
      await delay(POLL_MS);
    }
    for (const data of messageInput(COFFEE_PROMPT)) await this.runtime.call('sessions.input', { sessionId, data });
    await delay(this.submitDelayMs);
    await this.runtime.call('sessions.input', { sessionId, data: '\r' });
  }
  private async sight(sessionId: string | undefined): Promise<SessionSight | undefined> {
    if (!sessionId) return undefined;
    try {
      const read = await Promise.race([this.runtime.call<SessionSnapshot>('sessions.read', { sessionId, after: Number.MAX_SAFE_INTEGER }), delay(READ_MS, undefined, { ref: false })]);
      return read?.session;
    } catch { return undefined; }
  }
}
