/** Background work a Claude process still runs after its main turn: background
 * subagents, shells, Monitor watchers and similar tasks. Claude Code reports the
 * in-flight set as `background_tasks` on Stop/SubagentStop hooks; a background
 * Agent launch (PostToolUse `status: "async_launched"`) and SubagentStop are the
 * incremental signals older versions without that snapshot still provide.
 *
 * A teammate is reported as running for the life of its session, idle or not, so
 * its task alone says nothing. What its agent last did decides: a TeammateIdle
 * hook marks it idle, a tool hook shows it in flight or just finished. Signals are
 * keyed by teammate name and matched to a task of that name when the snapshot
 * gives one; otherwise they are counted against the number of teammate tasks.
 *
 * A foreground subagent is in no snapshot. While the main turn is active its own
 * tool hooks are the only sign of it: `helpers` keeps the last one per agent id
 * until its SubagentStop or the end of the turn. */
export type BackgroundTask = { id: string; kind: string; name?: string };
export type BackgroundSnapshotEntry = { id: string; type: string; status?: string; name?: string };
export type TeammateSignal = { key: string; at: number; state: 'tool' | 'quiet' | 'idle' };
export type HelperSignal = { id: string; at: number; state: 'tool' | 'quiet' };
/** `team.at` is when the teammates last had a reason to be working: first seen, or messaged by the main thread. */
export type BackgroundState = { tasks: BackgroundTask[]; ended: string[]; snapshotAt: number; turnEnded: boolean; observedAt: number; team?: { at: number; signals: TeammateSignal[] }; waking?: boolean; helpers?: HelperSignal[];
  /** The main thread's shell commands as one stretch: when the first started, how many are in flight, when the last ended. */
  shell?: { since: number; running: number; until?: number }; compacting?: boolean;
  /** The session's current task list by id, the model it started on and runs on now, and whether its working directory is a Claude worktree. */
  list?: { created: string[]; done: string[] }; model?: { first: string; now: string }; worktree?: boolean;
  /** The permission mode the main thread's last hook reported. */
  permissionMode?: string;
  /** When each agent's own hooks were last seen, kept past the end of the main turn (AGENT-HANDOFF-01). */
  seen?: Record<string, number>;
  /** Names of teammate tasks the session listed and then no longer did: they ended. */
  endedTeammates?: string[];
  /** What the agent said it waits for in its current turn, and the turn end from which that holds the item (AGENT-07f). */
  wait?: AgentWait;
  /** Who started the current turn: the person, or Claude Code for background work, a teammate's message or a wakeup. */
  turnStartedBy?: 'person' | 'background';
  /** The `source` the current turn's prompt hook carried (`none` without one); absent when no prompt hook started the turn. */
  turnPromptSource?: string;
  /** Since the person's last prompt: when an "Agent finished" was raised; the first turn end since the person last heard from
   * the item whose finish was withheld, held or raising nothing (its 60 minutes are shared by every such turn end until the
   * person hears); when "Still waiting" was raised; the turn end whose finish is due once 3 minutes pass without a new turn; and
   * the last turn end that raised nothing while a shell or watcher runs, whose finish is due when that work ends. */
  sincePersonPrompt?: { finishedAt?: number; firstWithheldAt?: number; stillWaitingAt?: number; finishDueFrom?: number; withheldFrom?: number };
  /** When the last background shell or watcher was seen to end; none has run since. */
  besideEndedAt?: number };
export type AgentWait = { sentence: string; minutes: number; statedAt: number; heldAt?: number };
/** How a turn end is shown (AGENT-07f): `finished` raises "Agent finished"; `held` keeps the item working on the agent's
 * stated wait; `already-finished` raises nothing now, a finish was already raised since the person's last prompt, and raises it
 * 3 minutes after the shell or watcher ended or once 60 minutes plus 3 have passed; `finish-due` raises it once 3 minutes pass
 * without a new turn. */
export type TurnEnd = 'finished' | 'held' | 'already-finished' | 'finish-due';
export type BackgroundChange = { observedAt: number; snapshot?: BackgroundSnapshotEntry[]; launched?: BackgroundTask; ended?: string; turnEnded?: boolean; teammate?: Pick<TeammateSignal, 'key' | 'state'>; poked?: boolean; recipient?: string; helper?: Pick<HelperSignal, 'id' | 'state'>; shell?: 'start' | 'end';
  compact?: 'start' | 'end'; task?: { id: string; state: 'created' | 'completed' }; model?: { to: string; from?: string }; worktree?: boolean; permissionMode?: string;
  /** A UserPromptSubmit: a turn starts, by the person or by Claude Code. */
  promptedBy?: 'person' | 'background'; promptSource?: string;
  /** The agent states what it waits for in this turn; `turnEnd` records how a turn end was shown, `released` that a held or due finish was raised. */
  wait?: { sentence: string; minutes: number }; turnEnd?: TurnEnd; released?: 'finished' | 'still-waiting';
  /** The process is gone or its item archived: a stated wait and a due finish end without a finish. */
  endWait?: true };

/** Without any hook from its process for this long, outstanding work no longer keeps an item working. */
export const BACKGROUND_STALE_MS = 2 * 60 * 60 * 1000;
/** A teammate between two tool calls is generating; longer than any such pause without a hook means it sits idle. */
export const TEAMMATE_QUIET_MS = 5 * 60 * 1000;
const ENDED_LIMIT = 200, SIGNAL_LIMIT = 50;
const inFlight = (status?: string) => status === undefined || status === 'running' || status === 'pending';
const isTeammate = (task: BackgroundTask) => task.kind === 'teammate';
/** Named agents run as `a<name>-<16 hex>`; the name is what TeammateIdle reports. */
export const teammateKey = (agentId: string) => /^a(.+)-[0-9a-f]{16}$/.exec(agentId)?.[1] ?? agentId;

export function applyBackground(state: BackgroundState | undefined, change: BackgroundChange): BackgroundState {
  const current = state ?? { tasks: [], ended: [], snapshotAt: 0, turnEnded: false, observedAt: 0 };
  let ended = change.ended && !current.ended.includes(change.ended) ? [...current.ended, change.ended].slice(-ENDED_LIMIT) : current.ended;
  let tasks = current.tasks, snapshotAt = current.snapshotAt, endedTeammates = current.endedTeammates ?? [];
  if (change.snapshot && change.observedAt >= snapshotAt) {
    tasks = change.snapshot.filter(entry => inFlight(entry.status)).map(entry => ({ id: entry.id, kind: entry.type, ...(entry.name ? { name: entry.name } : {}) }));
    snapshotAt = change.observedAt;
    // A task the session listed and no longer lists has ended: that is a stop seen for it.
    const dropped = current.tasks.filter(task => !tasks.some(next => next.id === task.id));
    if (dropped.length) {
      ended = [...ended, ...dropped.map(task => task.id).filter(id => !ended.includes(id))].slice(-ENDED_LIMIT);
      endedTeammates = [...endedTeammates, ...dropped.filter(task => isTeammate(task) && task.name).map(task => task.name!)].slice(-SIGNAL_LIMIT);
    }
  }
  const lastSeen = change.helper ? Object.fromEntries([...Object.entries(current.seen ?? {}).filter(([id]) => id !== change.helper!.id), [change.helper.id, Math.max(current.seen?.[change.helper.id] ?? 0, change.observedAt)]].slice(-SIGNAL_LIMIT)) : current.seen;
  if (change.launched && change.observedAt >= snapshotAt) tasks = [...tasks, change.launched];
  const seen = new Set<string>();
  tasks = tasks.filter(task => !ended.includes(task.id) && !seen.has(task.id) && seen.add(task.id));
  let at = current.team?.at ?? (current.tasks.some(isTeammate) ? current.snapshotAt : 0), signals = current.team?.signals ?? [];
  if (change.poked || tasks.some(task => isTeammate(task) && !current.tasks.some(known => known.id === task.id))) at = Math.max(at, change.observedAt);
  if (change.poked) {
    const woken = (signal: TeammateSignal) => signal.state !== 'tool' && signal.at <= change.observedAt && (!change.recipient || signal.key === change.recipient);
    signals = signals.map(signal => woken(signal) ? { ...signal, at: change.observedAt, state: 'quiet' as const } : signal);
    if (change.recipient && !signals.some(signal => signal.key === change.recipient)) signals = [...signals, { key: change.recipient, at: change.observedAt, state: 'quiet' as const }].slice(-SIGNAL_LIMIT);
  }
  if (change.ended) { const key = teammateKey(change.ended); signals = signals.filter(signal => signal.key !== key || signal.state === 'idle' || signal.at > change.observedAt); }
  if (change.teammate && !signals.some(signal => signal.key === change.teammate!.key && signal.at > change.observedAt))
    signals = [...signals.filter(signal => signal.key !== change.teammate!.key), { ...change.teammate, at: change.observedAt }].slice(-SIGNAL_LIMIT);
  const turnEnded = change.turnEnded ?? current.turnEnded;
  let helpers = turnEnded ? [] : (current.helpers ?? []).filter(helper => helper.id !== change.ended && !tasks.some(task => task.id === helper.id));
  // With teammates listed, an unknown agent's tool hooks are a teammate's and are counted there.
  if (change.helper && !turnEnded && !ended.includes(change.helper.id) && !tasks.some(task => isTeammate(task) || task.id === change.helper!.id) && !helpers.some(helper => helper.id === change.helper!.id && helper.at > change.observedAt))
    helpers = [...helpers.filter(helper => helper.id !== change.helper!.id), { ...change.helper, at: change.observedAt }].slice(-SIGNAL_LIMIT);
  const forgotten = snapshotAt !== current.snapshotAt && !tasks.some(isTeammate);
  const waking = change.turnEnded === undefined && (current.waking || (current.turnEnded && current.tasks.some(task => task.id === change.ended)));
  let shell = current.shell;
  if (change.shell === 'start') shell = shell?.running ? { since: shell.since, running: shell.running + 1 } : { since: change.observedAt, running: 1 };
  else if (shell?.running && (change.shell === 'end' || change.turnEnded)) {
    const running = change.turnEnded ? 0 : shell.running - 1;
    shell = running ? { since: shell.since, running } : { since: shell.since, running: 0, until: change.observedAt };
  }
  const compacting = change.compact === 'start' || (current.compacting && change.compact !== 'end' && !change.turnEnded);
  let list = current.list;
  if (change.task) {
    const { id, state: phase } = change.task, finished = list !== undefined && list.created.length > 0 && list.created.every(known => list!.done.includes(known));
    const base = phase === 'created' && finished && !list!.created.includes(id) ? { created: [], done: [] } : list ?? { created: [], done: [] }, add = (ids: string[]) => ids.includes(id) ? ids : [...ids, id].slice(-ENDED_LIMIT);
    list = { created: add(base.created), done: phase === 'completed' ? add(base.done) : base.done };
  }
  const model = change.model ? { first: current.model?.first ?? change.model.from ?? change.model.to, now: change.model.to } : current.model;
  const worktree = change.worktree ?? current.worktree, permissionMode = change.permissionMode ?? current.permissionMode;
  // A turn starts with a prompt, with the first hook after a turn end, or with a wait stated after one was seen. Only a prompt hook
  // that says so makes a turn Claude Code's own; a turn whose start no prompt hook told is the person's.
  const starts = change.promptedBy !== undefined || (current.turnEnded && (change.turnEnded === false || change.wait !== undefined));
  let wait = starts ? undefined : current.wait, sincePersonPrompt = change.promptedBy === 'person' ? undefined : current.sincePersonPrompt;
  const turnStartedBy = starts ? change.promptedBy ?? 'person' : current.turnStartedBy;
  const turnPromptSource = starts ? change.promptSource : current.turnPromptSource;
  // A new turn takes over a finish that was due; it decides again when it ends.
  if (starts && sincePersonPrompt) { sincePersonPrompt = { ...sincePersonPrompt }; delete sincePersonPrompt.finishDueFrom; delete sincePersonPrompt.withheldFrom; }
  if (change.wait) wait = { ...change.wait, statedAt: change.observedAt };
  const withheld = { firstWithheldAt: sincePersonPrompt?.firstWithheldAt ?? change.observedAt };
  if (change.turnEnd === 'held' && wait) { wait = { ...wait, heldAt: wait.heldAt ?? change.observedAt }; sincePersonPrompt = { ...sincePersonPrompt, ...withheld }; }
  if (change.turnEnd === 'already-finished') sincePersonPrompt = { ...sincePersonPrompt, ...withheld, withheldFrom: sincePersonPrompt?.withheldFrom ?? change.observedAt };
  if (change.turnEnd === 'finished' || change.released) {
    wait = change.released ? undefined : wait;
    // The person heard from the item: what was withheld before is told, and the next withheld turn end starts a new 60 minutes.
    sincePersonPrompt = { ...sincePersonPrompt, finishedAt: change.observedAt, ...(change.released === 'still-waiting' ? { stillWaitingAt: change.observedAt } : {}) };
    delete sincePersonPrompt.finishDueFrom; delete sincePersonPrompt.withheldFrom; delete sincePersonPrompt.firstWithheldAt;
  }
  if (change.turnEnd === 'finish-due') sincePersonPrompt = { ...sincePersonPrompt, ...withheld, finishDueFrom: change.observedAt };
  if (change.endWait) { wait = undefined; if (sincePersonPrompt) { sincePersonPrompt = { ...sincePersonPrompt }; delete sincePersonPrompt.finishDueFrom; delete sincePersonPrompt.withheldFrom; } }
  const besideBefore = current.tasks.some(runsBesidePrompt), besideNow = tasks.some(runsBesidePrompt);
  const besideEndedAt = besideNow ? undefined : besideBefore ? change.observedAt : current.besideEndedAt;
  return { tasks, ended, snapshotAt, turnEnded: starts && change.turnEnded === undefined ? false : turnEnded, observedAt: Math.max(current.observedAt, change.observedAt),
    ...(!forgotten && (signals.length || tasks.some(isTeammate)) ? { team: { at, signals } } : {}), ...(waking ? { waking } : {}), ...(helpers.length ? { helpers } : {}), ...(shell ? { shell } : {}), ...(compacting ? { compacting: true } : {}), ...(list ? { list } : {}), ...(model ? { model } : {}), ...(worktree ? { worktree: true } : {}), ...(permissionMode ? { permissionMode } : {}),
    ...(lastSeen && Object.keys(lastSeen).length ? { seen: lastSeen } : {}), ...(endedTeammates.length ? { endedTeammates } : {}),
    ...(wait ? { wait } : {}), ...(turnStartedBy ? { turnStartedBy } : {}), ...(turnPromptSource !== undefined ? { turnPromptSource } : {}), ...(sincePersonPrompt && Object.keys(sincePersonPrompt).length ? { sincePersonPrompt } : {}), ...(besideEndedAt !== undefined ? { besideEndedAt } : {}) };
}

/** How long a held or due finish waits for a new turn once nothing runs beside the prompt (AGENT-07f). */
export const AGENT_WAIT_QUIET_MS = 3 * 60_000;
/** The longest wait an agent may state, in minutes. */
export const AGENT_WAIT_MAX_MINUTES = 60;
export const NOTHING_TO_WAIT_ON = 'Nothing of yours runs in the background now (no background shell or watcher), so there is nothing to wait for. End your turn as usual.';
export const WAITED_OUT = `You have waited the ${AGENT_WAIT_MAX_MINUTES} minutes allowed since the person's last prompt, and the person was told. End your turn as usual; their next prompt allows a wait again.`;
const ALLOWANCE_MS = AGENT_WAIT_MAX_MINUTES * 60_000;
/** Whether the 60 minutes that every withheld turn end since the person last heard from the item shares are used up at `now`, or
 * "Still waiting" was raised since the person's last prompt. */
const waitedOut = (state: BackgroundState, now: number) => state.sincePersonPrompt?.stillWaitingAt !== undefined || allowanceUsed(state, now);
const allowanceUsed = (state: BackgroundState, now: number) => state.sincePersonPrompt?.firstWithheldAt !== undefined && now >= state.sincePersonPrompt.firstWithheldAt + ALLOWANCE_MS;
/** Why the agent may not state a wait now: only while a background shell or watcher of its session runs, and within the 60
 * minutes since the person's last prompt. */
export const waitRefusal = (state: BackgroundState | undefined, now: number) => !state?.tasks.some(runsBesidePrompt) ? NOTHING_TO_WAIT_ON : waitedOut(state, now) ? WAITED_OUT : undefined;
/** How the turn end that `state` has just recorded is shown, when nothing else keeps the item working (AGENT-07f). The wait the
 * agent stated in this turn holds it while a shell or watcher runs. In a turn the person did not start, once a finish was raised
 * since the person's last prompt, a turn end with a shell or watcher still running raises nothing now, and one with none running
 * is due in 3 minutes. Past the 60 minutes, the finish is raised at once. */
export function turnEndOf(state: BackgroundState): TurnEnd {
  const beside = state.tasks.some(runsBesidePrompt);
  if (state.wait && beside && !waitedOut(state, state.observedAt)) return 'held';
  if (state.turnStartedBy === 'background') {
    if (beside && state.sincePersonPrompt?.finishedAt !== undefined && !allowanceUsed(state, state.observedAt)) return 'already-finished';
    if (!beside && (state.sincePersonPrompt?.finishedAt !== undefined || state.sincePersonPrompt?.firstWithheldAt !== undefined) && !allowanceUsed(state, state.observedAt)) return 'finish-due';
  }
  return 'finished';
}
/** How many shells and watchers hold the turn end on the agent's stated wait now; 0 when it is not held. */
export const holdingTasks = (state: BackgroundState | undefined) => state?.turnEnded && state.wait?.heldAt !== undefined ? state.tasks.filter(runsBesidePrompt).length : 0;
/** The finish a held, withheld or due turn end raises at `now`: `finished` 3 minutes after the last shell or watcher ended (or
 * after the due turn end) without a new turn; `still-waiting` 3 minutes after the stated minutes have passed since the hold
 * began, or the 60 minutes since the first withheld turn end, whichever comes first; `finished` for a turn end that raised
 * nothing, also once those 60 minutes plus 3 have passed. */
export function releaseDue(state: BackgroundState, now: number): 'finished' | 'still-waiting' | undefined {
  if (!state.turnEnded) return undefined;
  const wait = state.wait;
  if (wait?.heldAt !== undefined) {
    if (!state.tasks.some(runsBesidePrompt) && now >= Math.max(wait.heldAt, state.besideEndedAt ?? wait.heldAt) + AGENT_WAIT_QUIET_MS) return 'finished';
    const end = Math.min(wait.heldAt + wait.minutes * 60_000, (state.sincePersonPrompt?.firstWithheldAt ?? wait.heldAt) + ALLOWANCE_MS);
    return now >= end + AGENT_WAIT_QUIET_MS ? 'still-waiting' : undefined;
  }
  const withheldFrom = state.sincePersonPrompt?.withheldFrom;
  if (withheldFrom !== undefined) {
    if (!state.tasks.some(runsBesidePrompt) && now >= Math.max(withheldFrom, state.besideEndedAt ?? withheldFrom) + AGENT_WAIT_QUIET_MS) return 'finished';
    return allowanceUsed(state, now - AGENT_WAIT_QUIET_MS) ? 'finished' : undefined;
  }
  const due = state.sincePersonPrompt?.finishDueFrom;
  return due !== undefined && now >= due + AGENT_WAIT_QUIET_MS ? 'finished' : undefined;
}

/** A shell or a watcher runs beside the prompt: it may never end, ends without a hook, and wakes the
 * main thread only if something happens. The agent it belongs to is at its prompt meanwhile. */
export const runsBesidePrompt = (task: BackgroundTask) => task.kind === 'shell' || task.kind === 'monitor';

/** The tasks that still keep an ended turn working at `now`: every task but those beside the prompt and a teammate that is idle or has gone quiet. */
export function outstanding(state: BackgroundState, now: number): BackgroundTask[] {
  const held = state.tasks.filter(task => !runsBesidePrompt(task)), teammates = held.filter(isTeammate);
  if (!teammates.length) return held;
  const signals = state.team?.signals ?? [], fresh = now - (state.team?.at ?? state.snapshotAt) < TEAMMATE_QUIET_MS;
  const live = (signal?: TeammateSignal) => signal !== undefined && now - signal.at < (signal.state === 'tool' ? BACKGROUND_STALE_MS : signal.state === 'quiet' ? TEAMMATE_QUIET_MS : 0);
  const own = (task: BackgroundTask) => signals.find(signal => signal.key === task.name);
  const unmatched = teammates.filter(task => !own(task)), spare = signals.filter(signal => !teammates.some(task => task.name === signal.key));
  // Once every unnamed teammate has reported, their own marks say how many are busy.
  const reported = spare.length >= unmatched.length;
  const busy = reported ? spare.filter(live).length : Math.max(fresh ? unmatched.length - spare.filter(signal => signal.state === 'idle').length : 0, spare.filter(live).length);
  const waiting = new Set([...teammates.filter(task => live(own(task))), ...unmatched.slice(0, busy)]);
  return held.filter(task => !isTeammate(task) || waiting.has(task));
}

/** How many subagents and teammates of a session are busy at `now`: its outstanding background subagents and
 * teammates, and during an active main turn every foreground agent with a tool in flight or one that ended
 * inside the teammate quiet window. Nothing counts once the process has been silent for the stale limit. */
export function busyHelpers(state: BackgroundState | undefined, now: number): number {
  if (!state || now - state.observedAt >= BACKGROUND_STALE_MS) return 0;
  const background = outstanding(state, now).filter(task => task.kind === 'subagent' || isTeammate(task)).length;
  const foreground = state.turnEnded ? 0 : (state.helpers ?? []).filter(helper => now - helper.at < (helper.state === 'tool' ? BACKGROUND_STALE_MS : TEAMMATE_QUIET_MS)).length;
  return background + foreground;
}

/** How long after its own last hook a foreground subagent without a SubagentStop still counts as running, unless that hook
 * started a tool: then, as for the helper count, until the stale limit. */
export const FOREGROUND_SUBAGENT_QUIET_MS = 10 * 60 * 1000;
/** The session's subagents that run at `now` (AGENT-HANDOFF-01): a background launch or snapshot task, and during an
 * active main turn every agent whose own hooks were seen in the last 10 minutes (inside a tool call, the stale limit), until
 * its SubagentStop. `background`
 * holds those the session lists as tasks, `foreground` the others. Nothing runs once the process has been silent for the
 * stale limit. */
export function liveSubagents(state: BackgroundState | undefined, now: number): { running: Set<string>; background: Set<string>; foreground: Set<string>; teammates: Set<string> } {
  if (!state || now - state.observedAt >= BACKGROUND_STALE_MS) return { running: new Set(), background: new Set(), foreground: new Set(), teammates: new Set() };
  const background = new Set(state.tasks.filter(task => task.kind === 'subagent' && !state.ended.includes(task.id)).map(task => task.id));
  const foreground = new Set(state.turnEnded ? [] : (state.helpers ?? []).filter(helper => !state.ended.includes(helper.id) && !background.has(helper.id) && now - helper.at < (helper.state === 'tool' ? BACKGROUND_STALE_MS : FOREGROUND_SUBAGENT_QUIET_MS)).map(helper => helper.id));
  const teammates = new Set(state.tasks.filter(task => isTeammate(task) && task.name && !state.ended.includes(task.id)).map(task => task.name!));
  return { running: new Set([...background, ...foreground]), background, foreground, teammates };
}
/** Whether a named agent (an in-process teammate, `a<name>-<16 hex>`) runs: the session lists its task without an end. */
export const runsAsTeammate = (live: { teammates: ReadonlySet<string> }, agentId: string) => teammateKey(agentId) !== agentId && live.teammates.has(teammateKey(agentId));

/** Progress of the session's current task list, if it has one. */
export const taskProgress = (state: BackgroundState | undefined) => state?.list?.created.length ? { done: state.list.done.length, total: state.list.created.length } : undefined;

/** Whether the session itself only waits: its main turn has ended, it is not waking to read a result, and a helper is busy. */
export const waitingOnHelpers = (state: BackgroundState | undefined, now: number) => Boolean(state?.turnEnded && !state.waking && busyHelpers(state, now) > 0);

const labels: [kind: string, one: string, many: string][] = [
  ['subagent', 'subagent', 'subagents'], ['teammate', 'teammate', 'teammates'], ['monitor', 'watcher', 'watchers'],
  ['shell', 'background shell', 'background shells'], ['workflow', 'workflow', 'workflows'],
];

export function backgroundSummary(tasks: BackgroundTask[]) {
  if (!tasks.length) return undefined;
  const count = (match: (kind: string) => boolean) => tasks.filter(task => match(task.kind)).length;
  const parts = labels.map(([kind, one, many]) => [count(candidate => candidate === kind), one, many] as const);
  parts.push([count(kind => !labels.some(([known]) => known === kind)), 'background task', 'background tasks']);
  return `Waiting on ${parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(' · ')}`;
}

/** How recently a subagent's transcript must have been written for that alone to show it runs. */
export const SUBAGENT_TRANSCRIPT_FRESH_MS = 10 * 60 * 1000;
/** Whether a subagent or teammate runs (AGENT-HANDOFF-01). Finished only when that is known: a stop was seen for it (its
 * SubagentStop, or its task left the session's list) or the parent's session ended. Running when its task is open (by id,
 * or by name for a teammate), its own hooks were seen within the stale limit, or its transcript was written in the last 10
 * minutes. Otherwise it may still be running: `unknown`. */
export function subagentState(input: { agentId: string; name?: string; state: BackgroundState | undefined; now: number; transcriptAt?: number; sessionEnded: boolean }): 'running' | 'finished' | 'unknown' {
  const { agentId, state, now } = input, name = input.name ?? (teammateKey(agentId) !== agentId ? teammateKey(agentId) : undefined);
  const openTask = Boolean(state?.tasks.some(task => task.id === agentId || (name !== undefined && isTeammate(task) && task.name === name)));
  if (input.sessionEnded || state?.ended.includes(agentId) || (!openTask && name !== undefined && state?.endedTeammates?.includes(name))) return 'finished';
  const signal = (state?.seen?.[agentId] !== undefined && now - state.seen[agentId] < BACKGROUND_STALE_MS)
    || (name !== undefined && (state?.team?.signals ?? []).some(entry => entry.key === name && entry.state !== 'idle' && now - entry.at < BACKGROUND_STALE_MS));
  const fresh = input.transcriptAt !== undefined && now - input.transcriptAt < SUBAGENT_TRANSCRIPT_FRESH_MS;
  return openTask || signal || fresh ? 'running' : 'unknown';
}
