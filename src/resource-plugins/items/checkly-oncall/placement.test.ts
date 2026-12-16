import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnSlot, PLACED_ALERT_LIMIT, placementDecisions } from './placement.ts';
import type { OncallLists } from './reads.ts';
import { CHECKOUT, DISK, INCIDENT, QUEUE, oncallData } from '../../../../tests/fixtures/checkly-oncall.ts';

const lists = (change: (data: ReturnType<typeof oncallData>) => void = () => {}) => { const data = oncallData(); change(data); return data as unknown as OncallLists; };
const decide = (input: Partial<Parameters<typeof placementDecisions>[0]> = {}) => placementDecisions({ lists: lists(), alertsOnMap: 'paging', incidentsOnMap: 'open', decided: new Set(), onMap: new Set(), openPlaced: 0, ...input });

test('alerts that page me are placed newest firing first, then the open incidents', () => {
  const result = decide();
  assert.deepEqual(result.place.map(entry => `${entry.kind}:${entry.id}`), [`alert:${CHECKOUT}`, `alert:${DISK}`, `alert:${QUEUE}`, `incident:${INCIDENT}`]);
  assert.deepEqual(result.decide.sort(), result.place.map(entry => `${entry.kind}:${entry.id}`).sort());
});

test('off call nothing pages me: "That page me" places no alert, "Every open alert" places them all, "None" places none', () => {
  const offCall = lists(data => { data.me.onCall = false; });
  assert.deepEqual(decide({ lists: offCall }).place.map(entry => entry.kind), ['incident']);
  assert.equal(decide({ lists: offCall, alertsOnMap: 'all' }).place.filter(entry => entry.kind === 'alert').length, 3);
  assert.deepEqual(decide({ alertsOnMap: 'none', incidentsOnMap: 'none' }).place, []);
});

test('once decided, never placed again; one already on the map is decided without a second card', () => {
  const first = decide(), decided = new Set(first.decide);
  assert.deepEqual(decide({ decided }).place, [], 'deleted, archived or sent to Undermap: the decision stands');
  const onMap = decide({ onMap: new Set([`alert:${CHECKOUT}`, `incident:${INCIDENT}`]) });
  assert.ok(!onMap.place.some(entry => entry.id === CHECKOUT || entry.id === INCIDENT));
  assert.ok(onMap.decide.includes(`alert:${CHECKOUT}`) && onMap.decide.includes(`incident:${INCIDENT}`));
});

test('at most 12 alert cards that are not done are placed per On-call item; the rest wait without being decided', () => {
  const many = lists(data => { data.groups = Array.from({ length: 15 }, (_, index) => ({ ...data.groups[0], id: `30000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`, lastFiredAt: new Date(Date.now() - index * 60_000).toISOString() })); });
  const first = decide({ lists: many, incidentsOnMap: 'none' });
  assert.equal(first.place.length, PLACED_ALERT_LIMIT);
  assert.equal(first.place[0].id, '30000000-0000-4000-8000-000000000010', 'the newest firing first');
  const later = decide({ lists: many, incidentsOnMap: 'none', decided: new Set(first.decide), openPlaced: PLACED_ALERT_LIMIT - 2 });
  assert.equal(later.place.length, 2);
});

test('a card goes into the first free place from the top of its column and covers nothing', () => {
  const boxes = [{ id: 'a', x: 400, y: 0, width: 240, height: 64 }, { id: 'b', x: 400, y: 90, width: 240, height: 64 }];
  assert.deepEqual(columnSlot(boxes, 400, 0, { width: 240, height: 64 }, 12), { x: 400, y: 166 }, 'right under the item in the way');
  assert.deepEqual(columnSlot(boxes, 400, 0, { width: 240, height: 96 }, 20, 48), { x: 384, y: 192 }, 'on the grid when the map snaps');
  assert.deepEqual(columnSlot([], 400, 0, { width: 240, height: 64 }, 12), { x: 400, y: 0 });
});
