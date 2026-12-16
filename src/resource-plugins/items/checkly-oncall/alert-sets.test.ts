import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore, WorkspaceControl } from '../../../../packages/core/control.ts';
import { providerAttentionCommand } from '../../../../packages/workspace-service/resources.ts';
import { attentionItems, attentionReceipt } from '../../../graph/attention.ts';
import type { OncallAlertGroup } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { BURST_WINDOW_MS, advanceSets, askingSets, carriedSetOf, emptySets, followMap, withCards } from './alert-sets.ts';
import type { SetsMemory } from './alert-sets.ts';
import { alertSnapshot, askingMemory, asksMe, shiftAttention } from './labels.ts';
import type { AskingMemory } from './labels.ts';
import { setsAfter } from './connector.ts';
import type { OncallLists } from './reads.ts';
import type { PluginStorage } from '../../../../packages/plugin-sdk/host.ts';

const T0 = Date.parse('2026-12-16T10:00:00Z'), MINUTE = 60_000;
const ALERT = 'provider:checkly-oncall.alert', SHIFT = 'provider:checkly-oncall.shift';
const gid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
type Alert = { priority: string | null; state: 'FIRING' | 'ACKNOWLEDGED' | 'RESOLVED'; firedAt: number; acknowledgedAt?: number; snoozedUntil?: number; incident?: string; card: boolean };

/** One connection read by the minute, in the order of the app: the On-call item reads and is written first, then the pass over the
 * map notes what it records, then the cards read, then the next pass notes what they raised. The cards and the On-call item take
 * their Needs me from the same functions the connectors use, applied through the real workspace commands. */
class World {
  alerts = new Map<number, Alert>();
  onCall = true;
  incidents = new Set<string>();
  complete = true;
  memory: SetsMemory = emptySets();
  now = T0;
  control = new WorkspaceControl(new MemoryStore());
  cardMemory = new Map<number, AskingMemory>();
  /** The On-call item's own data, as its last accepted write left it. */
  shiftData: { periods: Record<string, string>; event?: string; rings?: Record<string, string> } = { periods: {} };
  /** The workspace refuses the On-call item's next writes. */
  refuse = false;
  /** Per read: the items whose Needs me alerted. */
  banners: string[][] = [];
  async setup() { await this.apply({ type: 'item.add', id: 'shift', resourceId: 'shift-r', pluginId: 'workspace.note', title: 'On-call', data: { text: 'On-call' }, position: { x: 0, y: 0 } }); }
  async apply(command: unknown) { return this.control.apply(command, (await this.control.read()).revision); }
  group(n: number): OncallAlertGroup {
    const alert = this.alerts.get(n)!, iso = (at?: number) => at === undefined ? null : new Date(at).toISOString();
    return { id: gid(n), state: alert.state, priority: alert.priority, title: `Alert ${n}`, firingCount: 1, alertCount: 1, firedAt: iso(alert.firedAt)!, lastFiredAt: iso(alert.firedAt)!,
      acknowledgedAt: iso(alert.acknowledgedAt), snoozedUntil: iso(alert.snoozedUntil), alertSources: [{ sourceType: 'CHECKLY', name: 'Checkout API' }] } as unknown as OncallAlertGroup;
  }
  add(n: number, alert: Partial<Alert> = {}) { this.alerts.set(n, { priority: 'P3', state: 'FIRING', firedAt: this.now, card: true, ...alert }); }
  set(n: number, change: Partial<Alert>) { this.alerts.set(n, { ...this.alerts.get(n)!, ...change }); }
  cards() { return [...this.alerts].filter(([, alert]) => alert.card).map(([n]) => gid(n)); }
  /** `early`: the cards read once more before the On-call item, as a card whose poll falls due first does. */
  async read(advance = MINUTE, early = false) {
    this.now += advance;
    const before = new Map((await this.control.read()).nodes.map(node => [node.id, node.attentionVersion ?? 0]));
    const open = [...this.alerts].filter(([, alert]) => alert.state !== 'RESOLVED');
    if (this.complete) this.memory = advanceSets(this.memory, { at: this.now, complete: true, openIncidents: [...this.incidents],
      alerts: open.map(([n, alert]) => { const group = this.group(n); return { groupId: group.id, priority: group.priority ?? null, firedAt: group.firedAt, title: group.title, source: 'Checkout API',
        acknowledgedAt: group.acknowledgedAt, snoozedUntil: group.snoozedUntil, asking: asksMe(group, this.onCall, this.now), incidentIds: alert.incident ? [alert.incident] : [] }; }) });
    this.memory = withCards(this.memory, this.cards());
    if (early) await this.paintCards();
    await this.paintShift();
    await this.follow();
    await this.paintCards();
    await this.follow();
    const after = await this.control.read();
    this.banners.push(after.nodes.filter(node => (node.attentionVersion ?? 0) > (before.get(node.id) ?? 0)).map(node => node.id));
  }
  async paintShift() {
    const open = [...this.alerts].filter(([, alert]) => alert.state !== 'RESOLVED').map(([n]) => this.group(n));
    const shift = shiftAttention({ me: { onCall: this.onCall, currentAssignments: [], asOf: '' } as never, onCalls: [], groups: open, incidents: [], alertsOnMap: 'paging' }, this.now, this.shiftData,
      [...this.alerts].filter(([, alert]) => !alert.card).map(([n]) => gid(n)), askingSets(this.memory));
    if (this.refuse) return;
    const state = await this.control.read(), command = providerAttentionCommand(state.nodes.find(node => node.id === 'shift'), 'shift', SHIFT, shift);
    if (command) await this.apply(command);
    this.shiftData = { periods: shift.periods, rings: shift.rings, ...(shift.event ? { event: shift.event } : {}) };
  }
  /** The pass over the map: what the On-call item is recorded as asking for, and which cards ask for themselves. */
  async follow() {
    const state = await this.control.read(), shift = state.nodes.find(node => node.id === 'shift')!;
    const recorded = !shift.archivedAt && shift.attentionSources?.[SHIFT] === 'input' ? this.shiftData.rings ?? {} : {};
    const unraised = new Set(!shift.archivedAt && shift.attentionSources?.[SHIFT] !== 'input' && shift.attentionEvents?.[SHIFT] ? [shift.attentionEvents[SHIFT]] : []);
    const askingCards = new Set(state.nodes.filter(node => node.id.startsWith('card-') && !node.archivedAt && node.attentionSources?.[ALERT] === 'input').map(node => gid(Number(node.id.slice(5)))));
    const next = followMap(this.memory, recorded, askingCards, this.now, unraised);
    this.memory = next.memory;
    if (next.rang) { await this.paintShift(); await this.follow(); }
  }
  async paintCards() {
    for (const [n, alert] of this.alerts) {
      const id = `card-${n}`;
      let state = await this.control.read();
      if (!alert.card) { if (state.nodes.some(node => node.id === id && !node.archivedAt)) await this.apply({ type: 'node.archive', id }); continue; }
      if (!state.nodes.some(node => node.id === id)) state = await this.apply({ type: 'item.add', id, resourceId: `r-${n}`, pluginId: 'workspace.note', title: `Alert ${n}`, data: { text: `Alert ${n}` }, position: { x: 0, y: 0 } });
      else if (state.nodes.find(node => node.id === id)!.archivedAt) state = await this.apply({ type: 'node.restore', id });
      const carried = carriedSetOf(this.memory, gid(n));
      const snapshot = alertSnapshot(this.group(n), { onCall: this.onCall, now: this.now + 7_000, memory: this.cardMemory.get(n) ?? {}, ...(carried ? { carried } : {}) });
      if (snapshot.dataPatch) this.cardMemory.set(n, askingMemory({ ...this.cardMemory.get(n), ...snapshot.dataPatch } as never));
      const command = providerAttentionCommand(state.nodes.find(node => node.id === id), id, ALERT, snapshot);
      if (command) await this.apply(command);
    }
  }
  async asking() { return (await this.control.read()).nodes.filter(node => !node.archivedAt && Object.values(node.attentionSources ?? {}).includes('input')); }
  async notes() { return Object.fromEntries((await this.asking()).map(node => [node.id, Object.values(node.attentionNotes ?? {})[0]])); }
  lastBanners() { return [...this.banners.at(-1) ?? []].sort(); }
  async unseen() { return attentionItems((await this.control.read()).nodes).map(item => item.node.id).sort(); }
}
const world = async () => { const value = new World(); await value.setup(); return value; };

test('alerts that begin to ask over several reads form a burst on the fifth: it rings on the On-call item, and the cards that asked alone fall silent after it', async () => {
  const w = await world();
  for (const n of [1, 2, 3]) w.add(n);
  await w.read();
  assert.deepEqual(w.lastBanners(), ['card-1', 'card-2', 'card-3'], 'three alerts alone ring three times');
  w.add(4); w.add(5, { priority: 'P2' });
  await w.read();
  assert.equal(w.memory.sets.length, 1); assert.equal(w.memory.sets[0].members.length, 5);
  assert.deepEqual(w.lastBanners(), ['shift'], 'a set that forms rings, also when some of its alerts rang on their cards before; the new cards never ring');
  assert.deepEqual(await w.notes(), { shift: '5 alerts firing · P2' });
  w.add(6); await w.read();
  assert.deepEqual(w.lastBanners(), [], 'a change of the number rings nothing');
  assert.deepEqual(await w.notes(), { shift: '6 alerts firing · P2' });
});

test('a burst in one read rings once on the On-call item; an acknowledged alert changes the note only and the entry stays seen; a P1 joining P3s rings again, unseen; a P2 after it rings nothing', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5, 6, 7]) w.add(n, { firedAt: T0 + n * 1000 });
  await w.read();
  assert.deepEqual(w.lastBanners(), ['shift'], 'one ring for seven alerts');
  assert.deepEqual(await w.notes(), { shift: '7 alerts firing · P3' });
  await w.apply({ type: 'attention.acknowledge', ...attentionReceipt((await w.control.read()).nodes, 'shift') });
  assert.deepEqual(await w.unseen(), [], 'seen');
  w.set(1, { state: 'ACKNOWLEDGED', acknowledgedAt: w.now + 30_000 }); await w.read();
  assert.deepEqual(w.lastBanners(), []); assert.deepEqual(await w.notes(), { shift: '6 alerts firing · P3' });
  assert.deepEqual(await w.unseen(), [], 'a smaller number keeps it seen');
  w.add(8, { priority: 'P1' }); await w.read();
  assert.deepEqual(w.lastBanners(), ['shift'], 'a P1 joining a set of P3s rings');
  assert.deepEqual(await w.unseen(), ['shift'], 'and comes back unseen');
  assert.deepEqual(await w.notes(), { shift: '7 alerts firing · P1' });
  w.add(9, { priority: 'P2' }); await w.read();
  assert.deepEqual(w.lastBanners(), [], 'a P2 after a P1 rings nothing');
});

test('an alert firing again while nothing else of the set asks rings; a snooze ending while another asks does not; off call and on again rings once', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000 });
  await w.read();
  for (const n of [1, 2, 3, 4, 5]) w.set(n, { state: 'ACKNOWLEDGED', acknowledgedAt: w.now + 1000 });
  await w.read();
  assert.deepEqual(await w.notes(), {}, 'all acknowledged: nothing asks');
  w.set(3, { state: 'FIRING' }); await w.read();
  assert.deepEqual(w.lastBanners(), ['shift'], 'firing again while nothing else of the set asks rings, on the On-call item');
  assert.deepEqual(await w.notes(), { shift: '1 alert firing · P3' }, 'the On-call item asks also when only one still asks');
  w.set(4, { state: 'FIRING', snoozedUntil: w.now + 10 * MINUTE }); await w.read();
  assert.deepEqual(w.lastBanners(), [], 'snoozed: it does not ask');
  await w.read(10 * MINUTE);
  assert.deepEqual(w.lastBanners(), [], 'its snooze ended while another alert of the set asks: no ring');
  assert.deepEqual(await w.notes(), { shift: '2 alerts firing · P3' });
  w.onCall = false; await w.read();
  assert.deepEqual(await w.notes(), {}, 'off call nothing asks');
  w.onCall = true; await w.read();
  assert.deepEqual(w.lastBanners(), ['shift'], 'on call again: the set rings once');
});

test('the On-call item off the map: the cards ask for themselves; back on the map it rings and takes them back; with no card the On-call item still asks', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000, card: n <= 3 });
  await w.read();
  assert.deepEqual(await w.notes(), { shift: '5 alerts firing · P3' }, 'the alerts without a card are counted by the On-call item, once');
  await w.apply({ type: 'node.archive', id: 'shift' }); await w.read();
  assert.deepEqual(w.lastBanners(), ['card-1', 'card-2', 'card-3'], 'nothing carries them: each card asks for itself and may ring again');
  assert.deepEqual(Object.keys(await w.notes()).sort(), ['card-1', 'card-2', 'card-3']);
  await w.apply({ type: 'node.restore', id: 'shift' }); await w.read();
  assert.deepEqual(w.lastBanners(), ['shift'], 'taken back from its cards, the On-call item rings');
  assert.deepEqual(await w.notes(), { shift: '5 alerts firing · P3' }, 'and the cards fall silent after it is recorded');
  await w.read();
  assert.deepEqual(w.lastBanners(), [], 'once');
});

test('a write of the On-call item that is refused leaves the cards asking; the set rings once it is written', async () => {
  const w = await world();
  w.refuse = true;
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000 });
  await w.read();
  assert.deepEqual(w.lastBanners(), ['card-1', 'card-2', 'card-3', 'card-4', 'card-5'], 'the On-call item is not recorded as asking: each card asks');
  w.refuse = false; await w.read();
  assert.deepEqual(w.lastBanners(), ['shift']); assert.deepEqual(await w.notes(), { shift: '5 alerts firing · P3' });
  await w.read();
  assert.deepEqual(w.lastBanners(), []);
});

test('an incident declared in the middle of a burst makes it the incident\'s set; alerts of the incident join it; two alerts of an incident form a set, which rings', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000 });
  await w.read();
  w.incidents.add('inc-1'); w.set(2, { incident: 'inc-1' }); w.add(6, { incident: 'inc-1' }); await w.read(10 * MINUTE);
  assert.equal(w.memory.sets.length, 1); assert.equal(w.memory.sets[0].incidentId, 'inc-1'); assert.equal(w.memory.sets[0].members.length, 6, 'the burst closed, but the incident\'s alert joins');
  w.incidents.add('inc-2'); w.add(7, { incident: 'inc-2' }); await w.read();
  assert.equal(w.memory.sets.length, 1, 'one alert of an incident stays alone'); assert.deepEqual(w.lastBanners(), ['card-7']);
  w.add(8, { incident: 'inc-2' }); await w.read();
  assert.equal(w.memory.sets.length, 2); assert.deepEqual(w.memory.sets[1].members, [gid(7), gid(8)]);
  assert.deepEqual(w.lastBanners(), ['shift'], 'the new set rings, though card 7 rang alone before');
  assert.deepEqual(await w.notes(), { shift: '8 alerts firing · P3' }, 'one entry for both sets');
});

test('a closed burst takes no more; a set ends when all its alerts are resolved and an alert after it is on its own; a stale list keeps the sets', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n);
  await w.read();
  await w.read(BURST_WINDOW_MS + MINUTE);
  w.add(6); await w.read();
  assert.equal(w.memory.sets[0].members.length, 5, 'five quiet minutes closed the burst');
  assert.deepEqual(w.lastBanners(), ['card-6'], 'the alert after it asks alone');
  w.complete = false; for (const n of [1, 2, 3, 4, 5]) w.set(n, { state: 'RESOLVED' });
  w.memory = withCards(w.memory, w.cards());
  assert.equal(w.memory.sets.length, 1, 'a list that could not be read resolves nothing');
  w.complete = true; await w.read();
  assert.equal(w.memory.sets.length, 0, 'every alert resolved: the set ended');
});

test('a restart between two reads changes nothing: the memory is plain data', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5, 6]) w.add(n);
  await w.read();
  w.memory = JSON.parse(JSON.stringify(w.memory));
  await w.read(); await w.read();
  assert.deepEqual(w.banners.slice(1), [[], []]);
});

test('storage that fails leaves every alert asking for itself; a list kept from an earlier read resolves nothing', () => {
  const group = (n: number) => ({ id: gid(n), state: 'FIRING', priority: 'P3', title: `Alert ${n}`, firingCount: 1, alertCount: 1, firedAt: new Date(T0).toISOString(), lastFiredAt: new Date(T0).toISOString(), acknowledgedAt: null, snoozedUntil: null, alertSources: [] }) as unknown as OncallAlertGroup;
  const lists = (at: number, groups: OncallAlertGroup[], paused = false): OncallLists => ({ readAt: at, me: { onCall: true, currentAssignments: [], asOf: '' } as never, onCalls: [], groups, incidents: [], incidentGroups: {},
    ...(paused ? { paused: [{ list: 'groups' as const, error: 'The list could not be read.', readAt: T0 }] } : {}) });
  const failing = { get: () => { throw new Error('disk full'); }, put: () => { throw new Error('disk full'); } } as unknown as PluginStorage;
  assert.equal(setsAfter(failing, 'acme', lists(T0, [1, 2, 3, 4, 5].map(group)), T0), undefined, 'undecided: alone');
  const kept = new Map<string, unknown>(), storage = { get: (_: string, key: string) => kept.has(key) ? { value: kept.get(key) } : undefined, put: (_: string, key: string, value: unknown) => { kept.set(key, value); } } as unknown as PluginStorage;
  assert.equal(setsAfter(storage, 'acme', lists(T0, [1, 2, 3, 4, 5].map(group)), T0)?.sets.length, 1);
  assert.equal(setsAfter(storage, 'acme', lists(T0 + MINUTE, [], true), T0 + MINUTE)?.sets.length, 1, 'a paused list resolves nothing');
  assert.equal(setsAfter(storage, 'acme', lists(T0 + 2 * MINUTE, []), T0 + 2 * MINUTE)?.sets.length, 0, 'a fresh list without them: resolved, the set ended');
  let advanced = 0;
  setsAfter(storage, 'acme', lists(T0 + 2 * MINUTE, []), T0 + 2 * MINUTE, () => advanced++);
  assert.equal(advanced, 0, 'one advance per read');
});

test('a burst whose alerts are linked to two open incidents is the set of the incident most of them are linked to', () => {
  const alert = (n: number, incident: string) => ({ groupId: gid(n), priority: 'P3', firedAt: new Date(T0).toISOString(), title: `Alert ${n}`, source: 'Shop API', asking: true, incidentIds: [incident] });
  const memory = advanceSets(emptySets(), { at: T0, complete: true, openIncidents: ['inc-a', 'inc-b'], alerts: [alert(1, 'inc-a'), ...[2, 3, 4, 5, 6].map(n => alert(n, 'inc-b'))] });
  assert.deepEqual(memory.sets.map(set => [set.incidentId, set.members.length]), [['inc-b', 6]]);
});

test('a card read before the On-call item in a read where its set rings again stays silent: the set is carried while the On-call item asks for it, under any ring', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000 });
  await w.read();
  w.add(6, { priority: 'P1' }); await w.read(MINUTE, true);
  assert.deepEqual(w.lastBanners(), ['shift'], 'the P1 rings on the On-call item only');
  assert.deepEqual(await w.notes(), { shift: '6 alerts firing · P1' });
});

test('an On-call item whose entry was cleared while its set still asks takes it back with a new ring, as the workspace raises no event twice', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000, card: false });
  await w.read();
  const shift = (await w.control.read()).nodes.find(node => node.id === 'shift');
  await w.apply(providerAttentionCommand(shift, 'shift', SHIFT, { attentionReason: null }));
  assert.deepEqual(await w.notes(), {});
  await w.read();
  assert.deepEqual(w.lastBanners(), ['shift']); assert.deepEqual(await w.notes(), { shift: '5 alerts firing · P3' });
});

test('an alert of the incident that joins its burst counts as one that began: the burst stays open five minutes after it', async () => {
  const w = await world();
  for (const n of [1, 2, 3, 4, 5]) w.add(n, { firedAt: T0 + n * 1000 });
  await w.read();
  w.incidents.add('inc-1'); w.set(2, { incident: 'inc-1' }); await w.read(3 * MINUTE);
  w.add(6, { incident: 'inc-1' }); await w.read();
  w.add(7); await w.read(4 * MINUTE);
  assert.deepEqual(w.memory.sets.map(set => set.members.length), [7], 'alert 7 began four minutes after alert 6 joined');
});
