/** Pure rules of alert sets (ONCALL-GROUP-01 to -04): which alerts of a connection belong together, which of them carries their
 * investigation, and when their one Needs me entry, on the On-call item, rings. Advanced once per minute read of the connection's
 * lists; nothing here reads or writes. */
import { askingPeriod } from './labels.ts';

export const BURST_SIZE = 5;
export const BURST_WINDOW_MS = 5 * 60_000;

export interface MemberFacts { priority: string | null; firedAt: string; title: string; source: string; state?: string }
export interface AlertSet {
  id: string;
  incidentId?: string;
  /** Alert group ids, in the order they joined. */
  members: string[];
  facts: Record<string, MemberFacts>;
  joinedAt: Record<string, number>;
  /** Members seen resolved; the set ends when every member is. */
  resolved: string[];
  /** A burst: when its last member began to ask. Five minutes after it the burst is closed and takes no more. */
  lastBeganAt: number;
  closed?: boolean;
  /** The member whose card carries the set's investigation (ONCALL-GROUP-02), and the read at which it became the lead: within
   * that read the cards placed for it may still change it. */
  lead?: string;
  leadAt?: number;
  /** The highest priority, as a rank, that asked in the set since none of its alerts asked other than those beginning then. */
  peak?: number;
  /** The event of the set's last ring (ONCALL-GROUP-04). The On-call item rings once for each. */
  ring: string;
  /** While no On-call item carried it, a card of it asked for itself: the On-call item rings again when it takes it back. */
  released?: boolean;
}
export interface SetsMemory {
  readAt: number;
  /** Each alert of the connection that asked at the last read, and when its asking period began. */
  began: Record<string, number>;
  sets: AlertSet[];
  /** Alert groups with a card on the map, as the last pass over the map saw them. */
  cards: string[];
  /** The sets an On-call item of the connection, on the map and not muted, is recorded as asking for, with the ring it raised,
   * as the last pass over the map saw it. Their cards raise nothing while that ring is the set's (ONCALL-GROUP-03, -04). */
  carried: Record<string, string>;
}
export const emptySets = (): SetsMemory => ({ readAt: 0, began: {}, sets: [], cards: [], carried: {} });

/** One open alert as the minute read gives it. */
export interface ReadAlert extends MemberFacts {
  groupId: string;
  acknowledgedAt?: string | null;
  snoozedUntil?: string | null;
  /** It asks me now (ONCALL-NEEDS-01). */
  asking: boolean;
  /** The open incidents it is linked to. */
  incidentIds: string[];
}
export interface SetsRead {
  at: number;
  alerts: ReadAlert[];
  openIncidents: string[];
  /** The open alert list was read fresh, so an alert missing from it is resolved. */
  complete: boolean;
}

const PRIORITY_RANK: Record<string, number> = { P1: 1, P2: 2, P3: 3, P4: 4, P5: 5 };
export const priorityRank = (priority: string | null | undefined) => PRIORITY_RANK[priority ?? ''] ?? 6;
/** A set that formed as a burst, also once it became an incident's set: it takes alerts that begin to ask until it closes. */
const isBurst = (set: Pick<AlertSet, 'id'>) => set.id.startsWith('burst:');
const periodId = (groupId: string, began: number) => `${groupId}:${new Date(began).toISOString()}`;
/** ONCALL-GROUP-02: the higher priority, then the one that fired first. */
export function byOrder(set: Pick<AlertSet, 'facts'>) {
  return (a: string, b: string) => priorityRank(set.facts[a]?.priority) - priorityRank(set.facts[b]?.priority)
    || Date.parse(set.facts[a]?.firedAt ?? '') - Date.parse(set.facts[b]?.firedAt ?? '') || a.localeCompare(b);
}
/** ONCALL-GROUP-05: the highest priority among the alerts of the set that are not resolved. */
export function setPriority(set: Pick<AlertSet, 'members' | 'resolved' | 'facts'>) {
  return set.members.filter(id => !set.resolved.includes(id)).map(id => set.facts[id]?.priority ?? null).sort((a, b) => priorityRank(a) - priorityRank(b))[0] ?? null;
}
const ringAt = (set: Pick<AlertSet, 'id'>, at: number) => `set:${set.id}:${new Date(at).toISOString()}`;
export const askingMembers = (set: AlertSet, began: Record<string, number>) => set.members.filter(id => began[id] !== undefined && !set.resolved.includes(id));

/** ONCALL-GROUP-02: the lead keeps its place while its card is on the map, except within the read that chose it. */
function withLead(set: AlertSet, cards: ReadonlySet<string>, readAt: number): AlertSet {
  const kept = set.lead && set.leadAt !== readAt && set.members.includes(set.lead) && cards.has(set.lead) ? set.lead : undefined;
  const lead = kept ?? set.members.filter(id => cards.has(id)).sort(byOrder(set))[0], next = { ...set };
  if (!lead) { delete next.lead; delete next.leadAt; return next; }
  return { ...next, lead, leadAt: lead === set.lead ? set.leadAt ?? readAt : readAt };
}

/** The sets after one minute read (ONCALL-GROUP-01, -04). An alert's asking period is taken as its card takes it
 * (ONCALL-NEEDS-01). */
export function advanceSets(memory: SetsMemory, read: SetsRead): SetsMemory {
  const now = read.at, cards = new Set(memory.cards), open = new Map(read.alerts.map(alert => [alert.groupId, alert]));
  const began: Record<string, number> = {}, newly = new Set<string>();
  for (const alert of read.alerts) {
    if (!alert.asking) continue;
    const kept = memory.began[alert.groupId], period = askingPeriod({ ...alert, id: alert.groupId }, true, kept !== undefined ? { askingPeriod: periodId(alert.groupId, kept), asking: true } : {}, now);
    began[alert.groupId] = Date.parse(period.id!.slice(alert.groupId.length + 1));
    if (began[alert.groupId] !== kept) newly.add(alert.groupId);
  }
  const factsOf = (alert: ReadAlert): MemberFacts => ({ priority: alert.priority, firedAt: alert.firedAt, title: alert.title, source: alert.source, ...(alert.state ? { state: alert.state } : {}) });

  // Members keep their newest facts; one missing from a fresh open list is resolved, and a set whose members all are ends.
  let sets = memory.sets.map(set => {
    const facts = { ...set.facts };
    for (const id of set.members) { const alert = open.get(id); if (alert) facts[id] = factsOf(alert); }
    const resolved = read.complete ? set.members.filter(id => !open.has(id)) : set.resolved.filter(id => !open.has(id));
    return { ...set, facts, resolved, ...(set.closed || (isBurst(set) && now - set.lastBeganAt > BURST_WINDOW_MS) ? { closed: true } : {}) };
  }).filter(set => set.members.some(id => !set.resolved.includes(id)));
  const before = new Map(sets.map(set => [set.id, set.members]));
  const owner = () => new Map(sets.flatMap(set => set.members.map(id => [id, set.id] as const)));
  const incidentOwner = () => new Map(sets.flatMap(set => set.incidentId ? [[set.incidentId, set.id] as const] : []));
  const join = (set: AlertSet, alert: ReadAlert) => ({ ...set, members: [...set.members, alert.groupId], facts: { ...set.facts, [alert.groupId]: factsOf(alert) }, joinedAt: { ...set.joinedAt, [alert.groupId]: now } });
  const linked = (alert: ReadAlert) => alert.incidentIds.filter(id => read.openIncidents.includes(id));
  // The open incident without a set that most of `alerts` are linked to; on a tie, that of the first of them.
  const mostLinked = (alerts: ReadAlert[]) => {
    const owned = incidentOwner(), counts = new Map<string, number>();
    for (const id of alerts.flatMap(linked)) if (!owned.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
    return [...counts].reduce<[string, number] | undefined>((best, entry) => !best || entry[1] > best[1] ? entry : best, undefined)?.[0];
  };

  // A burst one of whose alerts is linked to an open incident is that incident's set.
  sets = sets.map(set => {
    if (set.incidentId) return set;
    const incident = mostLinked(set.members.flatMap(id => open.get(id) ? [open.get(id)!] : []));
    return incident ? { ...set, incidentId: incident } : set;
  });
  // An asking alert of an incident with a set joins it; one that begins to ask joins the open burst it falls in.
  for (const alert of read.alerts.filter(entry => entry.asking)) {
    if (owner().has(alert.groupId)) continue;
    const incidentSet = linked(alert).map(id => incidentOwner().get(id)).find(Boolean);
    if (incidentSet) { sets = sets.map(set => set.id === incidentSet ? { ...join(set, alert), lastBeganAt: Math.max(set.lastBeganAt, began[alert.groupId]) } : set); continue; }
    if (!newly.has(alert.groupId)) continue;
    const burst = sets.filter(set => isBurst(set) && !set.closed && began[alert.groupId] - set.lastBeganAt <= BURST_WINDOW_MS).sort((a, b) => b.lastBeganAt - a.lastBeganAt)[0];
    if (burst) sets = sets.map(set => set.id === burst.id ? { ...join(set, alert), lastBeganAt: Math.max(set.lastBeganAt, began[alert.groupId]) } : set);
  }
  // Five or more alerts that began to ask within five minutes, in no set, form a burst; it takes those that began within five
  // minutes of its last one.
  const loose = read.alerts.filter(alert => alert.asking && !owner().has(alert.groupId)).sort((a, b) => began[a.groupId] - began[b.groupId] || a.groupId.localeCompare(b.groupId));
  for (let start = 0; start + BURST_SIZE <= loose.length; start++) {
    let end = start;
    while (end + 1 < loose.length && began[loose[end + 1].groupId] - began[loose[start].groupId] <= BURST_WINDOW_MS) end++;
    if (end - start + 1 < BURST_SIZE) continue;
    while (end + 1 < loose.length && began[loose[end + 1].groupId] - began[loose[end].groupId] <= BURST_WINDOW_MS) end++;
    const alerts = loose.slice(start, end + 1), first = alerts[0], lastBeganAt = Math.max(...alerts.map(alert => began[alert.groupId]));
    const incident = mostLinked(alerts);
    sets.push({ id: `burst:${first.groupId}:${new Date(began[first.groupId]).toISOString()}`, ...(incident ? { incidentId: incident } : {}), members: alerts.map(alert => alert.groupId),
      facts: Object.fromEntries(alerts.map(alert => [alert.groupId, factsOf(alert)])), joinedAt: Object.fromEntries(alerts.map(alert => [alert.groupId, now])), resolved: [], lastBeganAt,
      ...(now - lastBeganAt > BURST_WINDOW_MS ? { closed: true } : {}), ring: '' });
    start = end;
  }
  for (const alert of read.alerts.filter(entry => entry.asking && !owner().has(entry.groupId))) {
    const incidentSet = linked(alert).map(id => incidentOwner().get(id)).find(Boolean);
    if (incidentSet) sets = sets.map(set => set.id === incidentSet ? join(set, alert) : set);
  }
  // Two or more asking alerts of one open incident without a set form its set.
  for (const incident of read.openIncidents) {
    if (incidentOwner().has(incident)) continue;
    const taken = owner(), alerts = read.alerts.filter(alert => alert.asking && !taken.has(alert.groupId) && linked(alert).includes(incident));
    if (alerts.length < 2) continue;
    sets.push({ id: `incident:${incident}`, incidentId: incident, members: alerts.map(alert => alert.groupId), facts: Object.fromEntries(alerts.map(alert => [alert.groupId, factsOf(alert)])),
      joinedAt: Object.fromEntries(alerts.map(alert => [alert.groupId, now])), resolved: [], lastBeganAt: Math.max(...alerts.map(alert => began[alert.groupId])), ring: '' });
  }

  // ONCALL-GROUP-04: a set rings when it forms, when an alert of it begins to ask while no other of it asks, and when one begins
  // to ask with a higher priority than every alert that asked in it since none did.
  const best = (ids: readonly string[], set: AlertSet) => Math.min(...ids.map(id => priorityRank(set.facts[id]?.priority)));
  sets = sets.map(set => {
    const asking = askingMembers(set, began), placed = (next: AlertSet) => withLead(next, cards, now);
    if (!asking.length) { const silent = { ...set }; delete silent.peak; return placed(silent); }
    if (!before.has(set.id)) return placed({ ...set, peak: best(asking, set), ring: ringAt(set, now) });
    const beganNow = asking.filter(id => newly.has(id)), going = asking.filter(id => !newly.has(id));
    const earlier = going.length ? Math.min(set.peak ?? Number.POSITIVE_INFINITY, best(going, set)) : undefined;
    const rings = beganNow.length > 0 && (earlier === undefined || best(beganNow, set) < earlier);
    return placed({ ...set, peak: Math.min(earlier ?? Number.POSITIVE_INFINITY, best(asking, set)), ...(rings ? { ring: ringAt(set, now) } : {}) });
  });
  return { ...memory, readAt: now, began, sets };
}

/** The cards on the map changed (ONCALL-GROUP-02): the lead follows. */
export function withCards(memory: SetsMemory, cards: readonly string[]): SetsMemory {
  const onMap = new Set(cards);
  return { ...memory, cards: [...onMap].sort(), sets: memory.sets.map(set => withLead(set, onMap, memory.readAt)) };
}
/** What the map records (ONCALL-GROUP-04). `recorded`: the ring of each set an On-call item, on the map and not muted, is
 * recorded as asking for; `askingCards`: the alerts whose card, on the map and not muted, asks for itself. A set is carried
 * while an On-call item is recorded as asking for it, also with an earlier ring whose successor it has not written yet. One whose
 * cards asked for themselves meanwhile is carried again only after a ring of the On-call item that follows: once its last ring
 * is the one recorded, it gets a new one, `rang`, so the On-call item takes it back with a ring of its own. `unraised`: the
 * events On-call items on the map and not muted last raised and no longer ask under; a set whose ring is one of them gets a
 * new one too, as the workspace raises no event a second time. */
export function followMap(memory: SetsMemory, recorded: Readonly<Record<string, string>>, askingCards: ReadonlySet<string>, now: number, unraised: ReadonlySet<string> = new Set()): { memory: SetsMemory; rang: boolean } {
  const carried: Record<string, string> = {};
  let rang = false;
  const sets = memory.sets.map(set => {
    const asking = askingMembers(set, memory.began), next = { ...set };
    delete next.released;
    if (!asking.length) return next;
    const ring = recorded[set.id];
    if (ring !== undefined && !set.released) { carried[set.id] = ring; return next; }
    if (ring === set.ring || ring === undefined && unraised.has(set.ring)) { rang = true; return { ...next, ring: ringAt(set, Math.max(now, Date.parse(set.ring.slice(-24)) + 1)) }; }
    return set.released || asking.some(id => askingCards.has(id)) ? { ...next, released: true } : next;
  });
  return { memory: { ...memory, sets, carried }, rang };
}

/** A set that asks: its alerts that ask, by the order of ONCALL-GROUP-02, and the highest priority among them. */
export interface SetAsk { setId: string; ring: string; asking: string[]; priority: string | null }
/** The sets that ask (ONCALL-GROUP-03): the On-call item asks for all of them. */
export function askingSets(memory: SetsMemory): SetAsk[] {
  return memory.sets.flatMap(set => {
    const asking = askingMembers(set, memory.began).sort(byOrder(set));
    return asking.length ? [{ setId: set.id, ring: set.ring, asking, priority: set.facts[asking[0]]?.priority ?? null }] : [];
  });
}
/** The set whose entry an On-call item is recorded as carrying, when the alert is in it; its card then raises nothing. */
export function carriedSetOf(memory: SetsMemory, groupId: string) {
  const set = memory.sets.find(entry => entry.members.includes(groupId));
  return set && memory.carried[set.id] !== undefined && askingMembers(set, memory.began).length ? set.id : undefined;
}
