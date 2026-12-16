import { createHash } from 'node:crypto';
import type { ResourceChoices, ResourceOptimism, ResourcePluginConnector, ResourceRecord, ResourceSnapshot, JsonObject, JsonValue } from '../../types.ts';
import { approvableGates, cancellableRun, rolloutStatus } from '../../../../packages/provider-runtime/github-rollout.ts';
import type { GitHubRolloutClient, RolloutObservation } from '../../../../packages/provider-runtime/github-rollout.ts';
import { readAfterWrite } from '../../write-result.ts';

const positive = (value: unknown, what = 'approval') => { const number = Number(value); if (!/^[1-9]\d{0,15}$/.test(String(value)) || !Number.isSafeInteger(number)) throw new Error(`This ${what} is incomplete. Review the rollout again.`); return number; };
/** The saved read's observation, when it carries the run, its jobs and its gates. */
const savedObservation = (snapshot: ResourceSnapshot) => {
  const detail = snapshot.detail as unknown as RolloutObservation | undefined;
  return detail && 'run' in detail && Array.isArray(detail.jobs) && Array.isArray(detail.gates) ? detail : undefined;
};
/** "run #N", naming the attempt when the run was re-run: the write goes to the run's latest attempt, which may be newer than the one seen. */
const runName = (run: { run_number: number; run_attempt: number }) => `run #${run.run_number}${run.run_attempt > 1 ? ` (attempt ${run.run_attempt})` : ''}`;
function approvalChoices(resourceId: string, observation: RolloutObservation): ResourceChoices {
  const gates = approvableGates(observation);
  if (!observation.run || !gates.length) throw new Error('Nothing in this rollout is waiting for your approval.');
  return { current: '', prompt: `Approve ${gates.map(gate => gate.environment.name).join(', ')} for ${runName(observation.run)}?`,
    context: { runId: String(observation.run.id), attempt: String(observation.run.run_attempt), environmentIds: gates.map(gate => gate.environment.id).join(','), sourceResourceId: resourceId },
    options: [{ id: 'approve', label: 'Confirm' }] };
}
function cancelChoices(resourceId: string, observation: RolloutObservation): ResourceChoices {
  const run = cancellableRun(observation);
  if (!observation.run) throw new Error('This rollout has no run to cancel.');
  if (!run) throw new Error('This rollout already finished; there is nothing to cancel.');
  return { current: '', prompt: `Cancel ${runName(run)} of ${observation.workflow}? This can’t be undone from here.`,
    context: { runId: String(run.id), attempt: String(run.run_attempt), sourceResourceId: resourceId }, options: [{ id: 'cancel', label: 'Approve' }] };
}
/** The saved read changed as the write expects it, with the state, label and cue the observation then has. */
function expectedRollout(snapshot: ResourceSnapshot, observation: RolloutObservation): ResourceSnapshot {
  const status = rolloutStatus(observation);
  return { ...snapshot, activity: status.activity, label: status.label, indicators: [status.indicator, ...(snapshot.indicators ?? []).filter(cue => cue.id !== 'rollout-state')],
    detail: { ...observation, state: status.state, approvable: approvableGates(observation).length > 0 } as unknown as JsonObject };
}
/** Approving: the approved gates leave the run at once; a later read of that run still asking me for them contradicts it. */
function approvalOptimism(snapshot: ResourceSnapshot, input: JsonObject): ResourceOptimism | undefined {
  const observation = savedObservation(snapshot), runId = Number(input.runId), ids = String(input.environmentIds ?? '').split(',').map(Number);
  if (!observation?.run || observation.run.id !== runId) return undefined;
  const gates = observation.gates.filter(gate => !ids.includes(gate.environment.id)), jobs = gates.length ? observation.jobs : observation.jobs.map(job => job.status === 'waiting' ? { ...job, status: 'in_progress' } : job);
  const expected = expectedRollout(snapshot, { ...observation, gates, jobs, run: gates.length ? observation.run : { ...observation.run, status: 'in_progress' } });
  return { snapshot: expected, pending: 'Approved · confirming', subject: `Approval of run #${observation.run.run_number}`, landed: read => {
    const after = savedObservation(read);
    if (!after?.run || after.run.id !== runId) return undefined;
    return !approvableGates(after).some(gate => ids.includes(gate.environment.id));
  } };
}
/** Cancelling: Cancelled at once; a read of that run finished otherwise contradicts it, one still running cannot tell yet. */
function cancelOptimism(snapshot: ResourceSnapshot, input: JsonObject): ResourceOptimism | undefined {
  const observation = savedObservation(snapshot), runId = Number(input.runId);
  if (!observation?.run || observation.run.id !== runId) return undefined;
  const expected = expectedRollout(snapshot, { ...observation, gates: [], run: { ...observation.run, status: 'completed', conclusion: 'cancelled' },
    jobs: observation.jobs.map(job => job.status === 'completed' ? job : { ...job, status: 'completed', conclusion: 'cancelled' }) });
  return { snapshot: expected, pending: 'Cancelled · confirming', subject: `Cancelling run #${observation.run.run_number}`, landed: read => {
    const run = savedObservation(read)?.run;
    if (!run || run.id !== runId || run.status !== 'completed') return undefined;
    return run.conclusion === 'cancelled';
  } };
}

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
      { id: 'rollout.approval.options', label: 'Deployments awaiting your approval', readOnly: true, savedChoices: (snapshot, resource) => { const observation = savedObservation(snapshot); return observation && approvalChoices(resource.id, observation); } },
      { id: 'rollout.shipped', label: 'Pull requests this run ships', readOnly: true, description: 'Pull requests merged since the previous successful run of the workflow.',
        inputFields: { runId: { label: 'Run ID', kind: 'number', integer: true, min: 1, required: true }, workflowId: { label: 'Workflow ID', kind: 'number', integer: true, min: 1, required: true },
          runNumber: { label: 'Run number', kind: 'number', integer: true, min: 1, required: true }, head: { label: 'Head commit', kind: 'text', required: true, pattern: '^[a-fA-F0-9]{40,64}$' }, branch: { label: 'Branch', kind: 'text', pattern: '^\\S{1,250}$' } } },
      { id: 'rollout.approve', label: 'Approve deployment', readOnly: false, updatesSnapshot: true, actsForPerson: true, optimistic: approvalOptimism,
        description: 'Approve the pending deployment gates on GitHub. Acts for the person.',
        inputFields: Object.fromEntries(['value', 'runId', 'attempt', 'environmentIds', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
      { id: 'rollout.cancel.options', label: 'The run that can be cancelled', readOnly: true, savedChoices: (snapshot, resource) => { const observation = savedObservation(snapshot); return observation && cancelChoices(resource.id, observation); } },
      { id: 'rollout.cancel', label: 'Cancel rollout', readOnly: false, updatesSnapshot: true, actsForPerson: true, optimistic: cancelOptimism,
        description: 'Cancel the rollout’s run on GitHub while it is still running or waiting. Acts for the person.',
        inputFields: Object.fromEntries(['value', 'runId', 'attempt', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
    ],
    async execute(resource, action, signal, input = {}): Promise<JsonValue> {
      const client = clientFor(resource);
      if (action === 'rollout.approval.options') {
        return approvalChoices(resource.id, await client.observe(resource.data, signal)) as unknown as JsonValue;
      }
      if (action === 'rollout.shipped') return await client.shipped(resource.data, { id: positive(input.runId), workflow_id: positive(input.workflowId), run_number: positive(input.runNumber), head_sha: String(input.head),
        head_branch: typeof input.branch === 'string' ? input.branch : null }, signal) as unknown as JsonValue;
      if (action === 'rollout.cancel.options') {
        return cancelChoices(resource.id, await client.observe(resource.data, signal)) as unknown as JsonValue;
      }
      if (action === 'rollout.cancel') {
        if (input.sourceResourceId !== resource.id || input.value !== 'cancel') throw new Error('This cancellation belongs to another item. Review the rollout again.');
        await client.cancel(resource.data, { runId: positive(input.runId, 'cancellation'), attempt: positive(input.attempt, 'cancellation') }, signal);
        return readAfterWrite(() => connector.load!(resource, signal), signal, 'Cancelled, but refresh failed. Check GitHub before cancelling again.', 'GitHub');
      }
      if (action !== 'rollout.approve') throw new Error('Unknown rollout action');
      if (input.sourceResourceId !== resource.id || input.value !== 'approve') throw new Error('This approval belongs to another item. Review the rollout again.');
      const environmentIds = String(input.environmentIds).split(',').map(id => positive(id));
      await client.approve(resource.data, { runId: positive(input.runId), attempt: positive(input.attempt), environmentIds }, signal);
      return readAfterWrite(() => connector.load!(resource, signal), signal, 'Approved, but refresh failed. Check GitHub before approving again.', 'GitHub');
    },
    async getContext(resource, signal) {
      const value = await clientFor(resource).observe(resource.data, signal), status = rolloutStatus(value);
      return { resourceId: resource.id, title: value.workflow, sourceUrl: value.url,
        content: `${value.workflow}\n${status.label}\n${value.followsLatest ? 'Following latest run' : 'Pinned run'}\n${value.run ? `Run ${value.run.id}, attempt ${value.run.run_attempt}, branch ${value.run.head_branch}, commit ${value.run.head_sha}` : 'No runs yet'}\n${value.gates.map(g => `Waiting: ${g.environment.name}${g.reviewers.length ? ' (approval)' : ' (protection rules)'}`).join('\n')}\n${value.jobs.map(j => `${j.name}: ${j.conclusion ?? j.status}`).join('\n')}` };
    },
  };
  return connector;
}
