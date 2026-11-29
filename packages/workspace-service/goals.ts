import { randomUUID } from 'node:crypto';
import * as z from 'zod/v4';
import { canonical } from '../core/control.ts';
import type { WorkspaceCommand, WorkspaceControl } from '../core/control.ts';
import { completionAttention, goalMetSince } from '../core/completion-attention.ts';
import { redactSecrets } from '../session-runtime/activity-summary.ts';
import { backgroundWorkSchema, goalCheckSchema, goalLimitsSchema } from '../session-runtime/protocol.ts';
import type { GoalRecord } from '../session-runtime/protocol.ts';
import { GOAL_PROVIDERS, goalStopNote } from '../../src/agents/goal-text.ts';
import { shownArguments } from '../../src/agents/command-text.ts';
import type { SupervisorConnection } from '../session-runtime/client.ts';
import type { SupervisorRouter } from '../session-runtime/supervisors.ts';
import { agentsMayNotActMessage } from '../../src/resource-plugins/host.ts';
import { findById } from '../../src/graph/lookup.ts';

const LAST_LINE_CHARACTERS = 200;
const DEFAULT_LIMITS = goalLimitsSchema.parse({});
const isoTime = z.iso.datetime();
/** A goal as a supervisor reports it. One on another machine is not trusted: every field is checked and capped. */
const goalRecordSchema = z.object({
  id: z.string().uuid(), nodeId: z.string().min(1).max(200), sessionId: z.string().min(1).max(200), text: z.string().min(1).max(8000),
  check: goalCheckSchema, limits: goalLimitsSchema,
  state: z.enum(['proposed', 'running', 'paused', 'met', 'stopped']), stopReason: z.enum(['iterations', 'hours', 'repeats', 'person', 'not-continued', 'replaced', 'agent-errors', 'not-responding']).optional(),
  iterations: z.number().int().min(0).max(1_000_000), repeats: z.number().int().min(0).max(1_000_000),
  lastCheck: z.object({ exitCode: z.number().int().nullable(), timedOut: z.boolean(), at: isoTime, tail: z.string().max(16 * 1024) }).optional(),
  agentStoppedAt: isoTime.optional(), interruptedAt: isoTime.optional(), startedAt: isoTime, updatedAt: isoTime, endedAt: isoTime.optional(), revision: z.number().int().positive(),
  waitingFor: z.object({ since: isoTime, tasks: z.array(backgroundWorkSchema).max(20) }).optional(),
  events: z.array(z.object({ at: isoTime, event: z.enum(['checked', 'instructed', 'waiting']), detail: z.string().max(4000) })).max(100).optional(),
});

/** What the agent item keeps of a goal: no check output beyond its last line, shortened and redacted. */
export function goalSummary(goal: z.infer<typeof goalRecordSchema>) {
  const line = goal.lastCheck && redactSecrets(goal.lastCheck.tail).split('\n').map(text => text.trim()).filter(Boolean).at(-1)?.slice(0, LAST_LINE_CHARACTERS);
  return { id: goal.id, sessionId: goal.sessionId, text: goal.text, check: goal.check.argv.map(argument => redactSecrets(argument)), timeoutSeconds: goal.check.timeoutSeconds, limits: goal.limits, state: goal.state, ...(goal.stopReason ? { stopReason: goal.stopReason } : {}),
    iterations: goal.iterations, ...(goal.agentStoppedAt ? { agentStopped: true } : {}), ...(goal.interruptedAt ? { interruptedAt: goal.interruptedAt } : {}), startedAt: goal.startedAt, ...(goal.endedAt ? { endedAt: goal.endedAt } : {}),
    ...(goal.lastCheck ? { lastCheck: { exitCode: goal.lastCheck.exitCode, timedOut: goal.lastCheck.timedOut, at: goal.lastCheck.at, ...(line ? { line } : {}) } } : {}),
    ...(goal.waitingFor ? { waitingFor: { since: goal.waitingFor.since, tasks: goal.waitingFor.tasks.map(task => ({ type: task.type, ...(task.label ? { label: redactSecrets(task.label) } : {}) })) } } : {}) };
}

const operationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('set'), text: z.string().trim().min(1).max(8000), check: goalCheckSchema.shape.argv, timeoutSeconds: goalCheckSchema.shape.timeoutSeconds,
    limits: z.object({ iterations: goalLimitsSchema.shape.iterations.optional(), hours: goalLimitsSchema.shape.hours.optional(), repeats: goalLimitsSchema.shape.repeats.optional() }).strict().default({}),
    agentNodeId: z.string().min(1).max(200).optional() }).strict(),
  z.object({ operation: z.enum(['status', 'stop', 'confirm', 'resume']), agentNodeId: z.string().min(1).max(200).optional() }).strict(),
]);

type Connection = Pick<SupervisorConnection, 'call' | 'onNotification' | 'onConnect'>;
/**
 * Reads one supervisor's goals from the last revision it applied, when told of a change, after every reconnect and on a
 * poll. A record that fails to apply is read again on the next pass. A recreated journal is read from its start.
 */
export class GoalReader {
  private connection: Connection;
  private apply: (goal: GoalRecord) => Promise<void>;
  private pollMs: number;
  private failed?: (error: unknown) => void;
  private journalId?: string;
  private appliedThrough = 0;
  private draining?: Promise<void>;
  private readAgain = false;
  private stopped = false;
  private timer?: ReturnType<typeof setInterval>;
  private detachListeners: (() => void)[] = [];
  /** The supervisor answered that it does not know goals: it is not polled until it connects again, and told once. */
  private withoutGoals = false;
  private toldWithoutGoals = false;
  constructor(connection: Connection, apply: (goal: GoalRecord) => Promise<void>, options: { pollMs?: number; failed?: (error: unknown) => void } = {}) {
    this.connection = connection; this.apply = apply; this.pollMs = options.pollMs ?? 5000; this.failed = options.failed;
  }
  start() {
    this.detachListeners.push(
      this.connection.onConnect(() => { this.withoutGoals = false; void this.connection.call('goals.subscribe').catch(() => {}); void this.drain(); }),
      this.connection.onNotification(notification => { if (notification.event === 'goal') void this.drain(); }),
    );
    this.timer = setInterval(() => { if (!this.withoutGoals) void this.drain(); }, this.pollMs);
    this.timer.unref?.();
    void this.connection.call('goals.subscribe').catch(() => {});
    void this.drain();
  }
  /** Stops reading; the connection belongs to the caller. */
  stop() { this.stopped = true; clearInterval(this.timer); for (const detach of this.detachListeners) detach(); this.detachListeners = []; }
  drain(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.draining) { this.readAgain = true; return this.draining; }
    this.draining = (async () => { do { this.readAgain = false; await this.read(); } while (this.readAgain && !this.stopped); })()
      // A supervisor that is down is asked again on the next pass; one too old to know goals only after it reconnects.
      .catch((error: Error) => {
        if (error?.message !== 'Unknown supervisor method') return;
        this.withoutGoals = true;
        if (!this.toldWithoutGoals) { this.toldWithoutGoals = true; this.failed?.(new Error('The supervisor does not know goals; its goals are read again once it reconnects.')); }
      }).finally(() => { this.draining = undefined; });
    return this.draining;
  }
  private async read() {
    const { journalId, goals } = await this.connection.call<{ journalId: string; goals: GoalRecord[] }>('goals.list', { after: this.appliedThrough });
    if (journalId !== this.journalId) {
      const fresh = this.journalId !== undefined;
      this.journalId = journalId; this.appliedThrough = 0;
      if (fresh) { this.readAgain = true; return; }
    }
    for (const goal of goals) {
      if (this.stopped) return;
      try { await this.apply(goal); } catch (error) {
        this.failed?.(error);
        // A refused record is refused again on every read; only a passing failure is read again.
        if ((error as { code?: string }).code !== 'GOAL_REFUSED') return;
      }
      this.appliedThrough = Math.max(this.appliedThrough, goal.revision);
    }
  }
}

type Sessions = { runtime: Pick<SupervisorRouter, 'call' | 'supervisorOf'> };
/** Goals of agent items (BOX-GOAL-01 … -09): set, read and stopped through the supervisor their session runs on, and
 * their state brought onto the item. */
export class GoalCoordinator {
  private control: WorkspaceControl;
  private sessions: Sessions;
  private settings: () => { agentsActForPerson: boolean };
  private changed: () => Promise<void>;
  constructor(control: WorkspaceControl, sessions: Sessions, settings: () => { agentsActForPerson: boolean }, changed: () => Promise<void>) {
    this.control = control; this.sessions = sessions; this.settings = settings; this.changed = changed;
  }
  /** The `agent.goal` operation. `agentNodeId` names the calling agent: its own goal is its to set and stop. */
  async run(nodeId: string, input: unknown) {
    const args = operationSchema.parse(input);
    const state = await this.control.read(), node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
    if (!resource || resource.pluginId !== 'agent.session') throw new Error('Goals are for agent items.');
    if (args.operation === 'confirm' && args.agentNodeId !== undefined) throw new Error('Only the person confirms a goal, in the agent\u2019s Goal form, where its check command is shown.');
    if (args.operation !== 'status' && args.agentNodeId !== undefined && args.agentNodeId !== nodeId && !this.settings().agentsActForPerson) throw new Error(agentsMayNotActMessage);
    if (typeof resource.data.sessionId !== 'string') throw new Error('This agent has no session. Start it first.');
    const sessionId = resource.data.sessionId;
    if (args.operation === 'set' && !GOAL_PROVIDERS.includes(String(resource.data.provider))) throw new Error('A goal needs an agent whose turns the table can see: Claude or Codex.');
    // A check runs commands as the person, outside the agent's permission mode: a goal an agent sets only proposes it, within the default limits.
    const byAgent = args.agentNodeId !== undefined, limits = goalLimitsSchema.parse(args.operation === 'set' ? args.limits : {});
    const capped = byAgent ? { iterations: Math.min(limits.iterations, DEFAULT_LIMITS.iterations), hours: Math.min(limits.hours, DEFAULT_LIMITS.hours), repeats: Math.min(limits.repeats, DEFAULT_LIMITS.repeats) } : limits;
    const goal = args.operation === 'set'
      ? await this.sessions.runtime.call<GoalRecord>('goals.set', { sessionId, text: args.text, check: { argv: args.check, timeoutSeconds: args.timeoutSeconds }, limits: capped, ...(byAgent ? { byAgent: true } : {}) })
      : await this.sessions.runtime.call<GoalRecord | null>(`goals.${args.operation}`, { sessionId });
    if (!goal) return { state: 'none' as const };
    await this.apply(await this.sessions.runtime.supervisorOf(sessionId), goal);
    const parsed = goalRecordSchema.parse(goal);
    // The output can hold what a test run printed of its environment. Another agent's goal shows an agent its state and
    // counts only, unless the agent may act for the person.
    const own = args.agentNodeId === undefined || args.agentNodeId === nodeId || this.settings().agentsActForPerson;
    if (!own) return { state: parsed.state, iterations: parsed.iterations, limits: parsed.limits };
    return { ...goalSummary(parsed), ...(own && parsed.lastCheck?.tail ? { lastCheckOutput: redactSecrets(parsed.lastCheck.tail) } : {}),
      ...(parsed.events ? { events: parsed.events.map(entry => ({ ...entry, detail: redactSecrets(entry.detail) })) } : {}),
      ...(parsed.state === 'proposed' ? { message: 'This goal waits for the person: it runs once they accept it in the app, where its check command is shown.' } : {}) };
  }
  /** Brings a goal one supervisor reported onto its item: refused unless its session runs on that supervisor, and
   * ignored once the item holds another process. */
  async apply(supervisorId: string, reported: GoalRecord) {
    const parsed = goalRecordSchema.safeParse(reported);
    if (!parsed.success) throw Object.assign(new Error(`a malformed goal was refused (${supervisorId}): ${parsed.error.issues[0]?.message ?? 'invalid'}`), { code: 'GOAL_REFUSED' });
    const goal = parsed.data;
    if (await this.sessions.runtime.supervisorOf(goal.sessionId) !== supervisorId) throw Object.assign(new Error(`a goal for a session that does not run there was refused (${supervisorId})`), { code: 'GOAL_REFUSED' });
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, goal.nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || resource?.pluginId !== 'agent.session' || resource.data.sessionId !== goal.sessionId) return;
      const known = resource.data.goal as { id?: string; state?: string } | undefined;
      // A goal set later on the item is not replaced by an older one's change.
      const holds = (state?: string) => state === 'proposed' || state === 'running' || state === 'paused';
      if (known?.id !== goal.id && holds(known?.state) && !holds(goal.state)) return;
      const summary = goalSummary(goal), commands: WorkspaceCommand[] = [];
      if (canonical(known) !== canonical(summary)) commands.push({ type: 'item.update', id: node.id, data: { ...resource.data, goal: summary } });
      // A box's setup agent that met its goal is ended by the box, which keeps the result: it is no one's Needs me.
      if (goal.state === 'met' && !resource.data.boxSetupFor) {
        const met = completionAttention(node, `goal:${goal.id}:met`, 'Goal met');
        // The agent idles because its goal is met: an idle notice read before the goal (a box's journals read on return)
        // is not Needs me.
        if (met.length && node.attention === 'input' && node.attentionNote === 'Agent waiting' && goalMetSince(goal, node.turnEndedAt)) commands.push({ type: 'node.update', id: node.id, attention: 'none', summary: 'Ready for your next prompt' });
        commands.push(...met);
      }
      if (goal.state === 'stopped' && goal.stopReason !== 'person' && goal.stopReason !== 'replaced' && node.attentionEvents?.goal !== `goal:${goal.id}:stopped`)
        commands.push({ type: 'attention.set', id: node.id, source: 'goal', reason: 'input', note: goalStopNote(goal.stopReason), eventId: `goal:${goal.id}:stopped` });
      if (goal.state === 'proposed' && node.attentionEvents?.goal !== `goal:${goal.id}:proposed`)
        commands.push({ type: 'attention.set', id: node.id, source: 'goal', reason: 'input', note: `Goal proposed: ${shownArguments(summary.check).join(' ')}`, eventId: `goal:${goal.id}:proposed` });
      if ((goal.state === 'running' || goal.state === 'paused' || goal.stopReason === 'person') && node.attentionSources?.goal) commands.push({ type: 'attention.set', id: node.id, source: 'goal', reason: null });
      if (!commands.length) return;
      try { await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'goals' }, commands }); await this.changed(); return; }
      catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
    throw new Error('The item changed while a goal was brought onto it; it is read again');
  }
}
