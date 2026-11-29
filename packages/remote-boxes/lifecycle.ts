import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { BOX_SIZES } from './sizes.ts';
import type { BoxSize } from './sizes.ts';
import { INTERRUPTED_STATUS, MachineError, isCapacityError, isNotFound } from './machines.ts';
import type { BoxMachines, Disk, Machine, MachineLaunch, Market, SpotRequest, Subnet, Tags } from './machines.ts';

export const INSTALLATION_TAG = 'act:installation', BOX_TAG = 'act:box', REPLACEMENT_TAG = 'act:box-replacement', GROUP_TAG = 'act:box-group', SECURITY_GROUP = 'act-box', ITEM_TAG = 'act:item', WORKSPACE_TAG = 'act:workspace', TEST_TAG = 'act:test';
/** The user every box is reached as. */
export const BOX_USER = 'ubuntu';

/** `installationId` names the app installation that made the box; only it changes the box. */
export interface BoxIdentity { boxId: string; itemId: string; workspaceHash: string; installationId?: string }
/** Where a box lives in the account now: its machine, the disk that is the box, and how it is paid for. */
export interface BoxPlacement { machineId: string; diskId: string; zone: string; subnetId: string; type: string; market: Market; spotRequestId?: string }
/** `subnetIds`: the subnets boxes use instead of the default network's, all in one network. */
export interface BoxSpec { size: BoxSize; diskGb: number; market: Market; instanceProfile: string; securityGroupName: string; subnetIds?: readonly string[] }
export type CreateStep = 'image' | 'network' | 'launching' | 'starting' | 'remote-commands';
/** A disk move in progress, saved before each step so a move that died half way continues from what exists. */
export interface MoveState { id: string; types: readonly string[]; market: Market; onDemandAfter: boolean; instanceProfile: string; oldMachineId: string; replacementId?: string;
  /** The old machine's spot request was cancelled: the provider no longer starts it, so only the move (or its retry) brings the box back. */
  oldRequestCancelled?: boolean;
  /** Where the box is once its disk is on the replacement: the record follows the disk from that step on. */
  placement?: BoxPlacement }
export type MoveStep = 'stopping' | 'launching' | 'stopping-replacement' | 'removing-replacement-disk' | 'retiring' | 'waiting-for-disk' | 'attaching' | 'starting' | 'retagging';
export interface BoxInventory { boxId: string; machines: Machine[]; disks: Disk[]; spotRequests: SpotRequest[]; test: boolean }
export interface BoxCloudOptions {
  /** Marks everything made with `act:test=1`, for the live script's sweep. */
  test?: boolean;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  /** How long a machine, disk or remote command is waited for. */
  waitMs?: number;
  /** When a spot launch finds no capacity for any type of the size in any zone it may use, it is made on demand instead;
   * false fails it, as the person's "wait and tell me". Only the classified no-capacity error falls back. */
  onDemandWhenNoSpot?: boolean;
}

/** A wait for the machine, a disk or a remote command that ran out, told apart from errors the provider or the box wrote. */
export class TimedOut extends Error {}
const ENDED_MACHINE = new Set(['shutting-down', 'terminated']);
const LIVE_REQUEST = new Set(['open', 'active', 'disabled']);
const shortId = (boxId: string) => boxId.replace(/-/g, '').slice(0, 8);
export const boxName = (boxId: string) => `act-box-${shortId(boxId)}`;
/** A launch token the provider keeps, so retrying the same launch makes nothing twice. At most 64 characters. */
const launchToken = (...parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 64);
const ED25519_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}(?: [A-Za-z0-9@._-]{1,100})?$/;

/**
 * The box operations over `BoxMachines` (sections 4, 4a): create, start, stop, resize, grow, move the disk, terminate and
 * list by tag. Every operation reads what exists before it acts, so running it again after a crash continues it.
 */
export class BoxCloud {
  readonly machines: BoxMachines;
  private test: boolean;
  private sleep: (ms: number) => Promise<void>;
  private pollMs: number;
  private waitMs: number;
  private onDemandWhenNoSpot: boolean;
  constructor(machines: BoxMachines, options: BoxCloudOptions = {}) {
    this.machines = machines; this.test = options.test ?? false;
    this.sleep = options.sleep ?? (ms => delay(ms)); this.pollMs = options.pollMs ?? 5000; this.waitMs = options.waitMs ?? 10 * 60_000;
    this.onDemandWhenNoSpot = options.onDemandWhenNoSpot ?? true;
  }

  /** The tags of a box's machine, disk and spot request (BOX-CREATE-02). */
  tags(identity: BoxIdentity): Tags {
    return { [BOX_TAG]: identity.boxId, [ITEM_TAG]: identity.itemId, [WORKSPACE_TAG]: identity.workspaceHash, Name: boxName(identity.boxId), ...(identity.installationId ? { [INSTALLATION_TAG]: identity.installationId } : {}), ...(this.test ? { [TEST_TAG]: '1' } : {}) };
  }
  /** The tags of the inbound-free security group boxes share. */
  groupTags(): Tags { return { Name: SECURITY_GROUP, [GROUP_TAG]: SECURITY_GROUP, ...(this.test ? { [TEST_TAG]: '1' } : {}) }; }
  private replacementTags(identity: BoxIdentity): Tags {
    return { [REPLACEMENT_TAG]: identity.boxId, [ITEM_TAG]: identity.itemId, [WORKSPACE_TAG]: identity.workspaceHash, Name: `${boxName(identity.boxId)}-replacement`, ...(identity.installationId ? { [INSTALLATION_TAG]: identity.installationId } : {}), ...(this.test ? { [TEST_TAG]: '1' } : {}) };
  }

  /** Tries each type in every given subnet, in order, moving on only when the provider has no capacity (BOX-CREATE-03). */
  async launchWalk(types: readonly string[], subnets: readonly Subnet[], base: Omit<MachineLaunch, 'type' | 'subnetId' | 'launchToken'>, tokenPrefix: string) {
    const tried: string[] = [];
    for (const type of types) for (const subnet of subnets) {
      try { return { machine: await this.launchOnce({ ...base, type, subnetId: subnet.id }, tokenPrefix), tried }; }
      catch (error) { if (!isCapacityError(error)) throw error; tried.push(`${type} in ${subnet.zone}`); }
    }
    throw new MachineError('capacity', 'NoCapacity', `No capacity for ${types.join(', ')} in ${subnets.map(subnet => subnet.zone).join(', ')}.`);
  }

  /** One launch. The token makes a retried launch answer the same machine; when that machine has ended meanwhile, or the
   * token was used with other parameters (a new image), the launch is made again under the next token. */
  private async launchOnce(request: Omit<MachineLaunch, 'launchToken'>, tokenPrefix: string) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const token = launchToken(tokenPrefix, request.type, request.subnetId, ...(attempt ? [`attempt ${attempt}`] : []));
      try {
        const machine = await this.machines.launch({ ...request, launchToken: token });
        if (!ENDED_MACHINE.has(machine.state)) return machine;
      } catch (error) { if (!(error instanceof MachineError && error.code === 'IdempotentParameterMismatch')) throw error; }
    }
    throw new MachineError('other', 'LaunchTokens', 'Every launch token answered an ended machine or another request.');
  }
  /** Makes the box, or continues one whose machine an earlier create already launched (found by its tag). */
  async create(identity: BoxIdentity, spec: BoxSpec, step: (step: CreateStep) => void = () => {}, launched: (machineId: string) => void = () => {}): Promise<BoxPlacement> {
    step('image');
    // Without the local session program no link can come up: refuse before anything is made.
    await this.machines.sessionPluginReady();
    const imageId = await this.machines.imageId();
    step('network');
    const named = Boolean(spec.subnetIds?.length), subnets = named ? await this.machines.namedSubnets(spec.subnetIds!) : await this.machines.defaultSubnets();
    if (!subnets.length) throw new MachineError('not-found', 'NoDefaultNetwork', 'The account has no default network in this region.');
    const missing = named ? spec.subnetIds!.filter(id => !subnets.some(subnet => subnet.id === id)) : [];
    if (missing.length) throw new MachineError('not-found', 'NoSubnet', `The account has no subnet ${missing.join(', ')} in this region.`);
    if (new Set(subnets.map(subnet => subnet.network)).size > 1) throw new MachineError('other', 'SubnetsInNetworks', 'The named subnets are in more than one network; name subnets of one network.');
    if (!(await this.machines.instanceProfileExists(spec.instanceProfile))) throw new MachineError('not-found', 'NoInstanceProfile', `The instance profile ${spec.instanceProfile} does not exist in this account; boxes run with one that has remote-command rights, and the app makes none.`);
    const securityGroupId = await this.machines.securityGroup(SECURITY_GROUP, this.groupTags(), named ? subnets[0].id : undefined);
    step('launching');
    let machine = (await this.machines.machines({ tagKey: BOX_TAG, value: identity.boxId })).find(entry => !ENDED_MACHINE.has(entry.state));
    if (!machine) {
      const base = { imageId, securityGroupId, instanceProfile: spec.instanceProfile, diskGb: spec.diskGb, tags: this.tags(identity) }, types = BOX_SIZES[spec.size].types;
      try { machine = (await this.launchWalk(types, subnets, { ...base, market: spec.market }, identity.boxId)).machine; }
      catch (error) {
        if (!isCapacityError(error) || spec.market !== 'spot' || !this.onDemandWhenNoSpot) throw error;
        machine = (await this.launchWalk(types, subnets, { ...base, market: 'on-demand' }, `${identity.boxId}|on-demand`)).machine;
      }
    }
    launched(machine.id);
    step('starting');
    // A create continued after a failure finds its machine stopped (a failed create stops it).
    if (machine.state === 'stopping') machine = await this.untilMachine(machine.id, 'stopped');
    if (machine.state === 'stopped') await this.startStopped(machine);
    machine = await this.until(async () => { const found = await this.machine(machine!.id); return found.state === 'running' ? found : undefined; }, `${machine.id} to run`);
    step('remote-commands');
    await this.until(async () => (await this.machines.remoteCommandsReady(machine!.id)) || undefined, `${machine.id} to answer remote commands`);
    return this.placement(machine);
  }

  /** Installs the person's public key for the box user and reads the machine's host key, both through remote commands. */
  async trust(machineId: string, publicKey: string) {
    if (!ED25519_KEY.test(publicKey)) throw new Error('The key to install is not one ed25519 public key.');
    await this.until(async () => (await this.machines.remoteCommandsReady(machineId)) || undefined, `${machineId} to answer remote commands`);
    const home = `/home/${BOX_USER}`, keys = `${home}/.ssh/authorized_keys`;
    const script = ['set -eu', `install -d -m 700 -o ${BOX_USER} -g ${BOX_USER} ${home}/.ssh`, `touch ${keys}`, `chown ${BOX_USER}:${BOX_USER} ${keys}`, `chmod 600 ${keys}`,
      `grep -qxF '${publicKey}' ${keys} || printf '%s\\n' '${publicKey}' >> ${keys}`,
      // A box that never finishes its install has no idle stop: it stops itself after two hours unless the install ends.
      `[ -f ${home}/.act-box/installed-bundle ] || shutdown -h +120 'This box stops: its install did not finish.'`,
      'cat /etc/ssh/ssh_host_ed25519_key.pub'].join('\n');
    const result = await this.script(machineId, script);
    const hostKey = result.stdout.trim().split('\n').at(-1)?.split(' ').slice(0, 2).join(' ');
    if (!hostKey || !ED25519_KEY.test(hostKey)) throw new Error('The box did not answer its host key.');
    return hostKey;
  }
  /** Runs a script through remote commands and waits for its end; a failed script throws with the end of its output. */
  async script(machineId: string, script: string) {
    const commandId = await this.until(async () => {
      try { return await this.machines.runScript(machineId, script); }
      catch (error) { if (error instanceof MachineError && error.kind === 'incorrect-state') return undefined; throw error; }
    }, `${machineId} to take a remote command`);
    const result = await this.until(async () => {
      const read = await this.machines.scriptResult(commandId, machineId);
      return read && (read.status === 'success' || read.status === 'failed') ? read : undefined;
    }, `the remote command on ${machineId}`);
    if (result.status === 'failed') throw new Error(`A remote command on the box failed: ${(result.stderr || result.stdout).trim().split('\n').slice(-3).join(' ')}`);
    return result;
  }

  async stop(placement: BoxPlacement) {
    const machine = await this.machine(placement.machineId);
    if (machine.state === 'running' || machine.state === 'pending') await this.machines.stop(machine.id);
    await this.untilMachine(machine.id, 'stopped');
  }
  async start(placement: BoxPlacement) {
    const machine = await this.machine(placement.machineId);
    if (machine.state === 'stopping') await this.untilMachine(machine.id, 'stopped');
    if (machine.state !== 'running' && machine.state !== 'pending') await this.startStopped(await this.machine(machine.id));
    return this.placement(await this.untilMachine(machine.id, 'running'));
  }

  /** A new size (BOX-CONFIG-03): in place on demand (stop, change type, start); on spot always by moving the disk, since
   * the type of a stopped spot machine cannot be changed. */
  async resize(identity: BoxIdentity, placement: BoxPlacement, size: BoxSize, instanceProfile: string, move: MoveState | undefined, save: (move: MoveState | undefined) => void, step: (step: MoveStep | 'changing-type') => void = () => {}) {
    const types = BOX_SIZES[size].types;
    if (move || placement.market === 'spot') return this.move(identity, placement, move ?? this.newMove(placement, types, placement.market, this.onDemandWhenNoSpot, instanceProfile), save, step);
    return this.changeTypeInPlace(placement, types, step);
  }
  /** Starts a stopped machine. A spot machine's request reads marked-for-stop for a while after the stop, and the provider
   * refuses the start until then: the start waits for the request to settle and takes that refusal as "not yet". */
  private async startStopped(machine: Machine) {
    try {
      if (machine.spotRequestId) await this.until(async () => {
        const [request] = await this.machines.spotRequests({ ids: [machine.spotRequestId!] }).catch(error => { if (isNotFound(error)) return []; throw error; });
        return request?.statusCode === 'marked-for-stop' ? undefined : true;
      }, `the spot request of ${machine.id} to leave marked-for-stop`);
      await this.until(async () => {
        try { await this.machines.start(machine.id); return true; }
        catch (error) { if (error instanceof MachineError && error.code === 'IncorrectSpotRequestState') return undefined; throw error; }
      }, `${machine.id} to accept its start`);
    } catch (error) {
      if (error instanceof MachineError) throw error;
      throw new MachineError('incorrect-state', 'IncorrectSpotRequestState', `The provider still does not start ${machine.id}: its spot request has not settled.`);
    }
  }
  /** Changes spot to on demand or back, by moving the disk (BOX-SPOT-03). */
  async setMarket(identity: BoxIdentity, placement: BoxPlacement, market: Market, size: BoxSize, instanceProfile: string, move: MoveState | undefined, save: (move: MoveState | undefined) => void, step: (step: MoveStep) => void = () => {}) {
    if (!move && placement.market === market) return placement;
    return this.move(identity, placement, move ?? this.newMove(placement, BOX_SIZES[size].types, market, this.onDemandWhenNoSpot, instanceProfile), save, step);
  }
  /** An interrupted box not back within the wait time: the next type of its size, then on demand unless the person chose to
   * wait (BOX-SPOT-03). */
  async replaceInterrupted(identity: BoxIdentity, placement: BoxPlacement, size: BoxSize, instanceProfile: string, move: MoveState | undefined, save: (move: MoveState | undefined) => void, step: (step: MoveStep) => void = () => {}) {
    const types = BOX_SIZES[size].types, after = types.indexOf(placement.type);
    const order = [...types.slice(after + 1), ...types.slice(0, after + 1)];
    return this.move(identity, placement, move ?? this.newMove(placement, order, placement.market, this.onDemandWhenNoSpot, instanceProfile), save, step);
  }
  newMove(placement: BoxPlacement, types: readonly string[], market: Market, onDemandAfter: boolean, instanceProfile: string): MoveState {
    return { id: randomUUID(), types, market, onDemandAfter, instanceProfile, oldMachineId: placement.machineId };
  }

  private async changeTypeInPlace(placement: BoxPlacement, types: readonly string[], step: (step: 'changing-type') => void) {
    step('changing-type');
    const machine = await this.machine(placement.machineId), wasRunning = machine.state === 'running' || machine.state === 'pending';
    if (types.includes(machine.type) && types[0] === machine.type) return this.placement(machine);
    await this.stop(placement);
    for (const type of types) {
      await this.machines.setType(machine.id, type);
      if (!wasRunning) return this.placement(await this.machine(machine.id));
      try { await this.machines.start(machine.id); return this.placement(await this.untilMachine(machine.id, 'running')); }
      catch (error) { if (!isCapacityError(error)) throw error; }
    }
    await this.machines.setType(machine.id, machine.type);
    await this.machines.start(machine.id).catch(() => {});
    throw new MachineError('capacity', 'NoCapacity', `No capacity for ${types.join(', ')} in ${machine.zone}; the box keeps ${machine.type}.`);
  }

  /**
   * Moves the box's disk to a new machine in the same zone (BOX-SPOT-03): stop the old machine, launch a replacement,
   * stop it, remove its own root disk, cancel the old machine's spot request and terminate it (its root disk outlives it,
   * which is checked first), wait for the box's disk to be free, attach it as the replacement's root, start it, then give
   * the replacement the box's tags. Each step checks what exists first, so calling it again
   * with the saved state continues a move that failed half way. Only a disk tagged as a replacement's is ever deleted.
   */
  async move(identity: BoxIdentity, placement: BoxPlacement, state: MoveState, save: (move: MoveState | undefined) => void, step: (step: MoveStep) => void = () => {}): Promise<BoxPlacement> {
    save(state);
    const subnet = { id: placement.subnetId, zone: placement.zone };
    step('stopping');
    const old = await this.machineOrNothing(state.oldMachineId);
    if (old && !ENDED_MACHINE.has(old.state) && old.state !== 'stopped') { if (old.state !== 'stopping') await this.machines.stop(old.id); await this.untilMachine(old.id, 'stopped'); }
    // First of all the old request goes, so the provider cannot start the old machine while the move runs.
    if (old?.spotRequestId && !state.oldRequestCancelled) {
      const [request] = await this.machines.spotRequests({ ids: [old.spotRequestId] }).catch(error => { if (isNotFound(error)) return []; throw error; });
      if (request && LIVE_REQUEST.has(request.state)) await this.machines.cancelSpotRequests([request.id]);
      state = { ...state, oldRequestCancelled: true }; save(state);
    }
    step('launching');
    let replacement = state.replacementId ? await this.machineOrNothing(state.replacementId) : undefined;
    if (!replacement || ENDED_MACHINE.has(replacement.state)) replacement = (await this.machines.machines({ tagKey: REPLACEMENT_TAG, value: identity.boxId })).find(entry => !ENDED_MACHINE.has(entry.state));
    if (!replacement) {
      // The replacement launches in the box's own subnet, so its group is the one of that subnet's network.
      const imageId = await this.machines.imageId(), securityGroupId = await this.machines.securityGroup(SECURITY_GROUP, this.groupTags(), placement.subnetId);
      const base = { imageId, securityGroupId, instanceProfile: state.instanceProfile, diskGb: 8, tags: this.replacementTags(identity) };
      try { replacement = (await this.launchWalk(state.types, [subnet], { ...base, market: state.market }, `${identity.boxId}|move|${state.id}`)).machine; }
      catch (error) {
        if (!isCapacityError(error) || !state.onDemandAfter || state.market === 'on-demand') throw error;
        replacement = (await this.launchWalk(state.types, [subnet], { ...base, market: 'on-demand' }, `${identity.boxId}|move|${state.id}|on-demand`)).machine;
      }
    }
    if (state.replacementId !== replacement.id) { state = { ...state, replacementId: replacement.id }; save(state); }
    const replacementId = replacement.id;
    step('stopping-replacement');
    replacement = await this.until(async () => { const found = await this.machine(replacementId); return found.state === 'pending' ? undefined : found; }, `${replacementId} to start`);
    if (replacement.state === 'running') await this.machines.stop(replacementId);
    replacement = await this.untilMachine(replacementId, 'stopped');
    step('removing-replacement-disk');
    for (const attached of replacement.disks.filter(entry => entry.diskId !== placement.diskId)) {
      await this.machines.detachDisk(attached.diskId);
      await this.untilDisk(attached.diskId, 'available');
    }
    for (const leftover of await this.machines.disks({ tagKey: REPLACEMENT_TAG, value: identity.boxId })) {
      if (leftover.id === placement.diskId || leftover.tags[BOX_TAG]) throw new Error(`Refusing to delete ${leftover.id}: it carries the box's own tag.`);
      if (leftover.state === 'available') await this.machines.deleteDisk(leftover.id);
    }
    step('retiring');
    // The old machine ends before the box's disk moves: a spot machine's root disk is never detached while its request
    // could start it again, and a disk deleted with its machine would be the box itself.
    if (old && old.state !== 'terminated') {
      // Fail closed: the old machine ends only when its listing says the box disk outlives it, or the disk is not on it.
      const current = await this.machineOrNothing(old.id), boxDisk = current?.disks.find(entry => entry.diskId === placement.diskId);
      const onOld = (await this.disk(placement.diskId)).attachments.some(entry => entry.machineId === old.id);
      if (boxDisk?.deleteOnTermination === true) throw new Error(`Refusing to terminate ${old.id}: the box's disk ${placement.diskId} would be deleted with it.`);
      if ((boxDisk || onOld) && boxDisk?.deleteOnTermination !== false) throw new Error(`Refusing to terminate ${old.id}: the app cannot tell that the box's disk ${placement.diskId} outlives it.`);
      if (current) await this.retire(old.id);
    }
    step('waiting-for-disk');
    let disk = await this.disk(placement.diskId);
    if (!disk.attachments.some(entry => entry.machineId === replacementId)) disk = await this.untilDisk(disk.id, 'available');
    step('attaching');
    if (!disk.attachments.some(entry => entry.machineId === replacementId)) await this.machines.attachDisk(disk.id, replacementId, replacement.rootDevice);
    await this.until(async () => (await this.disk(placement.diskId)).attachments.some(entry => entry.machineId === replacementId && entry.state === 'attached') || undefined, `${placement.diskId} to attach`);
    state = { ...state, placement: this.placement(await this.machine(replacementId)) }; save(state);
    step('starting');
    replacement = await this.machine(replacementId);
    if (replacement.state === 'stopped') await this.startStopped(replacement);
    replacement = await this.untilMachine(replacementId, 'running');
    step('retagging');
    const resources = [replacementId, ...(replacement.spotRequestId ? [replacement.spotRequestId] : [])];
    await this.machines.tag(resources, this.tags(identity));
    await this.machines.untag(resources, [REPLACEMENT_TAG]);
    save(undefined);
    return this.placement(await this.machine(replacementId));
  }

  /** Grows the box's disk; never shrinks it (BOX-CONFIG-03). The filesystem is grown on the box afterwards. */
  async grow(placement: BoxPlacement, sizeGb: number) {
    const disk = await this.disk(placement.diskId);
    if (sizeGb < disk.sizeGb) throw new Error(`The disk is ${disk.sizeGb} GB; it can grow, never shrink.`);
    if (sizeGb === disk.sizeGb) return disk.sizeGb;
    await this.machines.growDisk(disk.id, sizeGb);
    await this.until(async () => { const growth = await this.machines.diskGrowth(disk.id); if (growth === 'failed') throw new Error('The disk did not grow.'); return growth === 'optimizing' || growth === 'completed' || undefined; }, `${disk.id} to grow`);
    return sizeGb;
  }

  /** Removes everything of the box: its spot requests first, so nothing launches again, then its machines, then its disks
   * (BOX-SPOT-05, -06). Works from the tags alone, also for a box no record points to. */
  async terminate(boxId: string) {
    const machines = await this.tagged('machines', boxId), live = machines.filter(machine => !ENDED_MACHINE.has(machine.state));
    await this.cancelRequests(boxId, live);
    for (const machine of live) await this.machines.terminate(machine.id);
    for (const machine of live) await this.untilMachine(machine.id, 'terminated');
    await this.cancelRequests(boxId, []);
    for (const disk of await this.tagged('disks', boxId)) {
      if (disk.state === 'deleting' || disk.state === 'deleted') continue;
      await this.untilDisk(disk.id, 'available');
      await this.machines.deleteDisk(disk.id);
    }
  }

  /** Every box found by tag in the account, with or without a record pointing to it (BOX-COST-03, BOX-SPOT-05). */
  async inventory(): Promise<BoxInventory[]> {
    const [machines, disks, requests] = await Promise.all([
      Promise.all([BOX_TAG, REPLACEMENT_TAG].map(tagKey => this.machines.machines({ tagKey }))).then(lists => lists.flat().filter(machine => machine.state !== 'terminated')),
      Promise.all([BOX_TAG, REPLACEMENT_TAG].map(tagKey => this.machines.disks({ tagKey }))).then(lists => lists.flat().filter(disk => disk.state !== 'deleted')),
      Promise.all([BOX_TAG, REPLACEMENT_TAG].map(tagKey => this.machines.spotRequests({ tagKey }))).then(lists => lists.flat().filter(request => LIVE_REQUEST.has(request.state))),
    ]);
    const boxes = new Map<string, BoxInventory>();
    const entry = (tags: Tags) => {
      const boxId = tags[BOX_TAG] ?? tags[REPLACEMENT_TAG];
      if (!boxes.has(boxId)) boxes.set(boxId, { boxId, machines: [], disks: [], spotRequests: [], test: false });
      const found = boxes.get(boxId)!; if (tags[TEST_TAG] === '1') found.test = true;
      return found;
    };
    const seen = new Set<string>();
    for (const machine of machines) if (!seen.has(machine.id)) { seen.add(machine.id); entry(machine.tags).machines.push(machine); }
    for (const disk of disks) if (!seen.has(disk.id)) { seen.add(disk.id); entry(disk.tags).disks.push(disk); }
    for (const request of requests) if (!seen.has(request.id)) { seen.add(request.id); entry(request.tags).spotRequests.push(request); }
    return [...boxes.values()].sort((a, b) => a.boxId.localeCompare(b.boxId));
  }

  /** Whether every resource of the box that exists carries this installation's tag. */
  async ownedBy(boxId: string, installationId: string) {
    const [machines, disks] = await Promise.all([this.tagged('machines', boxId), this.tagged('disks', boxId)]);
    return [...machines.filter(machine => machine.state !== 'terminated'), ...disks].every(resource => resource.tags[INSTALLATION_TAG] === installationId);
  }
  /** The box's live machine and disk as the account has them now; undefined parts when they are gone. */
  async find(boxId: string) {
    const machine = (await this.machines.machines({ tagKey: BOX_TAG, value: boxId })).find(entry => !ENDED_MACHINE.has(entry.state));
    const disk = (await this.machines.disks({ tagKey: BOX_TAG, value: boxId })).find(entry => entry.state !== 'deleted');
    return { machine, disk, placement: machine && disk && machine.disks.some(entry => entry.diskId === disk.id) ? this.placement(machine) : undefined };
  }
  /** Where the box is as the account shows it: the machine its disk is attached to as the root device. */
  async locate(boxId: string): Promise<BoxPlacement | undefined> {
    const disk = (await this.machines.disks({ tagKey: BOX_TAG, value: boxId })).find(entry => entry.state !== 'deleted');
    const holder = disk?.attachments[0]?.machineId, machine = holder ? await this.machineOrNothing(holder) : undefined;
    if (!machine || ENDED_MACHINE.has(machine.state) || !machine.disks.some(entry => entry.diskId === disk!.id && entry.device === machine.rootDevice)) return undefined;
    return this.placement(machine);
  }
  async machineState(machineId: string) { return (await this.machineOrNothing(machineId))?.state; }
  /** Whether the provider stopped the box's spot machine to take back capacity (BOX-SPOT-02). */
  async interrupted(placement: BoxPlacement) {
    if (placement.market !== 'spot' || !placement.spotRequestId) return false;
    const [request] = await this.machines.spotRequests({ ids: [placement.spotRequestId] }).catch(error => { if (isNotFound(error)) return []; throw error; });
    return Boolean(request?.statusCode && INTERRUPTED_STATUS.test(request.statusCode));
  }

  private async retire(machineId: string) {
    const machine = await this.machineOrNothing(machineId);
    if (!machine || machine.state === 'terminated') return;
    if (machine.spotRequestId) {
      const [request] = await this.machines.spotRequests({ ids: [machine.spotRequestId] }).catch(error => { if (isNotFound(error)) return []; throw error; });
      if (request && LIVE_REQUEST.has(request.state)) await this.machines.cancelSpotRequests([request.id]);
    }
    if (machine.state !== 'shutting-down') await this.machines.terminate(machine.id);
    await this.untilMachine(machine.id, 'terminated');
  }
  private async cancelRequests(boxId: string, machines: readonly Machine[]) {
    const tagged = (await Promise.all([BOX_TAG, REPLACEMENT_TAG].map(tagKey => this.machines.spotRequests({ tagKey, value: boxId })))).flat();
    const named = machines.flatMap(machine => machine.spotRequestId ? [machine.spotRequestId] : []).filter(id => !tagged.some(request => request.id === id));
    const byId = named.length ? await this.machines.spotRequests({ ids: named }) : [];
    const live = [...new Set([...tagged, ...byId].filter(request => LIVE_REQUEST.has(request.state)).map(request => request.id))];
    if (live.length) await this.machines.cancelSpotRequests(live);
  }
  private async tagged<K extends 'machines' | 'disks'>(kind: K, boxId: string): Promise<K extends 'machines' ? Machine[] : Disk[]> {
    const lists = await Promise.all([BOX_TAG, REPLACEMENT_TAG].map(tagKey => kind === 'machines' ? this.machines.machines({ tagKey, value: boxId }) : this.machines.disks({ tagKey, value: boxId })));
    const unique = new Map<string, Machine | Disk>();
    for (const item of lists.flat()) unique.set(item.id, item);
    return [...unique.values()] as K extends 'machines' ? Machine[] : Disk[];
  }
  private placement(machine: Machine): BoxPlacement {
    const root = machine.disks.find(entry => entry.device === machine.rootDevice);
    if (!root) throw new Error(`${machine.id} has no root disk.`);
    return { machineId: machine.id, diskId: root.diskId, zone: machine.zone, subnetId: machine.subnetId, type: machine.type, market: machine.market, ...(machine.spotRequestId ? { spotRequestId: machine.spotRequestId } : {}) };
  }
  private async machineOrNothing(machineId: string) { return (await this.machines.machines({ ids: [machineId] }).catch(error => { if (isNotFound(error)) return []; throw error; }))[0]; }
  private async machine(machineId: string) {
    const machine = await this.machineOrNothing(machineId);
    if (!machine) throw new MachineError('not-found', 'MachineGone', `The machine ${machineId} is gone.`);
    return machine;
  }
  private async disk(diskId: string) {
    const [disk] = await this.machines.disks({ ids: [diskId] }).catch(error => { if (isNotFound(error)) return []; throw error; });
    if (!disk) throw new MachineError('not-found', 'DiskGone', `The disk ${diskId} is gone.`);
    return disk;
  }
  private untilMachine(machineId: string, state: Machine['state']) {
    return this.until(async () => { const machine = await this.machineOrNothing(machineId); if (state === 'terminated' && !machine) return { id: machineId } as Machine; return machine?.state === state ? machine : undefined; }, `${machineId} to be ${state}`);
  }
  private untilDisk(diskId: string, state: Disk['state']) { return this.until(async () => { const disk = await this.disk(diskId); return disk.state === state ? disk : undefined; }, `${diskId} to be ${state}`); }
  private async until<T>(read: () => Promise<T | undefined>, what: string): Promise<T> {
    const deadline = Date.now() + this.waitMs;
    for (;;) {
      const value = await read();
      if (value !== undefined) return value;
      if (Date.now() > deadline) throw new TimedOut(`Timed out waiting for ${what}.`);
      await this.sleep(this.pollMs);
    }
  }
}
