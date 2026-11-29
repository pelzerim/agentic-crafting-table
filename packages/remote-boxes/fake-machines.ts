import { MachineError } from './machines.ts';
import type { BoxMachines, Disk, DiskGrowth, Machine, MachineLaunch, Market, ScriptResult, Selection, SpotRequest, Subnet, Tags } from './machines.ts';

type Operation = keyof BoxMachines;
interface FakeMachine extends Omit<Machine, 'disks' | 'tags'> { tags: Record<string, string>; next?: Machine['state']; imageId: string; launch: MachineLaunch }
interface FakeDisk extends Omit<Disk, 'attachments' | 'tags'> { tags: Record<string, string>; deleteOnTermination?: boolean; attachment?: { machineId: string; device: string; state: 'attaching' | 'attached' | 'detaching' }; growth?: DiskGrowth[] }
interface FakeRequest extends Omit<SpotRequest, 'tags'> { tags: Record<string, string>; launch: MachineLaunch; zone: string; settlesTo?: string; settleReads?: number }

const DEFAULT_NETWORK = 'network-default';
const selected = (selection: Selection, id: string, tags: Record<string, string>) => 'ids' in selection
  ? selection.ids.includes(id) : selection.tagKey in tags && (selection.value === undefined || tags[selection.tagKey] === selection.value);

/**
 * An in-memory account for tests: machines, disks and persistent spot requests in zones, with the behaviour the box
 * operations depend on. State changes complete one listing later, as the provider's do. A machine type can lack capacity in
 * a zone; any operation can be made to fail before or after it takes effect. A terminated machine whose spot request is not
 * cancelled is replaced by the request, as a persistent request does.
 */
export class FakeMachines implements BoxMachines {
  /** The default network's subnets. */
  readonly subnets: Subnet[];
  /** Subnets of other networks, named for boxes instead of the default network's. */
  private otherNetworkSubnets: Subnet[] = [];
  /** Whether the account has a default network in the region; without one it lists no default subnets. */
  defaultNetwork = true;
  readonly calls: string[] = [];
  private machineList = new Map<string, FakeMachine>();
  private diskList = new Map<string, FakeDisk>();
  private requestList = new Map<string, FakeRequest>();
  private launchTokens = new Map<string, string>();
  /** By network and name, as the provider keeps a group's name unique within its network. */
  private groups = new Map<string, { id: string; name: string; network: string; tags: Record<string, string> }>();
  private counter = 0;
  private withoutCapacity = new Set<string>();
  private failures: { operation: Operation; when: 'before' | 'after'; error: Error }[] = [];
  /** Reads of a running machine before its remote commands answer. */
  remoteCommandsAfterReads = 0;
  private remoteReads = new Map<string, number>();
  image = 'image-1';
  /** The account the caller's identity is in. */
  account = 'fake-account';
  runScriptAnswer: (machineId: string, script: string) => ScriptResult = () => ({ status: 'success', exitCode: 0, stdout: '', stderr: '' });
  private scripts = new Map<string, { machineId: string; result: ScriptResult; reads: number }>();

  constructor(zones: readonly string[] = ['zone-a', 'zone-b', 'zone-c']) {
    this.subnets = zones.map((zone, index) => ({ id: `subnet-${index + 1}`, zone }));
  }
  /** A subnet of another network than the default one. */
  addSubnet(id: string, zone: string, network: string) { this.otherNetworkSubnets.push({ id, zone, network }); }
  private subnet(id: string) { return this.subnets.find(entry => entry.id === id) ?? this.otherNetworkSubnets.find(entry => entry.id === id); }

  /** The type has no capacity in the zone, for launches and for starts: of every market, or only of one. */
  noCapacity(type: string, zone: string, market?: Market) { this.withoutCapacity.add(`${type}@${zone}@${market ?? '*'}`); }
  capacityReturns(type: string, zone: string, market?: Market) { this.withoutCapacity.delete(`${type}@${zone}@${market ?? '*'}`); }
  private full(type: string, zone: string, market: Market) { return this.withoutCapacity.has(`${type}@${zone}@*`) || this.withoutCapacity.has(`${type}@${zone}@${market}`); }
  /** The next call of `operation` fails: before it takes effect, or after (as a response lost on the way back). */
  failNext(operation: Operation, when: 'before' | 'after' = 'before', error: Error = new MachineError('other', 'Injected', `injected failure of ${operation}`)) {
    this.failures.push({ operation, when, error });
  }
  /** The machine stops by itself (idle), with the stop time the provider gives, or none. */
  stopsItself(machineId: string, at?: string) {
    const machine = this.machine(machineId);
    machine.state = 'stopped'; machine.next = undefined; machine.stoppedAt = at;
  }
  /** The provider stops a spot machine to take back its capacity. */
  interrupt(machineId: string) {
    const machine = this.machine(machineId);
    machine.state = 'stopped'; machine.next = undefined; machine.stoppedAt = undefined;
    const request = machine.spotRequestId ? this.requestList.get(machine.spotRequestId) : undefined;
    if (request) { request.state = 'disabled'; request.statusCode = 'instance-stopped-no-capacity'; }
  }
  /** Listings of the disk's machine leave out whether the disk is deleted with it. */
  hideDeleteOnTermination(diskId: string) { this.hiddenDeleteOnTermination.add(diskId); }
  private hiddenDeleteOnTermination = new Set<string>();
  /** The disk is deleted with its machine, as a launch without the box's setting would leave it. */
  deleteDiskOnTermination(diskId: string) { this.disk(diskId).deleteOnTermination = true; }
  /** What exists now: machines not terminated, disks not deleted, spot requests that may still launch. */
  inventory() {
    this.settle();
    return {
      machines: [...this.machineList.values()].filter(machine => machine.state !== 'terminated').map(machine => this.view(machine)),
      disks: [...this.diskList.values()].filter(disk => disk.state !== 'deleted').map(disk => this.diskView(disk)),
      spotRequests: [...this.requestList.values()].filter(request => ['open', 'active', 'disabled'].includes(request.state)).map(request => this.requestView(request)),
    };
  }

  async imageId() { await this.enter('imageId'); return this.leave('imageId', this.image); }
  async defaultSubnets() { await this.enter('defaultSubnets'); return this.leave('defaultSubnets', this.defaultNetwork ? this.subnets.map(subnet => ({ ...subnet })) : []); }
  async namedSubnets(ids: readonly string[]) {
    await this.enter('namedSubnets');
    const missing = ids.find(id => !this.subnet(id));
    if (missing) throw new MachineError('not-found', 'InvalidSubnetID.NotFound', `The subnet ID '${missing}' does not exist`);
    return this.leave('namedSubnets', ids.map(id => ({ network: DEFAULT_NETWORK, ...this.subnet(id)! })).sort((a, b) => a.zone.localeCompare(b.zone)));
  }
  async securityGroup(name: string, tags: Tags, subnetId?: string) {
    await this.enter('securityGroup');
    const network = subnetId ? this.subnet(subnetId)?.network ?? DEFAULT_NETWORK : DEFAULT_NETWORK;
    if (!subnetId && !this.defaultNetwork) throw new MachineError('not-found', 'NoDefaultNetwork', 'The account has no default network in this region.');
    const key = `${network}/${name}`;
    if (!this.groups.has(key)) this.groups.set(key, { id: `group-${this.groups.size + 1}`, name, network, tags: { ...tags } });
    return this.leave('securityGroup', this.groups.get(key)!.id);
  }
  async securityGroups(selection: Selection) {
    await this.enter('securityGroups');
    return this.leave('securityGroups', this.groupList().filter(group => selected(selection, group.id, group.tags)));
  }
  async deleteSecurityGroup(groupId: string) {
    await this.enter('deleteSecurityGroup');
    const group = [...this.groups.entries()].find(([, entry]) => entry.id === groupId);
    if (!group) throw new MachineError('not-found', 'InvalidGroup.NotFound', `no group ${groupId}`);
    this.groups.delete(group[0]);
    return this.leave('deleteSecurityGroup', undefined);
  }
  /** The security groups that exist now. */
  groupList() { return [...this.groups.values()].map(group => ({ ...group, tags: { ...group.tags } })); }
  async launch(request: MachineLaunch) {
    await this.enter('launch');
    const earlier = this.launchTokens.get(request.launchToken);
    if (earlier) return this.leave('launch', this.view(this.machine(earlier)));
    const subnet = this.subnet(request.subnetId);
    if (!subnet) throw new MachineError('not-found', 'InvalidSubnetID.NotFound', `no subnet ${request.subnetId}`);
    if (this.full(request.type, subnet.zone, request.market)) throw new MachineError('capacity', 'InsufficientInstanceCapacity', `no ${request.type} capacity in ${subnet.zone}`);
    const machine = this.create(request, subnet);
    this.launchTokens.set(request.launchToken, machine.id);
    return this.leave('launch', this.view(machine));
  }
  async machines(selection: Selection) {
    await this.enter('machines'); this.settle();
    return this.leave('machines', [...this.machineList.values()].filter(machine => selected(selection, machine.id, machine.tags)).map(machine => this.view(machine)));
  }
  async disks(selection: Selection) {
    await this.enter('disks'); this.settle();
    return this.leave('disks', [...this.diskList.values()].filter(disk => disk.state !== 'deleted' && selected(selection, disk.id, disk.tags)).map(disk => this.diskView(disk)));
  }
  async spotRequests(selection: Selection) {
    await this.enter('spotRequests'); this.settle();
    return this.leave('spotRequests', [...this.requestList.values()].filter(request => selected(selection, request.id, request.tags)).map(request => this.requestView(request)));
  }
  async stop(machineId: string) {
    await this.enter('stop');
    const machine = this.machine(machineId);
    if (machine.state === 'running' || machine.state === 'pending') { machine.state = 'stopping'; machine.next = 'stopped'; machine.stoppedAt = undefined; }
    else if (machine.state !== 'stopped' && machine.state !== 'stopping') throw new MachineError('incorrect-state', 'IncorrectInstanceState', `${machineId} is ${machine.state}`);
    const request = machine.spotRequestId ? this.requestList.get(machine.spotRequestId) : undefined;
    // The request reads marked-for-stop until a listing after the machine has stopped, as the provider's does.
    if (request?.state === 'active') { request.state = 'disabled'; request.statusCode = 'marked-for-stop'; request.settlesTo = 'instance-stopped-by-user'; request.settleReads = this.markedForStopReads; }
    return this.leave('stop', undefined);
  }
  async start(machineId: string) {
    await this.enter('start');
    const machine = this.machine(machineId);
    if (machine.state === 'running' || machine.state === 'pending') return this.leave('start', undefined);
    if (machine.state !== 'stopped') throw new MachineError('incorrect-state', 'IncorrectInstanceState', `${machineId} is ${machine.state}`);
    if (!this.attachedTo(machineId).some(disk => disk.attachment!.device === machine.rootDevice)) throw new MachineError('incorrect-state', 'IncorrectInstanceState', `${machineId} has no root device`);
    const spot = machine.spotRequestId ? this.requestList.get(machine.spotRequestId) : undefined;
    if (spot?.statusCode === 'marked-for-stop') throw new MachineError('incorrect-state', 'IncorrectSpotRequestState', `the spot request of ${machineId} is not in a state that supports start`);
    if (this.full(machine.type, machine.zone, machine.market)) throw new MachineError('capacity', 'InsufficientInstanceCapacity', `no ${machine.type} capacity in ${machine.zone}`);
    machine.state = 'pending'; machine.next = 'running';
    const request = machine.spotRequestId ? this.requestList.get(machine.spotRequestId) : undefined;
    if (request?.state === 'disabled') { request.state = 'active'; request.statusCode = 'fulfilled'; }
    return this.leave('start', undefined);
  }
  async terminate(machineId: string) {
    await this.enter('terminate');
    const machine = this.machine(machineId);
    if (machine.state !== 'terminated' && machine.state !== 'shutting-down') { machine.state = 'shutting-down'; machine.next = 'terminated'; }
    return this.leave('terminate', undefined);
  }
  async setType(machineId: string, type: string) {
    await this.enter('setType');
    const machine = this.machine(machineId);
    if (machine.state !== 'stopped') throw new MachineError('incorrect-state', 'IncorrectInstanceState', `${machineId} is ${machine.state}`);
    if (machine.market === 'spot') throw new MachineError('other', 'UnsupportedOperation', 'the type of a spot machine cannot be changed');
    machine.type = type;
    return this.leave('setType', undefined);
  }
  async detachDisk(diskId: string) {
    await this.enter('detachDisk');
    const disk = this.disk(diskId), attachment = disk.attachment;
    if (!attachment) throw new MachineError('incorrect-state', 'IncorrectState', `${diskId} is not attached`);
    const machine = this.machine(attachment.machineId);
    if (attachment.device === machine.rootDevice && machine.state !== 'stopped') throw new MachineError('incorrect-state', 'IncorrectState', `the root disk of ${machine.id} detaches only while it is stopped`);
    attachment.state = 'detaching';
    return this.leave('detachDisk', undefined);
  }
  async attachDisk(diskId: string, machineId: string, device: string) {
    await this.enter('attachDisk');
    const disk = this.disk(diskId), machine = this.machine(machineId);
    if (disk.state !== 'available') throw new MachineError('incorrect-state', 'VolumeInUse', `${diskId} is ${disk.state}`);
    if (disk.zone !== machine.zone) throw new MachineError('other', 'InvalidVolume.ZoneMismatch', `${diskId} is in ${disk.zone}, ${machineId} in ${machine.zone}`);
    if (!['stopped', 'running'].includes(machine.state) || (device === machine.rootDevice && machine.state !== 'stopped')) throw new MachineError('incorrect-state', 'IncorrectInstanceState', `${machineId} is ${machine.state}`);
    if (this.attachedTo(machineId).some(other => other.attachment!.device === device)) throw new MachineError('other', 'InvalidParameterValue', `${device} is in use on ${machineId}`);
    disk.state = 'in-use'; disk.attachment = { machineId, device, state: 'attaching' };
    return this.leave('attachDisk', undefined);
  }
  async deleteDisk(diskId: string) {
    await this.enter('deleteDisk');
    const disk = this.disk(diskId);
    if (disk.state !== 'available') throw new MachineError('incorrect-state', 'VolumeInUse', `${diskId} is ${disk.state}`);
    disk.state = 'deleted';
    return this.leave('deleteDisk', undefined);
  }
  async growDisk(diskId: string, sizeGb: number) {
    await this.enter('growDisk');
    const disk = this.disk(diskId);
    if (sizeGb < disk.sizeGb) throw new MachineError('other', 'InvalidParameterValue', 'a disk cannot shrink');
    disk.sizeGb = sizeGb; disk.growth = ['modifying', 'optimizing', 'completed'];
    return this.leave('growDisk', undefined);
  }
  async diskGrowth(diskId: string) {
    await this.enter('diskGrowth');
    const disk = this.disk(diskId), growth = disk.growth;
    if (!growth) return this.leave('diskGrowth', undefined);
    const current = growth[0];
    if (growth.length > 1) growth.shift();
    return this.leave('diskGrowth', current);
  }
  async cancelSpotRequests(requestIds: readonly string[]) {
    await this.enter('cancelSpotRequests');
    for (const id of requestIds) {
      const request = this.requestList.get(id);
      if (!request) throw new MachineError('not-found', 'InvalidSpotInstanceRequestID.NotFound', `no request ${id}`);
      request.state = 'cancelled';
    }
    return this.leave('cancelSpotRequests', undefined);
  }
  async tag(resourceIds: readonly string[], tags: Tags) {
    await this.enter('tag');
    for (const id of resourceIds) Object.assign(this.tagsOf(id), tags);
    return this.leave('tag', undefined);
  }
  async untag(resourceIds: readonly string[], keys: readonly string[]) {
    await this.enter('untag');
    for (const id of resourceIds) { const tags = this.tagsOf(id); for (const key of keys) delete tags[key]; }
    return this.leave('untag', undefined);
  }
  async remoteCommandsReady(machineId: string) {
    await this.enter('remoteCommandsReady'); this.settle();
    const machine = this.machine(machineId);
    if (machine.state !== 'running') return this.leave('remoteCommandsReady', false);
    const reads = (this.remoteReads.get(machineId) ?? 0) + 1; this.remoteReads.set(machineId, reads);
    return this.leave('remoteCommandsReady', reads > this.remoteCommandsAfterReads);
  }
  async runScript(machineId: string, script: string) {
    await this.enter('runScript');
    if (this.machine(machineId).state !== 'running') throw new MachineError('incorrect-state', 'InvalidInstanceId', `${machineId} is not running`);
    const id = `command-${++this.counter}`;
    this.scripts.set(id, { machineId, result: this.runScriptAnswer(machineId, script), reads: 0 });
    return this.leave('runScript', id);
  }
  async scriptResult(commandId: string, machineId: string) {
    await this.enter('scriptResult');
    const script = this.scripts.get(commandId);
    if (!script || script.machineId !== machineId) return this.leave('scriptResult', undefined);
    script.reads++;
    return this.leave('scriptResult', script.reads === 1 ? { status: 'running' as const, stdout: '', stderr: '' } : script.result);
  }
  /** Listings after a spot machine stopped during which its request still reads marked-for-stop. */
  markedForStopReads = 3;
  /** Whether the local session program runs. */
  sessionPluginRuns = true;
  async sessionPluginReady() {
    await this.enter('sessionPluginReady');
    if (!this.sessionPluginRuns) throw new MachineError('other', 'SessionPluginUnavailable', 'The session plugin is missing or cannot run on this computer.');
    return this.leave('sessionPluginReady', undefined);
  }
  proxyCommand(machineId: string) { return ['fake-proxy', machineId]; }
  /** The prices the account answers; undefined answers nothing, as a profile without price rights would leave the estimate. */
  prices: { onDemand?: number; spot?: number; disk?: number } = {};
  async onDemandHourly() { await this.enter('onDemandHourly'); return this.leave('onDemandHourly', this.prices.onDemand); }
  async spotHourly() { await this.enter('spotHourly'); return this.leave('spotHourly', this.prices.spot); }
  async diskPerGbMonth() { await this.enter('diskPerGbMonth'); return this.leave('diskPerGbMonth', this.prices.disk); }
  async identity() { await this.enter('identity'); return this.leave('identity', { account: this.account, arn: 'fake-identity' }); }
  async instanceProfileExists(name: string) { await this.enter('instanceProfileExists'); return this.leave('instanceProfileExists', name === 'box-profile'); }

  private async enter(operation: Operation) {
    this.calls.push(operation);
    const index = this.failures.findIndex(failure => failure.operation === operation && failure.when === 'before');
    if (index >= 0) throw this.failures.splice(index, 1)[0].error;
  }
  private leave<T>(operation: Operation, value: T): T {
    const index = this.failures.findIndex(failure => failure.operation === operation && failure.when === 'after');
    if (index >= 0) throw this.failures.splice(index, 1)[0].error;
    return value;
  }
  private create(launch: MachineLaunch, subnet: Subnet, request?: FakeRequest) {
    const id = `machine-${++this.counter}`, diskId = `disk-${++this.counter}`;
    const machine: FakeMachine = { id, state: 'pending', next: 'running', type: launch.type, zone: subnet.zone, subnetId: subnet.id, rootDevice: '/dev/sda1', market: launch.market,
      tags: { ...launch.tags }, imageId: launch.imageId, launch, launchedAt: new Date(Date.UTC(2026, 10, 25, 8, 0, this.counter)).toISOString() };
    this.machineList.set(id, machine);
    this.diskList.set(diskId, { id: diskId, state: 'in-use', sizeGb: launch.diskGb, zone: subnet.zone, tags: { ...launch.tags }, attachment: { machineId: id, device: '/dev/sda1', state: 'attached' } });
    if (launch.market === 'spot') {
      const spot = request ?? { id: `request-${++this.counter}`, state: 'active' as const, tags: { ...launch.tags }, launch, zone: subnet.zone };
      spot.state = 'active'; spot.statusCode = 'fulfilled'; spot.machineId = id; this.requestList.set(spot.id, spot);
      machine.spotRequestId = spot.id;
    }
    return machine;
  }
  /** Completes the state changes made since the last listing. */
  private settle() {
    for (const request of this.requestList.values()) {
      const machine = request.machineId ? this.machineList.get(request.machineId) : undefined;
      if (!request.settlesTo || machine?.state !== 'stopped' || machine.next) continue;
      if ((request.settleReads = Math.min(request.settleReads ?? 0, this.markedForStopReads) - 1) <= 0) { request.statusCode = request.settlesTo; request.settlesTo = undefined; }
    }
    for (const machine of [...this.machineList.values()]) {
      if (!machine.next) continue;
      machine.state = machine.next; machine.next = undefined;
      if (machine.state !== 'terminated') continue;
      // The root disk is kept: boxes launch with their disk outliving the machine.
      for (const disk of this.attachedTo(machine.id)) { disk.attachment = undefined; disk.state = disk.deleteOnTermination ? 'deleted' : 'available'; }
      const request = machine.spotRequestId ? this.requestList.get(machine.spotRequestId) : undefined;
      if (request && request.state !== 'cancelled' && request.state !== 'closed') {
        const subnet = this.subnet(request.launch.subnetId) ?? this.subnets.find(entry => entry.zone === request.zone)!;
        this.create(request.launch, subnet, request);
      }
    }
    for (const disk of this.diskList.values()) {
      if (disk.attachment?.state === 'attaching') disk.attachment.state = 'attached';
      else if (disk.attachment?.state === 'detaching') { disk.attachment = undefined; disk.state = 'available'; }
    }
  }
  private machine(id: string) {
    const machine = this.machineList.get(id);
    if (!machine) throw new MachineError('not-found', 'InvalidInstanceID.NotFound', `no machine ${id}`);
    return machine;
  }
  private disk(id: string) {
    const disk = this.diskList.get(id);
    if (!disk || disk.state === 'deleted') throw new MachineError('not-found', 'InvalidVolume.NotFound', `no disk ${id}`);
    return disk;
  }
  private tagsOf(id: string) {
    const found = this.machineList.get(id)?.tags ?? this.diskList.get(id)?.tags ?? this.requestList.get(id)?.tags;
    if (!found) throw new MachineError('not-found', 'InvalidID', `no resource ${id}`);
    return found;
  }
  private attachedTo(machineId: string) { return [...this.diskList.values()].filter(disk => disk.attachment?.machineId === machineId); }
  private view(machine: FakeMachine): Machine {
    return { id: machine.id, state: machine.state, type: machine.type, zone: machine.zone, subnetId: machine.subnetId, rootDevice: machine.rootDevice, market: machine.market,
      ...(machine.spotRequestId ? { spotRequestId: machine.spotRequestId } : {}), tags: { ...machine.tags }, launchedAt: machine.launchedAt, ...(machine.state === 'stopped' && machine.stoppedAt ? { stoppedAt: machine.stoppedAt } : {}),
      disks: machine.state === 'terminated' ? [] : this.attachedTo(machine.id).map(disk => ({ device: disk.attachment!.device, diskId: disk.id, ...(this.hiddenDeleteOnTermination.has(disk.id) ? {} : { deleteOnTermination: disk.deleteOnTermination ?? false }) })) };
  }
  private diskView(disk: FakeDisk): Disk {
    return { id: disk.id, state: disk.state, sizeGb: disk.sizeGb, zone: disk.zone, tags: { ...disk.tags },
      attachments: disk.attachment ? [{ machineId: disk.attachment.machineId, device: disk.attachment.device, state: disk.attachment.state }] : [] };
  }
  private requestView(request: FakeRequest): SpotRequest {
    return { id: request.id, state: request.state, ...(request.statusCode ? { statusCode: request.statusCode } : {}), ...(request.machineId ? { machineId: request.machineId } : {}), tags: { ...request.tags } };
  }
}
