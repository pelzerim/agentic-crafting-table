import test from 'node:test';
import assert from 'node:assert/strict';
import { MACHINE_NAME } from '../../../../packages/remote-boxes/machine-name.ts';
import { boxStartInput, newBoxDefaults, runsOnChoices, THIS_COMPUTER, NEW_BOX } from './start-form.ts';
import type { BoxView } from './card.ts';

const box = (fields: Partial<BoxView>): BoxView => ({ id: 'b', itemId: 'none', state: 'connected', size: 'medium', market: 'spot', diskGb: 150, idleMinutes: 60, ...fields });
const request = { requestId: '9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d', nodeId: 'n', resourceId: 'r', pluginId: 'agent.session', title: 'Billing', position: { x: 1, y: 2 }, projectId: 'p',
  data: { provider: 'claude', model: 'opus', task: 'Fix it', cwd: '/Users/someone/work/billing' } };

test('BOX-MAP-02: Runs on offers this computer first, a new box, and each existing box that has no agent and is not gone', () => {
  const choices = runsOnChoices([box({ id: 'free', size: 'large' }), box({ id: 'taken', itemId: 'agent-9' }), box({ id: 'gone', state: 'gone' }), box({ id: 'stopped', state: 'stopped' })]);
  assert.deepEqual(choices.map(choice => choice.value), [THIS_COMPUTER, NEW_BOX, 'free', 'stopped']);
  assert.equal(choices[0].label, 'This computer');
  assert.equal(choices[1].label, `New ${MACHINE_NAME}`);
  assert.equal(choices[2].label, `${MACHINE_NAME} free… · large, 8 vCPU 32 GB · spot`);
  assert.equal(choices[3].label, `${MACHINE_NAME} stopped… · medium, 4 vCPU 16 GB · spot · stopped, starts for it`);
});

test('BOX-CONFIG-01/02: a new box is prefilled from the saved defaults, which are the last box created', () => {
  assert.deepEqual(newBoxDefaults({ size: 'large', diskGb: 200, idleHours: 2, market: 'on-demand' }), { size: 'large', diskGb: 200, idleHours: 2, market: 'on-demand' });
  assert.deepEqual(newBoxDefaults(undefined), { size: 'medium', diskGb: 150, idleHours: 1, market: 'spot' });
});

test('BOX-MAP-02: the start form asks the box operation for a new or an existing box, with the agent request and this computer\'s folder for the transfer list', () => {
  assert.equal(boxStartInput(THIS_COMPUTER, newBoxDefaults(undefined), request), undefined, 'this computer starts the agent as before');
  assert.deepEqual(boxStartInput(NEW_BOX, { size: 'small', diskGb: 100, idleHours: 0.5, market: 'spot' }, request), { operation: 'create', size: 'small', diskGb: 100, idleHours: 0.5, market: 'spot', projectFolder: '/Users/someone/work/billing',
    agent: { requestId: request.requestId, nodeId: 'n', resourceId: 'r', pluginId: 'agent.session', title: 'Billing', position: { x: 1, y: 2 }, projectId: 'p', data: { provider: 'claude', model: 'opus', task: 'Fix it' } } });
  assert.deepEqual(boxStartInput('free', newBoxDefaults(undefined), { ...request, projectId: undefined, data: { provider: 'claude', model: 'opus', task: '' } }), { operation: 'place', boxId: 'free',
    agent: { requestId: request.requestId, nodeId: 'n', resourceId: 'r', pluginId: 'agent.session', title: 'Billing', position: { x: 1, y: 2 }, data: { provider: 'claude', model: 'opus', task: '' } } });
});
