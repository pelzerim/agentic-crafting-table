import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ResourceCoordinator } from './resources.ts';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import type { WorkspaceCommand } from '../core/control.ts';
import type { ProviderConnections } from '../../packages/provider-runtime/connections.ts';
import { ResourcePluginHost } from '../../src/resource-plugins/host.ts';
import type { ResourcePluginRegistry } from '../../src/resource-plugins/registry.ts';
import type { JsonObject, ResourceChoices, ResourceSnapshot } from '../../src/resource-plugins/types.ts';
import { rolloutFixture } from '../../tests/fixtures/rollout.ts';
import { githubIssueFixture } from '../../tests/fixtures/github-issue.ts';
import { githubIssueConnector } from '../../src/resource-plugins/items/github-issue/connector.ts';
import { linearIssueId, linearProviders } from '../../tests/fixtures/linear.ts';
import { AutoDeploys } from './auto-deploy.ts';
import { RolloutValidations } from './rollout-validation.ts';
import type { RolloutFacts } from '../../src/resource-plugins/items/github-rollout/auto-deploy.ts';

const signal = () => AbortSignal.timeout(10_000);
type Choices = ResourceChoices & { context: Record<string, string> };

/** One item of a type on a fresh map, read once, with its coordinator. */
async function item(providers: { host(registry: ResourcePluginRegistry): ResourcePluginHost; connections: ProviderConnections }, add: Omit<Extract<WorkspaceCommand, { type: 'item.add' }>, 'type' | 'position'>, run: (input: {
  coordinator: ResourceCoordinator; control: WorkspaceControl; store: SqliteStore; choices(actionId: string, input?: JsonObject): Promise<Choices>; apply(actionId: string, input: JsonObject): Promise<unknown>;
}) => Promise<void>, read = true) {
  const directory = mkdtempSync(join(tmpdir(), 'craft-best-effort-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinator = new ResourceCoordinator(store, control, providers.host(control.registry), providers.connections, async () => {});
  await control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', position: { x: 0, y: 0 }, ...add } as WorkspaceCommand] });
  if (read) await coordinator.read(add.id, true);
  try {
    await run({ coordinator, control, store,
      choices: (actionId, input = { cached: true }) => coordinator.execute(add.id, actionId, input, signal()) as Promise<Choices>,
      apply: async (actionId, input) => { const result = await coordinator.execute(add.id, actionId, { ...input, requestId: randomUUID(), answerAtOnce: true }, signal()); await coordinator.writing(); return result; } });
  } finally { await coordinator.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
}

const rollout = { id: 'rollout', resourceId: 'rollout-resource', pluginId: 'github.rollout', title: 'Rollout', data: { owner: 'fixture', repo: 'web', runId: 101 } };
const waiting = (providers: ReturnType<typeof rolloutFixture>) => {
  providers.run.status = 'waiting'; providers.gates = [{ environment: { id: 1, name: 'production' }, wait_timer: 0, current_user_can_approve: true, reviewers: [{ type: 'Team' }] }];
  providers.jobs = providers.jobs.map(job => job.status === 'in_progress' ? { ...job, status: 'waiting' } : job);
};

test('rollout: Approve and Cancel open from the saved read, and picking sends the write first', async () => {
  const providers = rolloutFixture(); waiting(providers);
  await item(providers, rollout, async ({ choices, apply }) => {
    const reads = providers.paths.length, approve = await choices('rollout.approval.options'), cancel = await choices('rollout.cancel.options');
    assert.equal(providers.paths.length, reads, 'opening the menus asks GitHub nothing');
    assert.deepEqual(approve.context, { runId: '101', attempt: '1', environmentIds: '1', sourceResourceId: 'rollout-resource' });
    assert.equal(cancel.prompt, 'Cancel run #28 of Web / Release? This can’t be undone from here.');
    let readsBefore = -1; providers.replyToApproval(() => { readsBefore = providers.paths.length; return undefined; });
    await apply('rollout.approve', { ...approve.context, value: 'approve' });
    assert.equal(providers.approvals.length, 1);
    assert.equal(readsBefore, reads, 'the write is the first request');
  });
});

test('rollout: an approval GitHub refuses is taken back with its reason', async () => {
  const providers = rolloutFixture(); waiting(providers);
  await item(providers, rollout, async ({ coordinator, choices, apply }) => {
    const approve = await choices('rollout.approval.options');
    providers.gates = []; providers.run.status = 'in_progress';
    await apply('rollout.approve', { ...approve.context, value: 'approve' });
    assert.equal(providers.approvals.length, 1);
    const read = await coordinator.read('rollout');
    assert.equal(read.pending, undefined);
    assert.match(read.reverted?.message ?? '', /^Approval of run #28 didn’t go through: GitHub declined the approval/);
  });
});

test('a refusal puts the saved read behind: the next menu asks the provider once, until the item is read again', async () => {
  const providers = rolloutFixture(); waiting(providers);
  await item(providers, rollout, async ({ coordinator, choices, apply }) => {
    const approve = await choices('rollout.approval.options');
    providers.gates = []; providers.run.status = 'in_progress';
    await apply('rollout.approve', { ...approve.context, value: 'approve' });
    let before = providers.paths.length;
    await assert.rejects(choices('rollout.approval.options'), /Nothing in this rollout is waiting for your approval/, 'and no longer offers what GitHub refused');
    assert.ok(providers.paths.length > before, 'the menu after a refusal reads GitHub');
    await coordinator.read('rollout', true);
    before = providers.paths.length;
    await choices('rollout.approval.options').catch(() => {});
    assert.equal(providers.paths.length, before, 'once read again, the menu opens from the saved read');
  });
});

test('a write answers with GitHub’s answer unless the window asks for the expected result at once', async () => {
  const providers = rolloutFixture(); waiting(providers);
  await item(providers, rollout, async ({ coordinator, choices }) => {
    const approve = await choices('rollout.approval.options');
    providers.replyToApproval(() => ({ status: 422, body: { message: 'Not allowed' } }));
    await assert.rejects(coordinator.execute('rollout', 'rollout.approve', { ...approve.context, value: 'approve', requestId: randomUUID() }, signal()), /declined the approval/);
    assert.equal(providers.approvals.length, 1);
    providers.replyToApproval(undefined);
    const approved = await coordinator.execute('rollout', 'rollout.approve', { ...approve.context, value: 'approve', requestId: randomUUID() }, signal()) as { snapshot?: ResourceSnapshot; pending?: unknown };
    assert.equal(approved.pending, undefined, 'the answer is the confirmed read, not the expected result');
    assert.ok(approved.snapshot);
    providers.run.status = 'waiting'; providers.gates = [{ environment: { id: 1, name: 'production' }, wait_timer: 0, current_user_can_approve: true, reviewers: [{ type: 'Team' }] }];
    await coordinator.read('rollout', true);
    const again = await choices('rollout.approval.options');
    const shown = await coordinator.execute('rollout', 'rollout.approve', { ...again.context, value: 'approve', requestId: randomUUID(), answerAtOnce: true }, signal()) as { pending?: unknown };
    assert.ok(shown.pending, 'the window’s menu gets the expected result at once');
    await coordinator.writing();
  });
});

test('engines decide on GitHub’s last read, never on an expected result: an unconfirmed cancel and an approval still being sent', async () => {
  const providers = rolloutFixture(); waiting(providers);
  await item(providers, rollout, async ({ coordinator, control, store, choices }) => {
    const deploys = new AutoDeploys({ storage: store.pluginStorage('github.rollout'), store, control, resources: coordinator, validations: { run: async () => ({}) } as never, changed: async () => {} });
    const validations = new RolloutValidations(store, control, coordinator, undefined, async () => {});
    const node = (await control.read()).nodes.find(entry => entry.id === 'rollout')!;
    const engines = async () => ({ facts: await (deploys as unknown as { rolloutFacts(node: unknown): Promise<RolloutFacts> }).rolloutFacts(node),
      observation: await (validations as unknown as { observation(id: string): Promise<{ run: { status: string; conclusion: string | null }; gates: unknown[] } | undefined> }).observation('rollout') });

    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    const send = providers.transport.approveDeployments;
    providers.transport.approveDeployments = async (...args: Parameters<typeof send>) => { await held; return send(...args); };
    const approve = await choices('rollout.approval.options');
    await coordinator.execute('rollout', 'rollout.approve', { ...approve.context, value: 'approve', requestId: randomUUID(), answerAtOnce: true }, signal());
    assert.ok((await coordinator.cached('rollout'))?.pending, 'a person sees the approval as confirming');
    let seen = await engines();
    assert.deepEqual(seen.facts.gates.map(gate => gate.approvable), [true], 'auto deploy still sees the gate waiting');
    assert.equal(seen.observation?.gates.length, 1, 'rollout validation still sees the gate waiting');
    release(); await coordinator.writing();

    providers.run.status = 'in_progress'; providers.gates = []; await coordinator.read('rollout', true);
    const cancel = await choices('rollout.cancel.options');
    providers.replyToCancel(() => ({ status: 502, body: null }));
    await coordinator.execute('rollout', 'rollout.cancel', { ...cancel.context, value: 'cancel', requestId: randomUUID() }, signal()).catch(() => {});
    await coordinator.writing();
    assert.ok((await coordinator.cached('rollout'))?.unconfirmed, 'a person sees the cancel as not confirmed');
    seen = await engines();
    assert.deepEqual([seen.facts.run?.status, seen.facts.run?.conclusion], ['in_progress', null], 'auto deploy sees the run GitHub last showed');
    assert.deepEqual([seen.observation?.run.status, seen.observation?.run.conclusion], ['in_progress', null], 'rollout validation sees the run GitHub last showed');
  });
});

test('rollout: a run on a later attempt names that attempt in both questions', async () => {
  const providers = rolloutFixture(); waiting(providers); providers.run = { ...providers.run, run_attempt: 2 };
  await item(providers, rollout, async ({ choices }) => {
    assert.equal((await choices('rollout.approval.options')).prompt, 'Approve production for run #28 (attempt 2)?');
    assert.equal((await choices('rollout.cancel.options')).prompt, 'Cancel run #28 (attempt 2) of Web / Release? This can’t be undone from here.');
  });
});

test('rollout: Cancel shows Cancelled at once and keeps it once GitHub confirms', async () => {
  const providers = rolloutFixture();
  await item(providers, rollout, async ({ coordinator, choices }) => {
    const cancel = await choices('rollout.cancel.options');
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    providers.replyToCancel(() => undefined);
    const original = providers.transport.cancelRun; providers.transport.cancelRun = async (...args) => { await held; return original(...args); };
    const shown = await coordinator.execute('rollout', 'rollout.cancel', { ...cancel.context, value: 'cancel', requestId: randomUUID(), answerAtOnce: true }, signal()) as { pending: string; snapshot: ResourceSnapshot };
    assert.equal(shown.pending, 'Cancelled · confirming');
    assert.equal(shown.snapshot.detail?.state, 'cancelled');
    release(); await coordinator.writing();
    const read = await coordinator.read('rollout');
    assert.equal(read.pending, undefined); assert.equal(read.detail?.state, 'cancelled');
    assert.deepEqual(providers.cancels, ['/repos/fixture/web/actions/runs/101/cancel']);
  });
});

test('rollout: an item never read asks GitHub once to open its menu, and an agent ask always reads', async () => {
  const providers = rolloutFixture(); waiting(providers);
  await item(providers, rollout, async ({ choices }) => {
    const before = providers.paths.length;
    await choices('rollout.approval.options');
    assert.ok(providers.paths.length > before);
    const again = providers.paths.length;
    await choices('rollout.approval.options', {});
    assert.ok(providers.paths.length > again);
  }, false);
});

test('rollout: a poll makes as many requests as before', async () => {
  const providers = rolloutFixture();
  await item(providers, rollout, async ({ coordinator }) => {
    const before = providers.paths.length;
    await coordinator.read('rollout', true);
    assert.equal(providers.paths.length - before, 4);
  });
});

const issue = { id: 'issue', resourceId: 'issue-resource', pluginId: 'github.issue', title: 'Issue', connectionId: 'github-fixture', data: { owner: 'fixture', repo: 'web', number: 7 } };
const issueProviders = () => {
  const fixture = githubIssueFixture();
  return Object.assign(fixture, { host(registry: ResourcePluginRegistry) { const host = new ResourcePluginHost(registry); host.register('github.issue', githubIssueConnector(() => fixture.client)); return host; } });
};

test('issue: Change state opens from the saved read, and picking sends the write first', async () => {
  const providers = issueProviders();
  await item(providers, issue, async ({ choices, apply }) => {
    providers.reads.length = 0;
    const state = await choices('issue.state.options');
    assert.deepEqual(providers.reads, [], 'opening the menu asks GitHub nothing');
    assert.deepEqual(state, { current: 'open', context: { expectedState: 'open', sourceResourceId: 'issue-resource' },
      options: [{ id: 'open', label: 'Open' }, { id: 'completed', label: 'Close as completed' }, { id: 'not_planned', label: 'Close as not planned' }] });
    let readsAtWrite = -1; providers.stateReply = change => { readsAtWrite = providers.reads.length; Object.assign(providers.issue, change); return { status: 200, headers: new Headers(), body: { ...providers.issue, comments: providers.comments.length } }; };
    await apply('issue.state.set', { ...state.context, value: 'not_planned' });
    assert.equal(readsAtWrite, 0, 'the write is the first request');
    assert.deepEqual(providers.writes, ['closed:not_planned']);
  });
});

test('issue: a state set elsewhere since the last read is replaced, and the closed state shows at once', async () => {
  const providers = issueProviders();
  await item(providers, issue, async ({ coordinator, choices }) => {
    const state = await choices('issue.state.options');
    Object.assign(providers.issue, { state: 'closed', state_reason: 'completed' });
    providers.stateReply = change => { Object.assign(providers.issue, change); return { status: 200, headers: new Headers(), body: { ...providers.issue, comments: providers.comments.length } }; };
    const shown = await coordinator.execute('issue', 'issue.state.set', { ...state.context, value: 'not_planned', requestId: randomUUID(), answerAtOnce: true }, signal()) as { pending: string; snapshot: ResourceSnapshot };
    assert.equal(shown.pending, 'Not planned · confirming'); assert.equal(shown.snapshot.label, 'Not planned');
    await coordinator.writing();
    assert.deepEqual(providers.writes, ['closed:not_planned']);
    const read = await coordinator.read('issue');
    assert.equal(read.pending, undefined); assert.equal(read.label, 'Not planned');
  });
});

test('issue: a change GitHub refuses is taken back with its reason', async () => {
  const providers = issueProviders();
  await item(providers, issue, async ({ coordinator, choices, apply }) => {
    const state = await choices('issue.state.options');
    providers.stateReply = () => ({ status: 403, headers: new Headers(), body: { message: 'Forbidden' } });
    await apply('issue.state.set', { ...state.context, value: 'completed' }).catch(() => {});
    const read = await coordinator.read('issue');
    assert.equal(read.pending, undefined); assert.equal(read.label, 'Open');
    assert.match(read.reverted?.message ?? '', /didn’t go through/);
  });
});

test('issue: a never-read item asks GitHub once, and a poll makes as many requests as before', async () => {
  const providers = issueProviders();
  await item(providers, issue, async ({ coordinator, choices }) => {
    await choices('issue.state.options');
    assert.deepEqual(providers.reads, ['/repos/fixture/web/issues/7']);
    providers.reads.length = 0;
    await coordinator.read('issue', true);
    assert.equal(providers.reads.length, 2);
  }, false);
});

const ticket = { id: 'ticket', resourceId: 'ticket-resource', pluginId: 'linear.ticket', title: 'BIL-128', connectionId: 'linear-fixture', data: { issueId: 'BIL-128', workspaceKey: 'fixture' } };
const IN_REVIEW = '77777777-7777-4777-8777-777777777777';

test('linear: the status menu opens from the saved read, and picking sends the write first', async () => {
  const providers = linearProviders();
  await item(providers, ticket, async ({ choices, apply }) => {
    providers.calls.length = 0;
    const status = await choices('linear.status.options');
    assert.deepEqual(providers.calls, [], 'opening the menu asks Linear nothing');
    assert.deepEqual(status.options.map(option => option.label), ['Todo', 'In Progress', 'In Review', 'Done']);
    assert.equal(status.current, '44444444-4444-4444-8444-444444444444');
    await apply('linear.status.set', { ...status.context, value: IN_REVIEW });
    assert.deepEqual(providers.writes, [{ id: linearIssueId, stateId: IN_REVIEW }]);
    assert.deepEqual(providers.calls, [`issue:${linearIssueId}`], 'the only read is the one after the write');
  });
});

test('linear: a status set elsewhere since the last read is replaced, and the pick shows at once', async () => {
  const providers = linearProviders();
  await item(providers, ticket, async ({ coordinator, choices }) => {
    const status = await choices('linear.status.options');
    providers.data.issue.state = { id: '88888888-8888-4888-8888-888888888888', name: 'Done', type: 'completed' };
    const shown = await coordinator.execute('ticket', 'linear.status.set', { ...status.context, value: IN_REVIEW, requestId: randomUUID(), answerAtOnce: true }, signal()) as { pending: string; snapshot: ResourceSnapshot };
    assert.equal(shown.pending, 'In Review · confirming'); assert.equal(shown.snapshot.label, 'In Review');
    await coordinator.writing();
    assert.equal(providers.writes.length, 1);
    const read = await coordinator.read('ticket');
    assert.equal(read.pending, undefined); assert.equal(read.label, 'In Review');
  });
});

test('linear: a status change Linear refuses is taken back with its reason', async () => {
  const providers = linearProviders();
  await item(providers, ticket, async ({ coordinator, choices, apply }) => {
    const status = await choices('linear.status.options');
    providers.transport.updateState = async () => { throw new Error('Linear credentials are expired or lack permission. Reconnect the selected account.'); };
    await apply('linear.status.set', { ...status.context, value: IN_REVIEW }).catch(() => {});
    const read = await coordinator.read('ticket');
    assert.equal(read.pending, undefined); assert.equal(read.label, 'In Progress');
    assert.match(read.reverted?.message ?? '', /didn’t go through: Linear credentials are expired/);
  });
});

test('linear: a never-read item asks Linear once, and a poll is still one request', async () => {
  const providers = linearProviders();
  await item(providers, ticket, async ({ coordinator, choices }) => {
    await choices('linear.status.options');
    assert.deepEqual(providers.calls, ['issue:BIL-128']);
    providers.calls.length = 0;
    await coordinator.read('ticket', true);
    assert.equal(providers.calls.length, 1);
  }, false);
});

test('linear: an item known by its identifier sends the status to the issue id its menu read, without reading first', async () => {
  const providers = linearProviders();
  await item(providers, ticket, async ({ choices, apply }) => {
    const status = await choices('linear.status.options');
    assert.equal(status.context.issueId, linearIssueId);
    providers.calls.length = 0;
    await apply('linear.status.set', { ...status.context, value: IN_REVIEW });
    assert.deepEqual(providers.writes, [{ id: linearIssueId, stateId: IN_REVIEW }]);
    assert.deepEqual(providers.calls, [`issue:${linearIssueId}`], 'the only read is the one after the write');
  }, false);
});

test('linear: an archived issue is refused from its saved read', async () => {
  const providers = linearProviders();
  providers.data.issue.archivedAt = '2026-09-27T12:00:00.000Z';
  await item(providers, ticket, async ({ choices }) => {
    providers.calls.length = 0;
    await assert.rejects(choices('linear.status.options'), /Restore this issue in Linear/);
    assert.deepEqual(providers.calls, []);
  });
});
