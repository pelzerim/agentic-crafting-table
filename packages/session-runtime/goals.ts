import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { RuntimeJournal } from './journal.ts';
import { FROM_TABLE } from './prompt-input.ts';
import { OWN_BACKGROUND_WORK } from './protocol.ts';
import type { BackgroundWork, GoalCheck, GoalEvent, GoalRecord, GoalSignal, GoalStopReason, LaunchRequest, NativeAgentState, SessionRecord, SessionTurn } from './protocol.ts';

/** The end of a check's output that is kept: what the agent is told and what decides "no progress". */
export const CHECK_OUTPUT_BYTES = 16 * 1024;
/** The end of the kept output that goes into the agent's next instruction. */
const INSTRUCTION_OUTPUT_CHARACTERS = 4000;
/** How long a check's process group gets after SIGTERM before SIGKILL. */
const CHECK_KILL_GRACE_MS = 2000;

/** What the agent's guide and every goal instruction say about a goal. */
export const GOAL_RULES = 'A check command decides when this goal is met, never your own statement: the goal is met when the check exits with 0, and it runs each time your turn ends. Do not stop the terminal multiplexer or the session supervisor that run you; they are not yours to stop.';

export interface CheckOutput { exitCode: number | null; timedOut: boolean; output: string; truncated?: boolean }

/** Runs a check's argument list without a shell, in `cwd`, keeping the end of its combined output. On timeout its whole
 * process group is ended. */
export function runCheck(check: GoalCheck, cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<CheckOutput> {
  return new Promise(resolve => {
    let output = Buffer.alloc(0), truncated = false, timedOut = false;
    const child = spawn(check.argv[0], check.argv.slice(1), { cwd, env, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (chunk: Buffer) => {
      output = Buffer.concat([output, chunk]);
      if (output.length > CHECK_OUTPUT_BYTES) { output = output.subarray(output.length - CHECK_OUTPUT_BYTES); truncated = true; }
    };
    const signalGroup = (signal: NodeJS.Signals) => { try { if (child.pid) process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal); } catch { /* Already ended. */ } };
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => { timedOut = true; signalGroup('SIGTERM'); killTimer = setTimeout(() => signalGroup('SIGKILL'), CHECK_KILL_GRACE_MS); }, check.timeoutSeconds * 1000);
    const abandoned = () => signalGroup('SIGKILL');
    signal?.addEventListener('abort', abandoned, { once: true });
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    child.on('error', error => { clearTimeout(timer); resolve({ exitCode: null, timedOut: false, output: `The check could not start: ${error.message}` }); });
    child.on('close', code => {
      clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener('abort', abandoned);
      // A multi-byte character cut at the start of the kept end is dropped rather than shown broken.
      const text = output.toString('utf8').replace(/^�+/, '');
      resolve({ exitCode: timedOut ? null : code, timedOut, output: text, ...(truncated ? { truncated } : {}) });
    });
  });
}

/** The launch that starts a session's process again on its conversation, or undefined when nothing says how. */
export function continuationLaunch(request: LaunchRequest, record: Pick<SessionRecord, 'native'>, conversationId?: string): LaunchRequest | undefined {
  if (request.native) {
    const thread = record.native?.switched?.nativeSessionId ?? record.native?.nativeSessionId ?? request.native.nativeSessionId;
    if (!thread) return undefined;
    return { ...request, native: { ...request.native, initialPrompt: undefined, nativeSessionId: thread, contextDelivered: true } };
  }
  if (!request.continueArgs) return undefined;
  // The conversation the hooks follow now replaces the one the process was launched on.
  const args = conversationId && request.continueArgs[0] === '--resume' ? ['--resume', conversationId, ...request.continueArgs.slice(2)] : request.continueArgs;
  return { ...request, args };
}

/** What a Claude Code hook event says about the turn, from the fields the hook command reports. */
export function hookGoalSignal(event: { event?: unknown; notificationType?: unknown; toolName?: unknown; switched?: unknown }): GoalSignal | undefined {
  if (event.switched) return undefined;
  switch (event.event) {
    case 'SessionStart': return 'ready';
    case 'UserPromptSubmit': return 'working';
    case 'Stop': return 'turn-ended';
    case 'StopFailure': return 'turn-failed';
    case 'PermissionRequest': return 'asking';
    case 'Notification': return event.notificationType === 'permission_prompt' ? 'asking' : undefined;
    case 'PreToolUse': return event.toolName === 'AskUserQuestion' ? 'asking' : 'tool-used';
    case 'SubagentToolStart': return 'tool-used';
    default: return undefined;
  }
}

/** The agent's own unfinished background work a turn end reports: shells, subagents and workflows whose status says they
 * run, with the label its hook kept. One without a status cannot tell, and is not counted. */
export function runningBackgroundWork(event: { backgroundTasks?: unknown }): BackgroundWork[] {
  if (!Array.isArray(event.backgroundTasks)) return [];
  return event.backgroundTasks.slice(0, 20).flatMap(task => {
    const { type, status, label } = (task ?? {}) as { type?: unknown; status?: unknown; label?: unknown };
    if (typeof type !== 'string' || !OWN_BACKGROUND_WORK.includes(type) || (status !== 'running' && status !== 'pending')) return [];
    return [{ type, ...(typeof label === 'string' && label ? { label: label.slice(0, 120) } : {}) }];
  });
}
/** A session's turn after `signal`, or undefined when the signal does not change it. A tool use says nothing about the
 * turn. A session start counts only when no turn is open: one in the middle of a turn (an auto-compact after a question was
 * answered, or while background work the turn end reported still runs) has not ended it. */
export function nextTurn(previous: SessionTurn | undefined, signal: GoalSignal, background: BackgroundWork[], at: string): SessionTurn | undefined {
  const open = previous && !(previous.signal === 'ready' || previous.signal === 'turn-failed' || (previous.signal === 'turn-ended' && !previous.background));
  if (signal === 'tool-used' || (signal === 'ready' && open)) return undefined;
  return { signal, sequence: (previous?.sequence ?? 0) + 1, at, ...(signal === 'turn-ended' && background.length ? { background: background.length } : {}) };
}
/** How many events a goal keeps. */
export const GOAL_EVENTS_KEPT = 30;
const backgroundText = (tasks: BackgroundWork[]) => `${tasks.length} background ${tasks.length === 1 ? 'task' : 'tasks'}: ${tasks.map(task => task.label ? `${task.type} ${task.label}` : task.type).join('; ')}`;

/** What a change of a native (Codex) status says about the turn. */
export function nativeGoalSignals(previous: NativeAgentState | undefined, next: NativeAgentState): GoalSignal[] {
  const signals: GoalSignal[] = [];
  if (next.readyAt && !previous?.readyAt) signals.push('ready');
  if (next.status !== previous?.status) {
    if (next.status === 'working') signals.push('working');
    if (next.status === 'input') signals.push('asking');
  }
  if (next.completionId && next.completionId !== previous?.completionId) signals.push('turn-ended');
  return signals;
}

/** What the agent is given after a check that did not pass. */
export function goalInstruction(goal: GoalRecord, result: CheckOutput) {
  const outcome = result.timedOut ? `did not finish within ${goal.check.timeoutSeconds} seconds` : result.exitCode === null ? 'did not run' : `exited with ${result.exitCode}`;
  const tail = result.output.slice(-INSTRUCTION_OUTPUT_CHARACTERS);
  return [`Goal: ${goal.text}`, '', `Check: ${goal.check.argv.join(' ')} ${outcome} (instruction ${goal.iterations} of at most ${goal.limits.iterations}).`,
    tail ? `End of its output:\n${tail}` : 'It printed nothing.', '', GOAL_RULES].join('\n');
}
export const GOAL_REQUEST = `${FROM_TABLE} Keep working toward your goal; the pasted check result says where it stands:`;

export interface GoalHost {
  /** The wall clock, for times saved and shown and for the time between two supervisor runs. */
  now(): number;
  /** A clock that never goes back, for the hours limit within one supervisor run. */
  monotonic(): number;
  /** The session as this supervisor's journal has it, or undefined when it has no record of it. */
  session(sessionId: string): { nodeId: string; cwd: string; state: SessionRecord['state'] } | undefined;
  /** Runs a check; `signal` aborts when the loop closes, and the check is then ended. */
  /** `sessionId` is the session checked; the check sees it as `ACT_SESSION_ID`. */
  runCheck(check: GoalCheck, cwd: string, signal: AbortSignal, sessionId: string): Promise<CheckOutput>;
  /** Types a prompt into the session's terminal and submits it. */
  prompt(sessionId: string, request: string, details: string): Promise<void>;
  /** Whether the session's launch says how to start it again on its conversation. */
  canContinue(sessionId: string): boolean;
  /** Whether the session's CLI asks the person before acting: false only for a launch without permission prompts. */
  asksPermission(sessionId: string): boolean;
  /** Whether the session's hooks report each tool the agent uses: Claude's do, Codex's native status does not. */
  reportsToolUse(sessionId: string): boolean;
  /** Starts the session's process again on its conversation; false when it cannot. */
  continueSession(sessionId: string): boolean;
  changed(goal: GoalRecord): void;
}
/** How long the loop waits before it checks after an error end or starts a dead process again: the first, second and every
 * later failure in a row. */
export const FAILURE_BACKOFF_MS = [30_000, 120_000, 600_000];
/** The shortest time from one instruction to the check before the next: an agent that ends its turn at once, its work
 * still running, does not use up the goal's instructions before that work lands. */
export const INSTRUCTION_INTERVAL_MS = 30_000;
/** How long a turn end that reports background work still running waits for the turn that work wakes before the check
 * runs anyway; never more than a third of the goal's remaining hours. */
export const BACKGROUND_WAIT_MS = 2 * 60_000;
/** Error ends in a row that stop a goal. */
const ERROR_ENDS_LIMIT = 3;
/** How long an instruction may go without the agent starting to work on it before it is typed once more, and again before
 * the goal stops. */
export const ACKNOWLEDGE_MS = 60_000;
/** How long a goal stays paused after a notice that the machine stops, when the machine keeps running. */
export const INTERRUPTION_HOLD_MS = 10 * 60_000;
/** What an agent is told when its machine is about to stop. */
export function stoppingInstruction(goal: GoalRecord, stopsAt: string) {
  return [`Goal: ${goal.text}`, '', `This machine stops at ${stopsAt}, in about two minutes. Stop at a safe point now: finish or undo the edit you are making and save your work, then end your turn. Start nothing long. The goal continues after the machine starts again.`].join('\n');
}
export const STOPPING_REQUEST = `${FROM_TABLE} The machine you run on is about to stop:`;
export interface GoalLoopOptions {
  /** How long a goal stays paused after a notice that the machine stops, when the machine keeps running. */
  interruptionHoldMs?: number;
  failureBackoffMs?: number[];
  acknowledgeMs?: number;
  /** How long an agent that said it is ready gets to start a turn by itself before it is given the goal. */
  readyDelayMs?: number;
  instructionIntervalMs?: number;
  backgroundWaitMs?: number;
}
type GoalInput = { sessionId: string; text: string; check: GoalCheck; limits: GoalRecord['limits']; byAgent?: boolean };
/** Holds the item's one goal: proposed, running or paused. */
const isActive = (goal: GoalRecord) => goal.state === 'proposed' || goal.state === 'running' || goal.state === 'paused';
/** Runs: listens to turns, counts hours and continues processes. A proposed goal does none of that. */
const isRunning = (goal: GoalRecord) => goal.state === 'running' || goal.state === 'paused';

/**
 * Drives every goal of one supervisor (BOX-GOAL-01 … -07). A goal belongs to an item and acts on the process its
 * session runs; it knows nothing about the machine. Its state is in the supervisor's journal, so a restarted
 * supervisor continues it.
 */
export class GoalLoop {
  private journal: Pick<RuntimeJournal, 'saveGoal' | 'goals' | 'noteGoalElapsed'>;
  private host: GoalHost;
  private readyDelayMs: number;
  private goals = new Map<string, GoalRecord>();
  /** Per goal: the hours already spent when this run began counting it, and the monotonic time it began. */
  private elapsedFrom = new Map<string, { elapsedMs: number; at: number }>();
  /** The last thing each session's hooks or status said about its turn, while its process runs. */
  private turns = new Map<string, GoalSignal>();
  private checking = new Set<string>();
  private readyTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private failureBackoffMs: number[];
  private acknowledgeMs: number;
  private interruptionHoldMs: number;
  private instructionIntervalMs: number;
  private backgroundWaitMs: number;
  /** Instructions typed and not yet followed by a sign that the agent works on them, per goal. */
  private unacknowledged = new Map<string, ReturnType<typeof setTimeout>>();
  private work = new Set<Promise<void>>();
  private closed = false;
  private closing = new AbortController();
  constructor(journal: Pick<RuntimeJournal, 'saveGoal' | 'goals' | 'noteGoalElapsed'>, host: GoalHost, options: GoalLoopOptions = {}) {
    this.journal = journal; this.host = host; this.readyDelayMs = options.readyDelayMs ?? 2000; this.failureBackoffMs = options.failureBackoffMs ?? FAILURE_BACKOFF_MS; this.acknowledgeMs = options.acknowledgeMs ?? ACKNOWLEDGE_MS; this.interruptionHoldMs = options.interruptionHoldMs ?? INTERRUPTION_HOLD_MS;
    this.instructionIntervalMs = options.instructionIntervalMs ?? INSTRUCTION_INTERVAL_MS; this.backgroundWaitMs = options.backgroundWaitMs ?? BACKGROUND_WAIT_MS;
    for (const goal of journal.goals()) {
      this.goals.set(goal.id, goal);
      // Across a restart the wall-clock time in between counts, never less than nothing.
      const since = (at: string | undefined) => Math.max(0, host.now() - Date.parse(at ?? goal.startedAt));
      this.elapsedFrom.set(goal.id, { elapsedMs: goal.elapsedMs !== undefined ? goal.elapsedMs + since(goal.elapsedAt) : since(goal.startedAt), at: host.monotonic() });
    }
  }
  set(input: GoalInput): GoalRecord {
    const session = this.host.session(input.sessionId);
    if (!session) throw Object.assign(new Error('Session not found'), { code: 'SESSION_NOT_FOUND' });
    if (!['starting', 'running'].includes(session.state)) throw new Error('Start the agent before giving it a goal.');
    const current = this.activeForNode(session.nodeId);
    // An agent changing its goal makes a new one, proposed like any other it sets.
    if (current && !input.byAgent) throw new Error('This agent already has a goal. Stop it before setting another.');
    if (current) this.end(current, 'stopped', 'replaced');
    const at = new Date(this.host.now()).toISOString();
    const goal = this.save({ id: randomUUID(), nodeId: session.nodeId, sessionId: input.sessionId, text: input.text, check: input.check, limits: input.limits,
      state: 'proposed', iterations: 0, repeats: 0, startedAt: at, updatedAt: at });
    return input.byAgent && this.host.asksPermission(input.sessionId) ? goal : this.start(goal);
  }
  /** The person confirmed the goal an agent proposed: it runs from now. */
  confirm(sessionId: string) {
    const goal = this.forSession(sessionId);
    if (goal?.state !== 'proposed') throw new Error('This agent has no proposed goal to confirm.');
    this.elapsedFrom.set(goal.id, { elapsedMs: 0, at: this.host.monotonic() });
    return this.start(this.save({ ...goal, startedAt: new Date(this.host.now()).toISOString() }));
  }
  private start(goal: GoalRecord) {
    const session = this.host.session(goal.sessionId), turn = this.turns.get(goal.sessionId), starting = session?.state === 'starting';
    const running = this.save({ ...goal, state: turn === 'asking' ? 'paused' : 'running', ...(starting ? { awaitingReady: true } : {}) });
    if (!starting && turn !== 'working' && turn !== 'asking') this.evaluate(running.id);
    return running;
  }
  stop(sessionId: string) {
    const goal = this.forSession(sessionId);
    return goal && isActive(goal) ? this.end(goal, 'stopped', 'person') : goal;
  }
  /** The item's running goal, or the last one it had. */
  status(sessionId: string) { return this.forSession(sessionId); }
  list(after = 0) { return [...this.goals.values()].filter(goal => goal.revision > after).sort((a, b) => a.revision - b.revision); }
  /** `background`: on a turn end, the agent's own background work its hooks report still running. */
  signal(sessionId: string, signal: GoalSignal, conversationId?: string, background: BackgroundWork[] = []) {
    if (signal === 'tool-used') {
      const goal = this.activeForSession(sessionId);
      if (goal && !goal.toolUsedSinceCheck) this.save({ ...goal, toolUsedSinceCheck: true });
      return;
    }
    if (signal !== 'ready' || this.turns.get(sessionId) !== 'working') this.turns.set(sessionId, signal);
    let goal = this.activeForSession(sessionId);
    if (!goal) return;
    if (conversationId && conversationId !== goal.conversationId) goal = this.save({ ...goal, conversationId });
    if (goal.interruptedAt) return;
    if (signal === 'ready') {
      if (goal.awaitingReady) { this.save({ ...goal, awaitingReady: false }); this.kickAfterReady(goal.id); }
      return;
    }
    this.cancelKick(goal.id); this.acknowledged(goal.id);
    const settled = { ...goal, awaitingReady: false, waitingFor: undefined };
    if (signal === 'turn-failed') {
      const failed = this.save({ ...settled, errorEnds: (goal.errorEnds ?? 0) + 1, failures: (goal.failures ?? 0) + 1 });
      if (failed.errorEnds! >= ERROR_ENDS_LIMIT) this.end(failed, 'stopped', 'agent-errors');
      else this.after(failed, () => this.evaluate(failed.id));
      return;
    }
    if (signal === 'turn-ended' && (goal.errorEnds || goal.failures)) Object.assign(settled, { errorEnds: 0, failures: 0 });
    if (signal === 'asking') { if (goal.state !== 'paused' || goal.awaitingReady) this.save({ ...settled, state: 'paused' }); return; }
    if (signal === 'turn-ended' && background.length) {
      this.save(this.noted({ ...settled, state: 'running', waitingFor: { since: new Date(this.host.now()).toISOString(), tasks: background } }, 'waiting', backgroundText(background)));
      this.kick(goal.id, Math.min(this.backgroundWaitMs, Math.max(0, (goal.limits.hours * 3600_000 - this.elapsed(goal.id)) / 3)));
      return;
    }
    if (goal.state === 'paused' || goal.awaitingReady || goal.waitingFor || settled.failures !== goal.failures) this.save({ ...settled, state: 'running' });
    if (signal === 'turn-ended') this.evaluate(goal.id);
  }
  /** The person typed a decisive key in the agent's terminal: an answer to what it asked. */
  personTyped(sessionId: string) {
    const goal = this.activeForSession(sessionId);
    if (goal?.state === 'paused' && !goal.agentStoppedAt && !goal.interruptedAt) this.save({ ...goal, state: 'running' });
  }
  /** The machine says it stops at `stopsAt`: every running goal pauses and its agent is told to stop at a safe point. After
   * the supervisor starts again `resume` continues them; when the machine keeps running they run again after the hold. */
  machineStopping(stopsAt: string) {
    const at = new Date(this.host.now()).toISOString();
    for (const goal of [...this.goals.values()].filter(isRunning)) {
      if (goal.agentStoppedAt || goal.interruptedAt) continue;
      this.cancelKick(goal.id); this.acknowledged(goal.id);
      const paused = this.save({ ...goal, state: 'paused', interruptedAt: at });
      if (this.turns.has(paused.sessionId) && this.host.session(paused.sessionId)?.state === 'running')
        void this.host.prompt(paused.sessionId, STOPPING_REQUEST, stoppingInstruction(paused, stopsAt)).catch(() => {});
    }
  }
  /** The person resumed a goal paused because its agent was stopped: it goes on with the agent's process, started again
   * at once when it has ended. */
  resumeGoal(sessionId: string) {
    const goal = this.forSession(sessionId);
    if (goal?.state !== 'paused' || !goal.agentStoppedAt) throw new Error('This goal is not paused by a stopped agent.');
    const session = this.host.session(goal.sessionId), resumed = this.save({ ...goal, agentStoppedAt: undefined, state: 'running' });
    if (session && ['starting', 'running'].includes(session.state)) return this.start(resumed);
    const counted = this.host.canContinue(goal.sessionId) ? this.count(resumed) : this.end(resumed, 'stopped', 'not-continued');
    if (counted?.state === 'running' && !this.host.continueSession(goal.sessionId)) return this.end(counted, 'stopped', 'not-continued');
    return this.goals.get(goal.id)!;
  }
  /** A new process of the item was launched on this supervisor: its goal moves to it. */
  sessionLaunched(sessionId: string, nodeId: string) {
    const goal = this.activeForNode(nodeId);
    if (!goal || goal.sessionId === sessionId) return;
    this.cancelKick(goal.id); this.acknowledged(goal.id);
    this.save({ ...goal, agentStoppedAt: undefined, sessionId, generation: (goal.generation ?? 0) + 1, ...(isRunning(goal) ? { awaitingReady: true, state: 'running' as const } : {}) });
  }
  /** The person stopped the session (through the supervisor, or by ending it in its terminal), or the app closed it: the
   * goal pauses, without Needs me, until the item's next process or the person resumes it. */
  sessionStopped(sessionId: string) {
    const goal = this.activeForSession(sessionId);
    if (goal && !goal.agentStoppedAt) { this.cancelKick(goal.id); this.save({ ...goal, state: 'paused', awaitingReady: undefined, agentStoppedAt: new Date(this.host.now()).toISOString() }); }
  }
  /** The session's process ended. True when the goal starts it again, after its backoff, and counts it; the caller shows
   * the session as starting meanwhile. One the person ended in its terminal is not started again. */
  processEnded(sessionId: string, ended: { byPerson?: boolean } = {}): boolean {
    this.turns.delete(sessionId);
    if (ended.byPerson) this.sessionStopped(sessionId);
    const goal = this.activeForSession(sessionId);
    if (!goal || goal.agentStoppedAt || goal.interruptedAt) return false;
    this.cancelKick(goal.id);
    // Started again and ended before it said it was ready: starting it once more would only repeat that.
    if (goal.awaitingReady || !this.host.canContinue(sessionId)) { this.end(goal, 'stopped', 'not-continued'); return false; }
    const counted = this.count(goal);
    if (!counted) return false;
    const failed = this.save({ ...counted, failures: (counted.failures ?? 0) + 1 });
    this.after(failed, () => { const now = this.goals.get(failed.id); if (now && isRunning(now) && now.sessionId === sessionId && !this.host.continueSession(sessionId)) this.end(now, 'stopped', 'not-continued'); });
    return true;
  }
  /** The process started again for the goal did not start. */
  continuationFailed(sessionId: string) {
    const goal = this.activeForSession(sessionId);
    if (goal) this.end(goal, 'stopped', 'not-continued');
  }
  /** After the supervisor started: every running goal whose process is gone is continued. */
  resume() {
    for (const interrupted of [...this.goals.values()].filter(goal => isRunning(goal) && goal.interruptedAt)) this.save({ ...interrupted, interruptedAt: undefined, state: 'running' });
    for (const goal of [...this.goals.values()].filter(isRunning)) {
      const session = this.host.session(goal.sessionId);
      if (!session || goal.agentStoppedAt || ['starting', 'running'].includes(session.state)) continue;
      if (!this.host.canContinue(goal.sessionId)) { this.end(goal, 'stopped', 'not-continued'); continue; }
      if (this.count(goal) && !this.host.continueSession(goal.sessionId)) this.end(this.goals.get(goal.id)!, 'stopped', 'not-continued');
    }
    this.tick();
  }
  /** Stops every goal past its hours, and notes the hours of the others for a supervisor that starts after this one. */
  tick() {
    const at = new Date(this.host.now()).toISOString();
    for (const goal of [...this.goals.values()].filter(isRunning)) {
      if (this.hoursUp(goal)) { this.end(goal, 'stopped', 'hours'); continue; }
      if (goal.interruptedAt && this.host.now() - Date.parse(goal.interruptedAt) >= this.interruptionHoldMs) {
        const resumed = this.save({ ...goal, interruptedAt: undefined, state: 'running' });
        if (this.turns.get(resumed.sessionId) !== 'working') this.evaluate(resumed.id);
        continue;
      }
      const noted = { ...goal, elapsedMs: this.elapsed(goal.id), elapsedAt: at };
      this.journal.noteGoalElapsed(goal.id, noted.elapsedMs, at); this.goals.set(goal.id, noted);
    }
  }
  /** Resolves when no check, instruction or start after a ready agent is pending. */
  async settled() {
    while (this.work.size || this.readyTimers.size) {
      if (this.work.size) await Promise.allSettled([...this.work]);
      else await new Promise(resolve => setTimeout(resolve, Math.min(this.readyDelayMs, 50) + 1));
    }
  }
  close() { this.closed = true; this.closing.abort(); for (const timer of this.unacknowledged.values()) clearTimeout(timer); this.unacknowledged.clear(); for (const timer of this.readyTimers.values()) clearTimeout(timer); this.readyTimers.clear(); }

  /** Counts a process started again for the goal; undefined when the iteration limit stopped it instead. */
  private count(goal: GoalRecord) {
    if (goal.iterations >= goal.limits.iterations) { this.end(goal, 'stopped', 'iterations'); return undefined; }
    this.acknowledged(goal.id);
    return this.save({ ...goal, iterations: goal.iterations + 1, generation: (goal.generation ?? 0) + 1, awaitingReady: true, state: 'running' });
  }
  /** Runs `next` after the backoff of the goal's failures in a row; a ready kick, a move or the end of the goal cancels it. */
  private after(goal: GoalRecord, next: () => void) {
    this.cancelKick(goal.id);
    const delay = this.failureBackoffMs[Math.min((goal.failures ?? 1) - 1, this.failureBackoffMs.length - 1)];
    const timer = setTimeout(() => { this.readyTimers.delete(goal.id); next(); }, delay);
    timer.unref?.(); this.readyTimers.set(goal.id, timer);
  }
  private elapsed(goalId: string) {
    const from = this.elapsedFrom.get(goalId);
    return from ? from.elapsedMs + this.host.monotonic() - from.at : 0;
  }
  private hoursUp(goal: GoalRecord) { return this.elapsed(goal.id) >= goal.limits.hours * 3600_000; }
  private kickAfterReady(goalId: string) { this.kick(goalId, this.readyDelayMs); }
  /** Checks after `ms`, unless a signal of the agent's turn comes first. */
  private kick(goalId: string, ms: number, paced = false) {
    this.cancelKick(goalId);
    const timer = setTimeout(() => { this.readyTimers.delete(goalId); this.evaluate(goalId, paced); }, ms);
    timer.unref?.(); this.readyTimers.set(goalId, timer);
  }
  private cancelKick(goalId: string) { clearTimeout(this.readyTimers.get(goalId)); this.readyTimers.delete(goalId); }
  /** Runs the check; met, stopped on a limit, or the agent is given the result. */
  private evaluate(goalId: string, paced = false) {
    if (this.closed || this.checking.has(goalId)) return;
    const instructedAt = this.goals.get(goalId)?.instructedAt;
    const wait = paced || !instructedAt ? 0 : Date.parse(instructedAt) + this.instructionIntervalMs - this.host.now();
    if (wait > 0) { this.kick(goalId, wait, true); return; }
    this.checking.add(goalId);
    const work = this.check(goalId).catch(error => { process.stderr.write(`A goal check failed to run: ${(error as Error).message}\n`); })
      .finally(() => { this.checking.delete(goalId); this.work.delete(work); });
    this.work.add(work);
  }
  private async check(goalId: string) {
    const before = this.goals.get(goalId);
    if (!before || before.state !== 'running') return;
    if (this.hoursUp(before)) { this.end(before, 'stopped', 'hours'); return; }
    const session = this.host.session(before.sessionId);
    if (!session) return;
    const result = await this.host.runCheck(before.check, session.cwd, this.closing.signal, before.sessionId);
    const goal = this.goals.get(goalId);
    // The process ended, moved or was instructed while the check ran: its result belongs to no current turn.
    if (this.closed || !goal || goal.state !== 'running' || goal.awaitingReady || goal.sessionId !== before.sessionId || goal.iterations !== before.iterations || goal.generation !== before.generation) return;
    const lastCheck = { exitCode: result.exitCode, timedOut: result.timedOut, at: new Date(this.host.now()).toISOString(), tail: result.output.slice(-INSTRUCTION_OUTPUT_CHARACTERS) };
    const seen = this.noted({ ...goal, waitingFor: undefined }, 'checked', result.timedOut ? 'the check timed out' : result.exitCode === null ? 'the check did not run' : `the check exited with ${result.exitCode}`);
    if (result.exitCode === 0 && !result.timedOut) { this.end({ ...seen, lastCheck }, 'met'); return; }
    // Numbers are left out: test runners print durations and times that differ on every run of the same failure.
    const lastOutputHash = createHash('sha256').update(`${result.exitCode}:${result.timedOut}:${result.output.replace(/\d+(?:[.,:]\d+)*/g, '#')}`).digest('hex');
    // A turn without progress: the agent used no tool and the check said what it said before. Output alone never
    // decides it, so a check that prints nothing does not stop an agent that works.
    const idle = goal.lastOutputHash !== undefined && lastOutputHash === goal.lastOutputHash && !goal.toolUsedSinceCheck && this.host.reportsToolUse(goal.sessionId);
    const repeats = idle ? goal.repeats + 1 : 0, checked = { ...seen, lastCheck, lastOutputHash, repeats, toolUsedSinceCheck: false };
    if (repeats >= goal.limits.repeats) { this.end(checked, 'stopped', 'repeats'); return; }
    if (goal.iterations >= goal.limits.iterations) { this.end(checked, 'stopped', 'iterations'); return; }
    const instructed = this.save(this.noted({ ...checked, iterations: goal.iterations + 1, instructedAt: new Date(this.host.now()).toISOString() }, 'instructed', `instruction ${goal.iterations + 1}`)), details = goalInstruction(instructed, result);
    try { await this.host.prompt(instructed.sessionId, GOAL_REQUEST, details); this.awaitWork(instructed, details, false); }
    catch {
      // Not typed: not counted. The goal is given again once the agent says it is ready; a process that ended meanwhile
      // was already counted and is started again by its own path.
      const after = this.goals.get(goalId);
      if (after && after.state === 'running' && !after.awaitingReady && after.iterations === instructed.iterations) this.save({ ...after, iterations: goal.iterations, awaitingReady: true });
    }
  }
  /** Types the instruction once more when the agent has not started on it in time; stops the goal when it still has not. */
  private awaitWork(goal: GoalRecord, details: string, retried: boolean) {
    this.acknowledged(goal.id);
    const timer = setTimeout(() => {
      this.unacknowledged.delete(goal.id);
      const now = this.goals.get(goal.id);
      if (!now || now.state !== 'running' || now.generation !== goal.generation || now.sessionId !== goal.sessionId) return;
      if (retried) { this.end(now, 'stopped', 'not-responding'); return; }
      void this.host.prompt(now.sessionId, GOAL_REQUEST, details).catch(() => {});
      this.awaitWork(now, details, true);
    }, this.acknowledgeMs);
    timer.unref?.(); this.unacknowledged.set(goal.id, timer);
  }
  /** The goal with one more event in its journal, keeping the last GOAL_EVENTS_KEPT. */
  private noted<T extends Pick<GoalRecord, 'events'>>(goal: T, event: GoalEvent['event'], detail: string): T {
    return { ...goal, events: [...(goal.events ?? []), { at: new Date(this.host.now()).toISOString(), event, detail }].slice(-GOAL_EVENTS_KEPT) };
  }
  private acknowledged(goalId: string) { clearTimeout(this.unacknowledged.get(goalId)); this.unacknowledged.delete(goalId); }
  private end(goal: GoalRecord, state: 'met' | 'stopped', stopReason?: GoalStopReason) {
    this.cancelKick(goal.id); this.acknowledged(goal.id);
    return this.save({ ...goal, awaitingReady: undefined, state, ...(stopReason ? { stopReason } : {}), endedAt: new Date(this.host.now()).toISOString() });
  }
  private save(goal: Omit<GoalRecord, 'revision' | 'updatedAt'> & { revision?: number; updatedAt?: string }) {
    if (!this.elapsedFrom.has(goal.id)) this.elapsedFrom.set(goal.id, { elapsedMs: 0, at: this.host.monotonic() });
    const at = new Date(this.host.now()).toISOString();
    const saved = this.journal.saveGoal({ ...goal, updatedAt: at, elapsedMs: this.elapsed(goal.id), elapsedAt: at });
    for (const [id, other] of this.goals) if (other.nodeId === saved.nodeId && id !== saved.id && !isActive(other)) this.goals.delete(id);
    this.goals.set(saved.id, saved); this.host.changed(saved);
    return saved;
  }
  private activeForNode(nodeId: string) { return [...this.goals.values()].find(goal => goal.nodeId === nodeId && isActive(goal)); }
  private activeForSession(sessionId: string) { return [...this.goals.values()].find(goal => goal.sessionId === sessionId && isRunning(goal)); }
  private forSession(sessionId: string) {
    const nodeId = this.host.session(sessionId)?.nodeId;
    const goals = [...this.goals.values()].filter(goal => goal.sessionId === sessionId || goal.nodeId === nodeId);
    return goals.find(isActive) ?? goals.sort((a, b) => b.revision - a.revision)[0];
  }
}
