import type { WorkspaceState } from '../core/control.ts';

export const PROTOCOL_VERSION = 1;
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** Unsent data the service holds for one client before dropping it. */
export const MAX_UNSENT_BYTES = 64 * 1024 * 1024;
/** `plots` is derived from the committed state and saved plot names (MAP-24); `reminders` is the
 * reminder list with today's states (MAP-REMINDERS). Older services omit either. A subscriber that named
 * a `layer` receives the state presented for it (`presentLayer`) with `layers`; a read and a subscriber
 * without a layer receive the whole state and neither field. */
export interface WorkspaceSnapshot { state: WorkspaceState; cursor: number; plots?: import('../../src/graph/plots.ts').PlotSnapshot; projectSummaries?: import('./project-summaries.ts').ProjectSummariesSnapshot; reminders?: import('../core/reminders.ts').RemindersSnapshot;
  layer?: import('../../src/graph/layers.ts').MapLayer; layers?: import('../../src/graph/layers.ts').LayerSummary;
  /** Per agent item with queued messages, how many and how many are armed: for the card mark (QUEUE-13). Agents never read it. */
  agentMessages?: Record<string, { count: number; armed: number }> }
export interface WireError { message: string; code: string; currentRevision?: number }
export type ResponseFrame = { id: string; result: unknown } | { id: string; error: WireError } | { event: 'snapshot'; snapshot: WorkspaceSnapshot } | { event: 'settings'; settings: import('../core/settings.ts').SettingsSnapshot } | { event: 'recording-deleted'; sessionId: string } | ({ event: 'reminder-due' } & import('../core/reminders.ts').ReminderDue) | { event: 'session-switched'; fromNodeId: string; toNodeId: string };
/** Error code of a write the service could not confirm: the provider may have applied it. A refusal keeps its own code. */
export const OUTCOME_UNKNOWN = 'OUTCOME_UNKNOWN';
/** Error codes of a request whose reply never arrived: the service may still have run it. */
export const REQUEST_TIMEOUT = 'TIMEOUT', CONNECTION_LOST = 'CONNECTION_LOST';
/** How long a provider action may run in the service: a slow GitHub write plus its refresh. */
export const PROVIDER_ACTION_MS = 180_000;
/** How long a caller waits for a reply: a request that waits on a provider a little longer than the service lets it run, so its own error arrives first. */
const PROVIDER_REPLIES: Record<string, number> = { 'runtime.run': PROVIDER_ACTION_MS + 20_000, 'github.inbox.read': 110_000, 'connections.accounts': 90_000, 'sessions.launch': 75_000, 'diagnostics.cpuProfile': 150_000 };
export const replyTimeout = (method: string) => PROVIDER_REPLIES[method] ?? 15_000;
interface SchemaIssue { code?: string; path?: (string | number)[]; minimum?: number | bigint; maximum?: number | bigint; message?: string; issues?: SchemaIssue[];
  values?: unknown[]; options?: unknown[]; keys?: string[] }
/** The schema's own default messages; any other message is the app's own sentence and is kept. */
const DEFAULT_MESSAGE = /^(Invalid|Too (small|big)|Expected|Unrecognized|Required)/;
/** How many issues a refusal tells, and how many allowed values of one field. */
const ISSUES_TOLD = 8, VALUES_TOLD = 20;
const listed = (values: readonly unknown[]) => `${values.slice(0, VALUES_TOLD).map(String).join(', ')}${values.length > VALUES_TOLD ? ` and ${values.length - VALUES_TOLD} more` : ''}`;
/** A schema's refusal as one plain sentence: what was refused and why, with the values a field allows, so an agent can
 * correct its request; never the issue list itself. */
export function plainIssues(given: readonly SchemaIssue[]) {
  // A refused key or element carries its own issues; they say more than the wrapper.
  const issues = given.flatMap(issue => issue.issues?.length ? issue.issues.map(inner => ({ ...inner, path: [...(issue.path ?? []), ...(inner.path ?? [])] })) : [issue]);
  const said = issues.slice(0, ISSUES_TOLD).map(issue => {
    const field = issue.path?.length ? issue.path.join('.') : 'the request';
    const allowed = issue.code === 'invalid_value' ? issue.values : issue.code === 'invalid_union' ? issue.options : undefined;
    if (allowed?.length === 1) return `${field} must be ${String(allowed[0])}`;
    if (allowed?.length) return `${field} must be one of ${listed(allowed)}`;
    if (issue.code === 'too_small' && issue.minimum !== undefined) return `${field} must be at least ${issue.minimum}`;
    if (issue.code === 'too_big' && issue.maximum !== undefined) return `${field} must be at most ${issue.maximum}`;
    if (issue.code === 'invalid_type') return `${field} is missing or of the wrong kind`;
    if (issue.code === 'unrecognized_keys') return issue.keys?.length ? `${field} holds fields it does not take: ${listed(issue.keys)}` : `${field} holds a field it does not take`;
    // A message the app wrote (a refinement's) is its own sentence.
    if (issue.message && !DEFAULT_MESSAGE.test(issue.message)) return issue.path?.length ? `${field}: ${issue.message}` : issue.message;
    return `${field} is not valid`;
  });
  return `The request was refused: ${said.join('; ')}${issues.length > ISSUES_TOLD ? ` (and ${issues.length - ISSUES_TOLD} more)` : ''}.`;
}
export function serializeError(error: unknown): WireError {
  const value = error as { message?: string; code?: string; currentRevision?: number; issues?: unknown };
  if (Array.isArray(value?.issues)) return { message: plainIssues(value.issues as SchemaIssue[]), code: 'INVALID_REQUEST' };
  return { message: value?.message ?? 'Workspace request failed', code: value?.code ?? 'INVALID_REQUEST', ...(typeof value?.currentRevision === 'number' ? { currentRevision: value.currentRevision } : {}) };
}
