/** Made-up answers in the shape the provider's API description documents: account "Acme", two people,
 * two schedules, three open alert groups and one open incident. No real account, person or id. */
import { OncallClient, oncallTransport } from '../../packages/provider-runtime/checkly-oncall.ts';
import { ProviderConnections } from '../../packages/provider-runtime/connections.ts';
import { ResourcePluginHost } from '../../src/resource-plugins/host.ts';
import type { ResourcePluginRegistry } from '../../src/resource-plugins/registry.ts';
import type { JsonObject } from '../../src/resource-plugins/types.ts';
import { oncallConnectors } from '../../src/resource-plugins/items/checkly-oncall/connector.ts';
import { ALERT_TYPE, INCIDENT_TYPE, SHIFT_TYPE } from '../../src/resource-plugins/items/checkly-oncall/definition.ts';

export const ONCALL_KEY = 'fixture-oncall-user-key-0001';
export const ACME = 'a0000000-0000-4000-8000-0000000000ac';
export const MIRA = '10000000-0000-4000-8000-000000000001';
export const JONAS = '10000000-0000-4000-8000-000000000002';
export const PRIMARY = '20000000-0000-4000-8000-000000000001';
export const DATABASE = '20000000-0000-4000-8000-000000000002';
export const WEEKEND = '20000000-0000-4000-8000-000000000003';
export const WEEKLY = '22000000-0000-4000-8000-000000000001';
export const CHECKOUT = '30000000-0000-4000-8000-000000000001';
export const DISK = '30000000-0000-4000-8000-000000000002';
export const QUEUE = '30000000-0000-4000-8000-000000000003';
export const INCIDENT = '40000000-0000-4000-8000-000000000001';
/** A second open incident, for a large incident's alert set. */
export const OUTAGE = '40000000-0000-4000-8000-000000000002';
/** The id of the `index`th alert group of a burst (1-based). */
export const burstGroup = (index: number) => `35000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const BURST_TITLES = ['Shop API p95 above 2 s', 'Payment webhook failing', 'Search API errors'] as const;

const at = (now: number, minutes: number) => new Date(now + minutes * 60_000).toISOString();
export type OncallFixtureGroup = Record<string, unknown> & { id: string; state: string; snoozedUntil: string | null; escalationStepRunCount: number; escalationVersion: string };

export function oncallData(now = Date.now()) {
  const team = { id: '21000000-0000-4000-8000-000000000001', name: 'Platform' };
  const primary = { id: PRIMARY, name: 'Platform primary', timezone: 'America/Chicago', team }, database = { id: DATABASE, name: 'Database', timezone: 'America/Chicago', team: null };
  const weekend = { id: WEEKEND, name: 'Weekend cover', timezone: 'America/Chicago', team: null };
  const rotation = { id: WEEKLY, name: 'Weekly' };
  const group = (id: string, extra: Record<string, unknown>): OncallFixtureGroup => ({
    id, state: 'FIRING', priority: null, title: '', firingCount: 1, count: 1, alertCount: 1, firedAt: at(now, -30), lastFiredAt: at(now, -30), acknowledgedAt: null, acknowledgedByUserId: null,
    resolvedAt: null, resolvedByUserId: null, resolvedBy: null, snoozedUntil: null, createdAt: at(now, -30), updatedAt: at(now, -30), alertSources: [], escalationStepRunCount: 1, escalationVersion: 'v1-fixture', ...extra,
  }) as OncallFixtureGroup;
  return {
    accounts: [{ id: ACME, name: 'Acme' }],
    members: [{ type: 'member', userId: MIRA, name: 'Mira Okafor', email: 'mira@acme.example' }, { type: 'member', userId: JONAS, name: 'Jonas Weller', email: 'jonas@acme.example' }, { type: 'invite', email: 'new@acme.example' }],
    me: { asOf: at(now, 0), onCall: true, currentAssignments: [{ schedule: primary, rotation, override: false, endsAt: at(now, 600) }] },
    onCalls: [
      { schedule: primary, asOf: at(now, 0), state: 'COVERED', nextChangeAt: at(now, 600), onCall: [{ user: { id: MIRA, name: 'Mira Okafor', email: 'mira@acme.example' }, rotation, override: false }] },
      { schedule: database, asOf: at(now, 0), state: 'GAP', nextChangeAt: null, onCall: [] },
      { schedule: weekend, asOf: at(now, 0), state: 'UNRESOLVED', nextChangeAt: null, onCall: [] },
    ],
    shifts: [{ startsAt: at(now, 7 * 1440), endsAt: at(now, 7 * 1440 + 600), user: { id: MIRA, name: 'Mira Okafor', email: 'mira@acme.example' }, rotation, override: false },
      { startsAt: at(now, 2 * 1440), endsAt: at(now, 2 * 1440 + 600), user: { id: JONAS, name: 'Jonas Weller', email: 'jonas@acme.example' }, rotation, override: false }],
    groups: [
      group(CHECKOUT, { priority: 'P1', title: 'Checkout API latency above 2 s', firingCount: 3, count: 3, alertCount: 2, firedAt: at(now, -20), lastFiredAt: at(now, -5), alertSources: [{ sourceType: 'CHECKLY', id: 'c-1', name: 'Checkout API', type: 'API' }] }),
      group(DISK, { state: 'ACKNOWLEDGED', priority: 'P3', title: 'Disk usage above 85 % on db-2', firedAt: at(now, -90), acknowledgedAt: at(now, -60), acknowledgedByUserId: JONAS, alertSources: [{ sourceType: 'WEBHOOK' }] }),
      group(QUEUE, { priority: 'P2', title: 'Queue backlog growing', firedAt: at(now, -50), snoozedUntil: at(now, 120), alertSources: [{ sourceType: 'CHECKLY', name: 'Queue worker' }, { sourceType: 'CHECKLY', name: 'Queue API' }] }),
    ],
    /** Earlier groups of the same title, resolved, for the 30 days of history (ONCALL-INV-13). */
    history: [1, 3, 3, 12, 29, 40].map((days, index) => group(`33000000-0000-4000-8000-00000000000${index + 1}`, { state: 'RESOLVED', priority: 'P1', title: 'Checkout API latency above 2 s',
      firedAt: at(now, -days * 1440), lastFiredAt: at(now, -days * 1440 + 10), resolvedAt: at(now, -days * 1440 + 20), resolvedBy: 'AUTO', alertSources: [{ sourceType: 'CHECKLY', id: 'c-1', name: 'Checkout API', type: 'API' }] })),
    alerts: { [CHECKOUT]: [
      { id: '31000000-0000-4000-8000-000000000001', groupId: CHECKOUT, state: 'FIRING', priority: 'P1', sourceSeverity: 'critical', title: 'Checkout API p95 above 2 s', description: 'The p95 latency of checkout requests is above 2 s in two locations.', url: 'https://app.acme.example/checks/c-1', labels: { location: 'north' }, sourceContext: { links: [], annotations: {}, values: {} }, firingCount: 2, firedAt: at(now, -20), lastFiredAt: at(now, -5), resolvedAt: null, resolvedBy: null },
      { id: '31000000-0000-4000-8000-000000000002', groupId: CHECKOUT, state: 'RESOLVED', priority: 'P2', sourceSeverity: 'major', title: 'Checkout API errors', description: null, url: null, labels: {}, sourceContext: { links: [], annotations: {}, values: {} }, firingCount: 1, firedAt: at(now, -20), lastFiredAt: at(now, -20), resolvedAt: at(now, -10), resolvedBy: 'AUTO' },
    ] } as Record<string, unknown[]>,
    timeline: { [CHECKOUT]: [
      { id: '32000000-0000-4000-8000-000000000001', groupId: CHECKOUT, alertId: null, kind: 'GROUP_OPENED', actorUserId: null, occurredAt: at(now, -20), details: {} },
      { id: '32000000-0000-4000-8000-000000000002', groupId: CHECKOUT, alertId: null, kind: 'ESCALATION_STEP_PAGED', actorUserId: null, occurredAt: at(now, -19), details: {} },
      { id: '32000000-0000-4000-8000-000000000003', groupId: CHECKOUT, alertId: null, kind: 'RUNBOOK_LINKED', actorUserId: JONAS, occurredAt: at(now, -15), details: {} },
    ] } as Record<string, unknown[]>,
    incidents: [{ id: INCIDENT, number: 12, name: 'Checkout degraded', severity: 'MAJOR', status: 'INVESTIGATING', startedAt: at(now, -18), resolvedAt: null, declaredBy: { id: JONAS, name: 'Jonas Weller' }, lead: { id: MIRA, name: 'Mira Okafor' }, alertGroupCount: 1 }],
    incidentDetail: { summary: 'Checkout requests are slow for some customers.', responders: [], updateCount: 1, latestUpdate: null, statusPageIncident: { id: '41000000-0000-4000-8000-000000000001', name: 'Slow checkout', status: 'INVESTIGATING', statusPage: { id: '42000000-0000-4000-8000-000000000001', name: 'Acme status' }, lastUpdate: null }, slackChannel: { channelId: 'C0FIXTURE', channelName: 'inc-12-checkout', url: 'https://acme.slack.example/archives/C0FIXTURE' } },
    updates: [{ id: '43000000-0000-4000-8000-000000000001', status: 'INVESTIGATING', message: 'Looking at the payment gateway.', createdBy: { id: MIRA, name: 'Mira Okafor' }, createdAt: at(now, -15), editedAt: null }],
    responders: [{ user: { id: MIRA, name: 'Mira Okafor' }, roles: ['LEAD'], addedAt: at(now, -18) }, { user: { id: JONAS, name: 'Jonas Weller' }, roles: ['COMMUNICATIONS'], addedAt: at(now, -17) }],
    incidentTimeline: [{ id: '44000000-0000-4000-8000-000000000001', kind: 'INCIDENT_DECLARED', actor: { id: JONAS, name: 'Jonas Weller' }, details: {}, occurredAt: at(now, -18) }],
    incidentGroups: [CHECKOUT],
    /** The alert groups of other incidents than INC-12, by incident id. */
    incidentGroupsOf: {} as Record<string, string[]>,
    /** The largest on-calls page the account's overrides allow; a larger `limit` is refused with 422, as the API describes. */
    onCallsPageLimit: 100,
  };
}
export type OncallData = ReturnType<typeof oncallData>;

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | 'network' | 'hang';
const fail = (status: number, message: string, errorCode?: string) => ({ status, body: { statusCode: status, error: 'Error', message, ...(errorCode ? { errorCode } : {}) } });

/** A fetch that answers from `data` the way the API description says, and records every request. Writes change `data`. */
export function oncallFixture(now = Date.now()) {
  const data = oncallData(now), calls: { method: string; path: string; account?: string; body?: unknown; authorized: boolean }[] = [];
  const replies = new Map<string, Reply>();
  const groupById = (id: string) => data.groups.find(group => group.id === id);
  const answer = (method: string, path: string, body: unknown): { status: number; body?: unknown; headers?: Record<string, string> } => {
    const url = new URL(path, 'https://fixture.invalid'), route = url.pathname, params = url.searchParams;
    const paged = (key: string, items: unknown[]) => {
      const limit = Number(params.get('limit') ?? 100), start = Number(params.get('nextId') ?? 0), slice = items.slice(start, start + limit);
      return { status: 200, body: { [key]: slice, length: slice.length, nextId: start + limit < items.length ? String(start + limit) : null } };
    };
    let match: RegExpExecArray | null;
    if (method === 'GET' && route === '/v1/accounts') return { status: 200, body: data.accounts };
    if (method === 'GET' && route === '/v1/accounts/me/members') return paged('members', data.members);
    if (method === 'GET' && route === '/v1/on-call/me') return { status: 200, body: data.me };
    if (method === 'GET' && route === '/v1/on-call/schedules/on-calls') {
      if (Number(params.get('limit') ?? 100) > data.onCallsPageLimit) return fail(422, 'The schedules of this page hold too many overrides to load. Request a smaller limit.');
      return paged('schedules', data.onCalls);
    }
    if (method === 'GET' && (match = /^\/v1\/on-call\/schedules\/([^/]+)\/shifts$/.exec(route))) return { status: 200, body: { from: params.get('from'), until: params.get('until'), shifts: match[1] === PRIMARY ? data.shifts : [] } };
    if (method === 'GET' && route === '/v1/alert-groups') {
      const states = params.getAll('state'), search = params.get('search')?.toLowerCase(), from = params.get('from');
      const found = [...data.groups, ...data.history].filter(group => (!states.length || states.includes(group.state)) && (!search || String(group.title).toLowerCase().includes(search)) && (!from || String(group.lastFiredAt) >= from));
      return paged('groups', search ? found.sort((a, b) => String(b.lastFiredAt).localeCompare(String(a.lastFiredAt))) : found);
    }
    if (method === 'GET' && (match = /^\/v1\/alert-groups\/([^/]+)$/.exec(route))) { const group = groupById(match[1]); return group ? { status: 200, body: group } : fail(404, 'Alert group not found'); }
    if (method === 'GET' && (match = /^\/v1\/alert-groups\/([^/]+)\/alerts$/.exec(route))) return paged('alerts', data.alerts[match[1]] ?? []);
    if (method === 'GET' && (match = /^\/v1\/alert-groups\/([^/]+)\/timeline$/.exec(route))) return paged('entries', data.timeline[match[1]] ?? []);
    if (method === 'GET' && route === '/v1/response-incidents') return paged('incidents', data.incidents.filter(incident => params.get('state') !== 'open' || incident.status !== 'RESOLVED'));
    if (method === 'GET' && (match = /^\/v1\/response-incidents\/([^/]+)(\/[a-z-]+)?$/.exec(route))) {
      const incident = data.incidents.find(entry => entry.id === match![1]);
      if (!incident) return fail(404, 'Incident not found');
      if (!match[2]) return { status: 200, body: { ...incident, ...data.incidentDetail, responders: data.responders } };
      if (match[2] === '/updates') return paged('updates', data.updates);
      if (match[2] === '/responders') return { status: 200, body: { responders: data.responders } };
      if (match[2] === '/timeline') return paged('entries', data.incidentTimeline);
      if (match[2] === '/alert-groups') return paged('alertGroups', (data.incidentGroupsOf[incident.id] ?? data.incidentGroups).flatMap(id => { const group = groupById(id); return group ? [{ alertGroupId: id, title: group.title, state: group.state, priority: group.priority, count: group.count, firedAt: group.firedAt, lastFiredAt: group.lastFiredAt, snoozedUntil: group.snoozedUntil, updatedAt: group.updatedAt, linkedAt: at(now, -18) }] : []; }));
    }
    if (method === 'POST' && route === '/v1/response-incidents') {
      const sent = body as { name: string; severity: string }, stamp = new Date().toISOString();
      const incident = { id: `40000000-0000-4000-8000-${String(900 + data.incidents.length).padStart(12, '0')}`, number: 100 + data.incidents.length, name: sent.name, severity: sent.severity, status: 'INVESTIGATING',
        startedAt: stamp, resolvedAt: null, declaredBy: { id: MIRA, name: 'Mira Okafor' }, lead: { id: MIRA, name: 'Mira Okafor' }, alertGroupCount: 0 };
      data.incidents.push(incident);
      return { status: 201, body: { ...incident, summary: null, responders: [], updateCount: 0, latestUpdate: null, statusPageIncident: null, slackChannel: null } };
    }
    if (method === 'POST' && (match = /^\/v1\/alert-groups\/([^/]+)\/([a-z-]+)$/.exec(route))) {
      const group = groupById(match[1]), action = match[2], stamp = new Date().toISOString();
      if (!group) return fail(404, 'Alert group not found');
      if (action === 'acknowledge') { if (group.state === 'RESOLVED') return fail(409, 'Alert group is resolved'); Object.assign(group, { state: 'ACKNOWLEDGED', acknowledgedAt: stamp, acknowledgedByUserId: MIRA, snoozedUntil: null, updatedAt: stamp }); }
      else if (action === 'resolve') Object.assign(group, { state: 'RESOLVED', resolvedAt: stamp, resolvedBy: 'USER', resolvedByUserId: MIRA, snoozedUntil: null, updatedAt: stamp });
      else if (action === 'snooze') { if (group.state === 'RESOLVED') return fail(409, 'Alert group is resolved'); Object.assign(group, { snoozedUntil: (body as { until: string }).until, updatedAt: stamp }); }
      else if (action === 'end-snooze') { if (!group.snoozedUntil) return fail(409, 'Alert group is not snoozed'); Object.assign(group, { snoozedUntil: null, updatedAt: stamp }); }
      else if (action === 'escalate') {
        const sent = body as { stepRunCount: number; escalationVersion: string };
        if (sent.stepRunCount !== group.escalationStepRunCount || sent.escalationVersion !== group.escalationVersion) return fail(409, 'Escalation moved on');
        group.escalationStepRunCount += 1; group.updatedAt = stamp;
      }
      return { status: 200, body: group };
    }
    return fail(404, 'Not found');
  };
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET', path = `${url.pathname}${url.search}`, headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, ...(headers.get('x-checkly-account') ? { account: headers.get('x-checkly-account')! } : {}), ...(body !== undefined ? { body } : {}), authorized: headers.get('authorization') === `Bearer ${ONCALL_KEY}` });
    const reply = replies.get(`${method} ${url.pathname}`) ?? replies.get(`${method} *`);
    if (reply === 'network') throw new TypeError('fetch failed');
    if (reply === 'hang') return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    const result = reply ?? answer(method, path, body);
    return new Response(result.body === undefined ? null : JSON.stringify(result.body), { status: result.status, headers: { 'content-type': 'application/json', ...result.headers } });
  };
  const transport = oncallTransport(ONCALL_KEY, ACME, fetcher);
  return { data, calls, fetch: fetcher, transport, client: new OncallClient(transport),
    /** The next requests to `METHOD /path` (or `METHOD *`) get this reply instead of the data's answer. */
    reply(route: string, value: Reply | undefined) { if (value === undefined) replies.delete(route); else replies.set(route, value); },
    refusal: fail,
    /** `count` alert groups that begin to fire within a minute, of three made-up checks: mostly P3, the fourth P2 and the
     * seventh P1. `incident`: all of them are linked to the open incident INC-13 "Shop outage". */
    burst(count: number, options: { incident?: boolean; from?: number } = {}) {
      const start = options.from ?? 1, fired = new Date().toISOString();
      for (let index = start; index < start + count; index++) {
        const title = BURST_TITLES[(index - 1) % BURST_TITLES.length], priority = index === 7 ? 'P1' : index === 4 ? 'P2' : 'P3';
        data.groups.push({ id: burstGroup(index), state: 'FIRING', priority, title, firingCount: 1, count: 1, alertCount: 1, firedAt: fired, lastFiredAt: fired, acknowledgedAt: null, acknowledgedByUserId: null,
          resolvedAt: null, resolvedByUserId: null, resolvedBy: null, snoozedUntil: null, createdAt: fired, updatedAt: fired, alertSources: [{ sourceType: 'CHECKLY', id: `s-${(index - 1) % 3}`, name: title.split(' ').slice(0, 2).join(' '), type: 'API' }],
          escalationStepRunCount: 1, escalationVersion: 'v1-fixture' });
      }
      if (!options.incident) return;
      if (!data.incidents.some(entry => entry.id === OUTAGE)) data.incidents.push({ ...data.incidents[0], id: OUTAGE, number: 13, name: 'Shop outage', startedAt: fired, alertGroupCount: 0 });
      data.incidentGroupsOf[OUTAGE] = [...data.incidentGroupsOf[OUTAGE] ?? [], ...Array.from({ length: count }, (_, offset) => burstGroup(start + offset))];
    },
    /** The group fires again, as the API describes it: back to FIRING with `acknowledgedAt` null again. */
    fire(groupId: string, at = new Date().toISOString()) {
      const group = groupById(groupId)!;
      Object.assign(group, { state: 'FIRING', acknowledgedAt: null, acknowledgedByUserId: null, lastFiredAt: at, firingCount: Number(group.firingCount) + 1, updatedAt: at });
    } };
}

export const ONCALL_CONNECTION = 'oncall-fixture';
/** The fixture as the workspace service's providers: one connection to "Acme", connectors over the fixture client. */
export function oncallProviders(now = Date.now(), clock: () => number = Date.now) {
  const fixture = oncallFixture(now), settings: JsonObject = {};
  const accounts = [{ id: ONCALL_CONNECTION, providerId: 'checkly-oncall', account: ACME, label: 'Acme', enabled: true, isDefault: true }];
  const connections = new ProviderConnections(() => accounts, [{ id: 'checkly-oncall', name: 'Checkly', setupHint: 'Local fixture only', accounts: async () => [{ id: ACME, label: 'Acme', active: true, available: true, credentialSource: 'Fixture' }] }]);
  let connectors: ReturnType<typeof oncallConnectors> | undefined;
  const overLimit = new Map<string, readonly string[]>();
  return { ...fixture, accounts, connections, settings, overLimit,
    get reads() { return connectors?.reads; },
    host(registry: ResourcePluginRegistry) {
      const host = new ResourcePluginHost(registry);
      connectors = oncallConnectors({ client: async connectionId => { connections.resolve('checkly-oncall', connectionId); return fixture.client; }, connections: () => connections.enabled('checkly-oncall'), settings: () => settings, overLimit: connectionId => overLimit.get(connectionId) ?? [], now: clock });
      host.register(SHIFT_TYPE, connectors.shift); host.register(ALERT_TYPE, connectors.alert); host.register(INCIDENT_TYPE, connectors.incident);
      return host;
    } };
}
