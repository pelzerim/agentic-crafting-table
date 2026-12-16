/** Pure rules of an alert's investigation (ONCALL-INV-…): its runs and their states, which wait and which start, the report
 * an agent may send, and the cues, words and history the card and the view show. Nothing here reads or writes. */
import { z } from 'zod/v4';
import type { ResourceIndicator } from '../../indicators.ts';

export type RunState = 'waiting' | 'running' | 'reported' | 'no-report' | 'interrupted' | 'stopped' | 'failed' | 'skipped';
export const VERDICTS = ['cause-found', 'flaky', 'no-cause'] as const;
export type Verdict = typeof VERDICTS[number];

const PULL_REQUEST_URL = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}\/)[A-Za-z0-9._-]{1,100}\/pull\/[1-9]\d{0,9}$/;
/** Control characters other than a line break become spaces, so the text shows as written and nothing else. */
const text = (max: number) => z.string().transform(value => value.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ').trim()).pipe(z.string().min(1, 'is empty').max(max, `is longer than ${max} characters`));
/** ONCALL-INV-09: the one report of a run. */
export const reportSchema = z.object({
  verdict: z.enum(VERDICTS),
  confidence: z.enum(['high', 'medium', 'low']),
  summary: text(600),
  evidence: z.array(z.object({ source: text(24), text: text(300) }).strict()).min(1, 'needs at least one entry').max(8, 'has more than 8 entries'),
  fix: z.union([z.object({ kind: z.enum(['code', 'settings']), pullRequestUrl: z.string().regex(PULL_REQUEST_URL, 'is not an https://github.com/<owner>/<repo>/pull/<number> address') }).strict(),
    z.object({ none: text(300) }).strict()]),
  settings: z.array(z.object({ name: text(80), now: text(120), proposed: text(120), why: text(300) }).strict()).max(8, 'has more than 8 entries'),
  settingsNote: text(300).optional(),
  skills: z.array(z.string().regex(/^[A-Za-z0-9][\w.:-]{0,79}$/, 'is not a skill name')).max(12, 'has more than 12 entries'),
  /** ONCALL-GROUP-07: for alerts investigated together, the numbers of those the cause does not explain. */
  notExplained: z.array(z.string().regex(/^A[1-9]\d{0,2}$/, 'is not an alert number such as A3')).max(100, 'has more than 100 entries').optional(),
}).strict();
export type InvestigationReport = z.infer<typeof reportSchema>;

export interface InvestigationRun {
  /** A new id for every start, so a report reaches only the run its agent was started for. */
  id: string;
  state: RunState;
  /** Who asked: the alert by itself (ONCALL-INV-02) or the person (ONCALL-INV-05). */
  by: 'alert' | 'person';
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  agentNodeId?: string;
  provider?: string;
  /** Why the launch failed (state `failed`). */
  error?: string;
  /** Why a waiting run left the queue without starting (state `skipped`). */
  reason?: string;
  /** While running: since when its agent waits for the person (a question, a permission, an approval), as the agent's card
   * last asked; absent while it does not wait. */
  waitingSince?: string;
  /** What the agent was told: the skill it ran (the configured one when the working directory had it), whether it may open
   * a draft pull request, and the GitHub repositories of its working directory, the only ones a pull request is taken in. */
  told?: { skill: string; draftPullRequests: boolean; repositories?: string[] };
  /** ONCALL-GROUP-05: the run investigates the alerts of a set together: the set, the highest priority among its alerts, which
   * orders the queue, and from its start the alert groups the agent was given, numbered A1, A2, … in this order, with how
   * many more there were. */
  set?: { id: string; priority: string | null; alerts?: string[]; more?: number; incident?: { number: number; name: string } };
  /** Alert groups of the same title per local day when it started, the oldest of 30 first; absent when the read failed. */
  history?: number[];
  report?: InvestigationReport;
}
export interface InvestigationRecord {
  connectionId: string;
  groupId: string;
  /** The alert as it was when the run was queued: what orders the waiting ones (ONCALL-INV-03). */
  title: string;
  priority: string | null;
  firedAt: string;
  /** The alert was first seen acknowledged or resolved, so nothing starts by itself (ONCALL-INV-02). */
  notStarted?: 'acknowledged' | 'resolved';
  /** Oldest first; the last is the current run. */
  runs: InvestigationRun[];
  /** Pull request addresses already put on the map, so none is placed twice (ONCALL-INV-12). */
  placed?: string[];
  /** When the alert was last seen resolved on its card; absent while it was not. */
  resolvedAt?: number;
  /** Since when the alert has had no card on the map. */
  goneSince?: number;
  /** ONCALL-GROUP-05: the alert is investigated together with others, in the record of the alert group `groupId`. */
  with?: { groupId: string; setId: string };
}
/** Runs kept per alert group: the current one and enough earlier ones for the findings a repeat keeps on screen. */
const RUNS_KEPT = 5;
export const RUNNING_PER_CONNECTION = 2;
/** ONCALL-INV-14: work time without a report after which the session is stopped. */
export const WORK_DEADLINE_MS = 45 * 60_000;

export const recordKey = (connectionId: string, groupId: string) => `${connectionId}:${groupId}`;
export const currentRun = (record: InvestigationRecord | undefined) => record?.runs.at(-1);
/** The newest run with a report: what the view shows, also while a repeat runs (ONCALL-INV-05). */
export const findingsOf = (record: InvestigationRecord | undefined) => record?.runs.findLast(run => run.report);
const isLive = (run: InvestigationRun | undefined) => run?.state === 'waiting' || run?.state === 'running';
const withRun = (record: InvestigationRecord, run: InvestigationRun): InvestigationRecord => ({ ...record, runs: [...record.runs.slice(-(RUNS_KEPT - 1)), run] });
const replaceRun = (record: InvestigationRecord, run: InvestigationRun): InvestigationRecord => ({ ...record, runs: [...record.runs.slice(0, -1), run] });

export interface AlertFacts { connectionId: string; groupId: string; title: string; priority: string | null; firedAt: string; state: string }
/** ONCALL-INV-02: what the alert's first ask does. A group with any record starts nothing again by itself; one first seen
 * acknowledged or resolved is recorded so, and starts none later either. */
export function byItself(record: InvestigationRecord | undefined, alert: AlertFacts, asking: boolean, now: number, id: string): InvestigationRecord | undefined {
  if (record) return undefined;
  const facts = { connectionId: alert.connectionId, groupId: alert.groupId, title: alert.title, priority: alert.priority, firedAt: alert.firedAt };
  if (alert.state === 'ACKNOWLEDGED' || alert.state === 'RESOLVED') return { ...facts, notStarted: alert.state === 'ACKNOWLEDGED' ? 'acknowledged' : 'resolved', runs: [] };
  if (!asking) return undefined;
  return { ...facts, runs: [{ id, state: 'waiting', by: 'alert', queuedAt: now }] };
}
/** ONCALL-INV-05: "Investigate with an agent" and "Investigate again" queue a new run; one waiting or running is left as it is. */
export function byPerson(record: InvestigationRecord | undefined, alert: AlertFacts, now: number, id: string): InvestigationRecord | undefined {
  if (isLive(currentRun(record))) return undefined;
  const base = record ?? { connectionId: alert.connectionId, groupId: alert.groupId, title: alert.title, priority: alert.priority, firedAt: alert.firedAt, runs: [] };
  return withRun({ ...base, title: alert.title, priority: alert.priority, firedAt: alert.firedAt }, { id, state: 'waiting', by: 'person', queuedAt: now });
}

/** Why a set's waiting run left an alert that no longer carries the set. */
export const MOVED = 'Not started: another alert carries them now.';
/** ONCALL-GROUP-05: the set's one investigation, in the record of its lead. The lead's own waiting run becomes it; while the
 * lead's own run is running it is not queued yet; once queued for the set it is never queued again by itself. */
export function forSet(record: InvestigationRecord | undefined, lead: AlertFacts, set: { id: string; priority: string | null }, now: number, id: string): InvestigationRecord | undefined {
  if (record?.runs.some(run => run.set?.id === set.id && run.reason !== MOVED)) return undefined;
  const run = currentRun(record), base = record ?? { connectionId: lead.connectionId, groupId: lead.groupId, title: lead.title, priority: lead.priority, firedAt: lead.firedAt, runs: [] };
  if (run?.state === 'running') return undefined;
  if (run?.state === 'waiting' && run.by === 'alert') return replaceRun(base, { ...run, set: { id: set.id, priority: set.priority } });
  if (run?.state === 'waiting') return undefined;
  return withRun(base, { id, state: 'waiting', by: 'alert', queuedAt: now, set: { id: set.id, priority: set.priority } });
}
/** ONCALL-GROUP-05: another alert of the set: its own run that waits by itself leaves the queue for the set's, and it starts none
 * by itself later. One that started runs on. */
export function together(record: InvestigationRecord | undefined, alert: AlertFacts, lead: { groupId: string; setId: string }, now: number): InvestigationRecord | undefined {
  if (record?.with?.groupId === lead.groupId && record.with.setId === lead.setId) return undefined;
  const base = record ?? { connectionId: alert.connectionId, groupId: alert.groupId, title: alert.title, priority: alert.priority, firedAt: alert.firedAt, runs: [] }, run = currentRun(base);
  const next = { ...base, with: lead };
  return run?.state === 'waiting' && run.by === 'alert' ? replaceRun(next, { ...run, state: 'skipped', reason: 'Not started: investigated together with other alerts.', finishedAt: now }) : next;
}

const PRIORITY_RANK: Record<string, number> = { P1: 1, P2: 2, P3: 3, P4: 4, P5: 5 };
const rank = (priority: string | null) => PRIORITY_RANK[priority ?? ''] ?? 6;
/** ONCALL-INV-03: the higher priority first, then the alert that fired earlier, then the one queued earlier. */
export function queueOrder(a: InvestigationRecord, b: InvestigationRecord) {
  const priority = (record: InvestigationRecord) => currentRun(record)?.set?.priority ?? record.priority;
  return rank(priority(a)) - rank(priority(b)) || Date.parse(a.firedAt) - Date.parse(b.firedAt) || (currentRun(a)?.queuedAt ?? 0) - (currentRun(b)?.queuedAt ?? 0) || a.groupId.localeCompare(b.groupId);
}
/** The waiting runs that may start now: per connection, as many as leave at most two running. `startable` says whether a
 * record may start at all (its card is still on the map); one that may not keeps waiting and takes no place. */
export function toStart(records: readonly InvestigationRecord[], startable: (record: InvestigationRecord) => boolean = () => true, limit = RUNNING_PER_CONNECTION): InvestigationRecord[] {
  const chosen: InvestigationRecord[] = [], running = new Map<string, number>();
  for (const record of records) if (currentRun(record)?.state === 'running') running.set(record.connectionId, (running.get(record.connectionId) ?? 0) + 1);
  for (const record of records.filter(entry => currentRun(entry)?.state === 'waiting' && startable(entry)).sort(queueOrder)) {
    const count = running.get(record.connectionId) ?? 0;
    if (count >= limit) continue;
    running.set(record.connectionId, count + 1); chosen.push(record);
  }
  return chosen;
}
export const started = (record: InvestigationRecord, run: Pick<InvestigationRun, 'agentNodeId' | 'provider' | 'told' | 'history' | 'set'>, now: number) =>
  replaceRun(record, { ...currentRun(record)!, ...run, state: 'running', startedAt: now });
/** A launch that failed says so and is not tried again by itself (ONCALL-INV-03). */
export const launchFailed = (record: InvestigationRecord, error: string, now: number) => replaceRun(record, { ...currentRun(record)!, state: 'failed', error: error.slice(0, 300), finishedAt: now });
/** ONCALL-INV-15: a run cut off by a restart reads "Interrupted"; a waiting one was never started and keeps its place. */
export function afterRestart(record: InvestigationRecord, now: number): InvestigationRecord | undefined {
  const run = currentRun(record);
  return run?.state === 'running' ? replaceRun(record, { ...run, state: 'interrupted', finishedAt: now }) : undefined;
}
/** ONCALL-INV-14: a running run that gave no report: past its work deadline, or idle at its prompt without one. */
export function noReport(record: InvestigationRecord, now: number): InvestigationRecord | undefined {
  const run = currentRun(record);
  return run?.state === 'running' ? replaceRun(record, { ...run, state: 'no-report', finishedAt: now }) : undefined;
}
/** ONCALL-INV-01: with the setting off, a waiting run the alert started leaves the queue and says why; one the person started stays. */
export function offInSettings(record: InvestigationRecord, now: number): InvestigationRecord | undefined {
  const run = currentRun(record);
  return run?.state === 'waiting' && run.by === 'alert' ? replaceRun(record, { ...run, state: 'skipped', reason: 'Not started: investigations were turned off in Settings.', finishedAt: now }) : undefined;
}
/** ONCALL-INV-03: a waiting run the alert started, whose alert was resolved before its turn, leaves the queue and says so. */
export function resolvedBeforeTurn(record: InvestigationRecord, now: number): InvestigationRecord | undefined {
  const run = currentRun(record), reason = run?.set ? 'Not started: every alert was resolved before its turn.' : 'Not started: resolved before its turn.';
  return run?.state === 'waiting' ? replaceRun(record, { ...run, state: 'skipped', reason, finishedAt: now }) : undefined;
}
/** A record is kept this long after its alert was resolved and its card left the map (ONCALL-INV-15). */
export const KEPT_AFTER_GONE_MS = 30 * 86_400_000;
/** What a pass saw of the record's alert: its card on the map or not, and whether it read resolved. Returns the record with
 * that noted, `'prune'` once a resolved alert's card has been gone for KEPT_AFTER_GONE_MS with no run live, or undefined
 * when nothing changed. */
export function observeAlert(record: InvestigationRecord, seen: { onMap: boolean; resolved?: boolean }, now: number): InvestigationRecord | 'prune' | undefined {
  const next = { ...record };
  if (seen.onMap) {
    delete next.goneSince;
    if (seen.resolved) next.resolvedAt ??= now; else if (seen.resolved === false) delete next.resolvedAt;
  } else next.goneSince ??= now;
  if (next.resolvedAt !== undefined && next.goneSince !== undefined && now - next.goneSince >= KEPT_AFTER_GONE_MS && !isLive(currentRun(next))) return 'prune';
  return next.goneSince === record.goneSince && next.resolvedAt === record.resolvedAt ? undefined : next;
}
/** "Stop" (ONCALL-INV-05): a waiting run is dropped from the queue, a running one ends; its agent's report is refused after. */
export function stopRun(record: InvestigationRecord, now: number): InvestigationRecord | undefined {
  const run = currentRun(record);
  return isLive(run) ? replaceRun(record, { ...run!, state: 'stopped', finishedAt: now }) : undefined;
}

/** The path and reason of the first thing in a report outside the shapes of ONCALL-INV-09, said so the agent can correct it. */
function refusal(error: z.ZodError) {
  const issue = error.issues[0], path = issue.path.map(part => typeof part === 'number' ? `[${part}]` : `.${String(part)}`).join('').replace(/^\./, '') || 'the report';
  if (issue.code === 'unrecognized_keys') return `Remove ${issue.keys.map(key => `${path === 'the report' ? '' : `${path}.`}${key}`).join(', ')}: the report has no such field.`;
  if (issue.code === 'invalid_union') return `Correct ${path}: send { kind: 'code' or 'settings', pullRequestUrl } or { none: reason }, the reason at most 300 characters.`;
  if (issue.code === 'invalid_value') return `Correct ${path}: use one of ${issue.values.map(String).join(', ')}.`;
  if (issue.code === 'invalid_type') return `Correct ${path}: it is missing or not a ${issue.expected}.`;
  return `Correct ${path}: it ${issue.message}.`;
}
export type ReportOutcome = { record: InvestigationRecord; report: InvestigationReport } | { refusal: string };
/** ONCALL-INV-09 and -14: a report is taken only from the current run's own agent, once. A late one after "Gave no report" or
 * "Interrupted" is taken; after "Stop", after a report, or from an earlier run's agent it is refused. With draft pull requests
 * off a report that names one is refused. */
/** `options.draftPullRequests` is the setting now; a run is judged by what its agent was told when it has that recorded. */
export function acceptReport(record: InvestigationRecord | undefined, agentNodeId: string, input: unknown, options: { draftPullRequests: boolean; now: number }): ReportOutcome {
  const run = currentRun(record);
  if (!record || !run?.agentNodeId) return { refusal: 'This alert has no investigation for you to report.' };
  if (run.agentNodeId !== agentNodeId) return { refusal: record.runs.some(entry => entry.agentNodeId === agentNodeId) ? 'This investigation was started again with another agent; your report is no longer taken.' : 'This investigation was started for another agent.' };
  if (run.state === 'reported') return { refusal: 'This investigation already has its report. It takes one report.' };
  if (run.state === 'stopped') return { refusal: 'The person stopped this investigation, so no report is taken. Stop working on it.' };
  if (!['running', 'no-report', 'interrupted'].includes(run.state)) return { refusal: 'This investigation is not running.' };
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { refusal: refusal(parsed.error) };
  const report = parsed.data;
  if (!run.set && report.notExplained) return { refusal: 'Remove notExplained: this investigation is of a single alert.' };
  if (run.set && !report.notExplained) return { refusal: 'Correct notExplained: list the numbers of the alerts the cause does not explain, such as ["A3", "A7"], or [] when it explains all.' };
  const unknown = report.notExplained?.find(number => Number(number.slice(1)) > (run.set?.alerts?.length ?? 0));
  if (unknown) return { refusal: `Correct notExplained: ${unknown} is not one of the alerts you were given, A1 to A${run.set?.alerts?.length ?? 0}.` };
  if (!report.settings.length && !report.settingsNote) return { refusal: 'Correct settingsNote: with no settings to propose, say in at most 300 characters why the alert\'s settings fit.' };
  if ('pullRequestUrl' in report.fix && !(run.told?.draftPullRequests ?? options.draftPullRequests)) return { refusal: 'Opening pull requests is off in Settings: send fix as { none: reason } and say in the reason what you would change.' };
  if ('pullRequestUrl' in report.fix) {
    const repositories = run.told?.repositories ?? [], [, owner, repo] = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\//.exec(report.fix.pullRequestUrl)!;
    if (!repositories.length) return { refusal: 'This working directory has no GitHub remote, so no pull request is taken. Send fix as { none: reason } and say in the reason what you would change.' };
    if (!repositories.some(name => name.toLowerCase() === `${owner}/${repo}`.toLowerCase())) return { refusal: `Correct fix.pullRequestUrl: the pull request must be in a repository of the working directory: ${repositories.join(', ')}.` };
  }
  return { report, record: replaceRun(record, { ...run, state: 'reported', report, finishedAt: run.state === 'running' ? options.now : run.finishedAt ?? options.now }) };
}

export const VERDICT_WORDS: Record<Verdict, string> = { 'cause-found': 'Cause found', flaky: 'Likely flaky', 'no-cause': 'No cause found' };
const VERDICT_TONES: Record<Verdict, ResourceIndicator['tone']> = { 'cause-found': 'blue', flaky: 'violet', 'no-cause': 'neutral' };
const STATE_WORDS: Record<Exclude<RunState, 'reported'>, string> = { waiting: 'Waiting to investigate', running: 'Investigating', 'no-report': 'Gave no report', interrupted: 'Interrupted', stopped: 'Stopped', failed: 'Could not start', skipped: 'Not started' };
/** The words and tone of a run's state (ONCALL-INV-10): never amber. */
export function runWords(run: InvestigationRun): { label: string; tone: ResourceIndicator['tone'] } {
  if (run.state === 'reported' && run.report) return { label: VERDICT_WORDS[run.report.verdict], tone: VERDICT_TONES[run.report.verdict] };
  if (run.state === 'running' && run.waitingSince) return { label: 'Waiting for you', tone: 'blue' };
  return { label: STATE_WORDS[run.state as Exclude<RunState, 'reported'>] ?? 'Investigated', tone: run.state === 'running' ? 'blue' : 'neutral' };
}
export const pullRequestOf = (record: InvestigationRecord | undefined) => {
  const fix = findingsOf(record)?.report?.fix;
  return fix && 'pullRequestUrl' in fix ? { kind: fix.kind, url: fix.pullRequestUrl } : undefined;
};
/** ONCALL-GROUP-08: an alert investigated with others, by the run of the alert that carries them: "Investigated together" until
 * it reports, then its verdict, or "Not explained" when the report says it does not explain this alert. */
export function togetherWords(groupId: string, carrier: InvestigationRecord | undefined, setId: string): { label: string; tone: ResourceIndicator['tone']; run?: InvestigationRun } {
  const run = carrier?.runs.findLast(entry => entry.set?.id === setId && entry.state !== 'skipped');
  if (run?.state !== 'reported' || !run.report) return { label: 'Investigated together', tone: run?.state === 'running' || run?.state === 'waiting' ? 'blue' : 'neutral', ...(run ? { run } : {}) };
  const number = run.set?.alerts?.indexOf(groupId) ?? -1;
  if (number >= 0 && run.report.notExplained?.includes(`A${number + 1}`)) return { label: 'Not explained', tone: 'neutral', run };
  return { ...runWords(run), run };
}
/** ONCALL-GROUP-08: the On-call item's line of a set: its open alerts, the alert that carries its investigation (the one that ran
 * it, else the lead) and the state or verdict of that investigation. `records`: those of the set's alerts. */
export function setLine(set: { id: string; members: readonly string[]; resolved: readonly string[]; lead?: string }, records: readonly (InvestigationRecord | undefined)[]) {
  const ofSet = (run: InvestigationRun) => run.set?.id === set.id && run.reason !== MOVED;
  const holder = records.find(record => record?.runs.some(ofSet)), run = holder?.runs.findLast(ofSet), lead = holder?.groupId ?? set.lead;
  return { count: set.members.filter(groupId => !set.resolved.includes(groupId)).length, ...(lead ? { lead } : {}), ...(run ? runWords(run) : {}) };
}
/** ONCALL-ALERT-01: the priority, the investigation, its pull request, then the rest of the card's cues, the first four. An alert
 * investigated with others shows the run of the alert that carries them (`carrier`) until it has a run of its own. */
export function investigationCues(cues: readonly ResourceIndicator[], record: InvestigationRecord | undefined, carrier?: InvestigationRecord): ResourceIndicator[] {
  const run = currentRun(record), pull = pullRequestOf(record), added: ResourceIndicator[] = [];
  if (run && run.state !== 'skipped' || run && !record?.with) { const { label, tone } = runWords(run); added.push({ id: 'investigation', label, icon: 'search', tone, showLabel: true }); }
  else if (record?.with) { const { label, tone } = togetherWords(record.groupId, carrier, record.with.setId); added.push({ id: 'investigation', label, icon: 'search', tone, showLabel: true }); }
  if (pull) added.push({ id: 'pull-request', label: pull.kind === 'settings' ? 'Settings PR' : 'Fix PR', icon: 'git-pull-request', tone: 'blue', showLabel: true });
  const priority = cues.filter(cue => cue.id === 'priority'), rest = cues.filter(cue => cue.id !== 'priority' && cue.id !== 'investigation' && cue.id !== 'pull-request');
  return [...priority, ...added, ...rest].slice(0, 4);
}
/** ONCALL-NEEDS-03: a pull request to review, once per pull request, on an alert that does not ask and is not resolved. While
 * the alert asks, a review already raised stays (undefined: nothing changes). */
export function reviewAttention(record: InvestigationRecord | undefined, alert: { asking: boolean; resolved: boolean }) {
  const pull = pullRequestOf(record);
  if (!pull || alert.resolved) return { reason: null };
  if (alert.asking) return undefined;
  return { reason: 'review' as const, note: pull.kind === 'settings' ? 'Settings PR ready to review' : 'Fix PR ready to review', eventId: `pull-request:${pull.url}` };
}

export const HISTORY_DAYS = 30;
const DAY_MS = 86_400_000;
const localDay = (at: number) => { const date = new Date(at); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
/** ONCALL-INV-13: alert groups per local day, the oldest of the 30 days first and today last. A group counts on the day it
 * fired; one that fired before the 30 days and fired again inside them counts on the first day. */
export function historyDays(groups: readonly { firedAt: string; lastFiredAt: string }[], now: number): number[] {
  const today = localDay(now), days = new Array<number>(HISTORY_DAYS).fill(0);
  for (const group of groups) {
    const fired = Date.parse(group.firedAt), last = Date.parse(group.lastFiredAt), at = Number.isNaN(fired) ? last : fired;
    if (Number.isNaN(at)) continue;
    const index = HISTORY_DAYS - 1 - Math.round((today - localDay(at)) / DAY_MS);
    if (index >= HISTORY_DAYS) continue;
    if (index >= 0) days[index]++;
    else if (Date.parse(group.lastFiredAt) >= today - (HISTORY_DAYS - 1) * DAY_MS) days[0]++;
  }
  return days;
}
/** The counts in words, under the bars and in the agent's prompt. */
export function historyWords(days: readonly number[]) {
  const today = days.at(-1) ?? 0, before = days.slice(0, -1).reduce((sum, count) => sum + count, 0);
  return `${before} ${before === 1 ? 'firing' : 'firings'} before today · ${today} today`;
}
