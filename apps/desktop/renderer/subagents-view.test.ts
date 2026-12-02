import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedGroupKey } from './subagents-view.ts';

test('AGENT-HANDOFF-01: the Finished group opens on Enter, Space and Right, closes on Left; other keys leave it as it is', () => {
  for (const key of ['Enter', ' ', 'ArrowRight']) assert.equal(finishedGroupKey(false, key), true, key);
  assert.equal(finishedGroupKey(true, 'ArrowLeft'), false);
  assert.equal(finishedGroupKey(true, 'ArrowDown'), undefined);
  assert.equal(finishedGroupKey(false, 'ArrowLeft'), undefined);
});

test('AGENT-HANDOFF-01: the subagents button’s tooltip counts running and finished subagents', async () => {
  const { subagentsTooltip } = await import('./subagents-view.ts');
  const row = (agentId: string, running: boolean) => ({ agentId, description: agentId, running, at: 1, detail: '' });
  assert.equal(subagentsTooltip([row('a', true), row('b', false)]), 'Subagents · 1 running');
  assert.equal(subagentsTooltip([row('b', false), row('c', false)]), 'Subagents · none running, 2 finished');
  assert.equal(subagentsTooltip([]), 'Subagents · none');
  const unknown = { ...row('u', true), state: 'unknown' as const };
  assert.equal(subagentsTooltip([row('a', true), unknown]), 'Subagents · 1 running, 1 may still be running');
  assert.equal(subagentsTooltip([unknown, row('b', false)]), 'Subagents · none running, 1 may still be running, 1 finished');
});

test('AGENT-HANDOFF-01, QUEUE-02: a view gets a gutter button for each feature that applies to it and is on, with or without subagents, so the gutter never comes and goes with the list', async () => {
  const { gutterButtons } = await import('./subagents-view.ts');
  assert.deepEqual(gutterButtons({ queue: true, subagents: true }), ['queue', 'subagents']);
  assert.deepEqual(gutterButtons({ queue: true, subagents: false }), ['queue']);
  assert.deepEqual(gutterButtons({ queue: false, subagents: true }), ['subagents']);
  assert.deepEqual(gutterButtons({ queue: false, subagents: false }), []);
});

test('AGENT-HANDOFF-01: while one subagent is moved its button says Moving… and every row’s button is disabled', async () => {
  const { moveButton } = await import('./subagents-view.ts');
  assert.deepEqual(moveButton('a', undefined), { label: 'Move to the map', disabled: false, busy: false });
  assert.deepEqual(moveButton('a', 'a'), { label: 'Moving…', disabled: true, busy: true });
  assert.deepEqual(moveButton('b', 'a'), { label: 'Move to the map', disabled: true, busy: false });
});

test('QUEUE-02, AGENT-HANDOFF-01: Settings → Agents lists three rows; the third only while Subagents is on; the queue row says how many of the person’s messages are held', async () => {
  const { agentViewRows } = await import('./subagents-view.ts');
  assert.deepEqual(agentViewRows(undefined, 0).map(row => [row.key, row.label, row.checked, Boolean(row.dependent)]), [
    ['messageQueue', 'Message queue', true, false], ['subagents', 'Subagents', true, false], ['agentsMoveSubagents', 'Agents may move their own subagents', true, true]]);
  assert.equal(agentViewRows(undefined, 0)[0].description, 'Write messages for later; they are sent when the agent finishes.');
  assert.equal(agentViewRows({ messageQueue: false }, 3)[0].description, 'Write messages for later; they are sent when the agent finishes. 3 messages are waiting and stay held.');
  assert.equal(agentViewRows({ messageQueue: false }, 1)[0].description, 'Write messages for later; they are sent when the agent finishes. 1 message is waiting and stays held.');
  assert.deepEqual(agentViewRows({ subagents: false }, 0).map(row => row.key), ['messageQueue', 'subagents']);
  assert.equal(agentViewRows({ agentsMoveSubagents: false }, 0)[2].checked, false);
});

test('AGENT-HANDOFF-01: the list shows the running ones open, then the groups that have entries, closed; with none running one line says what there is', async () => {
  const { subagentList } = await import('./subagents-view.ts');
  const row = (agentId: string, running: boolean, state?: 'unknown') => ({ agentId, description: agentId, running, at: 1, detail: '', ...(state ? { state } : {}) });
  const view = subagentList([row('u', true, 'unknown'), row('f', false)]);
  assert.deepEqual(view.running, []);
  assert.deepEqual(view.groups.map(group => [group.key, group.label, group.rows.map(entry => entry.agentId)]), [['unknown', 'May still be running · 1', ['u']], ['finished', 'Finished · 1', ['f']]]);
  assert.equal(view.summary, 'None running, 1 may still be running, 1 finished.');
  assert.equal(subagentList([row('r', true), row('f', false)]).summary, undefined, 'something runs: its row says so');
  assert.equal(subagentList([]).summary, 'No subagent is running.');
});
