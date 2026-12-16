import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import type { WorkspaceServices } from '../../../../packages/plugin-sdk/host.ts';
import { MAXIMUM_COMMANDS_PER_ENVELOPE } from '../../../../packages/core/control.ts';
import type { WorkspaceCommand, WorkspaceState } from '../../../../packages/core/control.ts';
import type { ResourceCreate } from '../../../../packages/core/resource-creation.ts';
import type { OncallAlert, OncallAlertGroup, OncallTimelineEntry } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { stableUuid } from '../../../../packages/workspace-service/resources.ts';
import { ARCHIVED_VALIDATION_AGENT_KEPT_MS, HIDDEN_AGENT_IDLE_MS, NO_REPORT_AFTER_MS as IDLE_WITHOUT_REPORT_MS, validationAttentionCommand } from '../../../../packages/workspace-service/rollout-validation.ts';
import { isDrawn, isOffMap } from '../../../graph/archive.ts';
import { ITEM_GAP, layoutFootprints } from '../../../graph/movement.ts';
import { itemFootprint } from '../../../graph/footprints.ts';
import type { JsonObject, JsonValue, ResourceSnapshot } from '../../types.ts';
import { ACTIONS, ALERT_TYPE, INCIDENT_TYPE, SHIFT_TYPE } from './definition.ts';
import { columnSlot } from './placement.ts';
import { SKILL_NAME } from './skill.ts';
import { SKILL_NAME_SHAPE, investigationPrompt, setPrompt } from './prompt.ts';
import type { SetAlert } from './prompt.ts';
import { askingMembers, setPriority } from './alert-sets.ts';
import type { AlertSet, SetsMemory } from './alert-sets.ts';
import type { OncallLists } from './reads.ts';
import { MOVED, RUNNING_PER_CONNECTION, WORK_DEADLINE_MS, togetherWords, acceptReport, observeAlert, afterRestart, byItself, byPerson, currentRun, findingsOf, forSet, launchFailed, noReport, offInSettings, resolvedBeforeTurn, pullRequestOf, recordKey, started, stopRun, toStart, together } from './investigation.ts';
import type { AlertFacts, InvestigationRecord, InvestigationRun } from './investigation.ts';
import { ALERT_SETS, INVESTIGATIONS, closeInvestigations, openInvestigations } from './investigation-store.ts';

export const ALERT_SOURCE = 'provider:checkly-oncall.alert';
/** Needs me on the alert while its investigation agent waits for the person (ONCALL-NEEDS-03). */
export const INPUT_SOURCE = 'checkly-oncall.investigation-input';
const TICK_MS = 30_000, SETTLE_MS = 1_500, SKILLS_WAIT_MS = 10_000, COLUMN_GAP = 40;
const PULL_REQUEST_TYPE = 'github.pull-request';
const AGENT_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex' };
type Node = WorkspaceState['nodes'][number];

/** The settings of ONCALL-INV-01, -04, -06 and -08, with their defaults. */
export function investigationSettings(settings: JsonObject) {
  return {
    investigate: settings.investigate !== false,
    provider: settings.investigationAgent === 'codex' ? 'codex' : 'claude',
    directory: typeof settings.investigationDirectory === 'string' ? settings.investigationDirectory.trim() : '',
    skill: typeof settings.investigationSkill === 'string' && SKILL_NAME_SHAPE.test(settings.investigationSkill.trim()) ? settings.investigationSkill.trim() : SKILL_NAME,
    draftPullRequests: settings.draftPullRequests !== false,
  };
}
const facts = (resource: WorkspaceState['resources'][number], group: OncallAlertGroup | undefined): AlertFacts | undefined => group && resource.connectionId
  ? { connectionId: resource.connectionId, groupId: String(resource.data.groupId).toLowerCase(), title: group.title, priority: group.priority ?? null, firedAt: group.firedAt, state: group.state } : undefined;
const pullParts = (url: string) => { const [, owner, repo, number] = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/.exec(url)!; return { owner, repo, number: Number(number) }; };
const pullIdentity = (url: string) => { const { owner, repo, number } = pullParts(url); return `${owner.toLowerCase()}/${repo.toLowerCase()}/pull/${number}`; };

/** Where each agent keeps the skills of a working directory. */
const SKILL_FOLDERS: Record<string, readonly string[]> = { claude: ['.claude/skills'], codex: ['.agents/skills', '.codex/skills'] };
/** The skills of the working directory itself, by folder name: each folder there that holds a SKILL.md. Skills of the
 * person's own home folder are not read. */
export async function workingDirectorySkills(provider: string, cwd: string): Promise<readonly string[]> {
  const names = new Set<string>();
  for (const folder of SKILL_FOLDERS[provider] ?? []) {
    let entries: string[] = [];
    try { entries = readdirSync(join(cwd, folder)); } catch { continue; }
    for (const name of entries) if (SKILL_NAME_SHAPE.test(name) && existsSync(join(cwd, folder, name, 'SKILL.md'))) names.add(name);
  }
  return [...names];
}

const GITHUB_REMOTE = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;
/** The GitHub repositories of a working directory, `owner/name`, from the remotes in its git configuration; none when it is no
 * repository. Reads local files only. */
export function githubRepositories(cwd: string): Promise<readonly string[]> {
  return new Promise(resolve => execFile('git', ['-C', cwd, 'config', '--get-regexp', '^remote\\..*\\.url$'], { timeout: 5_000 }, (error, stdout) => {
    if (error) { resolve([]); return; }
    const names = new Map<string, string>();
    for (const line of stdout.split('\n')) {
      const match = GITHUB_REMOTE.exec(line.slice(line.indexOf(' ') + 1).trim());
      if (match) names.set(`${match[1]}/${match[2]}`.toLowerCase(), `${match[1]}/${match[2]}`);
    }
    resolve([...names.values()]);
  }));
}

export interface InvestigationOptions {
  settings(): JsonObject;
  /** The GitHub connection a pull request card is made with, or none (ONCALL-INV-12). */
  githubConnection?(): string | undefined;
  /** The GitHub repositories of `cwd`; its git remotes by default. */
  repositories?(cwd: string): Promise<readonly string[]>;
  /** The skills an agent of `provider` finds in `cwd`; undefined when it cannot tell. */
  skills?(provider: string, cwd: string): Promise<readonly string[] | undefined>;
  now?(): number;
  /** A clock that a change of the wall clock does not move, for the work deadline; `performance.now` by default. */
  elapsed?(): number;
  newId?(): string;
}

/** Runs the investigations of ONCALL-INV: decides what starts by itself, keeps at most two running per connection, launches
 * the hidden agent, takes its report, and puts its pull request on the map. Each alert group is handled on its own, so one
 * that fails stops no other and never the loop. Records live in the package's storage and survive a restart. */
export class OncallInvestigations {
  private workspace: WorkspaceServices;
  private options: InvestigationOptions;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private again = false;
  private recovered = false;
  /** Stopping the sessions of runs a restart cut off; a pass waits for it before it counts what runs. */
  private stopping?: Promise<void>;
  private abort = new AbortController();
  private launching = new Set<string>();
  /** Runs whose start or failure could not be recorded: not tried again while this service runs, so a full or failing storage
   * starts nothing and does not read the provider every pass. */
  private unrecorded = new Set<string>();
  /** Since when this service has seen each finished run's hidden agent idle at its prompt. */
  private idleHidden = new Map<string, number>();
  private now: () => number;
  private elapsed: () => number;
  /** Per running run, on the elapsed clock: when it was last looked at, how long it worked, and since when it sat idle. */
  private work = new Map<string, { at: number; workedMs: number; idleSince?: number }>();
  constructor(workspace: WorkspaceServices, options: InvestigationOptions) {
    this.workspace = workspace; this.options = options; this.now = options.now ?? Date.now; this.elapsed = options.elapsed ?? (() => performance.now());
    openInvestigations(workspace.storage);
  }

  start() {
    this.abort = new AbortController();
    if (!this.recovered) { this.recovered = true; this.recover(); }
    this.schedule(0);
  }
  observe() { if (!this.abort.signal.aborted) this.schedule(SETTLE_MS); }
  async close() { this.abort.abort(); clearTimeout(this.timer); this.timer = undefined; await this.running?.catch(() => {}); }
  /** The service is closing: the connectors no longer read this workspace. */
  async dispose() { await this.close(); closeInvestigations(this.workspace.storage); }
  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.run().catch(() => {}).finally(() => { if (!this.abort.signal.aborted && !this.timer) this.schedule(TICK_MS); }); }, delay);
    this.timer.unref?.();
  }
  /** Every record, a page at a time. */
  private records() {
    const records: InvestigationRecord[] = [];
    for (let page = this.workspace.storage.list(INVESTIGATIONS, { limit: 500 }); page.length; page = this.workspace.storage.list(INVESTIGATIONS, { limit: 500, after: { ordinal: page.at(-1)!.ordinal, key: page.at(-1)!.key } }))
      records.push(...page.map(entry => entry.value as unknown as InvestigationRecord));
    return records;
  }
  record(connectionId: string, groupId: string) { return this.workspace.storage.get(INVESTIGATIONS, recordKey(connectionId, groupId))?.value as unknown as InvestigationRecord | undefined; }
  private put(record: InvestigationRecord) { this.workspace.storage.put(INVESTIGATIONS, recordKey(record.connectionId, record.groupId), record as unknown as JsonValue); }
  /** ONCALL-INV-15: once per start of the service, a run that was running reads "Interrupted". The app does not resume its agent
   * at start; a session the supervisor kept through a restart of the service alone is stopped, so no process of it works on. */
  private recover() {
    const now = this.now(), cut: string[] = [];
    this.workspace.storage.transaction(() => { for (const record of this.records()) { const next = afterRestart(record, now); if (next) { this.put(next); cut.push(currentRun(record)!.agentNodeId ?? ''); } } });
    if (cut.length) this.stopping = this.workspace.control.read().then(state => Promise.all(cut.map(agentNodeId => this.stopSession(state, agentNodeId)))).then(() => {}, () => {});
  }
  /** Stops the session of an investigation agent; its conversation is kept. */
  private async stopSession(state: WorkspaceState, agentNodeId: string | undefined) {
    const agent = state.nodes.find(node => node.id === agentNodeId), sessionId = state.resources.find(entry => entry.id === agent?.resourceId)?.data.sessionId;
    if (typeof sessionId === 'string') await this.workspace.terminals?.runtime.call('sessions.stop', { sessionId, preservePids: [process.pid] }).catch(() => {});
  }

  /** One pass; resolves when it is done. */
  async run(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = this.pass().finally(() => { this.running = undefined; });
    await this.running;
    if (this.again) { this.again = false; await this.run(); }
  }
  private cards(state: WorkspaceState) {
    const cards = new Map<string, Node>();
    for (const node of state.nodes) {
      const resource = state.resources.find(entry => entry.id === node.resourceId);
      if (resource?.pluginId !== ALERT_TYPE || !resource.connectionId || !isDrawn(node, state.nodes)) continue;
      cards.set(recordKey(resource.connectionId, String(resource.data.groupId).toLowerCase()), node);
    }
    return cards;
  }
  /** The alert sets of each connection, as the On-call items' reads left them (ONCALL-GROUP-01). */
  private sets() {
    try { return this.workspace.storage.list(ALERT_SETS, { limit: 500 }).map(entry => ({ connectionId: entry.key, memory: entry.value as unknown as SetsMemory })); } catch { return []; }
  }
  private setOf(connectionId: string, setId: string) { return this.sets().find(entry => entry.connectionId === connectionId)?.memory.sets.find(set => set.id === setId); }
  /** ONCALL-GROUP-05: each set that asks gets one investigation in the record of its lead; its other alerts with a card note it,
   * and their own runs that wait by themselves leave the queue for it. */
  private async forSets(state: WorkspaceState, cards: Map<string, Node>, now: number, changed: Set<string>) {
    const alertOf = async (connectionId: string, groupId: string) => {
      const card = cards.get(recordKey(connectionId, groupId)), resource = card && state.resources.find(entry => entry.id === card.resourceId);
      return card && resource ? facts(resource, (await this.workspace.resources.lastProviderRead(card.id))?.detail?.group as unknown as OncallAlertGroup | undefined) : undefined;
    };
    for (const { connectionId, memory } of this.sets()) for (const set of memory.sets) {
      if (!set.lead || !askingMembers(set, memory.began).length) continue;
      try {
        const lead = await alertOf(connectionId, set.lead);
        if (!lead) continue;
        // The set's investigation belongs to the set, in whichever record of the connection holds it. Only a waiting one, not
        // being launched, moves to the new lead; any other stays and the new lead points at it (ONCALL-GROUP-05).
        let holder = this.records().find(record => record.connectionId === connectionId && record.runs.some(run => run.set?.id === set.id && run.reason !== MOVED));
        const held = currentRun(holder);
        if (holder && holder.groupId !== set.lead && held?.state === 'waiting' && held.set?.id === set.id && !this.launching.has(recordKey(connectionId, holder.groupId))) {
          this.put({ ...holder, runs: [...holder.runs.slice(0, -1), { ...held, state: 'skipped', reason: MOVED, finishedAt: now }] });
          changed.add(recordKey(connectionId, holder.groupId)); holder = undefined;
        }
        const carrier = holder?.groupId ?? set.lead;
        for (const groupId of set.members) {
          const alert = groupId === carrier ? undefined : await alertOf(connectionId, groupId), next = alert && together(this.record(connectionId, groupId), alert, { groupId: carrier, setId: set.id }, now);
          if (next) { this.put(next); changed.add(recordKey(connectionId, groupId)); }
        }
        if (carrier !== set.lead) continue;
        // ONCALL-GROUP-05: at most two start by themselves for a set, counting its alerts' own runs that started before it was one.
        const since = Math.min(...set.members.map(groupId => Date.parse(set.facts[groupId]?.firedAt ?? '') || Number.POSITIVE_INFINITY));
        const startedAlone = set.members.filter(groupId => this.record(connectionId, groupId)?.runs.some(run => run.by === 'alert' && !run.set && run.startedAt !== undefined && run.startedAt >= since)).length;
        const record = this.record(connectionId, set.lead), own = record && { ...record };
        if (own) delete own.with;
        const next = (startedAlone < RUNNING_PER_CONNECTION ? forSet(own, lead, { id: set.id, priority: setPriority(set) }, now, this.newId()) : undefined) ?? (record?.with ? own : undefined);
        if (next) { this.put(next); changed.add(recordKey(connectionId, set.lead)); }
      } catch { /* The next pass decides this set again. */ }
    }
  }
  private async pass() {
    if (!this.workspace.allowed()) return;
    await this.stopping;
    const state = await this.workspace.control.read(), cards = this.cards(state), settings = investigationSettings(this.options.settings()), now = this.now(), changed = new Set<string>();
    if (settings.investigate && this.workspace.agents) await this.forSets(state, cards, now, changed);
    // ONCALL-GROUP-05: no alert of a set starts an investigation of its own by itself.
    const inSets = new Set(this.sets().flatMap(({ connectionId, memory }) => memory.sets.flatMap(set => set.members.map(groupId => recordKey(connectionId, groupId)))));
    for (const [key, card] of cards) {
      if (this.abort.signal.aborted) return;
      try {
        if (!settings.investigate || !this.workspace.agents || inSets.has(key) || this.workspace.storage.get(INVESTIGATIONS, key)) continue;
        const resource = state.resources.find(entry => entry.id === card.resourceId)!, snapshot = await this.workspace.resources.lastProviderRead(card.id);
        const alert = facts(resource, snapshot?.detail?.group as unknown as OncallAlertGroup | undefined);
        const next = alert && byItself(this.record(alert.connectionId, alert.groupId), alert, card.attentionSources?.[ALERT_SOURCE] === 'input', now, this.newId());
        if (next) { this.put(next); changed.add(key); }
      } catch { /* The next pass decides this card again. */ }
    }
    for (const record of this.records()) {
      const key = recordKey(record.connectionId, record.groupId), card = cards.get(key);
      const group = card ? (await this.workspace.resources.lastProviderRead(card.id).catch(() => undefined))?.detail?.group as unknown as OncallAlertGroup | undefined : undefined;
      const next = observeAlert(record, { onMap: Boolean(card), ...(group ? { resolved: group.state === 'RESOLVED' } : {}) }, now);
      try { if (next === 'prune') this.workspace.storage.delete(INVESTIGATIONS, key); else if (next) this.put(next); } catch { /* Noted again by the next pass. */ }
    }
    const ended: string[] = [];
    for (const record of this.records()) {
      const run = currentRun(record), overdue = run?.state === 'running' && this.gaveNoReport(state, run.id, run.agentNodeId);
      const next = (overdue ? noReport(record, now) : undefined) ?? (settings.investigate ? undefined : offInSettings(record, now));
      if (next) { this.put(next); changed.add(recordKey(record.connectionId, record.groupId)); }
      if (overdue) ended.push(run.agentNodeId ?? '');
    }
    for (const agentNodeId of ended) await this.stopSession(state, agentNodeId);
    for (const key of this.notePersonWaits(state, now)) changed.add(key);
    await this.askOnAlerts(cards);
    for (const key of changed) { await this.repaint(cards.get(key)?.id); const record = this.workspace.storage.get(INVESTIGATIONS, key)?.value as unknown as InvestigationRecord | undefined; if (record && currentRun(record)?.set) await this.repaintTogether(record.connectionId, record.groupId); }
    await this.retire(now);
    const ready = this.records().filter(record => !this.launching.has(recordKey(record.connectionId, record.groupId)) && !this.unrecorded.has(currentRun(record)?.id ?? ''));
    for (const record of toStart(ready, record => cards.has(recordKey(record.connectionId, record.groupId)))) {
      if (this.abort.signal.aborted) return;
      await this.launch(record, cards.get(recordKey(record.connectionId, record.groupId))!).catch(() => {});
    }
  }
  /** An agent.session the package started for an investigation, by the data its launch gave it. */
  private investigationOfAgent(state: WorkspaceState, node: Node) {
    const data = state.resources.find(entry => entry.id === node.resourceId)?.data.investigation as { runId?: unknown } | undefined;
    return typeof data?.runId === 'string' ? data.runId : undefined;
  }
  /** The agent waits for the person: a question, a permission or an approval, not Claude's idle prompt. */
  private waitingOnPerson(state: WorkspaceState, agent: Node) {
    if (agent.attention !== 'input') return false;
    const data = state.resources.find(entry => entry.id === agent.resourceId)?.data, sessionId = data?.sessionId;
    if ((data?.provider ?? 'claude') === 'claude' && agent.attentionNote === 'Agent waiting') return false;
    return !(typeof sessionId === 'string' && this.workspace.store.agentObservation(sessionId)?.event === 'Notification:idle_prompt');
  }
  /** Idle without reporting, by the rule of a rollout validation agent: not working, no background work it waits for, and not
   * waiting on the person. */
  private idle(state: WorkspaceState, agent: Node | undefined) {
    if (!agent || isOffMap(agent, state.nodes)) return true;
    if (agent.activity === 'working') return false;
    const sessionId = state.resources.find(entry => entry.id === agent.resourceId)?.data.sessionId, background = typeof sessionId === 'string' ? this.workspace.store.agentBackground(sessionId) : undefined;
    if (background?.turnEnded && background.tasks.length) return false;
    return !this.waitingOnPerson(state, agent);
  }
  /** ONCALL-INV-14: whether a running run gave no report: WORK_DEADLINE_MS of work, not counting time the agent waits on the
   * person, or idle at its prompt for the rollout validation's wait. Measured on the elapsed clock, so a wall-clock jump moves neither. */
  private gaveNoReport(state: WorkspaceState, runId: string, agentNodeId: string | undefined) {
    const t = this.elapsed(), agent = state.nodes.find(node => node.id === agentNodeId), tracked = this.work.get(runId) ?? { at: t, workedMs: 0 };
    const waiting = agent ? this.waitingOnPerson(state, agent) : false, idle = this.idle(state, agent);
    const next = { at: t, workedMs: tracked.workedMs + (waiting ? 0 : t - tracked.at), ...(idle ? { idleSince: tracked.idleSince ?? t } : {}) };
    this.work.set(runId, next);
    const over = next.workedMs >= WORK_DEADLINE_MS || next.idleSince !== undefined && t - next.idleSince >= IDLE_WITHOUT_REPORT_MS;
    if (over) this.work.delete(runId);
    return over;
  }
  /** Notes on each running run whether its agent waits for the person, so the cue and the panel say "Waiting for you". */
  private notePersonWaits(state: WorkspaceState, now: number) {
    const changed: string[] = [];
    for (const record of this.records()) {
      const run = currentRun(record);
      if (run?.state !== 'running') continue;
      const agent = state.nodes.find(node => node.id === run.agentNodeId), waiting = agent && this.waitingOnPerson(state, agent) ? agent.attentionAt ?? new Date(now).toISOString() : undefined;
      if (waiting === run.waitingSince) continue;
      const next = { ...run }; if (waiting) next.waitingSince = waiting; else delete next.waitingSince;
      this.put({ ...record, runs: [...record.runs.slice(0, -1), next] }); changed.push(recordKey(record.connectionId, record.groupId));
    }
    return changed;
  }
  /** ONCALL-NEEDS-03: Needs me on the alert while its hidden investigation agent waits for the person, once per request, cleared
   * when answered or when the run ends; the same path as a rollout's waiting validation agent. While the alert itself asks, its
   * own note stays and nothing changes; an agent on the map asks on its own card. */
  private async askOnAlerts(cards: Map<string, Node>) {
    const state = await this.workspace.control.read(), commands: WorkspaceCommand[] = [];
    for (const record of this.records()) {
      const card = state.nodes.find(node => node.id === cards.get(recordKey(record.connectionId, record.groupId))?.id);
      if (!card || card.attentionSources?.[ALERT_SOURCE] === 'input') continue;
      const run = currentRun(record), agent = state.nodes.find(node => node.id === run?.agentNodeId);
      const asks = run?.state === 'running' && run.waitingSince && agent?.hiddenAt && !isOffMap(agent, state.nodes) ? { agent, since: run.waitingSince } : undefined;
      const command = validationAttentionCommand(card, INPUT_SOURCE, asks ? { reason: 'input', note: 'Investigation needs you', eventId: `${asks.agent.id}:${asks.since}:${asks.agent.hiddenAt}` } : { reason: null });
      if (command) commands.push(command);
    }
    if (!commands.length) return;
    await this.workspace.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'checkly-oncall-investigation' }, commands: commands.slice(0, MAXIMUM_COMMANDS_PER_ENVELOPE) })
      .catch(error => { if ((error as { code?: string }).code === 'REVISION_CONFLICT') this.again = true; });
    await this.workspace.broadcast();
  }
  /** Not working, waiting on no helper, and not held at a question: Claude's idle prompt only, as for a rollout validation agent. */
  private atPrompt(state: WorkspaceState, agent: Node) {
    if (agent.activity === 'working' || agent.beside || agent.helpers) return false;
    if (agent.attention !== 'input') return true;
    const sessionId = state.resources.find(entry => entry.id === agent.resourceId)?.data.sessionId;
    return typeof sessionId === 'string' && this.workspace.store.agentObservation(sessionId)?.event === 'Notification:idle_prompt';
  }
  /** Retires hidden investigation agents as rollout validation does: one whose run ended and that sat idle at its prompt for
   * HIDDEN_AGENT_IDLE_MS is archived, which stops its session and keeps its conversation; one archived for
   * ARCHIVED_VALIDATION_AGENT_KEPT_MS is deleted. An agent the person put on the map is theirs and never retired here. */
  private async retire(now: number) {
    const state = await this.workspace.control.read(), live = new Set(this.records().flatMap(record => { const run = currentRun(record); return run && (run.state === 'waiting' || run.state === 'running') ? [run.id] : []; }));
    const commands: WorkspaceCommand[] = [], seen = new Set<string>();
    for (const node of state.nodes) {
      const runId = this.investigationOfAgent(state, node);
      if (!runId || !node.hiddenAt) continue;
      if (node.archivedAt) { if (now - Date.parse(node.archivedAt) >= ARCHIVED_VALIDATION_AGENT_KEPT_MS) commands.push({ type: 'node.delete', id: node.id }); continue; }
      if (live.has(runId) || !this.atPrompt(state, node)) continue;
      seen.add(node.id);
      const since = this.idleHidden.get(node.id) ?? now; this.idleHidden.set(node.id, since);
      if (now - since >= HIDDEN_AGENT_IDLE_MS) commands.push({ type: 'node.archive', id: node.id });
    }
    for (const id of this.idleHidden.keys()) if (!seen.has(id)) this.idleHidden.delete(id);
    if (!commands.length) return;
    await this.workspace.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'checkly-oncall-investigation' }, commands: commands.slice(0, MAXIMUM_COMMANDS_PER_ENVELOPE) }).catch(() => {});
    await this.workspace.broadcast();
  }
  private newId() { return this.options.newId?.() ?? randomUUID(); }
  private async repaint(nodeId: string | undefined) {
    if (!nodeId) return;
    await this.workspace.resources.refreshPresentation(nodeId).catch(() => {});
  }
  /** The cards of the alerts investigated together with `groupId`'s run, whose cues follow it, and the On-call items, whose line
   * of the set gives its state (ONCALL-GROUP-08). */
  private async repaintTogether(connectionId: string, groupId: string) {
    const together = this.records().filter(record => record.connectionId === connectionId && record.with?.groupId === groupId);
    if (!together.length) return;
    const state = await this.workspace.control.read(), cards = this.cards(state);
    for (const record of together) await this.repaint(cards.get(recordKey(connectionId, record.groupId))?.id);
    const shifts = new Set(state.resources.filter(entry => entry.pluginId === SHIFT_TYPE && entry.connectionId === connectionId).map(entry => entry.id));
    for (const node of state.nodes.filter(entry => shifts.has(entry.resourceId ?? '') && isDrawn(entry, state.nodes))) await this.reread(node.id);
  }
  /** Reads the card again from the shared read, which asks the provider nothing within its minute, so the Needs me note
   * follows the record (ONCALL-NEEDS-01). */
  private async reread(nodeId: string) { await this.workspace.resources.read(nodeId, true, this.abort.signal, true).catch(() => {}); }

  /** Where the agent starts: the setting, else the folder of the card's project, else the host's fallback. */
  private directory(state: WorkspaceState, card: Node, configured: string) {
    if (configured) {
      let folder = false;
      try { folder = isAbsolute(configured) && statSync(configured).isDirectory(); } catch { folder = false; }
      if (!folder) throw new Error('The working directory in Settings does not exist. Choose another one.');
      return configured;
    }
    return state.nodes.find(node => node.id === card.projectId && !node.resourceId)?.workingDirectory || this.workspace.agents!.fallbackDirectory();
  }
  private async skillsIn(provider: string, cwd: string) {
    const listed = (this.options.skills ?? workingDirectorySkills)(provider, cwd).catch(() => undefined);
    return Promise.race([listed, new Promise<undefined>(resolve => setTimeout(resolve, SKILLS_WAIT_MS, undefined).unref?.())]);
  }
  private async readAction<T>(nodeId: string, actionId: string, input: JsonObject = {}): Promise<T | undefined> {
    return await this.workspace.resources.execute(nodeId, actionId, input, AbortSignal.any([this.abort.signal, AbortSignal.timeout(20_000)])).catch(() => undefined) as T | undefined;
  }
  /** ONCALL-GROUP-06: the alerts of the set in the order they first fired, the first to fire and one of the most frequent title
   * in full besides the lead (two detail reads), and the linked incident from the On-call item's lists. */
  private async setAsk(state: WorkspaceState, card: Node, connectionId: string, set: AlertSet, open: boolean) {
    const alerts: SetAlert[] = set.members.filter(groupId => !open || !set.resolved.includes(groupId)).map(groupId => ({ groupId, title: set.facts[groupId]?.title ?? '', priority: set.facts[groupId]?.priority ?? null, state: set.resolved.includes(groupId) ? 'RESOLVED' : set.facts[groupId]?.state ?? 'FIRING',
      source: set.facts[groupId]?.source ?? '', firedAt: set.facts[groupId]?.firedAt ?? '' })).sort((a, b) => Date.parse(a.firedAt) - Date.parse(b.firedAt) || a.groupId.localeCompare(b.groupId));
    const first = alerts.find(alert => alert.groupId !== set.lead), titles = new Map<string, number>();
    for (const alert of alerts) titles.set(alert.title, (titles.get(alert.title) ?? 0) + 1);
    const frequent = alerts.filter(alert => alert.groupId !== set.lead && alert.groupId !== first?.groupId).sort((a, b) => (titles.get(b.title) ?? 0) - (titles.get(a.title) ?? 0))[0];
    const samples = (await Promise.all([first, frequent].filter((alert): alert is SetAlert => Boolean(alert)).map(async alert => {
      const detail = await this.readAction<{ group: OncallAlertGroup; alerts: OncallAlert[]; timeline: OncallTimelineEntry[] }>(card.id, ACTIONS.alertDetail, { groupId: alert.groupId, members: false });
      return detail && { groupId: alert.groupId, group: detail.group, alerts: detail.alerts, timeline: detail.timeline };
    }))).filter(sample => sample !== undefined);
    const shift = state.nodes.find(node => state.resources.some(entry => entry.id === node.resourceId && entry.pluginId === SHIFT_TYPE && entry.connectionId === connectionId));
    const lists = shift ? (await this.workspace.resources.lastProviderRead(shift.id).catch(() => undefined))?.detail?.lists as unknown as OncallLists | undefined : undefined;
    const incident = set.incidentId ? lists?.incidents.find(entry => entry.id === set.incidentId) : undefined;
    return { alerts, samples, ...(incident ? { incident: { number: incident.number, name: incident.name } } : {}) };
  }
  /** ONCALL-INV-04: the hidden agent beside the alert, linked to it. A launch that fails says so on the alert and is not
   * tried again by itself; one whose outcome is unknown stays running for the No report rule. */
  private async launch(queued: InvestigationRecord, card: Node) {
    const key = recordKey(queued.connectionId, queued.groupId), run = currentRun(queued)!;
    let launched: string | undefined;
    this.launching.add(key);
    try {
      const agents = this.workspace.agents, settings = investigationSettings(this.options.settings());
      if (!agents) throw new Error('Starting an agent is not available here: agent sessions are not configured.');
      await agents.ready(settings.provider);
      const state = await this.workspace.control.read(), cwd = this.directory(state, card, settings.directory);
      const snapshot = await this.workspace.resources.read(card.id, true, this.abort.signal, true).catch(() => undefined) as ResourceSnapshot | undefined;
      const group = snapshot?.detail?.group as unknown as OncallAlertGroup | undefined;
      if (!group) return;
      const set = run.set && this.setOf(queued.connectionId, run.set.id);
      // ONCALL-GROUP-05: a set's run leaves the queue unstarted only when every one of its alerts was resolved before its turn.
      if (run.by === 'alert' && (run.set ? !set || set.members.every(groupId => set.resolved.includes(groupId)) : group.state === 'RESOLVED')) {
        const current = this.record(queued.connectionId, queued.groupId), skipped = current && currentRun(current)?.id === run.id ? resolvedBeforeTurn(current, this.now()) : undefined;
        if (skipped) { this.put(skipped); await this.repaint(card.id); this.again = true; }
        return;
      }
      const [detail, history, skills] = await Promise.all([
        this.readAction<{ alerts: OncallAlert[]; timeline: OncallTimelineEntry[] }>(card.id, ACTIONS.alertDetail),
        this.readAction<{ days: number[] }>(card.id, ACTIONS.alertHistory),
        this.skillsIn(settings.provider, cwd)]);
      const seed = `checkly-oncall:investigation:${run.id}`, agentNodeId = stableUuid(`${seed}:node`), label = `Investigating ${group.title}`.slice(0, 60).trim();
      const repositories = [...await (this.options.repositories ?? githubRepositories)(cwd).catch(() => [])];
      const told = { skill: skills?.includes(settings.skill) ? settings.skill : SKILL_NAME, draftPullRequests: settings.draftPullRequests, repositories };
      const incident = snapshot?.detail?.incident as { number: number; name: string } | undefined, setAsk = set ? await this.setAsk(state, card, queued.connectionId, set, run.by === 'person') : undefined;
      const ask = { alertNodeId: card.id, runId: run.id, group, ...(detail ? { alerts: detail.alerts, timeline: detail.timeline } : {}), ...(incident ? { incident } : {}),
        ...(history ? { history: history.days } : {}), ...(skills ? { skills } : {}), skill: settings.skill, draftPullRequests: settings.draftPullRequests, repositories };
      const { prompt, listed } = setAsk ? setPrompt({ ...ask, set: setAsk }) : { prompt: investigationPrompt(ask), listed: undefined };
      const record = this.record(queued.connectionId, queued.groupId);
      if (!record || currentRun(record)?.id !== run.id || currentRun(record)?.state !== 'waiting') return;
      const toldSet = run.set && setAsk && listed ? { set: { ...run.set, alerts: listed, more: setAsk.alerts.length - listed.length, ...(setAsk.incident ? { incident: setAsk.incident } : {}) } } : {};
      // A run whose set is gone at its turn investigates its own alert alone, in prompt and report (ONCALL-GROUP-05).
      const alone = { ...currentRun(record)! };
      delete alone.set;
      this.put(started(toldSet.set ? record : { ...record, runs: [...record.runs.slice(0, -1), alone] }, { agentNodeId, provider: settings.provider, told, ...(history ? { history: history.days } : {}), ...toldSet }, this.now()));
      this.work.set(run.id, { at: this.elapsed(), workedMs: 0 });
      await this.repaint(card.id);
      if (run.set) await this.repaintTogether(queued.connectionId, queued.groupId);
      const request: ResourceCreate = { requestId: stableUuid(`${seed}:session`), nodeId: agentNodeId, resourceId: stableUuid(`${seed}:resource`), pluginId: 'agent.session', title: label,
        ...(card.projectId ? { projectId: card.projectId } : {}), placedBy: card.id, hidden: { label, for: card.id },
        connections: [{ id: stableUuid(`${seed}:link`), otherId: card.id, kind: 'reference', sourceIsNew: false }], data: { provider: settings.provider, cwd } };
      try { await agents.launch(request, { prompt, data: { investigation: { alertNodeId: card.id, runId: run.id }, resumeAtStartup: false, itemContentWithheld: true } }); }
      catch (error) { if ((error as { code?: string }).code !== 'LAUNCH_UNCERTAIN') throw error; }
      launched = agentNodeId;
    } catch (error) {
      try {
        const record = this.record(queued.connectionId, queued.groupId);
        if (record && currentRun(record)?.id === run.id && ['waiting', 'running'].includes(currentRun(record)!.state)) {
          this.put(launchFailed(record, (error as Error).message || 'The agent could not start.', this.now()));
          await this.repaint(card.id);
        }
      } catch { this.unrecorded.add(run.id); }
    } finally { this.launching.delete(key); }
    if (!launched) return;
    // From here on the agent runs: what fails is not its start.
    const latest = currentRun(this.record(queued.connectionId, queued.groupId));
    if (latest?.id !== run.id || latest.state !== 'running') await this.stopSession(await this.workspace.control.read(), launched);
    await this.workspace.broadcast().catch(() => {});
  }

  /** The alert card of `nodeId`; for an incident, the card of the alert that carries its alerts' investigation (ONCALL-GROUP-08). */
  private alertOf(state: WorkspaceState, nodeId: string) {
    let card = state.nodes.find(node => node.id === nodeId), resource = state.resources.find(entry => entry.id === card?.resourceId);
    if (resource?.pluginId === INCIDENT_TYPE && resource.connectionId) {
      const incidentId = String(resource.data.incidentId).toLowerCase(), lead = this.sets().find(entry => entry.connectionId === resource!.connectionId)?.memory.sets.find(set => set.incidentId === incidentId)?.lead;
      card = lead ? this.cards(state).get(recordKey(resource.connectionId, lead)) : undefined; resource = state.resources.find(entry => entry.id === card?.resourceId);
      if (!card) throw new Error('No alert of this incident carries an investigation.');
    }
    if (!card || resource?.pluginId !== ALERT_TYPE || !resource.connectionId) throw new Error('Open an alert to investigate it.');
    return { card, resource, connectionId: resource.connectionId, groupId: String(resource.data.groupId).toLowerCase() };
  }
  /** The record whose investigation `groupId`'s card shows and acts on: the alert's own, or, for the lead of a set whose
   * investigation stayed with an earlier lead, that one (ONCALL-GROUP-05). */
  private shownRecord(connectionId: string, groupId: string) {
    const record = this.record(connectionId, groupId), run = currentRun(record);
    if (!record?.with || run && run.state !== 'skipped' || this.setOf(connectionId, record.with.setId)?.lead !== groupId) return record;
    return this.record(connectionId, record.with.groupId) ?? record;
  }
  /** ONCALL-GROUP-08: the alerts a run of a set looked at, the numbers its report does not explain, and those that joined after
   * it started, each with its card when it has one on the map. */
  private together(state: WorkspaceState, connectionId: string, run: InvestigationRun | undefined) {
    if (!run?.set) return undefined;
    const set = this.setOf(connectionId, run.set.id), cards = this.cards(state), told = run.set.alerts ?? [];
    const row = (groupId: string, number?: number) => ({ groupId, ...(number ? { number: `A${number}` } : {}), title: set?.facts[groupId]?.title ?? 'Alert', priority: set?.facts[groupId]?.priority ?? null,
      ...(cards.get(recordKey(connectionId, groupId)) ? { resourceId: cards.get(recordKey(connectionId, groupId))!.resourceId } : {}) });
    const count = told.length ? told.length + (run.set.more ?? 0) : set?.members.filter(groupId => !set.resolved.includes(groupId)).length ?? 0;
    const notExplained = run.report?.notExplained?.map(number => Number(number.slice(1))).filter(number => told[number - 1]).map(number => row(told[number - 1], number)) ?? [];
    const joinedLater = run.startedAt !== undefined && told.length ? (set?.members ?? []).filter(groupId => !told.includes(groupId) && (set!.joinedAt[groupId] ?? 0) > run.startedAt!).map(groupId => row(groupId)) : [];
    return { count, ...(run.set.incident ? { incident: run.set.incident } : {}), ...(run.report ? { explained: count - notExplained.length } : {}), notExplained, joinedLater };
  }
  /** "Investigate with an agent" and "Investigate again" (ONCALL-INV-05). */
  async startByPerson(nodeId: string) {
    const state = await this.workspace.control.read(), { card, resource, connectionId, groupId } = this.alertOf(state, nodeId);
    if (!isDrawn(card, state.nodes)) throw new Error('Bring the alert back to the map before investigating it.');
    if (!this.workspace.agents) throw new Error('Starting an agent is not available here: agent sessions are not configured.');
    const snapshot = await this.workspace.resources.lastProviderRead(card.id), alert = facts(resource, snapshot?.detail?.group as unknown as OncallAlertGroup | undefined);
    if (!alert) throw new Error('The alert has not been read yet. Refresh it, then start the investigation.');
    // ONCALL-GROUP-05: "Investigate again" on the alert that carries a set investigates the set's open alerts together.
    const set = this.sets().find(entry => entry.connectionId === connectionId)?.memory.sets.find(entry => entry.lead === groupId && entry.members.some(id => id !== groupId && !entry.resolved.includes(id)));
    const queued = byPerson(this.record(connectionId, groupId), alert, this.now(), this.newId()), run = currentRun(queued);
    const next = queued && run && set ? { ...queued, runs: [...queued.runs.slice(0, -1), { ...run, set: { id: set.id, priority: setPriority(set) } }] } : queued;
    if (!next) throw new Error('An investigation of this alert is already waiting or running.');
    this.put(next);
    await this.repaint(card.id);
    await this.run();
    return this.view(nodeId);
  }
  /** "Stop": the run ends, and its agent's session is stopped; its conversation is kept. */
  async stop(nodeId: string) {
    const state = await this.workspace.control.read(), { connectionId, groupId, card } = this.alertOf(state, nodeId), record = this.shownRecord(connectionId, groupId);
    const next = record && stopRun(record, this.now());
    if (!next) throw new Error('No investigation of this alert is waiting or running.');
    this.put(next);
    await this.repaint(card.id);
    await this.stopSession(state, currentRun(record)?.agentNodeId);
    return this.view(nodeId);
  }
  /** "Show the agent" puts its card beside the alert (ONCALL-INV-04). */
  async show(nodeId: string) {
    const state = await this.workspace.control.read(), { connectionId, groupId } = this.alertOf(state, nodeId), record = this.shownRecord(connectionId, groupId);
    const agentNodeId = record?.runs.findLast(run => run.agentNodeId)?.agentNodeId, agent = state.nodes.find(node => node.id === agentNodeId);
    if (!agent) throw new Error('The agent of this investigation is no longer on your table.');
    if (agent.hiddenAt) {
      await this.workspace.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'checkly-oncall-investigation' }, commands: [{ type: 'node.show', id: agent.id, near: [nodeId] }] });
      await this.workspace.broadcast();
    }
    return { agentNodeId: agent.id };
  }
  /** The report of ONCALL-INV-09, from the agent the run was started for. */
  async report(nodeId: string, agentNodeId: string, input: JsonObject) {
    const state = await this.workspace.control.read(), { card, connectionId, groupId } = this.alertOf(state, nodeId);
    const outcome = acceptReport(this.record(connectionId, groupId), agentNodeId, input, { draftPullRequests: investigationSettings(this.options.settings()).draftPullRequests, now: this.now() });
    if ('refusal' in outcome) throw new Error(outcome.refusal);
    this.put(outcome.record);
    await this.reread(card.id);
    await this.repaint(card.id);
    if (currentRun(outcome.record)?.set) await this.repaintTogether(connectionId, groupId);
    const pull = pullRequestOf(outcome.record);
    if (pull) await this.placePullRequest(card.id, connectionId, groupId, pull.url).catch(() => {});
    return { accepted: true, verdict: outcome.report.verdict };
  }
  /** ONCALL-INV-12: the pull request as the app's pull request item beside the alert, linked to it, once; without a GitHub
   * connection the findings show its address. */
  private async placePullRequest(alertNodeId: string, connectionId: string, groupId: string, url: string) {
    const github = this.options.githubConnection?.(), record = this.record(connectionId, groupId);
    if (!github || !record || record.placed?.includes(url)) return;
    const registry = this.workspace.control.registry;
    if (!registry.get(PULL_REQUEST_TYPE)) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.workspace.control.read(), alert = state.nodes.find(node => node.id === alertNodeId);
      if (!alert || !isDrawn(alert, state.nodes)) return;
      const existing = state.resources.find(entry => entry.pluginId === PULL_REQUEST_TYPE && registry.identity(entry) === pullIdentity(url));
      if (existing && state.nodes.some(node => node.resourceId === existing.id && !isOffMap(node, state.nodes))) { this.markPlaced(connectionId, groupId, url); return; }
      const layout = this.workspace.store.readMapLayout?.(), sizes = layout?.sizes ?? {};
      const boxes = layoutFootprints(state.nodes, state.resources, registry, sizes), from = itemFootprint(alert, state.resources, registry, sizes);
      const size = itemFootprint({ id: '', title: '', resourceId: PULL_REQUEST_TYPE, position: { x: 0, y: 0 } } as Node, [{ id: PULL_REQUEST_TYPE, pluginId: PULL_REQUEST_TYPE, schemaVersion: 1, title: '', data: {} }], registry, sizes);
      const position = columnSlot(boxes, from.x + from.width / 2 + COLUMN_GAP + size.width / 2, from.y, { width: size.width, height: size.height }, ITEM_GAP, layout?.snap);
      const parts = pullParts(url), seed = `checkly-oncall:pull-request:${alertNodeId}:${pullIdentity(url)}`, id = stableUuid(`${seed}:node`);
      const commands: WorkspaceCommand[] = [{ type: 'item.create', id, resource: { id: existing?.id ?? stableUuid(`${seed}:resource`), pluginId: PULL_REQUEST_TYPE, schemaVersion: registry.get(PULL_REQUEST_TYPE)?.schemaVersion ?? 1,
        title: `${parts.repo}#${parts.number}`, data: parts, connectionId: github }, ...(alert.projectId ? { projectId: alert.projectId } : {}), position, links: [{ otherId: alertNodeId, kind: 'reference', newItemIs: 'target' }] }, { type: 'node.move', id, position }];
      try {
        await this.workspace.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'providers' }, commands });
        this.markPlaced(connectionId, groupId, url);
        await this.workspace.broadcast();
        void this.workspace.resources.read(id, false, this.abort.signal, true).catch(() => {});
        return;
      } catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') throw error; }
    }
  }

  /** Notes on the record as it is now that a pull request was placed, and nothing else. */
  private markPlaced(connectionId: string, groupId: string, url: string) {
    const record = this.record(connectionId, groupId);
    if (record && !record.placed?.includes(url)) this.put({ ...record, placed: [...record.placed ?? [], url] });
  }
  /** What the alert's view shows (ONCALL-INV-16), read on open and refresh only. */
  async view(nodeId: string): Promise<JsonValue> {
    const state = await this.workspace.control.read(), { connectionId, groupId } = this.alertOf(state, nodeId), own = this.record(connectionId, groupId), settings = investigationSettings(this.options.settings());
    const shown = this.shownRecord(connectionId, groupId), record = shown && shown.groupId !== groupId ? { ...shown, groupId, runs: shown.runs.filter(entry => entry.set?.id === own?.with?.setId && entry.reason !== MOVED) } : own;
    const run = currentRun(record), findings = findingsOf(record), pull = pullRequestOf(record);
    const agentOf = (agentNodeId?: string) => state.nodes.find(node => node.id === agentNodeId);
    const shape = (entry: typeof run) => entry && { ...entry, agent: AGENT_NAMES[entry.provider ?? ''] ?? 'Agent', agentOnTable: Boolean(agentOf(entry.agentNodeId)) };
    const pullNode = pull && state.nodes.find(node => { const resource = state.resources.find(entry => entry.id === node.resourceId); return resource?.pluginId === PULL_REQUEST_TYPE && this.workspace.control.registry.identity(resource) === pullIdentity(pull.url) && isDrawn(node, state.nodes); });
    const reason = run ? undefined : record?.notStarted ? `Not started by itself: it was first seen ${record.notStarted}.` : !this.workspace.agents ? 'Investigations need agent sessions, which are not available here.'
      : !settings.investigate ? 'Investigations are off in Settings.' : 'Not started: this alert has not asked you yet.';
    const together = this.together(state, connectionId, run?.set ? run : findings), carrier = record?.with ? this.record(connectionId, record.with.groupId) : undefined;
    const carrierCard = record?.with ? this.cards(state).get(recordKey(connectionId, record.with.groupId)) : undefined, words = record?.with && togetherWords(groupId, carrier, record.with.setId);
    const carriedBy = record?.with && words && (!run || run.state === 'skipped') ? { title: carrier?.title ?? 'Another alert', ...(carrierCard ? { resourceId: carrierCard.resourceId } : {}), label: words.label, tone: words.tone } : undefined;
    return { ...(run && !carriedBy ? { run: shape(run) } : {}), ...(findings && findings !== run ? { findings: shape(findings) } : {}), ...(reason && !carriedBy ? { reason } : {}),
      ...(pull ? { pullRequest: { ...pull, ...(pullNode ? { resourceId: pullNode.resourceId } : {}) } } : {}), ...(together ? { together } : {}), ...(carriedBy ? { carriedBy } : {}), available: Boolean(this.workspace.agents) } as unknown as JsonValue;
  }
}
