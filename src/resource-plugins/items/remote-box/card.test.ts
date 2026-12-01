import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATE_POSTS, MOVE_POSTS, boxAgentData, boxCardLine, boxCloudLook, boxCloudTurn, boxMarkPose, boxStrip, boxDetailLine, boxHealthToggle, boxOfItem, boxReadText, doctorSummary, fellBackText, setupAgentControl, setupAgentLine } from './card.ts';
import type { BoxView } from './card.ts';

const box = (fields: Partial<BoxView>): BoxView => ({ id: 'box-1', itemId: 'agent-1', state: 'connected', size: 'medium', market: 'spot', diskGb: 150, idleMinutes: 60, ...fields });

test('BOX-MAP-03: each state of a box is one plain line on its agent\'s card; a connected box with its agent started leaves the agent\'s own line', () => {
  const lines = [
    [box({ state: 'creating', step: 'launching' }), 'Creating the box · launching the machine'],
    [box({ state: 'installing', installLines: ['== base-tools', 'done base-tools'] }), 'Installing · done base-tools'],
    [box({ agent: { request: {} }, setup: { sessionId: 's', startedAt: '' } }), 'Setting up the box'],
    [box({ agent: { request: {} }, setup: { sessionId: 's', startedAt: '', result: 'stopped' } }), 'Box setup stopped'],
    [box({ state: 'not connected' }), 'Box not connected'],
    [box({ state: 'stopped', stateSince: '2026-11-26T09:15:00Z' }), 'Box stopped since 09:15 · Start box in its view'],
    [box({ state: 'interrupted', interruptedAt: '2026-11-26T09:40:00Z' }), 'Interrupted by the provider at 09:40'],
    [box({ operation: { kind: 'resize', input: {}, startedAt: '' } }), 'Moving to a new machine'],
    [box({ market: 'on-demand', operation: { kind: 'resize', input: {}, startedAt: '' } }), 'Changing size'],
    [box({ signInExpired: true }), 'Sign-in expired on the box'],
    [box({ state: 'gone' }), 'Box gone'],
    [box({ agent: { request: {}, failedLaunches: 3, error: 'refused' }, setup: { sessionId: 's', startedAt: '', result: 'met' } }), 'The agent did not start on the box'],
    [box({ failed: { kind: 'start', input: {} }, error: 'The provider has no capacity to start this box now (InsufficientInstanceCapacity); try again later or move the disk.' }), 'Box start failed: the provider has no capacity for it now'],
    [box({ failed: { kind: 'create', input: {} }, error: 'An error occurred (UnauthorizedOperation): You are not authorized to perform this operation. Encoded message: x' }), 'Box create failed: the profile may not do this; see Settings → Remote boxes'],
    [box({ failed: { kind: 'grow', input: {} }, error: 'something unexpected at line 3' }), 'Box grow failed; see Settings → Remote boxes'],
  ] as const;
  for (const [record, line] of lines) assert.equal(boxCardLine(record, 'UTC'), line);
  assert.equal(boxCardLine(box({ agent: { request: {}, launchedAt: 'x' } }), 'UTC'), undefined);
  assert.equal(boxCardLine(box({}), 'UTC'), undefined);
});

test('BOX-LINK-05: the opened agent says where it runs and the round trip in one line', () => {
  assert.equal(boxDetailLine(box({ roundTrip: { min: 20, median: 22.4, p95: 70, samples: 5, at: '' } })), 'Runs on a box · medium, 4 vCPU 16 GB · spot · 150 GB · 22 ms round trip');
  assert.equal(boxDetailLine(box({ state: 'stopped', market: 'on-demand' })), 'Runs on a box · medium, 4 vCPU 16 GB · on demand · 150 GB · stopped');
});

test('an agent item\'s box is found by its runsOn among the boxes', () => {
  const boxes = [box({ id: 'a' }), box({ id: 'b' })];
  assert.equal(boxOfItem({ runsOn: 'b' }, boxes)?.id, 'b');
  assert.equal(boxOfItem({}, boxes), undefined);
});

test('the item\'s menu for its box: start or stop by its state, the changes, and terminate last as the irreversible entry', async () => {
  const { boxMenuEntries, TERMINATE_MESSAGE } = await import('./card.ts');
  const ids = (record: BoxView) => boxMenuEntries(record).map(entry => `${entry.id}${entry.disabled ? ' (off)' : ''}${entry.irreversible ? ' (irreversible)' : ''}`);
  assert.deepEqual(ids(box({})), ['stop', 'resize…', 'grow…', 'idle…', 'terminate… (irreversible)']);
  assert.deepEqual(boxMenuEntries(box({})).map(entry => entry.label), ['Stop box', 'Change size…', 'Grow disk…', 'Idle time…', 'Terminate box…']);
  assert.deepEqual(ids(box({ state: 'stopped' })), ['start', 'resize…', 'grow…', 'idle… (off)', 'terminate… (irreversible)'], 'the idle time needs the box connected');
  assert.deepEqual(ids(box({ operation: { kind: 'resize', input: {}, startedAt: '' } })), ['stop (off)', 'resize… (off)', 'grow… (off)', 'idle… (off)', 'terminate… (irreversible)'], 'one operation at a time; terminate goes ahead');
  assert.deepEqual(ids(box({ state: 'gone' })), []);
  assert.match(TERMINATE_MESSAGE, /machine and its disk are deleted/); assert.match(TERMINATE_MESSAGE, /cannot be undone/); assert.match(TERMINATE_MESSAGE, /Nothing on this computer/);
});

test('L7: a fork that runs in the background on the box is said in the opened agent\'s line, never on the card', async () => {
  const { boxDetailLine, boxCardLine } = await import('./card.ts');
  assert.equal(boxDetailLine(box({}), { boxFork: { nativeSessionId: 'f', at: '' } }), 'Runs on a box · medium, 4 vCPU 16 GB · spot · 150 GB · connected · a fork of this conversation runs there in the background');
  assert.equal(boxCardLine(box({ agent: { request: {}, launchedAt: 'x' } })), undefined);
});

test('tools the agent cannot reach are one plain line in the opened view, never on the card', async () => {
  const { boxDetailLine, boxCardLine } = await import('./card.ts');
  assert.match(boxDetailLine(box({ tools: { step: 'forward', error: 'x', attempts: 1 } })), /the agent's tools are not reachable; the app tries again/);
  assert.equal(boxCardLine(box({ tools: { step: 'forward', error: 'x', attempts: 1 } })), undefined);
});

test('once the agent runs, the doctor\'s lines fold into one line in its view', async () => {
  const { doctorSummary } = await import('./card.ts');
  assert.equal(doctorSummary(['ok   supervisor: answers protocol 1', 'ok   disk: 13% used', 'FAIL github: gh auth status fails'], 'met'), 'Box set up · 2 of 3 ok');
  assert.equal(doctorSummary(['ok   supervisor: answers protocol 1'], 'stopped'), 'Box setup stopped · 1 of 1 ok');
});

test('a box that fell back from spot says so in one plain line on the card, beside its state, in the opened view and in Settings', () => {
  const fell = { market: 'on-demand' as const, fellBackFromSpot: { at: '2026-11-27T09:00:00Z' } };
  assert.equal(boxCardLine(box({ ...fell, agent: { request: {} } }), 'UTC'), 'Setting up the box · spot had no capacity, it runs on demand');
  assert.equal(boxCardLine(box({ ...fell, agent: { request: {}, launchedAt: 'x' } }), 'UTC'), undefined, 'the agent\'s own line stands once it runs');
  assert.equal(boxDetailLine(box({ ...fell, state: 'stopped' })), 'Runs on a box · medium, 4 vCPU 16 GB · on demand · 150 GB · stopped · spot had no capacity, so it runs on demand at the on-demand price');
  assert.equal(fellBackText(box(fell), 'UTC'), 'Spot had no capacity at 09:00, so it runs on demand at the on-demand price');
  assert.equal(fellBackText(box({})), undefined);
});

test('the map finds its agents on a box in one pass over the resources, and looks at no node when no resource runs on a box', () => {
  const untouchable = new Proxy([], { get() { throw new Error('the nodes were read'); } }) as never;
  assert.equal(boxAgentData(untouchable, [{ id: 'r1', data: { provider: 'claude' } }, { id: 'r2', data: {} }]).size, 0);
  const found = boxAgentData([{ id: 'n1', resourceId: 'r1' }, { id: 'n2', resourceId: 'r2' }, { id: 'n3', resourceId: 'r1' }], [{ id: 'r1', data: { runsOn: 'box-1' } }, { id: 'r2', data: {} }]);
  assert.deepEqual([...found.keys()], ['n1', 'n3']); assert.equal(found.get('n1')?.runsOn, 'box-1');
});

test('a box the provider could not be read for keeps its last known state on the card, with when it was last seen', () => {
  const unread = { readFailure: { reason: 'the sign-in of the box profile has expired', since: '2026-11-27T10:05:00Z', lastSeenAt: '2026-11-27T10:04:00Z' } };
  assert.equal(boxCardLine(box({ ...unread, state: 'stopped', stateSince: '2026-11-27T09:15:00Z' }), 'UTC'), 'Box stopped since 09:15 · Start box in its view · last seen 10:04');
  assert.equal(boxCardLine(box({ ...unread, agent: { request: {}, launchedAt: 'x' } }), 'UTC'), 'Box last seen 10:04');
  assert.equal(boxReadText(box(unread)), 'could not be read: the sign-in of the box profile has expired');
});

const setupAgent = (fields: Partial<NonNullable<BoxView['boxSetupAgent']>> = {}): NonNullable<BoxView['boxSetupAgent']> => ({ nodeId: 'setup-1', requestId: 'r', resourceId: 'res', sessionId: 's', startedAt: '',
  failure: { kind: 'create', step: 'network', error: 'NoDefaultNetwork: The account has no default network in this region.' }, handedFailure: 1, ...fields });
const failedCreate = { state: 'creating' as const, failed: { kind: 'create' as const, input: {} }, error: 'NoDefaultNetwork: The account has no default network in this region.\nsecond line', lastFailure: { kind: 'create' as const, step: 'network', error: 'x', at: '', count: 1 }, agent: { request: {} } };

test('BOX-SETUP-AGENT-08: while a setup agent works the waiting item\'s line says what it fixes; once fixed, what it changed; given up, the failure as before', () => {
  assert.equal(boxCardLine(box({ ...failedCreate, boxSetupAgent: setupAgent() })), 'A setup agent is fixing: NoDefaultNetwork: The account has no default network in this region.');
  assert.equal(boxCardLine(box({ ...failedCreate, boxSetupAgent: setupAgent({ result: 'gave up', said: 'The profile may not make networks; I changed nothing.' }) })), 'Creating the box', 'as before');
  assert.equal(boxCardLine(box({ agent: { request: {} }, boxSetupAgent: setupAgent({ result: 'fixed', said: 'There was no default network; I created one.' }) })),
    'Setting up the box · setup agent: There was no default network; I created one.');
  assert.equal(boxCardLine(box({ ...failedCreate, state: 'not connected', failed: { kind: 'connect', input: {} }, boxSetupAgent: setupAgent({ handedFailure: 0 }) })), 'Box connect failed; see Settings → Remote boxes', 'a failure not handed to it is the person\'s');
});

test('BOX-SETUP-AGENT-08: the setup agent\'s line and its Show or Hide control, only while it exists and its item is there', () => {
  assert.equal(setupAgentLine(box({ ...failedCreate, boxSetupAgent: setupAgent() })), 'A setup agent is fixing: NoDefaultNetwork: The account has no default network in this region.');
  assert.equal(setupAgentLine(box({ boxSetupAgent: setupAgent({ result: 'fixed', said: 'I created a default network.' }) })), 'The setup agent fixed it: I created a default network.');
  assert.equal(setupAgentLine(box({ boxSetupAgent: setupAgent({ result: 'gave up', said: 'I could not create a network.' }) })), 'The setup agent tried: I could not create a network.');
  assert.equal(setupAgentLine(box({ boxSetupAgent: setupAgent({ result: 'gave up', reason: 'did not start: a sign-in' }) })), 'The setup agent tried: did not start: a sign-in');
  assert.equal(setupAgentLine(box({})), undefined);
  assert.deepEqual(setupAgentControl(box({ boxSetupAgent: setupAgent(), boxSetupAgentHidden: true })), { operation: 'show-setup-agent', label: 'Show box setup agent' });
  assert.deepEqual(setupAgentControl(box({ boxSetupAgent: setupAgent(), boxSetupAgentHidden: false })), { operation: 'hide-setup-agent', label: 'Hide box setup agent' });
  assert.equal(setupAgentControl(box({ boxSetupAgent: setupAgent() })), undefined, 'no control for an item that is gone');
  assert.equal(setupAgentControl(box({})), undefined);
  assert.deepEqual(setupAgentControl(box({ setup: { sessionId: 's', startedAt: '2026-11-25T08:00:00Z', nodeId: 'on-box-setup' }, boxSetupAgentHidden: true })), { operation: 'show-setup-agent', label: 'Show box setup agent' }, 'the setup agent on the box alone has the control too');
});

test('BOX-MAP-04: the health of a set-up box is quiet: only a met setup\'s doctor lines behind a launched agent can be hidden, and they are by default', () => {
  const met = { sessionId: 's', startedAt: '', result: 'met' as const, doctor: ['ok supervisor', 'ok terminal'] };
  assert.equal(boxHealthToggle(box({ agent: { request: {}, launchedAt: 't' }, setup: met })), true);
  for (const other of [box({ agent: { request: {} }, setup: met }), box({ agent: { request: {}, launchedAt: 't' }, setup: { ...met, result: 'stopped' } }), box({ agent: { request: {}, launchedAt: 't' }, setup: { ...met, doctor: [] } }), box({})])
    assert.equal(boxHealthToggle(other), false);
  assert.equal(doctorSummary(met.doctor, 'met'), 'Box set up · 2 of 2 ok');
});

test('BOX-MAP-06: the clouds follow the box: as drawn while it runs or is not connected, thinned while stopped, a ghost while interrupted, none once gone or for another item', () => {
  for (const state of ['connected', 'not connected', 'creating', 'installing'] as const) assert.equal(boxCloudLook(box({ state }), 'agent-1'), 'running', state);
  assert.equal(boxCloudLook(box({ state: 'stopped' }), 'agent-1'), 'stopped');
  assert.equal(boxCloudLook(box({ state: 'interrupted' }), 'agent-1'), 'interrupted');
  assert.equal(boxCloudLook(box({ state: 'gone' }), 'agent-1'), undefined);
  assert.equal(boxCloudLook(box({}), 'setup-agent-on-the-box'), undefined, 'only the box\'s own agent');
  assert.equal(boxCloudLook(undefined, 'agent-1'), undefined);
});

test('BOX-MAP-03: creating says its step in plain words, never the step\'s id', () => {
  const words = [['record', 'Creating the box'], ['image', 'Creating the box · finding the image'], ['network', 'Creating the box · checking the network'],
    ['launching', 'Creating the box · launching the machine'], ['starting', 'Creating the box · waiting for it to run'], ['remote-commands', 'Creating the box · waiting for it to answer'],
    ['keys', 'Creating the box · waiting for it to answer'], ['link', 'Creating the box · waiting for it to answer']] as const;
  for (const [step, line] of words) assert.equal(boxCardLine(box({ state: 'creating', step }), 'UTC'), line, step);
  assert.equal(boxCardLine(box({ state: 'creating' }), 'UTC'), 'Creating the box');
});

test('BOX-MAP-08: each wait of a box is one pose on its agent\'s card, with true progress only for create and a move', () => {
  const op = (kind: NonNullable<BoxView['operation']>['kind']) => ({ operation: { kind, input: {}, startedAt: '' } });
  const poses = [
    [box({ state: 'creating', step: 'record' }), { pose: 'creating', label: 'Creating the box', done: 0, total: 5 }],
    [box({ state: 'creating', step: 'launching', ...op('create') }), { pose: 'creating', label: 'Creating the box', done: 2, total: 5 }],
    [box({ state: 'creating', step: 'link' }), { pose: 'creating', label: 'Creating the box', done: 4, total: 5 }],
    [box({ state: 'installing', installLines: ['== node'] }), { pose: 'installing', label: 'Installing on the box' }],
    [box({ agent: { request: {} }, setup: { sessionId: 's', startedAt: '' } }), { pose: 'installing', label: 'Setting up the box' }],
    [box({ state: 'stopped', ...op('start') }), { pose: 'starting', label: 'Starting the box' }],
    [box(op('stop')), { pose: 'stopping', label: 'Stopping the box' }],
    [box({ state: 'stopped' }), { pose: 'stopped', label: 'Box stopped' }],
    [box({ state: 'interrupted' }), { pose: 'interrupted', label: 'Interrupted by the provider' }],
    [box({ ...op('market'), step: 'attaching' }), { pose: 'moving', label: 'Moving to a new machine', done: 6, total: 9 }],
    [box({ state: 'interrupted', ...op('replace') }), { pose: 'moving', label: 'Moving to a new machine', done: 0, total: 9 }],
    [box({ ...op('resize'), step: 'retagging' }), { pose: 'moving', label: 'Moving to a new machine', done: 8, total: 9 }],
    [box({ market: 'on-demand', ...op('resize'), step: 'changing-type' }), { pose: 'moving', label: 'Changing size' }],
    [box(op('terminate')), { pose: 'terminating', label: 'Terminating the box' }],
    [box(op('grow')), { pose: 'growing', label: 'Growing the disk' }],
    [box({ state: 'not connected' }), { pose: 'unlinked', label: 'Box not connected' }],
    [box({ state: 'not connected', ...op('connect') }), { pose: 'unlinked', label: 'Connecting to the box' }],
    [box(op('restart')), { pose: 'unlinked', label: 'Restarting the box supervisor' }],
    [box({ ...op('setup'), agent: { request: {} } }), { pose: 'installing', label: 'Setting up the box' }],
  ] as const;
  for (const [record, wait] of poses) assert.deepEqual(boxMarkPose(record), wait, JSON.stringify(record));
});

test('BOX-MAP-08: a box that does not make its agent wait has no pose; a failure, a sign-in and a gone box keep what they show', () => {
  for (const record of [box({}), box({ agent: { request: {}, launchedAt: 'x' } }), box({ state: 'gone' }), box({ signInExpired: true }), box({ ...failedCreate }),
    box({ state: 'stopped', failed: { kind: 'start', input: {} }, error: 'capacity' }), box({ agent: { request: {}, failedLaunches: 3 } }),
    box({ agent: { request: {} }, setup: { sessionId: 's', startedAt: '', result: 'stopped' } })])
    assert.equal(boxMarkPose(record), undefined, JSON.stringify(record));
});

test('BOX-MAP-08: the opened agent\'s strip has a post per step for create (with install and set up) and a move, and none otherwise', () => {
  const op = (kind: NonNullable<BoxView['operation']>['kind']) => ({ operation: { kind, input: {}, startedAt: '' } });
  assert.deepEqual(CREATE_POSTS, ['Image', 'Network', 'Launch', 'Running', 'Reachable', 'Install', 'Set up']);
  assert.deepEqual(MOVE_POSTS, ['Stop', 'New machine', 'Pause it', 'Clear its disk', 'Old one ends', 'Disk free', 'Attach', 'Start', 'Tags']);
  assert.deepEqual(boxStrip(box({ state: 'creating', step: 'network' })), { pose: 'creating', posts: CREATE_POSTS, done: 1 });
  assert.deepEqual(boxStrip(box({ state: 'installing' })), { pose: 'installing', posts: CREATE_POSTS, done: 5 });
  assert.deepEqual(boxStrip(box({ agent: { request: {} } })), { pose: 'installing', posts: CREATE_POSTS, done: 6 });
  assert.deepEqual(boxStrip(box({ ...op('market'), step: 'launching' })), { pose: 'moving', posts: MOVE_POSTS, done: 1 });
  assert.deepEqual(boxStrip(box({ market: 'on-demand', ...op('resize') })), { pose: 'moving' });
  for (const [record, pose] of [[box({ state: 'stopped' }), 'stopped'], [box({ state: 'stopped', ...op('start') }), 'starting'], [box(op('stop')), 'stopping'], [box(op('terminate')), 'terminating']] as const)
    assert.deepEqual(boxStrip(record), { pose });
  for (const record of [box({}), box({ state: 'interrupted' }), box({ state: 'not connected' }), box(op('grow')), box({ state: 'gone' })]) assert.equal(boxStrip(record), undefined);
});

test('BOX-MAP-08: the clouds turn with the box: they form with the create\'s steps, come back while it starts, thin while it stops, go while it is terminated', () => {
  const at = (seconds: number) => Date.parse('2026-11-30T08:00:00Z') + seconds * 1000, startedAt = '2026-11-30T08:00:00Z';
  const op = (kind: NonNullable<BoxView['operation']>['kind']) => ({ operation: { kind, input: {}, startedAt } });
  assert.deepEqual(boxCloudTurn(box({ state: 'creating', step: 'image' }), at(0)), { from: 'none', to: 'running', fraction: 0 });
  assert.deepEqual(boxCloudTurn(box({ state: 'creating', step: 'starting' }), at(0)), { from: 'none', to: 'running', fraction: 0.6 });
  assert.deepEqual(boxCloudTurn(box({ state: 'stopped', ...op('start') }), at(30)), { from: 'stopped', to: 'running', fraction: 0.5 });
  assert.deepEqual(boxCloudTurn(box(op('stop')), at(12)), { from: 'running', to: 'stopped', fraction: 0.2 });
  assert.deepEqual(boxCloudTurn(box(op('stop')), at(600)), { from: 'running', to: 'stopped', fraction: 0.7 }, 'no step to report: never past .7');
  assert.deepEqual(boxCloudTurn(box({ state: 'stopped', ...op('terminate') }), at(6)), { from: 'stopped', to: 'none', fraction: 0.1 });
  assert.deepEqual(boxCloudTurn(box(op('terminate')), at(-5)), { from: 'running', to: 'none', fraction: 0 }, 'a clock behind the start');
  for (const record of [box({}), box({ state: 'stopped' }), box({ state: 'interrupted' }), box({ state: 'installing' }), box(op('grow')), box({ ...op('market'), step: 'attaching' }), box({ state: 'gone' })])
    assert.equal(boxCloudTurn(record, at(30)), undefined, JSON.stringify(record));
});

test('BOX-MAP-08: a move that is connecting again stays at its last step, and a terminate shows as one whatever state the box is in', () => {
  const at = '2026-11-30T08:00:00.000Z';
  for (const step of ['keys', 'link']) {
    const wait = boxMarkPose(box({ operation: { kind: 'resize', input: {}, startedAt: at }, step }));
    assert.deepEqual([wait?.pose, wait?.done, wait?.total], ['moving', 9, 9], step);
    assert.equal(boxStrip(box({ operation: { kind: 'market', input: {}, startedAt: at }, step }))?.done, 9, step);
  }
  for (const state of ['creating', 'installing'] as const) {
    const ending = box({ state, step: 'network', operation: { kind: 'terminate', input: {}, startedAt: at } });
    assert.equal(boxMarkPose(ending)?.pose, 'terminating', state);
    assert.equal(boxCloudTurn(ending, Date.parse(at))?.to, 'none', state);
  }
});
