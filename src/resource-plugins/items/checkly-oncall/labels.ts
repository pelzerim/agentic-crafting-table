/** Pure words and cues of the three cards: labels with absolute times, cue choice and order, the face tint, and when an alert asks me. */
import type { JsonObject, ResourceSnapshot } from '../../types.ts';
import type { ResourceIndicator } from '../../indicators.ts';
import type { OncallAlertGroup, OncallIncident, OncallMe, OncallScheduleNow } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { priorityRank } from './alert-sets.ts';
import type { SetAsk } from './alert-sets.ts';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (value: number) => String(value).padStart(2, '0');
const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** `14:12` today, `Thu 14:12` within six days either side, `12 Dec 14:12` further away; local time, never relative. */
export function clock(iso: string | null | undefined, now: number) {
  const date = new Date(String(iso));
  if (!iso || Number.isNaN(date.getTime())) return 'at an unknown time';
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`, days = Math.round((dayStart(date) - dayStart(new Date(now))) / 86_400_000);
  if (days === 0) return time;
  return Math.abs(days) <= 6 ? `${WEEKDAYS[date.getDay()]} ${time}` : `${date.getDate()} ${MONTHS[date.getMonth()]} ${time}`;
}
/** A provider word such as `ESCALATION_STEP_PAGED` or `INVESTIGATING`, in plain words. */
export function words(value: string) {
  const text = value.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return text ? text[0].toUpperCase() + text.slice(1) : 'Unknown';
}
/** A card title the workspace takes: at most 500 characters, never blank. */
export const TITLE_LIMIT = 500;
export const cardTitle = (text: string | null | undefined, fallback: string) => (text ?? '').trim().slice(0, TITLE_LIMIT).trim() || fallback;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const time = (iso: string | null | undefined) => iso ? Date.parse(iso) : Number.NaN;

export const isOpen = (group: Pick<OncallAlertGroup, 'state'>) => group.state === 'FIRING' || group.state === 'ACKNOWLEDGED';
export const isSnoozed = (group: Pick<OncallAlertGroup, 'state' | 'snoozedUntil'>, now: number) => isOpen(group) && time(group.snoozedUntil) > now;
/** ONCALL-MAP-02: open while I am on call now. */
export const pagesMe = (group: Pick<OncallAlertGroup, 'state'>, onCall: boolean) => onCall && isOpen(group);
/** ONCALL-NEEDS-01: firing, not snoozed, and paging me. */
export const asksMe = (group: Pick<OncallAlertGroup, 'state' | 'snoozedUntil'>, onCall: boolean, now: number) => onCall && group.state === 'FIRING' && !isSnoozed(group, now);
/** What an alert card keeps of its asking (ONCALL-NEEDS-01): the period it is in, and whether it asked at the last read. */
export interface AskingMemory { askingPeriod?: string; asking?: boolean }
export const askingMemory = (data: JsonObject | undefined): AskingMemory => ({
  ...(typeof data?.askingPeriod === 'string' ? { askingPeriod: data.askingPeriod } : {}), ...(data?.asking === true ? { asking: true } : {}),
});
/** The asking period of an alert that asks now: the saved one while it kept asking, else a new one from `now`. A new period also
 * starts when the provider shows an acknowledgement or a snooze end after the saved one began, so a return to asking between
 * two reads is not lost. `memory` is what the card keeps for the next read and after a restart. */
export function askingPeriod(group: Pick<OncallAlertGroup, 'id' | 'acknowledgedAt' | 'snoozedUntil'>, asking: boolean, saved: AskingMemory, now: number): { id?: string; memory: AskingMemory } {
  if (!asking) return { memory: { ...(saved.askingPeriod ? { askingPeriod: saved.askingPeriod } : {}) } };
  const began = saved.askingPeriod ? time(saved.askingPeriod.slice(group.id.length + 1)) : Number.NaN;
  const returned = [group.acknowledgedAt, time(group.snoozedUntil) <= now ? group.snoozedUntil : undefined].some(value => time(value) > began);
  if (saved.asking && saved.askingPeriod?.startsWith(`${group.id}:`) && !Number.isNaN(began) && !returned) return { id: saved.askingPeriod, memory: { askingPeriod: saved.askingPeriod, asking: true } };
  const id = `${group.id}:${new Date(now).toISOString()}`;
  return { id, memory: { askingPeriod: id, asking: true } };
}
const memoryPatch = (saved: AskingMemory, next: AskingMemory): JsonObject | undefined =>
  saved.askingPeriod === next.askingPeriod && Boolean(saved.asking) === Boolean(next.asking) ? undefined : { askingPeriod: next.askingPeriod ?? null, asking: Boolean(next.asking) };

export function sourceName(group: Pick<OncallAlertGroup, 'alertSources'>) {
  const [first, ...rest] = group.alertSources;
  if (!first) return 'no source';
  const kind = first.type || first.sourceType, name = first.name?.trim() || (kind ? words(kind) : 'Unnamed source');
  return rest.length ? `${name} +${rest.length}` : name;
}
export function alertLabel(group: OncallAlertGroup, now: number) {
  const source = sourceName(group);
  if (group.state === 'RESOLVED') return `Resolved ${clock(group.resolvedAt, now)} · ${source}`;
  if (isSnoozed(group, now)) return `Snoozed until ${clock(group.snoozedUntil, now)} · ${source}`;
  if (group.state === 'ACKNOWLEDGED') return `Acknowledged ${clock(group.acknowledgedAt, now)} · ${source}`;
  if (group.state === 'FIRING') return `Firing since ${clock(group.firedAt, now)} · ${source}`;
  return `${words(group.state)} · ${source}`;
}
export function alertCues(group: OncallAlertGroup, incident: { number: number } | undefined, now: number): ResourceIndicator[] {
  const urgent = group.state === 'FIRING' && !isSnoozed(group, now) && (group.priority === 'P1' || group.priority === 'P2');
  const cues: ResourceIndicator[] = [];
  if (group.priority) cues.push({ id: 'priority', label: group.priority, icon: 'alert-triangle', tone: urgent ? 'red' : 'neutral', showLabel: true });
  if (incident) cues.push({ id: 'incident', label: `INC-${incident.number}`, icon: 'auto', tone: 'violet', showLabel: true });
  if (group.alertCount > 1) cues.push({ id: 'alerts', label: plural(group.alertCount, 'alert'), icon: 'auto', tone: 'neutral', showLabel: true });
  return cues.slice(0, 4);
}
export function alertFill(group: OncallAlertGroup, now: number): ResourceSnapshot['cardFill'] {
  if (!isOpen(group)) return undefined;
  return group.state === 'FIRING' && !isSnoozed(group, now) ? 'error' : 'info';
}

const askingNote = (priority: string | null | undefined, pullRequest: boolean) => pullRequest ? `${priority || 'Alert'} firing · fix PR ready` : priority ? `${priority} alert firing` : 'Alert firing';
/** An open card follows the minute's shared read; the lists are cached that long, so this costs no request (ONCALL-READ-01). */
const OPEN_READ_MS = 60_000;
/** The alert card from one group read and what the shared read says about me (ONCALL-ALERT-01, -02, NEEDS-01, -02). */
/** `onCall` undefined: not known, as without an On-call item; the alert then only keeps asking in the period it is in. */
/** `pullRequest`: its investigation opened one, which the note names (ONCALL-NEEDS-01). */
/** `carried`: the alert's set, whose entry an On-call item is recorded as carrying (ONCALL-GROUP-03); the card then raises
 * nothing, under an event of its own, so that it asks again with its period when the On-call item stops carrying it. */
export function alertSnapshot(group: OncallAlertGroup, context: { onCall: boolean | undefined; incident?: { id: string; number: number; name: string }; now: number; memory?: AskingMemory; pullRequest?: boolean;
  carried?: string }): ResourceSnapshot {
  const { now } = context, resolved = group.state === 'RESOLVED', fill = alertFill(group, now);
  const asking = context.onCall === undefined ? Boolean(context.memory?.asking) && asksMe(group, true, now) : asksMe(group, context.onCall, now);
  const saved = context.memory ?? {}, period = askingPeriod(group, asking, saved, now), patch = context.memory ? memoryPatch(saved, period.memory) : undefined;
  const attention: Pick<ResourceSnapshot, 'attentionReason' | 'attentionOutcome' | 'attentionNote' | 'attentionEventId'> = !asking ? { attentionReason: null }
    : context.carried ? { attentionReason: null, attentionEventId: `carried:${context.carried}` }
    : { attentionReason: 'input', attentionOutcome: 'bad', attentionNote: askingNote(group.priority, Boolean(context.pullRequest)), attentionEventId: period.id };
  return {
    title: cardTitle(group.title, 'Alert'), label: alertLabel(group, now), activity: resolved ? 'complete' : 'idle', attention: 'none', connection: 'connected', observedAt: new Date(now).toISOString(),
    indicators: alertCues(group, context.incident, now), done: resolved, ...(fill ? { cardFill: fill } : {}),
    ...attention,
    ...(patch ? { dataPatch: patch } : {}),
    ...(resolved ? {} : { pollWithinMs: OPEN_READ_MS }),
    detail: { group: group as unknown as JsonObject, ...(context.onCall !== undefined ? { onCall: context.onCall } : {}), ...(context.incident ? { incident: context.incident } : {}) },
  };
}

export function incidentLabel(incident: OncallIncident, now: number) {
  const severity = words(incident.severity);
  if (incident.status === 'RESOLVED') return `Resolved ${clock(incident.resolvedAt, now)} · ${severity}`;
  return [words(incident.status), severity, incident.lead?.name ? `lead ${incident.lead.name}` : undefined].filter(Boolean).join(' · ');
}
export function incidentSnapshot(incident: OncallIncident, now: number): ResourceSnapshot {
  const resolved = incident.status === 'RESOLVED';
  return {
    title: cardTitle(`INC-${incident.number} ${incident.name}`, 'Incident'), label: incidentLabel(incident, now), activity: resolved ? 'complete' : 'idle', attention: 'none', connection: 'connected', observedAt: new Date(now).toISOString(),
    indicators: incident.alertGroupCount ? [{ id: 'groups', label: plural(incident.alertGroupCount, 'alert group'), icon: 'auto', tone: 'neutral', showLabel: true }] : [],
    done: resolved, ...(resolved ? {} : { cardFill: 'info' as const, pollWithinMs: OPEN_READ_MS }), detail: { incident: incident as unknown as JsonObject },
  };
}

/** What the shift card reads from the shared lists: who I am on call as, and the counts of its cues. */
export interface ShiftFacts { me?: OncallMe; meError?: string; onCalls: OncallScheduleNow[]; groups: OncallAlertGroup[]; incidents: OncallIncident[]; nextShiftAt?: string; alertsOnMap: string }
export function shiftLabel(facts: ShiftFacts, now: number) {
  if (!facts.me) return facts.meError ?? 'Off call';
  if (facts.me.onCall && facts.me.currentAssignments.length) {
    const ends = facts.me.currentAssignments.filter(entry => !Number.isNaN(time(entry.endsAt))).sort((a, b) => time(a.endsAt) - time(b.endsAt));
    const first = ends[0] ?? facts.me.currentAssignments[0], schedules = new Set(facts.me.currentAssignments.map(entry => entry.schedule.id)).size;
    const schedule = `${first.schedule.name}${schedules > 1 ? ` +${schedules - 1}` : ''}`;
    return ends.length ? `On call until ${clock(first.endsAt, now)} · ${schedule}` : `On call · ${schedule}`;
  }
  return facts.nextShiftAt && time(facts.nextShiftAt) > now ? `Off call · next ${clock(facts.nextShiftAt, now)}` : 'Off call';
}
export function shiftCues(facts: ShiftFacts, now: number): ResourceIndicator[] {
  const onCall = Boolean(facts.me?.onCall), paging = facts.groups.filter(group => pagesMe(group, onCall));
  const firing = paging.filter(group => group.state === 'FIRING' && !isSnoozed(group, now)).length, acknowledged = paging.filter(group => group.state === 'ACKNOWLEDGED').length;
  const gaps = facts.onCalls.filter(entry => entry.state === 'GAP'), cues: ResourceIndicator[] = [];
  if (firing) cues.push({ id: 'firing', label: `${firing} firing`, icon: 'alert-triangle', tone: 'red', showLabel: true });
  if (acknowledged) cues.push({ id: 'acknowledged', label: `${acknowledged} acknowledged`, icon: 'check', tone: 'neutral', showLabel: true });
  if (facts.incidents.length) cues.push({ id: 'incidents', label: plural(facts.incidents.length, 'incident'), icon: 'auto', tone: 'violet', showLabel: true });
  if (gaps.length) cues.push({ id: 'gaps', label: gaps.length === 1 ? `${gaps[0].schedule.name}: nobody on call` : `${gaps.length} schedules: nobody on call`, icon: 'x', tone: 'red', showLabel: true });
  return cues.slice(0, 4);
}
/** ONCALL-NEEDS-04: the On-call item asks for the alerts that ask me and have no card: every one while alerts are not placed
 * as cards, else those left out by the limit (`overLimit`). Each alert's period is kept in `periods` (group id → period); the
 * event is the newest period, kept while no new one starts. ONCALL-GROUP-03, -04: it also asks for every set that asks (`sets`),
 * whose alerts it then does not count alone; `rings` keeps the ring of each set it asked for, and a ring it has not raised yet
 * gives the event. `pullRequest`: an investigation of a set it asks for opened one. */
export function shiftAttention(facts: ShiftFacts, now: number, saved: { periods: Record<string, string>; event?: string; rings?: Record<string, string> } = { periods: {} }, overLimit: readonly string[] = [],
  sets: readonly SetAsk[] = [], pullRequest = false): Pick<ResourceSnapshot, 'attentionReason' | 'attentionNote' | 'attentionOutcome' | 'attentionEventId'> & { periods: Record<string, string>; event?: string; rings: Record<string, string> } {
  const onCall = Boolean(facts.me?.onCall), inSets = new Set(sets.flatMap(set => set.asking));
  const asking = facts.groups.filter(group => asksMe(group, onCall, now) && !inSets.has(group.id) && (facts.alertsOnMap === 'none' || overLimit.includes(group.id)));
  const periods: Record<string, string> = {}, rings = Object.fromEntries(sets.map(set => [set.setId, set.ring]));
  let event = saved.event, newest = Number.NEGATIVE_INFINITY;
  const take = (id: string, began: number) => { if (began > newest) { newest = began; event = id; } };
  for (const group of asking) {
    const kept = saved.periods[group.id], period = askingPeriod(group, true, kept ? { askingPeriod: kept, asking: true } : {}, now);
    periods[group.id] = period.id!;
    if (period.id !== kept) take(period.id!, time(period.id!.slice(group.id.length + 1)));
  }
  for (const set of sets) if (saved.rings?.[set.setId] !== set.ring) take(set.ring, time(set.ring.slice(-24)));
  const count = asking.length + sets.reduce((sum, set) => sum + set.asking.length, 0);
  if (!count) return { attentionReason: null, periods, rings };
  const priority = [...asking.map(group => group.priority ?? null), ...sets.map(set => set.priority)].sort((a, b) => priorityRank(a) - priorityRank(b))[0];
  const note = !sets.length ? `${plural(count, 'alert')} firing` : pullRequest ? `${plural(count, 'alert')} firing · fix PR ready` : `${plural(count, 'alert')} firing${priority ? ` · ${priority}` : ''}`;
  return { attentionReason: 'input', attentionOutcome: 'bad', attentionNote: note, attentionEventId: event, periods, rings, ...(event ? { event } : {}) };
}
