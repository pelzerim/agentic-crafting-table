/** Which alert groups and incidents become cards by themselves (ONCALL-MAP-01..05), and where a card goes. Pure. */
import { overlaps } from '../../../graph/spatial.ts';
import type { SpatialBox } from '../../../graph/spatial.ts';
import { snapPosition } from '../../../graph/snap.ts';
import { isOpen, pagesMe } from './labels.ts';
import type { OncallLists } from './reads.ts';

/** At most this many alert cards that are not done are placed by themselves per On-call item. */
export const PLACED_ALERT_LIMIT = 12;
export type Placed = { kind: 'alert' | 'incident'; id: string };
export const placementKey = (entry: Placed) => `${entry.kind}:${entry.id}`;

export interface PlacementInput {
  lists: Pick<OncallLists, 'me' | 'groups' | 'incidents'>;
  alertsOnMap: string; incidentsOnMap: string;
  /** Keys this On-call item already decided: placed once, or found on the map. A decided key is never placed again. */
  decided: ReadonlySet<string>;
  /** Keys that already have a card anywhere on the map. */
  onMap: ReadonlySet<string>;
  /** Alert cards this On-call item placed that are still on the map and not done. */
  openPlaced: number;
}
/** `place` in order (alerts newest firing first, then incidents); `decide` also holds keys found already on the map;
 * `overLimit` the alert groups that would be placed but are not, because of the limit (ONCALL-MAP-05). */
export function placementDecisions(input: PlacementInput) {
  const onCall = Boolean(input.lists.me?.onCall), place: Placed[] = [], decide: string[] = [], overLimit: string[] = [];
  const wanted = input.alertsOnMap === 'all' ? input.lists.groups.filter(isOpen) : input.alertsOnMap === 'paging' ? input.lists.groups.filter(group => pagesMe(group, onCall)) : [];
  const newest = [...wanted].sort((a, b) => Date.parse(b.lastFiredAt) - Date.parse(a.lastFiredAt) || a.id.localeCompare(b.id));
  let room = Math.max(0, PLACED_ALERT_LIMIT - input.openPlaced);
  for (const group of newest) {
    const entry: Placed = { kind: 'alert', id: group.id }, key = placementKey(entry);
    if (input.decided.has(key)) continue;
    if (input.onMap.has(key)) { decide.push(key); continue; }
    if (!room) { overLimit.push(group.id); continue; }
    room--; place.push(entry); decide.push(key);
  }
  for (const incident of input.incidentsOnMap === 'open' ? input.lists.incidents.filter(entry => entry.status !== 'RESOLVED') : []) {
    const entry: Placed = { kind: 'incident', id: incident.id }, key = placementKey(entry);
    if (input.decided.has(key)) continue;
    decide.push(key);
    if (!input.onMap.has(key)) place.push(entry);
  }
  return { place, decide, overLimit };
}

/** The first free place from the top of a column whose centre is at `x`, starting level with `top`: there, or right under an
 * item in the way; nothing is covered within `gap`. With a grid `pitch` the place is on the grid, as the map snaps a chosen spot. */
export function columnSlot(boxes: readonly SpatialBox[], x: number, top: number, size: { width: number; height: number }, gap: number, pitch?: number) {
  const onGrid = (y: number) => pitch ? Math.ceil(y / pitch) * pitch : y, column = snapPosition({ x, y: top }, pitch).x;
  const tops = [onGrid(top), ...boxes.map(box => onGrid(box.y + box.height / 2 + gap + size.height / 2))].filter(y => y >= onGrid(top)).sort((a, b) => a - b);
  const y = tops.find(y => !boxes.some(box => overlaps({ id: '', x: column, y, ...size }, box, gap)))!;
  return { x: column, y };
}
