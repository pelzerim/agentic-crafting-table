import { createHash } from 'node:crypto';
import type { ResourcePluginConnector, ResourceRecord, JsonObject, JsonValue } from '../../types.ts';
import { approvableGates, cancellableRun, rolloutStatus } from '../../../../packages/provider-runtime/github-rollout.ts';
import type { GitHubRolloutClient } from '../../../../packages/provider-runtime/github-rollout.ts';

const positive = (value: unknown, what = 'approval') => { const number = Number(value); if (!/^[1-9]\d{0,15}$/.test(String(value)) || !Number.isSafeInteger(number)) throw new Error(`This ${what} is incomplete. Review the rollout again.`); return number; };

export function githubRolloutConnector(clientFor: (resource: ResourceRecord) => GitHubRolloutClient): ResourcePluginConnector {
  const connector: ResourcePluginConnector = {
    pollIntervalMs: 60_000,
    async load(resource, signal) {
      const observation = await clientFor(resource).observe(resource.data, signal), status = rolloutStatus(observation);
      return { title: observation.workflow, activity: status.activity, attention: 'none', connection: 'connected',
        label: status.label, indicators: [status.indicator], attentionReason: status.reason, ...(status.note ? { attentionNote: status.note } : {}), ...(status.outcome ? { attentionOutcome: status.outcome } : {}), attentionEventId: createHash('sha256').update(status.eventId).digest('hex'),
        observedAt: new Date().toISOString(), detail: { ...observation, state: status.state, approvable: approvableGates(observation).length > 0 } as unknown as JsonObject };
    },
    actions: () => [
      { id: 'rollout.approval.options', label: 'Deployments awaiting your approval', readOnly: true },
      { id: 'rollout.shipped', label: 'Pull requests this run ships', readOnly: true, description: 'Pull requests merged since the previous successful run of the workflow.',
        inputFields: { runId: { label: 'Run ID', kind: 'number', integer: true, min: 1, required: true }, workflowId: { label: 'Workflow ID', kind: 'number', integer: true, min: 1, required: true },
          runNumber: { label: 'Run number', kind: 'number', integer: true, min: 1, required: true }, head: { label: 'Head commit', kind: 'text', required: true, pattern: '^[a-fA-F0-9]{40,64}$' }, branch: { label: 'Branch', kind: 'text', pattern: '^\\S{1,250}$' } } },
      { id: 'rollout.approve', label: 'Approve deployment', readOnly: false, updatesSnapshot: true, actsForPerson: true,
        description: 'Approve the pending deployment gates on GitHub. Acts for the person.',
        inputFields: Object.fromEntries(['value', 'runId', 'attempt', 'environmentIds', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
      { id: 'rollout.cancel.options', label: 'The run that can be cancelled', readOnly: true },
      { id: 'rollout.cancel', label: 'Cancel rollout', readOnly: false, updatesSnapshot: true, actsForPerson: true,
        description: 'Cancel the rollout’s run on GitHub while it is still running or waiting. Acts for the person.',
        inputFields: Object.fromEntries(['value', 'runId', 'attempt', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
    ],
    async execute(resource, action, signal, input = {}): Promise<JsonValue> {
      const client = clientFor(resource);
      if (action === 'rollout.approval.options') {
        const observation = await client.observe(resource.data, signal), gates = approvableGates(observation);
        if (!observation.run || !gates.length) throw new Error('Nothing in this rollout is waiting for your approval.');
        return { current: '', prompt: `Approve ${gates.map(gate => gate.environment.name).join(', ')} for run #${observation.run.run_number}?`,
          context: { runId: String(observation.run.id), attempt: String(observation.run.run_attempt), environmentIds: gates.map(gate => gate.environment.id).join(','), sourceResourceId: resource.id },
          options: [{ id: 'approve', label: 'Confirm' }] };
      }
      if (action === 'rollout.shipped') return await client.shipped(resource.data, { id: positive(input.runId), workflow_id: positive(input.workflowId), run_number: positive(input.runNumber), head_sha: String(input.head),
        head_branch: typeof input.branch === 'string' ? input.branch : null }, signal) as unknown as JsonValue;
      if (action === 'rollout.cancel.options') {
        const observation = await client.observe(resource.data, signal), run = cancellableRun(observation);
        if (!observation.run) throw new Error('This rollout has no run to cancel.');
        if (!run) throw new Error('This rollout already finished; there is nothing to cancel.');
        return { current: '', prompt: `Cancel run #${run.run_number} of ${observation.workflow}? This can’t be undone from here.`,
          context: { runId: String(run.id), attempt: String(run.run_attempt), sourceResourceId: resource.id }, options: [{ id: 'cancel', label: 'Approve' }] };
      }
      if (action === 'rollout.cancel') {
        if (input.sourceResourceId !== resource.id || input.value !== 'cancel') throw new Error('This cancellation belongs to another item. Review the rollout again.');
        await client.cancel(resource.data, { runId: positive(input.runId, 'cancellation'), attempt: positive(input.attempt, 'cancellation') }, signal);
        try { return { snapshot: await connector.load!(resource, signal) } as unknown as JsonValue; }
        catch { throw Object.assign(new Error('Cancelled, but refresh failed. Check GitHub before cancelling again.'), { outcomeUnknown: true }); }
      }
      if (action !== 'rollout.approve') throw new Error('Unknown rollout action');
      if (input.sourceResourceId !== resource.id || input.value !== 'approve') throw new Error('This approval belongs to another item. Review the rollout again.');
      const environmentIds = String(input.environmentIds).split(',').map(id => positive(id));
      await client.approve(resource.data, { runId: positive(input.runId), attempt: positive(input.attempt), environmentIds }, signal);
      try { return { snapshot: await connector.load!(resource, signal) } as unknown as JsonValue; }
      catch { throw Object.assign(new Error('Approved, but refresh failed. Check GitHub before approving again.'), { outcomeUnknown: true }); }
    },
    async getContext(resource, signal) {
      const value = await clientFor(resource).observe(resource.data, signal), status = rolloutStatus(value);
      return { resourceId: resource.id, title: value.workflow, sourceUrl: value.url,
        content: `${value.workflow}\n${status.label}\n${value.followsLatest ? 'Following latest run' : 'Pinned run'}\n${value.run ? `Run ${value.run.id}, attempt ${value.run.run_attempt}, branch ${value.run.head_branch}, commit ${value.run.head_sha}` : 'No runs yet'}\n${value.gates.map(g => `Waiting: ${g.environment.name}${g.reviewers.length ? ' (approval)' : ' (protection rules)'}`).join('\n')}\n${value.jobs.map(j => `${j.name}: ${j.conclusion ?? j.status}`).join('\n')}` };
    },
  };
  return connector;
}
