import { randomBytes, randomUUID } from 'node:crypto';
import { isPermissionMode, stricterPermissionMode } from '../core/claude-settings.ts';
import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as z from 'zod/v4';
import { COFFEE_TYPED_QUIET_MS } from '../core/agent-coffee.ts';
import { agentCondition } from './agent-message-sender.ts';
import type { SessionSight } from './agent-message-sender.ts';
import type { WorkspaceControl } from '../core/control.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';
import { SUBAGENT_ID, SUBAGENT_ROWS, subagentType, handoffAnswer, handoffNote, handoffParent, handoffPrompt, launchableAgentType, parentPermissionMode, subagentRows, subagentTitle, toolLimitsLost } from '../core/subagent-handoff.ts';
import type { HandoffParent, SubagentMeta, SubagentRow } from '../core/subagent-handoff.ts';
import type { PluginStorage } from '../plugin-sdk/host.ts';
import type { HostedLaunch, MovedMarks } from '../session-runtime/agent-plan.ts';
import { SUBMIT_DELAY_MS, messageInput } from '../session-runtime/prompt-input.ts';
import { TYPED_QUIET_MS } from './agent-message-sender.ts';
import type { SessionSnapshot } from '../session-runtime/protocol.ts';
import { claudeConfigDirectory, findClaudeTranscript, findSubagentFolder, listSubagentTranscripts, readSubagent, readSubagentMeta } from '../session-runtime/transcripts.ts';
import { findById } from '../../src/graph/lookup.ts';
import { clockTime } from '../core/reminders.ts';
import { liveSubagents, runsAsTeammate, subagentState } from './agent-background.ts';
import type { BackgroundState } from './agent-background.ts';
import { HURRY_READY_MS, NOT_TYPED_TO, turnCondition, typedDuringTurn } from './agent-hurry.ts';
import { AgentInterrupts, BEING_TOLD_NOTICE } from './agent-interrupts.ts';
import { applyAtHead } from './apply-at-head.ts';

/** How long the new agent is given to confirm its start before the main agent is told anyway; one that ends meanwhile is not. */
export const HANDOFF_START_MS = 15_000;
/** How many subagents an agent may move itself per hour, and all agents of the workspace together. */
export const AGENT_MOVES_PER_HOUR = 3, WORKSPACE_AGENT_MOVES_PER_HOUR = 6;
/** Each calling agent's launch attempts in the last hour, kept so a restart does not forget them. */
export const AGENT_MOVES_COLLECTION = 'agent-moves';
/** Each moved conversation's marks by its native session id, kept by the service where no agent writes (AGENT-HANDOFF-01). */
export const MOVED_AGENTS_COLLECTION = 'moved-agents';
const movedSchema = z.object({ handoff: z.record(z.string(), z.json()).optional(), agentType: z.string().max(200).optional(), startedPermissionMode: z.string().max(100).optional() }).strict();
/** The marks of a moved conversation, if it is one. */
export function movedMarks(storage: PluginStorage, nativeSessionId: string): MovedMarks | undefined {
  const parsed = movedSchema.safeParse(storage.get(MOVED_AGENTS_COLLECTION, nativeSessionId)?.value);
  return parsed.success ? parsed.data : undefined;
}
/** The longest any one call to a session may take before the move gives it up. */
export const HANDOFF_CALL_MS = 10_000;
/** The longest a whole move may wait before it is answered. */
export const HANDOFF_MOVE_MS = 55_000;
/** Notes owed to main agents whose new agent started, kept until they are typed or queued (a service restart delivers them). */
export const OWED_NOTES_COLLECTION = 'owed-notes';
const HOUR_MS = 60 * 60 * 1000, POLL_MS = 150, ESCAPE = '\x1b';
/** Where the new agent's card is asked for, right of its parent's; the map moves it on until nothing overlaps. */
const BESIDE_X = 260;
/** Subagent transcripts read for their meta file per listing, besides the running ones. */
const LISTED_FINISHED = 2 * SUBAGENT_ROWS;

const NOT_OFFERED = 'Only a Claude agent on the map, running on this computer, can move a subagent to the map.';
const ON_BOX = 'An agent on a box cannot move its subagents to the map: their transcripts are on the box.';
const BUSY = 'A subagent of this agent is being moved; wait until its agent is on the map.';
const NOT_ITS_OWN = 'This subagent is not one of this agent’s. Nothing was moved.';
const UNREADABLE = 'This subagent’s files could not be read. Nothing was moved.';
const ASKING = 'Claude is asking you something; answer it first. Nothing was moved.';
const UNREACHABLE = 'Claude cannot be reached. Nothing was moved.';
const TYPED = 'You typed to Claude a moment ago; send or clear that first. Nothing was moved.';
const SIBLINGS = 'Claude runs more than one subagent in the foreground, and Escape would stop them all: the moved subagent keeps running until Claude’s turn ends. Claude is told in its queued messages.';
const notStarted = (reason: string) => `The new agent did not start: ${reason.replace(/[.\s]+$/, '')}. It was removed from the map, and Claude was told nothing.`;
const notTold = (reason: string) => `The new agent started, but Claude was not told the work moved: ${reason.replace(/[.\s]+$/, '')}.`;
const tooMany = (at: number) => `At most ${AGENT_MOVES_PER_HOUR} subagents an hour can be moved by an agent; the next one can be moved at ${clockTime(at)}.`;
const tooManyHere = (at: number) => `At most ${WORKSPACE_AGENT_MOVES_PER_HOUR} subagents an hour can be moved by agents in this workspace; the next one can be moved at ${clockTime(at)}.`;
const SECOND_GENERATION = 'Ask the person to move it: an agent another agent moved to the map does not move subagents itself.';
const LIMITS_NOT_CARRIED = 'It starts with the main agent’s permissions; the subagent’s own tool limits do not carry over.';
const LIMITS_REFUSED = 'Ask the person to move this one: its tool limits cannot be carried over.';
const STOPPED_BEFORE = 'The move was stopped; nothing was moved.';
const STOPPED_WAITING = 'The move was stopped while waiting for the new agent; Claude is told in its queued messages.';
const LATE = 'the session did not answer in time';
const SWITCHED_OFF = 'Moving a subagent to the map is switched off in Settings → Agents.';
const AGENTS_SWITCHED_OFF = 'Moving subagents to the map is switched off in Settings → Agents → In the agent’s view.';
/** No turn running: the agent's last signal is ready, a failed turn or a turn end, background work or not. */
const atRest = (sight: SessionSight | undefined) => ['ready', 'turn-failed', 'turn-ended'].includes(sight?.turn?.signal ?? '');
const aborted = (error: unknown) => ['AbortError', 'TimeoutError'].includes((error as Error)?.name);

const inputSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }).strict(),
  z.object({ operation: z.literal('move'), agentId: z.string().min(1).max(200) }).strict(),
]);
const ownInputSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list'), agentNodeId: z.string().min(1).max(200) }).strict(),
  z.object({ operation: z.literal('move'), agentNodeId: z.string().min(1).max(200), agentId: z.string().min(1).max(200) }).strict(),
]);
const owedSchema = z.object({ parentNodeId: z.string(), agentId: z.string(), description: z.string(), name: z.string().optional(), nodeId: z.string() });
type Owed = z.infer<typeof owedSchema>;
type Runtime = { call<T = unknown>(method: string, input?: unknown): Promise<T> };
export type SubagentListReply = { subagents: SubagentRow[] };
/** `moved` is answered once the outcome is known: the new agent started (or did not) and the main agent was told (or not). */
export type SubagentMoveReply = { moved: boolean; notice?: string; nodeId?: string; title?: string; answer?: string };
export type OwnSubagent = { id: string; description: string; type?: string; name?: string; state: 'running' | 'may still be running' | 'finished'; at: string; background: boolean };
export interface SubagentHandoffOptions {
  /** The hook state of a session by its process session id. */
  background(sessionId: string): BackgroundState | undefined;
  launch(request: ResourceCreate, hosted: HostedLaunch): Promise<unknown>;
  /** Whether a queued message is being typed into the agent now. */
  sending?(nodeId: string): boolean;
  /** Adds an armed message to the agent's queue (QUEUE-01). */
  queue(nodeId: string, text: string): Promise<unknown>;
  /** Whether the installed Claude takes `--agent`. */
  takesAgentType(): Promise<boolean>;
  storage: PluginStorage;
  /** Settings → Agents → In the agent's view: whether subagents are offered, and whether agents may move their own. */
  features?: () => { subagents: boolean; agentsMoveSubagents: boolean };
  interrupts?: AgentInterrupts;
  claudeDirectory?: () => string; changed?: () => Promise<void>; now?: () => number; newId?: () => string; readyMs?: number; startMs?: number; submitDelayMs?: number; callMs?: number; moveMs?: number;
}

/**
 * `agent.subagents` (AGENT-HANDOFF-01), for the person's window, and `agent.subagents.own`, for an agent and its own
 * subagents: lists a Claude agent's subagents and moves one to the map as an agent of its own. The new agent is started
 * first, with a first prompt built from the subagent's transcript. When the person moves it, the main agent is told once
 * the new one has started: one foreground subagent is ended by Escape and the note typed as a coffee's prompt is;
 * otherwise the note waits in the main agent's queue, armed. An agent that moves its own is told in its tool's result.
 */
export class SubagentHandoff {
  private control: WorkspaceControl;
  private runtime: Runtime;
  private options: SubagentHandoffOptions;
  private interrupts: AgentInterrupts;
  private now: () => number;
  private newId: () => string;
  private moving = new Set<string>();
  /** Per native session: the project folder its transcript was found in. */
  private projects = new Map<string, string>();
  constructor(control: WorkspaceControl, runtime: Runtime, options: SubagentHandoffOptions) {
    this.control = control; this.runtime = runtime; this.options = options; this.interrupts = options.interrupts ?? new AgentInterrupts();
    this.now = options.now ?? Date.now; this.newId = options.newId ?? randomUUID;
  }
  /** The person's operation. */
  async run(nodeId: string, input: unknown, signal?: AbortSignal): Promise<SubagentListReply | SubagentMoveReply> {
    const operation = inputSchema.parse(input), on = this.features().subagents;
    if (operation.operation === 'list') return { subagents: on ? (await this.found(nodeId)).map(entry => entry.row) : [] };
    return on ? this.move(nodeId, operation.agentId, false, signal) : { moved: false, notice: SWITCHED_OFF };
  }
  /** An agent's operation, for its own item only: the bridge names it as both the node and the caller. */
  async runOwn(nodeId: string, input: unknown, signal?: AbortSignal): Promise<{ subagents: OwnSubagent[] } | SubagentMoveReply> {
    const operation = ownInputSchema.parse(input);
    if (operation.agentNodeId !== nodeId) throw new Error('An agent lists and moves only its own subagents.');
    if (!this.features().agentsMoveSubagents) throw new Error(AGENTS_SWITCHED_OFF);
    const state = await this.control.read(), resource = findById(state.resources, findById(state.nodes, nodeId)?.resourceId);
    if (typeof resource?.data.runsOn === 'string' && resource.data.runsOn) throw new Error(ON_BOX);
    if (!handoffParent(state, nodeId)) throw new Error(NOT_OFFERED);
    if (operation.operation === 'list') return { subagents: (await this.found(nodeId)).map(({ row, meta, background }) => ({ id: row.agentId, description: row.description, ...(subagentType(meta) ? { type: subagentType(meta) } : {}), ...(meta.name ? { name: meta.name } : {}),
      state: row.detail === 'may still be running' ? 'may still be running' : row.running ? 'running' : 'finished', at: new Date(row.at).toISOString(), background })) };
    const origin = resource?.data.handoff as { byAgent?: unknown } | undefined;
    if (origin?.byAgent === true) throw new Error(SECOND_GENERATION);
    const own = this.agentMoves(nodeId), all = this.options.storage.list(AGENT_MOVES_COLLECTION).flatMap(record => this.agentMoves(record.key)).sort((a, b) => a - b);
    if (own.length >= AGENT_MOVES_PER_HOUR) throw new Error(tooMany(own[0] + HOUR_MS));
    if (all.length >= WORKSPACE_AGENT_MOVES_PER_HOUR) throw new Error(tooManyHere(all[all.length - WORKSPACE_AGENT_MOVES_PER_HOUR] + HOUR_MS));
    // Counted in the same step as the check, before anything waits, so calls that arrive together cannot pass it; an
    // attempt that fails later still counts.
    this.options.storage.put(AGENT_MOVES_COLLECTION, nodeId, [...own, this.now()]);
    return this.move(nodeId, operation.agentId, true, signal);
  }
  /** An agent's launch attempts in the last hour, oldest first. */
  private agentMoves(nodeId: string) {
    const value = this.options.storage.get(AGENT_MOVES_COLLECTION, nodeId)?.value;
    return (Array.isArray(value) ? value.filter((at): at is number => typeof at === 'number') : []).filter(at => this.now() - at < HOUR_MS).sort((a, b) => a - b);
  }
  /** Delivers the notes a stopped service still owed, each once, through the queue as an armed message. */
  async recover() {
    const state = await this.control.read();
    for (const record of this.options.storage.list(OWED_NOTES_COLLECTION)) {
      const owed = owedSchema.safeParse(record.value);
      const created = owed.success ? findById(state.resources, findById(state.nodes, owed.data.nodeId)?.resourceId) : undefined;
      // A new agent that never started is taken off the map, and its parent is told nothing.
      if (owed.success && created && !created.data.nativeStartedAt) await this.removeFailed(owed.data.nodeId);
      else if (owed.success && created && findById(state.nodes, owed.data.parentNodeId)) {
        try { await this.options.queue(owed.data.parentNodeId, handoffNote(owed.data.description, owed.data.agentId, owed.data.name)); }
        catch (error) { process.stderr.write(`A moved subagent's note could not be queued: ${(error as Error).message}\n`); }
      }
      this.options.storage.delete(OWED_NOTES_COLLECTION, record.key);
    }
  }

  private features() { return this.options.features?.() ?? { subagents: true, agentsMoveSubagents: true }; }
  private directory() { return this.options.claudeDirectory?.() ?? claudeConfigDirectory(); }
  /** The session's subagents folder: once its transcript was found, only that project's folder is looked at. */
  private async folderOf(nativeSessionId: string) {
    let project = this.projects.get(nativeSessionId);
    if (!project) {
      const transcript = await findClaudeTranscript(nativeSessionId, this.directory());
      if (transcript) this.projects.set(nativeSessionId, project = dirname(transcript));
    }
    if (project) {
      const folder = join(project, nativeSessionId, 'subagents');
      return await stat(folder).then(found => found.isDirectory() ? folder : undefined, () => undefined);
    }
    return findSubagentFolder(nativeSessionId, this.directory());
  }
  /** The subagents that can be moved, teammates included, as rows, with their meta and whether each runs in the background. */
  private async found(nodeId: string): Promise<{ row: SubagentRow; meta: SubagentMeta; background: boolean }[]> {
    const parent = handoffParent(await this.control.read(), nodeId), folder = parent && await this.folderOf(parent.nativeSessionId);
    if (!parent || !folder) return [];
    const background = this.options.background(parent.sessionId), live = liveSubagents(background, this.now()), sessionEnded = await this.sessionEnded(parent.sessionId);
    const transcripts = (await listSubagentTranscripts(folder)).sort((a, b) => b.at - a.at), states = new Map<string, 'running' | 'unknown'>();
    for (const entry of transcripts) {
      const state = subagentState({ agentId: entry.agentId, state: background, now: this.now(), transcriptAt: entry.at, sessionEnded });
      if (state !== 'finished') states.set(entry.agentId, state);
    }
    const read = [...transcripts.filter(entry => states.has(entry.agentId)), ...transcripts.filter(entry => !states.has(entry.agentId)).slice(0, LISTED_FINISHED)];
    const metas = new Map<string, SubagentMeta>(), found = (await Promise.all(read.map(async entry => {
      const meta = await readSubagentMeta(folder, entry.agentId);
      if (meta) metas.set(entry.agentId, meta);
      return meta ? [{ ...entry, description: subagentTitle(meta, entry.agentId) }] : [];
    }))).flat();
    return subagentRows(found, states, this.now()).map(row => ({ row, meta: metas.get(row.agentId)!, background: live.background.has(row.agentId) || runsAsTeammate(live, row.agentId) || metas.get(row.agentId)?.requestShape === 'background' }));
  }

  private async move(nodeId: string, agentId: string, byAgent: boolean, request?: AbortSignal): Promise<SubagentMoveReply> {
    // The request's own abort, or the whole move's bound: whichever comes first ends every wait.
    const signal = AbortSignal.any([...(request ? [request] : []), AbortSignal.timeout(this.options.moveMs ?? HANDOFF_MOVE_MS)]);
    const state = await this.control.read(), parent = handoffParent(state, nodeId), node = findById(state.nodes, nodeId), parentData = findById(state.resources, node?.resourceId)?.data ?? {};
    if (!parent || !node) return { moved: false, notice: NOT_OFFERED };
    if (this.moving.has(nodeId)) return { moved: false, notice: BUSY };
    // The person's move may interrupt and type: it holds the agent against a coffee from first look to last key.
    if (!byAgent && this.interrupts.take(nodeId, 'handoff')) return { moved: false, notice: BEING_TOLD_NOTICE };
    this.moving.add(nodeId);
    try {
      const folder = SUBAGENT_ID.test(agentId) ? await this.folderOf(parent.nativeSessionId) : undefined;
      const background = this.options.background(parent.sessionId);
      const read = folder ? await readSubagent(folder, agentId) : 'missing';
      if (read === 'missing') return { moved: false, notice: NOT_ITS_OWN };
      if (read === 'unreadable') return { moved: false, notice: UNREADABLE };
      // Treated as running unless it is known to have finished: a careful prompt, and no Escape unless it is known foreground.
      const transcriptAt = await stat(read.transcriptPath).then(found => found.mtimeMs, () => undefined);
      const live = liveSubagents(background, this.now()), running = subagentState({ agentId, ...(read.meta.name ? { name: read.meta.name } : {}), state: background, now: this.now(),
        ...(transcriptAt === undefined ? {} : { transcriptAt }), sessionEnded: await this.sessionEnded(parent.sessionId) }) !== 'finished';
      let mode: 'interrupt' | 'type' | 'queue' | 'none' = 'none';
      const notices: string[] = [];
      if (!byAgent) {
        const sight = await this.sight(parent.sessionId, signal), condition = agentCondition({ session: sight, onBox: false, goalActive: false });
        if (condition === 'asking' || node.attention === 'input') return { moved: false, notice: ASKING };
        if (condition === 'stopped') return { moved: false, notice: UNREACHABLE };
        const foreground = live.foreground.has(agentId) && read.meta.requestShape !== 'background';
        const turnWorks = sight?.turn ? sight.turn.signal === 'working' : node.activity === 'working';
        // A main agent with no turn running is typed the note at once; one in a turn is interrupted or told through its queue.
        mode = foreground && turnWorks && live.foreground.size === 1 ? 'interrupt' : condition !== 'starting' && atRest(sight) ? 'type' : 'queue';
        if (foreground && turnWorks && live.foreground.size > 1) notices.push(SIBLINGS);
        const typed = mode === 'interrupt' ? typedDuringTurn(sight) : undefined;
        if (typed !== undefined && Math.abs(this.now() - typed) < COFFEE_TYPED_QUIET_MS) return { moved: false, notice: TYPED };
      }
      // A teammate's agent type is its name: the type it was spawned as is what it runs as, and a name never goes to --agent.
      const type = subagentType(read.meta), agentType = await this.options.takesAgentType().catch(() => false) ? launchableAgentType(type) : undefined;
      if (toolLimitsLost(read.meta, agentType)) { if (byAgent) throw new Error(LIMITS_REFUSED); notices.push(LIMITS_NOT_CARRIED); }
      // Never looser than the parent: its mode as its last hook reported it, or as it was launched.
      // Never looser than the subagent itself ran either.
      const parentMode = background?.permissionMode ?? parentPermissionMode(parentData);
      const permissionMode = parentMode ? stricterPermissionMode(parentMode, read.meta.permissionMode) : isPermissionMode(read.meta.permissionMode) ? read.meta.permissionMode : undefined;
      const hosted: HostedLaunch = { prompt: handoffPrompt({ agentId, meta: read.meta, transcript: read.transcript, transcriptPath: read.transcriptPath, running, partial: read.partial, role: !agentType, boundary: randomBytes(6).toString('hex') }),
        data: { handoff: { fromNodeId: nodeId, agentId, ...(byAgent ? { byAgent: true } : {}) } }, ...(agentType ? { agentType } : {}), ...(permissionMode ? { permissionMode } : {}) };
      if (signal?.aborted) return { moved: false, notice: STOPPED_BEFORE };
      const title = subagentTitle(read.meta, agentId).slice(0, 200), cwd = await this.workingFolder(read.meta.worktreePath, parent.cwd);
      let request: ResourceCreate | undefined;
      try { request = await this.launch(() => this.request(parent, title, cwd, read.meta.model, byAgent), hosted); }
      catch (error) { await this.removeFailed((error as { request?: ResourceCreate }).request?.nodeId); return { moved: false, notice: notStarted((error as Error).message) }; }
      // The new conversation's marks, kept apart from its item so an item added for it later gets them too.
      const created = findById((await this.control.read()).resources, findById((await this.control.read()).nodes, request.nodeId)?.resourceId)?.data;
      this.options.storage.put(MOVED_AGENTS_COLLECTION, request.requestId, { handoff: hosted.data.handoff!, ...(hosted.agentType ? { agentType: hosted.agentType } : {}),
        ...(typeof created?.startedPermissionMode === 'string' ? { startedPermissionMode: created.startedPermissionMode } : {}) });
      const description = read.meta.description ?? title, owed: Owed = { parentNodeId: nodeId, agentId, description, ...(read.meta.name ? { name: read.meta.name } : {}), nodeId: request.nodeId }, note = handoffNote(description, agentId, read.meta.name);
      // Owed until it is typed or queued; a restart in the instant between the two can give it twice.
      if (mode !== 'none') this.options.storage.put(OWED_NOTES_COLLECTION, request.nodeId, owed);
      const done = (reply: SubagentMoveReply) => { this.options.storage.delete(OWED_NOTES_COLLECTION, request!.nodeId); return reply; };
      try {
        if (!await this.started(request, signal)) {
          await this.removeFailed(request.nodeId); await this.options.changed?.();
          return done({ moved: false, notice: notStarted('it ended before it started') });
        }
        if (mode !== 'none') {
          try { await this.tell(parent, agentId, note, mode, signal); }
          catch (error) { if (aborted(error)) throw error; notices.push(notTold((error as Error).message)); }
        }
      } catch (error) {
        if (!aborted(error)) throw error;
        if (mode !== 'none') await this.options.queue(nodeId, note).catch(() => undefined);
        notices.push(STOPPED_WAITING);
      }
      await this.options.changed?.();
      return done({ moved: true, nodeId: request.nodeId, title, ...(notices.length ? { notice: notices.join(' ') } : {}), ...(byAgent ? { answer: handoffAnswer(description, agentId, title, request.nodeId) } : {}) });
    } finally { this.moving.delete(nodeId); if (!byAgent) this.interrupts.release(nodeId, 'handoff'); }
  }
  /** The subagent's worktree while it is still there, otherwise the parent's folder. */
  private async workingFolder(worktree: string | undefined, fallback: string) {
    if (!worktree) return fallback;
    return await stat(worktree).then(found => found.isDirectory(), () => false) ? worktree : fallback;
  }
  private async request(parent: HandoffParent, title: string, cwd: string, model: string | undefined, byAgent: boolean): Promise<ResourceCreate> {
    const own = model && model !== 'inherit' ? model : parent.model;
    return { requestId: this.newId(), nodeId: this.newId(), resourceId: this.newId(), expectedRevision: (await this.control.read()).revision, pluginId: 'agent.session', title,
      ...(parent.projectId ? { projectId: parent.projectId } : {}), position: { x: parent.position.x + BESIDE_X, y: parent.position.y }, ...(byAgent ? { placedBy: parent.nodeId } : {}),
      connection: { id: this.newId(), otherId: parent.nodeId, kind: 'context', sourceIsNew: false }, data: { provider: 'claude', cwd, ...(own ? { model: own } : {}) } };
  }
  /** A launch that lost a race with another map change is tried again on the newer map, under new ids: a launch id is
   * bound to the request it was first prepared for. Resolves with the request that started; a failure carries its request. */
  private async launch(build: () => Promise<ResourceCreate>, hosted: HostedLaunch) {
    for (let attempt = 0; ; attempt++) {
      const request = await build();
      try { await this.options.launch(request, hosted); return request; }
      catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT' || attempt >= 2) throw Object.assign(error as Error, { request }); }
    }
  }
  /** The item a launch that did not start left on the map, and its link, are removed. */
  private async removeFailed(nodeId: string | undefined) {
    if (!nodeId || !findById((await this.control.read()).nodes, nodeId)) return;
    await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'subagent-handoff' }, commands: [{ type: 'node.archive', id: nodeId }, { type: 'node.delete', id: nodeId }] })
      .catch(error => { process.stderr.write(`A new agent that did not start could not be removed: ${(error as Error).message}\n`); });
  }
  /** What may be done to the main agent now: Escape only while that subagent is still its one foreground subagent, its turn
   * works, and the person did not type during the turn; otherwise the note goes through the queue. */
  private async mayInterrupt(parent: HandoffParent, agentId: string, signal?: AbortSignal) {
    const live = liveSubagents(this.options.background(parent.sessionId), this.now()), sight = await this.sight(parent.sessionId, signal);
    return live.foreground.has(agentId) && live.foreground.size === 1 && turnCondition(sight, false) === 'working' && typedDuringTurn(sight) === undefined;
  }
  /** Tells the main agent. Interrupting: checked again right before the Escape, then typed once it is back at its prompt
   * (bounded); seen asking, starting or stopped, or typed to after the Escape, it gets the note through its queue instead. */
  private async tell(parent: HandoffParent, agentId: string, note: string, mode: 'interrupt' | 'type' | 'queue', signal?: AbortSignal) {
    if (mode === 'type') { if (await this.mayType(parent, signal)) await this.type(parent, note, signal); else await this.options.queue(parent.nodeId, note); return; }
    if (mode === 'queue' || !await this.mayInterrupt(parent, agentId, signal)) { await this.options.queue(parent.nodeId, note); return; }
    try { await this.call('sessions.input', { sessionId: parent.sessionId, data: ESCAPE }, signal); }
    catch (error) { if (aborted(error)) throw error; await this.options.queue(parent.nodeId, note); return; }
    const escaped = this.now(), deadline = escaped + (this.options.readyMs ?? HURRY_READY_MS);
    for (;;) {
      const sight = await this.sight(parent.sessionId, signal), condition = turnCondition(sight, false), typed = sight?.personInputAt;
      if (NOT_TYPED_TO.has(condition) || (typed !== undefined && typed >= escaped)) { await this.options.queue(parent.nodeId, note); return; }
      if (condition === 'idle' || this.now() >= deadline) break;
      await delay(POLL_MS, undefined, { signal });
    }
    await this.type(parent, note, signal);
  }
  /** Typing into an agent at rest, checked just before: still the item's session, still at rest and not asking, the person
   * not typing in the last quiet window, and no queued message being typed. */
  private async mayType(parent: HandoffParent, signal?: AbortSignal) {
    const state = await this.control.read(), resource = findById(state.resources, findById(state.nodes, parent.nodeId)?.resourceId), sight = await this.sight(parent.sessionId, signal);
    const typed = sight?.personInputAt;
    return resource?.data.sessionId === parent.sessionId && sight?.state === 'running' && !sight.stopRequestedAt && atRest(sight)
      && !(typed !== undefined && Math.abs(this.now() - typed) < TYPED_QUIET_MS) && !this.options.sending?.(parent.nodeId);
  }
  /** The note and Enter, as a queued message is typed. */
  private async type(parent: HandoffParent, note: string, signal?: AbortSignal) {
    for (const data of messageInput(note)) await this.call('sessions.input', { sessionId: parent.sessionId, data }, signal);
    await delay(this.options.submitDelayMs ?? SUBMIT_DELAY_MS, undefined, { signal });
    await this.call('sessions.input', { sessionId: parent.sessionId, data: '\r' }, signal);
  }
  /** One call to the sessions runtime, given up after `callMs` or when the request is aborted. */
  private call<T>(method: string, input: unknown, signal?: AbortSignal): Promise<T> {
    const limit = this.options.callMs ?? HANDOFF_CALL_MS;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(LATE)), limit);
      const stop = () => { clearTimeout(timer); reject(Object.assign(new Error(STOPPED_BEFORE), { name: 'AbortError' })); };
      if (signal?.aborted) { stop(); return; }
      signal?.addEventListener('abort', stop, { once: true });
      this.runtime.call<T>(method, input).then(resolve, reject).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', stop); });
    });
  }
  /** Whether the new agent started: its SessionStart was seen, or it still runs when the wait is over. False once it ended. */
  private async started(request: ResourceCreate, signal?: AbortSignal) {
    const deadline = Date.now() + (this.options.startMs ?? HANDOFF_START_MS);
    for (;;) {
      const state = await this.control.read(), resource = findById(state.resources, findById(state.nodes, request.nodeId)?.resourceId);
      if (resource?.data.sessionId === request.requestId && resource.data.nativeStartedAt) return true;
      const session = await this.call<SessionSnapshot>('sessions.read', { sessionId: request.requestId, after: Number.MAX_SAFE_INTEGER }, signal)
        .then(read => read.session, error => { if (aborted(error)) throw error; return undefined; });
      if (session && ['exited', 'failed', 'lost'].includes(session.state)) return false;
      if (Date.now() >= deadline) return Boolean(session && ['running', 'starting'].includes(session.state));
      await delay(POLL_MS, undefined, { signal });
    }
  }
  /** Whether the parent's own session is known to have ended: then none of its subagents still runs. */
  private async sessionEnded(sessionId: string) {
    const session = await this.sight(sessionId).catch(() => undefined);
    return Boolean(session && ['exited', 'failed', 'lost'].includes(session.state));
  }
  private async sight(sessionId: string, signal?: AbortSignal): Promise<SessionSight | undefined> {
    try { return (await this.call<SessionSnapshot>('sessions.read', { sessionId, after: Number.MAX_SAFE_INTEGER }, signal)).session; }
    catch (error) { if (aborted(error)) throw error; return undefined; }
  }
}
