import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeMachines } from './fake-machines.ts';
import { BOX_TAG, BoxCloud, REPLACEMENT_TAG, TEST_TAG } from './lifecycle.ts';
import type { BoxIdentity, BoxPlacement, BoxSpec, MoveState, MoveStep } from './lifecycle.ts';
import { MachineError } from './machines.ts';
import type { BoxMachines } from './machines.ts';

const identity: BoxIdentity = { boxId: '0b6c2f7e-1d1e-4c55-9a6b-3f1a2b3c4d5e', itemId: 'agent-1', workspaceHash: 'a1b2c3d4' };
const spec: BoxSpec = { size: 'medium', diskGb: 150, market: 'spot', instanceProfile: 'box-profile', securityGroupName: 'act-box' };
const cloudOver = (machines: FakeMachines, options: { test?: boolean; onDemandWhenNoSpot?: boolean } = {}) => new BoxCloud(machines, { sleep: async () => {}, pollMs: 0, waitMs: 2000, ...options });

async function created(options: { market?: 'spot' | 'on-demand' } = {}) {
  const machines = new FakeMachines(), cloud = cloudOver(machines);
  const placement = await cloud.create(identity, { ...spec, ...options });
  return { machines, cloud, placement };
}
/** The account holds exactly the box: one running machine with the box's disk as root, its spot request when spot, and nothing else. */
function onlyTheBox(machines: FakeMachines, placement: BoxPlacement) {
  const inventory = machines.inventory();
  assert.deepEqual(inventory.machines.map(machine => [machine.id, machine.state]), [[placement.machineId, 'running']]);
  assert.deepEqual(inventory.disks.map(disk => [disk.id, disk.attachments[0]?.machineId, disk.attachments[0]?.device]), [[placement.diskId, placement.machineId, '/dev/sda1']]);
  assert.deepEqual(inventory.spotRequests.map(request => request.machineId), placement.market === 'spot' ? [placement.machineId] : []);
  assert.equal(inventory.machines[0].tags[BOX_TAG], identity.boxId);
  assert.equal(inventory.machines[0].tags[REPLACEMENT_TAG], undefined);
}

test('BOX-CREATE-03: the launch walks types and zones in order and moves on only for capacity errors', async () => {
  const machines = new FakeMachines(['zone-a', 'zone-b']), cloud = cloudOver(machines);
  machines.noCapacity('m7g.xlarge', 'zone-a'); machines.noCapacity('m7g.xlarge', 'zone-b'); machines.noCapacity('m6g.xlarge', 'zone-a');
  const placement = await cloud.create(identity, spec);
  assert.deepEqual([placement.type, placement.zone], ['m6g.xlarge', 'zone-b']);
  const other = new FakeMachines(), refusing = cloudOver(other);
  other.failNext('launch', 'before', new MachineError('permission', 'UnauthorizedOperation', 'not allowed'));
  await assert.rejects(refusing.create(identity, spec), /not allowed/, 'a permission error stops the walk');
  assert.equal(other.calls.filter(call => call === 'launch').length, 1);
  other.failNext('launch', 'before', new MachineError('quota', 'VcpuLimitExceeded', 'quota reached'));
  await assert.rejects(refusing.create(identity, spec), /quota reached/, 'a quota stops the walk');
  assert.equal(other.calls.filter(call => call === 'launch').length, 2);
  const full = new FakeMachines(['zone-a']), none = cloudOver(full, { onDemandWhenNoSpot: false });
  for (const type of ['m7g.xlarge', 'm6g.xlarge', 'm8g.xlarge', 't4g.xlarge']) full.noCapacity(type, 'zone-a');
  await assert.rejects(none.create(identity, spec), (error: unknown) => error instanceof MachineError && error.kind === 'capacity' && /m7g\.xlarge, m6g\.xlarge/.test(error.message));
});

test('BOX-CREATE-02: the machine, its disk and its spot request carry the box tags; a test run adds act:test', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines, { test: true });
  const placement = await cloud.create(identity, spec);
  const { machines: [machine], disks: [disk], spotRequests: [request] } = machines.inventory();
  for (const tags of [machine.tags, disk.tags, request.tags])
    assert.deepEqual(tags, { [BOX_TAG]: identity.boxId, 'act:item': 'agent-1', 'act:workspace': 'a1b2c3d4', Name: 'act-box-0b6c2f7e', [TEST_TAG]: '1' });
  assert.equal(placement.spotRequestId, request.id);
  assert.equal(cloudOver(new FakeMachines()).tags(identity)[TEST_TAG], undefined);
});

test('BOX-SPOT-01: a spot box has a persistent request; an interruption stops the machine and keeps the disk', async () => {
  const { machines, cloud, placement } = await created();
  assert.equal(placement.market, 'spot');
  machines.interrupt(placement.machineId);
  const inventory = machines.inventory();
  assert.equal(inventory.machines[0].state, 'stopped'); assert.equal(inventory.spotRequests[0].state, 'disabled');
  assert.equal(await cloud.interrupted(placement), true, 'the request says the provider stopped it');
  await cloud.start(placement); await cloud.stop(placement);
  assert.equal(await cloud.interrupted(placement), false, 'a stop the box asked for is not an interruption');
  assert.deepEqual(inventory.disks.map(disk => disk.id), [placement.diskId]);
  const onDemand = await created({ market: 'on-demand' });
  assert.equal(onDemand.machines.inventory().spotRequests.length, 0);
});

test('BOX-SPOT-06: terminating cancels the spot request first, so nothing launches again, then deletes the disk', async () => {
  const { machines, cloud } = await created();
  machines.calls.length = 0;
  await cloud.terminate(identity.boxId);
  assert.ok(machines.calls.indexOf('cancelSpotRequests') < machines.calls.indexOf('terminate'), 'the request is cancelled before the machine is terminated');
  assert.deepEqual(machines.inventory(), { machines: [], disks: [], spotRequests: [] });
  await cloud.terminate(identity.boxId);
  assert.deepEqual(machines.inventory(), { machines: [], disks: [], spotRequests: [] }, 'terminating again finds nothing to do');
});

test('a persistent request left open replaces a terminated machine, which is why terminate cancels it first', async () => {
  const { machines, placement } = await created();
  await machines.terminate(placement.machineId);
  const inventory = machines.inventory();
  assert.equal(inventory.machines.length, 1); assert.notEqual(inventory.machines[0].id, placement.machineId);
});

test('BOX-CREATE-02: list by tag finds boxes no record points to, and disks with no machine', async () => {
  const { cloud, placement } = await created();
  const second = { ...identity, boxId: '7d1e2f3a-0000-4000-8000-000000000002' };
  const other = await cloud.create(second, { ...spec, market: 'on-demand' });
  await cloud.machines.cancelSpotRequests([placement.spotRequestId!]);
  await cloud.machines.terminate(placement.machineId);
  const listed = await cloud.inventory();
  assert.deepEqual(listed.map(box => box.boxId).sort(), [identity.boxId, second.boxId].sort());
  const orphan = listed.find(box => box.boxId === identity.boxId)!;
  assert.deepEqual(orphan.machines.filter(machine => machine.state !== 'shutting-down'), []);
  assert.deepEqual(orphan.disks.map(disk => disk.id), [placement.diskId], 'the disk outlives its machine and is listed');
  assert.deepEqual(listed.find(box => box.boxId === second.boxId)!.machines.map(machine => machine.id), [other.machineId]);
});

const createSteps = ['imageId', 'defaultSubnets', 'securityGroup', 'machines', 'launch', 'remoteCommandsReady'] as const;
for (const operation of createSteps) for (const when of ['before', 'after'] as const) {
  test(`a create that fails ${when} ${operation} is continued by creating again: one machine, one disk, one request`, async () => {
    const machines = new FakeMachines(), cloud = cloudOver(machines);
    machines.failNext(operation, when);
    await assert.rejects(cloud.create(identity, spec), /injected failure/);
    const placement = await cloud.create(identity, spec);
    onlyTheBox(machines, placement);
  });
}

test('BOX-CONFIG-03: resize on demand stops, changes the type and starts; a type without capacity moves on to the next', async () => {
  const { machines, cloud, placement } = await created({ market: 'on-demand' });
  machines.noCapacity('m7g.2xlarge', placement.zone);
  machines.calls.length = 0;
  const resized = await cloud.resize(identity, placement, 'large', 'box-profile', undefined, () => {});
  assert.equal(resized.machineId, placement.machineId, 'the same machine');
  assert.equal(resized.type, 'm6g.2xlarge');
  assert.deepEqual(machines.calls.filter(call => ['stop', 'setType', 'start', 'launch'].includes(call)), ['stop', 'setType', 'start', 'setType', 'start']);
  onlyTheBox(machines, resized);
});

test('BOX-CONFIG-03: resize on spot always moves the disk: a stopped spot machine\'s type cannot be changed', async () => {
  const { machines, cloud, placement } = await created();
  machines.calls.length = 0;
  const resized = await cloud.resize(identity, placement, 'large', 'box-profile', undefined, () => {});
  assert.notEqual(resized.machineId, placement.machineId); assert.equal(resized.diskId, placement.diskId); assert.equal(resized.type, 'm7g.2xlarge');
  assert.ok(!machines.calls.includes('setType'));
  onlyTheBox(machines, resized);
});

test('BOX-CONFIG-03: the disk grows and never shrinks', async () => {
  const { machines, cloud, placement } = await created();
  assert.equal(await cloud.grow(placement, 200), 200);
  assert.equal(machines.inventory().disks[0].sizeGb, 200);
  await assert.rejects(cloud.grow(placement, 100), /never shrink/);
  machines.calls.length = 0;
  assert.equal(await cloud.grow(placement, 200), 200);
  assert.ok(!machines.calls.includes('growDisk'), 'the same size changes nothing');
});

test('BOX-SPOT-03: switching spot to on demand moves the disk to an on-demand machine in the same zone and drops the spot request', async () => {
  const { machines, cloud, placement } = await created();
  const steps: MoveStep[] = [];
  const moved = await cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', undefined, () => {}, step => { steps.push(step); });
  assert.equal(moved.market, 'on-demand'); assert.equal(moved.zone, placement.zone); assert.equal(moved.diskId, placement.diskId);
  assert.deepEqual(steps, ['stopping', 'launching', 'stopping-replacement', 'removing-replacement-disk', 'retiring', 'waiting-for-disk', 'attaching', 'starting', 'retagging']);
  onlyTheBox(machines, moved);
});

test('BOX-SPOT-03: an interrupted box that did not come back moves to the next type, then to on demand', async () => {
  const { machines, cloud, placement } = await created();
  machines.interrupt(placement.machineId);
  for (const type of ['m6g.xlarge', 'm8g.xlarge', 't4g.xlarge', 'm7g.xlarge']) machines.noCapacity(type, placement.zone, 'spot');
  const moved = await cloud.replaceInterrupted(identity, placement, 'medium', 'box-profile', undefined, () => {});
  assert.equal(moved.market, 'on-demand', 'no spot capacity of any type in the zone: on demand');
  onlyTheBox(machines, moved);
  machines.capacityReturns('m6g.xlarge', placement.zone, 'spot');
  const again = await cloud.setMarket(identity, moved, 'spot', 'medium', 'box-profile', undefined, () => {});
  assert.deepEqual([again.market, again.type], ['spot', 'm6g.xlarge']);
  onlyTheBox(machines, again);
});

const moveOperations: (keyof BoxMachines)[] = ['stop', 'launch', 'detachDisk', 'deleteDisk', 'attachDisk', 'start', 'cancelSpotRequests', 'terminate', 'tag', 'untag'];
for (const operation of moveOperations) for (const when of ['before', 'after'] as const) {
  test(`BOX-SPOT-03: a move that fails ${when} ${operation} continues from its saved state and leaves nothing orphaned`, async () => {
    const { machines, cloud, placement } = await created();
    let saved: MoveState | undefined;
    const save = (move: MoveState | undefined) => { saved = move; };
    machines.failNext(operation, when);
    await assert.rejects(cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', undefined, save), /injected failure/);
    assert.ok(saved, 'the move is saved while it is unfinished');
    assert.deepEqual((await machines.disks({ tagKey: BOX_TAG, value: identity.boxId })).map(disk => disk.id), [placement.diskId], 'the box disk survives and is found by its tag');
    const moved = await cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', saved, save);
    assert.equal(saved, undefined, 'a finished move is cleared');
    assert.equal(moved.diskId, placement.diskId);
    onlyTheBox(machines, moved);
  });
}

test('a move never deletes a disk that carries the box tag', async () => {
  const { machines, cloud, placement } = await created();
  await machines.tag([placement.diskId], { [REPLACEMENT_TAG]: identity.boxId });
  await assert.rejects(cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', undefined, () => {}), /Refusing to delete/);
  assert.ok(machines.inventory().disks.some(disk => disk.id === placement.diskId));
});

test('BOX-LINK-01/02: the key goes on through remote commands and the host key comes back; anything but one ed25519 key is refused', async () => {
  const { machines, cloud, placement } = await created();
  let script = '';
  machines.runScriptAnswer = (_machine, text) => { script = text; return { status: 'success', exitCode: 0, stdout: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey root@box\n', stderr: '' }; };
  const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPersonKey act';
  assert.equal(await cloud.trust(placement.machineId, key), 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey');
  assert.match(script, /authorized_keys/); assert.ok(script.includes(key));
  await assert.rejects(cloud.trust(placement.machineId, `${key}'; rm -rf / '`), /not one ed25519 public key/);
  machines.runScriptAnswer = () => ({ status: 'failed', exitCode: 1, stdout: '', stderr: 'disk full' });
  await assert.rejects(cloud.trust(placement.machineId, key), /disk full/);
});

test('BOX-SPOT-03: a move never detaches the box disk from the old machine; it cancels, terminates, then attaches the disk once it is available', async () => {
  const { machines, cloud, placement } = await created();
  const detached: string[] = [];
  const detach = machines.detachDisk.bind(machines);
  machines.detachDisk = async diskId => { detached.push(diskId); return detach(diskId); };
  machines.calls.length = 0;
  const moved = await cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', undefined, () => {});
  assert.ok(!detached.includes(placement.diskId), 'the box disk is never detached from its machine');
  const order = (name: string) => machines.calls.indexOf(name);
  assert.ok(order('cancelSpotRequests') < order('terminate') && order('terminate') < order('attachDisk'), machines.calls.join(' '));
  onlyTheBox(machines, moved);
});

test('BOX-SPOT-03: a move refuses to terminate a machine whose box disk would be deleted with it', async () => {
  const { machines, cloud, placement } = await created();
  machines.deleteDiskOnTermination(placement.diskId);
  await assert.rejects(cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', undefined, () => {}), /deleted with/);
  assert.ok(machines.inventory().disks.some(disk => disk.id === placement.diskId));
  assert.ok(machines.inventory().machines.some(machine => machine.id === placement.machineId), 'the old machine is not terminated');
});

test('BOX-CREATE-04: a create checks the instance profile before it launches anything', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines);
  await assert.rejects(cloud.create(identity, { ...spec, instanceProfile: 'missing-profile' }), /instance profile missing-profile/);
  assert.ok(!machines.calls.includes('launch'));
});

test('the first trusted script schedules a safety shutdown unless the box is installed; the install cancels it', async () => {
  const { machines, cloud, placement } = await created();
  let script = '';
  machines.runScriptAnswer = (_machine, text) => { script = text; return { status: 'success', exitCode: 0, stdout: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey root@box\n', stderr: '' }; };
  await cloud.trust(placement.machineId, 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPersonKey act');
  assert.match(script, /\[ -f \/home\/ubuntu\/\.act-box\/installed-bundle \] \|\| shutdown -h \+120/);
});

test('the security group carries the box group tag, and the test tag on a live run', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines, { test: true });
  await cloud.create(identity, spec);
  assert.deepEqual(machines.groupList().map(group => group.tags), [{ Name: 'act-box', 'act:box-group': 'act-box', [TEST_TAG]: '1' }]);
});

test('BOX-SPOT-03: a move cancels the old spot request before it launches anything, so the provider cannot start the old machine meanwhile', async () => {
  const { machines, cloud, placement } = await created();
  machines.interrupt(placement.machineId);
  machines.calls.length = 0;
  let saved: MoveState | undefined;
  machines.failNext('launch', 'before');
  await assert.rejects(cloud.replaceInterrupted(identity, placement, 'medium', 'box-profile', undefined, move => { saved = move; }));
  assert.ok(machines.calls.indexOf('cancelSpotRequests') >= 0 && machines.calls.indexOf('cancelSpotRequests') < machines.calls.indexOf('launch'), machines.calls.join(' '));
  assert.equal(saved?.oldRequestCancelled, true, 'the move says the box will not come back by itself');
  assert.equal(machines.inventory().spotRequests.length, 0);
  const moved = await cloud.replaceInterrupted(identity, placement, 'medium', 'box-profile', saved, move => { saved = move; });
  onlyTheBox(machines, moved);
});

test('BOX-SPOT-03: a move refuses to terminate the old machine when it cannot tell that the box disk outlives it', async () => {
  const { machines, cloud, placement } = await created();
  machines.hideDeleteOnTermination(placement.diskId);
  await assert.rejects(cloud.setMarket(identity, placement, 'on-demand', 'medium', 'box-profile', undefined, () => {}), /cannot tell/);
  assert.ok(machines.inventory().machines.some(machine => machine.id === placement.machineId));
  assert.ok(machines.inventory().disks.some(disk => disk.id === placement.diskId));
});

test('a launch whose token answers a machine that has ended, or another request, launches again under a new token', async () => {
  const { machines, cloud, placement } = await created();
  await machines.cancelSpotRequests([placement.spotRequestId!]);
  await machines.terminate(placement.machineId);
  machines.inventory();
  const again = await cloud.create(identity, spec);
  assert.notEqual(again.machineId, placement.machineId);
  assert.equal(machines.inventory().machines.find(machine => machine.id === again.machineId)?.state, 'running');
  const other = new FakeMachines(), fresh = cloudOver(other);
  other.failNext('launch', 'before', new MachineError('other', 'IdempotentParameterMismatch', 'the token was used with other parameters'));
  const placed = await fresh.create(identity, spec);
  assert.equal(other.inventory().machines[0].id, placed.machineId);
});

test('a create refuses before anything is made when the session plugin cannot run on this computer', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines);
  machines.sessionPluginRuns = false;
  await assert.rejects(cloud.create(identity, spec), /session plugin .*missing or cannot run on this computer/);
  assert.deepEqual(machines.calls, ['sessionPluginReady']);
});

test('a stopped spot machine is started only once its request has left marked-for-stop, in a plain start and at the end of a move', async () => {
  const { machines, cloud, placement } = await created();
  await cloud.stop(placement);
  const started = await cloud.start(placement);
  assert.equal(machines.inventory().machines.find(machine => machine.id === started.machineId)?.state, 'running');
  const moved = await cloud.resize(identity, started, 'small', 'box-profile', undefined, () => {});
  onlyTheBox(machines, moved);
});

const MEDIUM = ['m7g.xlarge', 'm6g.xlarge', 'm8g.xlarge', 't4g.xlarge'];
test('a spot create with no spot capacity for any type of the size in any zone continues on demand, once, tagged the same, with no spot request left', async () => {
  const machines = new FakeMachines(['zone-a', 'zone-b']), cloud = cloudOver(machines);
  for (const type of MEDIUM) for (const zone of ['zone-a', 'zone-b']) machines.noCapacity(type, zone, 'spot');
  const placement = await cloud.create(identity, spec);
  assert.equal(placement.market, 'on-demand');
  const inventory = machines.inventory();
  assert.equal(inventory.machines.length, 1); assert.equal(inventory.spotRequests.length, 0);
  assert.equal(inventory.machines[0].tags[BOX_TAG], identity.boxId);
  assert.equal(machines.calls.filter(call => call === 'launch').length, MEDIUM.length * 2 + 1, 'every spot try, then one on-demand launch');
  onlyTheBox(machines, placement);
});

test('no fallback on any error other than no capacity, nor when the person chose to wait', async () => {
  const machines = new FakeMachines(['zone-a']), cloud = cloudOver(machines);
  machines.failNext('launch', 'before', new MachineError('quota', 'MaxSpotInstanceCountExceeded', 'spot quota reached'));
  await assert.rejects(cloud.create(identity, spec), /spot quota reached/);
  assert.equal(machines.calls.filter(call => call === 'launch').length, 1, 'no on-demand launch after a quota error');
  const waiting = new FakeMachines(['zone-a']), wait = cloudOver(waiting, { onDemandWhenNoSpot: false });
  for (const type of MEDIUM) waiting.noCapacity(type, 'zone-a', 'spot');
  await assert.rejects(wait.create(identity, spec), (error: unknown) => error instanceof MachineError && error.kind === 'capacity');
  assert.equal(waiting.inventory().machines.length, 0);
});

test('a spot box whose disk moves and finds no spot capacity for the replacement gets an on-demand replacement, after a resize too', async () => {
  const { machines, cloud, placement } = await created();
  for (const type of ['m7g.2xlarge', 'm6g.2xlarge', 'm8g.2xlarge', 't4g.2xlarge']) machines.noCapacity(type, placement.zone, 'spot');
  const resized = await cloud.resize(identity, placement, 'large', 'box-profile', undefined, () => {});
  assert.equal(resized.market, 'on-demand'); assert.equal(resized.diskId, placement.diskId);
  onlyTheBox(machines, resized);
  const waiting = cloudOver(machines, { onDemandWhenNoSpot: false }), back = await waiting.setMarket(identity, resized, 'on-demand', 'large', 'box-profile', undefined, () => {});
  const spotAgain = await cloud.setMarket(identity, back, 'spot', 'large', 'box-profile', undefined, () => {}).catch(() => undefined);
  assert.equal(spotAgain?.market, 'on-demand', 'asking for spot with none left lands on demand');
});

test('with the person\'s choice to wait, an interrupted spot box without spot capacity is not moved to on demand', async () => {
  const { machines, placement } = await created(), cloud = cloudOver(machines, { onDemandWhenNoSpot: false });
  machines.interrupt(placement.machineId);
  for (const type of MEDIUM) machines.noCapacity(type, placement.zone, 'spot');
  await assert.rejects(cloud.replaceInterrupted(identity, placement, 'medium', 'box-profile', undefined, () => {}), (error: unknown) => error instanceof MachineError && error.kind === 'capacity');
});

test('BOX-SETUP-AGENT-05: named subnets are used instead of the default network\'s, and the security group is made in their network', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines);
  machines.addSubnet('subnet-own-a', 'zone-a', 'network-own'); machines.addSubnet('subnet-own-b', 'zone-b', 'network-own');
  machines.noCapacity('m7g.xlarge', 'zone-a');
  const placement = await cloud.create(identity, { ...spec, subnetIds: ['subnet-own-a', 'subnet-own-b'] });
  assert.equal(placement.subnetId, 'subnet-own-b', 'the launch walks the named subnets, moving on for capacity');
  assert.ok(!machines.calls.includes('defaultSubnets'), 'the default network is not asked for');
  assert.deepEqual(machines.groupList().map(group => [group.name, group.network]), [['act-box', 'network-own']]);
  const moved = await cloud.resize(identity, placement, 'large', 'box-profile', undefined, () => {});
  assert.equal(moved.subnetId, 'subnet-own-b');
  assert.deepEqual(machines.groupList().map(group => group.network), ['network-own'], 'the move uses the group of the box\'s own network');
});

test('BOX-SETUP-AGENT-05: named subnets of more than one network, or a missing one, are refused before anything is made', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines);
  machines.addSubnet('subnet-own-a', 'zone-a', 'network-own'); machines.addSubnet('subnet-other', 'zone-b', 'network-other');
  await assert.rejects(cloud.create(identity, { ...spec, subnetIds: ['subnet-own-a', 'subnet-other'] }), /one network/);
  await assert.rejects(cloud.create(identity, { ...spec, subnetIds: ['subnet-missing'] }), /subnet-missing/);
  assert.deepEqual(machines.inventory().machines, []);
});

test('without a default network a create fails at network with the reason, and the default network made meanwhile is used by its retry', async () => {
  const machines = new FakeMachines(), cloud = cloudOver(machines);
  machines.defaultNetwork = false;
  await assert.rejects(cloud.create(identity, spec), /no default network/);
  assert.deepEqual(machines.inventory().machines, []);
  machines.defaultNetwork = true;
  onlyTheBox(machines, await cloud.create(identity, spec));
});
