import test from 'node:test';
import assert from 'node:assert/strict';
import { LeavingCancelled, boxChoiceFailure, boxesLeavingTheMap, stoppedReminder } from './leaving.ts';
import type { BoxView } from './card.ts';

const node = (id: string, fields: Record<string, unknown> = {}) => ({ id, title: id, resourceId: `${id}-resource`, position: { x: 0, y: 0 }, ...fields });
const state = {
  nodes: [node('a'), node('b'), node('c', { projectId: 'p' }), node('local'), node('below', { belowAt: '2026-11-01T00:00:00Z' }), node('setup'), { id: 'p', title: 'Project', position: { x: 0, y: 0 } }, node('gone')],
  resources: [
    { id: 'a-resource', data: { provider: 'claude', runsOn: 'box-a', goal: { state: 'running' } } }, { id: 'b-resource', data: { provider: 'claude', runsOn: 'box-b' } },
    { id: 'c-resource', data: { provider: 'claude', runsOn: 'box-c' } }, { id: 'local-resource', data: { provider: 'claude' } }, { id: 'below-resource', data: { provider: 'claude', runsOn: 'box-below' } },
    { id: 'setup-resource', data: { provider: 'claude', runsOn: 'box-a', boxSetupFor: 'a' } }, { id: 'gone-resource', data: { provider: 'claude', runsOn: 'box-gone' } },
  ],
};
const box = (id: string, itemId: string, fields: Partial<BoxView> = {}): BoxView => ({ id, itemId, state: 'connected', size: 'small', market: 'spot', diskGb: 40, idleMinutes: 30, ...fields });
const boxes = [box('box-a', 'a'), box('box-b', 'b'), box('box-c', 'c'), box('box-below', 'below'), box('box-gone', 'gone', { state: 'gone' })];

test('BOX-MAP-05: the question covers the boxes of the box agents the person takes off the map: one, several, a project\'s, once each', () => {
  assert.deepEqual(boxesLeavingTheMap(state as never, [{ type: 'node.archive', id: 'a' }], boxes), [{ boxId: 'box-a', itemId: 'a', title: 'a', goalRunning: true }]);
  assert.deepEqual(boxesLeavingTheMap(state as never, [{ type: 'node.archive', id: 'b' }, { type: 'node.delete', id: 'b' }], boxes).map(entry => entry.boxId), ['box-b']);
  assert.deepEqual(boxesLeavingTheMap(state as never, [{ type: 'nodes.action', ids: ['a', 'b', 'local'], action: 'below' }], boxes).map(entry => entry.boxId), ['box-a', 'box-b']);
  assert.deepEqual(boxesLeavingTheMap(state as never, [{ type: 'node.below', id: 'p' }], boxes).map(entry => entry.boxId), ['box-c'], 'a project takes its box agents');
  assert.deepEqual(boxesLeavingTheMap(state as never, [{ type: 'node.delete', id: 'below' }], boxes).map(entry => entry.boxId), ['box-below'], 'deleting an item below the map still asks');
  for (const commands of [[{ type: 'node.archive', id: 'local' }], [{ type: 'node.archive', id: 'setup' }], [{ type: 'node.archive', id: 'gone' }], [{ type: 'node.below', id: 'below' }], [{ type: 'nodes.action', ids: ['a'], action: 'complete' }], [{ type: 'node.move', id: 'a', position: { x: 1, y: 1 } }]])
    assert.deepEqual(boxesLeavingTheMap(state as never, commands as never, boxes), [], JSON.stringify(commands));
});

test('BOX-COST-06: a box stopped for longer than the person\'s days is due for one reminder; Keep asks again after as many days; off asks never', () => {
  const day = 24 * 60 * 60_000, now = Date.parse('2026-11-27T12:00:00Z'), since = new Date(now - 9 * day).toISOString();
  const stopped = box('box-s', 'none', { state: 'stopped', stateSince: since, costEstimate: { monthlyUsd: 14, diskMonthlyUsd: 14, soFarUsd: 30, since, running: false, terminated: false, diskGb: 175, diskEstimated: false } });
  assert.deepEqual(stoppedReminder(stopped, 7, now), { days: 9, text: 'Box box-s has been stopped for 9 days; its disk costs about $14 a month. Terminate it or keep it.' });
  assert.equal(stoppedReminder({ ...stopped, state: 'interrupted' }, 7, now)?.days, 9);
  assert.equal(stoppedReminder(stopped, 10, now), undefined, 'not yet');
  assert.equal(stoppedReminder(stopped, undefined, now), undefined, 'off');
  assert.equal(stoppedReminder({ ...stopped, state: 'connected' }, 7, now), undefined);
  assert.equal(stoppedReminder({ ...stopped, stoppedReminderKeptAt: new Date(now - 3 * day).toISOString() }, 7, now), undefined, 'kept three days ago');
  assert.equal(stoppedReminder({ ...stopped, stoppedReminderKeptAt: new Date(now - 8 * day).toISOString() }, 7, now)?.days, 9, 'asked again after another seven');
  assert.match(stoppedReminder({ ...stopped, costEstimate: undefined }, 7, now)!.text, /its disk still costs\./);
});

test('BOX-MAP-05: a Cancel is its own kind of end, shown as no error; a box operation the choice asked for that fails says the item left and the box did not', () => {
  const cancelled = new LeavingCancelled();
  assert.ok(cancelled instanceof Error && cancelled instanceof LeavingCancelled);
  assert.equal(cancelled.message, '');
  assert.equal(boxChoiceFailure('stop', 'Agent on a box', 'Another operation is running on this box.'), 'Agent on a box left the map, but its box did not stop: Another operation is running on this box.');
  assert.equal(boxChoiceFailure('terminate', 'Agent on a box', 'no account'), 'Agent on a box left the map, but its box was not terminated: no account');
});
