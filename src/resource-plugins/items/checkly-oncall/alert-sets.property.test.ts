import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ResourceCoordinator } from '../../../../packages/workspace-service/resources.ts';
import { SqliteStore } from '../../../../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../../../../packages/core/control.ts';
import type { WorkspaceState } from '../../../../packages/core/control.ts';
import type { WorkspaceServices } from '../../../../packages/plugin-sdk/host.ts';
import { DesktopNotifications } from '../../../../apps/desktop/notifications.ts';
import { settingsSchema } from '../../../../packages/core/settings.ts';
import type { WorkspaceSnapshot } from '../../../../packages/workspace-service/protocol.ts';
import { attentionItems } from '../../../graph/attention.ts';
import { ALERT_TYPE, SHIFT_TYPE } from './definition.ts';
import { OncallCoordinator } from './coordinator.ts';
import { alertPresentation } from './service.ts';
import { closeInvestigations, openInvestigations } from './investigation-store.ts';
import { ONCALL_CONNECTION, oncallProviders } from '../../../../tests/fixtures/checkly-oncall.ts';

/** Seeds 1 to 30 by default; a release runs ACT_PROPERTY_SEEDS=300. */
const PROPERTY_SEEDS = Number(process.env.ACT_PROPERTY_SEEDS ?? 30);
const MINUTE = 60_000, WINDOW = 5 * MINUTE, PRIORITIES = ['P1', 'P2', 'P3', 'P4', 'P5', null] as const;
const ALERT_SOURCE = `provider:${ALERT_TYPE}`, SHIFT_SOURCE = `provider:${SHIFT_TYPE}`;
const rank = (priority: string | null) => { const index = PRIORITIES.indexOf(priority as never); return index < 0 ? PRIORITIES.length : index; };
const groupId = (n: number) => `36000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function random(seed: number) {
  let state = seed * 2654435761 % 4294967296 || 1;
  const next = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)], chance: (p: number) => next() < p };
}

/** What the generator did to one alert, as the provider holds it. */
interface Alert { n: number; priority: string | null; state: 'FIRING' | 'ACKNOWLEDGED' | 'RESOLVED'; firedAt: number; snoozedUntil?: number; incident: boolean; changedAt: number; cardGone: boolean }
/** One alert set as the rule text describes it: incident or burst, its members, closed or not, and what rang. */
interface RuleSet { id: number; incident: boolean; burst: boolean; members: Set<number>; lastBegan: number; closed: boolean; peak?: number }

/** The oracle: ONCALL-NEEDS-01 and ONCALL-GROUP-01, -03, -04 over the alerts' raw history, without the package's code. It is
 * told only what the provider holds at each read the app could take. */
class Rules {
  sets: RuleSet[] = [];
  private nextId = 1;
  /** Per alert: when its current asking period began, as the app could know it at its last read; absent when it did not ask. */
  began = new Map<number, number>();
  /** Per alert: when its current asking period began, as its card keeps it. */
  periods = new Map<number, number>();
  /** One read the app took: which alerts ask and began, the sets after it, and which sets ring. A read whose sets cannot be
   * stored (`kept` false) changes nothing the app knows. */
  read(alerts: readonly Alert[], onCall: boolean, at: number, listsRead: boolean, kept: boolean) {
    const asking = new Set(alerts.filter(alert => onCall && alert.state === 'FIRING' && !(alert.snoozedUntil !== undefined && alert.snoozedUntil > at)).map(alert => alert.n));
    // ONCALL-NEEDS-01: a period begins at the read that first sees the alert ask after it did not, or after it fired again or a
    // snooze ended since its period began. Each card keeps its own; the sets keep theirs, which a read they cannot be stored
    // in does not move.
    const follow = (periods: Map<number, number>) => {
      const newly = new Set<number>();
      for (const alert of alerts) {
        const began = periods.get(alert.n);
        if (!asking.has(alert.n)) { periods.delete(alert.n); continue; }
        if (began === undefined || alert.firedAt > began || alert.snoozedUntil !== undefined && alert.snoozedUntil <= at && alert.snoozedUntil > began) { periods.set(alert.n, at); newly.add(alert.n); }
      }
      for (const n of [...periods.keys()]) if (!alerts.some(alert => alert.n === n)) periods.delete(n);
      return newly;
    };
    const cardNewly = listsRead ? follow(this.periods) : new Set<number>();
    if (!listsRead || !kept) return { asking, newly: new Set<number>(), cardNewly, rings: new Set<number>() };
    const newly = follow(this.began);
    const open = new Set(alerts.filter(alert => alert.state !== 'RESOLVED').map(alert => alert.n)), before = new Set(this.sets.map(set => set.id));
    const wasAsking = new Map(this.sets.map(set => [set.id, [...set.members].filter(n => asking.has(n) && !newly.has(n))]));
    this.sets = this.sets.filter(set => [...set.members].some(n => open.has(n)));
    for (const set of this.sets) if (set.burst && at - set.lastBegan > WINDOW) set.closed = true;
    const owned = () => new Set(this.sets.flatMap(set => [...set.members]));
    const linked = (n: number) => alerts.find(alert => alert.n === n)?.incident ?? false;
    const beganAt = (n: number) => this.began.get(n)!;
    // A burst one of whose alerts is linked to the incident is the incident's set.
    for (const set of this.sets) if (!set.incident && [...set.members].some(linked) && !this.sets.some(other => other.incident)) set.incident = true;
    // An asking alert of the incident joins its set; one that begins to ask joins the open burst it falls in.
    for (const n of [...asking].filter(n => !owned().has(n))) {
      const incidentSet = linked(n) ? this.sets.find(set => set.incident) : undefined;
      const burst = this.sets.filter(set => newly.has(n) && set.burst && !set.closed && beganAt(n) - set.lastBegan <= WINDOW).sort((a, b) => b.lastBegan - a.lastBegan)[0];
      const into = incidentSet ?? burst;
      if (into) { into.members.add(n); into.lastBegan = Math.max(into.lastBegan, beganAt(n)); }
    }
    // A burst: five or more that began within five minutes, and those after them until five minutes pass in which none did.
    const loose = [...asking].filter(n => !owned().has(n)).sort((a, b) => beganAt(a) - beganAt(b) || a - b);
    for (let start = 0; start + 5 <= loose.length; start++) {
      let end = start;
      while (end + 1 < loose.length && beganAt(loose[end + 1]) - beganAt(loose[start]) <= WINDOW) end++;
      if (end - start + 1 < 5) continue;
      while (end + 1 < loose.length && beganAt(loose[end + 1]) - beganAt(loose[end]) <= WINDOW) end++;
      const members = loose.slice(start, end + 1), lastBegan = Math.max(...members.map(beganAt)), incidentSet = members.some(linked) ? this.sets.find(set => set.incident) : undefined;
      // A burst linked to the incident is the incident's set: an incident never gets a second one.
      if (incidentSet) { for (const n of members) incidentSet.members.add(n); incidentSet.lastBegan = Math.max(incidentSet.lastBegan, lastBegan); incidentSet.burst = true; incidentSet.closed = at - incidentSet.lastBegan > WINDOW; }
      else this.sets.push({ id: this.nextId++, incident: members.some(linked), burst: true, members: new Set(members), lastBegan, closed: at - lastBegan > WINDOW });
      start = end;
    }
    // Two alerts of the incident make a set, so one in no set joins the incident's set however it formed.
    const incidentSet = this.sets.find(set => set.incident);
    if (incidentSet) for (const n of [...asking].filter(n => !owned().has(n) && linked(n))) incidentSet.members.add(n);
    const incidentLoose = [...asking].filter(n => !owned().has(n) && linked(n));
    if (incidentLoose.length >= 2 && !this.sets.some(set => set.incident)) this.sets.push({ id: this.nextId++, incident: true, burst: false, members: new Set(incidentLoose), lastBegan: Math.max(...incidentLoose.map(beganAt)), closed: true });
    const rings = new Set<number>();
    for (const set of this.sets) {
      const members = [...set.members].filter(n => asking.has(n)), priority = (n: number) => rank(alerts.find(alert => alert.n === n)?.priority ?? null);
      const best = (ns: number[]) => Math.min(...ns.map(priority));
      if (!members.length) { delete set.peak; continue; }
      const going = (wasAsking.get(set.id) ?? []).filter(n => members.includes(n)), beginning = members.filter(n => newly.has(n));
      if (!before.has(set.id)) { rings.add(set.id); set.peak = best(members); continue; }
      const peak = going.length ? Math.min(set.peak ?? Number.POSITIVE_INFINITY, best(going)) : undefined;
      if (beginning.length && (peak === undefined || best(beginning) < peak)) rings.add(set.id);
      set.peak = Math.min(peak ?? Number.POSITIVE_INFINITY, best(members));
    }
    return { asking, newly, cardNewly, rings };
  }
  setOf(n: number) { return this.sets.find(set => set.members.has(n)); }
}

const drawn = (state: WorkspaceState, id: string | undefined) => {
  const node = state.nodes.find(entry => entry.id === id);
  if (!node || node.archivedAt || node.belowAt) return false;
  const project = state.nodes.find(entry => entry.id === node.projectId);
  return !project?.archivedAt && !project?.belowAt;
};
const muted = (state: WorkspaceState, id: string | undefined) => Boolean(state.nodes.find(entry => entry.id === state.nodes.find(node => node.id === id)?.projectId)?.mutedAt);
const asks = (state: WorkspaceState, id: string | undefined, source: string) => state.nodes.find(node => node.id === id)?.attentionSources?.[source] === 'input';

async function propertyRun(seed: number): Promise<string[]> {
  const rng = random(seed), failures: string[] = [], directory = mkdtempSync(join(tmpdir(), 'craft-oncall-sets-property-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  let now = Date.parse('2026-12-16T10:00:00Z');
  const clock = () => now, providers = oncallProviders(now, clock), data = providers.data;
  data.groups.length = 0; data.incidentGroups = []; data.me.onCall = true;
  const host = providers.host(control.registry);
  host.present(ALERT_TYPE, alertPresentation);
  // The workspace refuses the On-call item's writes, or the package's storage fails, while these are set.
  let refuseShift = false, storageFails = false;
  const storage = store.pluginStorage('checkly-oncall'), put = storage.put.bind(storage);
  storage.put = ((...args: Parameters<typeof storage.put>) => { if (storageFails) throw new Error('disk full'); return put(...args); }) as typeof storage.put;
  openInvestigations(storage);
  let resources = new ResourceCoordinator(store, control, host, providers.connections, async () => {}, clock);
  const services = () => ({ control, resources, store, storage, broadcast: async () => {}, allowed: () => true } as unknown as WorkspaceServices);
  let coordinator = new OncallCoordinator(services(), () => providers.settings, providers.overLimit, clock);
  const shown: { key: string; read: number }[] = [], closed: { key: string; read: number }[] = [];
  let readNumber = 0, cursor = 0, shiftNode = randomUUID();
  const notes = new DesktopNotifications({ show: notice => { shown.push({ key: notice.key, read: readNumber }); }, close: key => { closed.push({ key, read: readNumber }); } }, () => false);
  notes.preferences = settingsSchema.parse({}).notifications;
  const feed = async () => notes.snapshot({ state: await control.read(), cursor: ++cursor } as unknown as WorkspaceSnapshot);
  const apply = control.apply.bind(control), dispatch = control.dispatch.bind(control);
  const writesShift = (commands: readonly { type: string; id?: string }[]) => commands.some(command => command.type === 'attention.set' && command.id === shiftNode || command.type === 'item.resolve' && command.id === shiftNode);
  control.apply = (async (...args: Parameters<typeof control.apply>) => { const result = await apply(...args); await feed(); return result; }) as typeof control.apply;
  control.dispatch = (async (...args: Parameters<typeof control.dispatch>) => {
    if (refuseShift && writesShift((args[0] as { commands: { type: string; id?: string }[] }).commands)) throw Object.assign(new Error('Revision conflict'), { code: 'REVISION_CONFLICT' });
    const result = await dispatch(...args); await feed(); return result;
  }) as typeof control.dispatch;
  const user = async (commands: unknown[]) => { await dispatch({ commandId: randomUUID(), expectedRevision: (await control.read()).revision, actor: { kind: 'user', id: 'fixture' }, commands: commands as never }); await feed(); };
  const shiftProject = randomUUID(), cardProject = randomUUID();
  await user([{ type: 'project.create', id: shiftProject, title: 'Operations', position: { x: 0, y: 0 } }, { type: 'project.create', id: cardProject, title: 'Alerts', position: { x: 2000, y: 0 } }]);
  const addShift = async () => {
    shiftNode = randomUUID();
    await resources.attach({ requestId: randomUUID(), nodeId: shiftNode, resourceId: randomUUID(), pluginId: SHIFT_TYPE, title: 'On-call', data: { connection: ONCALL_CONNECTION }, position: { x: 0, y: 0 } });
    await user([{ type: 'node.attach', id: shiftNode, projectId: shiftProject }]);
  };
  await addShift();
  await feed();

  const alerts: Alert[] = [], rules = new Rules();
  let count = 0, lastGood = now, disturbedAt = -10, seenRead = -1, shiftReadAt = Number.NEGATIVE_INFINITY;
  /** The asking periods the app could know at its last read with the connection's lists. */
  let known = new Map<number, number>();
  const stopped = new Set<number>();
  /** The alerts that asked at the last read the oracle followed. */
  let askedBefore = new Set<number>();
  const iso = (at: number) => new Date(at).toISOString();
  const write = (alert: Alert) => {
    const existing = data.groups.find(entry => entry.id === groupId(alert.n));
    const fields = { state: alert.state, priority: alert.priority, firedAt: iso(alert.firedAt), lastFiredAt: iso(alert.firedAt), acknowledgedAt: alert.state === 'ACKNOWLEDGED' ? iso(alert.changedAt) : null,
      snoozedUntil: alert.snoozedUntil !== undefined && alert.snoozedUntil > now ? iso(alert.snoozedUntil) : null, resolvedAt: alert.state === 'RESOLVED' ? iso(alert.changedAt) : null, updatedAt: iso(alert.changedAt) };
    if (existing) Object.assign(existing, fields);
    else data.groups.push({ id: groupId(alert.n), title: `Check ${alert.n} failing`, firingCount: 1, count: 1, alertCount: 1, acknowledgedByUserId: null, resolvedByUserId: null, resolvedBy: null, createdAt: iso(alert.firedAt),
      alertSources: [{ sourceType: 'CHECKLY', id: `s-${alert.n}`, name: `Check ${alert.n}`, type: 'API' }], escalationStepRunCount: 1, escalationVersion: 'v1-fixture', ...fields } as never);
    if (alert.incident && !data.incidentGroups.includes(groupId(alert.n))) data.incidentGroups.push(groupId(alert.n));
  };
  const cards = (state: WorkspaceState) => new Map(state.nodes.flatMap(node => {
    const resource = state.resources.find(entry => entry.id === node.resourceId);
    return resource?.pluginId === ALERT_TYPE ? [[Number(String(resource.data.groupId).slice(-12)), node.id] as const] : [];
  }));
  const fire = (priority: string | null, incident: boolean) => { const alert: Alert = { n: ++count, priority, state: 'FIRING', firedAt: now, incident, changedAt: now, cardGone: false }; alerts.push(alert); write(alert); };
  const open = () => alerts.filter(alert => alert.state !== 'RESOLVED');
  const settled = (alert: Alert) => alert.changedAt <= lastGood;

  /** One minute read in the app's order: the On-call item first, cards placed by the coordinator, cards read later, some cards read in between. */
  const minuteRead = async (failList: boolean) => {
    readNumber++;
    providers.reads?.forget(ONCALL_CONNECTION);
    if (failList) providers.reply('GET /v1/alert-groups', providers.refusal(503, 'Service unavailable'));
    let state = await control.read();
    if (drawn(state, shiftNode)) await resources.read(shiftNode, true).catch(() => {});
    for (const [, id] of cards(await control.read())) if (rng.chance(0.3)) await resources.read(id, true).catch(() => {});
    await coordinator.run();
    state = await control.read();
    const attach = [...cards(state)].filter(([, id]) => state.nodes.find(node => node.id === id)?.projectId !== cardProject && drawn(state, id)).map(([, id]) => ({ type: 'node.attach', id, projectId: cardProject }));
    if (attach.length) await user(attach);
    for (const [, id] of cards(await control.read())) if (drawn(await control.read(), id)) await resources.read(id, true).catch(() => {});
    await coordinator.run();
    providers.reply('GET /v1/alert-groups', undefined);
  };

  try {
    for (let step = 0; step < 36; step++) {
      now += MINUTE;
      // The provider's minute: alerts fire, are acknowledged, snoozed, fire again, resolved; I go off call and on again.
      const quiet = open().filter(settled), roll = rng.next();
      if (roll < 0.18 && open().length <= 6) for (let k = 5 + rng.int(3); k > 0; k--) fire(rng.pick(PRIORITIES), rng.chance(0.2));
      else if (roll < 0.45 && open().length < 11) fire(rng.pick(PRIORITIES), rng.chance(0.25));
      for (const alert of quiet) {
        const change = rng.next();
        if (change < 0.08 && alert.state === 'FIRING') { alert.state = 'ACKNOWLEDGED'; alert.changedAt = now; }
        else if (change < 0.14 && alert.state === 'ACKNOWLEDGED') { alert.state = 'FIRING'; alert.firedAt = now; alert.changedAt = now; }
        else if (change < 0.18 && alert.state === 'FIRING' && alert.snoozedUntil === undefined) { alert.snoozedUntil = now + (1 + rng.int(3)) * MINUTE; alert.changedAt = now; }
        else if (change < 0.24) { alert.state = 'RESOLVED'; alert.changedAt = now; }
        else continue;
        write(alert);
      }
      if (rng.chance(0.04)) { data.me.onCall = !data.me.onCall; }
      // What the person and the machine do between two reads.
      let state = await control.read();
      const action = rng.next(), cardIds = [...cards(state)].filter(([, id]) => drawn(state, id));
      if (action < 0.06 && cardIds.length) { const [n, id] = rng.pick(cardIds); await user([{ type: 'node.archive', id }]); alerts.find(alert => alert.n === n)!.cardGone = true; if (rng.chance(0.5)) await user([{ type: 'node.delete', id }]); }
      else if (action < 0.09 && cardIds.length) { const [n, id] = rng.pick(cardIds); await user([{ type: 'node.below', id }]); alerts.find(alert => alert.n === n)!.cardGone = true; }
      else if (action < 0.13) { if (drawn(state, shiftNode)) await user([{ type: rng.chance(0.5) ? 'node.archive' : 'node.below', id: shiftNode }]); else if (state.nodes.some(node => node.id === shiftNode)) await user([{ type: state.nodes.find(node => node.id === shiftNode)!.belowAt ? 'node.surface' : 'node.restore', id: shiftNode }]); }
      else if (action < 0.15) {
        const shift = state.nodes.find(node => node.id === shiftNode);
        if (shift) await user([...shift.archivedAt ? [] : [{ type: 'node.archive', id: shiftNode }], { type: 'node.delete', id: shiftNode }]);
        await addShift();
        disturbedAt = readNumber + 1;
      }
      else if (action < 0.2) await user([{ type: 'project.mute', id: rng.chance(0.5) ? shiftProject : cardProject, muted: rng.chance(0.5) }]);
      else if (action < 0.24) {
        await coordinator.close(); await resources.close();
        resources = new ResourceCoordinator(store, control, host, providers.connections, async () => {}, clock);
        coordinator = new OncallCoordinator(services(), () => providers.settings, providers.overLimit, clock);
      } else if (action < 0.3) {
        state = await control.read();
        for (const item of attentionItems(state.nodes)) { const versions = Object.fromEntries(item.aliases.map(alias => [alias.id, alias.attentionVersion ?? 0])); await user([{ type: 'attention.acknowledge', id: item.node.id, versions }]).catch(() => {}); }
        seenRead = readNumber;
      }
      const failList = rng.chance(0.06), disturbance = rng.next();
      const refused = disturbance < 0.06, failedStorage = disturbance >= 0.06 && disturbance < 0.1;
      refuseShift = refused; storageFails = failedStorage;
      const setsBefore = new Set(rules.sets.map(set => set.id)), before = await control.read(), versions = new Map(before.nodes.map(node => [node.id, node.attentionVersion ?? 0]));
      await minuteRead(failList);
      refuseShift = false; storageFails = false;
      state = await control.read();
      const shiftAvailable = drawn(state, shiftNode) && !muted(state, shiftNode);
      // ONCALL-SHIFT-01: the lists are read while an On-call item was read in the last two minutes and something reads them;
      // without them who is on call is not known and no alert starts asking.
      const listsRead = drawn(before, shiftNode) || now - shiftReadAt < 2 * MINUTE && [...cards(state)].some(([, id]) => drawn(state, id));
      if (drawn(before, shiftNode)) shiftReadAt = now;
      const visible = failList ? undefined : rules.read(open(), Boolean(data.me.onCall), now, listsRead, listsRead && !failedStorage);
      if (visible && listsRead) { known = new Map([...visible.asking].map(n => [n, rules.periods.get(n)!])); stopped.clear(); }
      // Without the lists a card only keeps asking in the period it is in, until its alert stops asking once.
      else if (visible) for (const alert of open()) if (!visible.asking.has(alert.n)) stopped.add(alert.n);
      if (!visible) {
        for (const alert of open()) if (!(data.me.onCall && alert.state === 'FIRING' && !(alert.snoozedUntil !== undefined && alert.snoozedUntil > now))) stopped.add(alert.n);
        disturbedAt = readNumber; continue;
      }
      lastGood = now;
      const disturbed = refused || failedStorage || readNumber - disturbedAt <= 2 || !listsRead || !shiftAvailable;
      if (disturbance < 0.1 || !shiftAvailable) disturbedAt = readNumber;
      const where = `seed ${seed} read ${readNumber}`, cardOf = cards(state);
      const entryOf = (n: number) => {
        const card = cardOf.get(n);
        if (card && drawn(state, card) && !muted(state, card) && asks(state, card, ALERT_SOURCE)) return card;
        return rules.setOf(n) && shiftAvailable && asks(state, shiftNode, SHIFT_SOURCE) ? shiftNode : undefined;
      };
      // Every alert that asks has an entry on the map and not muted; the person's own removal or mute of its card and of the
      // On-call item excuses it, and so does a read the package could not store.
      for (const n of visible.asking) {
        if (!known.has(n) || known.get(n) !== rules.periods.get(n) || stopped.has(n)) continue;
        const card = cardOf.get(n), personHidCard = !card || !drawn(state, card) || muted(state, card);
        if (entryOf(n) || personHidCard && (!rules.setOf(n) || !shiftAvailable || refused) || failedStorage) continue;
        failures.push(`${where}: alert ${n} asks without an entry (set ${rules.setOf(n)?.id ?? 'none'})`);
      }
      // The On-call item's note counts the alerts of its sets that ask, with the highest priority.
      const setMembers = [...visible.asking].filter(n => rules.setOf(n));
      if (!disturbed && shiftAvailable && setMembers.length) {
        const note = Object.values(state.nodes.find(node => node.id === shiftNode)?.attentionNotes ?? {})[0] ?? '';
        const best = PRIORITIES[Math.min(...setMembers.map(n => rank(alerts.find(alert => alert.n === n)!.priority)))];
        const expected = `${setMembers.length} ${setMembers.length === 1 ? 'alert' : 'alerts'} firing${best ? ` · ${best}` : ''}`;
        if (note !== expected && !note.startsWith(`${expected} ·`)) failures.push(`${where}: the On-call item says "${note}", not "${expected}"`);
      }
      // The banners: each ring of the rules shows one, on the item that carries it; nothing else shows one but an alert of
      // its own that began, or a set taken back after a disturbance.
      const rang = new Set(state.nodes.filter(node => (node.attentionVersion ?? 0) > (versions.get(node.id) ?? 0) && drawn(state, node.id) && !muted(state, node.id)).map(node => node.id));
      const bannered = new Set(shown.filter(entry => entry.read === readNumber).map(entry => entry.key.split(':')[1]));
      const identity = (id: string) => state.nodes.find(node => node.id === id)?.resourceId ?? id;
      if (!disturbed) for (const set of rules.sets.filter(entry => visible.rings.has(entry.id))) {
        if (shiftAvailable && !bannered.has(identity(shiftNode))) failures.push(`${where}: set ${set.id} rang no banner on the On-call item`);
      }
      for (const n of visible.cardNewly) {
        const card = cardOf.get(n);
        if (rules.setOf(n) || !card || !drawn(state, card) || muted(state, card) || disturbed) continue;
        if (!bannered.has(identity(card))) failures.push(`${where}: alert ${n} began to ask alone and rang no banner`);
      }
      if (!disturbed) for (const id of rang) {
        // A card asks until the On-call item is recorded as asking for its set, so one that began while it did not may ring.
        const carriedBefore = drawn(before, shiftNode) && !muted(before, shiftNode) && asks(before, shiftNode, SHIFT_SOURCE);
        if (id === shiftNode ? rules.sets.some(set => visible.rings.has(set.id)) : [...cardOf].some(([n, card]) => card === id && visible.cardNewly.has(n) && (!rules.setOf(n) || !carriedBefore || !setsBefore.has(rules.setOf(n)!.id) || ![...rules.setOf(n)!.members].some(m => askedBefore.has(m))))) continue;
        if (state.nodes.find(node => node.id === id)?.resourceId && (id === shiftNode || [...cardOf.values()].includes(id))) failures.push(`${where}: ${id === shiftNode ? 'the On-call item' : `the card of alert ${[...cardOf].find(([, card]) => card === id)?.[0]}`} rang without a ring of the rules`);
      }
      // No banner of something that still asks closed in a read without a new one.
      const closedNow = closed.filter(entry => entry.read === readNumber && !shown.some(other => other.read === readNumber && other.key.split(':')[1] === entry.key.split(':')[1]));
      if (closedNow.length && !bannered.size && [...visible.asking].some(n => entryOf(n))) {
        const stillAsking = closedNow.filter(entry => state.nodes.some(node => (node.resourceId ?? node.id) === entry.key.split(':')[1] && Object.values(node.attentionSources ?? {}).includes('input') && drawn(state, node.id) && !muted(state, node.id)));
        if (stillAsking.length) failures.push(`${where}: a banner closed while its item still asks`);
        else if (closedNow.some(entry => entry.key.split(':')[1] === identity(shiftNode)) && setMembers.length && !disturbed) failures.push(`${where}: the On-call item's banner closed while alerts of its sets ask`);
      }
      // The seen state: a ring brings the entry back unseen; without one an entry seen stays seen.
      const unseen = new Set(attentionItems(state.nodes).map(item => item.node.id));
      if (!disturbed && seenRead >= 0) for (const node of state.nodes.filter(entry => asks(state, entry.id, SHIFT_SOURCE) || asks(state, entry.id, ALERT_SOURCE))) {
        if (rang.has(node.id) && !unseen.has(node.id) && drawn(state, node.id)) failures.push(`${where}: ${node.title} rang but stays seen`);
        if (!rang.has(node.id) && unseen.has(node.id) && (node.attentionSeenVersion ?? -1) === (versions.get(node.id) ?? 0) && versions.get(node.id) !== undefined) failures.push(`${where}: ${node.title} came back unseen without a ring`);
      }
      askedBefore = visible.asking;
    }
  } finally {
    closeInvestigations(storage); await coordinator.close(); await resources.close(); store.close(); rmSync(directory, { recursive: true, force: true });
  }
  return failures;
}

test(`ONCALL-GROUP-03/-04 property: every alert that asks has an entry on the map, the banners are the rings of the rules, and nothing that asks loses its banner (${PROPERTY_SEEDS} seeds)`, async () => {
  assert.ok(Number.isInteger(PROPERTY_SEEDS) && PROPERTY_SEEDS >= 1, `ACT_PROPERTY_SEEDS must be a whole number of seeds, not ${process.env.ACT_PROPERTY_SEEDS}`);
  const failures: string[] = [];
  for (let seed = 1; seed <= PROPERTY_SEEDS; seed++) failures.push(...await propertyRun(seed));
  assert.deepEqual(failures.slice(0, 8), []);
});

