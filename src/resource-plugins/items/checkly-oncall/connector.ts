import type { JsonObject, JsonValue, ResourceAction, ResourceChoices, ResourceOptimism, ResourcePluginConnector, ResourceRecord, ResourceSnapshot, SkillContext } from '../../types.ts';
import type { IncidentSeverity, OncallAlertGroup, OncallClient } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { INCIDENT_SEVERITIES, incidentName } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { readAfterWrite } from '../../write-result.ts';
import { ACTIONS } from './definition.ts';
import { alertLabel, alertSnapshot, askingMemory, asksMe, incidentLabel, incidentSnapshot, isOpen, isSnoozed, shiftAttention, shiftCues, shiftLabel, sourceName, words } from './labels.ts';
import { OncallReads, whoIsMe } from './reads.ts';
import { HISTORY_DAYS, historyDays, pullRequestOf, setLine } from './investigation.ts';
import type { InvestigationRecord } from './investigation.ts';
import { ALERT_SETS, investigationOf, openStorage } from './investigation-store.ts';
import type { OncallLists } from './reads.ts';
import { advanceSets, askingSets, carriedSetOf, emptySets } from './alert-sets.ts';
import type { SetsMemory } from './alert-sets.ts';
import type { PluginStorage } from '../../../../packages/plugin-sdk/host.ts';

export interface OncallServices {
  client(connectionId: string, signal: AbortSignal): Promise<OncallClient>;
  /** The enabled connections of the provider, the default first, with the account name they were connected under. */
  connections(): readonly { id: string; label?: string; account: string }[];
  /** This package's settings (Settings → Items). */
  settings(): JsonObject;
  /** The alert groups of a connection that got no card because of the limit (ONCALL-NEEDS-04). */
  overLimit?(connectionId: string): readonly string[];
  /** The investigation of an alert group, for the note of ONCALL-NEEDS-01; the open workspace's by default. */
  investigation?(connectionId: string, groupId: string): InvestigationRecord | undefined;
  /** Where the alert sets are kept (ONCALL-GROUP-01); the open workspace's storage by default. */
  storage?(): PluginStorage | undefined;
  /** A minute read advanced the alert sets of a connection, so their cards may need to read again. */
  setsAdvanced?(connectionId: string): void;
  now?: () => number;
}
export const SHIFT_DAYS = 30;
const DAY_MS = 86_400_000;
export const SNOOZE_CHOICES = [{ id: '30m', label: '30 minutes' }, { id: '1h', label: '1 hour' }, { id: '4h', label: '4 hours' }, { id: 'tomorrow', label: 'Tomorrow 09:00' }] as const;
/** The absolute end of a snooze, computed when the person confirms it (ONCALL-WRITE-03). */
export function snoozeUntil(choice: string, now: number) {
  const minutes = { '30m': 30, '1h': 60, '4h': 240 }[choice];
  if (minutes) return new Date(now + minutes * 60_000).toISOString();
  if (choice !== 'tomorrow') throw new Error('Choose how long to snooze this alert.');
  const today = new Date(now);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 9, 0, 0, 0).toISOString();
}
export const alertsOnMap = (settings: JsonObject) => ['paging', 'all', 'none'].includes(String(settings.alertsOnMap)) ? String(settings.alertsOnMap) : 'paging';
export const incidentsOnMap = (settings: JsonObject) => settings.incidentsOnMap === 'none' ? 'none' : 'open';

const connection = (resource: ResourceRecord) => {
  if (!resource.connectionId) throw Object.assign(new Error('Connect Checkly in Settings to load this item.'), { code: 'PROVIDER_DISCONNECTED' });
  return resource.connectionId;
};
const groupOf = (snapshot: ResourceSnapshot | undefined) => snapshot?.detail?.group as unknown as OncallAlertGroup | undefined;
const incidentOfGroup = (lists: OncallLists | undefined, groupId: string) => {
  const incident = lists?.incidents.find(entry => lists.incidentGroups[entry.id]?.includes(groupId));
  return incident && { id: incident.id, number: incident.number, name: incident.name };
};
const CONTEXT_LIMIT = 32_000;
/** What an agent reads of an item (ONCALL-AGENT-01): the card's facts as plain lines, bounded. */
const context = (resource: ResourceRecord, title: string, lines: (string | false | null | undefined)[]): SkillContext => {
  const content = lines.filter(Boolean).join('\n');
  return { resourceId: resource.id, title, content: content.length > CONTEXT_LIMIT ? `${content.slice(0, CONTEXT_LIMIT - 60)}\n[Context excerpt ends here; open the item for the rest.]` : content };
};
/** The alert sets of a connection after its minute read `lists`, advanced once per read and kept (ONCALL-GROUP-01). Undefined
 * when they cannot be kept or read: then each alert asks for itself (ONCALL-GROUP-04). */
export function setsAfter(storage: PluginStorage | undefined, connectionId: string, lists: OncallLists, now: number, advanced?: () => void): SetsMemory | undefined {
  if (!storage || lists.featureOff) return undefined;
  try {
    const saved: SetsMemory = { ...emptySets(), ...storage.get(ALERT_SETS, connectionId)?.value as unknown as SetsMemory | undefined };
    if (lists.readAt <= saved.readAt) return saved;
    const onCall = Boolean(lists.me?.onCall), incidentsOf = new Map<string, string[]>();
    for (const [incidentId, groupIds] of Object.entries(lists.incidentGroups)) for (const groupId of groupIds) incidentsOf.set(groupId, [...incidentsOf.get(groupId) ?? [], incidentId]);
    const next = advanceSets(saved, { at: lists.readAt, complete: !lists.paused?.some(entry => entry.list === 'groups'), openIncidents: lists.incidents.map(entry => entry.id),
      alerts: lists.groups.map(group => ({ groupId: group.id, priority: group.priority ?? null, firedAt: group.firedAt, title: group.title, source: sourceName(group), state: group.state, acknowledgedAt: group.acknowledgedAt,
        snoozedUntil: group.snoozedUntil, asking: asksMe(group, onCall, now), incidentIds: incidentsOf.get(group.id) ?? [] })) });
    storage.put(ALERT_SETS, connectionId, next as unknown as JsonValue);
    advanced?.();
    return next;
  } catch { return undefined; }
}
const sameStrings = (a: unknown, b: readonly string[]) => Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);

/** What each write does to the group, for the expected state shown at once (ONCALL-WRITE-02). Escalate shows nothing. */
function expected(group: OncallAlertGroup, value: string, input: JsonObject, now: number): OncallAlertGroup | undefined {
  const stamp = new Date(now).toISOString();
  if (value === 'acknowledge') return { ...group, state: 'ACKNOWLEDGED', acknowledgedAt: stamp };
  if (value === 'snooze') return { ...group, snoozedUntil: snoozeUntil(String(input.snoozeFor ?? ''), now) };
  if (value === 'end-snooze') return { ...group, snoozedUntil: null };
  if (value === 'resolve') return { ...group, state: 'RESOLVED', resolvedAt: stamp, snoozedUntil: null };
  return undefined;
}
const PENDING: Record<string, { pending: string; subject: string; landed(group: OncallAlertGroup, now: number): boolean }> = {
  acknowledge: { pending: 'Acknowledged', subject: 'Acknowledging the alert', landed: group => group.state !== 'FIRING' },
  snooze: { pending: 'Snoozed', subject: 'Snoozing the alert', landed: (group, now) => isSnoozed(group, now) || group.state === 'RESOLVED' },
  'end-snooze': { pending: 'Snooze ended', subject: 'Ending the snooze', landed: (group, now) => !isSnoozed(group, now) },
  resolve: { pending: 'Resolved', subject: 'Resolving the alert', landed: group => group.state === 'RESOLVED' },
};

const SEVERITY_LABELS: Record<IncidentSeverity, string> = { CRITICAL: 'Critical', MAJOR: 'Major', MEDIUM: 'Medium', MINOR: 'Minor' };
/** ONCALL-WRITE-06: the severities, each asking for the incident's name before it is declared. They need no read. */
const declareChoices = (resourceId: string): ResourceChoices => ({ current: '', context: { sourceResourceId: resourceId }, options: INCIDENT_SEVERITIES.map(severity => ({ id: severity, label: SEVERITY_LABELS[severity], confirm: {
  prompt: `Declare a ${SEVERITY_LABELS[severity].toLowerCase()} incident?`, note: 'It is recorded under your name. Checkly may open a Slack channel and tell people, as your account is set up.',
  action: 'Declare incident', back: 'Don’t declare', text: { field: 'name', label: 'Name', maxLength: 255, required: true } } })) });

/** The actions offered for the group's state (ONCALL-WRITE-01). */
export function offeredActions(group: OncallAlertGroup, now: number) {
  const firing = group.state === 'FIRING' && !isSnoozed(group, now), open = isOpen(group), snoozed = isSnoozed(group, now);
  return { acknowledge: firing, snooze: open && !snoozed, 'end-snooze': snoozed, escalate: firing, resolve: open };
}

/** The connectors of the three types, over one shared read per connection. */
export function oncallConnectors(services: OncallServices) {
  const now = services.now ?? Date.now, reads = new OncallReads((id, signal) => services.client(id, signal), now);
  const groupRead = async (resource: ResourceRecord, signal: AbortSignal) => {
    const id = connection(resource), groupId = String(resource.data.groupId).toLowerCase();
    if (!reads.followsShift(id)) return { lists: undefined, group: await (await services.client(id, signal)).alertGroup(groupId, signal) };
    const lists = await reads.lists(id, signal);
    if (lists.featureOff) throw Object.assign(new Error(lists.featureOff), { code: 'ONCALL_FEATURE_OFF' });
    const group = lists.groups.find(entry => entry.id === groupId) ?? await (await services.client(id, signal)).alertGroup(groupId, signal);
    return { lists, group };
  };
  const storage = services.storage ?? openStorage;
  /** A card read with the connection's lists raises nothing while an On-call item carries its set; read alone, it asks for itself. */
  const shown = (group: OncallAlertGroup, lists: OncallLists | undefined, resource: ResourceRecord) => {
    const id = resource.connectionId, sets = lists && id ? setsAfter(storage(), id, lists, now(), () => services.setsAdvanced?.(id)) : undefined, carried = sets && carriedSetOf(sets, group.id);
    return alertSnapshot(group, { onCall: lists ? Boolean(lists.me?.onCall) : undefined, incident: incidentOfGroup(lists, group.id), now: now(), memory: askingMemory(resource.data),
      pullRequest: Boolean(resource.connectionId && pullRequestOf((services.investigation ?? investigationOf)(resource.connectionId, group.id))), ...(carried ? { carried } : {}) });
  };

  const shift: ResourcePluginConnector = {
    pollIntervalMs: 60_000,
    async creationOptions(field) {
      if (field !== 'connection') throw new Error('Options are unavailable for this field');
      const connections = services.connections();
      if (!connections.length) throw new Error('Connect Checkly in Settings → Connections first.');
      return { options: connections.map(entry => entry.id), default: connections[0].id, labels: Object.fromEntries(connections.map(entry => [entry.id, entry.label ?? entry.account])) };
    },
    async load(resource, signal): Promise<ResourceSnapshot> {
      const id = connection(resource), lists = await reads.readForShift(id, signal), at = now();
      const account = services.connections().find(entry => entry.id === id), title = `On-call · ${account?.label ?? account?.account ?? 'Checkly'}`;
      if (lists.featureOff) return { title, label: lists.featureOff, activity: 'idle', attention: 'none', connection: 'connected', observedAt: new Date(at).toISOString(), indicators: [], attentionReason: null, detail: { featureOff: lists.featureOff } };
      const userId = whoIsMe(lists.me, lists.onCalls) ?? (typeof resource.data.userId === 'string' ? resource.data.userId : undefined);
      const seen = lists.me?.onCall ? [...new Set([...(Array.isArray(resource.data.scheduleIds) ? resource.data.scheduleIds.map(String) : []), ...lists.me.currentAssignments.map(entry => entry.schedule.id)])].sort().slice(0, 20) : undefined;
      const nextShiftAt = reads.nextShift(id) ?? (typeof resource.data.nextShiftAt === 'string' ? resource.data.nextShiftAt : undefined);
      const facts = { ...lists, nextShiftAt, alertsOnMap: alertsOnMap(services.settings()) };
      const savedPeriods = resource.data.askingPeriods && typeof resource.data.askingPeriods === 'object' && !Array.isArray(resource.data.askingPeriods) ? resource.data.askingPeriods as Record<string, string> : {};
      const sets = setsAfter(storage(), id, lists, at, () => services.setsAdvanced?.(id)), asks = sets ? askingSets(sets) : [];
      const savedRings = resource.data.askingSets && typeof resource.data.askingSets === 'object' && !Array.isArray(resource.data.askingSets) ? resource.data.askingSets as Record<string, string> : {};
      const investigation = services.investigation ?? investigationOf, pullRequest = asks.some(ask => sets!.sets.find(set => set.id === ask.setId)?.members.some(groupId => pullRequestOf(investigation(id, groupId))));
      const { periods, event, rings, ...attention } = shiftAttention(facts, at, { periods: savedPeriods, rings: savedRings, ...(typeof resource.data.askingEvent === 'string' ? { event: resource.data.askingEvent } : {}) },
        services.overLimit?.(id), asks, pullRequest);
      const patch: JsonObject = {
        ...(JSON.stringify(periods) !== JSON.stringify(savedPeriods) ? { askingPeriods: periods } : {}),
        ...(JSON.stringify(rings) !== JSON.stringify(savedRings) ? { askingSets: rings } : {}),
        ...(event && event !== resource.data.askingEvent ? { askingEvent: event } : {}),
        ...(userId && userId !== resource.data.userId ? { userId } : {}),
        ...(seen && !sameStrings(resource.data.scheduleIds, seen) ? { scheduleIds: seen } : {}),
        ...(nextShiftAt && nextShiftAt !== resource.data.nextShiftAt ? { nextShiftAt } : {}),
      };
      const lines = asks.map(ask => {
        const set = sets!.sets.find(entry => entry.id === ask.setId)!, incident = set.incidentId ? lists.incidents.find(entry => entry.id === set.incidentId) : undefined;
        return { ...ask, ...setLine(set, set.members.map(groupId => investigation(id, groupId))), ...(incident ? { incident: { number: incident.number, name: incident.name } } : {}) };
      });
      return {
        title, label: shiftLabel(facts, at), activity: 'idle', attention: 'none', connection: 'connected', observedAt: new Date(at).toISOString(),
        indicators: shiftCues(facts, at), ...(lists.me?.onCall ? { cardFill: 'info' as const } : {}), ...attention,
        ...(Object.keys(patch).length ? { dataPatch: patch } : {}),
        detail: { lists: lists as unknown as JsonObject, userKnown: Boolean(userId), ...(nextShiftAt ? { nextShiftAt } : {}), ...(lines.length ? { askingSets: lines as unknown as JsonValue } : {}) },
      };
    },
    async getContext(resource, signal) {
      const snapshot = await shift.load(resource, signal), lists = snapshot.detail?.lists as unknown as OncallLists | undefined, at = now();
      return context(resource, snapshot.title ?? resource.title, [`Checkly On-call · ${snapshot.label}`,
        ...(lists?.groups ?? []).map(group => `Alert ${group.priority ?? ''} ${group.title}: ${alertLabel(group, at)}`.replace('  ', ' ')),
        ...(lists?.incidents ?? []).map(entry => `Incident INC-${entry.number} ${entry.name}: ${incidentLabel(entry, at)}`),
        ...(lists?.onCalls ?? []).map(entry => `${entry.schedule.name}: ${entry.onCall.map(person => person.user.name ?? 'someone').join(', ') || 'nobody on call'}`)]);
    },
    actions: () => [{ id: ACTIONS.shiftNext, label: 'My next shifts', readOnly: true, description: 'My shifts of the next 30 days, read when the On-call view opens.' },
      { id: ACTIONS.declareOptions, label: 'Incident severities', readOnly: true, savedChoices: (_snapshot, resource) => declareChoices(resource.id) },
      { id: ACTIONS.declare, label: 'Declare incident', readOnly: false, updatesSnapshot: true, humanOnly: true, description: 'Declare an incident in Checkly On-call. Only a person may do this, from the app.' }],
    async execute(resource, actionId, signal, input = {}) {
      if (actionId === ACTIONS.declareOptions) return declareChoices(resource.id) as unknown as JsonValue;
      if (actionId === ACTIONS.declare) {
        const id = connection(resource), severity = String(input.value ?? '') as IncidentSeverity, name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
        if (!INCIDENT_SEVERITIES.includes(severity) || input.sourceResourceId !== resource.id) throw new Error('This action belongs to another item. Reopen its menu.');
        if (!name) throw new Error('Name the incident before you declare it.');
        if (!incidentName(name)) throw new Error('The incident name must be at most 255 characters, without control characters.');
        try { await (await services.client(id, signal)).declareIncident(name, severity, signal); }
        finally { reads.forget(id); }
        return readAfterWrite(() => shift.load(resource, signal), signal, 'Checkly declared the incident, but reading the On-call item was cut off. Look at the incidents before you declare it again.', 'Checkly');
      }
      if (actionId !== ACTIONS.shiftNext) throw new Error('This action is not available for On-call items.');
      const id = connection(resource), userId = typeof resource.data.userId === 'string' ? resource.data.userId : undefined;
      if (!userId) { reads.rememberNextShift(id, undefined); return { known: false, shifts: [] }; }
      const client = await services.client(id, signal), from = new Date(now()), until = new Date(now() + SHIFT_DAYS * DAY_MS), names = new Map((reads.peek(id)?.onCalls ?? []).map(entry => [entry.schedule.id, entry.schedule.name]));
      const scheduleIds = Array.isArray(resource.data.scheduleIds) ? resource.data.scheduleIds.map(String) : [];
      const shifts = (await Promise.all(scheduleIds.map(async scheduleId => (await client.shifts(scheduleId, from.toISOString(), until.toISOString(), signal))
        .filter(entry => entry.user.id === userId).map(entry => ({ startsAt: entry.startsAt, endsAt: entry.endsAt, schedule: names.get(scheduleId) ?? 'Schedule', rotation: entry.rotation.name, override: entry.override })))))
        .flat().sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
      reads.rememberNextShift(id, shifts.find(entry => Date.parse(entry.startsAt) > now())?.startsAt);
      return { known: true, shifts } as unknown as JsonValue;
    },
  };

  const write = (id: string, label: string): ResourceAction => ({
    id, label, readOnly: false, updatesSnapshot: true, humanOnly: true,
    description: `${label} in Checkly On-call. Only a person may do this, from the app.`,
    optimistic(snapshot, input): ResourceOptimism | undefined {
      const group = groupOf(snapshot), value = String(input.value ?? ''), at = now();
      if (!group || !PENDING[value]) return undefined;
      const next = expected(group, value, input, at);
      if (!next) return undefined;
      const detail = snapshot.detail ?? {}, incident = detail.incident as { id: string; number: number; name: string } | undefined;
      return { snapshot: alertSnapshot(next, { onCall: typeof detail.onCall === 'boolean' ? detail.onCall : undefined, ...(incident ? { incident } : {}), now: at }), pending: PENDING[value].pending, subject: PENDING[value].subject,
        landed: read => { const after = groupOf(read); return after ? PENDING[value].landed(after, now()) : undefined; } };
    },
  });
  /** ONCALL-WRITE-03: the counters of the escalation as the person saw it; they travel with the choice. */
  const countersOf = (group: OncallAlertGroup): JsonObject | undefined =>
    typeof group.escalationStepRunCount === 'number' && group.escalationVersion ? { stepRunCount: group.escalationStepRunCount, escalationVersion: group.escalationVersion } : undefined;
  const escalationCounters = async (resource: ResourceRecord, signal: AbortSignal): Promise<JsonObject> =>
    countersOf(await (await services.client(connection(resource), signal)).alertGroup(String(resource.data.groupId).toLowerCase(), signal)) ?? {};
  type AlertChoice = 'acknowledge' | 'snooze' | 'end-snooze' | 'escalate' | 'resolve';
  const RESPOND: readonly AlertChoice[] = ['acknowledge', 'snooze', 'end-snooze'], CLOSE: readonly AlertChoice[] = ['escalate', 'resolve'];
  const needsCounters = (group: OncallAlertGroup, values: readonly AlertChoice[]) => values.includes('escalate') && offeredActions(group, now()).escalate;
  const alertChoices = (resourceId: string, group: OncallAlertGroup, values: readonly AlertChoice[], counters: JsonObject): ResourceChoices => {
    const offered = offeredActions(group, now());
    const options: ResourceChoices['options'] = values.filter(value => offered[value]).map(value => {
      if (value === 'acknowledge') return { id: value, label: 'Acknowledge' };
      if (value === 'end-snooze') return { id: value, label: 'End snooze' };
      if (value === 'snooze') return { id: value, label: 'Snooze…', confirm: { prompt: 'Snooze this alert?', action: 'Snooze', back: 'Don’t snooze', note: 'It stops asking until the snooze ends.', pick: { field: 'snoozeFor', label: 'Snooze for', options: SNOOZE_CHOICES.map(choice => ({ id: choice.id, label: choice.label })) } } };
      if (value === 'escalate') return { id: value, label: 'Escalate now…', confirm: { prompt: 'Page the next step now?', action: 'Escalate now', back: 'Don’t page' } };
      return { id: value, label: 'Resolve…', confirm: { prompt: 'Resolve this alert group? It closes every alert still firing in it.', action: 'Resolve', back: 'Keep open' } };
    });
    return { current: '', context: { sourceResourceId: resourceId, ...counters }, options: options.length ? options : [{ id: 'none', label: group.state === 'RESOLVED' ? 'This alert is resolved' : 'Nothing to do right now', disabled: true }] };
  };
  const choices = async (resource: ResourceRecord, signal: AbortSignal, values: readonly AlertChoice[]): Promise<ResourceChoices> => {
    const { group } = await groupRead(resource, signal);
    const counters = needsCounters(group, values) ? countersOf(group) ?? await escalationCounters(resource, signal) : {};
    return alertChoices(resource.id, group, values, counters);
  };
  /** The menu from the saved read (ACTION-BEST-EFFORT); a saved read without the counters Escalate needs asks for them once. */
  const savedChoices = (values: readonly AlertChoice[]) => (snapshot: ResourceSnapshot, resource: ResourceRecord) => {
    const group = groupOf(snapshot);
    if (!group) return undefined;
    if (!needsCounters(group, values)) return alertChoices(resource.id, group, values, {});
    const counters = countersOf(group);
    return counters && alertChoices(resource.id, group, values, counters);
  };

  const alert: ResourcePluginConnector = {
    pollIntervalMs: 60_000,
    async load(resource, signal) { const { lists, group } = await groupRead(resource, signal); return shown(group, lists, resource); },
    async getContext(resource, signal) {
      const { group } = await groupRead(resource, signal), client = await services.client(connection(resource), signal), [alerts, timeline] = await Promise.all([client.alerts(group.id, signal), client.timeline(group.id, signal)]), at = now();
      return context(resource, group.title, [`Checkly On-call alert group · ${alertLabel(group, at)}`, group.priority && `Priority ${group.priority}`, `Fired ${group.firingCount} times`,
        ...alerts.map(entry => `Alert (${words(entry.state)}): ${entry.title}${entry.description ? ` — ${entry.description}` : ''}`),
        ...timeline.map(entry => `${entry.occurredAt} ${words(entry.kind)}`)]);
    },
    actions: () => [
      { id: ACTIONS.alertDetail, label: 'Alert details', readOnly: true, description: 'The alerts of the group, its timeline, its escalation counters and the names of the people in it.' },
      { id: ACTIONS.alertHistory, label: 'Alert history', readOnly: true, description: 'How many alert groups of this title fired on each of the last 30 days, the oldest first.' },
      { id: ACTIONS.respondOptions, label: 'Alert responses', readOnly: true, savedChoices: savedChoices(RESPOND) },
      { id: ACTIONS.closeOptions, label: 'Escalate or resolve', readOnly: true, savedChoices: savedChoices(CLOSE) },
      write(ACTIONS.respond, 'Acknowledge, snooze or end the snooze'),
      write(ACTIONS.close, 'Escalate or resolve'),
    ],
    async execute(resource, actionId, signal, input = {}) {
      const id = connection(resource), groupId = String(resource.data.groupId).toLowerCase();
      if (actionId === ACTIONS.respondOptions) return await choices(resource, signal, RESPOND) as unknown as JsonValue;
      if (actionId === ACTIONS.closeOptions) return await choices(resource, signal, CLOSE) as unknown as JsonValue;
      const client = await services.client(id, signal);
      if (actionId === ACTIONS.alertHistory) {
        const group = reads.peek(id)?.groups.find(entry => entry.id === groupId) ?? await client.alertGroup(groupId, signal), at = now();
        return { days: historyDays(await client.alertHistory(group.title, new Date(at - HISTORY_DAYS * DAY_MS).toISOString(), signal), at) };
      }
      if (actionId === ACTIONS.alertDetail) {
        // ONCALL-GROUP-06: another alert group of the same connection may be read through this card, for a set's samples.
        const other = typeof input.groupId === 'string' && /^[0-9a-f-]{36}$/i.test(input.groupId) ? input.groupId.toLowerCase() : groupId, withMembers = input.members !== false;
        const [group, alerts, timeline, members] = await Promise.all([client.alertGroup(other, signal), client.alerts(other, signal), client.timeline(other, signal), withMembers ? client.members(signal) : Promise.resolve(undefined)]);
        if (!withMembers) return { group, alerts, timeline } as unknown as JsonValue;
        return { group, alerts, timeline, members } as unknown as JsonValue;
      }
      const value = String(input.value ?? '');
      const allowed = actionId === ACTIONS.respond ? ['acknowledge', 'snooze', 'end-snooze'] : actionId === ACTIONS.close ? ['escalate', 'resolve'] : [];
      if (!allowed.includes(value) || input.sourceResourceId !== resource.id) throw new Error('This alert action belongs to another item. Reopen its menu.');
      try {
        let group: OncallAlertGroup;
        if (value === 'acknowledge') group = await client.acknowledge(groupId, signal);
        else if (value === 'snooze') group = await client.snooze(groupId, snoozeUntil(String(input.snoozeFor ?? ''), now()), signal);
        else if (value === 'end-snooze') group = await client.endSnooze(groupId, signal);
        else if (value === 'resolve') group = await client.resolve(groupId, signal);
        else {
          const stepRunCount = input.stepRunCount, version = input.escalationVersion;
          if (typeof stepRunCount !== 'number' || !Number.isInteger(stepRunCount) || typeof version !== 'string' || !version) throw new Error('The escalation of this alert could not be read when the confirm opened. Nothing was sent.');
          group = await client.escalate(groupId, stepRunCount, version, signal);
        }
        reads.putGroup(id, group);
        return { snapshot: shown(group, reads.peek(id), resource) } as unknown as JsonValue;
      } catch (error) {
        reads.forget(id);
        throw error;
      }
    },
  };

  const incident: ResourcePluginConnector = {
    pollIntervalMs: 60_000,
    async load(resource, signal) {
      const id = connection(resource), incidentId = String(resource.data.incidentId).toLowerCase();
      if (!reads.followsShift(id)) return incidentSnapshot(await (await services.client(id, signal)).incident(incidentId, signal), now());
      const lists = await reads.lists(id, signal);
      if (lists.featureOff) throw Object.assign(new Error(lists.featureOff), { code: 'ONCALL_FEATURE_OFF' });
      return incidentSnapshot(lists.incidents.find(entry => entry.id === incidentId) ?? await (await services.client(id, signal)).incident(incidentId, signal), now());
    },
    async getContext(resource, signal) {
      const client = await services.client(connection(resource), signal), incidentId = String(resource.data.incidentId).toLowerCase();
      const [detail, updates] = await Promise.all([client.incident(incidentId, signal), client.incidentUpdates(incidentId, signal)]), at = now();
      return context(resource, `INC-${detail.number} ${detail.name}`, [`Checkly On-call incident · ${incidentLabel(detail, at)}`,
        ...updates.map(update => `${update.createdAt} ${words(update.status)}: ${update.message ?? ''}`)]);
    },
    actions: () => [{ id: ACTIONS.incidentDetail, label: 'Incident details', readOnly: true, description: 'Updates, responders, timeline, alert groups, and the Slack channel and status page incident when present.' }],
    async execute(resource, actionId, signal) {
      if (actionId !== ACTIONS.incidentDetail) throw new Error('This action is not available for incidents.');
      const client = await services.client(connection(resource), signal), incidentId = String(resource.data.incidentId).toLowerCase();
      const [detail, updates, responders, timeline, groups, members] = await Promise.all([client.incident(incidentId, signal), client.incidentUpdates(incidentId, signal), client.responders(incidentId, signal), client.incidentTimeline(incidentId, signal), client.incidentAlertGroups(incidentId, signal), client.members(signal)]);
      return { detail, updates, responders, timeline, groups, members } as unknown as JsonValue;
    },
  };
  /** Every read notes the account of the item's connection, which its web page is in (ONCALL-LINK-01). */
  const inAccount = (connector: ResourcePluginConnector): ResourcePluginConnector => ({ ...connector, async load(resource, signal) {
    const snapshot = await connector.load(resource, signal), accountId = services.connections().find(entry => entry.id === resource.connectionId)?.account;
    return accountId && accountId !== resource.data.accountId ? { ...snapshot, dataPatch: { ...snapshot.dataPatch, accountId } } : snapshot;
  } });
  return { shift: inAccount(shift), alert: inAccount(alert), incident: inAccount(incident), reads };
}
