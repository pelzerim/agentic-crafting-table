import { z } from 'zod';
import type { RequestBudget } from './request-budget.ts';

/** The provider's public API: one fixed origin, a user API key and the account header (ONCALL-CONN-04). */
export const ONCALL_ORIGIN = 'https://api.checklyhq.com';
export const ONCALL_TIMEOUT_MS = 15_000, ONCALL_BODY_LIMIT = 1024 * 1024;
/** The most pages a list read follows before it gives up; a list is taken only whole. */
export const ONCALL_PAGE_LIMIT = 20;
/** The page size of the one retry after the schedules list refused a page with too many overrides. */
export const ON_CALLS_SMALLER_PAGE = 10;

export const ONCALL_SENTENCES = Object.freeze({
  credential: 'The Checkly key is expired or lacks permission. Reconnect the account.',
  featureOff: 'On-call is not enabled for this account.',
  noPerson: 'This key has no person behind it. Use a user API key.',
  writeForbidden: 'This key may not act on alerts. Use a user API key with the alerts:respond permission.',
  unreachable: 'Checkly is unreachable. Check your connection and retry.',
  resolvedAlready: 'This alert is already resolved.',
  escalationMoved: 'The escalation moved on meanwhile. Nothing was sent.',
  refused: 'Checkly refused the change. The alert is read again.',
  outcomeUnknown: 'Checkly did not confirm the change. It is not sent again; refresh the alert to see whether it happened.',
  declareForbidden: 'This key may not declare incidents. Use a user API key with the response-incidents:create permission.',
  declareRefused: 'Checkly refused the incident. Nothing was declared.',
  declareUnknown: 'Checkly did not confirm the incident. Look at the incidents before you declare it again.',
  rateLimited: 'Checkly is limiting requests. Updates resume after the cooldown.',
});

export type OncallErrorCode = 'ONCALL_INVALID_REQUEST' | 'ONCALL_CREDENTIAL' | 'ONCALL_FEATURE_OFF' | 'ONCALL_NO_PERSON' | 'ONCALL_WRITE_FORBIDDEN' | 'ONCALL_UNREACHABLE'
  | 'ONCALL_RATE_LIMITED' | 'ONCALL_CONFLICT' | 'ONCALL_NOT_FOUND' | 'ONCALL_INVALID_RESPONSE' | 'ONCALL_TOO_LARGE' | 'ONCALL_FAILED' | 'ONCALL_OUTCOME_UNKNOWN';
export class OncallError extends Error {
  readonly code: OncallErrorCode; readonly retryAt?: number; readonly outcomeUnknown?: boolean; readonly status?: number;
  constructor(code: OncallErrorCode, message: string, extra: { retryAt?: number; outcomeUnknown?: boolean; status?: number } = {}) {
    super(message); this.code = code;
    if (extra.retryAt !== undefined) this.retryAt = extra.retryAt;
    if (extra.outcomeUnknown) this.outcomeUnknown = true;
    if (extra.status !== undefined) this.status = extra.status;
  }
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CURSOR = /^[A-Za-z0-9_=+/.:-]{1,4096}$/;
const LIMIT = /^(?:[1-9]|[1-9]\d|100)$/;
type QueryRule = { [key: string]: { test(value: string): boolean; repeat?: boolean } };
const paging: QueryRule = { limit: LIMIT, nextId: CURSOR };
/** The longest title search the history read sends; the answer is then matched on the whole title. */
export const ONCALL_SEARCH_LIMIT = 200;
const SEARCH = { test: (value: string) => value.length > 0 && value.length <= ONCALL_SEARCH_LIMIT && !/[\x00-\x1f\x7f]/.test(value) };
/** Every read the transport sends: the path shape, the query keys it may carry, and whether it names the account. */
const READS: { path: RegExp; query: QueryRule; account: boolean }[] = [
  { path: /^\/v1\/accounts$/, query: {}, account: false },
  { path: /^\/v1\/accounts\/me\/members$/, query: { ...paging, type: /^member$/ }, account: true },
  { path: /^\/v1\/on-call\/me$/, query: {}, account: true },
  { path: /^\/v1\/on-call\/schedules\/on-calls$/, query: paging, account: true },
  { path: new RegExp(`^/v1/on-call/schedules/${UUID}/shifts$`), query: { from: ISO, until: ISO }, account: true },
  { path: /^\/v1\/alert-groups$/, query: { ...paging, state: { test: (value: string) => ['FIRING', 'ACKNOWLEDGED', 'RESOLVED'].includes(value), repeat: true }, search: SEARCH, from: ISO }, account: true },
  { path: new RegExp(`^/v1/alert-groups/${UUID}$`), query: {}, account: true },
  { path: new RegExp(`^/v1/alert-groups/${UUID}/(?:alerts|timeline)$`), query: paging, account: true },
  { path: /^\/v1\/response-incidents$/, query: { ...paging, state: /^(?:open|resolved|all)$/ }, account: true },
  { path: new RegExp(`^/v1/response-incidents/${UUID}$`), query: {}, account: true },
  { path: new RegExp(`^/v1/response-incidents/${UUID}/(?:updates|timeline|alert-groups)$`), query: paging, account: true },
  { path: new RegExp(`^/v1/response-incidents/${UUID}/responders$`), query: {}, account: true },
];
export type OncallWrite = 'acknowledge' | 'resolve' | 'snooze' | 'end-snooze' | 'escalate' | 'declare';
/** The severities an incident is declared with (ONCALL-WRITE-06), the gravest first. */
export const INCIDENT_SEVERITIES = ['CRITICAL', 'MAJOR', 'MEDIUM', 'MINOR'] as const;
export type IncidentSeverity = typeof INCIDENT_SEVERITIES[number];
/** An incident's name as it may be sent: trimmed, 1–255 characters, no control characters. */
export const incidentName = (value: unknown): value is string => typeof value === 'string' && value === value.trim() && value.length >= 1 && value.length <= 255 && !/[\x00-\x1f\x7f]/.test(value);
/** The body keys each write sends, exactly (ONCALL-WRITE-01). */
const WRITE_BODIES: Record<OncallWrite, (body: unknown) => boolean> = {
  acknowledge: body => body === undefined,
  resolve: body => body === undefined,
  'end-snooze': body => body === undefined,
  snooze: body => exactKeys(body, ['until']) && typeof (body as { until: unknown }).until === 'string' && ISO.test((body as { until: string }).until),
  escalate: body => exactKeys(body, ['escalationVersion', 'stepRunCount']) && Number.isSafeInteger((body as { stepRunCount: unknown }).stepRunCount) && (body as { stepRunCount: number }).stepRunCount >= 0
    && typeof (body as { escalationVersion: unknown }).escalationVersion === 'string' && /^[\x21-\x7e]{1,500}$/.test((body as { escalationVersion: string }).escalationVersion),
  declare: body => exactKeys(body, ['name', 'severity']) && incidentName((body as { name: unknown }).name) && INCIDENT_SEVERITIES.includes((body as { severity: IncidentSeverity }).severity),
};
const WRITE_PATH = new RegExp(`^/v1/alert-groups/(${UUID})/(acknowledge|resolve|snooze|end-snooze|escalate)$`);
function exactKeys(value: unknown, keys: string[]) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).sort().join() === keys.join();
}

/** Whether a request may be sent at all; checked before anything goes out. */
export function allowedRequest(method: 'GET' | 'POST', path: string, body?: unknown): { account: boolean; write?: OncallWrite } | undefined {
  const route = path.split('?')[0];
  if (!path.startsWith('/v1/') || /[#\\]/.test(path) || /\/\/|(?:^|\/)\.{1,2}(?:\/|$)|%/i.test(route)) return undefined;
  let url: URL;
  try { url = new URL(path, ONCALL_ORIGIN); } catch { return undefined; }
  if (url.origin !== ONCALL_ORIGIN || `${url.pathname}${url.search}` !== path) return undefined;
  if (method === 'POST') {
    const match = WRITE_PATH.exec(url.pathname), write = url.pathname === '/v1/response-incidents' ? 'declare' : match?.[2] as OncallWrite | undefined;
    return write && !url.search && WRITE_BODIES[write](body) ? { account: true, write } : undefined;
  }
  if (body !== undefined) return undefined;
  const read = READS.find(entry => entry.path.test(url.pathname));
  if (!read) return undefined;
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    const rule = read.query[key];
    if (!rule || !rule.test(value) || seen.has(key) && !rule.repeat) return undefined;
    seen.add(key);
  }
  return { account: read.account };
}

export interface OncallTransport {
  read(path: string, signal: AbortSignal): Promise<unknown>;
  write(path: string, body: Record<string, unknown> | undefined, signal: AbortSignal): Promise<unknown>;
}
const KEY = /^[A-Za-z0-9._~-]{10,4096}$/;
const ACCOUNT = /^[A-Za-z0-9-]{1,100}$/;
const retryAt = (response: Response) => Date.now() + Math.max(1, Math.min(3600, Number(response.headers.get('retry-after')) || 60)) * 1000;

/** What a refusal means, in the words of ONCALL-CONN-05 and ONCALL-WRITE-04. The API description gives no code for an account
 * whose feature is off, so its message words tell it from a permission fault. */
function refusal(status: number, path: string, write: OncallWrite | undefined, body: unknown): OncallError {
  const message = typeof (body as { message?: unknown } | null)?.message === 'string' ? (body as { message: string }).message : '';
  const errorCode = typeof (body as { errorCode?: unknown } | null)?.errorCode === 'string' ? (body as { errorCode: string }).errorCode : '';
  if (status === 401) return new OncallError('ONCALL_CREDENTIAL', ONCALL_SENTENCES.credential);
  if (write === 'declare' && status === 403 && errorCode !== 'ERR_ACCOUNT_NOT_ACCESSIBLE' && !/\bnot enabled\b|\bdisabled\b/i.test(message)) return new OncallError('ONCALL_WRITE_FORBIDDEN', ONCALL_SENTENCES.declareForbidden);
  if (write === 'declare' && status >= 400 && status < 500) return new OncallError('ONCALL_FAILED', ONCALL_SENTENCES.declareRefused);
  if (status === 403) {
    if (errorCode === 'ERR_ACCOUNT_NOT_ACCESSIBLE') return new OncallError('ONCALL_CREDENTIAL', ONCALL_SENTENCES.credential);
    if (/\bnot enabled\b|\bdisabled\b/i.test(message)) return new OncallError('ONCALL_FEATURE_OFF', ONCALL_SENTENCES.featureOff);
    if (write) return new OncallError('ONCALL_WRITE_FORBIDDEN', ONCALL_SENTENCES.writeForbidden);
    if (path === '/v1/on-call/me') return new OncallError('ONCALL_NO_PERSON', ONCALL_SENTENCES.noPerson);
    return new OncallError('ONCALL_CREDENTIAL', ONCALL_SENTENCES.credential);
  }
  if (status === 404) return new OncallError('ONCALL_NOT_FOUND', write ? 'This alert no longer exists in Checkly.' : 'Checkly no longer has this alert or incident.');
  if (status === 409) return new OncallError('ONCALL_CONFLICT', write === 'escalate' ? ONCALL_SENTENCES.escalationMoved : write === 'acknowledge' || write === 'snooze' ? ONCALL_SENTENCES.resolvedAlready : ONCALL_SENTENCES.refused);
  if (write && status >= 400 && status < 500) return new OncallError('ONCALL_FAILED', ONCALL_SENTENCES.refused);
  if (write) return unknownOutcome(write);
  return new OncallError('ONCALL_FAILED', 'Checkly could not complete this read. Retry later.', { status });
}

const unknownOutcome = (write: OncallWrite) => new OncallError('ONCALL_OUTCOME_UNKNOWN', write === 'declare' ? ONCALL_SENTENCES.declareUnknown : ONCALL_SENTENCES.outcomeUnknown, { outcomeUnknown: true });

/** One account's transport. The key is used for the Authorization header only: no error, result or log carries it. */
export function oncallTransport(key: string, account: string | undefined, fetcher: typeof fetch = fetch, budget?: RequestBudget): OncallTransport {
  if (!KEY.test(key)) throw new OncallError('ONCALL_CREDENTIAL', ONCALL_SENTENCES.credential);
  if (account !== undefined && !ACCOUNT.test(account)) throw new OncallError('ONCALL_INVALID_REQUEST', 'Choose the Checkly account again in Settings → Connections.');
  async function send(method: 'GET' | 'POST', path: string, body: Record<string, unknown> | undefined, signal: AbortSignal) {
    signal.throwIfAborted();
    const allowed = allowedRequest(method, path, body);
    if (!allowed) throw new OncallError('ONCALL_INVALID_REQUEST', 'Unsupported Checkly request.');
    if (allowed.account && !account) throw new OncallError('ONCALL_INVALID_REQUEST', 'Choose the Checkly account in Settings → Connections.');
    const write = allowed.write, release = await budget?.acquire('core', signal, Boolean(write));
    try {
      const timeout = AbortSignal.timeout(ONCALL_TIMEOUT_MS), combined = AbortSignal.any([signal, timeout]);
      const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: 'application/json', 'User-Agent': 'Agentic-Crafting-Table', ...(allowed.account ? { 'X-Checkly-Account': account! } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
      let response: Response;
      try { response = await fetcher(`${ONCALL_ORIGIN}${path}`, { method, redirect: 'error', signal: combined, headers, ...(body ? { body: JSON.stringify(body) } : {}) }); }
      catch {
        if (write) throw unknownOutcome(write);
        signal.throwIfAborted(); throw new OncallError('ONCALL_UNREACHABLE', ONCALL_SENTENCES.unreachable);
      }
      const limited = response.status === 429 ? retryAt(response) : undefined;
      budget?.observe('core', { status: response.status, ...(limited ? { retryAt: limited } : {}) });
      const reader = response.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
      try {
        if (reader) for (;;) {
          const chunk = await reader.read(); if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > ONCALL_BODY_LIMIT) throw new OncallError('ONCALL_TOO_LARGE', 'The Checkly answer is too large to read safely.');
          chunks.push(chunk.value);
        }
        combined.throwIfAborted();
      } catch (error) {
        if (write) throw unknownOutcome(write);
        signal.throwIfAborted();
        if (error instanceof OncallError) throw error;
        throw new OncallError('ONCALL_UNREACHABLE', ONCALL_SENTENCES.unreachable);
      } finally { await reader?.cancel().catch(() => {}); }
      let parsed: unknown = null;
      try { parsed = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { parsed = undefined; }
      if (limited) throw new OncallError('ONCALL_RATE_LIMITED', ONCALL_SENTENCES.rateLimited, { retryAt: limited });
      if (response.status < 200 || response.status > 299) throw refusal(response.status, path, write, parsed);
      if (parsed === undefined) throw write ? unknownOutcome(write) : new OncallError('ONCALL_INVALID_RESPONSE', 'Checkly returned content the app cannot read.');
      return parsed;
    } finally { release?.(); }
  }
  return {
    read: (path, signal) => send('GET', path, undefined, signal),
    write: (path, body, signal) => send('POST', path, body, signal),
  };
}

const text = (max: number) => z.string().max(max);
const id = z.string().regex(new RegExp(`^${UUID}$`, 'i'));
const time = z.string().max(40);
const person = z.object({ id, name: text(200).nullable().optional() }).nullable().optional();
const named = z.object({ id, name: text(300) });
const page = <T extends z.ZodType>(key: string, item: T) => z.object({ [key]: z.array(item).max(100), nextId: z.string().max(4096).nullable().optional() });
const accountSchema = z.object({ id: z.string().regex(ACCOUNT), name: text(300).optional() });
const assignmentSchema = z.object({ schedule: named.extend({ team: named.nullable().optional() }), rotation: named, override: z.boolean(), endsAt: time.nullable() });
const meSchema = z.object({ asOf: time, onCall: z.boolean(), currentAssignments: z.array(assignmentSchema).max(100) });
const onCallSchema = z.object({ schedule: named.extend({ team: named.nullable().optional() }), asOf: time, state: text(40), nextChangeAt: time.nullable(),
  onCall: z.array(z.object({ user: z.object({ id, name: text(200).nullable() }), rotation: named, override: z.boolean() })).max(100) });
const sourceSchema = z.object({ sourceType: text(60).nullable().optional(), name: text(300).nullable().optional(), type: text(60).nullable().optional() });
const groupSchema = z.object({
  id, state: text(40), priority: text(10).nullable().optional(), title: text(1000), firingCount: z.number().int().nonnegative(), alertCount: z.number().int().nonnegative(),
  firedAt: time, lastFiredAt: time, acknowledgedAt: time.nullable().optional(), acknowledgedByUserId: id.nullable().optional(), resolvedAt: time.nullable().optional(),
  resolvedByUserId: id.nullable().optional(), resolvedBy: text(40).nullable().optional(), snoozedUntil: time.nullable().optional(), updatedAt: time, alertSources: z.array(sourceSchema).max(100),
  escalationStepRunCount: z.number().int().nonnegative().nullable().optional(), escalationVersion: text(500).nullable().optional(),
});
const alertSchema = z.object({ id, state: text(40), priority: text(10).nullable().optional(), title: text(1000), description: text(20_000).nullable().optional(), url: text(2000).nullable().optional(),
  labels: z.record(z.string().max(200), z.unknown()).nullable().optional(), firingCount: z.number().int().nonnegative(), firedAt: time, lastFiredAt: time, resolvedAt: time.nullable().optional() });
const timelineSchema = z.object({ id, kind: text(80), actorUserId: id.nullable().optional(), occurredAt: time });
const incidentSchema = z.object({ id, number: z.number().int().nonnegative(), name: text(1000), severity: text(40), status: text(40), startedAt: time, resolvedAt: time.nullable().optional(),
  declaredBy: person, lead: person, alertGroupCount: z.number().int().nonnegative() });
const incidentDetailSchema = incidentSchema.extend({ summary: text(20_000).nullable().optional(),
  slackChannel: z.object({ channelName: text(300), url: text(2000) }).nullable().optional(),
  statusPageIncident: z.object({ name: text(1000), status: text(40), statusPage: z.object({ name: text(300) }).nullable().optional() }).nullable().optional() });
const updateSchema = z.object({ id, status: text(40), message: text(20_000).nullable().optional(), createdBy: person, createdAt: time });
const responderSchema = z.object({ user: z.object({ id, name: text(200).nullable().optional() }), roles: z.array(text(40)).max(10) });
const incidentTimelineSchema = z.object({ id, kind: text(80), actor: person, occurredAt: time });
const incidentGroupSchema = z.object({ alertGroupId: id, title: text(1000), state: text(40), priority: text(10).nullable().optional(), snoozedUntil: time.nullable().optional(), lastFiredAt: time });
const memberSchema = z.object({ type: z.string(), userId: id.optional(), name: text(200).nullable().optional() });
const shiftSchema = z.object({ startsAt: time, endsAt: time, user: z.object({ id, name: text(200).nullable().optional() }), rotation: named, override: z.boolean() });

export type OncallAccount = { id: string; name: string };
export type OncallAssignment = z.infer<typeof assignmentSchema>;
export type OncallMe = z.infer<typeof meSchema>;
export type OncallScheduleNow = z.infer<typeof onCallSchema>;
export type OncallAlertGroup = z.infer<typeof groupSchema>;
export type OncallAlert = z.infer<typeof alertSchema>;
export type OncallTimelineEntry = z.infer<typeof timelineSchema>;
export type OncallIncident = z.infer<typeof incidentSchema>;
export type OncallIncidentDetail = z.infer<typeof incidentDetailSchema>;
export type OncallIncidentUpdate = z.infer<typeof updateSchema>;
export type OncallResponder = z.infer<typeof responderSchema>;
export type OncallIncidentTimelineEntry = z.infer<typeof incidentTimelineSchema>;
export type OncallIncidentGroup = z.infer<typeof incidentGroupSchema>;
export type OncallShift = z.infer<typeof shiftSchema>;

function parsed<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new OncallError('ONCALL_INVALID_RESPONSE', 'Checkly returned content the app cannot read.');
  return result.data;
}
const query = (entries: [string, string | undefined][]) => { const params = new URLSearchParams(); for (const [key, value] of entries) if (value !== undefined) params.append(key, value); const out = params.toString(); return out ? `?${out}` : ''; };
const checkId = (value: string) => { if (!new RegExp(`^${UUID}$`).test(value)) throw new OncallError('ONCALL_INVALID_REQUEST', 'Unsupported Checkly request.'); return value; };

/** Typed reads and writes over one transport. Lists follow every page or fail whole. */
export class OncallClient {
  private transport: OncallTransport;
  constructor(transport: OncallTransport) { this.transport = transport; }
  private async pages<T extends z.ZodType>(path: string, filters: [string, string][], key: string, item: T, signal: AbortSignal, limit = 100): Promise<z.infer<T>[]> {
    const items: z.infer<T>[] = [];
    let next: string | undefined;
    for (let index = 0; index < ONCALL_PAGE_LIMIT; index++) {
      const answer = parsed(page(key, item), await this.transport.read(`${path}${query([...filters, ['limit', String(limit)], ['nextId', next]])}`, signal));
      items.push(...(answer[key] as z.infer<T>[]));
      next = (answer.nextId as string | null | undefined) ?? undefined;
      if (!next) return items;
    }
    throw new OncallError('ONCALL_FAILED', 'Checkly returned more pages than the app reads. Nothing of this read was used.');
  }
  async accounts(signal: AbortSignal): Promise<OncallAccount[]> {
    return parsed(z.array(accountSchema).max(200), await this.transport.read('/v1/accounts', signal)).map(account => ({ id: account.id, name: account.name?.trim() || account.id }));
  }
  async me(signal: AbortSignal) { return parsed(meSchema, await this.transport.read('/v1/on-call/me', signal)); }
  /** A page whose schedules hold too many overrides is refused with 422; the API asks for a smaller page, once. */
  async onCalls(signal: AbortSignal) {
    try { return await this.pages('/v1/on-call/schedules/on-calls', [], 'schedules', onCallSchema, signal); }
    catch (error) {
      if ((error as OncallError).status !== 422) throw error;
      return this.pages('/v1/on-call/schedules/on-calls', [], 'schedules', onCallSchema, signal, ON_CALLS_SMALLER_PAGE);
    }
  }
  openAlertGroups(signal: AbortSignal) { return this.pages('/v1/alert-groups', [['state', 'FIRING'], ['state', 'ACKNOWLEDGED']], 'groups', groupSchema, signal); }
  /** The alert groups whose title is `title` and that last fired since `from`, newest first, at most `limit` (ONCALL-INV-13).
   * The provider's search matches a part of the title, so the answer is filtered on the whole title. */
  async alertHistory(title: string, from: string, signal: AbortSignal, limit = 300): Promise<OncallAlertGroup[]> {
    const search = title.trim().slice(0, ONCALL_SEARCH_LIMIT).replace(/[\x00-\x1f\x7f]/g, ' ').trim(), groups: OncallAlertGroup[] = [];
    if (!search) return groups;
    let next: string | undefined;
    for (let index = 0; index * 100 < limit; index++) {
      const answer = parsed(page('groups', groupSchema), await this.transport.read(`/v1/alert-groups${query([['search', search], ['from', from], ['limit', '100'], ['nextId', next]])}`, signal));
      groups.push(...(answer.groups as OncallAlertGroup[]).filter(group => group.title === title));
      next = (answer.nextId as string | null | undefined) ?? undefined;
      if (!next) break;
    }
    return groups.slice(0, limit);
  }
  async alertGroup(groupId: string, signal: AbortSignal) { return parsed(groupSchema, await this.transport.read(`/v1/alert-groups/${checkId(groupId)}`, signal)); }
  async alerts(groupId: string, signal: AbortSignal) { return parsed(page('alerts', alertSchema), await this.transport.read(`/v1/alert-groups/${checkId(groupId)}/alerts?limit=100`, signal)).alerts as OncallAlert[]; }
  async timeline(groupId: string, signal: AbortSignal) { return parsed(page('entries', timelineSchema), await this.transport.read(`/v1/alert-groups/${checkId(groupId)}/timeline?limit=100`, signal)).entries as OncallTimelineEntry[]; }
  openIncidents(signal: AbortSignal) { return this.pages('/v1/response-incidents', [['state', 'open']], 'incidents', incidentSchema, signal); }
  async incident(incidentId: string, signal: AbortSignal) { return parsed(incidentDetailSchema, await this.transport.read(`/v1/response-incidents/${checkId(incidentId)}`, signal)); }
  async incidentUpdates(incidentId: string, signal: AbortSignal) { return parsed(page('updates', updateSchema), await this.transport.read(`/v1/response-incidents/${checkId(incidentId)}/updates?limit=100`, signal)).updates as OncallIncidentUpdate[]; }
  async responders(incidentId: string, signal: AbortSignal) { return parsed(z.object({ responders: z.array(responderSchema).max(100) }), await this.transport.read(`/v1/response-incidents/${checkId(incidentId)}/responders`, signal)).responders; }
  async incidentTimeline(incidentId: string, signal: AbortSignal) { return parsed(page('entries', incidentTimelineSchema), await this.transport.read(`/v1/response-incidents/${checkId(incidentId)}/timeline?limit=100`, signal)).entries as OncallIncidentTimelineEntry[]; }
  incidentAlertGroups(incidentId: string, signal: AbortSignal) { return this.pages(`/v1/response-incidents/${checkId(incidentId)}/alert-groups`, [], 'alertGroups', incidentGroupSchema, signal); }
  /** Names of the account's members by user id; invites have no user and are left out. */
  async members(signal: AbortSignal): Promise<Record<string, string>> {
    const members = await this.pages('/v1/accounts/me/members', [['type', 'member']], 'members', memberSchema, signal);
    return Object.fromEntries(members.flatMap(member => member.type === 'member' && member.userId && member.name?.trim() ? [[member.userId.toLowerCase(), member.name.trim()]] : []));
  }
  async shifts(scheduleId: string, from: string, until: string, signal: AbortSignal) {
    return parsed(z.object({ shifts: z.array(shiftSchema).max(2000) }), await this.transport.read(`/v1/on-call/schedules/${checkId(scheduleId)}/shifts${query([['from', from], ['until', until]])}`, signal)).shifts;
  }
  private async act(groupId: string, write: OncallWrite, body: Record<string, unknown> | undefined, signal: AbortSignal) {
    const answer = await this.transport.write(`/v1/alert-groups/${checkId(groupId)}/${write}`, body, signal);
    const result = groupSchema.safeParse(answer);
    if (!result.success) throw new OncallError('ONCALL_OUTCOME_UNKNOWN', ONCALL_SENTENCES.outcomeUnknown, { outcomeUnknown: true });
    return result.data;
  }
  acknowledge(groupId: string, signal: AbortSignal) { return this.act(groupId, 'acknowledge', undefined, signal); }
  resolve(groupId: string, signal: AbortSignal) { return this.act(groupId, 'resolve', undefined, signal); }
  endSnooze(groupId: string, signal: AbortSignal) { return this.act(groupId, 'end-snooze', undefined, signal); }
  snooze(groupId: string, until: string, signal: AbortSignal) { return this.act(groupId, 'snooze', { until }, signal); }
  escalate(groupId: string, stepRunCount: number, escalationVersion: string, signal: AbortSignal) { return this.act(groupId, 'escalate', { stepRunCount, escalationVersion }, signal); }
  /** ONCALL-WRITE-06: one request, never retried; every request declares another incident. */
  async declareIncident(name: string, severity: IncidentSeverity, signal: AbortSignal) {
    const result = incidentDetailSchema.safeParse(await this.transport.write('/v1/response-incidents', { name, severity }, signal));
    if (!result.success) throw unknownOutcome('declare');
    return result.data;
  }
}
