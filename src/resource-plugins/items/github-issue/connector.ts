import type { JsonObject, JsonValue, ResourceChoices, ResourceOptimism, ResourcePluginConnector, ResourceRecord, ResourceSnapshot } from '../../types.ts';
import type { ResourceIndicator } from '../../indicators.ts';
import { readAfterWrite } from '../../write-result.ts';
import { ISSUE_STATES, issueLifecycle } from '../../../../packages/provider-runtime/github.ts';
import type { GitHubClient, GitHubComment, GitHubIssue, IssueLifecycle, IssueStateChoice, PullIdentity } from '../../../../packages/provider-runtime/github.ts';

export const ISSUE_STATE_LABELS: Record<IssueLifecycle, string> = { open: 'Open', completed: 'Closed', not_planned: 'Not planned', duplicate: 'Duplicate' };
const CHOICE_LABELS: Record<IssueStateChoice, string> = { open: 'Open', completed: 'Close as completed', not_planned: 'Close as not planned' };
const CUE: Record<IssueLifecycle, Pick<ResourceIndicator, 'tone' | 'icon'>> = { open: { tone: 'green', icon: 'clock' }, completed: { tone: 'violet', icon: 'check' }, not_planned: { tone: 'neutral', icon: 'x' }, duplicate: { tone: 'neutral', icon: 'x' } };
export type IssueComment = { id: number; author: string; authorType?: string; body: string; date: string };

/** The latest comments that fit 100 entries and 1 MiB, oldest first, with the full count. */
function issueComments(comments: GitHubComment[]) {
  const kept: IssueComment[] = [], encoder = new TextEncoder(); let bytes = 0;
  for (const value of [...comments].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id).reverse()) {
    const entry = { id: value.id, author: value.user?.login ?? 'Deleted user', ...(value.user?.type ? { authorType: value.user.type } : {}), body: value.body, date: value.created_at };
    const size = encoder.encode(JSON.stringify(entry)).length;
    if (kept.length >= 100 || bytes + size > 1024 * 1024) break;
    kept.push(entry); bytes += size;
  }
  return { comments: kept.reverse(), commentsTotal: comments.length };
}

/** The label, done flag, activity and cue an issue in this state shows. */
function stateFacts(lifecycle: IssueLifecycle) {
  const label = ISSUE_STATE_LABELS[lifecycle], closed = lifecycle !== 'open';
  return { done: closed, activity: closed ? 'complete' as const : 'idle' as const, label, indicators: [{ id: 'state', label, ...CUE[lifecycle], showLabel: true, ...(closed ? { stage: 'done' as const } : {}) }] };
}

function snapshot(key: PullIdentity, issue: GitHubIssue, comments: GitHubComment[]): ResourceSnapshot {
  const lifecycle = issueLifecycle(issue);
  return { title: issue.title, attention: 'none', connection: 'connected', observedAt: new Date().toISOString(), ...stateFacts(lifecycle),
    detail: { number: issue.number, title: issue.title, body: issue.body ?? '', state: issue.state, lifecycle, author: issue.user?.login ?? 'Deleted user',
      labels: issue.labels.map(label => label.name), assignees: issue.assignees.map(user => user.login), createdAt: issue.created_at, updatedAt: issue.updated_at, ...(issue.closed_at ? { closedAt: issue.closed_at } : {}),
      url: `https://github.com/${key.owner}/${key.repo}/issues/${issue.number}`, ...issueComments(comments) } };
}

const savedLifecycle = (snapshot: ResourceSnapshot) => {
  const lifecycle = snapshot.detail?.lifecycle;
  return typeof lifecycle === 'string' && lifecycle in ISSUE_STATE_LABELS ? lifecycle as IssueLifecycle : undefined;
};
const stateChoices = (resourceId: string, current: IssueLifecycle): ResourceChoices =>
  ({ current, context: { expectedState: current, sourceResourceId: resourceId }, options: ISSUE_STATES.map(state => ({ id: state, label: CHOICE_LABELS[state] })) });

/** Changing the state: the chosen state at once; a read in that state confirms it, any other contradicts it. */
function stateOptimism(snapshot: ResourceSnapshot, input: JsonObject): ResourceOptimism | undefined {
  const value = input.value as IssueStateChoice, current = savedLifecycle(snapshot);
  if (!current || !ISSUE_STATES.includes(value) || value === current) return undefined;
  const facts = stateFacts(value), number = snapshot.detail?.number;
  return { snapshot: { ...snapshot, ...facts, indicators: [...facts.indicators, ...(snapshot.indicators ?? []).filter(cue => cue.id !== 'state')],
    detail: { ...snapshot.detail, lifecycle: value, state: value === 'open' ? 'open' : 'closed' } },
  pending: `${facts.label} · confirming`, subject: `${value === 'open' ? 'Reopening' : 'Closing'} #${number ?? '?'}`, landed: read => { const after = savedLifecycle(read); return after ? after === value : undefined; } };
}

export function githubIssueConnector(clientFor: (resource: ResourceRecord) => GitHubClient): ResourcePluginConnector {
  const identity = (resource: ResourceRecord): PullIdentity => ({ owner: String(resource.data.owner), repo: String(resource.data.repo), number: Number(resource.data.number) });
  const read = async (resource: ResourceRecord, signal: AbortSignal) => {
    const client = clientFor(resource), key = identity(resource), issue = await client.issue(key, signal);
    // Sequential reads stop at rate-limit/auth failures; an issue without comments needs no second read.
    return snapshot(key, issue, issue.comments ? await client.comments(key, signal) : []);
  };
  const changed = (resource: ResourceRecord, signal: AbortSignal, done: string) => readAfterWrite(() => read(resource, signal), signal, `${done}, but refresh failed. Check GitHub before trying again.`, 'GitHub');
  return {
    pollIntervalMs: 60_000,
    load: read,
    actions: () => [
      { id: 'issue.state.options', label: 'Available states', readOnly: true, savedChoices: (saved, resource) => { const current = savedLifecycle(saved); return current && stateChoices(resource.id, current); } },
      { id: 'issue.state.set', label: 'Change GitHub issue state', readOnly: false, updatesSnapshot: true, optimistic: stateOptimism,
        description: 'Close the issue as completed or not planned, or reopen it, on GitHub. Use fresh options and a unique requestId; never retry an uncertain request with a new ID.',
        inputFields: Object.fromEntries(['value', 'expectedState', 'sourceResourceId', 'requestId'].map(key => [key, { label: key, kind: 'text' as const, required: true }])) },
      { id: 'issue.state.complete', label: 'Mirror Mark done to GitHub', readOnly: false, updatesSnapshot: true, completion: true,
        description: 'Mark done closes the issue as completed; Reopen reopens it.' },
      { id: 'issue.pulls', label: 'Linked pull requests', readOnly: true, description: 'Pull requests that close or mention this issue on GitHub.' },
    ],
    async execute(resource, actionId, signal, input = {}): Promise<JsonValue> {
      const client = clientFor(resource), key = identity(resource);
      if (actionId === 'issue.pulls') return { pulls: (await client.issuePulls(key, signal)).map(pull => ({ ...pull })) };
      if (actionId === 'issue.state.options') {
        return stateChoices(resource.id, issueLifecycle(await client.issue(key, signal))) as unknown as JsonValue;
      }
      if (!['issue.state.set', 'issue.state.complete'].includes(actionId) || input.sourceResourceId !== resource.id) throw new Error('This GitHub issue action belongs to another item.');
      if (actionId === 'issue.state.complete') {
        const done = input.done === 'true', current = issueLifecycle(await client.issue(key, signal));
        if ((current !== 'open') === done) return { snapshot: await read(resource, signal) } as unknown as JsonValue;
        await client.setIssueState(key, done ? 'completed' : 'open', signal);
        return changed(resource, signal, done ? 'Issue closed' : 'Issue reopened');
      }
      const value = input.value as IssueStateChoice;
      if (!ISSUE_STATES.includes(value)) throw new Error('Choose open, completed or not planned.');
      if (value === input.expectedState) return { snapshot: await read(resource, signal) } as unknown as JsonValue;
      await client.setIssueState(key, value, signal);
      return changed(resource, signal, value === 'open' ? 'Issue reopened' : 'Issue closed');
    },
    async getContext(resource, signal) {
      const key = identity(resource), loaded = await read(resource, signal), detail = loaded.detail as { body: string; updatedAt: string; labels: string[]; comments: IssueComment[]; commentsTotal: number; url: string };
      const comments = detail.comments.slice(-20).map(comment => `${comment.author} · ${comment.date}\n${comment.body}`);
      const content = [loaded.title, `GitHub issue ${key.owner}/${key.repo}#${key.number} · ${loaded.label} · ${detail.updatedAt}${detail.labels.length ? ` · ${detail.labels.join(', ')}` : ''}`, detail.body,
        ...(comments.length ? [`Comments (latest ${comments.length} of ${detail.commentsTotal}):`, ...comments] : [])].join('\n\n');
      return { resourceId: resource.id, title: loaded.title ?? resource.title, sourceUrl: detail.url, content: content.length > 32_000 ? content.slice(0, 31_940) + '\n[Context excerpt ends here; open the issue for the rest.]' : content };
    },
  };
}
