import { randomUUID } from 'node:crypto';
import type { WorkspaceServices } from '../../../../packages/plugin-sdk/host.ts';
import type { WorkspaceCommand, WorkspaceState } from '../../../../packages/core/control.ts';
import { stableUuid } from '../../../../packages/workspace-service/resources.ts';
import { isArchived, isDrawn, isOffMap } from '../../../graph/archive.ts';
import { isMuted, mutedProjectIds } from '../../../graph/mute.ts';
import { ITEM_GAP, layoutFootprints } from '../../../graph/movement.ts';
import { itemFootprint } from '../../../graph/footprints.ts';
import type { JsonObject, JsonValue } from '../../types.ts';
import { ALERT_TYPE, INCIDENT_TYPE, SHIFT_TYPE } from './definition.ts';
import { alertsOnMap, incidentsOnMap, setsAfter } from './connector.ts';
import { cardTitle } from './labels.ts';
import type { OncallLists } from './reads.ts';
import { columnSlot, placementDecisions, placementKey } from './placement.ts';
import { askingSets, carriedSetOf, emptySets, followMap, withCards } from './alert-sets.ts';
import type { SetsMemory } from './alert-sets.ts';
import { ALERT_SETS } from './investigation-store.ts';
import type { Placed } from './placement.ts';

const COLUMN_GAP = 40, TICK_MS = 60_000, SETTLE_MS = 1_500, SHIFT_SOURCE = `provider:${SHIFT_TYPE}`, ALERT_SOURCE = `provider:${ALERT_TYPE}`;
/** An On-call item that only muted projects show is passed over at the longest step of a provider cadence (MAP-25). */
const MUTED_STEP_MS = 10 * TICK_MS;
/** What was decided and placed is kept per connection, so an On-call item deleted and added again places nothing twice (ONCALL-MAP-04). */
const DECIDED = 'decided', PLACED = 'placed';
type Node = WorkspaceState['nodes'][number];
const keyOf = (state: WorkspaceState, node: Node) => {
  const resource = state.resources.find(entry => entry.id === node.resourceId);
  if (resource?.pluginId === ALERT_TYPE) return { connectionId: resource.connectionId, key: placementKey({ kind: 'alert', id: String(resource.data.groupId).toLowerCase() }) };
  if (resource?.pluginId === INCIDENT_TYPE) return { connectionId: resource.connectionId, key: placementKey({ kind: 'incident', id: String(resource.data.incidentId).toLowerCase() }) };
  return undefined;
};
/** Map items of alert groups and incidents of one connection, by placement key. */
function cardsOf(state: WorkspaceState, connectionId: string | undefined) {
  const cards = new Map<string, Node>();
  for (const node of state.nodes) { const found = keyOf(state, node); if (found && found.connectionId === connectionId && (!cards.has(found.key) || !isArchived(node, state.nodes))) cards.set(found.key, node); }
  return cards;
}

/** Places the cards that appear by themselves beside each On-call item, once (ONCALL-MAP-03, -04, -05), and puts a card on
 * the map when the person asks (ONCALL-MAP-06). Reads go through the item's own snapshot, so no list is read twice. */
export class OncallCoordinator {
  private workspace: WorkspaceServices;
  private settings: () => JsonObject;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private again = false;
  private abort = new AbortController();
  /** Per connection, the alert groups the last pass left without a card because of the limit; the On-call item asks for them. */
  private overLimit: Map<string, readonly string[]>;
  private now: () => number;
  /** When each On-call item, by node id, was last passed over. */
  private passedAt = new Map<string, number>();
  /** Per connection, the set each card of an asking set raised nothing for when the cards last read: '' for none. */
  private painted = new Map<string, Map<string, string>>();
  constructor(workspace: WorkspaceServices, settings: () => JsonObject, overLimit = new Map<string, readonly string[]>(), now = Date.now) { this.workspace = workspace; this.settings = settings; this.overLimit = overLimit; this.now = now; }

  start() { this.abort = new AbortController(); this.schedule(0); }
  observe() { if (!this.abort.signal.aborted) this.schedule(SETTLE_MS); }
  async close() { this.abort.abort(); clearTimeout(this.timer); this.timer = undefined; await this.running?.catch(() => {}); }
  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.run().catch(() => {}).finally(() => { if (!this.abort.signal.aborted && !this.timer) this.schedule(TICK_MS); }); }, delay);
    this.timer.unref?.();
  }
  /** One pass over every On-call item on the map; resolves when it is done. */
  async run(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = this.pass().finally(() => { this.running = undefined; });
    await this.running;
    if (this.again) { this.again = false; await this.run(); }
  }
  /** A pass that fails is dropped whole; the next one starts afresh. Nothing of the provider's answer is logged. */
  private async pass() {
    try { await this.passOver(); } catch { /* The next tick tries again. */ }
  }
  private async passOver() {
    if (!this.workspace.allowed()) return;
    const state = await this.workspace.control.read();
    const shifts = state.nodes.filter(node => isDrawn(node, state.nodes) && state.resources.find(resource => resource.id === node.resourceId)?.pluginId === SHIFT_TYPE);
    const quiet = mutedProjectIds(state.nodes), now = this.now(), read = new Map<string, OncallLists>();
    for (const shift of shifts) {
      if (this.abort.signal.aborted) return;
      const muted = quiet.size > 0 && state.nodes.filter(node => node.resourceId === shift.resourceId).every(alias => isOffMap(alias, state.nodes) || isMuted(alias, state.nodes, quiet));
      if (muted && now - (this.passedAt.get(shift.id) ?? Number.NEGATIVE_INFINITY) < MUTED_STEP_MS) continue;
      this.passedAt.set(shift.id, now);
      const connectionId = state.resources.find(resource => resource.id === shift.resourceId)?.connectionId;
      let lists: OncallLists | undefined;
      try {
        const snapshot = await this.workspace.resources.read(shift.id, false, this.abort.signal, true);
        if (snapshot.stale) continue;
        lists = snapshot.detail?.lists as unknown as OncallLists | undefined;
      } catch { continue; }
      if (lists && !lists.featureOff) await this.placeFor(shift.id, lists).catch(() => {});
      if (connectionId && lists) read.set(connectionId, lists);
    }
    const connections = new Set([...read.keys(), ...this.workspace.storage.list(ALERT_SETS).map(record => record.key)]);
    for (const connectionId of connections) if (!this.abort.signal.aborted) await this.followSets(connectionId, read.get(connectionId)).catch(() => {});
  }
  /** ONCALL-GROUP-02 to -04: the alert sets follow the minute read, the cards on the map and what the map records of the On-call
   * items. A card of a set falls silent only once an On-call item of the connection, drawn and not muted, is recorded as asking
   * for the set with its ring; when that ends in any way, the card asks again. Cards whose part changed read again from the lists
   * of the minute, so no list is read twice; without an On-call item on the map they read their own group. */
  private async followSets(connectionId: string, lists: OncallLists | undefined) {
    const storage = this.workspace.storage;
    let saved: SetsMemory | undefined;
    try { saved = lists ? setsAfter(storage, connectionId, lists, this.now()) : { ...emptySets(), ...storage.get(ALERT_SETS, connectionId)?.value as unknown as SetsMemory | undefined }; } catch { return; }
    if (!saved || !saved.sets.length && !this.painted.get(connectionId)?.size) return;
    let state = await this.workspace.control.read(), next = this.onMap(state, connectionId, saved);
    if (next.rang) {
      // A set taken back from its cards rings on the On-call item first; its cards fall silent once that is recorded.
      try { storage.put(ALERT_SETS, connectionId, next.memory as unknown as JsonValue); } catch { return; }
      for (const shift of this.shiftsOf(state, connectionId)) await this.workspace.resources.read(shift.id, true, this.abort.signal, true).catch(() => {});
      state = await this.workspace.control.read(); next = this.onMap(state, connectionId, next.memory);
    }
    const memory = next.memory, shape = (value: SetsMemory) => JSON.stringify([value.cards, value.carried, value.sets.map(set => [set.id, set.lead, set.ring, Boolean(set.released)])]);
    if (shape(memory) !== shape(saved)) try { storage.put(ALERT_SETS, connectionId, memory as unknown as JsonValue); } catch { return; }
    // The On-call item's line of a set names the alert that carries it (ONCALL-GROUP-08): a new lead reads it again from the lists of the minute.
    const leads = (value: SetsMemory) => JSON.stringify(value.sets.map(set => [set.id, set.lead]));
    if (leads(memory) !== leads(saved)) for (const shift of this.shiftsOf(state, connectionId)) await this.workspace.resources.read(shift.id, true, this.abort.signal, true).catch(() => {});
    const members = askingSets(memory).flatMap(ask => ask.asking), now = new Map(members.map(groupId => [groupId, carriedSetOf(memory, groupId) ?? ''])), before = this.painted.get(connectionId);
    this.painted.set(connectionId, now);
    // Resolved alerts are left out: their cards are not in the open list, so reading them would ask the provider.
    const changed = new Set([...now].filter(([groupId, set]) => before?.get(groupId) !== set).map(([groupId]) => groupId));
    for (const [groupId, set] of before ?? []) if (set && !now.has(groupId) && !memory.sets.some(entry => entry.resolved.includes(groupId))) changed.add(groupId);
    const cards = cardsOf(state, connectionId);
    for (const groupId of changed) {
      const card = cards.get(`alert:${groupId}`);
      if (card && isDrawn(card, state.nodes)) await this.workspace.resources.read(card.id, true, this.abort.signal, true).catch(() => {});
    }
  }
  /** The On-call items of a connection that are drawn and not muted. */
  private shiftsOf(state: WorkspaceState, connectionId: string) {
    const quiet = mutedProjectIds(state.nodes), ids = new Set(state.resources.filter(resource => resource.pluginId === SHIFT_TYPE && resource.connectionId === connectionId).map(resource => resource.id));
    return state.nodes.filter(node => ids.has(node.resourceId ?? '') && isDrawn(node, state.nodes) && !isMuted(node, state.nodes, quiet));
  }
  /** The sets after what the map shows now: the cards, the rings the On-call items are recorded as asking for, and the cards that ask. */
  private onMap(state: WorkspaceState, connectionId: string, saved: SetsMemory) {
    const quiet = mutedProjectIds(state.nodes), cardsByKey = cardsOf(state, connectionId), recorded: Record<string, string> = {}, askingCards = new Set<string>(), unraised = new Set<string>();
    for (const shift of this.shiftsOf(state, connectionId)) {
      const rings = state.resources.find(resource => resource.id === shift.resourceId)?.data.askingSets, event = shift.attentionEvents?.[SHIFT_SOURCE];
      if (shift.attentionSources?.[SHIFT_SOURCE] !== 'input' && event) unraised.add(event);
      if (shift.attentionSources?.[SHIFT_SOURCE] !== 'input' || !rings || typeof rings !== 'object' || Array.isArray(rings)) continue;
      for (const [setId, ring] of Object.entries(rings)) if (typeof ring === 'string') recorded[setId] = ring;
    }
    const cards: string[] = [];
    for (const [key, node] of cardsByKey) {
      if (!key.startsWith('alert:') || !isDrawn(node, state.nodes)) continue;
      cards.push(key.slice('alert:'.length));
      if (!isMuted(node, state.nodes, quiet) && node.attentionSources?.[ALERT_SOURCE] === 'input') askingCards.add(key.slice('alert:'.length));
    }
    return followMap(withCards(saved, cards), recorded, askingCards, this.now(), unraised);
  }
  /** Each card is its own envelope, so a card the workspace refuses blocks no other; a refused card counts as decided. */
  private async placeFor(shiftId: string, lists: OncallLists) {
    const settings = this.settings(), storage = this.workspace.storage;
    const first = await this.workspace.control.read(), anchor = first.nodes.find(node => node.id === shiftId), owner = first.resources.find(entry => entry.id === anchor?.resourceId);
    if (!anchor || !owner?.connectionId || !isDrawn(anchor, first.nodes)) return;
    const key = owner.connectionId;
    const decided = new Set((storage.get(DECIDED, key)?.value as string[] | undefined) ?? []), placed = (storage.get(PLACED, key)?.value as string[] | undefined) ?? [];
    const cards = cardsOf(first, owner.connectionId);
    const openPlaced = placed.filter(key => { const card = cards.get(key); return key.startsWith('alert:') && card && isDrawn(card, first.nodes) && !card.completedAt; }).length;
    const { place, decide, overLimit } = placementDecisions({ lists, alertsOnMap: alertsOnMap(settings), incidentsOnMap: incidentsOnMap(settings), decided, onMap: new Set(cards.keys()), openPlaced });
    const before = this.overLimit.get(key) ?? [];
    if (overLimit.join() !== before.join()) {
      if (overLimit.length) this.overLimit.set(key, overLimit); else this.overLimit.delete(key);
      // The lists are cached for the minute, so this read of the On-call item asks the provider nothing.
      await this.workspace.resources.read(shiftId, true, this.abort.signal, true).catch(() => {});
    }
    const created: string[] = [], added: string[] = [];
    for (const entry of place) {
      if (this.abort.signal.aborted) break;
      for (let attempt = 0; attempt < 3; attempt++) {
        const state = await this.workspace.control.read(), shift = state.nodes.find(node => node.id === shiftId), resource = state.resources.find(item => item.id === shift?.resourceId);
        if (!shift || !resource || !isDrawn(shift, state.nodes) || cardsOf(state, resource.connectionId).has(placementKey(entry))) break;
        const commands = this.cards(state, shift, resource.connectionId, [entry], lists);
        try {
          await this.workspace.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'system', id: 'providers' }, commands });
          added.push(placementKey(entry)); created.push(...commands.flatMap(command => command.type === 'item.create' ? [command.id] : []));
          break;
        } catch (error) { if ((error as { code?: string }).code !== 'REVISION_CONFLICT') break; }
      }
    }
    if (!decide.length) return;
    storage.transaction(() => { storage.put(DECIDED, key, [...decided, ...decide]); if (added.length) storage.put(PLACED, key, [...placed, ...added]); });
    if (!created.length) return;
    await this.workspace.broadcast();
    for (const id of created) void this.workspace.resources.read(id, false, this.abort.signal, true).catch(() => {});
  }
  /** The item.create commands for `place`, in a column right of `anchor` (incidents one column further), linked from it. Each
   * goes to the first free place of its column by the card's own size and the map's gap, by the layout rule every move
   * follows. The host keeps a created item clear of a project's anchor too, which is not drawn once the project has items;
   * the move after each creation puts the card back in its place in the column, so no hidden anchor leaves a gap. */
  private cards(state: WorkspaceState, anchor: Node, connectionId: string | undefined, place: readonly Placed[], lists: OncallLists, column = { alert: 1, incident: 2 }): WorkspaceCommand[] {
    const registry = this.workspace.control.registry, layout = this.workspace.store.readMapLayout?.(), sizes = layout?.sizes ?? {};
    const boxes = layoutFootprints(state.nodes, state.resources, registry, sizes), from = itemFootprint(anchor, state.resources, registry, sizes);
    const sizeOf = (pluginId: string) => { const { width, height } = itemFootprint({ id: '', title: '', resourceId: pluginId, position: { x: 0, y: 0 } } as Node, [{ id: pluginId, pluginId, schemaVersion: 1, title: '', data: {} }], registry, sizes); return { width, height }; };
    const card = { alert: sizeOf(ALERT_TYPE), incident: sizeOf(INCIDENT_TYPE) };
    const cards = cardsOf(state, connectionId), commands: WorkspaceCommand[] = [], added = new Map<string, string>();
    for (const entry of place) {
      const key = placementKey(entry), id = stableUuid(`${anchor.id}:${key}:node`);
      const size = card[entry.kind], x = from.x + from.width / 2 + COLUMN_GAP + card.alert.width / 2 + (column[entry.kind] - 1) * (card.alert.width + COLUMN_GAP) + (size.width - card.alert.width) / 2;
      const position = columnSlot(boxes, x, from.y - from.height / 2 + size.height / 2, size, ITEM_GAP, layout?.snap);
      boxes.push({ id, ...position, ...size });
      const group = entry.kind === 'alert' ? lists.groups.find(item => item.id === entry.id) : undefined, incident = entry.kind === 'incident' ? lists.incidents.find(item => item.id === entry.id) : undefined;
      const related = entry.kind === 'alert'
        ? lists.incidents.filter(item => lists.incidentGroups[item.id]?.includes(entry.id)).map(item => placementKey({ kind: 'incident', id: item.id }))
        : (lists.incidentGroups[entry.id] ?? []).map(groupId => placementKey({ kind: 'alert', id: groupId }));
      const links = [{ otherId: anchor.id, kind: 'reference' as const, newItemIs: 'target' as const },
        ...related.flatMap(other => { const node = added.get(other) ?? cards.get(other)?.id; return node && (added.has(other) || isDrawn(cards.get(other)!, state.nodes)) ? [{ otherId: node, kind: 'reference' as const, newItemIs: 'source' as const }] : []; })].slice(0, 8);
      const pluginId = entry.kind === 'alert' ? ALERT_TYPE : INCIDENT_TYPE;
      commands.push({ type: 'item.create', id, resource: { id: stableUuid(`${anchor.id}:${key}:resource`), pluginId, schemaVersion: registry.get(pluginId)?.schemaVersion ?? 1,
        title: entry.kind === 'alert' ? cardTitle(group?.title, 'Alert') : cardTitle(incident && `INC-${incident.number} ${incident.name}`, 'Incident'),
        data: entry.kind === 'alert' ? { groupId: entry.id } : { incidentId: entry.id }, ...(connectionId ? { connectionId } : {}) }, ...(anchor.projectId ? { projectId: anchor.projectId } : {}), position, links }, { type: 'node.move', id, position });
      added.set(key, id);
    }
    return commands;
  }
  /** ONCALL-MAP-06: the card of an alert group or incident, placed beside `anchorId` unless it is on the map already. */
  async show(anchorId: string, entry: Placed): Promise<{ nodeId: string }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await this.workspace.control.read(), anchor = state.nodes.find(node => node.id === anchorId), resource = state.resources.find(item => item.id === anchor?.resourceId);
      if (!anchor || !resource) throw new Error('Open the item again: it is no longer on the map.');
      const existing = cardsOf(state, resource.connectionId).get(placementKey(entry));
      if (existing && isDrawn(existing, state.nodes)) return { nodeId: existing.id };
      if (existing) throw new Error('This card is archived or in Undermap. Bring it back from there.');
      const shift = state.nodes.find(node => state.resources.find(item => item.id === node.resourceId && item.pluginId === SHIFT_TYPE && item.connectionId === resource.connectionId) && isDrawn(node, state.nodes));
      const lists = shift ? (await this.workspace.resources.read(shift.id, false, this.abort.signal).catch(() => undefined))?.detail?.lists as unknown as OncallLists | undefined : undefined;
      const commands = this.cards(state, anchor, resource.connectionId, [entry], lists ?? { readAt: 0, onCalls: [], groups: [], incidents: [], incidentGroups: {} }, { alert: 1, incident: 1 });
      try { await this.workspace.control.dispatch({ commandId: randomUUID(), expectedRevision: state.revision, actor: { kind: 'user', id: 'checkly-oncall-show' }, commands }); }
      catch (error) { if ((error as { code?: string }).code === 'REVISION_CONFLICT') continue; throw error; }
      await this.workspace.broadcast();
      const nodeId = (commands[0] as { id: string }).id;
      await this.workspace.resources.read(nodeId, false, this.abort.signal).catch(() => {});
      return { nodeId };
    }
    throw new Error('The map kept changing. Try Show on map again.');
  }
}
