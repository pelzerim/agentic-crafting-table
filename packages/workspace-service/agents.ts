import { creationConnections, requestConnections } from '../core/resource-creation.ts';
import { PERMISSION_MODES } from '../core/claude-settings.ts';
import { randomUUID } from 'node:crypto';
import { agentLastLine } from '../core/last-line.ts';
import { redactSecrets } from '../session-runtime/activity-summary.ts';
import { completionAttention, goalMetSince } from '../core/completion-attention.ts';
import * as z from 'zod/v4';
import type { ResourceCreate } from '../core/resource-creation.ts';
import type { WorkspaceControl, WorkspaceCommand } from '../core/control.ts';
import type { RuntimeOptions } from '../session-runtime/client.ts';
import type { ConversationSwitch, SessionSnapshot } from '../session-runtime/protocol.ts';
import { canonical } from '../core/control.ts';
import { EFFORT } from '../session-runtime/protocol.ts';
import { readAgentPlan } from '../session-runtime/agent-plan.ts';
import type { HostedLaunch, MovedMarks } from '../session-runtime/agent-plan.ts';
import { agentProvider } from './agent-providers.ts';
import { enabledAgentProviders } from '../core/settings.ts';
import { codexGuide } from '../session-runtime/codex-launch.ts';
import type { SessionCoordinator } from './sessions.ts';
import type { AgentContextCoordinator } from './agent-context.ts';
import type { SqliteStore } from './sqlite-store.ts';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { skillListSchema, skillRunSchema } from '../core/skills.ts';
import { isArchived, isBelow } from '../../src/graph/archive.ts';
import { agentReadiness, isPermissionPrompt } from './rollout-validation.ts';
import { AGENT_WAIT_MAX_MINUTES, BACKGROUND_STALE_MS, backgroundSummary, outstanding, releaseDue, teammateKey, turnEndOf, waitRefusal } from './agent-background.ts';
import { ATTENTION_NOTE_LENGTH, ATTENTION_NOTE_UNITS, plainLine, visibleCharacters } from '../../src/graph/attention.ts';
import { agentScene, sceneChanges } from './agent-scene.ts';
import type { BackgroundState, BackgroundTask, TurnEnd } from './agent-background.ts';
import { attachPublishedArtifact } from './agent-artifacts.ts';
import { applyAtHead } from './apply-at-head.ts';
import { pendingName } from './agent-names.ts';
import { parseClaudeArtifactUrl } from '../../src/resource-plugins/items/claude-artifact/url.ts';
import { findById } from '../../src/graph/lookup.ts';
import { BOX_AGENT_EXECUTABLES } from '../remote-boxes/install.ts';
import type { AgentCapability } from '../session-runtime/agent-plan.ts';
import type { BoxPlacements } from './box-placements.ts';
import type { WorkspaceState } from '../core/control.ts';

/** The box an item's agent runs on, from its data; undefined for this computer. */
const boxOf = (data: Record<string, unknown> | undefined) => typeof data?.runsOn === 'string' && data.runsOn ? data.runsOn : undefined;
/** What launches the provider's CLI: found on this computer, or the one the base script installed on a box (BOX-RUNTIME-02). */
async function capabilityFor(provider: unknown, runsOn: string | undefined): Promise<AgentCapability> {
  if (!runsOn) return agentProvider(provider).probe();
  if ((provider ?? 'claude') !== 'claude') throw new Error(`${agentProvider(provider).name} does not run on a box yet. Use Claude there.`);
  return BOX_AGENT_EXECUTABLES.claude;
}

/** Hooks that say something about the session without being a step of its turn: they are recorded and never change the item's status. */
const NOTED = ['SubagentStart', 'PreCompact', 'PostCompact', 'PostToolUseFailure', 'PermissionDenied', 'TaskCreated', 'TaskCompleted', 'PostModelSwitch'] as const;
export const hookSchema = z.object({ nodeId: z.string().min(1).max(200), processSessionId: z.string().uuid(), nativeSessionId: z.string().uuid(),
  switched: z.object({ kind: z.enum(['new', 'fork', 'resume']), nativeSessionId: z.string().uuid() }).optional(), endReason: z.string().max(200).optional(),
  observedAt: z.number().int().positive(), event: z.enum(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'SessionEnd', 'SubagentStop', 'SubagentToolUse', 'SubagentToolStart', 'TeammateIdle', ...NOTED]),
  lastMessage: z.string().max(2000).optional(), taskId: z.string().min(1).max(200).optional(), model: z.string().min(1).max(200).optional(), previousModel: z.string().min(1).max(200).optional(), effort: z.string().regex(EFFORT).optional(), interrupt: z.boolean().optional(), worktree: z.boolean().optional(),
  notificationType: z.string().max(100).optional(), toolName: z.string().max(500).optional(), recipient: z.string().min(1).max(64).optional(), agentId: z.string().min(1).max(200).optional(), teammate: z.string().min(1).max(200).optional(),
  backgroundTasks: z.array(z.object({ id: z.string().min(1).max(200), type: z.string().max(100), status: z.string().max(100).optional(), name: z.string().min(1).max(64).optional() })).max(100).optional(),
  launched: z.object({ id: z.string().min(1).max(200), kind: z.enum(['subagent', 'shell', 'monitor']) }).optional(), permissionMode: z.enum(PERMISSION_MODES).optional(),
  promptedBy: z.enum(['person', 'background']).optional(),
  promptSource: z.string().max(40).optional(),
  artifact: z.object({ url: z.string().max(2048).refine(url => Boolean(parseClaudeArtifactUrl(url)), 'Not a claude.ai artifact URL'), title: z.string().trim().min(1).max(200).optional() }).optional(),
});
type HookEvent = z.infer<typeof hookSchema>;
/** Main-thread tools that give a waiting teammate work; a newly launched one shows up as a new task instead. */
const TEAM_TOOLS = ['SendMessage'];
type Observations = Pick<SqliteStore, 'observeAgent' | 'readSettings' | 'agentObservation' | 'agentBackground' | 'observeBackground' | 'clearBackground'>;

/** What first-party services use to start a session on a prompt they built: Claude unless the request names another provider. */
export interface HostedAgents {
  /** Rejects with the reason the provider, Claude by default, cannot be started here. */
  ready(provider?: string): Promise<unknown>;
  launch(request: ResourceCreate, hosted: HostedLaunch): Promise<unknown>;
  /** Shows an agent the person placed on a box before its box is ready, and launches it later as the same item. */
  place?(request: ResourceCreate): Promise<void>;
  launchPlaced?(request: ResourceCreate): Promise<unknown>;
  /** Starts an item's ended conversation again, as the person's Resume does; a running one is left as it is. */
  resume?(nodeId: string): Promise<unknown>;
  /** Where a launch without a project folder starts. */
  fallbackDirectory(): string;
}
/** A value as one word of the service log, whatever a hook caller sent. */
const logWord = (value: string) => value.replace(/[^\w.-]/g, '_').slice(0, 40);
/** One line per turn end, without the prompt: the item, the `source` its prompt hook carried, whether a prompt hook started the
 * turn, who the rule took to start it and what the turn end became. Grep `agent-turn-end` to read what Claude Code sends. */
export const turnEndLine = (nodeId: string, state: BackgroundState | undefined, decided: string) =>
  `agent-turn-end item=${logWord(nodeId)} source=${logWord(state?.turnPromptSource ?? 'none')} prompt-hook=${state?.turnPromptSource === undefined ? 'no' : 'yes'} started-by=${state?.turnStartedBy ?? 'person'} decided=${decided}`;
export class AgentCoordinator {
  private directory: string;
  private options: RuntimeOptions;
  private control: WorkspaceControl;
  private sessions: SessionCoordinator;
  private context: AgentContextCoordinator;
  private changed: () => Promise<void>;
  private observations: Observations;
  /** The service's record of a moved subagent's conversation (AGENT-HANDOFF-01), by native session id: applied to any item
   * that starts or resumes that conversation, whoever added the item. */
  movedAgent: (nativeSessionId: string) => MovedMarks | undefined = () => undefined;
  private quietTimer?: ReturnType<typeof setInterval>; private settling?: Promise<void>;
  private resuming = new Map<string, Promise<SessionSnapshot>>();
  private skillRuns = new Map<string, { source: string; promise: Promise<SessionSnapshot> }>();
  /** Processes that have left their item's conversation, and those whose switch is being followed. */
  private moved = new Set<string>(); private switching = new Set<string>();
  /** Processes that quit on a Ctrl+C, each resumed once. */
  private quitOnCtrlC = new Set<string>();
  /** Told when a person's session view should follow a switch from one item to another. */
  onSwitched?: (fromNodeId: string, toNodeId: string) => void;
  /** Where the person placed agent items on boxes; without it no agent launches on a box. */
  placements?: BoxPlacements;
  /** Refuses a launch on a box the person did not choose for this item (BOX-RUNTIME-02). */
  private checkBox(state: WorkspaceState, nodeId: string, data: Record<string, unknown>) {
    if (!boxOf(data)) return;
    if (!this.placements) throw new Error('Agents cannot run on a box here.');
    this.placements.check(state, nodeId, data);
  }
  /** Where the one diagnostic line per turn end goes (AGENT-07f): the service log, beside its other hook bookkeeping. */
  diagnostic: (line: string) => void = line => { process.stderr.write(`${line}\n`); };
  constructor(directory: string, options: RuntimeOptions, control: WorkspaceControl, sessions: SessionCoordinator, context: AgentContextCoordinator, changed: () => Promise<void>, observations: Observations) {
    this.directory = directory; this.options = options; this.control = control; this.sessions = sessions; this.context = context; this.changed = changed;
    this.observations = observations;
    sessions.onConversationSwitch = (nodeId, sessionId, switched) => { this.moved.add(sessionId); void this.followSwitch(nodeId, sessionId, switched); };
    // One Ctrl+C too many must not end the item's conversation. An item with nothing said yet has none to resume and stays ended.
    sessions.onCtrlCQuit = (nodeId, sessionId) => {
      if (this.quitOnCtrlC.has(sessionId)) return;
      this.quitOnCtrlC.add(sessionId);
      // Only Claude Code and Codex quit on a second Ctrl+C; another CLI that exits then was asked to.
      void (async () => {
        const state = await this.control.read(), provider = findById(state.resources, findById(state.nodes, nodeId)?.resourceId)?.data.provider;
        if (provider === 'claude' || provider === 'codex') await this.resume(nodeId, randomUUID());
      })().catch(() => {});
    };
  }
  start() { this.quietTimer ??= setInterval(() => { this.settling ??= this.settleQuiet().catch(() => {}).finally(() => { this.settling = undefined; }); }, 5_000); this.quietTimer.unref?.(); }
  async pause() { clearInterval(this.quietTimer); this.quietTimer = undefined; await this.settling; }
  /** An interrupted Claude turn sends no Stop hook, so its item would stay working.
   * Once the terminal has been quiet long enough to count as ready, show it idle.
   * A permission prompt the person answered in the terminal, with no hook after
   * it, is repaired the same way; readiness requires that answer. */
  async settleQuiet(now = Date.now) {
    const state = await this.control.read(), commands: WorkspaceCommand[] = [], marks: [string, { turnEnd?: TurnEnd; released?: 'finished' | 'still-waiting' }][] = [];
    for (const node of state.nodes) {
      const session = node.activity === 'working' || node.beside || node.pose ? findById(state.resources, node.resourceId) : undefined;
      // A window that ran out (a quiet helper, a command's hold) changes the scene without any hook; the update below replaces it
      // when the item settles too. Only a session this service has heard from, or a node it has already written, is its to settle.
      if (session?.data.provider === 'claude' && typeof session.data.sessionId === 'string') {
        const background = this.observations.agentBackground(session.data.sessionId);
        const scene = background || node.pose || node.beside || node.helpers ? sceneChanges(node, agentScene(node, background, now(), { ended: node.pose === 'ended' }), now()) : undefined;
        if (scene) commands.push({ type: 'node.update', id: node.id, ...scene });
      }
      const prompted = node.attention === 'input' && node.attentionNote === 'Agent needs permission';
      const resource = findById(state.resources, node.resourceId);
      if (resource?.data.provider !== 'claude' || typeof resource.data.sessionId !== 'string') continue;
      const sessionId = resource.data.sessionId, stated = this.observations.agentBackground(sessionId);
      // A held or due finish is raised by the clock alone (AGENT-07f): no hook comes when nothing happens. A process that is gone
      // (lost, exited) or an archived item is never released: its wait ends with it.
      const waits = stated?.wait !== undefined || stated?.sincePersonPrompt?.finishDueFrom !== undefined || stated?.sincePersonPrompt?.withheldFrom !== undefined;
      if (node.archivedAt || node.pose === 'ended') {
        if (waits) this.observations.observeBackground(sessionId, { observedAt: now(), endWait: true });
        if (node.archivedAt) continue;
      }
      // The hold's own stored state decides, not what another path last wrote to the item; work still outstanding keeps it.
      const held = Boolean(stated?.turnEnded && stated.wait?.heldAt !== undefined);
      const release = stated && node.pose !== 'ended' && !outstanding(stated, now()).length && !prompted && node.attention !== 'input' && node.attention !== 'error' ? releaseDue(stated, now()) : undefined;
      if (release && stated) {
        const from = stated.wait?.heldAt ?? stated.sincePersonPrompt?.withheldFrom ?? stated.sincePersonPrompt?.finishDueFrom;
        const eventId = `claude:${sessionId}:${from}:${release}`;
        // A wait that outlived what the agent said needs a look: My turn, neutral, in the completion source the next finish replaces.
        commands.push({ type: 'node.update', id: node.id, ...this.settled([]) }, ...release === 'finished' ? completionAttention(node, eventId, 'Agent finished')
          : node.attentionEvents?.completion === eventId ? [] : [{ type: 'attention.set' as const, id: node.id, source: 'completion', reason: 'review' as const, note: `Still waiting: ${stated.wait!.sentence}`, outcome: 'neutral' as const, eventId }]);
        marks.push([sessionId, { released: release }]);
        continue;
      }
      if (held && !prompted) continue;
      if (!prompted && (node.activity !== 'working' || node.attention === 'input')) continue;
      const waiting = this.waitingInBackground(sessionId, now());
      if (prompted ? !isPermissionPrompt(this.observations.agentObservation(sessionId)?.event) : waiting.length) continue;
      const background = prompted ? undefined : this.observations.agentBackground(sessionId);
      if (background?.turnEnded && !background.waking && background.tasks.length) {
        const ended = this.turnEnd(node, sessionId, background, now());
        commands.push(...ended.commands);
        if (ended.mark) marks.push([sessionId, { turnEnd: ended.mark }]);
        continue;
      }
      const readiness = await agentReadiness(this.sessions, state, { nodeId: node.id, sessionId }, sessionId => this.observations.agentObservation(sessionId), now);
      if (readiness !== 'idle') continue;
      commands.push({ type: 'node.update', id: node.id, ...(prompted ? this.settled(waiting) : { activity: 'idle', summary: 'Ready for your next prompt' }) });
    }
    if (!commands.length) return;
    try {
      await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'agent-quiet' }, commands });
      for (const [sessionId, mark] of marks) this.observations.observeBackground(sessionId, { observedAt: now(), ...mark });
      await this.changed();
    } catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
  }
  /** A turn end that nothing else keeps working (AGENT-07f): held on the agent's stated wait, withheld because a finish was already raised, due later, or finished. `mark`
   * is recorded once the commands are applied; a hold already recorded is not recorded again. */
  private turnEnd(node: WorkspaceState['nodes'][number], sessionId: string, background: BackgroundState, at: number): { commands: WorkspaceCommand[]; mark?: TurnEnd } {
    const ended = turnEndOf(background);
    if (ended === 'held') {
      const summary = `Waiting: ${background.wait!.sentence}`;
      return { commands: node.activity === 'working' && node.attention === 'none' && node.summary === summary ? [] : [{ type: 'node.update', id: node.id, activity: 'working', attention: 'none', summary }],
        ...(background.wait!.heldAt === undefined ? { mark: ended } : {}) };
    }
    return { commands: [{ type: 'node.update', id: node.id, ...this.settled([]) }, ...(ended === 'finished' ? completionAttention(node, `claude:${sessionId}:${background.observedAt}`, 'Agent finished') : [])], mark: ended };
  }
  /** The agent states what it waits for in this turn (AGENT-07f): at its turn end the item stays working on that sentence while a
   * background shell or watcher of its session runs. Refused without one. */
  async backgroundWait(nodeId: string, input: unknown, now = Date.now()) {
    const args = z.object({ agentNodeId: z.string().min(1).max(200), sentence: z.string().max(500), minutes: z.number() }).strict().parse(input);
    if (args.agentNodeId !== nodeId) throw new Error('An agent states only its own wait.');
    if (!Number.isInteger(args.minutes) || args.minutes < 1 || args.minutes > AGENT_WAIT_MAX_MINUTES) throw new Error(`Say how many minutes you expect to wait, a whole number from 1 to ${AGENT_WAIT_MAX_MINUTES}.`);
    const sentence = plainLine(args.sentence), length = visibleCharacters(sentence).length;
    if (!sentence) throw new Error('Say in a few words what you wait for.');
    if (length > ATTENTION_NOTE_LENGTH) throw new Error(`Keep the sentence to ${ATTENTION_NOTE_LENGTH} characters; this one has ${length}.`);
    if (sentence.length > ATTENTION_NOTE_UNITS) throw new Error(`The sentence is too long: keep it to ${ATTENTION_NOTE_LENGTH} plain characters.`);
    const state = await this.control.read(), resource = findById(state.resources, findById(state.nodes, nodeId)?.resourceId);
    if (resource?.data.provider !== 'claude' || typeof resource.data.sessionId !== 'string') throw new Error('Only a Claude agent reports its background shells and watchers, so only Claude can wait this way.');
    const refusal = waitRefusal(this.observations.agentBackground(resource.data.sessionId), now);
    if (refusal) throw new Error(refusal);
    this.observations.observeBackground(resource.data.sessionId, { observedAt: now, turnEnded: false, wait: { sentence, minutes: args.minutes } });
    return { waiting: sentence, minutes: args.minutes };
  }
  async savedSessions(query: string, offset: number, provider = 'claude', cursor?: string) { return agentProvider(provider).discover(await this.control.read(), query, offset, cursor); }
  async models(provider: unknown) { return agentProvider(provider).models(); }
  async injectContext(nodeId: string, input: unknown) {
    const args = z.object({ operation: z.enum(['queue', 'status']), sessionId: z.string().min(1), requestId: z.string().uuid().optional() }).strict().parse(input);
    const state = await this.control.read(), node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
    const unavailable = (message: string) => {
      if (args.operation === 'queue') throw new Error(message);
      return { state: 'unavailable' as const, message };
    };
    if (resource?.data.provider === 'codex') return this.injectCodexContext(nodeId, args, resource, unavailable);
    if (!resource || resource.data.provider !== 'claude') return unavailable('Adding context to a running session is available for Claude and Codex.');
    if (resource.data.sessionId !== args.sessionId) return unavailable('This session has changed. Reopen the item and try again.');
    if (typeof resource.data.launchDirectory !== 'string' || !resource.data.nativeSessionId) return unavailable('Resume this conversation through the table to connect its workbench hooks.');
    const current = await this.sessions.runtime.call<SessionSnapshot>('sessions.read', { sessionId: args.sessionId, after: Number.MAX_SAFE_INTEGER });
    if (current.session.state !== 'running' || current.session.stopRequestedAt || current.session.readOnly) return unavailable('Resume the session before adding workbench context.');
    // Revalidate after the runtime read; a concurrent resume must not bind this
    // request to a replacement process or another native conversation.
    const fresh = (await this.control.read()).resources.find(candidate => candidate.id === resource.id);
    if (fresh?.data.sessionId !== args.sessionId || fresh.data.nativeSessionId !== resource.data.nativeSessionId || fresh.data.provider !== 'claude') return unavailable('This session has changed. Reopen the item and try again.');
    if (args.operation === 'status') return this.context.guideStatus(nodeId, args.sessionId);
    return this.context.queueGuide(nodeId, args.sessionId, z.string().uuid().parse(args.requestId));
  }
  /** Codex takes the guide into the conversation at once, as at launch: developer context and reference data, with no model turn. */
  private async injectCodexContext(nodeId: string, args: { operation: 'queue' | 'status'; sessionId: string }, resource: { id: string; data: Record<string, unknown> }, unavailable: (message: string) => { state: 'unavailable'; message: string }) {
    if (resource.data.sessionId !== args.sessionId) return unavailable('This session has changed. Reopen the item and try again.');
    if (typeof resource.data.nativeSessionId !== 'string') return unavailable('Resume this conversation through the table to connect it.');
    const current = await this.sessions.runtime.call<SessionSnapshot>('sessions.read', { sessionId: args.sessionId, after: Number.MAX_SAFE_INTEGER });
    if (current.session.state !== 'running' || current.session.stopRequestedAt || current.session.readOnly || !current.session.native) return unavailable('Resume the session before adding workbench context.');
    if (args.operation === 'status') return { state: 'none' as const, message: 'Adds the workbench guide and current project context to this conversation now, without starting a turn. Codex’s own instructions stay intact.' };
    const state = await this.control.read(), node = findById(state.nodes, nodeId);
    const project = state.nodes.find(candidate => candidate.id === node?.projectId && !candidate.resourceId);
    const guide = codexGuide(project && { id: project.id, title: project.title, summary: project.summary }, { agentNodeId: nodeId, workspaceId: String(resource.data.workspaceId) });
    await this.sessions.runtime.call('sessions.inject', { sessionId: args.sessionId, instructions: guide.systemPrompt, context: guide.referenceContext });
    return { state: 'acknowledged' as const, message: 'Added to the conversation. Codex reads it with your next prompt.' };
  }
  private async skillDirectory(projectId: string, requested?: string) {
    const state = await this.control.read(), project = state.nodes.find(node => node.id === projectId && !node.resourceId && !node.projectId);
    if (!project || isArchived(project, state.nodes)) throw new Error('Choose an available project for this skill');
    const cwd = requested || project.workingDirectory || this.sessions.fallbackDirectory();
    try { if (cwd && isAbsolute(cwd) && statSync(cwd).isDirectory()) return realpathSync(cwd); } catch { /* Present a useful directory error below. */ }
    throw new Error('Select an existing working directory for this skill or its project');
  }
  async skills(input: unknown) {
    const request = skillListSchema.parse(input), cwd = await this.skillDirectory(request.projectId, request.cwd);
    return agentProvider(request.provider).skills(cwd);
  }
  async runSkill(projectId: string, input: unknown) {
    const args = skillRunSchema.parse(input);
    const original: ResourceCreate = { requestId: args.requestId, nodeId: args.nodeId, resourceId: args.resourceId, expectedRevision: args.expectedRevision, projectId,
      pluginId: 'agent.session', title: 'Skill run', position: args.position, ...(args.connection ? { connection: args.connection } : {}), data: { provider: args.provider, model: args.model, skillId: args.skillId, arguments: args.arguments, ...(args.cwd ? { cwd: args.cwd } : {}) } };
    const source = canonical({ request: original }), active = this.skillRuns.get(args.requestId);
    if (active) { if (active.source !== source) throw new Error('Skill launch ID was reused with different input'); return active.promise; }
    const promise = (async () => {
      const saved = readAgentPlan(this.directory, args.requestId);
      if (saved) {
        if (canonical(saved.source) !== source) throw new Error('Skill launch ID was reused with different input');
        return this.sessions.launchPrepared(saved);
      }
      const provider = agentProvider(args.provider), cwd = await this.skillDirectory(projectId, args.cwd), catalog = await provider.skills(cwd);
      const selected = catalog.skills.find(skill => skill.id === args.skillId);
      if (!selected) throw new Error('This skill is no longer available in this folder. Refresh the skill list.');
      if (selected.unavailable) throw new Error(selected.unavailable);
      const capability = await provider.probe(), state = await this.control.read();
      return this.sessions.launchPrepared(provider.prepare({ request: { ...original, title: selected.name, data: { ...original.data, cwd } }, originRequest: original,
        state, directory: this.directory, runtime: this.options, capability,
        skill: { id: selected.id, name: selected.name, prompt: provider.skillPrompt(selected, args.arguments) },
      }, this.observations.readSettings().value));
    })().finally(() => this.skillRuns.delete(args.requestId));
    this.skillRuns.set(args.requestId, { source, promise }); return promise;
  }
  /** A start from the form, MCP or another first-party service: a provider turned off in Settings is refused (AGENT-01b).
   * Resuming an item already on the table is not a start, and a conversation the CLI moved to follows it (AGENT-04a). */
  async startAgent(request: ResourceCreate) {
    const id = typeof request.data.provider === 'string' ? request.data.provider : 'claude';
    if (typeof request.data.resumeNodeId !== 'string' || !request.data.resumeNodeId) {
      const enabled = this.observations.readSettings().value.agentProviders as Record<string, boolean>, name = agentProvider(id).name;
      if (enabled[id] === false) throw new Error(`${name} is turned off. Turn it on in Settings → Agents → ${name} → Enabled.`);
    }
    return this.create(request);
  }
  /** The providers the start form offers, in its order. */
  providers() {
    const options = enabledAgentProviders(this.observations.readSettings().value);
    return { options, default: options[0] ?? '', labels: Object.fromEntries(options.map(id => [id, agentProvider(id).name])) };
  }
  async create(request: ResourceCreate, blank = false) {
    if (typeof request.data.resumeNativeSessionId === 'string') {
      const id = z.string().uuid().parse(request.data.resumeNativeSessionId), key = `native:${request.data.provider ?? 'claude'}:${id}`;
      if (this.resuming.has(key)) return this.resuming.get(key)!;
      const pending = this.importNative(request, id).finally(() => this.resuming.delete(key));
      this.resuming.set(key, pending); return pending;
    }
    if (typeof request.data.resumeNodeId === 'string' && request.data.resumeNodeId) return this.resume(request.data.resumeNodeId, request.requestId, request.projectId, request);
    const provider = agentProvider(request.data.provider), capability = await capabilityFor(request.data.provider, boxOf(request.data)), state = await this.control.read();
    this.checkBox(state, request.nodeId, request.data);
    // A launch that names no model, such as one from an agent, gets the provider's current default.
    const model = typeof request.data.model === 'string' && request.data.model.trim() ? request.data.model : (await provider.models()).default;
    return this.sessions.launchPrepared(provider.prepare({ request: { ...request, data: { ...request.data, model } }, state, directory: this.directory, runtime: this.options, capability, fallbackDirectory: this.sessions.fallbackDirectory(), blank }, this.observations.readSettings().value));
  }
  /** A new Claude session whose opening prompt the host built (never the renderer). */
  /** Shows an agent the person placed on a box that is not ready yet: its item is on the map now, under the launch's own
   * command id, so `launchPlaced` later starts it as that same item (BOX-MAP-02). */
  async place(request: ResourceCreate) {
    const plan = await this.prepareOnBox(request);
    await applyAtHead(this.control, { commandId: `${plan.requestId}:node`, actor: { kind: 'user', id: 'desktop' }, commands: plan.commands });
    await this.markAwaitingBox(request.nodeId, true);
    await this.changed();
  }
  async launchPlaced(request: ResourceCreate) {
    const launched = await this.sessions.launchPrepared(await this.prepareOnBox(request));
    await this.markAwaitingBox(request.nodeId, false);
    return launched;
  }
  /** An item placed on a box that is not ready has no conversation yet, so nothing resumes it until its launch. */
  private async markAwaitingBox(nodeId: string, awaiting: boolean) {
    const state = await this.control.read(), resource = findById(state.resources, findById(state.nodes, nodeId)?.resourceId);
    if (!resource || Boolean(resource.data.awaitingBox) === awaiting) return;
    const data = Object.fromEntries(Object.entries(resource.data).filter(([key]) => key !== 'awaitingBox'));
    await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'user', id: 'desktop' }, commands: [{ type: 'item.update', id: nodeId, data: awaiting ? { ...data, awaitingBox: true } : data }] });
  }
  private async prepareOnBox(request: ResourceCreate) {
    if (!boxOf(request.data)) throw new Error('Only an agent placed on a box is shown before it launches.');
    const saved = readAgentPlan(this.directory, request.requestId);
    if (saved) {
      if (canonical(saved.source) !== canonical({ request })) throw new Error('Agent launch ID was reused with different input');
      return saved;
    }
    const provider = agentProvider(request.data.provider), capability = await capabilityFor(request.data.provider, boxOf(request.data)), state = await this.control.read();
    this.checkBox(state, request.nodeId, request.data);
    return provider.prepare({ request, state, directory: this.directory, runtime: this.options, capability }, this.observations.readSettings().value);
  }
  async launchHosted(request: ResourceCreate, hosted: HostedLaunch) {
    const id = request.data.provider ?? 'claude', saved = readAgentPlan(this.directory, request.requestId);
    // Another provider than Claude needs a model: one the request does not name is the provider's default, frozen with the plan.
    const withModel = (model: unknown) => id === 'claude' || (typeof request.data.model === 'string' && request.data.model.trim()) ? request : { ...request, data: { ...request.data, model: model as string } };
    if (saved) {
      const launched = withModel((saved.source as { request?: ResourceCreate }).request?.data.model);
      if (canonical(saved.source) !== canonical({ request: launched, hosted })) throw new Error('Agent launch ID was reused with different input');
      return this.sessions.launchPrepared(saved);
    }
    const provider = agentProvider(id), capability = await capabilityFor(id, boxOf(request.data)), state = await this.control.read();
    this.checkBox(state, request.nodeId, request.data);
    const model = id === 'claude' ? undefined : (await provider.models()).default;
    return this.sessions.launchPrepared(provider.prepare({ request: withModel(model), state, directory: this.directory, runtime: this.options, capability, hosted }, this.observations.readSettings().value));
  }
  private async importNative(request: ResourceCreate, id: string) {
    const saved = readAgentPlan(this.directory, request.requestId);
    if (saved) {
      if (canonical(saved.source) !== canonical({ request })) throw new Error('Agent launch ID was reused with different input');
      return this.sessions.launchPrepared(saved);
    }
    const state = await this.control.read();
    const existing = state.nodes.find(node => state.resources.some(resource => resource.id === node.resourceId && resource.data.provider === (request.data.provider ?? 'claude') && resource.data.nativeSessionId === id));
    if (existing) {
      if (isArchived(existing, state.nodes)) throw new Error('Restore this archived item before resuming it.');
      if (isBelow(existing, state.nodes)) throw new Error('Bring this item back from Undermap before resuming it.');
      return this.resume(existing.id, request.requestId, undefined, request);
    }
    // A conversation on a box is read there; its folder comes with the request that followed it.
    const runsOn = boxOf(request.data), provider = agentProvider(request.data.provider);
    this.checkBox(state, request.nodeId, request.data);
    const native = runsOn ? { nativeSessionId: id, cwd: String(request.data.cwd ?? '') } : await provider.resolve(id), capability = await capabilityFor(request.data.provider, runsOn);
    const moved = this.movedAgent(native.nativeSessionId);
    return this.sessions.launchPrepared(provider.prepare({ request, state, directory: this.directory, runtime: this.options, capability, native, ...(moved ? { moved } : {}) }, this.observations.readSettings().value));
  }
  async resume(nodeId: string, requestId: string, projectId?: string, originRequest?: ResourceCreate, continueWork = false) {
    z.string().uuid().parse(requestId);
    if (this.resuming.has(nodeId)) return this.resuming.get(nodeId)!;
    const pending = this.resumeOnce(nodeId, requestId, projectId, originRequest, continueWork).finally(() => this.resuming.delete(nodeId));
    this.resuming.set(nodeId, pending); return pending;
  }
  async restore(nodeId: string, requestId: string, continueWork: boolean) {
    const result = await this.resume(nodeId, requestId, undefined, undefined, continueWork);
    const deadline = Date.now() + 8000;
    while (true) {
      const current = await this.sessions.runtime.call<SessionSnapshot>('sessions.read', { sessionId: result.session.id });
      if (!['running', 'starting'].includes(current.session.state)) throw Object.assign(new Error('The agent could not resume. Open the terminal history for details.'), { code: 'LAUNCH_FAILED' });
      const state = await this.control.read(), node = findById(state.nodes, nodeId);
      const resource = findById(state.resources, node?.resourceId);
      if (resource?.data.sessionId === result.session.id && resource.data.nativeStartedAt) return current;
      if (Date.now() > deadline) throw new Error('The agent has not confirmed the resumed conversation. Open its terminal to check for a sign-in or startup prompt, then retry recovery.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  private async resumeOnce(nodeId: string, requestId: string, projectId?: string, originRequest?: ResourceCreate, continueWork = false) {
    const state = await this.control.read(), node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
    if (!node || !resource || typeof resource.data.nativeSessionId !== 'string') throw new Error('No saved native conversation for this item');
    if (resource.data.awaitingBox) throw new Error('This agent starts once its box is set up; its view says what the box waits for.');
    if (isArchived(node, state.nodes)) throw new Error('Restore this archived item before resuming it.');
    if (isBelow(node, state.nodes)) throw new Error('Bring this item back from Undermap before resuming it.');
    if (projectId !== undefined && node.projectId !== projectId) throw new Error('Resume the session in its existing project');
    this.checkBox(state, nodeId, resource.data);
    const saved = readAgentPlan(this.directory, requestId);
    if (saved) {
      if (saved.action !== 'agent.resume' || saved.nodeId !== nodeId || (originRequest && canonical(saved.source) !== canonical({ request: originRequest }))) throw new Error('Resume request ID was reused for a different session');
      return this.sessions.launchPrepared(saved);
    }
    const current = await this.sessions.runtime.call<SessionSnapshot>('sessions.read', { sessionId: String(resource.data.sessionId) }).catch(error => { if (error.code === 'SESSION_NOT_FOUND') return undefined; throw error; });
    if (current?.session.archivedAt) throw new Error('Restore this session in Sessions before resuming it.');
    if (current && ['running', 'starting'].includes(current.session.state)) {
      if (originRequest && requestConnections(originRequest).length) {
        const envelope = { commandId: `connect:${requestId}`, actor: { kind: 'user' as const, id: 'session-resume' }, commands: creationConnections(requestConnections(originRequest), nodeId) };
        if (originRequest.expectedRevision === undefined) await applyAtHead(this.control, envelope);
        else await this.control.dispatch({ ...envelope, expectedRevision: originRequest.expectedRevision });
        await this.changed();
      }
      return current; // Reattach sends no prompt and starts no CLI.
    }
    const provider = agentProvider(resource.data.provider), capability = await capabilityFor(resource.data.provider, boxOf(resource.data));
    // Probing the CLI takes seconds while status updates keep changing the graph.
    const fresh = await this.control.read(), movedFor = typeof resource.data.nativeSessionId === 'string' ? this.movedAgent(resource.data.nativeSessionId) : undefined;
    return this.sessions.launchPrepared(provider.prepare({ request: { requestId, nodeId, resourceId: resource.id, expectedRevision: fresh.revision, pluginId: resource.pluginId, title: node.title, projectId: node.projectId, position: node.position, data: {} }, state: fresh, directory: this.directory, runtime: this.options, capability, resumeNodeId: nodeId, originRequest, continueWork, ...(movedFor ? { moved: movedFor } : {}) }, this.observations.readSettings().value));
  }
  /** AGENT-04a: a CLI's hooks and MCP server stay bound to the item it launched for, so a new conversation gets
   * its own item and process, and a process that left its item's conversation is replaced on that conversation. */
  private async followSwitch(nodeId: string, processSessionId: string, switched: ConversationSwitch) {
    if (this.switching.has(processSessionId)) return;
    this.switching.add(processSessionId);
    try {
      const state = await this.control.read(), node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || !resource || resource.data.sessionId !== processSessionId || typeof resource.data.nativeSessionId !== 'string') return;
      const provider = String(resource.data.provider), left = resource.data.nativeSessionId, isMoved = this.moved.delete(processSessionId);
      // One agent item runs on a box: a `/clear` or `/resume` there is followed in place, on the box, and a fork stays a
      // background session of the CLI on the box; neither opens or touches another item.
      const runsOn = boxOf(resource.data);
      if (runsOn) {
        if (switched.kind !== 'fork') await this.follow(nodeId, processSessionId, provider, switched.nativeSessionId, runsOn);
        // The fork is invisible otherwise: the item records it, so its card can say that it runs on the box.
        else {
          await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'agent-switch' }, commands: [{ type: 'item.update', id: nodeId, data: { ...resource.data, boxFork: { nativeSessionId: switched.nativeSessionId, at: new Date().toISOString() } } }] });
          await this.changed();
        }
        return;
      }
      // `/new` or `/clear` with nothing said yet changes nothing for a person, so the item stays and only follows the id.
      if (switched.kind === 'new' && agentProvider(provider).followConversation && !await this.isSaved(provider, left)) { await this.follow(nodeId, processSessionId, provider, switched.nativeSessionId); return; }
      const target = state.nodes.find(node => state.resources.some(resource => resource.id === node.resourceId && resource.data.provider === provider && resource.data.nativeSessionId === switched.nativeSessionId));
      // Two processes on one conversation would interleave its transcript.
      if (isMoved) await this.stopProcess(processSessionId);
      if (switched.kind === 'resume' && !target) { await this.adopt(nodeId, provider, switched.nativeSessionId); return; }
      try {
        const toNodeId = target?.id ?? randomUUID();
        const request = { requestId: randomUUID(), nodeId: toNodeId, resourceId: randomUUID(), pluginId: resource.pluginId, projectId: node.projectId, placedBy: nodeId };
        if (switched.kind === 'fork' && !isMoved) await this.releaseFork(provider, switched.nativeSessionId);
        if (target) await this.resume(target.id, randomUUID());
        else if (switched.kind === 'fork') await this.create({ ...request, title: `${node.title} (fork)`, data: { provider, resumeNativeSessionId: switched.nativeSessionId } });
        else await this.create({ ...request, title: 'New session', data: { provider, cwd: String(resource.data.cwd), model: resource.data.model === 'native' ? '' : String(resource.data.model) } }, true);
        this.onSwitched?.(nodeId, toNodeId);
      } finally { if (isMoved) await this.reopen(nodeId, provider, left); }
    } catch (error) {
      await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'agent-switch' }, commands: [{ type: 'node.update', id: nodeId, attention: 'error', attentionNote: 'Session switch failed', summary: (error as Error).message.slice(0, 4000) }] });
      await this.changed();
    } finally { this.switching.delete(processSessionId); }
  }
  private async releaseFork(provider: string, nativeSessionId: string) { await agentProvider(provider).releaseFork?.(nativeSessionId); }
  private async stopProcess(sessionId: string) {
    await this.sessions.runtime.call('sessions.stop', { sessionId, preservePids: [process.pid] });
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const current = await this.sessions.runtime.call<SessionSnapshot>('sessions.read', { sessionId });
      if (!['running', 'starting'].includes(current.session.state)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('The session did not stop in time');
  }
  /** `/resume` of a conversation no item holds: the item where it was typed becomes that conversation. */
  private async adopt(nodeId: string, provider: string, nativeSessionId: string) {
    const native = await agentProvider(provider).resolve(nativeSessionId), state = await this.control.read();
    const node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
    if (!resource) return;
    await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'agent-switch' }, commands: [{ type: 'item.update', id: nodeId, data: { ...resource.data, nativeSessionId, cwd: native.cwd } }] });
    await this.resume(nodeId, randomUUID());
  }
  private async follow(nodeId: string, processSessionId: string, provider: string, nativeSessionId: string, runsOn?: string) {
    // Hooks on a box read the followed conversation from the box supervisor's folder, so it is written there.
    if (runsOn) await this.sessions.runtime.call('conversations.follow', { sessionId: processSessionId, nativeSessionId });
    else agentProvider(provider).followConversation?.(this.directory, processSessionId, nativeSessionId);
    const state = await this.control.read(), node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
    if (!resource) return;
    await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'agent-switch' }, commands: [{ type: 'item.update', id: nodeId, data: { ...resource.data, nativeSessionId, nativeStartedAt: new Date().toISOString() } }] });
    await this.changed();
  }
  /** A fork on a box is said in its item's view until the fork or the item's session ends. */
  private async forkEnded(event: { nodeId: string; processSessionId: string; nativeSessionId: string }) {
    const state = await this.control.read(), node = findById(state.nodes, event.nodeId), resource = findById(state.resources, node?.resourceId);
    const fork = resource?.data.boxFork as { nativeSessionId?: string } | undefined;
    if (!resource || !fork || (resource.data.sessionId !== event.processSessionId && fork.nativeSessionId !== event.nativeSessionId)) return;
    const data = Object.fromEntries(Object.entries(resource.data).filter(([key]) => key !== 'boxFork'));
    await applyAtHead(this.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'agent-switch' }, commands: [{ type: 'item.update', id: event.nodeId, data }] });
    await this.changed();
  }
  private isSaved(provider: string, nativeSessionId: string) { return agentProvider(provider).resolve(nativeSessionId).then(() => true, () => false); }
  /** A conversation left before its first prompt has no transcript to return to, so its item stays ended. */
  private async reopen(nodeId: string, provider: string, nativeSessionId: string) {
    if (await this.isSaved(provider, nativeSessionId)) await this.resume(nodeId, randomUUID());
  }
  private waitingInBackground(sessionId: string, at: number) {
    const background = this.observations.agentBackground(sessionId);
    if (!background?.tasks.length) return [];
    if (at - background.observedAt < BACKGROUND_STALE_MS) return outstanding(background, at);
    this.observations.clearBackground(sessionId); return [];
  }
  /** Background work outstanding after this main-thread hook. */
  private background(event: HookEvent) {
    if (event.event === 'SessionEnd') { this.observations.clearBackground(event.processSessionId); return []; }
    const turnEnded = ['Stop', 'StopFailure'].includes(event.event) ? true : ['UserPromptSubmit', 'PreToolUse', 'PostToolUse'].includes(event.event) ? false : undefined;
    const known = turnEnded === undefined && event.event !== 'SessionStart' ? this.observations.agentBackground(event.processSessionId)
      : this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, snapshot: event.backgroundTasks, launched: event.launched, turnEnded, poked: !turnEnded && TEAM_TOOLS.includes(event.toolName ?? ''), ...(event.recipient ? { recipient: event.recipient } : {}),
        ...(event.toolName === 'Bash' && event.event === 'PreToolUse' ? { shell: 'start' as const } : event.toolName === 'Bash' && event.event === 'PostToolUse' ? { shell: 'end' as const } : {}),
        ...(event.promptedBy ? { promptedBy: event.promptedBy } : {}), ...(event.promptSource ? { promptSource: event.promptSource } : {}), ...(event.event === 'SessionStart' && event.model ? { model: { to: event.model } } : {}), ...(event.permissionMode ? { permissionMode: event.permissionMode } : {}), ...(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse'].includes(event.event) ? { worktree: event.worktree === true } : {}) });
    return known ? outstanding(known, event.observedAt) : [];
  }
  /** Where an item stands once nothing asks for the person: its outstanding background work, or ready. */
  private settled(tasks: BackgroundTask[], waking = false) {
    const summary = backgroundSummary(tasks) ?? (waking ? 'Claude is working' : undefined);
    return summary ? { activity: 'working', attention: 'none', summary } as const : { activity: 'idle', attention: 'none', summary: 'Ready for your next prompt' } as const;
  }
  /** A subagent finishing updates what an ended main turn is still waiting on; the
   * main thread's next Stop decides when the item is ready again. Subagent work
   * also answers a permission prompt raised after the main turn ended: a held
   * dialog runs no tools and ends no subagent, and no main-thread hook will follow
   * to clear it. While the main turn is active its own hooks decide, and the prompt
   * stays when another known subagent could be the one asking. */
  private async subagentObserved(event: HookEvent) {
    const stopped = event.event === 'SubagentStop', snapshot = event.backgroundTasks?.filter(task => task.id !== event.agentId);
    let background: BackgroundState | undefined, tracked = false, recorded = false;
    // Subagents use tools constantly; only one that follows a permission prompt matters.
    if (!stopped && !isPermissionPrompt(this.observations.agentObservation(event.processSessionId)?.event)) return {};
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, event.nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || !resource || resource.data.sessionId !== event.processSessionId || resource.data.nativeSessionId !== event.nativeSessionId || resource.data.provider !== 'claude') return { ignored: true };
      if (!background) {
        const before = this.observations.agentBackground(event.processSessionId);
        tracked = stopped && Boolean(before?.tasks.some(task => task.id === event.agentId));
        background = stopped ? this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, ended: event.agentId, snapshot }) : before;
      }
      if (!background) return {};
      const last = this.observations.agentObservation(event.processSessionId);
      const others = background.tasks.some(task => task.id !== event.agentId && ['subagent', 'teammate'].includes(task.kind));
      const prompted = background.turnEnded && node.attention === 'input' && node.attentionNote === 'Agent needs permission' && !others;
      const answered = prompted && (recorded ? last?.event === event.event && last.observedAt === event.observedAt
        : isPermissionPrompt(last?.event) && (recorded = this.observations.observeAgent(event.processSessionId, event.observedAt, event.event)));
      const hold = background.turnEnded && background.wait?.heldAt !== undefined ? `Waiting: ${background.wait.sentence}` : undefined;
      const waiting = outstanding(background, event.observedAt), summary = backgroundSummary(waiting) ?? hold ?? 'Claude is working';
      if (!answered && (!stopped || !background.turnEnded || node.activity !== 'working' || node.attention !== 'none' || node.summary === summary)) return {};
      try {
        await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: event.processSessionId }, commands: [{ type: 'node.update', id: node.id, ...(answered ? this.settled(waiting, tracked) : { summary }) }] });
        await this.changed(); return {};
      } catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
    throw new Error('Agent status changed concurrently; a newer observation will reconcile it');
  }
  /** A teammate's own hooks say whether it works or waits; its task is reported as
   * running either way. Once the main turn has ended, the last busy teammate going
   * idle readies the item as a Stop without background work would, and a teammate
   * that picks up a tool again puts it back to waiting. Tool hooks are recorded only
   * while a teammate is known, and never for a task known as something else. */
  private async teammateObserved(event: HookEvent) {
    const idle = event.event === 'TeammateIdle', key = event.teammate ?? (event.agentId ? teammateKey(event.agentId) : 'teammate');
    let background: BackgroundState | undefined, before: BackgroundTask[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, event.nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || !resource || resource.data.sessionId !== event.processSessionId || resource.data.nativeSessionId !== event.nativeSessionId || resource.data.provider !== 'claude') return { ignored: true };
      if (!background) {
        const known = this.observations.agentBackground(event.processSessionId);
        if (!idle && (!known?.tasks.some(task => task.kind === 'teammate') || known.tasks.some(task => task.id === event.agentId))) return {};
        before = known ? outstanding(known, event.observedAt) : [];
        background = this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, teammate: { key, state: idle ? 'idle' : event.event === 'SubagentToolStart' ? 'tool' : 'quiet' } });
      }
      const summary = backgroundSummary(outstanding(background, event.observedAt));
      if (!background.turnEnded || background.waking || summary === backgroundSummary(before)) return {};
      const resting = node.activity === 'idle' && (node.attention === 'none' || (node.attention === 'input' && node.attentionNote === 'Agent waiting'));
      if (!(node.activity === 'working' && node.attention === 'none') && !(summary && resting)) return {};
      const ended = summary ? undefined : this.turnEnd(node, event.processSessionId, { ...background, observedAt: event.observedAt }, event.observedAt);
      const commands: WorkspaceCommand[] = ended ? ended.commands : [{ type: 'node.update', id: node.id, activity: 'working', attention: 'none', summary: summary! }];
      try {
        if (commands.length) await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: event.processSessionId }, commands });
        if (ended?.mark) this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, turnEnd: ended.mark });
        await this.changed(); return {};
      }
      catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
    throw new Error('Agent status changed concurrently; a newer observation will reconcile it');
  }
  /** The model and effort the session runs on now, for its view's header (AGENT-04b). Written only when a value differs. */
  private async runsOn(event: HookEvent) {
    const model = event.event === 'SessionStart' || event.event === 'PostModelSwitch' ? event.model : undefined;
    if (!model && !event.effort) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, event.nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || !resource || resource.data.sessionId !== event.processSessionId || resource.data.nativeSessionId !== event.nativeSessionId || resource.data.provider !== 'claude') return;
      const data = { ...resource.data, ...(model ? { currentModel: model } : {}), ...(event.effort ? { currentEffort: event.effort } : {}) };
      if (canonical(data) === canonical(resource.data)) return;
      try { await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: event.processSessionId }, commands: [{ type: 'item.update', id: node.id, data }] }); await this.changed(); return; }
      catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
  }
  /** Every hook may change what the item's sheep is told (AGENT-07e); the node is written only when a value differs. */
  async hook(input: unknown) {
    const event = hookSchema.parse(input);
    // Claude Code ends the old conversation first only when its own process moves; a `/fork` leaves it where it is.
    // The process lives on, so this is not the item's conversation closing.
    if (event.event === 'SessionEnd' && ['clear', 'resume'].includes(event.endReason ?? '')) { this.moved.add(event.processSessionId); return {}; }
    if (event.switched) { void this.followSwitch(event.nodeId, event.processSessionId, event.switched); return {}; }
    if (event.event === 'SessionEnd') await this.forkEnded(event);
    await this.runsOn(event);
    const noted = (NOTED as readonly string[]).includes(event.event), result = noted ? {} : await this.observed(event);
    const happened = event.event === 'PostToolUseFailure' && !event.interrupt ? 'stumble' : event.event === 'PermissionDenied' ? 'bump' : undefined;
    for (let attempt = 0; attempt < 3 && !('ignored' in result); attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, event.nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || !resource || resource.data.sessionId !== event.processSessionId || resource.data.nativeSessionId !== event.nativeSessionId || resource.data.provider !== 'claude') break;
      if (!attempt && event.agentId && (event.event === 'SubagentToolStart' || event.event === 'SubagentToolUse' || event.event === 'SubagentStart')) this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, helper: { id: event.agentId, state: event.event === 'SubagentToolUse' ? 'quiet' : 'tool' } });
      else if (!attempt && noted) this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt,
        ...(event.event === 'PreCompact' ? { compact: 'start' as const } : event.event === 'PostCompact' ? { compact: 'end' as const } : {}),
        ...(event.taskId && event.event === 'TaskCreated' ? { task: { id: event.taskId, state: 'created' as const } } : event.taskId && event.event === 'TaskCompleted' ? { task: { id: event.taskId, state: 'completed' as const } } : {}),
        ...(event.event === 'PostModelSwitch' && event.model ? { model: { to: event.model, from: event.previousModel } } : {}), ...(event.event === 'PostToolUseFailure' && event.toolName === 'Bash' ? { shell: 'end' as const } : {}) });
      const scene = sceneChanges(node, agentScene(node, this.observations.agentBackground(event.processSessionId), event.observedAt, { ended: event.event === 'SessionEnd' }), event.observedAt, node.activity === 'working' ? happened : undefined);
      if (!scene) break;
      try { await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: event.processSessionId }, commands: [{ type: 'node.update', id: node.id, ...scene }] }); await this.changed(); break; }
      catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
    return result;
  }
  private async observed(event: HookEvent) {
    if (event.event === 'TeammateIdle' || event.event === 'SubagentToolStart') return this.teammateObserved(event);
    if (event.event === 'SubagentToolUse') await this.teammateObserved(event);
    if (event.event === 'SubagentStop' || event.event === 'SubagentToolUse') return this.subagentObserved(event);
    // A publish is its own fact, independent of how this observation orders against others.
    if (event.event === 'PostToolUse' && event.artifact) await attachPublishedArtifact(this.control, this.changed, { nodeId: event.nodeId, processSessionId: event.processSessionId, nativeSessionId: event.nativeSessionId, ...event.artifact });
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.control.read(), node = findById(state.nodes, event.nodeId), resource = findById(state.resources, node?.resourceId);
      if (!node || !resource || resource.data.sessionId !== event.processSessionId || resource.data.nativeSessionId !== event.nativeSessionId || resource.data.provider !== 'claude') return { ignored: true };
      if (!this.observations.observeAgent(event.processSessionId, event.observedAt, event.event === 'Notification' && event.notificationType ? `Notification:${event.notificationType}` : event.event)) {
        // An asynchronous PostToolUse can land after a newer hook. Its status is stale, but the shell it ended and the agent
        // it launched are still facts, and the settle pass shows them.
        if (!attempt && event.event === 'PostToolUse' && (event.toolName === 'Bash' || event.launched))
          this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, launched: event.launched, ...(event.toolName === 'Bash' ? { shell: 'end' as const } : {}) });
        return { ignored: true };
      }
      const waiting = this.background(event), outstandingSummary = event.event === 'Stop' ? backgroundSummary(waiting) : undefined, known = this.observations.agentBackground(event.processSessionId);
      // A turn end nothing else keeps working is held on the agent's stated wait, withheld because a finish was already raised, due later or finished (AGENT-07f).
      const ended: TurnEnd | undefined = event.event === 'Stop' && !outstandingSummary ? known ? turnEndOf(known) : 'finished' : undefined;
      const waitingSummary = outstandingSummary ?? (ended === 'held' ? `Waiting: ${known!.wait!.sentence}` : undefined);
      const held = Boolean(known?.turnEnded && known.wait?.heldAt !== undefined);
      if ((waiting.length || held) && event.event === 'Notification' && event.notificationType === 'idle_prompt') return {};
      // A goal met at or after the agent's last turn end is why it idles: its end, not the idle notice, speaks for the item.
      const goal = resource.data.goal as { state?: string; endedAt?: string } | undefined;
      if (event.event === 'Notification' && event.notificationType === 'idle_prompt' && goalMetSince(goal, node.turnEndedAt)) return {};
      const inputNeeded = event.event === 'PermissionRequest' || (event.event === 'PreToolUse' && event.toolName === 'AskUserQuestion') || (event.event === 'Notification' && ['permission_prompt', 'idle_prompt'].includes(event.notificationType ?? ''));
      const working = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse'].includes(event.event) && !inputNeeded;
      const commands: WorkspaceCommand[] = [];
      // A running Claude writes the name it holds back over any other, so the prompt hook is how it learns the table's (AGENT-07b).
      const sessionTitle = event.event === 'UserPromptSubmit' ? pendingName(node.title, typeof resource.data.nativeName === 'string' ? resource.data.nativeName : undefined, this.control.registry.get(resource.pluginId)?.activityTitle?.defaults ?? []) : undefined;
      if (event.event === 'SessionStart' || sessionTitle) commands.push({ type: 'item.update', id: node.id, data: { ...resource.data, ...(event.event === 'SessionStart' ? { nativeStartedAt: new Date().toISOString() } : {}), ...(sessionTitle ? { nativeName: sessionTitle } : {}) } });
      const attentionNote = event.event === 'PermissionRequest' || event.notificationType === 'permission_prompt' ? 'Agent needs permission' : event.event === 'PreToolUse' && inputNeeded ? 'Agent asked a question'
        : event.notificationType === 'idle_prompt' ? 'Agent waiting' : event.event === 'StopFailure' ? 'Agent hit an error' : undefined;
      // The line the agent ended its turn on stays on the node until the next prompt starts a turn.
      const lastLine = event.event === 'Stop' && !outstandingSummary ? agentLastLine(redactSecrets(event.lastMessage ?? '')) ?? null : event.event === 'UserPromptSubmit' ? null : undefined;
      const turnEndedAt = event.event === 'Stop' ? new Date(event.observedAt).toISOString() : undefined;
      const next = waitingSummary ? { activity: 'working', attention: 'none', summary: waitingSummary,
        ...(ended === 'held' && lastLine !== undefined && (lastLine ?? undefined) !== node.lastLine ? { lastLine } : {}), ...(ended === 'held' && turnEndedAt !== node.turnEndedAt ? { turnEndedAt } : {}) } as const : {
        activity: working ? 'working' : 'idle', attention: inputNeeded ? 'input' : event.event === 'StopFailure' ? 'error' : event.event === 'SessionEnd' ? node.attention : 'none', ...(attentionNote ? { attentionNote } : {}),
        summary: inputNeeded ? 'Waiting for your input' : working ? 'Claude is working' : event.event === 'StopFailure' ? 'Claude reported an error' : event.event === 'SessionEnd' ? 'Conversation closed' : 'Ready for your next prompt',
        ...(lastLine !== undefined && (lastLine ?? undefined) !== node.lastLine ? { lastLine } : {}),
        ...(turnEndedAt && turnEndedAt !== node.turnEndedAt ? { turnEndedAt } : {}),
        ...(event.event === 'UserPromptSubmit' && node.recap ? { recap: null } : {}),
      } as const;
      // Our own MCP tools must be able to read a revision and then write with it.
      // Repeated tool hooks are observations, not graph edits. They must also not
      // overwrite a short summary the agent just wrote through MCP.
      if ((event.event !== 'Notification' || inputNeeded) && (node.activity !== next.activity || node.attention !== next.attention || (attentionNote && !waitingSummary && node.attentionNote !== attentionNote) || event.event === 'SessionEnd' || (waitingSummary && node.summary !== waitingSummary) || 'lastLine' in next || 'recap' in next || 'turnEndedAt' in next))
        commands.push({ type: 'node.update', id: node.id, ...next, ...sceneChanges(node, agentScene({ activity: next.activity, attention: next.attention, attentionNote: 'attentionNote' in next ? next.attentionNote : undefined }, this.observations.agentBackground(event.processSessionId), event.observedAt, { ended: event.event === 'SessionEnd' }), event.observedAt) });
      // A turn end read after its goal was met (a box's journal read on return) is already told by "Goal met".
      if (ended === 'finished' && !goalMetSince(goal, event.observedAt)) commands.push(...completionAttention(node, `claude:${event.processSessionId}:${event.observedAt}`, 'Agent finished'));
      try {
        if (commands.length) await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'provider', id: event.processSessionId }, commands });
        if (ended && known) this.observations.observeBackground(event.processSessionId, { observedAt: event.observedAt, turnEnd: ended });
        if (event.event === 'Stop') this.diagnostic(turnEndLine(node.id, known, ended ?? 'outstanding'));
        if (commands.length) await this.changed();
        return ['SessionStart', 'UserPromptSubmit'].includes(event.event) ? { context: await this.context.prepare(node.id), ...(sessionTitle ? { sessionTitle } : {}) } : {};
      } catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
    throw new Error('Agent status changed concurrently; a newer observation will reconcile it');
  }
}
