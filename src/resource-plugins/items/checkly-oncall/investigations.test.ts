import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ResourceCoordinator } from '../../../../packages/workspace-service/resources.ts';
import { WorkspaceLifecycle } from '../../../../packages/workspace-service/lifecycle.ts';
import { AgentContextCoordinator } from '../../../../packages/workspace-service/agent-context.ts';
import { ARCHIVED_VALIDATION_AGENT_KEPT_MS, HIDDEN_AGENT_IDLE_MS } from '../../../../packages/workspace-service/rollout-validation.ts';
import type { SessionRecord } from '../../../../packages/session-runtime/protocol.ts';
import { SqliteStore } from '../../../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../../../packages/core/control.ts';
import type { ResourceCreate } from '../../../../packages/core/resource-creation.ts';
import type { HostedLaunch } from '../../../../packages/session-runtime/agent-plan.ts';
import type { WorkspaceServices } from '../../../../packages/plugin-sdk/host.ts';
import { agentRuntimeRefusal, runtimeOperationDeclarations } from '../../../../packages/core/runtime.ts';
import { BOX_CALLER_ACTIONS, BOX_CALLER_TOOLS } from '../../../../packages/core/box-callers.ts';
import type { JsonObject, ResourceSnapshot } from '../../types.ts';
import { ALERT_TYPE, INVESTIGATION_OPERATION } from './definition.ts';
import { OncallCoordinator } from './coordinator.ts';
import { INPUT_SOURCE, OncallInvestigations, githubRepositories, workingDirectorySkills } from './investigations.ts';
import { execFileSync } from 'node:child_process';
import { investigationOf } from './investigation-store.ts';
import { MOVED, WORK_DEADLINE_MS, currentRun } from './investigation.ts';
import { REVIEW_SOURCE, alertPresentation } from './service.ts';
import { CHECKOUT, DISK, ONCALL_CONNECTION, OUTAGE, QUEUE, burstGroup, oncallProviders } from '../../../../tests/fixtures/checkly-oncall.ts';

const SOURCE = 'provider:checkly-oncall.alert';
const REPORT = { verdict: 'cause-found', confidence: 'high', summary: 'The payment gateway answered slowly after the 11:40 deploy of acme/shop.', evidence: [{ source: 'deploys', text: 'acme/shop v812 went out at 11:40.' }],
  fix: { kind: 'code', pullRequestUrl: 'https://github.com/acme/shop/pull/812' }, settings: [], settingsNote: 'Threshold and hold time fit: it fired five times in 30 days, each a real slowdown.', skills: ['alert-investigation'] };
const group = (id: string, priority: string, minutes: number) => ({ ...structuredClone(oncallProviders().data.groups[0]), id, priority, title: `Alert ${priority}`, firedAt: new Date(Date.now() - minutes * 60_000).toISOString(), alertCount: 1 });

async function setup(options: { ready?: (provider?: string) => Promise<unknown>; agents?: false; settings?: JsonObject; extra?: ReturnType<typeof group>[]; duringLaunch?: (request: ResourceCreate) => Promise<void>; launchError?: Error; burst?: { count: number; incident?: boolean } } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'craft-oncall-investigation-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  let now = Date.now();
  const clock = () => now, providers = oncallProviders(Date.now(), clock);
  providers.data.groups.push(...(options.extra ?? []) as never[]);
  if (options.burst) providers.burst(options.burst.count, options.burst);
  const host = providers.host(control.registry);
  host.present(ALERT_TYPE, alertPresentation);
  const resources = new ResourceCoordinator(store, control, host, providers.connections, async () => {}, clock);
  const launches: { request: ResourceCreate; hosted: HostedLaunch }[] = [], stopped: unknown[] = [];
  const fallback = join(directory, 'home'); mkdirSync(fallback);
  const agents = {
    ready: options.ready ?? (async () => {}),
    async launch(request: ResourceCreate, hosted: HostedLaunch) {
      launches.push({ request, hosted });
      await options.duringLaunch?.(request);
      const state = await control.read();
      await control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'fixture-agents' }, commands: [{ type: 'item.create', id: request.nodeId,
        resource: { id: request.resourceId, pluginId: 'agent.session', schemaVersion: 1, title: request.title, data: { ...request.data, ...hosted.data, sessionId: `session-${launches.length}` } }, hidden: request.hidden, near: [request.placedBy!],
        links: request.connections!.map(link => ({ otherId: link.otherId, kind: link.kind, newItemIs: 'target' })) }, { type: 'node.update', id: request.nodeId, activity: 'working' }] as never });
      if (options.launchError) throw options.launchError;
      return { nodeId: request.nodeId };
    },
    fallbackDirectory: () => fallback,
  };
  const settings: JsonObject = { ...options.settings };
  const workspace = { control, resources, store, storage: store.pluginStorage('checkly-oncall'), broadcast: async () => {}, allowed: () => true, ...(options.agents === false ? {} : { agents }),
    terminals: { runtime: { call: async (method: string, input: unknown) => { stopped.push([method, input]); } } } } as unknown as WorkspaceServices;
  const coordinator = new OncallCoordinator(workspace, () => providers.settings, providers.overLimit, clock);
  const investigations = new OncallInvestigations(workspace, { settings: () => settings, githubConnection: () => 'github-fixture', skills: async () => ['logs', 'health'], repositories: async () => ['acme/shop'], now: clock, elapsed: clock });
  await resources.attach({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'checkly-oncall.shift', title: 'On-call', data: { connection: ONCALL_CONNECTION }, position: { x: 0, y: 0 } });
  await coordinator.run();
  const card = async (groupId: string) => { const state = await control.read(); return state.nodes.find(node => state.resources.find(resource => resource.id === node.resourceId && resource.pluginId === ALERT_TYPE && resource.data.groupId === groupId))!; };
  for (const node of (await control.read()).nodes) await resources.read(node.id, true).catch(() => {});
  const close = async () => { await investigations.dispose(); await coordinator.close(); await resources.close(); store.close(); rmSync(directory, { recursive: true, force: true }); };
  return { host, store, control, providers, resources, coordinator, investigations, workspace, launches, stopped, settings, card, close, directory, fallback,
    tick: (ms: number) => { now += ms; }, cues: async (groupId: string) => (await card(groupId)).indicators?.map(cue => cue.label) };
}

test('an alert that first asks starts one hidden agent beside it; one first seen acknowledged or not asking starts none', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    assert.equal(run.launches.length, 1);
    const checkout = await run.card(CHECKOUT), { request, hosted } = run.launches[0];
    assert.equal(request.pluginId, 'agent.session'); assert.equal(request.placedBy, checkout.id);
    assert.deepEqual(request.hidden, { label: 'Investigating Checkout API latency above 2 s', for: checkout.id });
    assert.deepEqual(request.data, { provider: 'claude', cwd: run.fallback }, 'Claude in the host fallback directory without a project folder');
    assert.equal(request.connections?.[0].otherId, checkout.id);
    assert.ok(hosted.prompt.includes(`Agentic Crafting Table item ${checkout.id}`)); assert.ok(hosted.prompt.includes(`Follow this procedure (the app's skill alert-investigation):`));
    assert.ok(hosted.prompt.includes('"perDayOldestFirst"'), 'the history goes to the agent');
    assert.ok(hosted.prompt.includes('Other skills in this working directory: health, logs.'));
    assert.deepEqual(await run.cues(CHECKOUT), ['P1', 'Investigating', 'INC-12', '2 alerts']);
    const state = await run.control.read(), agent = state.nodes.find(node => node.id === request.nodeId)!;
    assert.ok(agent.hiddenAt, 'kept off the map');
    assert.equal(investigationOf(ONCALL_CONNECTION, DISK)?.notStarted, 'acknowledged');
    assert.equal(investigationOf(ONCALL_CONNECTION, QUEUE), undefined, 'a snoozed alert does not ask, so nothing is decided');
    await run.investigations.run();
    assert.equal(run.launches.length, 1, 'read again: nothing starts again');
    const view = await run.investigations.view(checkout.id) as { run: { state: string; agent: string; told: { skill: string; draftPullRequests: boolean; repositories: string[] } } };
    assert.equal(view.run.state, 'running'); assert.equal(view.run.agent, 'Claude'); assert.deepEqual(view.run.told, { skill: 'alert-investigation', draftPullRequests: true, repositories: ['acme/shop'] });
    assert.deepEqual(await run.investigations.view((await run.card(DISK)).id), { reason: 'Not started by itself: it was first seen acknowledged.', available: true });
  } finally { await run.close(); }
});

test('with the setting off nothing starts; turning it off leaves a running one alone; without agent sessions nothing is decided', async () => {
  const off = await setup({ settings: { investigate: false } });
  try {
    await off.investigations.run();
    assert.equal(off.launches.length, 0); assert.equal(investigationOf(ONCALL_CONNECTION, CHECKOUT), undefined);
    assert.deepEqual(await off.investigations.view((await off.card(CHECKOUT)).id), { reason: 'Investigations are off in Settings.', available: true });
    assert.deepEqual(await off.cues(CHECKOUT), ['P1', 'INC-12', '2 alerts']);
    off.settings.investigate = true;
    await off.investigations.run();
    assert.equal(off.launches.length, 1);
    off.settings.investigate = false;
    await off.investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'running');
  } finally { await off.close(); }
  const none = await setup({ agents: false });
  try {
    await none.investigations.run();
    assert.equal(investigationOf(ONCALL_CONNECTION, CHECKOUT), undefined);
    assert.deepEqual(await none.cues(CHECKOUT), ['P1', 'INC-12', '2 alerts']);
  } finally { await none.close(); }
});

test('turning the setting off takes the waiting runs the alert started out of the queue and says why; a run the person started stays', async () => {
  const P2 = '30000000-0000-4000-8000-0000000000a2', P3 = '30000000-0000-4000-8000-0000000000a3';
  const run = await setup({ extra: [group(P2, 'P2', 40), group(P3, 'P3', 90)] });
  try {
    await run.coordinator.run();
    for (const node of (await run.control.read()).nodes) await run.resources.read(node.id, true).catch(() => {});
    await run.investigations.run();
    assert.equal(run.launches.length, 2);
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, P3))?.state, 'waiting');
    run.settings.investigate = false;
    await run.investigations.report((await run.card(CHECKOUT)).id, run.launches[0].request.nodeId, REPORT);
    await run.investigations.run();
    assert.equal(run.launches.length, 2, 'the waiting run does not start once the setting is off');
    assert.deepEqual(await run.cues(P3), ['P3', 'Not started']);
    const view = await run.investigations.view((await run.card(P3)).id) as { run: { state: string; reason: string } };
    assert.deepEqual([view.run.state, view.run.reason], ['skipped', 'Not started: investigations were turned off in Settings.']);
    await run.investigations.report((await run.card(P2)).id, run.launches[1].request.nodeId, REPORT);
    await run.investigations.startByPerson((await run.card(P3)).id);
    assert.equal(run.launches.length, 3, 'a run the person starts starts with the setting off');
  } finally { await run.close(); }
});

test('before its turn the alert is read again: a resolved one leaves the queue and says so; an acknowledged one keeps its place', async () => {
  const P2 = '30000000-0000-4000-8000-0000000000a2', P3 = '30000000-0000-4000-8000-0000000000a3', P4 = '30000000-0000-4000-8000-0000000000a4';
  const run = await setup({ extra: [group(P2, 'P2', 40), group(P3, 'P3', 90), group(P4, 'P4', 95)] });
  try {
    await run.coordinator.run();
    for (const node of (await run.control.read()).nodes) await run.resources.read(node.id, true).catch(() => {});
    await run.investigations.run();
    assert.equal(run.launches.length, 2);
    const groups = run.providers.data.groups as { id: string; state: string }[];
    groups.find(entry => entry.id === P3)!.state = 'RESOLVED'; groups.find(entry => entry.id === P4)!.state = 'ACKNOWLEDGED';
    run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.investigations.report((await run.card(CHECKOUT)).id, run.launches[0].request.nodeId, REPORT);
    await run.investigations.run();
    const view = await run.investigations.view((await run.card(P3)).id) as { run: { state: string; reason: string } };
    assert.deepEqual([view.run.state, view.run.reason], ['skipped', 'Not started: resolved before its turn.']);
    assert.deepEqual(run.launches.map(launch => launch.request.hidden?.label).slice(2), ['Investigating Alert P4'], 'the acknowledged one starts in its turn');
    await run.investigations.report((await run.card(P2)).id, run.launches[1].request.nodeId, REPORT);
    await run.investigations.startByPerson((await run.card(P3)).id);
    assert.equal(run.launches.at(-1)?.request.hidden?.label, 'Investigating Alert P3', 'a person may investigate a resolved alert');
  } finally { await run.close(); }
});

test('two run per connection, the higher priority first, then the older; a deleted card starts none; a failed launch says so and is not retried', async () => {
  const run = await setup({ extra: [group('30000000-0000-4000-8000-0000000000a2', 'P2', 40), group('30000000-0000-4000-8000-0000000000a3', 'P3', 90), group('30000000-0000-4000-8000-0000000000b2', 'P2', 10)] });
  try {
    await run.coordinator.run();
    for (const node of (await run.control.read()).nodes) await run.resources.read(node.id, true).catch(() => {});
    const older = await run.card('30000000-0000-4000-8000-0000000000a2');
    for (const type of ['node.archive', 'node.delete'])
      await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type, id: older.id }] as never });
    await run.investigations.run();
    assert.deepEqual(run.launches.map(launch => launch.request.hidden?.label), ['Investigating Checkout API latency above 2 s', 'Investigating Alert P2']);
    assert.equal(run.launches[1].request.placedBy, (await run.card('30000000-0000-4000-8000-0000000000b2')).id, 'the P2 whose card was deleted starts none; the other P2 goes before the older P3');
    assert.deepEqual(await run.cues('30000000-0000-4000-8000-0000000000a3'), ['P3', 'Waiting to investigate']);
  } finally { await run.close(); }
  let calls = 0;
  const failing = await setup({ ready: async () => { calls++; throw new Error('Claude is not installed here.'); } });
  try {
    await failing.investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'failed');
    assert.deepEqual(await failing.cues(CHECKOUT), ['P1', 'Could not start', 'INC-12', '2 alerts']);
    await failing.investigations.run();
    assert.equal(calls, 1, 'not tried again by itself');
    assert.equal((await failing.investigations.view((await failing.card(CHECKOUT)).id) as { run: { error: string } }).run.error, 'Claude is not installed here.');
  } finally { await failing.close(); }
});

test('the report: cues and note follow, the pull request becomes one linked card, a flaky verdict quiets nothing, and nothing rings again', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), agentNodeId = run.launches[0].request.nodeId, asked = checkout.attentionVersion;
    await assert.rejects(run.investigations.report(checkout.id, 'another-agent', REPORT), /started for another agent/);
    await assert.rejects(run.investigations.report(checkout.id, agentNodeId, { ...REPORT, evidence: [] }), /^Error: Correct evidence: it needs at least one entry\.$/);
    assert.deepEqual(await run.investigations.report(checkout.id, agentNodeId, REPORT), { accepted: true, verdict: 'cause-found' });
    await assert.rejects(run.investigations.report(checkout.id, agentNodeId, REPORT), /already has its report/);
    let state = await run.control.read(), node = state.nodes.find(entry => entry.id === checkout.id)!;
    assert.deepEqual(node.indicators?.map(cue => cue.label), ['P1', 'Cause found', 'Fix PR', 'INC-12']);
    assert.equal(node.attentionNotes?.[SOURCE], 'P1 firing · fix PR ready');
    assert.equal(node.attentionVersion, asked, 'the report rings nothing and starts no new asking period');
    const pulls = state.resources.filter(entry => entry.pluginId === 'github.pull-request');
    assert.equal(pulls.length, 1); assert.deepEqual(pulls[0].data, { owner: 'acme', repo: 'shop', number: 812 }); assert.equal(pulls[0].connectionId, 'github-fixture');
    const pullNode = state.nodes.find(entry => entry.resourceId === pulls[0].id)!;
    assert.ok(state.links.some(link => link.sourceId === checkout.id && link.targetId === pullNode.id), 'linked from the alert');
    assert.ok(pullNode.position.x > checkout.position.x, 'beside the alert');
    assert.equal(node.attentionSources?.[REVIEW_SOURCE], undefined, 'while it asks, the pull request does not');
    run.providers.data.groups[0].state = 'ACKNOWLEDGED'; run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(checkout.id, true);
    state = await run.control.read(); node = state.nodes.find(entry => entry.id === checkout.id)!;
    assert.equal(node.attentionSources?.[REVIEW_SOURCE], 'review'); assert.equal(node.attentionNotes?.[REVIEW_SOURCE], 'Fix PR ready to review');
    await run.investigations.startByPerson(checkout.id);
    assert.equal(run.launches.length, 2, 'Investigate again starts a new run');
    const again = await run.investigations.view(checkout.id) as { run: { state: string }; findings: { report: { verdict: string } } };
    assert.equal(again.run.state, 'running'); assert.equal(again.findings.report.verdict, 'cause-found', 'the old findings stay until the new report');
    await run.investigations.report(checkout.id, run.launches[1].request.nodeId, { ...REPORT, verdict: 'flaky', fix: { none: 'The checkout path is healthy; the alert fires on single slow probes.' } });
    state = await run.control.read();
    assert.equal(state.resources.filter(entry => entry.pluginId === 'github.pull-request').length, 1, 'never placed twice');
    assert.deepEqual(state.nodes.find(entry => entry.id === checkout.id)!.indicators?.map(cue => cue.label), ['P1', 'Likely flaky', 'INC-12', '2 alerts']);
  } finally { await run.close(); }
});

test('a flaky verdict keeps the alert asking, its face and its polling', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), before = await run.resources.read(checkout.id, true) as ResourceSnapshot;
    await run.investigations.report(checkout.id, run.launches[0].request.nodeId, { ...REPORT, verdict: 'flaky', fix: { none: 'Single slow probes, nothing to fix in code.' } });
    run.providers.reads?.forget(ONCALL_CONNECTION);
    const after = await run.resources.read(checkout.id, true) as ResourceSnapshot, node = (await run.control.read()).nodes.find(entry => entry.id === checkout.id)!;
    assert.equal(after.attentionReason, 'input'); assert.equal(after.cardFill, 'error'); assert.equal(after.pollWithinMs, before.pollWithinMs); assert.equal(after.attentionNote, 'P1 alert firing');
    assert.equal(node.attentionSources?.[SOURCE], 'input'); assert.equal(node.attentionSources?.[REVIEW_SOURCE], undefined);
    assert.deepEqual(node.indicators?.map(cue => [cue.label, cue.tone]).slice(0, 2), [['P1', 'red'], ['Likely flaky', 'violet']]);
  } finally { await run.close(); }
});

test('45 minutes of work without a report stops the session and reads "Gave no report", and a late report is taken; Stop stops the session and refuses its report; a restart interrupts and starts nothing', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), agentNodeId = run.launches[0].request.nodeId;
    run.tick(WORK_DEADLINE_MS - 1);
    await run.investigations.run();
    assert.deepEqual((await run.cues(CHECKOUT))?.slice(0, 2), ['P1', 'Investigating']);
    run.tick(1);
    await run.investigations.run();
    assert.deepEqual((await run.cues(CHECKOUT))?.slice(0, 2), ['P1', 'Gave no report']);
    assert.deepEqual(run.stopped, [['sessions.stop', { sessionId: 'session-1', preservePids: [process.pid] }]], 'the session is stopped, so it no longer works or counts');
    assert.ok((await run.control.read()).nodes.some(node => node.id === agentNodeId), 'its conversation is kept');
    await run.investigations.report(checkout.id, agentNodeId, REPORT);
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'reported');
    await run.investigations.startByPerson(checkout.id);
    const second = run.launches[1].request.nodeId;
    run.stopped.length = 0;
    await run.investigations.stop(checkout.id);
    assert.deepEqual(run.stopped, [['sessions.stop', { sessionId: 'session-2', preservePids: [process.pid] }]]);
    await assert.rejects(run.investigations.report(checkout.id, second, REPORT), /stopped this investigation/);
    assert.deepEqual((await run.cues(CHECKOUT))?.slice(0, 3), ['P1', 'Stopped', 'Fix PR']);
    await run.investigations.startByPerson(checkout.id);
    assert.equal(run.launches.length, 3);
    const restarted = new OncallInvestigations(run.workspace, { settings: () => run.settings, skills: async () => [] });
    restarted.start(); await restarted.run(); await restarted.close();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'interrupted');
    assert.equal(run.launches.length, 3, 'nothing is started again by itself');
    const shown = await run.investigations.show(checkout.id) as { agentNodeId: string };
    assert.equal((await run.control.read()).nodes.find(node => node.id === shown.agentNodeId)?.hiddenAt, undefined, 'Show the agent puts it on the map');
  } finally { await run.close(); }
});

test('time waiting for the person does not use up the deadline; an agent idle at its prompt without a report gets "Gave no report" after two minutes; a wall-clock jump changes nothing', async () => {
  let wall = Date.now();
  const run = await setup();
  try {
    let elapsedShift = 0;
    const investigations = new OncallInvestigations(run.workspace, { settings: () => run.settings, skills: async () => [], now: () => wall, elapsed: () => Date.now() + elapsedShift });
    await investigations.run();
    const agentNodeId = run.launches[0].request.nodeId, update = async (change: JsonObject) =>
      run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'system', id: 'fixture' }, commands: [{ type: 'node.update', id: agentNodeId, ...change }] as never });
    wall += 10 * WORK_DEADLINE_MS; await investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'running', 'the wall clock jumped; no work time passed');
    await update({ activity: 'idle', attention: 'input', attentionNote: 'Agent needs permission' });
    run.store.observeAgent('session-1', Date.now(), 'Notification:permission_prompt');
    await investigations.run(); elapsedShift += WORK_DEADLINE_MS; await investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'running', 'waiting on the person does not count');
    await update({ attentionNote: 'Agent waiting' });
    run.store.observeAgent('session-1', Date.now(), 'Notification:idle_prompt');
    await investigations.run(); elapsedShift += 119_000; await investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'running');
    elapsedShift += 1_000; await investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'no-report', 'idle at its prompt for two minutes without a report');
    assert.deepEqual(run.stopped.at(-1), ['sessions.stop', { sessionId: 'session-1', preservePids: [process.pid] }]);
    await investigations.close();
  } finally { await run.close(); }
});

test('an agent that waits for the person says "Waiting for you" and asks on the alert once, only while the alert itself does not ask; answered, it clears', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), agentNodeId = run.launches[0].request.nodeId, node = async () => (await run.control.read()).nodes.find(entry => entry.id === checkout.id)!;
    const update = async (change: JsonObject) => run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'system', id: 'fixture' }, commands: [{ type: 'node.update', id: agentNodeId, ...change }] as never });
    await update({ activity: 'idle', attention: 'input', attentionNote: 'Agent needs permission' });
    run.store.observeAgent('session-1', Date.now(), 'Notification:permission_prompt');
    await run.investigations.run();
    assert.deepEqual((await run.cues(CHECKOUT))?.slice(0, 2), ['P1', 'Waiting for you']);
    assert.equal((await node()).attentionSources?.[INPUT_SOURCE], undefined, 'while the alert asks, its own note stays and nothing rings again');
    assert.equal((await run.investigations.view(checkout.id) as { run: { waitingSince?: number } }).run.waitingSince !== undefined, true);
    run.providers.data.groups[0].state = 'ACKNOWLEDGED'; run.providers.reads?.forget(ONCALL_CONNECTION);
    await run.resources.read(checkout.id, true);
    await run.investigations.run();
    const asked = await node();
    assert.equal(asked.attentionSources?.[INPUT_SOURCE], 'input'); assert.equal(asked.attentionNotes?.[INPUT_SOURCE], 'Investigation needs you');
    await run.investigations.run();
    assert.equal((await node()).attentionVersion, asked.attentionVersion, 'once per request');
    await update({ activity: 'working', attention: 'none' });
    await run.investigations.run();
    assert.equal((await node()).attentionSources?.[INPUT_SOURCE], undefined, 'answered, it clears');
    assert.deepEqual((await run.cues(CHECKOUT))?.slice(0, 2), ['P1', 'Investigating']);
  } finally { await run.close(); }
});

test('Stop pressed while the agent is still being launched stops its session once the launch returns, also when the outcome is unknown', async () => {
  for (const launchError of [undefined, Object.assign(new Error('The launch was not confirmed.'), { code: 'LAUNCH_UNCERTAIN' })]) {
    let stopDuring: (() => Promise<unknown>) | undefined;
    const run = await setup({ duringLaunch: async () => { await stopDuring?.(); }, ...(launchError ? { launchError } : {}) });
    try {
      stopDuring = async () => { stopDuring = undefined; await run.investigations.stop((await run.card(CHECKOUT)).id); };
      await run.investigations.run();
      assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'stopped');
      assert.deepEqual(run.stopped, [['sessions.stop', { sessionId: 'session-1', preservePids: [process.pid] }]], launchError ? 'outcome unknown' : 'launched');
    } finally { await run.close(); }
  }
});

test('the alert\'s text reaches the agent only in the prompt: the link to the alert delivers no content, also when the agent asks for its context', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), { request } = run.launches[0], state = await run.control.read();
    assert.ok(state.links.some(link => link.sourceId === checkout.id && link.targetId === request.nodeId && link.kind === 'reference'), 'linked to the alert, as a reference');
    const offered = await new AgentContextCoordinator(run.store, run.control, run.host as never, (nodeId, signal) => run.resources.context(nodeId, signal)).prepare(request.nodeId), text = JSON.stringify(offered);
    for (const leak of ['Checkout API latency', 'Checkout API p95', 'Disk usage', 'Queue backlog', 'INC-12']) assert.ok(!text.includes(leak), leak);
    assert.deepEqual(offered.hierarchy.entries.map((entry: { nodeId: string; contentState: string }) => [entry.nodeId, entry.contentState]), [[checkout.id, 'withheld']]);
  } finally { await run.close(); }
});

test('records page through storage past a thousand; a resolved alert whose card is gone for 30 days is pruned; a storage that cannot record a start starts nothing and reads nothing again', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const storage = run.workspace.storage;
    for (let index = 0; index < 1000; index++) storage.put('investigations', `0000-filler:${String(index).padStart(4, '0')}`, { connectionId: '0000-filler', groupId: String(index), title: 'Old', priority: null, firedAt: '2026-01-01T00:00:00Z', notStarted: 'resolved', runs: [] });
    const restarted = new OncallInvestigations(run.workspace, { settings: () => run.settings, skills: async () => [] });
    restarted.start(); await restarted.run(); await restarted.close();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'interrupted', 'the record after the first thousand is read too');
    for (let index = 0; index < 1000; index++) storage.delete('investigations', `0000-filler:${String(index).padStart(4, '0')}`);

    run.providers.data.groups[0].state = 'RESOLVED'; run.providers.reads?.forget(ONCALL_CONNECTION);
    const checkout = await run.card(CHECKOUT);
    await run.resources.read(checkout.id, true);
    await run.investigations.run();
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: checkout.id }] as never });
    await run.investigations.run();
    run.tick(30 * 86_400_000 - 1); await run.investigations.run();
    assert.ok(investigationOf(ONCALL_CONNECTION, CHECKOUT), 'kept for 30 days after its card went');
    run.tick(1); await run.investigations.run();
    assert.equal(investigationOf(ONCALL_CONNECTION, CHECKOUT), undefined, 'resolved and its card gone for 30 days: pruned');
  } finally { await run.close(); }

  const full = await setup();
  try {
    const storage = full.workspace.storage, put = storage.put.bind(storage);
    storage.put = (collection, key, value, options) => { if (storage.get(collection, key)) throw new Error('database or disk is full'); return put(collection, key, value, options); };
    const reads = () => full.providers.calls.filter(call => call.path.includes('/alert-groups?') && call.path.includes('search=')).length;
    for (let pass = 0; pass < 3; pass++) { full.tick(60_000); full.providers.reads?.forget(ONCALL_CONNECTION); await full.investigations.run(); }
    assert.equal(full.launches.length, 0, 'nothing starts');
    assert.ok(reads() <= 1, `the history is read at most once, not every pass (${reads()})`);
  } finally { await full.close(); }
});

test('placing the pull request adds only that it was placed: a run the person started meanwhile is kept', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), dispatch = run.control.dispatch.bind(run.control);
    run.control.dispatch = (async (envelope: { commands: { type: string; resource?: { pluginId?: string } }[] }) => {
      if (envelope.commands.some(command => command.type === 'item.create' && command.resource?.pluginId === 'github.pull-request')) {
        const record = investigationOf(ONCALL_CONNECTION, CHECKOUT)!;
        run.workspace.storage.put('investigations', `${ONCALL_CONNECTION}:${CHECKOUT}`, { ...record, runs: [...record.runs, { id: 'person-run', state: 'waiting', by: 'person', queuedAt: Date.now() }] } as never);
      }
      return dispatch(envelope as never);
    }) as unknown as typeof run.control.dispatch;
    await run.investigations.report(checkout.id, run.launches[0].request.nodeId, REPORT);
    const record = investigationOf(ONCALL_CONNECTION, CHECKOUT)!;
    assert.equal(currentRun(record)?.id, 'person-run', 'the run started meanwhile is not overwritten');
    assert.deepEqual(record.placed, ['https://github.com/acme/shop/pull/812']);
  } finally { await run.close(); }
});

test('a pass does not overwrite a run the person started while it read the card', async () => {
  const run = await setup();
  try {
    const cached = run.resources.lastProviderRead.bind(run.resources), checkout = await run.card(CHECKOUT);
    let once = true;
    run.resources.lastProviderRead = (async (nodeId: string) => {
      if (once && nodeId === checkout.id) {
        once = false;
        run.workspace.storage.put('investigations', `${ONCALL_CONNECTION}:${CHECKOUT}`, { connectionId: ONCALL_CONNECTION, groupId: CHECKOUT, title: 'Checkout API latency above 2 s', priority: 'P1', firedAt: new Date().toISOString(), runs: [{ id: 'person-run', state: 'waiting', by: 'person', queuedAt: Date.now() }] });
      }
      return cached(nodeId);
    }) as typeof run.resources.lastProviderRead;
    await run.investigations.run();
    const first = investigationOf(ONCALL_CONNECTION, CHECKOUT)!.runs[0];
    assert.deepEqual([first.id, first.by], ['person-run', 'person']);
  } finally { await run.close(); }
});

test('a failure after the agent was launched does not read "Could not start"', async () => {
  const run = await setup();
  try {
    run.workspace.broadcast = async () => { if (run.launches.length) throw new Error('The window went away.'); };
    await run.investigations.run();
    assert.equal(run.launches.length, 1);
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'running');
  } finally { await run.close(); }
});

test('a report is judged by what its agent was told: drafts turned off mid-run still take its pull request; told off, none is taken', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT);
    run.settings.draftPullRequests = false;
    assert.deepEqual(await run.investigations.report(checkout.id, run.launches[0].request.nodeId, REPORT), { accepted: true, verdict: 'cause-found' });
    await run.investigations.startByPerson(checkout.id);
    run.settings.draftPullRequests = true;
    await assert.rejects(run.investigations.report(checkout.id, run.launches[1].request.nodeId, REPORT), /Opening pull requests is off/);
  } finally { await run.close(); }
});

test('an investigation agent is never resumed at app start, and a service restart stops a run still working, so Interrupted is true', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const agentNodeId = run.launches[0].request.nodeId, state = await run.control.read(), agent = state.nodes.find(node => node.id === agentNodeId)!;
    const sessions: SessionRecord[] = [{ id: 'session-1', requestId: 'session-1', nodeId: agentNodeId, workspaceId: 'fixture', cwd: run.fallback, state: 'running', cols: 80, rows: 24, createdAt: '', updatedAt: '' }];
    assert.ok(agent.hiddenAt);
    const lifecycle = new WorkspaceLifecycle(run.store, run.control, { list: async () => sessions, stop: async id => { sessions.find(session => session.id === id)!.state = 'exited'; },
      resume: async () => { throw new Error('nothing is resumed'); }, recoverJobs: async () => {} });
    await lifecycle.close();
    assert.equal(sessions[0].state, 'exited', 'stopped when the app closes');
    assert.deepEqual(lifecycle.status().entries.map(entry => entry.nodeId), [], 'not in the recovery list, so nothing resumes it at the next start');
    run.stopped.length = 0;
    const restarted = new OncallInvestigations(run.workspace, { settings: () => run.settings, skills: async () => [] });
    restarted.start(); await restarted.run(); await restarted.close();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'interrupted');
    assert.deepEqual(run.stopped, [['sessions.stop', { sessionId: 'session-1', preservePids: [process.pid] }]], 'a session the supervisor kept through a service restart is stopped');
  } finally { await run.close(); }
});

test('a finished run\'s hidden agent retires as a rollout validation agent does; one the person showed is theirs', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    const checkout = await run.card(CHECKOUT), first = run.launches[0].request.nodeId;
    const agentOf = async (id: string) => (await run.control.read()).nodes.find(node => node.id === id);
    const idle = async (id: string) => run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'system', id: 'fixture' }, commands: [{ type: 'node.update', id, activity: 'idle' }] as never });
    await run.investigations.report(checkout.id, first, REPORT); await idle(first);
    await run.investigations.run();
    run.tick(HIDDEN_AGENT_IDLE_MS);
    await run.investigations.run();
    assert.ok((await agentOf(first))?.archivedAt, 'archived once its run ended and it sat idle, which stops its session');
    assert.equal((await run.investigations.view(checkout.id) as { run: { agentOnTable: boolean } }).run.agentOnTable, true, 'the conversation is kept');
    await run.investigations.startByPerson(checkout.id);
    const second = run.launches[1].request.nodeId;
    await run.investigations.report(checkout.id, second, { ...REPORT, verdict: 'flaky', fix: { none: 'Single slow probes.' } }); await idle(second);
    await run.investigations.show(checkout.id);
    run.tick(ARCHIVED_VALIDATION_AGENT_KEPT_MS);
    await run.investigations.run(); run.tick(HIDDEN_AGENT_IDLE_MS); await run.investigations.run();
    assert.equal(await agentOf(first), undefined, 'deleted once archived long enough');
    const shown = await agentOf(second);
    assert.ok(shown && !shown.archivedAt && !shown.hiddenAt, 'an agent the person put on the map is not retired');
    const view = await run.investigations.view(checkout.id) as { run: { agentOnTable: boolean; report: unknown }; findings?: { agentOnTable: boolean; report: { verdict: string } } };
    assert.equal(view.run.agentOnTable, true);
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: second }, { type: 'node.delete', id: second }] as never });
    const gone = await run.investigations.view(checkout.id) as { run: { agentOnTable: boolean; report: { verdict: string } } };
    assert.deepEqual([gone.run.agentOnTable, gone.run.report.verdict], [false, 'flaky'], 'the findings stay when the conversation is gone');
  } finally { await run.close(); }
});

test('starting, repeating, stopping and showing are the person\'s on every path; the report goes through its own tool', () => {
  const declarations = runtimeOperationDeclarations();
  for (const operation of ['start', 'stop', 'show']) assert.match(String(agentRuntimeRefusal({ action: INVESTIGATION_OPERATION, arguments: { operation } }, declarations)), /person/i, operation);
  assert.match(String(agentRuntimeRefusal({ action: INVESTIGATION_OPERATION, arguments: { operation: 'report' } }, declarations)), /workspace_report_investigation/);
  assert.equal(agentRuntimeRefusal({ action: INVESTIGATION_OPERATION, arguments: { operation: 'read' } }, declarations), undefined);
  assert.ok((BOX_CALLER_ACTIONS.denied as readonly string[]).includes(INVESTIGATION_OPERATION));
  assert.ok((BOX_CALLER_TOOLS.denied as readonly string[]).includes('workspace_report_investigation'));
});

test('the GitHub repositories of a working directory are its remotes on github.com, read from its git configuration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-oncall-remotes-'));
  try {
    assert.deepEqual(await githubRepositories(directory), [], 'not a repository');
    execFileSync('git', ['init', '-q', directory]);
    for (const [name, url] of [['origin', 'https://github.com/acme/shop.git'], ['fork', 'git@github.com:Mira-Okafor/shop.git'], ['mirror', 'ssh://git@github.com/acme/infra'], ['other', 'https://gitlab.example/acme/shop.git'], ['same', 'https://github.com/acme/shop']])
      execFileSync('git', ['-C', directory, 'remote', 'add', name, url]);
    assert.deepEqual([...await githubRepositories(directory)].sort(), ['Mira-Okafor/shop', 'acme/infra', 'acme/shop']);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the skills of the working directory are its own skill folders, by name; the home folder is not read', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'craft-oncall-skills-'));
  try {
    for (const [folder, name, file] of [['.claude/skills', 'alert-investigation', 'SKILL.md'], ['.claude/skills', 'logs', 'SKILL.md'], ['.claude/skills', 'notes', 'README.md'], ['.agents/skills', 'health', 'SKILL.md'], ['.claude/skills', 'bad name', 'SKILL.md']]) {
      mkdirSync(join(directory, folder, name), { recursive: true }); writeFileSync(join(directory, folder, name, file), '---\nname: x\n---\n');
    }
    assert.deepEqual([...await workingDirectorySkills('claude', directory)].sort(), ['alert-investigation', 'logs']);
    assert.deepEqual(await workingDirectorySkills('codex', directory), ['health']);
    assert.deepEqual(await workingDirectorySkills('claude', join(directory, 'missing')), []);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

const requests = (calls: { path: string }[], from: number) => calls.slice(from).map(call => call.path.split('?')[0]);
for (const count of [5, 12, 100]) {
  test(`a burst of ${count} alerts in one read starts one investigation, kept with the alert that carries them, and reads a bounded number of times`, async () => {
    const run = await setup({ burst: { count, incident: count === 100 } });
    try {
      const before = run.providers.calls.length;
      await run.investigations.run();
      assert.equal(run.launches.length, 1, 'one run for the alerts of the set');
      const lead = count === 5 ? CHECKOUT : burstGroup(7), record = investigationOf(ONCALL_CONNECTION, lead), current = currentRun(record);
      assert.equal(run.launches[0].request.placedBy, (await run.card(lead)).id);
      assert.equal(current?.set?.priority, 'P1'); assert.equal(current?.state, 'running');
      const total = count + 1;
      assert.equal(current?.set?.alerts?.length, Math.min(total, 100)); assert.equal(current?.set?.more, Math.max(0, total - 100));
      const prompt = run.launches[0].hosted.prompt;
      assert.ok(prompt.startsWith(`Investigate ${total} Checkly On-call alerts that fired together`));
      assert.ok(prompt.includes('Find the one cause that explains most of them, starting with what fired first.'));
      if (count === 100) { assert.ok(prompt.includes('linked to incident INC-13'), 'the incident most of its alerts are linked to'); assert.ok(prompt.includes('"notListed": 1')); }
      const member = investigationOf(ONCALL_CONNECTION, burstGroup(count === 5 ? 1 : 2));
      assert.deepEqual(member?.with, { groupId: lead, setId: current?.set?.id }); assert.equal(member?.runs.length, 0, 'the other alerts start nothing');
      const read = requests(run.providers.calls, before);
      assert.deepEqual({ detail: read.filter(path => /^\/v1\/alert-groups\/[^/]+$/.test(path)).length, alerts: read.filter(path => path.endsWith('/alerts')).length, timeline: read.filter(path => path.endsWith('/timeline')).length,
        members: read.filter(path => path.endsWith('/members')).length, history: read.filter(path => path === '/v1/alert-groups').length, total: read.length },
      { detail: 3, alerts: 3, timeline: 3, members: 1, history: 1, total: 11 }, 'three alerts in full and one history read, however many alerts');
      await run.investigations.run();
      assert.equal(run.launches.length, 1, 'nothing starts again');
    } finally { await run.close(); }
  });
}

test('a set whose alerts are all resolved before its turn starts nothing; a late joiner starts nothing; a restart starts nothing a second time', async () => {
  const run = await setup({ burst: { count: 5 } });
  try {
    const busy = (id: string) => ({ connectionId: ONCALL_CONNECTION, groupId: id, title: 'Busy', priority: 'P1', firedAt: new Date().toISOString(), runs: [{ id: `run-${id}`, state: 'running', by: 'alert', queuedAt: 0, startedAt: 0, agentNodeId: `agent-${id}` }] });
    run.workspace.storage.put('investigations', `${ONCALL_CONNECTION}:busy-1`, busy('busy-1') as never); run.workspace.storage.put('investigations', `${ONCALL_CONNECTION}:busy-2`, busy('busy-2') as never);
    await run.investigations.run();
    assert.equal(run.launches.length, 0, 'two run already, so the set waits');
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'waiting');
    for (const entry of run.providers.data.groups) if (String(entry.id).startsWith('35000000') || entry.id === CHECKOUT) Object.assign(entry, { state: 'RESOLVED', resolvedAt: new Date().toISOString() });
    run.providers.reads?.forget(ONCALL_CONNECTION); run.tick(60_000);
    await run.resources.read((await run.control.read()).nodes[0].id, true);
    run.workspace.storage.delete('investigations', `${ONCALL_CONNECTION}:busy-1`);
    await run.investigations.run();
    assert.equal(run.launches.length, 0);
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.reason, 'Not started: every alert was resolved before its turn.');
  } finally { await run.close(); }
  const late = await setup({ burst: { count: 5 } });
  try {
    await late.investigations.run();
    assert.equal(late.launches.length, 1);
    late.providers.burst(1, { from: 6 }); late.providers.reads?.forget(late.providers.accounts[0].id); late.tick(60_000);
    await late.resources.read((await late.control.read()).nodes[0].id, true);
    await late.coordinator.run();
    for (const node of (await late.control.read()).nodes) await late.resources.read(node.id, true).catch(() => {});
    await late.investigations.run();
    assert.equal(late.launches.length, 1, 'a late joiner starts nothing');
    assert.equal(investigationOf(ONCALL_CONNECTION, burstGroup(6))?.with?.groupId, CHECKOUT);
    const restarted = new OncallInvestigations(late.workspace, { settings: () => late.settings, skills: async () => [], repositories: async () => [], now: () => Date.now() + 120_000, elapsed: () => Date.now() });
    try { restarted.start(); await restarted.run(); } finally { await restarted.close(); }
    assert.equal(late.launches.length, 1, 'a restart starts nothing a second time');
  } finally { await late.close(); }
});

test('alerts that begin to ask one by one start at most two investigations by themselves', async () => {
  const run = await setup();
  try {
    await run.investigations.run();
    assert.equal(run.launches.length, 1, 'the first alert alone');
    for (let index = 1; index <= 5; index++) {
      run.providers.burst(1, { from: index }); run.providers.reads?.forget(ONCALL_CONNECTION); run.tick(60_000);
      await run.resources.read((await run.control.read()).nodes[0].id, true); await run.coordinator.run();
      for (const node of (await run.control.read()).nodes) await run.resources.read(node.id, true).catch(() => {});
      await run.investigations.run();
    }
    assert.ok(run.launches.length <= 2, `${run.launches.length} started`);
    for (const [key, record] of run.workspace.storage.list('investigations', { limit: 100 }).map(entry => [entry.key, entry.value] as const))
      assert.ok(!(record as { runs: { state: string }[] }).runs.some(entry => entry.state === 'waiting') || key.endsWith(CHECKOUT), `${key} waits`);
  } finally { await run.close(); }
});

test('the lead\'s card leaving the map moves the set\'s waiting investigation to the alert that carries the set next', async () => {
  const run = await setup({ burst: { count: 5 } });
  try {
    const busy = (id: string) => ({ connectionId: ONCALL_CONNECTION, groupId: id, title: 'Busy', priority: 'P1', firedAt: new Date().toISOString(), runs: [{ id: `run-${id}`, state: 'running', by: 'alert', queuedAt: 0, startedAt: 0, agentNodeId: `agent-${id}` }] });
    for (const id of ['busy-1', 'busy-2']) run.workspace.storage.put('investigations', `${ONCALL_CONNECTION}:${id}`, busy(id) as never);
    await run.investigations.run();
    const setId = currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.set?.id;
    assert.ok(setId);
    await run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: (await run.card(CHECKOUT)).id }] as never });
    await run.coordinator.run(); await run.investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.reason, 'Not started: another alert carries them now.');
    const moved = currentRun(investigationOf(ONCALL_CONNECTION, burstGroup(4)));
    assert.equal(moved?.state, 'waiting'); assert.equal(moved?.set?.id, setId);
    run.workspace.storage.delete('investigations', `${ONCALL_CONNECTION}:busy-1`);
    await run.investigations.run();
    assert.equal(run.launches.length, 1); assert.equal(run.launches[0].request.placedBy, (await run.card(burstGroup(4))).id, 'the P2, next by priority');
  } finally { await run.close(); }
});

const archiveCard = async (run: Awaited<ReturnType<typeof setup>>, groupId: string) =>
  run.control.dispatch({ commandId: randomUUID(), expectedRevision: (await run.control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: (await run.card(groupId)).id }] as never });
const ended: Record<string, (run: Awaited<ReturnType<typeof setup>>) => Promise<void>> = {
  running: async () => {},
  reported: async run => { await run.investigations.report((await run.card(CHECKOUT)).id, run.launches[0].request.nodeId, { ...REPORT, notExplained: [] }); },
  stopped: async run => { await run.investigations.stop((await run.card(CHECKOUT)).id); },
  interrupted: async run => {
    await run.investigations.close();
    const restarted = new OncallInvestigations(run.workspace, { settings: () => run.settings, skills: async () => [], repositories: async () => [], now: () => Date.now(), elapsed: () => Date.now() });
    restarted.start(); await restarted.close();
    run.investigations.start();
  },
};
for (const [state, end] of Object.entries(ended)) {
  test(`the lead's card leaving the map after the set's investigation ${state === 'running' ? 'started' : `was ${state}`} starts no second one; the new lead shows it`, async () => {
    const run = await setup({ burst: { count: 5 } });
    try {
      await run.investigations.run();
      assert.equal(run.launches.length, 1);
      const setId = currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.set?.id;
      await end(run);
      const before = currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT));
      await archiveCard(run, CHECKOUT);
      await run.coordinator.run(); await run.investigations.run(); await run.investigations.run();
      assert.equal(run.launches.length, 1, 'the set has its investigation');
      assert.deepEqual(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT)), before, 'it stays what it is');
      const lead = investigationOf(ONCALL_CONNECTION, burstGroup(4));
      assert.deepEqual(lead?.with, { groupId: CHECKOUT, setId }); assert.equal(lead?.runs.length, 0);
      const view = await run.investigations.view((await run.card(burstGroup(4))).id) as { run?: { id: string }; carriedBy?: unknown };
      assert.equal(view.run?.id, before?.id, 'shown from the new lead'); assert.equal(view.carriedBy, undefined);
    } finally { await run.close(); }
  });
}
test('the lead\'s card leaving the map after the launch of the set\'s investigation failed starts no second one', async () => {
  const run = await setup({ burst: { count: 5 }, launchError: new Error('No agent') });
  try {
    await run.investigations.run();
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.state, 'failed');
    await archiveCard(run, CHECKOUT);
    await run.coordinator.run(); await run.investigations.run(); await run.investigations.run();
    assert.equal(run.launches.length, 1);
    assert.equal(investigationOf(ONCALL_CONNECTION, burstGroup(4))?.with?.groupId, CHECKOUT);
  } finally { await run.close(); }
});
test('the lead changing while the set\'s investigation launches starts no second one', async () => {
  let run: Awaited<ReturnType<typeof setup>> | undefined, once = true;
  run = await setup({ burst: { count: 5 }, duringLaunch: async () => {
    if (!once || !run) return;
    once = false;
    await archiveCard(run, CHECKOUT); await run.coordinator.run(); void run.investigations.run();
  } });
  try {
    await run.investigations.run(); await run.investigations.run();
    assert.equal(run.launches.length, 1);
    assert.notEqual(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.reason, MOVED, 'a run being launched does not move');
    assert.equal(investigationOf(ONCALL_CONNECTION, burstGroup(4))?.with?.groupId, CHECKOUT);
  } finally { await run.close(); }
});

for (const shiftOnMap of [true, false]) test(`two alerts that started alone before a burst formed: when they report, no alert of the burst starts one by itself${shiftOnMap ? '' : ', also when its cards ask because the On-call item is off the map'}`, async () => {
  const run = await setup();
  try {
    if (!shiftOnMap) {
      const state = await run.control.read(), shift = state.nodes.find(node => state.resources.some(resource => resource.id === node.resourceId && resource.pluginId === 'checkly-oncall.shift'))!;
      await run.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'fixture' }, commands: [{ type: 'node.archive', id: shift.id }] as never });
    }
    const minute = async (from?: number) => {
      if (from) run.providers.burst(1, { from }); run.providers.reads?.forget(ONCALL_CONNECTION); run.tick(60_000);
      await run.resources.read((await run.control.read()).nodes[0].id, true); await run.coordinator.run();
      for (const node of (await run.control.read()).nodes) await run.resources.read(node.id, true).catch(() => {});
      await run.investigations.run();
    };
    const finish = async () => { for (const launch of [...run.launches]) await run.investigations.report(launch.request.placedBy!, launch.request.nodeId, { ...REPORT, ...(launch.hosted.prompt.startsWith('Investigate one') ? {} : { notExplained: [] }) }).catch(() => {}); };
    await run.investigations.run();
    await finish(); await run.investigations.run();
    const before = run.launches.length;
    for (const from of [1, 2, 3, 5, 7]) await minute(from);
    assert.equal(investigationSets(run), 1, 'the burst formed');
    await finish(); await run.investigations.run(); await run.investigations.run();
    await finish(); await run.investigations.run(); await run.investigations.run();
    assert.ok(run.launches.length - before <= 2, `${run.launches.length - before} started for one burst`);
  } finally { await run.close(); }
});

const investigationSets = (run: Awaited<ReturnType<typeof setup>>) => ((run.workspace.storage.get('alert-sets', ONCALL_CONNECTION)?.value as { sets?: unknown[] } | undefined)?.sets ?? []).length;
test('an investigation the person queued for a set that ended before its turn is a single-alert one in prompt and report', async () => {
  const run = await setup({ burst: { count: 5 } });
  try {
    const busy = (id: string) => ({ connectionId: ONCALL_CONNECTION, groupId: id, title: 'Busy', priority: 'P1', firedAt: new Date().toISOString(), runs: [{ id: `run-${id}`, state: 'running', by: 'alert', queuedAt: 0, startedAt: 0, agentNodeId: `agent-${id}` }] });
    for (const id of ['busy-1', 'busy-2']) run.workspace.storage.put('investigations', `${ONCALL_CONNECTION}:${id}`, busy(id) as never);
    await run.investigations.run();
    await run.investigations.stop((await run.card(CHECKOUT)).id);
    await run.investigations.startByPerson((await run.card(CHECKOUT)).id);
    assert.ok(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.set, 'queued for the set');
    for (const entry of run.providers.data.groups) if (String(entry.id).startsWith('35000000') || entry.id === CHECKOUT) Object.assign(entry, { state: 'RESOLVED', resolvedAt: new Date().toISOString() });
    run.providers.reads?.forget(ONCALL_CONNECTION); run.tick(60_000);
    await run.resources.read((await run.control.read()).nodes[0].id, true);
    assert.equal(investigationSets(run), 0, 'the set ended');
    run.workspace.storage.delete('investigations', `${ONCALL_CONNECTION}:busy-1`);
    await run.investigations.run();
    assert.equal(run.launches.length, 1);
    assert.ok(run.launches[0].hosted.prompt.startsWith('Investigate one'));
    assert.equal(currentRun(investigationOf(ONCALL_CONNECTION, CHECKOUT))?.set, undefined);
    assert.deepEqual(await run.investigations.report((await run.card(CHECKOUT)).id, run.launches[0].request.nodeId, REPORT), { accepted: true, verdict: 'cause-found' });
  } finally { await run.close(); }
});

test('after the report of a set: the lead\'s view counts what it explains, the other cards say whether it explains them, and the incident\'s view is the lead\'s', async () => {
  const run = await setup({ burst: { count: 12 } });
  try {
    await run.investigations.run();
    const lead = await run.card(burstGroup(7)), agent = run.launches[0].request.nodeId;
    assert.equal((await run.cues(burstGroup(1)))?.[1], 'Investigated together', 'while it runs');
    const running = await run.investigations.view(lead.id) as { together: { count: number; explained?: number } };
    assert.equal(running.together.count, 13); assert.equal(running.together.explained, undefined);
    assert.deepEqual(await run.investigations.report(lead.id, agent, { ...REPORT, notExplained: ['A2'] }), { accepted: true, verdict: 'cause-found' });
    const view = await run.investigations.view(lead.id) as { together: { count: number; explained: number; notExplained: { groupId: string; number: string; resourceId?: string }[] } };
    assert.equal(view.together.explained, 12);
    assert.deepEqual(view.together.notExplained.map(row => [row.groupId, row.number, Boolean(row.resourceId)]), [[burstGroup(1), 'A2', true]]);
    assert.equal((await run.cues(burstGroup(1)))?.[1], 'Not explained');
    assert.equal((await run.cues(burstGroup(2)))?.[1], 'Cause found');
    const member = await run.investigations.view((await run.card(burstGroup(2))).id) as { carriedBy: { title: string; resourceId: string; label: string } };
    assert.deepEqual([member.carriedBy.label, member.carriedBy.resourceId], ['Cause found', lead.resourceId]);
    const state = await run.control.read(), incident = state.nodes.find(node => state.resources.find(resource => resource.id === node.resourceId)?.data.incidentId === '40000000-0000-4000-8000-000000000001')!;
    assert.deepEqual(await run.investigations.view(incident.id), view, 'the incident shows the lead\'s panel');
  } finally { await run.close(); }
});
