import { boxValues } from '../remote-boxes/box-text.ts';
import { isArchived, isBelow, isOffMap } from '../../src/graph/archive.ts';
import * as z from 'zod/v4';
import { creationConnectionSchema, creationConnections, creationNear } from '../core/resource-creation.ts';
import { isAbsolute, join } from 'node:path';
import { accessSync, constants, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { completionAttention } from '../core/completion-attention.ts';
import { canonical } from '../core/control.ts';
import { defaultShell, terminalShellArgs } from '../platform/shell.ts';
import { SupervisorConnection } from '../session-runtime/client.ts';
import type { RuntimeOptions, SupervisorAddress } from '../session-runtime/client.ts';
import { LOCAL_SUPERVISOR, SupervisorRouter } from '../session-runtime/supervisors.ts';
import { JournaledHookReader } from './journaled-hooks.ts';
import { GoalReader } from './goals.ts';
import type { SecretResolution } from './secrets.ts';
import type { BoxPlacements } from './box-placements.ts';
import type { ConversationSwitch, GoalRecord, LaunchRequest, NativeAgentState, SessionRecord, SessionSnapshot } from '../session-runtime/protocol.ts';
import type { WorkspaceControl, WorkspaceCommand } from '../core/control.ts';
import type { SqliteStore } from './sqlite-store.ts';
import { fieldDefaults } from '../../src/resource-plugins/define.ts';
import { applyAtHead } from './apply-at-head.ts';
import { defaultDirectory } from '../core/working-directories.ts';
import { findById } from '../../src/graph/lookup.ts';

export const terminalCreateSchema = z.object({
  requestId: z.string().uuid(), nodeId: z.string().uuid(), resourceId: z.string().uuid(), sessionId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative().optional(), title: z.string().trim().min(1).max(500),
  projectId: z.string().min(1).max(200).optional(), position: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(), placedBy: z.string().min(1).max(200).optional(),
  cwd: z.string().min(1).max(4096).optional(), connection: creationConnectionSchema.optional(),
});
export type TerminalCreate = z.infer<typeof terminalCreateSchema>;
/** Without `expectedRevision` the plan's commands are applied to the newest workspace when it launches. Without
 * `supervisorId` the session runs on the local supervisor. */
export interface PreparedSession { requestId: string; expectedRevision?: number; nodeId: string; commands: WorkspaceCommand[]; launch: LaunchRequest; action: 'terminal.create' | 'terminal.resume' | 'agent.create' | 'agent.resume' | 'review.create' | 'review.resume'; source?: unknown; supervisorId?: string }

/** The short Needs me reason for a native agent status that needs the user. */
export function nativeAttentionNote(native: Pick<NativeAgentState, 'status' | 'input'>, disconnected = true) {
  return native.status === 'error' ? disconnected ? 'Agent disconnected' : 'Agent reported an error' : native.status !== 'input' ? undefined
    : native.input === 'approval' ? 'Agent needs permission' : native.input === 'question' ? 'Agent asked a question' : 'Agent waiting';
}

/** Why a supervisor refused a set, in its own words: the first line of its message, which a supervisor already makes one
 * plain sentence of a validation error, with any value of the set cut out. */
export function refusalReason(error: unknown, values: string[]) {
  let reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
  for (const value of values) if (value) reason = reason.split(value).join('[value]');
  return reason.slice(0, 500) || 'no reason given';
}
/** How soon a session whose secrets could not be sent is tried again. */
const SECRETS_RETRY_MS = 30_000;
/** Where each session launched on another supervisor runs, by session id. */
const SESSION_SUPERVISORS = 'host.session-supervisors';
export class SessionCoordinator {
  /** Every supervisor's connection; a call about a session goes to the supervisor it was launched on. */
  readonly runtime: SupervisorRouter;
  /** Told when a running native CLI has moved to another conversation. */
  onConversationSwitch?: (nodeId: string, sessionId: string, switched: ConversationSwitch) => void;
  /** Handles a hook event journaled by another supervisor, as local hooks are handled; without it those events stay journaled. */
  onHook?: (event: Record<string, unknown>) => Promise<unknown>;
  private hookReaders = new Map<string, JournaledHookReader>();
  private goalReaders = new Map<string, GoalReader>();
  private goalApply?: (supervisorId: string, goal: GoalRecord) => Promise<void>;
  private supervisorAddresses = new Map<string, SupervisorAddress>();
  /** Told after each look at every supervisor's sessions, with the workspace as that look left it. */
  onSessionsObserved?: (sessions: SessionRecord[], state: Awaited<ReturnType<WorkspaceControl['read']>>) => Promise<void>;
  /** Told when an agent quit on a Ctrl+C the person typed, until the item holds another process. */
  onCtrlCQuit?: (nodeId: string, sessionId: string) => void;
  /** The secrets granted to an agent item (SECRET-04): resolved for each of its launches and told what the launch got.
   * Without it agents start with none. */
  secrets?: { resolve(nodeId: string): Promise<SecretResolution | undefined>; launched(nodeId: string, sessionId: string, resolution: SecretResolution | undefined): Promise<void>;
    /** The names granted to an item, never a value. */
    granted?(nodeId: string): Promise<{ name: string }[]> };
  /** Which item's grants a session on a box gets; without it a box gets no secrets. */
  boxSecrets?: Pick<BoxPlacements, 'secretsOwner'>;
  /** The secrets a session of `nodeId` on `supervisorId` gets. On a box: the grants of the item the person placed there (a
   * setup agent gets its item's); the grant is the choice, nothing is accepted per box (SECRET-05). */
  private async resolveFor(nodeId: string, supervisorId: string): Promise<SecretResolution | undefined> {
    const secrets = this.secrets!;
    if (supervisorId === LOCAL_SUPERVISOR) return secrets.resolve(nodeId);
    const owner = this.boxSecrets?.secretsOwner(await this.control.read(), nodeId, supervisorId);
    const resolution = owner ? await secrets.resolve(owner) : undefined;
    if (resolution) return resolution;
    // An item that is not the person's placement there gets none of its grants, and they are reported missing, never dropped quietly.
    const granted = await secrets.granted?.(nodeId).catch(() => []) ?? [];
    return { environment: {}, resolved: [], missing: granted.map(({ name }) => ({ name, reason: 'not delivered' as const })) };
  }
  private resending: Promise<void> = Promise.resolve();
  /** Per supervisor, the agent items whose sessions wait for the next pass (`all` for every one); one pass serves every
   * request made before it starts. */
  private resendQueued = new Map<string, Set<string> | 'all'>();
  private resendRetry?: ReturnType<typeof setTimeout>;
  /** The native status last written per running session. */
  private nativeApplied = new Map<string, string>();
  private store: SqliteStore;
  private control: WorkspaceControl;
  private changed: () => Promise<void>;
  private inflight = new Map<string, Promise<SessionSnapshot>>();
  private restarting = new Map<string, Promise<SessionSnapshot>>();
  private restartDirectory: string;
  private inputs = new Map<string, string>();
  private observing?: Promise<void>;
  private recovering?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  constructor(store: SqliteStore, control: WorkspaceControl, options: RuntimeOptions, changed: () => Promise<void>) {
    this.store = store; this.control = control; this.changed = changed;
    this.restartDirectory = join(options.directory, 'terminal-launches');
    this.runtime = new SupervisorRouter(new SupervisorConnection(options, this.configureSupervisor), sessionId => this.savedSupervisorOf(sessionId));
    this.runtime.onConnect(supervisorId => { void this.resendSecrets(supervisorId); });
  }
  /** Gives an agent's session its granted secrets before its process starts, and records what it got. A secret that does
   * not resolve, or a supervisor that does not take them, never stops the launch (SECRET-08). */
  private async provideSecrets(action: PreparedSession['action'], launch: LaunchRequest, supervisorId: string) {
    const secrets = this.secrets;
    if (!secrets || (action !== 'agent.create' && action !== 'agent.resume')) return;
    let resolution: SecretResolution | undefined;
    try { resolution = await this.resolveFor(launch.nodeId, supervisorId); } catch { process.stderr.write(`The secrets of an agent launch could not be resolved; it starts without them.\n`); }
    if (resolution) {
      try { await this.runtime.call('secrets.provide', { sessionId: launch.sessionId, environment: resolution.environment }); }
      catch (error) {
        process.stderr.write(`The supervisor did not take the secrets of an agent launch (${refusalReason(error, Object.values(resolution.environment))}); it starts without them.\n`);
        resolution = { environment: {}, resolved: [], missing: [...resolution.resolved.map(name => ({ name, reason: 'not delivered' as const })), ...resolution.missing] };
      }
    }
    await secrets.launched(launch.nodeId, launch.sessionId, resolution).catch(() => {});
  }
  /** The sessions of this computer's supervisor only. Quitting the app closes these; a session on a box runs on without
   * the app, its goal with it, and is never stopped by a quit. */
  async localSessions() {
    const local = this.runtime.connection(LOCAL_SUPERVISOR);
    return local ? local.call<SessionRecord[]>('sessions.list') : [];
  }
  /** Gives every starting or running session that was launched with secrets the current set (SECRET-05): after each
   * connect to its supervisor, and after secrets or grants changed. A changed value replaces the old one and a withdrawn
   * grant is gone from the supervisor; the running process keeps the environment it started with. */
  resendSecrets(supervisorId?: string, nodeIds?: readonly string[]) {
    const secrets = this.secrets;
    if (!secrets || this.closed || nodeIds?.length === 0) return this.resending;
    const waiting = this.resendQueued.size > 0;
    for (const id of supervisorId ? [supervisorId] : this.runtime.supervisorIds()) {
      const queued = this.resendQueued.get(id);
      this.resendQueued.set(id, !nodeIds || queued === 'all' ? 'all' : new Set([...queued ?? [], ...nodeIds]));
    }
    if (waiting) return this.resending;
    this.resending = this.resending.then(async () => {
      const queued = [...this.resendQueued]; this.resendQueued.clear();
      const failed = new Map<string, Set<string>>();
      for (const [id, wanted] of queued) {
        const connection = this.runtime.connection(id);
        if (!connection || this.closed) continue;
        let sessions: SessionRecord[];
        try { sessions = await connection.call<SessionRecord[]>('sessions.list'); } catch { continue; /* The next connect sends them. */ }
        // Each session on its own: one that fails is tried again shortly and keeps no other from its set.
        for (const session of sessions) {
          if (!session.launchedWithSecrets || !['starting', 'running'].includes(session.state) || this.closed || (wanted !== 'all' && !wanted.has(session.nodeId))) continue;
          try {
            const resolution = await this.resolveFor(session.nodeId, id);
            await connection.call('secrets.provide', { sessionId: session.id, environment: resolution?.environment ?? {} });
          } catch { failed.set(id, new Set([...failed.get(id) ?? [], session.nodeId])); }
        }
      }
      if (failed.size && !this.closed) {
        clearTimeout(this.resendRetry);
        this.resendRetry = setTimeout(() => { for (const [id, nodeIds] of failed) void this.resendSecrets(id, [...nodeIds]); }, SECRETS_RETRY_MS);
        this.resendRetry.unref?.();
      }
    });
    return this.resending;
  }
  private configureSupervisor = (client: { call(method: string, input?: unknown): Promise<unknown> }) => client.call('diagnostics.configure', this.store.readSettings().value.diagnostics);
  /** A supervisor on another machine, reachable here at `address`. Its sessions are listed and routed with the local ones. */
  addSupervisor(supervisorId: string, address: SupervisorAddress) {
    if (supervisorId === LOCAL_SUPERVISOR) throw new Error('The local supervisor is always registered');
    this.runtime.add(supervisorId, new SupervisorConnection(address, this.configureSupervisor));
    this.supervisorAddresses.set(supervisorId, address);
    this.readGoals(supervisorId);
    const handle = this.onHook;
    if (!handle) return;
    // A supervisor speaks only for its own sessions: an event about any other session is refused, not handled.
    const ownEvent = async (event: Record<string, unknown>, entry: { sessionId: string }) => {
      if (event.processSessionId !== entry.sessionId || await this.runtime.supervisorOf(entry.sessionId) !== supervisorId)
        throw new Error(`a hook event for a session that does not run there was refused`);
      // An event that names an item acts only on an item that runs on this supervisor, with this session.
      if (typeof event.nodeId === 'string') {
        const state = await this.control.read(), node = findById(state.nodes, event.nodeId), data = findById(state.resources, node?.resourceId)?.data;
        if (node && (data?.runsOn !== supervisorId || data?.sessionId !== entry.sessionId)) throw new Error(`a hook event for an item that does not run there was refused`);
      }
      // A box's hook text is the box's: it enters cut and without control characters.
      return handle(supervisorId === LOCAL_SUPERVISOR ? event : boxValues(event));
    };
    const reader = new JournaledHookReader(new SupervisorConnection(address), ownEvent, {
      failed: error => { process.stderr.write(`A hook journaled on supervisor ${supervisorId} failed: ${(error as Error).message}\n`); },
      gap: ({ after, through }) => { process.stderr.write(`Supervisor ${supervisorId} dropped hook events ${after + 1}–${through} before they were read; agent status may be stale until the next hook.\n`); },
    });
    this.hookReaders.set(supervisorId, reader); reader.start();
  }
  removeSupervisor(supervisorId: string) {
    this.hookReaders.get(supervisorId)?.stop(); this.hookReaders.delete(supervisorId);
    this.goalReaders.get(supervisorId)?.stop(); this.goalReaders.delete(supervisorId);
    this.runtime.remove(supervisorId); this.supervisorAddresses.delete(supervisorId);
  }
  /** Reads the goals of every supervisor, also of those added later, and hands each change to `apply`. */
  watchGoals(apply: (supervisorId: string, goal: GoalRecord) => Promise<void>) {
    this.goalApply = apply;
    for (const supervisorId of this.runtime.supervisorIds()) this.readGoals(supervisorId);
  }
  unwatchGoals() { for (const reader of this.goalReaders.values()) reader.stop(); this.goalReaders.clear(); this.goalApply = undefined; }
  private readGoals(supervisorId: string) {
    const apply = this.goalApply, connection = this.runtime.connection(supervisorId);
    if (!apply || !connection || this.goalReaders.has(supervisorId)) return;
    const reader = new GoalReader(connection, goal => apply(supervisorId, goal), {
      failed: error => { process.stderr.write(`A goal reported by supervisor ${supervisorId} was not applied: ${(error as Error).message}\n`); },
    });
    this.goalReaders.set(supervisorId, reader); reader.start();
  }
  /** The supervisor a session runs on, with the address of a connected one other than the local supervisor. */
  async supervisorFor(sessionId: string): Promise<{ supervisorId: string; address?: SupervisorAddress }> {
    const supervisorId = await this.runtime.supervisorOf(sessionId), address = this.supervisorAddresses.get(supervisorId);
    return { supervisorId, ...(address ? { address } : {}) };
  }
  /** The supervisor a session was launched on, read by the session's key; a session launched on this computer is local. */
  private savedSupervisorOf(sessionId: string) {
    const saved = this.store.pluginStorage(SESSION_SUPERVISORS).get('sessions', sessionId)?.value as { supervisorId?: unknown } | undefined;
    return typeof saved?.supervisorId === 'string' ? saved.supervisorId : LOCAL_SUPERVISOR;
  }
  async create(input: unknown) {
    const request = terminalCreateSchema.parse(input);
    const path = join(this.restartDirectory, `create-${request.requestId}.json`);
    const saved = () => {
      try {
        const value = JSON.parse(readFileSync(path, 'utf8')) as { request: TerminalCreate; plan: PreparedSession };
        if (canonical(value.request) !== canonical(request)) throw new Error('Terminal launch ID was reused with different input');
        return value.plan;
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    };
    const prior = saved(); if (prior) return this.launchPrepared(prior);
    const state = await this.control.read();
    // Another caller may have frozen this request while the state read awaited.
    const concurrent = saved(); if (concurrent) return this.launchPrepared(concurrent);
    const project = state.nodes.find(node => node.id === request.projectId && !node.resourceId);
    const inherited = fieldDefaults(this.control.registry.get('terminal.session')?.creation?.fields, project, request.cwd === undefined ? {} : { cwd: request.cwd }).cwd || this.fallbackDirectory();
    let cwd: string;
    try {
      if (typeof inherited !== 'string' || !isAbsolute(inherited) || !statSync(inherited).isDirectory()) throw new Error();
      cwd = realpathSync(inherited);
    } catch { throw new Error('Choose an existing working directory for this terminal or its project'); }
    const shell = defaultShell(process.env.SHELL);
    if (!isAbsolute(shell)) throw new Error('The configured shell must be an absolute path'); accessSync(shell, constants.X_OK);
    const workspaceId = `local:${createHash('sha256').update(cwd).digest('hex').slice(0, 24)}`;
    const launch: LaunchRequest = { sessionId: request.sessionId, requestId: request.requestId, nodeId: request.nodeId, workspaceId, executable: shell, args: terminalShellArgs(), cwd, cols: 100, rows: 30 };
    const plan: PreparedSession = { requestId: request.requestId, expectedRevision: request.expectedRevision, nodeId: request.nodeId, action: 'terminal.create', launch, commands: [{
      type: 'item.add', id: request.nodeId, resourceId: request.resourceId, pluginId: 'terminal.session', title: request.title,
      data: { sessionId: request.sessionId, workspaceId, shell, cwd }, projectId: request.projectId, position: request.position, ...creationNear(request),
    }, ...creationConnections(request.connection, request.nodeId)] };
    mkdirSync(this.restartDirectory, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ request, plan }), { flag: 'wx', mode: 0o600, flush: true });
    return this.launchPrepared(plan);
  }
  /** Where a new launch without a project folder starts: the global default if it still exists, else the most recent folder. */
  fallbackDirectory() {
    const global = this.store.readSettings().value.defaultWorkingDirectory;
    let usable = false;
    try { usable = Boolean(global) && isAbsolute(global) && statSync(global).isDirectory(); } catch { /* Fall through to the recent list. */ }
    return defaultDirectory({ global: usable ? global : '', recent: this.store.recentDirectories() });
  }
  async launchPrepared(request: PreparedSession) {
    const encoded = canonical(request);
    if (this.inputs.has(request.requestId) && this.inputs.get(request.requestId) !== encoded) throw new Error('Launch request was reused with different input');
    if (!this.inflight.has(request.requestId)) {
      this.inputs.set(request.requestId, encoded);
      this.inflight.set(request.requestId, this.launch(request).finally(() => { this.inflight.delete(request.requestId); this.inputs.delete(request.requestId); }));
    }
    return this.inflight.get(request.requestId)!;
  }
  async restartTerminal(nodeId: string, requestId: string): Promise<SessionSnapshot> {
    z.string().uuid().parse(requestId);
    const prior = this.restarting.get(nodeId);
    const pending = (prior ? prior.catch(() => {}) : Promise.resolve()).then(() => this.restartTerminalOnce(nodeId, requestId));
    this.restarting.set(nodeId, pending);
    try { return await pending; } finally { if (this.restarting.get(nodeId) === pending) this.restarting.delete(nodeId); }
  }
  private async restartTerminalOnce(nodeId: string, requestId: string): Promise<SessionSnapshot> {
    const state = await this.control.read(), node = findById(state.nodes, nodeId);
    const resource = findById(state.resources, node?.resourceId);
    if (!node || resource?.pluginId !== 'terminal.session') throw new Error('No saved terminal for this item');
    if (isOffMap(node, state.nodes)) throw new Error(isBelow(node, state.nodes) ? 'Bring this terminal back to the map before restarting it.' : 'Restore this archived terminal before restarting it.');
    type SavedRestart = { nodeId: string; requestId: string } & ({ kind: 'attach'; sessionId: string } | { kind: 'launch'; plan: PreparedSession });
    const path = join(this.restartDirectory, requestId + '.json');
    let saved: SavedRestart | undefined;
    try { saved = JSON.parse(readFileSync(path, 'utf8')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (saved) {
      if (saved.nodeId !== nodeId || saved.requestId !== requestId) throw new Error('Terminal restart request ID was reused for a different item');
      if (saved.kind === 'attach') return this.runtime.call('sessions.read', { sessionId: saved.sessionId });
      if (saved.kind !== 'launch' || saved.plan.action !== 'terminal.resume' || saved.plan.nodeId !== nodeId || saved.plan.requestId !== requestId) throw new Error('Saved terminal restart is invalid');
      return this.launchPrepared(saved.plan);
    }
    const persist = (value: SavedRestart) => {
      mkdirSync(this.restartDirectory, { recursive: true, mode: 0o700 });
      writeFileSync(path, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
    };
    const existing = (await this.runtime.call<SessionRecord[]>('sessions.list')).find(session => session.nodeId === nodeId && ['running', 'starting'].includes(session.state));
    if (existing) {
      persist({ nodeId, requestId, kind: 'attach', sessionId: existing.id });
      return this.runtime.call('sessions.read', { sessionId: existing.id });
    }
    const cwd = String(resource.data.cwd), shell = String(resource.data.shell ?? defaultShell(process.env.SHELL));
    if (!isAbsolute(cwd) || !statSync(cwd).isDirectory()) throw new Error('The terminal working directory is unavailable');
    accessSync(shell, constants.X_OK);
    const plan: PreparedSession = { requestId, nodeId, expectedRevision: state.revision, action: 'terminal.resume',
      launch: { sessionId: requestId, requestId, nodeId, predecessorId: String(resource.data.sessionId), workspaceId: String(resource.data.workspaceId), executable: shell, args: terminalShellArgs(), cwd, cols: 100, rows: 30 },
      commands: [{ type: 'item.update', id: nodeId, data: { ...resource.data, sessionId: requestId } }],
    };
    persist({ nodeId, requestId, kind: 'launch', plan });
    return this.launchPrepared(plan);
  }
  private async launch(request: PreparedSession): Promise<SessionSnapshot> {
    const launch = request.launch;
    // A replay first resolves the committed graph command, then the durable launch.
    // A crash between those writes can be recovered without another map item.
    const state = request.action === 'terminal.resume' ? await this.control.read() : undefined;
    const updated = state?.resources.some(resource => resource.id === findById(state.nodes, request.nodeId)?.resourceId && resource.data.sessionId === launch.sessionId);
    if (!updated) {
      const envelope = { commandId: request.requestId + ':node', actor: { kind: 'user' as const, id: 'desktop' }, commands: request.commands };
      if (request.expectedRevision === undefined) await applyAtHead(this.control, envelope);
      else await this.control.dispatch({ ...envelope, expectedRevision: request.expectedRevision });
    }
    await this.changed();
    const remote = request.supervisorId && request.supervisorId !== LOCAL_SUPERVISOR ? request.supervisorId : undefined;
    this.runtime.bind(launch.sessionId, remote ?? LOCAL_SUPERVISOR);
    if (remote) this.store.pluginStorage(SESSION_SUPERVISORS).put('sessions', launch.sessionId, { supervisorId: remote });
    let job = this.store.enqueueJob(request.requestId, { action: request.action, nodeId: request.nodeId, arguments: { launch, source: request.source, ...(remote ? { supervisorId: remote } : {}) } });
    if (job.state === 'succeeded') return this.runtime.call('sessions.read', { sessionId: launch.sessionId });
    if (job.state === 'failed') throw Object.assign(new Error(job.error || 'This session could not start. Create a new launch to try again.'), { code: 'LAUNCH_FAILED' });
    if (job.state === 'queued') job = this.store.transitionJob(job.id, 'queued', 'running');
    await this.provideSecrets(request.action, launch, remote ?? LOCAL_SUPERVISOR);
    try {
      const result = await this.runtime.call<SessionSnapshot>('sessions.launch', launch);
      if (['failed', 'lost'].includes(result.session.state)) {
        this.store.transitionJob(job.id, job.state, 'failed', { error: result.session.error || 'Session is unavailable' });
        await this.updateSession(result.session);
        throw new Error(result.session.error || 'Session is unavailable');
      }
      this.store.transitionJob(job.id, job.state, 'succeeded', { result: { sessionId: launch.sessionId }, correlation: { pid: result.session.pid } });
      if (request.action === 'terminal.create' || request.action === 'agent.create') this.store.recordDirectory(launch.cwd);
      await this.stopArchived(); await this.updateSession(result.session); this.monitor(); return result;
    } catch (error) {
      const current = this.store.getJob(job.id)!;
      if (current.state === 'running') this.store.transitionJob(job.id, 'running', 'outcome-unknown', { error: (error as Error).message });
      throw Object.assign(error as Error, { code: current.state === 'failed' ? 'LAUNCH_FAILED' : 'LAUNCH_UNCERTAIN' });
    }
  }
  /** Brings one session's status onto its item. Reports whether it wrote, so a caller holding `seen` reads again. */
  private async updateSession(session: SessionRecord, seen?: Awaited<ReturnType<WorkspaceControl['read']>>): Promise<boolean> {
    const state = seen ?? await this.control.read(), node = findById(state.nodes, session.nodeId);
    if (!node) return false; // Deleting a map item never terminates the process.
    const resource = findById(state.resources, node.resourceId);
    if (resource?.data.sessionId !== session.id) return false; // Ignore old processes after a native resume.
    const commands: WorkspaceCommand[] = [];
    let nativeKey: string | undefined;
    if (session.native?.switched && session.state === 'running' && !session.stopRequestedAt) this.onConversationSwitch?.(node.id, session.id, session.native.switched);
    if (session.quitOnCtrlC && session.state === 'exited' && node.acceptsContext) this.onCtrlCQuit?.(node.id, session.id);
    if (session.native) {
      const native = session.native;
      // The switch may give the item another conversation; this process no longer speaks for its identity.
      const data = native.switched ? resource.data : { ...resource.data, nativeSessionId: native.nativeSessionId, ...(native.readyAt ? { nativeStartedAt: native.readyAt } : {}),
        ...(native.model ? { currentModel: native.model } : {}), ...(native.effort ? { currentEffort: native.effort } : {}) };
      if (canonical(data) !== canonical(resource.data)) commands.push({ type: 'item.update', id: node.id, data });
      if (session.state === 'running') {
        const activity = native.status === 'working' ? 'working' : native.status === 'unknown' ? 'unknown' : 'idle';
        const attention = native.status === 'input' ? 'input' : native.status === 'error' ? 'error' : 'none';
        const disconnected = Boolean(session.error), attentionNote = nativeAttentionNote(native, disconnected);
        const pose = native.status === 'input' ? 'asking' : native.status === 'error' ? 'fallen' : undefined;
        // Only a change of native status writes: between changes an agent's own status on its node stands.
        nativeKey = `${native.status}:${native.input ?? ''}:${disconnected}`;
        if (this.nativeApplied.get(session.id) !== nativeKey && (node.activity !== activity || node.attention !== attention || node.attentionNote !== attentionNote)) commands.push({ type: 'node.update', id: node.id, activity, attention, ...(attentionNote ? { attentionNote } : {}), pose: pose ?? 'none',
          summary: native.status === 'input' ? 'Waiting for your input' : native.status === 'working' ? 'Codex is working' : native.status === 'error' ? disconnected ? 'Codex disconnected; resume to reconnect' : 'Codex reported an error; check its terminal' : native.status === 'unknown' ? 'Starting Codex…' : 'Ready for your next prompt' });
      }
      if (native.completionId) commands.push(...completionAttention(node, `codex:${session.id}:${native.completionId}`, 'Agent finished'));
    }
    if (!(node.acceptsContext && session.state === 'running')) { // Native hooks/status own running agent activity.
      const failed = Boolean(session.error) || ['lost', 'failed'].includes(session.state) || (session.state === 'exited' && session.exitCode !== 0 && !session.stopRequestedAt);
      const review = resource.data.launchMode === 'review';
      const activity = review && failed ? 'unknown' : session.state === 'running' ? (review ? 'working' : 'idle') : session.state === 'exited' ? (node.acceptsContext ? 'idle' : 'complete') : 'unknown';
      // A restart ends every process at once. That is no failure to fix, so it raises nothing: the item shows it has ended.
      const lost = session.state === 'lost', broke = failed && !lost;
      const attention = broke ? 'error' : 'none';
      const attentionNote = !broke ? undefined : review ? 'Review failed' : `${node.acceptsContext ? 'Agent' : 'Terminal'} ${session.state === 'exited' ? 'exited with an error' : 'stopped unexpectedly'}`;
      const findings = resource.data.findings as { sessionId?: unknown; summary?: unknown } | undefined;
      const finished = findings?.sessionId === session.id && typeof findings.summary === 'string' ? findings.summary : 'Review complete';
      const summary = session.error ?? (session.state === 'running' ? (review ? 'Reviewing changes' : 'Terminal running') : session.state === 'exited' ? (review && !failed ? finished : `Exited · ${session.exitCode ?? 'unknown'}`) : session.state);
      // An agent whose session is not running has ended, or fallen if it ended badly; plain terminals carry no pose unless the
      // session was lost, which every item shows alike. It travels with the status and never causes a write of its own.
      const pose = lost ? 'ended' : node.acceptsContext && session.state !== 'running' ? broke ? 'fallen' : 'ended' : undefined;
      if (node.activity !== activity || node.attention !== attention || node.attentionNote !== attentionNote || (session.state !== 'running' && node.summary !== summary)) commands.push({ type: 'node.update', id: node.id, activity, attention, ...(attentionNote ? { attentionNote } : {}), summary, pose: pose ?? 'none' });
      if (!node.acceptsContext && session.state === 'exited' && !failed && !session.stopRequestedAt) commands.push(...completionAttention(node, `session:${session.id}`, review ? 'Review ready' : 'Terminal finished', review ? 'neutral' : undefined));
    }
    const applied = () => { if (nativeKey) this.nativeApplied.set(session.id, nativeKey); else this.nativeApplied.delete(session.id); };
    if (!commands.length) { applied(); return false; }
    try {
      await this.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'sessions' }, commands });
      applied();
      await this.changed();
    } catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    return true;
  }
  /** Durable graph/session archive flags and Undermap are the stop intent. Reconcile
   * again after reconnect/startup; a failed stop must never silently lose that intent.
   * Undermap stops every session; archive stops agents and stop-on-archive sessions. */
  async stopArchived(sessions?: SessionRecord[], seen?: Awaited<ReturnType<WorkspaceControl['read']>>) {
    const state = seen ?? await this.control.read();
    const records = sessions ?? await this.runtime.call<SessionRecord[]>('sessions.list');
    for (const session of records) {
      if (!['starting', 'running'].includes(session.state)) continue;
      const node = findById(state.nodes, session.nodeId);
      const resource = findById(state.resources, node?.resourceId);
      const below = node && isBelow(node, state.nodes);
      if (!below && !session.stopOnArchive && resource?.data.provider !== 'claude') continue;
      const archived = below || session.archivedAt || state.nodes.some(alias => resource && alias.resourceId === resource.id && isArchived(alias, state.nodes));
      if (archived) await this.runtime.call('sessions.stop', { sessionId: session.id, preservePids: [process.pid] });
    }
  }
  monitor() {
    if (this.closed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.closed) return;
      this.observing = (async () => {
        try {
          // One read serves the whole pass; only a session that wrote reads the workspace again.
          const sessions = await this.runtime.call<SessionRecord[]>('sessions.list');
          let state = await this.control.read(); await this.stopArchived(sessions, state);
          for (const session of sessions) { if (this.closed) return; if (await this.updateSession(session, state)) state = await this.control.read(); }
          if (!this.closed) await this.onSessionsObserved?.(sessions, state);
        } catch { /* Reconcile again after reconnect. */ }
      })().finally(() => { this.observing = undefined; this.monitor(); });
    }, 1000);
  }
  recover(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (!this.recovering) this.recovering = this.recoverOnce().finally(() => { this.recovering = undefined; });
    return this.recovering;
  }
  private async recoverOnce() {
    await this.stopArchived();
    for (const candidate of this.store.listJobs().filter(job => ['terminal.create', 'terminal.resume', 'agent.create', 'agent.resume', 'review.create', 'review.resume'].includes(job.input.action) && ['queued', 'outcome-unknown'].includes(job.state))) {
      if (this.closed) return;
      // Another accepted request can settle a later job while this pass awaits
      // the supervisor. Re-read it before attempting its frozen launch identity.
      const job = this.store.getJob(candidate.id);
      if (!job || !['queued', 'outcome-unknown'].includes(job.state)) continue;
      // Retire pending legacy command replays instead of running them on upgrade.
      if (job.input.action === 'terminal.resume' && (job.input.arguments.launch as LaunchRequest)?.startupCommand) {
        const current = job.state === 'queued' ? this.store.transitionJob(job.id, 'queued', 'running') : job;
        this.store.transitionJob(job.id, current.state, 'failed', { error: 'Terminal startup replay was removed. Use New shell explicitly.' });
        continue;
      }
      try {
        const graph = await this.control.read(), node = findById(graph.nodes, job.input.nodeId);
        const resource = findById(graph.resources, node?.resourceId);
        if (node && ((resource?.data.provider === 'claude' && isArchived(node, graph.nodes)) || isBelow(node, graph.nodes))) {
          const current = job.state === 'queued' ? this.store.transitionJob(job.id, 'queued', 'running') : job;
          this.store.transitionJob(job.id, current.state, 'failed', { error: isBelow(node, graph.nodes) ? 'Session sent to Undermap before launch recovery; bring it back and resume explicitly.' : 'Session archived before launch recovery; restore and resume explicitly.' });
          continue;
        }
        const current = job.state === 'queued' ? this.store.transitionJob(job.id, 'queued', 'running') : job;
        const launch = job.input.arguments.launch as LaunchRequest, supervisorId = job.input.arguments.supervisorId;
        this.runtime.bind(launch.sessionId, typeof supervisorId === 'string' ? supervisorId : LOCAL_SUPERVISOR);
        await this.provideSecrets(job.input.action as PreparedSession['action'], launch, typeof supervisorId === 'string' ? supervisorId : LOCAL_SUPERVISOR);
        const result = await this.runtime.call<SessionSnapshot>('sessions.launch', launch);
        const failed = ['failed', 'lost'].includes(result.session.state);
        this.store.transitionJob(job.id, current.state, failed ? 'failed' : 'succeeded', { result: { sessionId: result.session.id }, error: failed ? result.session.error : undefined });
        await this.updateSession(result.session);
      } catch (error) {
        // A lost reply does not prove the supervisor rejected the launch. Keep
        // its identity eligible for reconciliation, including without a restart.
        const current = this.store.getJob(job.id);
        if (current && ['running', 'outcome-unknown'].includes(current.state)) this.store.transitionJob(job.id, current.state, 'outcome-unknown', { error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (this.store.listJobs().some(job => ['terminal.create', 'terminal.resume', 'agent.create', 'agent.resume', 'review.create', 'review.resume'].includes(job.input.action))) this.monitor();
  }
  async close() { this.closed = true; clearTimeout(this.timer); clearTimeout(this.resendRetry); for (const reader of this.hookReaders.values()) reader.stop(); this.hookReaders.clear(); this.unwatchGoals(); this.runtime.close(); await Promise.allSettled([...this.inflight.values(), ...this.restarting.values(), ...(this.observing ? [this.observing] : []), ...(this.recovering ? [this.recovering] : [])]); }
}
