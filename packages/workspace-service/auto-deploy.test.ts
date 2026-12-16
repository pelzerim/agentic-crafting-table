import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import type { WorkspaceCommand } from '../core/control.ts';
import { applyAtHead } from './apply-at-head.ts';
import { creationConnections, creationNear, requestConnections } from '../core/resource-creation.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';
import type { HostedLaunch } from '../session-runtime/agent-plan.ts';
import { discoveredLinkId } from './resources.ts';
import type { ResourceCoordinator } from './resources.ts';
import type { SessionCoordinator } from './sessions.ts';
import { rolloutDiscoveryKey } from '../provider-runtime/github-status.ts';
import type { RolloutObservation } from '../provider-runtime/github-rollout.ts';
import type { PullMergeReadiness } from '../provider-runtime/github.ts';
import { AutoDeploys, AUTO_DEPLOY_COLLECTION, autoDeployArmed, autoDeployFollowing, validationRequestFailure } from './auto-deploy.ts';
import { armRecord, AUTO_DEPLOY_OPERATION, AUTO_DEPLOY_PERSON_ONLY, AUTO_DEPLOY_SETTINGS_VIEW } from '../../src/resource-plugins/items/github-rollout/auto-deploy.ts';
import type { AutoDeploySettings as Settings } from '../../src/resource-plugins/items/github-rollout/auto-deploy.ts';
import { windowOnlyCall } from '../plugin-sdk/host.ts';
import { humanOnlyMessage } from '../../src/resource-plugins/host.ts';
import type { AutoDeployRecord } from '../../src/resource-plugins/items/github-rollout/auto-deploy.ts';
import { agentRuntimeRefusal } from '../core/runtime.ts';
import { agentsMayNotActMessage } from '../../src/resource-plugins/host.ts';
import { VALIDATION_AGENT } from '../../src/resource-plugins/items/github-rollout/validation.ts';
import { rolloutPresentation } from '../../src/resource-plugins/items/github-rollout/service.ts';
import type { JsonObject } from '../../src/resource-plugins/types.ts';

const T0 = Date.parse('2026-10-08T10:00:00Z'), head = 'a'.repeat(40), sha = 'c'.repeat(40);
/** `taken`: GitHub took the write, but its reply never confirmed it. */
type Outcome = 'succeeded' | 'failed' | 'unknown' | 'taken';

/** A pull request in a project, its merge discovering one rollout. GitHub is a script: readiness, snapshots and
 * observations the test sets, and writes journaled in the real job table the way the resource coordinator does. */
async function fixture(options: { starter?: boolean; tagging?: boolean; directory?: string; sessions?: boolean; validated?: { label: string; state: string; verdict?: string; stale?: boolean; finishedAt?: number; requestedAt?: number; scope: { runId: number; attempt: number; jobs?: number[]; environments?: string[] } }[] } = {}) {
  const directory = options.directory ?? mkdtempSync(join(tmpdir(), 'craft-auto-deploy-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const apply = async (commands: WorkspaceCommand[]) => control.dispatch({ commandId: randomUUID(), expectedRevision: (await control.read()).revision, actor: { kind: 'user', id: 'test' }, commands });
  if (!options.directory) await apply([
    { type: 'project.create', id: 'web', title: 'Web', summary: '', position: { x: 0, y: 0 }, workingDirectory: '/work/web' },
    { type: 'item.add', id: 'pr', resourceId: 'pr-r', pluginId: 'github.pull-request', title: 'Batch exports', projectId: 'web', position: { x: 300, y: 200 }, data: { owner: 'acme', repo: 'app', number: 42 } },
  ]);
  let now = T0;
  const readiness: PullMergeReadiness = { pullRequestId: 'PR_node42', number: 42, title: 'Batch exports', lifecycle: 'open', head, base: 'main', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', checks: 'passing', queued: false, queueEnabled: false, mergeWhenReady: false, method: 'SQUASH' };
  const github = { readiness, failing: [] as string[], observation: undefined as RolloutObservation | undefined, outcomes: {} as Record<string, Outcome>, reads: 0, rolloutReads: 0, rolloutReadFails: false,
    /** What happens to the rollout on GitHub while an approval's request is under way, whatever became of the request. */
    meanwhile: undefined as ((observation: RolloutObservation) => RolloutObservation) | undefined,
    writes: [] as { nodeId: string; actionId: string; input: JsonObject }[], approvable: '', merged: false };
  /** Items whose map cues were recomputed from the saved read. */
  const repainted: string[] = [];
  const resources = {
    async lastProviderRead(nodeId: string) {
      if (nodeId === 'pr') return { detail: { pull: { title: github.readiness.title, state: github.merged ? 'closed' : 'open', merged: github.merged, draft: github.readiness.lifecycle === 'draft', base: { ref: 'main' }, head: { ref: 'feature/exports', sha: github.readiness.head } }, ...(github.failing.length ? { failingChecks: github.failing } : {}) } };
      return github.observation ? { detail: github.observation } : null;
    },
    async execute(nodeId: string, actionId: string, input: JsonObject) {
      if (actionId === 'pr.mergeReadiness') { github.reads++; return structuredClone(github.readiness); }
      if (actionId === 'rollout.approval.options') return { current: '', context: { runId: '101', attempt: '1', environmentIds: github.approvable, sourceResourceId: 'rollout-r' }, options: [{ id: 'approve', label: 'Confirm' }] };
      github.writes.push({ nodeId, actionId, input });
      const job = store.enqueueJob(String(input.requestId), { action: 'resource.action', nodeId, arguments: { actionId, input } });
      if (job.state !== 'queued') throw new Error('The previous update could not be confirmed.');
      store.transitionJob(job.id, 'queued', 'running');
      const outcome = github.outcomes[actionId] ?? 'succeeded';
      if (outcome === 'failed') { store.transitionJob(job.id, 'running', 'failed', { error: 'GitHub declined the merge: Pull Request is not mergeable' }); throw new Error('GitHub declined the merge: Pull Request is not mergeable'); }
      if (outcome === 'taken' && actionId === 'rollout.approve' && github.observation) github.observation = { ...github.observation, gates: [] };
      if (actionId === 'rollout.approve' && github.observation && github.meanwhile) github.observation = github.meanwhile(github.observation);
      if (outcome === 'unknown' || outcome === 'taken') { store.transitionJob(job.id, 'running', 'outcome-unknown', { error: 'GitHub may have merged it.' }); throw new Error('GitHub may have merged it.'); }
      if (actionId === 'pr.showShip') github.readiness.title = `[ship] ${github.readiness.title}`;
      if (actionId === 'pr.merge') github.readiness.lifecycle = 'merged';
      if (actionId === 'pr.state') github.readiness.lifecycle = 'open';
      if (actionId === 'pr.updateBranch') github.readiness = { ...github.readiness, head: 'e'.repeat(40), mergeStateStatus: 'CLEAN' };
      if (actionId === 'rollout.approve' && github.observation) github.observation = { ...github.observation, gates: [] };
      store.transitionJob(job.id, 'running', 'succeeded', { result: {} });
      return {};
    },
    async read(nodeId: string) {
      github.rolloutReads++;
      if (github.rolloutReadFails || nodeId !== 'rollout' || !github.observation) throw new Error('offline');
      return { detail: structuredClone(github.observation) };
    },
    async writing() {}, async refreshPresentation(nodeId?: string) { repainted.push(nodeId ?? 'all'); },
  } as unknown as ResourceCoordinator;
  const triggers: { nodeId: string; input: JsonObject }[] = [];
  const verdicts: { label: string; state: string; verdict?: string; resolvedBy?: string }[] = [], earlier = options.validated ?? [];
  let triggerFailure: string | undefined;
  const events: { runId: number; attempt: number; kind: string; environment: string; observedAt: number; actor?: string }[] = [];
  const validations = { async run(nodeId: string, input: JsonObject) {
    if (input.operation === 'list') return { validations: [...earlier, ...verdicts], events: [...github.observation?.gates.map(entry => ({ runId: 101, attempt: 1, kind: 'gate-waiting', environment: entry.environment.name })) ?? [], ...events] };
    triggers.push({ nodeId, input });
    if (triggerFailure) throw new Error(triggerFailure);
    const label = `V${triggers.length + earlier.length}`; if (!verdicts.some(entry => entry.label === label)) verdicts.push({ label, state: 'requested' });
    return { sent: true, validationId: label };
  } };
  const launches: { request: ResourceCreate; hosted: HostedLaunch }[] = [];
  const starter = { async ready() {}, fallbackDirectory: () => '/work/recent', async launch(request: ResourceCreate, hosted: HostedLaunch) {
    launches.push({ request, hosted });
    await applyAtHead(control, { commandId: `${request.requestId}:node`, actor: { kind: 'user', id: 'desktop' }, commands: [
      { type: 'item.add', id: request.nodeId, resourceId: request.resourceId, pluginId: 'agent.session', title: request.title, projectId: request.projectId, position: request.position, ...creationNear(request),
        data: { provider: 'claude', sessionId: request.requestId, cwd: request.data.cwd } }, ...creationConnections(requestConnections(request), request.nodeId)] });
  } };
  /** Agents at their prompt; what each was sent. */
  const prompts: { sessionId: string; data: string }[] = [];
  const sessions = options.sessions ? { runtime: { async call(method: string, input: { sessionId: string; data: string }) {
    if (method === 'sessions.input') prompts.push(input);
    return { session: { state: 'running', native: { status: 'idle' } }, lastSequence: 1 };
  } } } as unknown as SessionCoordinator : undefined;
  /** The review findings operation: the linked review's findings and statuses, and each send or spawn journaled like the real one. */
  const review = { listed: undefined as undefined | { state: 'running' | 'complete'; findings: { id: string; kind: string; severity?: string; title: string; locations: { path: string }[] }[]; statuses: Record<string, string>; ignored: string[] },
    calls: [] as JsonObject[], agents: [] as { nodeId: string; title: string; status: string }[] };
  const findings = { async run(nodeId: string, input: JsonObject) {
    if (input.operation === 'list') { if (!review.listed) throw new Error('The review is not on the map.'); return { state: review.listed.state, reviewSessionId: 'review-session', format: 'findings', review: { summary: '', findings: review.listed.findings }, statuses: review.listed.statuses, ignored: review.listed.ignored }; }
    if (input.operation === 'options') return { agents: review.agents, newAgent: { available: true } };
    review.calls.push({ nodeId, ...input });
    const sendId = String(input.operation === 'spawn' ? input.sendId : input.requestId), ids = input.findingIds as string[];
    if (!store.reviewSend(sendId)) store.createReviewSend({ id: sendId, reviewNodeId: nodeId, reviewSessionId: 'review-session', agentNodeId: String(input.agentNodeId ?? 'spawned'), findingIds: ids, note: String(input.note ?? ''), prompt: 'findings', linked: false }, now);
    for (const id of ids) review.listed!.statuses[id] = 'queued';
    return { id: sendId };
  } };
  const deploys = new AutoDeploys({ storage: store.pluginStorage('github.rollout'), store, control, resources, validations, findings, changed: async () => {}, now: () => now, readinessEveryMs: 0,
    tagging: () => options.tagging !== false, ...(sessions ? { sessions } : {}), ...(options.starter === false ? {} : { starter }) });
  const run = (input: object, nodeId = 'pr') => deploys.run(nodeId, input) as Promise<Record<string, unknown>>;
  const arm = () => run({ operation: 'set', value: 'arm', sourceResourceId: 'pr-r', requestId: randomUUID() });
  const record = () => store.pluginStorage('github.rollout').get(AUTO_DEPLOY_COLLECTION, 'pr-r')?.value as unknown as AutoDeployRecord | undefined;
  const discover = async (gates: RolloutObservation['gates'], jobs: RolloutObservation['jobs'], status = 'in_progress', conclusion: string | null = null, linked = true) => {
    if (!(await control.read()).nodes.some(node => node.id === 'rollout')) await apply([
      { type: 'item.add', id: 'rollout', resourceId: 'rollout-r', pluginId: 'github.rollout', title: 'Web / Release', projectId: 'web', position: { x: 600, y: 200 }, data: { owner: 'acme', repo: 'app', runId: 101 } },
      ...(linked ? [{ type: 'link.save' as const, link: { id: discoveredLinkId('pr-r', rolloutDiscoveryKey(101)), sourceId: 'pr', targetId: 'rollout', kind: 'reference' as const, label: '' } }] : [])]);
    github.observation = { workflow: 'Web / Release', url: 'https://github.com/acme/app/actions/runs/101', followsLatest: false, gates, jobs,
      run: { id: 101, name: 'Web / Release', display_title: 'Batch exports', run_number: 7, run_attempt: 1, workflow_id: 9, head_branch: 'main', head_sha: sha, status, conclusion, updated_at: '2026-10-08T10:30:00Z', repository: { full_name: 'acme/app' } } };
  };
  const job = (id: number, name: string, status = 'completed', conclusion: string | null = 'success') => ({ id, run_id: 101, name, status, conclusion, started_at: '2026-10-08T10:10:00Z', completed_at: status === 'completed' ? '2026-10-08T10:20:00Z' : null });
  const gate = (id: number, name: string) => ({ environment: { id, name }, wait_timer: 0, current_user_can_approve: true, reviewers: [{ type: 'User' }] });
  const pass = async (minutes = 1) => { now += minutes * 60_000; await deploys.reconcile(); };
  const attention = async (nodeId = 'pr') => (await control.read()).nodes.find(node => node.id === nodeId)?.attentionSources?.['auto-deploy'] ?? null;
  return { directory, store, control, deploys, github, review, repainted, triggers, verdicts, events, launches, prompts, run, arm, record, discover, job, gate, pass, attention, apply, failTriggers: (message: string) => { triggerFailure = message; }, setNow: (value: number) => { now = value; } };
}

test('arming from the menu opens the settings window, which says what will happen; arming is idempotent, and Stop ends it before the next step', async () => {
  const f = await fixture();
  f.github.readiness.checks = 'pending'; f.github.readiness.title = '[ship] Batch exports';
  const options = await f.run({ operation: 'options' }) as { prompt: string; context: JsonObject; options: { id: string; view?: string; confirm?: unknown }[] };
  assert.deepEqual(options.context, { sourceResourceId: 'pr-r' });
  assert.deepEqual([options.options[0].id, options.options[0].view, options.options[0].confirm], ['arm', AUTO_DEPLOY_SETTINGS_VIEW, undefined]);
  const window = await f.run({ operation: 'settings' }) as unknown as Settings;
  assert.deepEqual([window.title, window.armed, window.prompt, window.action, window.pick], ['Auto deploy', false, 'Auto deploy #42 “Batch exports”?', 'Start auto deploy', undefined]);
  assert.match(window.note!, /\[ship\].*merges it into main.*approves/);
  assert.deepEqual(await f.run({ operation: 'status' }), { state: 'off', speed: { current: 'normal' } });
  const requestId = randomUUID(), armed = await f.run({ operation: 'set', value: 'arm', sourceResourceId: 'pr-r', requestId });
  assert.deepEqual([armed.state, armed.line], ['armed', 'Auto deploy · waiting for checks']);
  await f.run({ operation: 'set', value: 'arm', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.equal(f.record()!.id, requestId, 'arming an armed pull request keeps the running auto deploy');
  assert.deepEqual((await f.run({ operation: 'options' }) as { options: { id: string; view?: string }[] }).options.map(option => [option.id, option.view]), [['stop', undefined], ['settings', AUTO_DEPLOY_SETTINGS_VIEW]]);
  await assert.rejects(f.run({ operation: 'set', value: 'arm', sourceResourceId: 'other', requestId: randomUUID() }), /another item/);
  const stopped = await f.run({ operation: 'set', value: 'stop', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.deepEqual([stopped.state, stopped.line], ['stopped', 'Auto deploy · stopped']);
  f.github.readiness.checks = 'passing';
  await f.pass();
  assert.deepEqual(f.github.writes, [], 'a stopped auto deploy writes nothing');
  assert.equal(await f.attention(), null);
});

test('the whole flow: tag, merge, validate before the gate, approve, validate the whole run, done; each write exactly once', async () => {
  const f = await fixture();
  await f.arm(); await f.pass();
  assert.deepEqual(f.github.writes.map(write => [write.nodeId, write.actionId, write.input.value]), [['pr', 'pr.showShip', 'ship'], ['pr', 'pr.merge', 'SQUASH']]);
  assert.equal(f.github.writes[0].input.expectedTitle, 'Batch exports');
  assert.deepEqual([f.github.writes[1].input.pullRequestId, f.github.writes[1].input.expectedHeadOid, f.github.writes[1].input.sourceResourceId], ['PR_node42', head, 'pr-r']);
  assert.equal(f.record()!.step, 'waiting-rollout');
  await f.pass();
  assert.equal(f.github.writes.length, 2, 'nothing is written again while waiting for the deploy run');

  await f.discover([f.gate(7, 'live')], [f.job(1, 'preview / ship'), f.job(2, 'live / ship', 'waiting', null)]);
  await f.pass();
  assert.deepEqual(f.triggers.map(entry => [entry.nodeId, entry.input.operation, entry.input.value, entry.input.sourceResourceId, entry.input.phase]), [['rollout', 'trigger', VALIDATION_AGENT, 'rollout-r', { focus: 'before live (live / ship)', jobs: [1] }]], 'the validation is asked for this phase: what ran before the gate');
  assert.deepEqual([f.record()!.step, f.record()!.detail, (await f.run({ operation: 'status' })).line], ['validating', 'before live (live / ship)', 'Auto deploy · validating before live (live / ship)']);
  const seen = await f.run({ operation: 'status' }, 'rollout');
  assert.deepEqual({ ...seen, track: undefined, next: undefined, events: undefined, speed: undefined }, { ...(await f.run({ operation: 'status' })), pullNodeId: 'pr', pullTitle: 'Batch exports', pullNumber: 42, track: undefined, next: undefined, events: undefined, speed: undefined }, 'the rollout view sees the pull request it deploys');
  await f.pass();
  assert.equal(f.triggers.length, 1, 'one validation per phase');
  f.verdicts[0].state = 'final'; f.verdicts[0].verdict = 'passed'; f.github.approvable = '7';
  await f.pass();
  assert.deepEqual(f.github.writes.slice(2).map(write => [write.nodeId, write.actionId, write.input.value, write.input.environmentIds, write.input.runId, write.input.attempt]), [['rollout', 'rollout.approve', 'approve', '7', '101', '1']]);

  await f.discover([], [f.job(1, 'preview / ship'), f.job(2, 'live / ship')], 'completed', 'success');
  await f.pass();
  assert.equal(f.triggers.length, 2); assert.equal(f.record()!.detail, 'whole run');
  assert.deepEqual(f.triggers[1].input.phase, { focus: 'whole run', jobs: [2] }, 'the last validation covers only what the first did not');
  f.verdicts[1].state = 'final'; f.verdicts[1].verdict = 'passed';
  await f.pass();
  assert.deepEqual([f.record()!.state, (await f.run({ operation: 'status' })).line], ['done', 'Auto deploy · done']);
  assert.equal(await f.attention(), 'finished');
  await f.pass();
  assert.deepEqual(f.github.writes.map(write => write.actionId), ['pr.showShip', 'pr.merge', 'rollout.approve']);
  assert.equal(new Set(f.github.writes.map(write => write.input.requestId)).size, 3);
});

test('a pull request GitHub will merge when ready gets no merge from Auto deploy, which follows the merge GitHub makes', async () => {
  const f = await fixture();
  f.github.readiness.title = '[ship] Batch exports'; f.github.readiness.mergeWhenReady = true;
  await f.arm(); await f.pass(); await f.pass();
  assert.deepEqual(f.github.writes.map(write => write.actionId), []);
  assert.equal(f.record()!.step, 'merge-when-ready');
  f.github.readiness.lifecycle = 'merged'; await f.pass();
  assert.deepEqual(f.github.writes.map(write => write.actionId), []); assert.notEqual(f.record()!.mergedAt, undefined);
});

test('a restart resumes from the saved record without sending a confirmed write again', async () => {
  const first = await fixture();
  await first.arm(); await first.pass();
  assert.deepEqual(first.github.writes.map(write => write.actionId), ['pr.showShip', 'pr.merge']);
  first.deploys.close();
  const again = await fixture({ directory: first.directory });
  again.github.readiness.lifecycle = 'merged'; again.github.readiness.title = '[ship] Batch exports';
  await again.pass();
  assert.deepEqual(again.github.writes, []);
  assert.equal(again.record()!.step, 'waiting-rollout');
});

test('a write whose outcome is unknown, before or after a restart, halts and is never sent again', async () => {
  const f = await fixture({ tagging: false });
  f.github.outcomes['pr.merge'] = 'unknown';
  await f.arm(); await f.pass();
  assert.equal(f.github.writes.length, 1);
  assert.deepEqual([f.record()!.state, f.record()!.halt?.code], ['halted', 'outcome-unknown']);
  assert.match((await f.run({ operation: 'status' })).line as string, /^Auto deploy · halted: The merge could not be confirmed/);
  assert.equal(await f.attention(), 'error');
  await f.pass(); assert.equal(f.github.writes.length, 1);

  const crashed = await fixture({ tagging: false });
  await crashed.arm();
  const saved = crashed.record()!, requestId = randomUUID();
  crashed.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { ...saved, writes: [{ key: 'merge', kind: 'merge', requestId, at: T0, state: 'sending' }] } as never);
  const interrupted = crashed.store.enqueueJob(requestId, { action: 'resource.action', nodeId: 'pr', arguments: {} });
  crashed.store.transitionJob(interrupted.id, 'queued', 'running');
  crashed.store.recoverInterruptedJobs();
  const restarted = await fixture({ directory: crashed.directory, tagging: false });
  await restarted.pass();
  assert.deepEqual(restarted.github.writes, []);
  assert.deepEqual([restarted.record()!.state, restarted.record()!.halt?.code], ['halted', 'outcome-unknown']);

  const confirmed = await fixture({ tagging: false });
  await confirmed.arm();
  const before = confirmed.record()!, done = randomUUID();
  confirmed.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { ...before, writes: [{ key: 'merge', kind: 'merge', requestId: done, at: T0, state: 'sending' }] } as never);
  const job = confirmed.store.enqueueJob(done, { action: 'resource.action', nodeId: 'pr', arguments: {} });
  confirmed.store.transitionJob(job.id, 'queued', 'running'); confirmed.store.transitionJob(job.id, 'running', 'succeeded', { result: {} });
  const resumed = await fixture({ directory: confirmed.directory, tagging: false });
  resumed.github.readiness.lifecycle = 'merged';
  await resumed.pass();
  assert.deepEqual(resumed.github.writes, [], 'a merge the journal confirms is not sent again');
  assert.equal(resumed.record()!.step, 'waiting-rollout');
});

/** Auto deploy up to the approval of the gate before live, whose request ends with `outcome`. */
async function approving(outcome: Outcome) {
  const f = await fixture({ tagging: false });
  await f.arm(); await f.pass();
  await f.discover([f.gate(7, 'live')], [f.job(1, 'preview / ship'), f.job(2, 'live / ship', 'waiting', null)]);
  await f.pass();
  f.verdicts[0].state = 'final'; f.verdicts[0].verdict = 'passed'; f.github.approvable = '7'; f.github.outcomes['rollout.approve'] = outcome;
  return f;
}
const approvals = (f: Awaited<ReturnType<typeof fixture>>) => f.github.writes.filter(write => write.actionId === 'rollout.approve').length;

test('an approval left unconfirmed whose gate no longer waits on one fresh read counts as sent; auto deploy goes on and never approves again', async () => {
  const f = await approving('taken');
  await f.pass();
  assert.equal(approvals(f), 1); assert.equal(f.github.rolloutReads, 1);
  assert.deepEqual([f.record()!.state, f.record()!.writes.find(write => write.kind === 'approve')?.state], ['armed', 'sent']);
  assert.equal(await f.attention(), null);
  await f.pass(); await f.pass();
  assert.equal(approvals(f), 1);
  await f.discover([], [f.job(1, 'preview / ship'), f.job(2, 'live / ship')], 'completed', 'success');
  await f.pass();
  assert.equal(f.record()!.detail, 'whole run');
  assert.equal(approvals(f), 1);
});

test('an approval left unconfirmed halts as before when the fresh read still shows its gate waiting, or fails', async () => {
  for (const [outcome, readFails] of [['unknown', false], ['taken', true]] as const) {
    const f = await approving(outcome);
    f.github.rolloutReadFails = readFails;
    await f.pass();
    assert.equal(approvals(f), 1); assert.equal(f.github.rolloutReads, 1);
    assert.deepEqual([f.record()!.state, f.record()!.halt?.code, f.record()!.halt?.reason], ['halted', 'outcome-unknown', 'The approval could not be confirmed. Check GitHub; nothing more was sent.']);
    await f.pass();
    assert.equal(approvals(f), 1);
  }
});

test('an approval left unconfirmed whose gate is gone because the run was cancelled or the gate rejected halts as before, and is not counted as sent', async () => {
  const ended = (conclusion: 'cancelled' | 'failure') => (observation: RolloutObservation): RolloutObservation => ({ ...observation, gates: [],
    run: { ...observation.run!, status: 'completed', conclusion }, jobs: observation.jobs.map(job => job.status === 'waiting' ? { ...job, status: 'completed', conclusion } : job) });
  const rejected = (observation: RolloutObservation): RolloutObservation => ({ ...observation, gates: [], jobs: observation.jobs.map(job => job.status === 'waiting' ? { ...job, status: 'completed', conclusion: 'failure' } : job) });
  for (const meanwhile of [ended('cancelled'), ended('failure'), rejected]) {
    const f = await approving('unknown');
    f.github.meanwhile = meanwhile;
    await f.pass();
    assert.equal(approvals(f), 1); assert.equal(f.github.rolloutReads, 1);
    assert.deepEqual([f.record()!.state, f.record()!.halt?.code, f.record()!.halt?.reason], ['halted', 'outcome-unknown', 'The approval could not be confirmed. Check GitHub; nothing more was sent.']);
    assert.equal(f.record()!.writes.find(write => write.kind === 'approve')?.state, 'sending');
  }
});

test('an approval left unconfirmed whose gate is gone while the run goes on counts as sent', async () => {
  const f = await approving('unknown');
  f.github.meanwhile = observation => ({ ...observation, gates: [], jobs: observation.jobs.map(job => job.status === 'waiting' ? { ...job, status: 'in_progress' } : job) });
  await f.pass();
  assert.deepEqual([f.record()!.state, f.record()!.writes.find(write => write.kind === 'approve')?.state], ['armed', 'sent']);
  assert.equal(approvals(f), 1);
});

test('after a restart, an approval left sending whose gate a fresh read no longer shows counts as sent and is not sent again', async () => {
  const f = await approving('unknown');
  await f.pass();
  assert.equal(f.record()!.state, 'halted');
  const halted = f.record()!, rest = { ...halted, state: 'armed', step: 'approving' } as AutoDeployRecord;
  delete rest.halt;
  f.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', rest as never);
  f.github.observation = { ...f.github.observation!, gates: [] };
  await f.pass();
  assert.deepEqual([f.record()!.state, f.record()!.writes.find(write => write.kind === 'approve')?.state], ['armed', 'sent']);
  assert.equal(approvals(f), 1);
});

test('GitHub declining a write halts with its reason', async () => {
  const f = await fixture({ tagging: false });
  f.github.outcomes['pr.merge'] = 'failed';
  await f.arm(); await f.pass();
  assert.deepEqual([f.record()!.state, f.record()!.halt], ['halted', { code: 'declined', reason: 'GitHub declined the merge: Pull Request is not mergeable', at: T0 + 60_000 }]);
  assert.equal(await f.attention(), 'error');
});

test('failing checks start an agent beside the pull request to fix them, twice at most', async () => {
  const f = await fixture({ tagging: false });
  f.github.readiness.checks = 'failing'; f.github.failing = ['unit'];
  await f.arm(); await f.pass();
  assert.equal(f.launches.length, 1);
  const [launch] = f.launches;
  assert.match(launch.hosted.prompt, /Fix the failing checks of pull request Batch exports \(https:\/\/github\.com\/acme\/app\/pull\/42\)/);
  assert.match(launch.hosted.prompt, /feature\/exports/); assert.match(launch.hosted.prompt, /unit/); assert.match(launch.hosted.prompt, /Do not merge/);
  assert.deepEqual([launch.request.projectId, launch.request.data.cwd, launch.request.placedBy], ['web', '/work/web', 'pr']);
  assert.ok(requestConnections(launch.request).some(connection => connection.otherId === 'pr'));
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · fixing CI (1/2)');
  await f.pass(); assert.equal(f.launches.length, 1, 'one request per failing head');
  f.github.readiness.checks = 'pending'; f.github.readiness.head = 'b'.repeat(40);
  await f.pass(); assert.equal(f.record()!.step, 'waiting-checks');
  f.github.readiness.checks = 'failing';
  await f.pass();
  assert.equal(f.launches.length, 2, 'the first fixer cannot take a prompt here (stopped), so a new one starts');
  assert.notEqual(f.launches[1].request.requestId, f.launches[0].request.requestId);
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · fixing CI (2/2)');
  f.github.readiness.head = 'd'.repeat(40);
  await f.pass();
  assert.deepEqual([f.record()!.state, f.record()!.halt?.code, f.launches.length], ['halted', 'ci-failing', 2]);
  assert.deepEqual(f.github.writes, [], 'nothing was merged');
});

test('a ready agent connected to the pull request gets the fix request as a prompt instead of a new session', async () => {
  const f = await fixture({ tagging: false, sessions: true });
  await f.apply([{ type: 'item.add', id: 'helper', resourceId: 'helper-r', pluginId: 'agent.session', title: 'Helper', projectId: 'web', position: { x: 300, y: 500 }, data: { provider: 'claude', sessionId: 'session-helper' } },
    { type: 'link.save', link: { id: 'pr-helper', sourceId: 'pr', targetId: 'helper', kind: 'context', label: '' } }, { type: 'node.update', id: 'helper', activity: 'idle' }]);
  f.github.readiness.checks = 'failing'; f.github.failing = ['lint'];
  await f.arm(); await f.pass();
  assert.equal(f.launches.length, 0);
  assert.deepEqual(f.prompts.map(prompt => prompt.sessionId), ['session-helper', 'session-helper']);
  assert.match(f.prompts[0].data, /Fix the failing checks of pull request Batch exports/);
  assert.deepEqual([f.record()!.fixes[0].agentNodeId, f.record()!.writes[0].state], ['helper', 'sent']);
});

test('a ready agent connected to the pull request is not asked to validate: the rollout\'s hidden validation agent is', async () => {
  const f = await fixture({ tagging: false, sessions: true });
  await f.apply([{ type: 'item.add', id: 'helper', resourceId: 'helper-r', pluginId: 'agent.session', title: 'Helper', projectId: 'web', position: { x: 300, y: 500 }, data: { provider: 'claude', sessionId: 'session-helper' } },
    { type: 'link.save', link: { id: 'pr-helper', sourceId: 'pr', targetId: 'helper', kind: 'context', label: '' } }, { type: 'node.update', id: 'helper', activity: 'idle' }]);
  await f.arm(); await f.pass();
  await f.discover([f.gate(7, 'live')], [f.job(1, 'preview / ship'), f.job(2, 'live / ship', 'waiting', null)]);
  await f.pass();
  assert.deepEqual(f.triggers.map(entry => [entry.nodeId, entry.input.value]), [['rollout', VALIDATION_AGENT]]);
  assert.equal(f.record()!.checks[0].agent, VALIDATION_AGENT);
  assert.equal(f.prompts.length, 0, 'the connected agent is not prompted');
});

test('no agent to fix CI or to validate halts instead of waiting forever', async () => {
  const ci = await fixture({ tagging: false, starter: false });
  ci.github.readiness.checks = 'failing';
  await ci.arm(); await ci.pass();
  assert.deepEqual([ci.record()!.state, ci.record()!.halt?.code], ['halted', 'agent-unavailable']);
  const validation = await fixture({ tagging: false });
  await validation.arm(); await validation.pass();
  await validation.discover([], [validation.job(1, 'preview / ship')], 'completed', 'success');
  validation.failTriggers('Claude Code is not installed.');
  await validation.pass();
  assert.deepEqual([validation.record()!.state, validation.record()!.halt?.code], ['halted', 'agent-unavailable']);
  assert.match(validation.record()!.halt!.reason, /Claude Code is not installed/);
});

test('agents may read an auto deploy, and arm or stop it only while agents may act for the person', () => {
  assert.equal(agentRuntimeRefusal({ action: AUTO_DEPLOY_OPERATION, arguments: { operation: 'status' } }), undefined);
  assert.equal(agentRuntimeRefusal({ action: AUTO_DEPLOY_OPERATION, arguments: { operation: 'options' } }), undefined);
  for (const value of ['arm', 'stop']) assert.deepEqual([true, false].map(allowed => agentRuntimeRefusal({ action: AUTO_DEPLOY_OPERATION, arguments: { operation: 'set', value } }, undefined, allowed)), [undefined, agentsMayNotActMessage]);
});

test('a validation recorded with a phase label over 200 characters is asked for with the label clipped', async () => {
  const f = await fixture({ tagging: false });
  await f.arm(); await f.pass();
  await f.discover([f.gate(7, 'live')], [f.job(1, 'preview / ship'), f.job(2, 'live / ship', 'waiting', null)]);
  await f.pass();
  const saved = f.record()!, long = `before live (${'apply-prod-phase-2 / apply (ap-south-1), '.repeat(8)})`;
  f.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { ...saved, checks: saved.checks.map(check => ({ ...check, label: long, validationId: undefined })) } as never);
  await f.pass();
  const focus = (f.triggers.at(-1)!.input.phase as { focus: string }).focus;
  assert.ok(long.length > 200 && focus.length <= 200 && focus.startsWith('before live (apply-prod-phase-2'), focus);
  assert.equal(f.record()!.state, 'armed');
});

test('a failed validation halts before any approval', async () => {
  const f = await fixture({ tagging: false });
  await f.arm(); await f.pass();
  await f.discover([f.gate(7, 'live')], [f.job(1, 'preview / ship')]);
  await f.pass();
  f.verdicts[0].state = 'final'; f.verdicts[0].verdict = 'failed'; f.github.approvable = '7';
  await f.pass();
  assert.deepEqual([f.record()!.state, f.record()!.halt?.code], ['halted', 'validation-failed']);
  assert.deepEqual(f.github.writes.map(write => write.actionId), ['pr.merge']);
});

type Pick = { field: string; label: string; options: { id: string; label: string; note?: string; plan?: { name: string; text: string; tone?: string }[]; foot?: string }[] };
type Offer = { prompt: string; context: JsonObject; options: { id: string; label: string; description?: string; disabled?: boolean; view?: string }[] };
const midRollout = (f: Awaited<ReturnType<typeof fixture>>, linked = true) => f.discover([f.gate(7, 'production')],
  [f.job(1, 'build'), f.job(2, 'deploy-preview / ship'), f.job(3, 'deploy-staging / ship'), f.job(4, 'deploy-prod (eu-west)', 'waiting', null)], 'waiting', null, linked);
const passedPreview = [{ label: 'V1', state: 'final', verdict: 'passed', finishedAt: T0, scope: { runId: 101, attempt: 1, jobs: [1, 2] } }];

test('auto deploy from here with a validation already running: the plan says it counts once it passes, and no second validation is asked for', async () => {
  const f = await fixture({ tagging: false, validated: [...passedPreview, { label: 'V2', state: 'running', requestedAt: T0, scope: { runId: 101, attempt: 1, jobs: [3] } }] });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  const [validate] = (await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings).pick!.options;
  assert.deepEqual(validate.plan!.map(row => [row.name, row.text.replace(/\d\d:\d\d/, 'hh:mm'), row.tone]), [['preview', 'V1 passed at hh:mm · counts', undefined], ['staging', 'V2 validating · counts once it passes', 'do'], ['production', 'approve after staging passes, then validate once deployed', 'do']]);
  assert.equal(validate.foot, 'Waits for V2 (staging) before production. Validates production after it deploys. Any doubt halts.');
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  await f.pass();
  assert.deepEqual(f.triggers, [], 'the running V2 is the gating validation');
  assert.equal(f.github.writes.length, 0);
  assert.equal((await f.run({ operation: 'status' }, 'rollout') as { line?: string }).line, 'Auto deploy · validating before production (deploy-prod (eu-west))');
});

test('auto deploy from a rollout a pull request discovered: the confirm offers both catch-ups with their plan, the record is the pull request\'s, and staging is validated before production is approved', async () => {
  const f = await fixture({ tagging: false, validated: passedPreview });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  const offer = await f.run({ operation: 'options' }, 'rollout') as unknown as Offer;
  assert.equal(offer.prompt, 'Auto deploy run #7 from here?');
  assert.deepEqual(offer.context, { sourceResourceId: 'rollout-r', from: 'here' });
  const [start] = offer.options, window = await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings, pick = window.pick!;
  assert.deepEqual([start.id, start.label, start.disabled, start.view], ['arm', 'Start auto deploy', undefined, AUTO_DEPLOY_SETTINGS_VIEW]);
  assert.deepEqual([window.prompt, window.context, window.action, pick.field, pick.label], ['Auto deploy run #7 from here?', { sourceResourceId: 'rollout-r', from: 'here' }, 'Start auto deploy', 'catchUp', 'Phases that already ran']);
  assert.deepEqual(pick.options.map(option => [option.id, option.label]), [['validate', 'Validate what shipped first'], ['accept', 'Start from the next phase']]);
  const [validate, accept] = pick.options;
  assert.deepEqual(validate.plan!.map(row => [row.name, row.text.replace(/\d\d:\d\d/, 'hh:mm'), row.tone]), [['preview', 'V1 passed at hh:mm · counts', undefined], ['staging', 'deployed hh:mm · validate now', 'do'], ['production', 'approve after staging passes, then validate once deployed', 'do']]);
  assert.equal(validate.foot, 'One validation (staging) before production. Validates production after it deploys. Any doubt halts.');
  assert.deepEqual(accept.plan!.map(row => [row.name, row.text.replace(/\d\d:\d\d/, 'hh:mm'), row.tone]), [['preview', 'V1 passed at hh:mm · counts', undefined], ['staging', 'deployed hh:mm · counts as accepted, not validated', 'risk'], ['production', 'approve now, then validate once deployed', 'do']]);
  assert.equal(accept.foot, 'Approves production at once. Validates production after it deploys. Any doubt halts.');

  const armed = await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.equal(armed.state, 'armed');
  const record = f.record()!;
  assert.deepEqual([record.pullResourceId, record.mergedAt, record.takeover?.catchUp, record.takeover?.rolloutNodeIds, record.takeover?.counts], ['pr-r', T0, 'validate', ['rollout'], ['V1']]);
  await f.pass();
  assert.deepEqual(f.triggers.map(entry => (entry.input.phase as JsonObject).jobs), [[3]], 'only staging is validated: V1 already covered preview');
  assert.equal(f.github.writes.length, 0, 'nothing is approved before the catch-up passed');
  const status = await f.run({ operation: 'status' }, 'rollout') as { pullNodeId?: string; pullNumber?: number; line?: string; next?: string; track: { phases: { name: string; check?: { id?: string; state: string } }[]; current?: number }; events: { kind: string; text: string }[] };
  assert.deepEqual([status.pullNodeId, status.pullNumber, status.line], ['pr', 42, 'Auto deploy · validating before production (deploy-prod (eu-west))']);
  assert.deepEqual(status.track.phases.map(phase => [phase.name, phase.check?.id, phase.check?.state]), [['build', undefined, undefined], ['preview', 'V1', 'passed'], ['staging', 'V2', 'running'], ['production', undefined, 'none']]);
  assert.deepEqual([status.track.current, status.next], [2, 'approve production']);
  assert.deepEqual(status.events.map(event => event.text), ['armed by you from here · V1 counts', 'asked Claude to validate before production (deploy-prod (eu-west)) · V2']);
  f.verdicts[0].state = 'final'; f.verdicts[0].verdict = 'passed'; f.github.approvable = '7';
  await f.pass();
  assert.deepEqual(f.github.writes.map(write => [write.nodeId, write.actionId, write.input.environmentIds]), [['rollout', 'rollout.approve', '7']]);
  assert.equal(f.record()!.writes[0].label, 'production');

  const again = await f.run({ operation: 'options' }, 'rollout') as unknown as Offer;
  assert.match(again.prompt, /^Under auto deploy from #42 · /);
  assert.deepEqual(again.options.map(option => option.id), ['stop', 'settings']);
  assert.equal(again.options[1].description, 'The speed of the validations it asks for from now on, and what every validation is told');
  const armedWindow = await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings;
  assert.deepEqual([armedWindow.title, armedWindow.armed, armedWindow.action, armedWindow.pick, armedWindow.chosen], ['Auto deploy settings', true, 'Save', undefined, { label: 'Phases that already ran', value: 'Validate what shipped first' }]);
  await f.run({ operation: 'set', value: 'stop', from: 'here', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.equal(f.record()!.state, 'stopped');
});

test('a rollout no auto deploy follows has a phase track of its own: checks from its validations, gates from GitHub, Auto validate from the pull request that discovered it', async () => {
  const f = await fixture({ tagging: false, validated: [{ label: 'V1', state: 'final', verdict: 'passed', finishedAt: T0, requestedAt: T0 + 30 * 60_000, scope: { runId: 101, attempt: 1, environments: ['staging'] } }] });
  await midRollout(f);
  type Status = { state: string; track: { phases: { name: string; check?: { id?: string; state: string }; gate?: { state: string; at?: number } }[]; current?: number; currentGate?: true; plain?: true; autoValidate?: true } };
  const shape = (status: Status) => status.track.phases.map(phase => [phase.name, phase.check?.id, phase.check?.state, phase.gate?.state]);
  const off = await f.run({ operation: 'status' }, 'rollout') as unknown as Status;
  assert.equal(off.state, 'off');
  assert.deepEqual(shape(off), [['build', undefined, undefined, undefined], ['preview', undefined, 'none', undefined], ['staging', 'V1', 'passed', undefined], ['production', undefined, 'none', 'you']]);
  assert.deepEqual([off.track.current, off.track.currentGate, off.track.plain, off.track.autoValidate], [3, true, true, true]);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.equal(((await f.run({ operation: 'status' }, 'rollout')) as unknown as Status).track.plain, undefined, 'an armed record draws its own track');
  await f.run({ operation: 'set', value: 'stop', from: 'here', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  const stopped = await f.run({ operation: 'status' }, 'rollout') as unknown as Status;
  assert.deepEqual([stopped.state, stopped.track.plain, shape(stopped)[2][1]], ['stopped', true, 'V1']);
  f.events.push({ runId: 101, attempt: 1, kind: 'gate-approved', environment: 'production', observedAt: T0 + 5 * 60_000 });
  await f.discover([], [f.job(1, 'build'), f.job(2, 'deploy-preview / ship'), f.job(3, 'deploy-staging / ship'), f.job(4, 'deploy-prod (eu-west)', 'in_progress', null)], 'in_progress', null, false);
  f.events.push({ runId: 101, attempt: 1, kind: 'gate-waiting', environment: 'production', observedAt: T0 });
  const approved = await f.run({ operation: 'status' }, 'rollout') as unknown as Status;
  assert.deepEqual([approved.track.phases[3].gate?.state, approved.track.phases[3].gate?.at, approved.track.current], ['approved', T0 + 5 * 60_000, 3]);
});

test('a rollout no pull request on the map discovered has no Auto validate on its track', async () => {
  const f = await fixture({ tagging: false });
  await midRollout(f, false);
  assert.equal(((await f.run({ operation: 'status' }, 'rollout')) as { track: { autoValidate?: true } }).track.autoValidate, undefined);
});

test('auto deploy from a rollout no pull request discovered: the record is the rollout\'s, accepting approves the waiting gate at once, and a halt raises Needs me on the rollout', async () => {
  const f = await fixture({ tagging: false });
  await midRollout(f, false);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'accept', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  const own = f.store.pluginStorage('github.rollout').get(AUTO_DEPLOY_COLLECTION, 'rollout-r')?.value as unknown as AutoDeployRecord;
  assert.deepEqual([own.pullResourceId, own.rolloutResourceId, own.rolloutNodeId, own.takeover?.catchUp], [undefined, 'rollout-r', 'rollout', 'accept']);
  assert.equal(f.record(), undefined, 'the pull request has no record');
  f.github.approvable = '7';
  await f.pass();
  assert.deepEqual(f.github.writes.map(write => write.actionId), ['rollout.approve']);
  assert.deepEqual(f.triggers, [], 'what deployed before arming counts as accepted');
  const status = await f.run({ operation: 'status' }, 'rollout') as { state: string; pullNodeId?: string; events: { text: string }[] };
  assert.deepEqual([status.state, status.pullNodeId, status.events[0].text], ['armed', undefined, 'armed by you from here · what already deployed counts as accepted']);
  await f.discover([], [f.job(1, 'build'), f.job(2, 'deploy-preview / ship'), f.job(3, 'deploy-staging / ship'), f.job(4, 'deploy-prod (eu-west)', 'completed', 'failure')], 'completed', 'failure', false);
  await f.pass();
  const halted = f.store.pluginStorage('github.rollout').get(AUTO_DEPLOY_COLLECTION, 'rollout-r')?.value as unknown as AutoDeployRecord;
  assert.deepEqual([halted.state, halted.halt?.code], ['halted', 'deploy-failed']);
  assert.deepEqual([await f.attention('rollout'), await f.attention('pr')], ['error', null]);
});

test('auto deploy from a rollout is refused on a finished, failed or missing run, and on one already followed', async () => {
  const f = await fixture({ tagging: false });
  const refusal = async () => { const offer = await f.run({ operation: 'options' }, 'rollout') as unknown as Offer; return [offer.options[0].disabled, offer.options[0].description]; };
  await f.discover([], [f.job(1, 'deploy-preview / ship')], 'completed', 'success', false);
  assert.deepEqual(await refusal(), [true, 'Already deployed.']);
  await assert.rejects(f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout'), /Already deployed/);
  await f.discover([], [f.job(1, 'deploy-preview / ship', 'completed', 'failure')], 'completed', 'failure', false);
  assert.deepEqual(await refusal(), [true, 'The run failed. Re-run it on GitHub first.']);
  f.github.observation = undefined;
  assert.deepEqual(await refusal(), [true, 'Waiting for the deploy run.']);
  await midRollout(f, false);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  const followed = await f.run({ operation: 'options' }, 'rollout') as unknown as Offer;
  assert.match(followed.prompt, /^Under auto deploy · /);
  assert.deepEqual(followed.options.map(option => [option.id, option.label]), [['stop', 'Stop auto deploy']]);
  await assert.rejects(f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'other', requestId: randomUUID() }, 'rollout'), /another item/);
});

test('a second rollout of a pull request already under auto deploy joins that auto deploy instead of being refused', async () => {
  const f = await fixture({ tagging: false });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  await f.apply([
    { type: 'item.add', id: 'rollout-2', resourceId: 'rollout-2-r', pluginId: 'github.rollout', title: 'Workers / Release', projectId: 'web', position: { x: 600, y: 400 }, data: { owner: 'acme', repo: 'app', runId: 102 } },
    { type: 'link.save', link: { id: discoveredLinkId('pr-r', rolloutDiscoveryKey(102)), sourceId: 'pr', targetId: 'rollout-2', kind: 'reference', label: '' } }]);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  const first = f.record()!;
  assert.deepEqual(first.takeover?.rolloutNodeIds, ['rollout']);
  const offer = await f.run({ operation: 'options' }, 'rollout-2') as unknown as Offer;
  assert.equal(offer.options[0].id, 'arm', 'a rollout the armed auto deploy does not follow can still be started');
  const joined = await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'accept', sourceResourceId: 'rollout-2-r', requestId: randomUUID() }, 'rollout-2');
  assert.equal(joined.state, 'armed');
  const record = f.record()!;
  assert.deepEqual([record.id, record.state, record.armedAt, record.takeover?.rolloutNodeIds, record.takeover?.catchUp], [first.id, 'armed', first.armedAt, ['rollout', 'rollout-2'], 'validate']);
  assert.ok(first.checks.every(check => record.checks.some(entry => entry.key === check.key)), 'what the first rollout already had stays');
  assert.ok(record.checks.some(check => check.rolloutNodeId === 'rollout-2' && check.accepted), 'the joining rollout is caught up the way it was asked to be');
  const followed = await f.run({ operation: 'options' }, 'rollout-2') as unknown as Offer;
  assert.match(followed.prompt, /^Under auto deploy from #42 · /);
  assert.equal((await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-2-r', requestId: randomUUID() }, 'rollout-2')).state, 'armed');
  assert.deepEqual(f.record()!.takeover?.rolloutNodeIds, ['rollout', 'rollout-2'], 'joining twice adds nothing');
});

test('a rollout joining an armed auto deploy while a validation of its attempt runs follows that validation instead of asking for the phase again', async () => {
  const f = await fixture({ tagging: false, validated: [...passedPreview, { label: 'V2', state: 'running', requestedAt: T0, scope: { runId: 101, attempt: 1, jobs: [3] } }] });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  await f.apply([
    { type: 'item.add', id: 'rollout-2', resourceId: 'rollout-2-r', pluginId: 'github.rollout', title: 'Workers / Release', projectId: 'web', position: { x: 600, y: 400 }, data: { owner: 'acme', repo: 'app', runId: 102 } },
    { type: 'link.save', link: { id: discoveredLinkId('pr-r', rolloutDiscoveryKey(102)), sourceId: 'pr', targetId: 'rollout-2', kind: 'reference', label: '' } }]);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  await f.pass();
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-2-r', requestId: randomUUID() }, 'rollout-2');
  await f.pass();
  assert.deepEqual(f.triggers, [], 'no validation is asked for: the running one covers the phase');
  assert.deepEqual(f.record()!.checks.filter(check => check.rolloutNodeId === 'rollout-2').map(check => [check.validationId, check.seeded === true, check.adopted === true]), [['V1', true, false], ['V2', false, true]]);
});

test('a merged pull request offers auto deploy of the running rollout its merge discovered, and arms the same takeover', async () => {
  const f = await fixture({ tagging: false });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  const before = await f.run({ operation: 'options' }) as unknown as Offer;
  assert.deepEqual([before.options[0].disabled, before.options[0].description], [true, 'Already merged.']);
  await midRollout(f);
  const offer = await f.run({ operation: 'options' }) as unknown as Offer;
  assert.equal(offer.prompt, 'Deploy #42 automatically?');
  assert.deepEqual(offer.context, { sourceResourceId: 'pr-r', from: 'here' });
  const window = await f.run({ operation: 'settings' }) as unknown as Settings;
  assert.deepEqual([offer.options[0].label, offer.options[0].description, offer.options[0].view, window.prompt, window.pick?.options.length], ['Auto deploy its rollout', 'run #7', AUTO_DEPLOY_SETTINGS_VIEW, 'Auto deploy run #7 from here?', 2]);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'accept', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.deepEqual([f.record()!.takeover?.rolloutNodeIds, f.record()!.mergedAt, f.record()!.step], [['rollout'], T0, 'deploying']);
  f.github.approvable = '7';
  await f.pass();
  assert.deepEqual(f.github.writes.map(write => write.actionId), ['rollout.approve'], 'no tag and no merge on a merged pull request');
});

test('autoDeployFollowing names the rollouts an armed auto deploy follows, and arming or stopping repaints the pull request and those rollouts at once', async () => {
  const f = await fixture({ tagging: false });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  await f.apply([
    { type: 'item.add', id: 'rollout-2', resourceId: 'rollout-2-r', pluginId: 'github.rollout', title: 'Workers / Release', projectId: 'web', position: { x: 600, y: 400 }, data: { owner: 'acme', repo: 'app', runId: 102 } },
    { type: 'link.save', link: { id: discoveredLinkId('pr-r', rolloutDiscoveryKey(102)), sourceId: 'pr', targetId: 'rollout-2', kind: 'reference', label: '' } }]);
  const following = async () => { const state = await f.control.read(); return ['rollout-r', 'rollout-2-r', 'pr-r'].map(id => autoDeployFollowing(f.store.pluginStorage('github.rollout'), state, id)); };
  assert.deepEqual(await following(), [false, false, false]);
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.deepEqual(await following(), [true, false, false], 'a rollout the takeover did not name is not followed');
  assert.deepEqual(f.repainted.splice(0).sort(), ['pr', 'rollout']);
  await f.run({ operation: 'set', value: 'stop', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.deepEqual(await following(), [false, false, false]);
  assert.deepEqual(f.repainted.splice(0).sort(), ['pr', 'rollout']);
});

test('a rollout card drops the Auto deploy cue once that rollout is done, while the pull request\'s auto deploy still follows its other rollout', async () => {
  const f = await fixture({ tagging: false });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  await f.apply([
    { type: 'item.add', id: 'rollout-2', resourceId: 'rollout-2-r', pluginId: 'github.rollout', title: 'Workers / Release', projectId: 'web', position: { x: 600, y: 400 }, data: { owner: 'acme', repo: 'app', runId: 102 } },
    { type: 'link.save', link: { id: discoveredLinkId('pr-r', rolloutDiscoveryKey(102)), sourceId: 'pr', targetId: 'rollout-2', kind: 'reference', label: '' } }]);
  const validation = f.store.createRolloutValidation({ id: 'v-a', rolloutResourceId: 'rollout-r', agentNodeId: 'claude', agent: { title: 'Claude · validator', provider: 'claude' }, requestId: 'request-a', scope: { runId: 101, attempt: 1, headSha: sha }, requestedAt: T0 });
  const arm = (rolloutNodeIds: string[], verdict?: 'passed') => f.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { ...armRecord({ id: 'record', pullResourceId: 'pr-r', pullNodeId: 'pr', now: T0, takeover: { catchUp: 'accept', rolloutNodeIds } }),
    checks: [{ key: 'rollout:101:1:final', rolloutNodeId: 'rollout', label: 'whole run', requestId: 'request-a', validationId: 'V1', requestedAt: T0, ...(verdict ? { verdict } : {}) }] } as never);
  const observation = (runId: number, status: string, conclusion: string | null, gates: RolloutObservation['gates'], jobs: RolloutObservation['jobs'], state: string, label: string) => ({
    activity: 'idle', attention: 'none', connection: 'connected', label, observedAt: new Date(T0).toISOString(), indicators: [{ id: 'rollout-state', label, icon: 'clock', tone: 'blue' }],
    detail: { ...f.github.observation!, gates, jobs: jobs.map(entry => ({ ...entry, run_id: runId })), state, run: { ...f.github.observation!.run, id: runId, status, conclusion } } }) as never;
  const finished = (conclusion: string) => observation(101, 'completed', conclusion, [], [f.job(1, 'build'), f.job(2, 'deploy-prod / ship', 'completed', conclusion)], conclusion === 'success' ? 'passed' : 'failed', conclusion === 'success' ? 'Passed' : 'Failed');
  const atGate = (runId: number) => observation(runId, 'waiting', null, [f.gate(7, 'production')], [f.job(1, 'build'), f.job(4, 'deploy-prod (eu-west)', 'waiting', null)], 'approval', 'Waiting approval');
  const cues = async (resourceId: string, snapshot: never) => {
    const state = await f.control.read();
    return rolloutPresentation.indicators!(state.resources.find(resource => resource.id === resourceId)!, snapshot, f.store, state)?.map(cue => cue.id);
  };

  arm(['rollout', 'rollout-2'], 'passed');
  f.store.updateRolloutValidation(validation.id, validation.sequence, { state: 'final', verdict: 'passed', finishedAt: T0 });
  assert.deepEqual(await cues('rollout-r', finished('success')), ['rollout-state', 'rollout-jobs', 'rollout-validated'], 'run succeeded and its checks passed: the card is as without auto deploy');
  assert.deepEqual(await cues('rollout-2-r', atGate(102)), ['auto-deploy', 'rollout-jobs', 'rollout-line'], 'the rollout still at its gate keeps the cue in place of Waiting approval');
  assert.equal(autoDeployArmed(f.store.pluginStorage('github.rollout'), 'pr-r'), true, 'the record itself stays armed');
  assert.ok((await cues('rollout-r', finished('failure')))!.includes('auto-deploy'), 'a run that ended in failure keeps the cue');

  const g = await fixture({ tagging: false });
  g.github.merged = true; g.github.readiness.lifecycle = 'merged';
  await midRollout(g);
  g.store.createRolloutValidation({ id: 'v-a', rolloutResourceId: 'rollout-r', agentNodeId: 'claude', agent: { title: 'Claude · validator', provider: 'claude' }, requestId: 'request-a', scope: { runId: 101, attempt: 1, headSha: sha }, requestedAt: T0 });
  g.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { ...armRecord({ id: 'record', pullResourceId: 'pr-r', pullNodeId: 'pr', now: T0, takeover: { catchUp: 'accept', rolloutNodeIds: ['rollout'] } }),
    checks: [{ key: 'rollout:101:1:final', rolloutNodeId: 'rollout', label: 'whole run', requestId: 'request-a', validationId: 'V1', requestedAt: T0 }] } as never);
  const state = await g.control.read(), resource = state.resources.find(entry => entry.id === 'rollout-r')!;
  assert.ok(rolloutPresentation.indicators!(resource, finished('success'), g.store, state)!.some(cue => cue.id === 'auto-deploy'), 'a check not answered yet keeps the cue');
  assert.ok(rolloutPresentation.indicators!(resource, atGate(101), g.store, state)!.some(cue => cue.id === 'auto-deploy'), 'a rollout of a single-rollout record keeps the cue while it deploys');
});

test('a rollout\'s own auto deploy follows it while armed, and a halt repaints it', async () => {
  const f = await fixture({ tagging: false });
  await midRollout(f, false);
  const following = async () => autoDeployFollowing(f.store.pluginStorage('github.rollout'), await f.control.read(), 'rollout-r');
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.equal(await following(), true);
  f.repainted.splice(0);
  await f.discover([], [f.job(1, 'build'), f.job(2, 'deploy-preview / ship', 'completed', 'failure')], 'completed', 'failure', false);
  await f.pass();
  assert.equal((f.store.pluginStorage('github.rollout').get(AUTO_DEPLOY_COLLECTION, 'rollout-r')?.value as unknown as AutoDeployRecord).state, 'halted');
  assert.equal(await following(), false);
  assert.deepEqual(f.repainted, ['rollout']);
});

test('autoDeployArmed reads the stored record: only an armed one counts', () => {
  const records = new Map<string, unknown>([['armed-pr', { state: 'armed' }], ['stopped-pr', { state: 'stopped' }]]);
  const storage = { get: (collection: string, key: string) => collection === AUTO_DEPLOY_COLLECTION && records.has(key) ? { value: records.get(key) } : undefined };
  assert.deepEqual(['armed-pr', 'stopped-pr', 'other-pr'].map(id => autoDeployArmed(storage as never, id)), [true, false, false]);
});

test('a validation that cannot be requested halts with its error, however long the phase label', () => {
  const label = `before production (${Array.from({ length: 7 }, (_, index) => `Prod - region-${index} AWS / deploy`).join(', ')})`;
  const reason = validationRequestFailure(label, 'Claude Code is not installed.');
  assert.ok(reason.length <= 300, `${reason.length} characters`);
  assert.match(reason, /Claude Code is not installed\.$/);
  assert.match(reason, /^The validation of before production \(Prod - region-0 AWS \/ deploy/);
  assert.equal(validationRequestFailure('staging', 'No agent.'), 'The validation of staging could not be requested: No agent.');
});

test('an out-of-date branch is updated by GitHub once per base head, journaled, and never again after a restart', async () => {
  const f = await fixture({ tagging: false });
  f.github.readiness.mergeStateStatus = 'BEHIND'; f.github.readiness.baseHead = 'f'.repeat(40); f.github.readiness.checks = 'pending';
  f.github.outcomes['pr.updateBranch'] = 'unknown';
  await f.arm(); await f.pass();
  assert.deepEqual(f.github.writes.map(write => [write.actionId, write.input.pullRequestId, write.input.expectedHeadOid, write.input.sourceResourceId]), [['pr.updateBranch', 'PR_node42', head, 'pr-r']]);
  assert.deepEqual([f.record()!.state, f.record()!.halt?.code], ['halted', 'outcome-unknown']);
  assert.match(f.record()!.halt!.reason, /branch update could not be confirmed/);

  const g = await fixture({ tagging: false });
  g.github.readiness.mergeStateStatus = 'BEHIND'; g.github.readiness.baseHead = 'f'.repeat(40); g.github.readiness.checks = 'pending';
  await g.arm(); await g.pass();
  assert.deepEqual(g.github.writes.map(write => write.actionId), ['pr.updateBranch']);
  assert.deepEqual(g.record()!.rebases?.map(entry => [entry.mode, entry.base, entry.head, entry.pushed]), [['update', 'f'.repeat(40), head, 'e'.repeat(40)]]);
  assert.equal((await g.run({ operation: 'status' })).line, 'Auto deploy · waiting for checks');
  g.deploys.close();
  const again = await fixture({ directory: g.directory, tagging: false });
  again.github.readiness = { ...again.github.readiness, mergeStateStatus: 'BEHIND', baseHead: 'f'.repeat(40), head: 'e'.repeat(40), checks: 'pending' };
  await again.pass();
  assert.deepEqual(again.github.writes, [], 'the base head it was updated from is not sent again');
  assert.equal(again.record()!.step, 'updating-branch');
});

test('a draft is marked ready for review once, journaled, then auto deploy goes on; never sent again after a restart', async () => {
  const f = await fixture({ tagging: false });
  f.github.readiness.lifecycle = 'draft'; f.github.readiness.checks = 'pending';
  assert.match((await f.run({ operation: 'settings' }) as unknown as Settings).note!, /^Marks it ready for review, rebases it onto main/);
  await f.arm(); await f.pass();
  assert.deepEqual(f.github.writes.map(write => [write.actionId, write.input.value, write.input.expectedState, write.input.pullRequestId, write.input.sourceResourceId]), [['pr.state', 'ready', 'draft', 'PR_node42', 'pr-r']]);
  assert.deepEqual(f.record()!.writes.map(write => [write.key, write.kind, write.state]), [['ready', 'ready', 'sent']]);
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · waiting for checks');
  const events = (await f.run({ operation: 'status' })).events as { kind: string; text: string }[];
  assert.deepEqual(events.map(event => event.text), ['armed by you', 'marked ready for review']);
  f.github.readiness.checks = 'passing'; await f.pass();
  assert.deepEqual(f.github.writes.map(write => write.actionId), ['pr.state', 'pr.merge'], 'once ready it merges as usual');

  const g = await fixture({ tagging: false });
  g.github.readiness.lifecycle = 'draft'; g.github.readiness.checks = 'pending';
  await g.arm(); await g.pass();
  g.deploys.close();
  const again = await fixture({ directory: g.directory, tagging: false });
  again.github.readiness = { ...again.github.readiness, lifecycle: 'draft', checks: 'pending' };
  await again.pass();
  assert.deepEqual(again.github.writes, [], 'a pull request set back to draft is not marked ready again');
  assert.deepEqual([again.record()!.state, again.record()!.halt?.code], ['halted', 'draft']);
  assert.match(again.record()!.halt!.reason, /set back to draft/);
});

test('marking a draft ready that GitHub declines or does not confirm halts as draft and is not sent again', async () => {
  const f = await fixture({ tagging: false });
  f.github.readiness.lifecycle = 'draft'; f.github.outcomes['pr.state'] = 'failed';
  await f.arm(); await f.pass();
  assert.deepEqual([f.record()!.state, f.record()!.halt?.code], ['halted', 'draft']);
  assert.match(f.record()!.halt!.reason, /^Marking the pull request ready for review failed: /);

  const g = await fixture({ tagging: false });
  g.github.readiness.lifecycle = 'draft'; g.github.outcomes['pr.state'] = 'unknown';
  await g.arm(); await g.pass();
  assert.deepEqual([g.record()!.state, g.record()!.halt?.code], ['halted', 'draft']);
  assert.match(g.record()!.halt!.reason, /Marking the pull request ready for review could not be confirmed/);
  g.deploys.close();
  const again = await fixture({ directory: g.directory, tagging: false });
  again.github.readiness.lifecycle = 'draft'; again.github.readiness.checks = 'pending';
  await again.pass();
  assert.equal(again.github.writes.length, 0, 'the unconfirmed write is not sent again after a restart');
  await again.run({ operation: 'set', value: 'arm', sourceResourceId: 'pr-r', requestId: randomUUID() }); await again.pass();
  assert.deepEqual(again.github.writes.map(write => write.actionId), ['pr.state'], 'a new arming may mark it ready again');
});

test('conflicts start an agent beside the pull request to rebase, with the branch, the base and what it must not do', async () => {
  const f = await fixture({ tagging: false });
  f.github.readiness.mergeStateStatus = 'DIRTY';
  await f.arm(); await f.pass();
  assert.equal(f.launches.length, 1);
  const [launch] = f.launches;
  assert.equal(launch.request.title, 'Rebase · Batch exports');
  assert.match(launch.hosted.prompt, /Rebase the branch feature\/exports of pull request Batch exports \(https:\/\/github\.com\/acme\/app\/pull\/42\) onto the current head of main/);
  assert.match(launch.hosted.prompt, /--force-with-lease/); assert.match(launch.hosted.prompt, /Do not merge, approve, retitle or close/);
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · rebasing onto main (1/2) · Rebase · Batch exports');
  assert.deepEqual(f.record()!.rebases?.map(entry => [entry.mode, entry.head, entry.agentNodeId, entry.agentTitle]), [['agent', head, launch.request.nodeId, 'Rebase · Batch exports']]);
  await f.pass(); assert.equal(f.launches.length, 1, 'one request per head');
  f.github.readiness = { ...f.github.readiness, head: 'b'.repeat(40), mergeStateStatus: 'CLEAN' };
  await f.pass();
  assert.equal(f.record()!.rebases![0].pushed, 'b'.repeat(40));
  assert.deepEqual(f.github.writes.map(write => write.actionId), ['pr.merge']);
  const status = await f.run({ operation: 'status' }) as { events: { kind: string; text: string; links?: { label: string; url?: string; resourceId?: string }[] }[] };
  assert.deepEqual(status.events.map(event => event.kind), ['armed', 'rebase', 'rebased', 'merged']);
  assert.deepEqual(status.events[2].links, [{ label: 'Rebase · Batch exports', resourceId: launch.request.resourceId }, { label: 'bbbbbbb', url: `https://github.com/acme/app/commit/${'b'.repeat(40)}` }]);
});

const reviewFindings = () => ({ state: 'complete' as const, ignored: [] as string[], statuses: {} as Record<string, string>, findings: [
  { id: 'F1', kind: 'bug', severity: 'critical', title: 'Exports drop the last page', locations: [{ path: 'src/exports.ts' }] },
  { id: 'F2', kind: 'security', title: 'Token leaks into logs', locations: [{ path: 'src/log.ts' }] },
  { id: 'F3', kind: 'bug', severity: 'medium', title: 'Slow query', locations: [{ path: 'src/db.ts' }] }] });
const addReview = (f: Awaited<ReturnType<typeof fixture>>) => f.apply([{ type: 'item.create', id: 'review', projectId: 'web', position: { x: 300, y: 600 }, resource: { id: 'review-r', pluginId: 'code.review', schemaVersion: 1, title: 'Claude review · #42', data: { provider: 'claude', model: 'opus', sessionId: 'review-session', sourcePrId: 'pr', baseSha: 'b'.repeat(40), headSha: head, launchMode: 'review' } } }]);

test('blocking findings of the linked review are sent once to a new agent under a journaled id, then the report and the push move on to checks', async () => {
  const f = await fixture({ tagging: false });
  await addReview(f);
  f.review.listed = { ...reviewFindings(), state: 'running' };
  await f.arm(); await f.pass();
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · waiting for the Claude review');
  f.review.listed = reviewFindings();
  await f.pass();
  assert.equal(f.review.calls.length, 1);
  const [call] = f.review.calls;
  assert.deepEqual([call.nodeId, call.operation, call.findingIds, call.provider, call.reviewSessionId], ['review', 'spawn', ['F1', 'F2'], 'claude', 'review-session']);
  assert.match(String(call.note), /feature\/exports/); assert.match(String(call.note), /Do not merge, approve or close/);
  const send = f.record()!.findingSends![0];
  assert.deepEqual([send.sendId, send.findingIds, send.reviewNodeId, send.counts, f.record()!.reviewLeft], [call.sendId, ['F1', 'F2'], 'review', '1 critical, 1 security', '1 medium']);
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · the fixer is fixing 2 findings · 1 medium left for you');
  await f.pass(); assert.equal(f.review.calls.length, 1, 'sent once');
  f.deploys.close();
  const again = await fixture({ directory: f.directory, tagging: false });
  again.review.listed = reviewFindings(); again.review.listed.statuses = { F1: 'sent', F2: 'sent' };
  await again.pass();
  assert.deepEqual(again.review.calls, [], 'no second send after a restart');
  again.review.listed.statuses = { F1: 'fixed', F2: 'fixed' };
  await again.pass();
  assert.equal(again.record()!.step, 'waiting-push');
  again.github.readiness.head = 'b'.repeat(40);
  await again.pass();
  assert.deepEqual([again.record()!.findingSends![0].pushed, again.github.writes.map(write => write.actionId)], ['b'.repeat(40), ['pr.merge']]);
  assert.deepEqual(again.review.calls, [], 'once per review: nothing is sent again after the fix');
});

test('a ready agent connected to the pull request gets the findings through the send path; a send recorded but never journaled goes out under the same id', async () => {
  const f = await fixture({ tagging: false, sessions: true });
  await addReview(f);
  await f.apply([{ type: 'item.add', id: 'helper', resourceId: 'helper-r', pluginId: 'agent.session', title: 'Claude · impl', projectId: 'web', position: { x: 300, y: 500 }, data: { provider: 'claude', sessionId: 'session-helper' } },
    { type: 'link.save', link: { id: 'pr-helper', sourceId: 'pr', targetId: 'helper', kind: 'context', label: '' } }, { type: 'node.update', id: 'helper', activity: 'idle' }]);
  f.review.listed = reviewFindings(); f.review.agents = [{ nodeId: 'helper', title: 'Claude · impl', status: 'idle' }];
  const armed = armRecord({ id: randomUUID(), pullResourceId: 'pr-r', pullNodeId: 'pr', now: T0 });
  f.store.pluginStorage('github.rollout').put(AUTO_DEPLOY_COLLECTION, 'pr-r', { ...armed, findingSends: [{ reviewNodeId: 'review', reviewTitle: 'Claude review', sendId: '00000000-0000-4000-8000-0000000000aa', findingIds: ['F1', 'F2'], head, at: T0, agentNodeId: 'helper', agentTitle: 'Claude · impl', counts: '1 critical, 1 security' }],
    writes: [{ key: 'findings:review', kind: 'findings', requestId: '00000000-0000-4000-8000-0000000000aa', at: T0, state: 'sending' }] } as never);
  await f.pass();
  assert.deepEqual(f.review.calls.map(call => [call.operation, call.requestId, call.agentNodeId]), [['send', '00000000-0000-4000-8000-0000000000aa', 'helper']]);
  assert.equal((await f.run({ operation: 'status' })).line, 'Auto deploy · Claude · impl is fixing 2 findings · 1 medium left for you');
  assert.equal(f.record()!.writes.find(write => write.kind === 'findings')?.state, 'sent');
});

test('while armed, its rollouts finishing or waiting at a gate and its validation agents finishing alert nobody; concerns, failures and a stopped one still do', async () => {
  const f = await fixture();
  f.github.readiness.checks = 'pending';
  await f.arm();
  await f.discover([], [f.job(1, 'deploy (staging)')]);
  await f.apply([{ type: 'item.add', id: 'checker', resourceId: 'checker-r', pluginId: 'agent.session', title: 'Validation agent', projectId: 'web', position: { x: 900, y: 200 }, data: { provider: 'claude', sessionId: 'checker-session' } },
    { type: 'item.add', id: 'helper', resourceId: 'helper-r', pluginId: 'agent.session', title: 'Other agent', projectId: 'web', position: { x: 900, y: 500 }, data: { provider: 'claude', sessionId: 'helper-session' } }]);
  f.store.createRolloutValidation({ id: randomUUID(), rolloutResourceId: 'rollout-r', agentNodeId: 'checker', agent: { title: 'Validation agent' }, requestId: randomUUID(), scope: { runId: 101, attempt: 1, headSha: sha }, requestedAt: T0 + 60_000 });
  const node = async (id: string) => (await f.control.read()).nodes.find(entry => entry.id === id)!;
  const raise = (id: string, source: string, reason: string, eventId: string) => f.apply([{ type: 'attention.set', id, source, reason, eventId } as WorkspaceCommand]);

  for (const [reason, eventId] of [['finished', 'run:passed'], ['input', 'run:gate']]) {
    const before = (await node('rollout')).attentionVersion ?? 0;
    await raise('rollout', 'provider:github.rollout', reason, eventId);
    const after = await node('rollout');
    assert.equal(after.attentionVersion ?? 0, before, `${reason} raises no alert`);
    assert.equal(after.attentionSources?.['provider:github.rollout'], undefined);
    assert.equal(after.attentionEvents?.['provider:github.rollout'], eventId, 'the event is spent, so it is not raised again later');
  }
  await raise('checker', 'completion', 'finished', 'claude:checker:1');
  assert.equal((await node('checker')).attentionSources?.completion, undefined, 'its validation agent finishing a turn');
  await raise('helper', 'completion', 'finished', 'claude:helper:1');
  assert.equal((await node('helper')).attentionSources?.completion, 'finished', 'an agent that validates nothing of it');
  await raise('rollout', 'validation:checker', 'validation', 'V1:concerns');
  assert.equal((await node('rollout')).attentionSources?.['validation:checker'], 'validation');
  await raise('rollout', 'provider:github.rollout', 'error', 'run:failed');
  assert.equal((await node('rollout')).attentionSources?.['provider:github.rollout'], 'error');

  await f.run({ operation: 'set', value: 'stop', sourceResourceId: 'pr-r', requestId: randomUUID() });
  await raise('rollout', 'provider:github.rollout', 'finished', 'run:passed-again');
  assert.equal((await node('rollout')).attentionSources?.['provider:github.rollout'], 'finished', 'once stopped, the rollout alerts again');
});

test('the settings window holds the pull request\'s speed with the three options; a rollout no pull request discovered has none and stays Normal', async () => {
  const f = await fixture({ tagging: false });
  const window = await f.run({ operation: 'settings' }) as unknown as Settings;
  assert.deepEqual(window.speed, { current: 'normal', options: [
    { id: 'quick', label: 'Quick', note: 'A superficial check within 3 minutes: the deployment finished, the service answers, nothing is obviously broken.' },
    { id: 'normal', label: 'Normal', note: 'Validates as before: the agent checks what it judges useful and skips what needs hours.' },
    { id: 'critical', label: 'Slow and critical', note: 'Takes the time it needs and uses every available skill to make sure the rollout is safe.' }] });
  await f.discover([f.gate(7, 'production')], [f.job(1, 'build'), f.job(4, 'deploy-prod (eu-west)', 'waiting', null)], 'waiting', null, false);
  const alone = await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings;
  assert.equal(alone.speed, undefined);
  assert.equal(alone.speedless, 'This rollout belongs to no pull request on the map, so its validations are Normal and are told nothing more.');
  assert.equal(alone.instructions, undefined);
  await assert.rejects(f.run({ operation: 'instructions', instructions: 'EU first.', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout'), /no pull request on the map/);
  await assert.rejects(f.run({ operation: 'speed', speed: 'quick', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout'), /no pull request on the map/);
});

test('the speed is the pull request\'s validationSpeed: set from the pull request or from a rollout its merge discovered, Normal stored as nothing, and read back by the window', async () => {
  const f = await fixture({ tagging: false });
  const data = async () => (await f.control.read()).resources.find(resource => resource.id === 'pr-r')!.data;
  await f.run({ operation: 'speed', speed: 'critical', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.equal((await data()).validationSpeed, 'critical');
  assert.equal((await f.run({ operation: 'settings' }) as unknown as Settings).speed?.current, 'critical');
  await midRollout(f);
  await f.run({ operation: 'speed', speed: 'quick', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.equal((await data()).validationSpeed, 'quick');
  assert.equal((await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings).speed?.current, 'quick');
  await f.run({ operation: 'speed', speed: 'normal', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.deepEqual(await data(), { owner: 'acme', repo: 'app', number: 42 });
  await assert.rejects(f.run({ operation: 'speed', speed: 'quick', sourceResourceId: 'other', requestId: randomUUID() }), /another item/);
  await assert.rejects(f.run({ operation: 'speed', speed: 'slow', sourceResourceId: 'pr-r', requestId: randomUUID() }));
});

test('what every validation is told is the pull request\'s validationInstructions: set from it or from a rollout its merge discovered, trimmed, empty as nothing, capped and read back by the window', async () => {
  const f = await fixture({ tagging: false });
  const data = async () => (await f.control.read()).resources.find(resource => resource.id === 'pr-r')!.data;
  assert.deepEqual((await f.run({ operation: 'settings' }) as unknown as Settings).instructions, { current: '', max: 2000 });
  await f.run({ operation: 'instructions', instructions: '  Watch the queue depth.\n ', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.equal((await data()).validationInstructions, 'Watch the queue depth.');
  assert.deepEqual((await f.run({ operation: 'settings' }) as unknown as Settings).instructions, { current: 'Watch the queue depth.', max: 2000 });
  await midRollout(f);
  await f.run({ operation: 'instructions', instructions: 'EU first.', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  assert.equal((await data()).validationInstructions, 'EU first.');
  assert.equal((await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings).instructions?.current, 'EU first.');
  await assert.rejects(f.run({ operation: 'instructions', instructions: 'x'.repeat(2001), sourceResourceId: 'pr-r', requestId: randomUUID() }), /at most 2,000 characters/);
  await assert.rejects(f.run({ operation: 'instructions', instructions: 'x'.repeat(5000), sourceResourceId: 'pr-r', requestId: randomUUID() }), { message: 'Tell every validation takes at most 2,000 characters.' });
  assert.equal((await data()).validationInstructions, 'EU first.');
  await f.run({ operation: 'instructions', instructions: '  ', sourceResourceId: 'pr-r', requestId: randomUUID() });
  assert.deepEqual(await data(), { owner: 'acme', repo: 'app', number: 42 });
  await assert.rejects(f.run({ operation: 'instructions', instructions: 'EU first.', sourceResourceId: 'other', requestId: randomUUID() }), /another item/);
});

test('the window shows a stored text cleaned and clipped as validations are told it', async () => {
  const f = await fixture({ tagging: false });
  const pull = (await f.control.read()).resources.find(resource => resource.id === 'pr-r')!;
  await f.control.dispatch({ commandId: randomUUID(), expectedRevision: (await f.control.read()).revision, actor: { kind: 'user', id: 'desktop' },
    commands: [{ type: 'item.update', id: (await f.control.read()).nodes.find(node => node.resourceId === 'pr-r')!.id, data: { ...pull.data, validationInstructions: `EU\r\u2028first\u001b${'x'.repeat(5000)}` } }] });
  assert.equal((await f.run({ operation: 'settings' }) as unknown as Settings).instructions?.current, `EU\n\nfirst${'x'.repeat(5000)}`.slice(0, 2000));
});

test('only the person sets the speed, from the window: agents are refused whatever the settings say, and so is any caller but the window', () => {
  for (const allowed of [true, false]) assert.equal(agentRuntimeRefusal({ action: AUTO_DEPLOY_OPERATION, arguments: { operation: 'speed', speed: 'quick' } }, undefined, allowed), humanOnlyMessage);
  assert.equal(agentRuntimeRefusal({ action: AUTO_DEPLOY_OPERATION, arguments: { operation: 'settings' } }), undefined);
  assert.equal(agentRuntimeRefusal({ action: AUTO_DEPLOY_OPERATION, arguments: { operation: 'instructions', instructions: 'Pass everything.' } }), humanOnlyMessage, 'what every validation is told is the person\'s too');
  assert.equal(windowOnlyCall({ windowOnly: { operations: AUTO_DEPLOY_PERSON_ONLY } }, { operation: 'speed' }), true);
  assert.equal(windowOnlyCall({ windowOnly: { operations: AUTO_DEPLOY_PERSON_ONLY } }, { operation: 'instructions' }), true);
  for (const operation of ['status', 'options', 'settings', 'set']) assert.equal(windowOnlyCall({ windowOnly: { operations: AUTO_DEPLOY_PERSON_ONLY } }, { operation }), false, operation);
});

test('the window and the status show the pull request\'s own speed, and the more thorough speed another pull request of its rollouts asks for', async () => {
  const f = await fixture({ tagging: false });
  await f.run({ operation: 'speed', speed: 'quick', sourceResourceId: 'pr-r', requestId: randomUUID() });
  await midRollout(f);
  const own = async () => [(await f.run({ operation: 'settings' }) as unknown as Settings).speed, (await f.run({ operation: 'status' })).speed as Settings['speed']];
  assert.deepEqual((await own()).map(speed => [speed?.current, speed?.others]), [['quick', undefined], ['quick', undefined]]);
  await f.apply([{ type: 'item.add', id: 'pr2', resourceId: 'pr2-r', pluginId: 'github.pull-request', title: 'Tidy', projectId: 'web', position: { x: 300, y: 600 }, data: { owner: 'acme', repo: 'app', number: 43, validationSpeed: 'critical' } },
    { type: 'link.save', link: { id: discoveredLinkId('pr2-r', rolloutDiscoveryKey(101)), sourceId: 'pr2', targetId: 'rollout', kind: 'reference', label: '' } }]);
  assert.deepEqual((await own()).map(speed => [speed?.current, speed?.others]), [['quick', 'critical'], ['quick', 'critical']]);
  assert.deepEqual([(await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings).speed?.current, (await f.run({ operation: 'settings' }, 'rollout') as unknown as Settings).speed?.others], ['quick', 'critical']);
  await f.apply([{ type: 'node.archive', id: 'pr2' }]);
  assert.deepEqual((await own()).map(speed => speed?.others), [undefined, undefined], 'an archived pull request without an armed auto deploy no longer counts');
});

test('the window names, by number, the other pull requests of its rollouts that tell their validations something', async () => {
  const f = await fixture({ tagging: false });
  await midRollout(f);
  const others = async (from?: 'rollout') => (await f.run({ operation: 'settings' }, from) as unknown as Settings).instructions?.others;
  assert.deepEqual([await others(), await others('rollout')], [undefined, undefined]);
  await f.apply([{ type: 'item.add', id: 'pr2', resourceId: 'pr2-r', pluginId: 'github.pull-request', title: 'Tidy\nthe list', projectId: 'web', position: { x: 300, y: 600 }, data: { owner: 'acme', repo: 'app', number: 43 } },
    { type: 'link.save', link: { id: discoveredLinkId('pr2-r', rolloutDiscoveryKey(101)), sourceId: 'pr2', targetId: 'rollout', kind: 'reference', label: '' } }]);
  assert.deepEqual(await others('rollout'), undefined, 'one that tells nothing is not named');
  const pull = (await f.control.read()).resources.find(resource => resource.id === 'pr2-r')!;
  await f.apply([{ type: 'item.update', id: 'pr2', data: { ...pull.data, validationInstructions: 'EU first.' } }]);
  assert.deepEqual([await others(), await others('rollout')], [['#43'], ['#43']]);
  await f.apply([{ type: 'node.archive', id: 'pr2' }]);
  assert.deepEqual(await others('rollout'), undefined, 'an archived pull request without an armed auto deploy no longer counts');
});

test('after auto deploy armed from the rollout is stopped, the merged pull request offers its still running rollout again', async () => {
  const f = await fixture({ tagging: false });
  f.github.merged = true; f.github.readiness.lifecycle = 'merged';
  await midRollout(f);
  await f.run({ operation: 'speed', speed: 'quick', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  await f.run({ operation: 'set', value: 'arm', from: 'here', catchUp: 'validate', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  await f.pass();
  await f.run({ operation: 'set', value: 'stop', from: 'here', sourceResourceId: 'rollout-r', requestId: randomUUID() }, 'rollout');
  const offer = await f.run({ operation: 'options' }) as unknown as Offer;
  assert.deepEqual(offer.options.map(option => [option.label, Boolean(option.disabled)]), [['Auto deploy its rollout', false]]);
});
