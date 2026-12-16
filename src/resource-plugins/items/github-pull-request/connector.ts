import { pullDiscussion } from './discussion.ts';
import { labelPatch } from './header.ts';
import { attachmentId } from '../../../../packages/provider-runtime/github-media.ts';
import { mergeOptimism, showShipOptimism, stateOptimism } from './optimistic.ts';
import { showShipChoices, taggedTitle, titleProblem, titleTag } from './show-ship.ts';
import type { ShowShipTag } from './show-ship.ts';
import { PULL_LIFECYCLES, PULL_STATE_CHANGES, PULL_STATE_DONE, pullStateChoices } from './pull-state.ts';
import { pullLifecycle } from '../../../../packages/provider-runtime/github.ts';
import type { PullLifecycle, PullStateChange } from '../../../../packages/provider-runtime/github.ts';
import type { JsonObject, ResourceChoices, ResourceFields, ResourcePluginConnector, ResourceRecord, ResourceSnapshot, JsonValue } from '../../types.ts';
import { readAfterWrite } from '../../write-result.ts';
import { mergeChoices, mergeReadiness, pullKey, WHEN_READY_SUFFIX } from '../../../../packages/provider-runtime/github.ts';
import type { GitHubClient, GitHubPullRequest, GitHubWorkflowRun, PullIdentity, PullMergeMethod, PullMergeState } from '../../../../packages/provider-runtime/github.ts';
import { isDeployRun, MERGE_ROLLOUT_WINDOW_MS, pullStatus, rolloutDiscoveryKey } from '../../../../packages/provider-runtime/github-status.ts';

const MERGE_METHODS = ['SQUASH', 'MERGE', 'REBASE', 'QUEUE'];
const IMAGE_CACHE_CHARACTERS = 48 * 1024 * 1024;
const IMAGE_FIELDS: ResourceFields = { kind: { kind: 'text', label: 'kind', required: true }, commentId: { kind: 'text', label: 'commentId', required: false }, src: { kind: 'text', label: 'src', required: true } };
const MERGE_CHOICES = [...MERGE_METHODS, ...MERGE_METHODS.map(method => `${method}${WHEN_READY_SUFFIX}`), 'CANCEL_WHEN_READY'];
const STATE_FIELDS: ResourceFields = { ...Object.fromEntries(['value', 'pullRequestId', 'expectedState', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])),
  comment: { label: 'Comment posted before closing', kind: 'text', required: false, multiline: true } };

/** The Merge menu for the merge facts GitHub reported; an already merged PR is refused. */
function mergeOptions(resourceId: string, state: PullMergeState): ResourceChoices {
  const choices = mergeChoices(state);
  if ('refusal' in choices) throw new Error(choices.refusal);
  return { current: '', prompt: choices.prompt, context: { sourceResourceId: resourceId, pullRequestId: state.pullRequest.id, expectedHeadOid: state.pullRequest.headRefOid }, options: choices.options };
}
function stateOptions(resourceId: string, pull: Pick<PullMergeState['pullRequest'], 'id' | 'number' | 'title' | 'state' | 'isDraft' | 'merged'>): ResourceChoices {
  const choices = pullStateChoices(pull);
  if ('refusal' in choices) throw new Error(choices.refusal);
  return { current: '', ...choices, context: { sourceResourceId: resourceId, pullRequestId: pull.id, expectedState: pullLifecycle(pull) } };
}
const showShipOptions = (resourceId: string, pull: GitHubPullRequest): ResourceChoices => ({ ...showShipChoices(pull), context: { sourceResourceId: resourceId, expectedTitle: pull.title } });
const savedPull = (snapshot: ResourceSnapshot) => snapshot.detail?.pull as unknown as GitHubPullRequest | undefined;

/** `showShip` reports whether the Show/Ship title actions are switched on; omitted, they are offered.
 * `viewer` names the signed-in login of a resource's account, whose own comments never count as unseen. */
export function githubPullRequestConnector(clientFor: (resource: ResourceRecord) => GitHubClient, options: { showShip?: () => boolean; viewer?: (resource: ResourceRecord) => string | undefined } = {}): ResourcePluginConnector {
  const identity = (resource: ResourceRecord): PullIdentity => ({ owner: String(resource.data.owner), repo: String(resource.data.repo), number: Number(resource.data.number) });
  // A closed-PR event creates all of its head-commit runs at merge, so one read after
  // the merge settles is kept per head; the merge commit keeps being read for later chains.
  const headRuns = new Map<string, { at: number; runs: GitHubWorkflowRun[] }>(), mergeCommits = new Map<string, string>();
  /** Inline images already shown, per pull request and attachment, kept in memory only and bounded in size. */
  const images = new Map<string, string>();
  const keepImage = (key: string, data: string) => {
    images.set(key, data);
    let total = 0; for (const value of images.values()) total += value.length;
    for (const [oldest, value] of images) { if (total <= IMAGE_CACHE_CHARACTERS || images.size === 1) break; images.delete(oldest); total -= value.length; }
  };
  const connector: ResourcePluginConnector = {
    pollIntervalMs: 60_000,
    async load(resource, signal) {
      const client = clientFor(resource), key = identity(resource);
      const pull = await client.pull(key, signal);
      // Sequential reads stop at rate-limit/auth failures; partial collections
      // cannot overwrite the previously complete observation.
      const reviews = await client.reviews(key, signal), comments = await client.comments(key, signal), inline = await client.reviewComments(key, signal);
      const queue = pull.state === 'open' ? await client.mergeQueue(key, signal) : null;
      const status = pullStatus(pull, reviews, comments, inline, queue);
      const discussion = pullDiscussion(comments, inline, reviews);
      const login = options.viewer?.(resource);
      const mergedAt = Date.parse(pull.merged_at ?? ''), now = Date.now(), headKey = `${pullKey(key)}@${pull.head.sha.toLowerCase()}`;
      const recentlyMerged = pull.merged && now - mergedAt < MERGE_ROLLOUT_WINDOW_MS;
      // The REST read may omit the merge commit; it never changes, so one separate read per PR is kept.
      let mergeSha = recentlyMerged ? pull.merge_commit_sha?.toLowerCase() ?? mergeCommits.get(pullKey(key)) : undefined;
      if (recentlyMerged && !mergeSha) {
        mergeSha = await client.mergeCommit(key, signal).catch(error => { signal.throwIfAborted(); void error; return null; }) ?? undefined;
        if (mergeSha) { mergeCommits.set(pullKey(key), mergeSha); if (mergeCommits.size > 200) mergeCommits.delete(mergeCommits.keys().next().value!); }
      }
      const inWindow = recentlyMerged && mergeSha;
      const cached = inWindow && (headRuns.get(headKey)?.at ?? 0) > mergedAt + 60_000 ? headRuns.get(headKey)!.runs : undefined;
      const commits = inWindow ? [...new Set([mergeSha!, ...(cached ? [] : [pull.head.sha])].map(sha => sha.toLowerCase()))] : [];
      const found = new Map((cached ?? []).map(run => [run.id, run]));
      for (const sha of commits) {
        // Rollout discovery is best-effort; it must not make PR status stale.
        const runs = await client.commitRuns(key, sha, signal).catch(error => { signal.throwIfAborted(); void error; return undefined; });
        const deploys = (runs ?? []).filter(run => isDeployRun(run, mergedAt));
        if (runs && sha === pull.head.sha.toLowerCase()) { headRuns.delete(headKey); headRuns.set(headKey, { at: now, runs: deploys }); }
        for (const run of deploys) found.set(run.id, run);
      }
      if (headRuns.size > 200) headRuns.delete(headRuns.keys().next().value!);
      const runs = [...found.values()];
      const discovered = runs.map(run => ({ key: rolloutDiscoveryKey(run.id), pluginId: 'github.rollout', title: run.name ?? 'Rollout', data: { url: `https://github.com/${key.owner}/${key.repo}/actions/runs/${run.id}` } }));
      // Deploys chained after a merge start later; keep looking for them promptly, then less often.
      return { ...(discovered.length ? { discovered } : {}), ...(recentlyMerged ? { pollWithinMs: now - mergedAt < 3_600_000 ? 60_000 : 300_000 } : {}), title: pull.title, dataPatch: labelPatch(pull), activity: pull.state === 'closed' ? 'complete' : 'idle', attention: 'none', connection: 'connected',
        label: status.label, indicators: status.indicators, attentionReason: status.attention, ...(status.attentionNote ? { attentionNote: status.attentionNote } : {}), ...(status.attentionEventId ? { attentionEventId: status.attentionEventId } : {}),
        observedAt: new Date().toISOString(), detail: { pull, status: status.state, ...(queue?.merge ? { merge: queue.merge as unknown as JsonObject } : {}), ...(queue?.queued ? { queuePosition: queue.position } : {}),
          ...(queue?.mergeWhenReady ? { mergeWhenReady: { ...queue.mergeWhenReady, statusWithout: status.statusWithoutMergeWhenReady ?? status.state } } : {}), ...(status.failingChecks ? { failingChecks: status.failingChecks.slice(0, 20) } : {}), comments: status.comments, ...discussion, ...(login ? { viewer: login } : {}) } };
    },
    actions: () => [
      { id: 'reply', label: 'Reply to comment', readOnly: false, updatesSnapshot: true, inputFields: Object.fromEntries(['kind', 'commentId', 'body', 'sourceResourceId', 'requestId'].map(key => [key, { kind: 'text' as const, label: key, required: true }])) },
      { id: 'files', label: 'Changed files', readOnly: true, inputFields: { head: { kind: 'text', label: 'Head commit', required: true, pattern: '^[a-fA-F0-9]{40,64}$' }, base: { kind: 'text', label: 'Base commit', required: true, pattern: '^[a-fA-F0-9]{40,64}$' } } },
      { id: 'pr.merge.options', label: 'Merge options', readOnly: true, heedsBlockers: true, savedChoices: (snapshot, resource) => {
        const merge = snapshot.detail?.merge as unknown as PullMergeState | undefined;
        if (merge) return mergeOptions(resource.id, merge);
        if (savedPull(snapshot)?.merged) throw new Error('This pull request is already merged.');
      } },
      { id: 'pr.mergeReadiness', label: 'Merge readiness', readOnly: true, description: 'GitHub\'s merge state, review decision and head check rollup of the pull request.' },
      { id: 'pr.merge', label: 'Merge pull request', readOnly: false, updatesSnapshot: true, actsForPerson: true, heedsBlockers: true, optimistic: mergeOptimism,
        description: 'Merge the pull request or add it to its merge queue on GitHub, now or when ready (auto-merge), or cancel merge when ready. Acts for the person.',
        inputFields: Object.fromEntries(['value', 'pullRequestId', 'expectedHeadOid', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
      { id: 'pr.updateBranch', label: 'Update branch', readOnly: false, updatesSnapshot: true, actsForPerson: true,
        description: 'Rebase the pull request\'s branch onto the current head of its base on GitHub, at the head commit it was read at. Acts for the person.',
        inputFields: Object.fromEntries(['pullRequestId', 'expectedHeadOid', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
      { id: 'pr.state.options', label: 'Pull request state options', readOnly: true, savedChoices: (snapshot, resource) => {
        const pull = savedPull(snapshot);
        if (pull?.node_id) return stateOptions(resource.id, { id: pull.node_id, number: pull.number, title: pull.title, state: pull.merged ? 'MERGED' : pull.state === 'closed' ? 'CLOSED' : 'OPEN', isDraft: pull.draft, merged: pull.merged });
      } },
      { id: 'pr.state', label: 'Change pull request state', readOnly: false, updatesSnapshot: true, actsForPerson: true, optimistic: stateOptimism,
        description: 'Mark the pull request ready for review, convert it to a draft, close it (posting an optional comment first) or reopen it on GitHub. Acts for the person.',
        inputFields: STATE_FIELDS },
      ...(options.showShip?.() === false ? [] : [{ id: 'pr.showShip.options', label: 'Show/Ship options', readOnly: true, savedChoices: (snapshot: ResourceSnapshot, resource: ResourceRecord) => { const pull = savedPull(snapshot); return pull ? showShipOptions(resource.id, pull) : undefined; } },
        { id: 'pr.showShip', label: 'Tag pull request title', readOnly: false, updatesSnapshot: true, actsForPerson: true, optimistic: showShipOptimism,
          description: 'Add, switch or remove the [show]/[ship] tag at the start of the pull request title on GitHub. Acts for the person.',
          inputFields: Object.fromEntries(['value', 'expectedTitle', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) }]),
      { id: 'comments', label: 'Discussion', readOnly: true }, { id: 'reviews', label: 'Reviews', readOnly: true },
      { id: 'image', label: 'Inline image', readOnly: true, humanOnly: true, description: 'An image attached to the description or a comment, for the open item view.',
        inputFields: IMAGE_FIELDS },
    ],
    async execute(resource, action, signal, input): Promise<JsonValue> {
      const client = clientFor(resource), key = identity(resource);
      if (action === 'reply') {
        if (input?.sourceResourceId !== resource.id || !['inline', 'discussion', 'review'].includes(String(input?.kind))) throw new Error('Reply belongs to another comment.');
        await client.reply(key, input!.kind as 'inline' | 'discussion' | 'review', Number(input!.commentId), String(input!.body), signal);
        return readAfterWrite(() => connector.load!(resource, signal), signal, 'Reply sent, but refresh failed. Check GitHub before sending again.', 'GitHub');
      }
      if (action === 'pr.merge.options') {
        return mergeOptions(resource.id, await client.mergeState(key, signal)) as unknown as JsonValue;
      }
      if (action === 'pr.mergeReadiness') return mergeReadiness(await client.mergeState(key, signal)) as unknown as JsonValue;
      if (action === 'pr.merge') {
        if (input?.sourceResourceId !== resource.id) throw new Error('This merge belongs to another item. Review the pull request again.');
        const choice = String(input.value), pullRequestId = String(input.pullRequestId), expectedHeadOid = String(input.expectedHeadOid);
        if (!MERGE_CHOICES.includes(choice) || !/^[A-Za-z0-9_=-]{1,200}$/.test(pullRequestId) || !/^[a-f0-9]{40,64}$/i.test(expectedHeadOid)) throw new Error('This merge is incomplete. Review the pull request again.');
        const cancel = choice === 'CANCEL_WHEN_READY', whenReady = !cancel && choice.endsWith(WHEN_READY_SUFFIX), method = (whenReady ? choice.slice(0, -WHEN_READY_SUFFIX.length) : choice) as PullMergeMethod;
        if (cancel) await client.cancelMergeWhenReady(key, pullRequestId, signal);
        else await client.merge(key, { pullRequestId, expectedHeadOid, method, ...(whenReady ? { whenReady: true } : {}) }, signal);
        const done = cancel ? 'Merge when ready cancelled' : whenReady ? 'Merge when ready turned on' : method === 'QUEUE' ? 'Added to the merge queue' : 'Merged';
        return readAfterWrite(() => connector.load!(resource, signal), signal, `${done}, but refresh failed. Check GitHub before trying again.`, 'GitHub');
      }
      if (action === 'pr.updateBranch') {
        if (input?.sourceResourceId !== resource.id) throw new Error('This branch update belongs to another item. Review the pull request again.');
        const pullRequestId = String(input.pullRequestId), expectedHeadOid = String(input.expectedHeadOid);
        if (!/^[A-Za-z0-9_=-]{1,200}$/.test(pullRequestId) || !/^[a-f0-9]{40,64}$/i.test(expectedHeadOid)) throw new Error('This branch update is incomplete. Review the pull request again.');
        await client.updateBranch(key, { pullRequestId, expectedHeadOid }, signal);
        return readAfterWrite(() => connector.load!(resource, signal), signal, 'Branch updated, but refresh failed. Check GitHub before trying again.', 'GitHub');
      }
      if (action === 'pr.state.options') {
        return stateOptions(resource.id, (await client.mergeState(key, signal)).pullRequest) as unknown as JsonValue;
      }
      if (action === 'pr.state') {
        if (input?.sourceResourceId !== resource.id) throw new Error('This change belongs to another item. Review the pull request again.');
        const change = input.value as PullStateChange, expected = input.expectedState as PullLifecycle, pullRequestId = input.pullRequestId, comment = input.comment;
        if (!PULL_STATE_CHANGES.includes(change) || !PULL_LIFECYCLES.includes(expected) || typeof pullRequestId !== 'string' || !/^[A-Za-z0-9_=-]{1,200}$/.test(pullRequestId) || comment !== undefined && typeof comment !== 'string')
          throw new Error('This change is incomplete. Review the pull request again.');
        await client.changeState(key, { pullRequestId, change, ...(typeof comment === 'string' ? { comment } : {}) }, signal);
        return readAfterWrite(() => connector.load!(resource, signal), signal, `${PULL_STATE_DONE[change]}, but refresh failed. Check GitHub before trying again.`, 'GitHub');
      }
      if (action === 'pr.showShip.options') {
        return showShipOptions(resource.id, await client.pull(key, signal)) as unknown as JsonValue;
      }
      if (action === 'pr.showShip') {
        if (input?.sourceResourceId !== resource.id) throw new Error('This title change belongs to another item. Review the pull request again.');
        const value = String(input.value), expectedTitle = input.expectedTitle;
        if (!['show', 'ship', 'none'].includes(value) || typeof expectedTitle !== 'string' || !expectedTitle.trim()) throw new Error('This title change is incomplete. Review the pull request again.');
        const tag = value === 'none' ? '' : value as ShowShipTag;
        if (titleTag(expectedTitle).tag === tag) return { snapshot: await connector.load!(resource, signal) } as unknown as JsonValue;
        const title = taggedTitle(expectedTitle, tag), problem = titleProblem(title);
        if (problem) throw new Error(problem);
        await client.retitle(key, title, signal);
        return readAfterWrite(() => connector.load!(resource, signal), signal, 'Title updated, but refresh failed. Check GitHub before trying again.', 'GitHub');
      }
      if (action === 'files') {
        const check = async () => { const pull = await client.pull(key, signal); if (pull.head.sha !== input?.head || pull.base.sha !== input?.base) throw new Error('This comparison changed. Refresh the pull request before opening its files.'); return pull; };
        const before = await check(), files = await client.files(key, signal); await check();
        if (files.length !== before.changed_files) throw new Error('GitHub returned an incomplete file list. No comparison was saved.');
        return { files, head: before.head.sha, base: before.base.sha };
      }
      if (action === 'image') {
        const kind = String(input?.kind), src = String(input?.src ?? '');
        if (!['description', 'discussion', 'inline', 'review'].includes(kind)) throw new Error('Unknown image location.');
        const cacheKey = `${pullKey(key)}:${attachmentId(src) ?? src}`, kept = images.get(cacheKey);
        if (kept) return { src: kept };
        const data = await client.attachment(key, { kind: kind as 'description', ...(kind === 'description' ? {} : { id: Number(input?.commentId) }) }, src, signal);
        keepImage(cacheKey, data); return { src: data };
      }
      if (action === 'comments') return { comments: await client.comments(key, signal) };
      if (action === 'reviews') return { reviews: await client.reviews(key, signal) };
      throw new Error('Unknown pull request action');
    },
    async getContext(resource, signal) {
      const key = identity(resource), pull = await clientFor(resource).pull(key, signal);
      return { resourceId: resource.id, title: pull.title, sourceUrl: `https://github.com/${key.owner}/${key.repo}/pull/${key.number}`,
        content: `${pull.title}\n${pull.state}${pull.merged ? ' (merged)' : ''}\n${pull.base.sha} → ${pull.head.sha}\n${pull.body ?? ''}` };
    },
  };
  return connector;
}
