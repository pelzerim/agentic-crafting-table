import { execFile } from 'node:child_process';
import { MachineError } from './machines.ts';
import { parseListPrice, parseSpotPrice } from './prices.ts';
import { PROVIDER_FILE_VARIABLES } from './setup-agent-environment.ts';
import type { BoxMachines, Disk, DiskGrowth, Machine, MachineLaunch, MachineState, ScriptResult, Selection, SpotRequest, Subnet, Tags } from './machines.ts';

/** The account a box lives in: the person's named profile of the `aws` command and a region. Nothing has a default. */
export interface CliConfiguration { profile: string; region: string; executable?: string; timeoutMs?: number }
export const IMAGE_PARAMETER = '/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id';
export const SESSION_PLUGIN = 'session-manager-plugin';
export const SECURITY_GROUP_DESCRIPTION = 'Boxes of Agentic Crafting Table: no inbound traffic';

const PROFILE = /^[A-Za-z0-9_.+=,@][A-Za-z0-9_.+=,@-]{0,63}$/, REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/, EXECUTABLE = /^[A-Za-z0-9_./-]+$/;
const SUBNET_ID = /^subnet-[0-9a-f]{8}(?:[0-9a-f]{9})?$/;
/** At most this many subnets may be named for boxes instead of the default network's. */
export const MAXIMUM_SUBNETS = 16;
export function checkSubnetIds(ids: readonly string[]) {
  if (ids.length > MAXIMUM_SUBNETS) throw new Error(`Name at most ${MAXIMUM_SUBNETS} subnets.`);
  const wrong = ids.find(id => !SUBNET_ID.test(id));
  if (wrong !== undefined) throw new Error(`${wrong.slice(0, 40)} is not a subnet id, such as subnet-0123abcd.`);
}
export function checkConfiguration(configuration: CliConfiguration) {
  if (!PROFILE.test(configuration.profile)) throw new Error('Name the profile: letters, digits and _.+=,@- only, not starting with a dash.');
  if (!REGION.test(configuration.region)) throw new Error('Name a region, such as xx-example-1.');
  if (configuration.executable !== undefined && !EXECUTABLE.test(configuration.executable)) throw new Error('The provider\'s command is a plain path.');
}
/** The full argument list of one call: the service, the command, its arguments, then JSON output, profile and region. */
export function cliArguments(configuration: CliConfiguration, service: string, command: string, args: readonly string[]) {
  return [service, command, ...args, '--output', 'json', '--profile', configuration.profile, '--region', configuration.region];
}
/** The price list answers only in these regions; boxes read it in the first. */
export const PRICE_LIST_REGION = 'us-east-1';
const MACHINE_TYPE = /^[a-z0-9]+\.[a-z0-9]+$/, ZONE = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}[a-z]$/;
const term = (field: string, value: string) => `Type=TERM_MATCH,Field=${field},Value=${value}`;

const CAPACITY = new Set(['InsufficientInstanceCapacity', 'InsufficientHostCapacity', 'InsufficientCapacity', 'InsufficientReservedInstanceCapacity', 'InsufficientCapacityOnHost',
  'Unsupported', 'SpotMaxPriceTooLow', 'InsufficientFreeAddressesInSubnet']);
const QUOTA = new Set(['InstanceLimitExceeded', 'VcpuLimitExceeded', 'MaxSpotInstanceCountExceeded']);
const PERMISSION = new Set(['UnauthorizedOperation', 'AccessDenied', 'AccessDeniedException', 'AuthFailure', 'UnrecognizedClientException', 'ExpiredToken', 'ExpiredTokenException', 'InvalidClientTokenId']);
const INCORRECT_STATE = new Set(['IncorrectInstanceState', 'IncorrectState', 'VolumeInUse', 'InvalidInstanceId', 'IncorrectSpotRequestState']);
/** Classifies a failed call from what the command printed: "An error occurred (Code) when calling the X operation: message". */
export function classifyCliError(stderr: string): MachineError {
  const match = /An error occurred \(([A-Za-z0-9.]+)\)[^:]*:\s*(.*)/.exec(stderr), code = match?.[1] ?? 'CliFailed';
  const message = (match?.[2] ?? stderr).trim().split('\n')[0].slice(0, 500) || 'The aws command failed.';
  const kind = CAPACITY.has(code) ? 'capacity' : QUOTA.has(code) ? 'quota' : PERMISSION.has(code) ? 'permission' : INCORRECT_STATE.has(code) ? 'incorrect-state'
    : /\.NotFound$|^NoSuchEntity$|^InvocationDoesNotExist$|^ParameterNotFound$|^InvalidVolumeModification\.NotFound$/.test(code) ? 'not-found' : 'other';
  return new MachineError(kind, code, `${code}: ${message}`);
}

type Json = Record<string, unknown>;
const list = (value: unknown) => Array.isArray(value) ? value as Json[] : [];
const text = (value: unknown) => typeof value === 'string' ? value : '';
const tagsOf = (value: unknown): Tags => Object.fromEntries(list(value).map(tag => [text(tag.Key), text(tag.Value)]));
const tagList = (tags: Tags) => Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));
const STATES = new Set(['pending', 'running', 'stopping', 'stopped', 'shutting-down', 'terminated']);

/** Machines from `run-instances` (`Instances`) or `describe-instances` (`Reservations[].Instances`). */
export function parseMachines(output: Json): Machine[] {
  const instances = output.Reservations ? list(output.Reservations).flatMap(reservation => list(reservation.Instances)) : list(output.Instances);
  return instances.map(instance => {
    const state = text((instance.State as Json | undefined)?.Name);
    return { id: text(instance.InstanceId), state: (STATES.has(state) ? state : 'pending') as MachineState, type: text(instance.InstanceType),
      zone: text((instance.Placement as Json | undefined)?.AvailabilityZone), subnetId: text(instance.SubnetId), rootDevice: text(instance.RootDeviceName),
      disks: list(instance.BlockDeviceMappings).flatMap(mapping => { const ebs = mapping.Ebs as Json | undefined, volume = text(ebs?.VolumeId); return volume ? [{ device: text(mapping.DeviceName), diskId: volume, ...(typeof ebs?.DeleteOnTermination === 'boolean' ? { deleteOnTermination: ebs.DeleteOnTermination } : {}) }] : []; }),
      market: instance.InstanceLifecycle === 'spot' ? 'spot' as const : 'on-demand' as const, ...(instance.SpotInstanceRequestId ? { spotRequestId: text(instance.SpotInstanceRequestId) } : {}),
      tags: tagsOf(instance.Tags), ...(instance.LaunchTime ? { launchedAt: text(instance.LaunchTime) } : {}), ...(state === 'stopped' ? stoppedAt(text(instance.StateTransitionReason)) : {}) };
  });
}
/** The time in a stop's transition reason, "User initiated (2026-11-25 09:30:12 GMT)"; none when it names no time. */
function stoppedAt(reason: string) {
  const match = /\((\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) GMT\)/.exec(reason), at = match ? Date.parse(`${match[1]}T${match[2]}Z`) : NaN;
  return Number.isNaN(at) ? {} : { stoppedAt: new Date(at).toISOString() };
}
export function parseDisks(output: Json): Disk[] {
  return list(output.Volumes).map(volume => ({ id: text(volume.VolumeId), state: text(volume.State) as Disk['state'], sizeGb: Number(volume.Size), zone: text(volume.AvailabilityZone),
    attachments: list(volume.Attachments).map(attachment => ({ machineId: text(attachment.InstanceId), device: text(attachment.Device), state: text(attachment.State) })), tags: tagsOf(volume.Tags) }));
}
export function parseSpotRequests(output: Json): SpotRequest[] {
  return list(output.SpotInstanceRequests).map(request => ({ id: text(request.SpotInstanceRequestId), state: text(request.State) as SpotRequest['state'],
    ...((request.Status as Json | undefined)?.Code ? { statusCode: text((request.Status as Json).Code) } : {}),
    ...(request.InstanceId ? { machineId: text(request.InstanceId) } : {}), tags: tagsOf(request.Tags) }));
}
export function parseScriptResult(output: Json): ScriptResult {
  const status = text(output.Status);
  const mapped = ['Pending', 'Delayed'].includes(status) ? 'pending' : ['InProgress', 'Cancelling'].includes(status) ? 'running' : status === 'Success' ? 'success' : 'failed';
  return { status: mapped, ...(typeof output.ResponseCode === 'number' && output.ResponseCode >= 0 ? { exitCode: output.ResponseCode } : {}), stdout: text(output.StandardOutputContent), stderr: text(output.StandardErrorContent) };
}

/** Filter arguments for a selection: a tag key, a tag value, or ids. */
export function selectionArguments(selection: Selection, idsFlag: string) {
  if ('ids' in selection) return [idsFlag, ...selection.ids];
  const filter = selection.value === undefined ? { Name: 'tag-key', Values: [selection.tagKey] } : { Name: `tag:${selection.tagKey}`, Values: [selection.value] };
  return ['--filters', JSON.stringify([filter])];
}
/** `run-instances` for one machine of a box (BOX-CREATE-01, BOX-SPOT-01). */
export function runInstancesArguments(request: MachineLaunch, rootDevice: string) {
  const tagSpecifications = [{ ResourceType: 'instance', Tags: tagList(request.tags) }, { ResourceType: 'volume', Tags: tagList(request.tags) },
    ...(request.market === 'spot' ? [{ ResourceType: 'spot-instances-request', Tags: tagList(request.tags) }] : [])];
  return ['--image-id', request.imageId, '--instance-type', request.type, '--subnet-id', request.subnetId, '--security-group-ids', request.securityGroupId, '--count', '1',
    '--iam-instance-profile', JSON.stringify({ Name: request.instanceProfile }),
    '--metadata-options', JSON.stringify({ HttpTokens: 'required', HttpEndpoint: 'enabled', HttpPutResponseHopLimit: 1 }),
    '--block-device-mappings', JSON.stringify([{ DeviceName: rootDevice, Ebs: { VolumeSize: request.diskGb, VolumeType: 'gp3', Encrypted: true, DeleteOnTermination: false } }]),
    '--instance-initiated-shutdown-behavior', 'stop', '--client-token', request.launchToken, '--tag-specifications', JSON.stringify(tagSpecifications),
    ...(request.market === 'spot' ? ['--instance-market-options', JSON.stringify({ MarketType: 'spot', SpotOptions: { SpotInstanceType: 'persistent', InstanceInterruptionBehavior: 'stop' } })] : [])];
}
/** The script lines `AWS-RunShellScript` runs, as one parameter document. */
export function sendCommandArguments(machineId: string, script: string) {
  return ['--document-name', 'AWS-RunShellScript', '--instance-ids', machineId, '--parameters', JSON.stringify({ commands: script.split('\n') }), '--timeout-seconds', '600'];
}

/** The variables the command keeps: the home folder (profiles, sign-in caches), path (credential programs), user, locale,
 * temporary folder, proxies and where the profiles are. Nothing that points its calls elsewhere, picks another account or
 * region, or loads code. */
const KEPT_VARIABLES = new Set<string>(['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy',
  ...PROVIDER_FILE_VARIABLES]);
export function cliEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  return { ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => KEPT_VARIABLES.has(entry[0]) && typeof entry[1] === 'string')), AWS_PAGER: '' };
}
export type CliRun = (executable: string, argv: string[], timeoutMs: number) => Promise<string>;
export interface CliCall { argv: readonly string[] }
/** Runs the command without a shell; a non-zero exit is a classified `MachineError`. */
export const runCliIn = (environment: () => NodeJS.ProcessEnv | Promise<NodeJS.ProcessEnv>): CliRun => async (executable, argv, timeoutMs) => {
  const env = cliEnvironment(await environment());
  return new Promise((resolve, reject) => {
    execFile(executable, argv, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env, shell: false }, (error, stdout, stderr) => {
      if (error) reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new MachineError('other', 'CliMissing', 'The aws command is not installed or not on the path.') : classifyCliError(String(stderr) || error.message));
      else resolve(String(stdout));
    });
  });
};
export const runCli: CliRun = runCliIn(() => process.env);

/** `BoxMachines` through the `aws` command: every call `execFile`d with JSON output, the configured profile and region. */
export class CliMachines implements BoxMachines {
  private configuration: CliConfiguration;
  private run: CliRun;
  private rootDevices = new Map<string, string>();
  /** Told about every call before it runs: its argument list, which holds no secret. */
  onCall?: (call: CliCall) => void;
  constructor(configuration: CliConfiguration, run: CliRun = runCli) { checkConfiguration(configuration); this.configuration = configuration; this.run = run; }
  private async call(service: string, command: string, args: readonly string[] = [], timeoutMs = this.configuration.timeoutMs ?? 120_000, region = this.configuration.region): Promise<Json> {
    const argv = cliArguments({ ...this.configuration, region }, service, command, args);
    this.onCall?.({ argv: [this.executable, ...argv] });
    const output = await this.run(this.executable, argv, timeoutMs);
    return output.trim() ? JSON.parse(output) as Json : {};
  }
  private get executable() { return this.configuration.executable ?? 'aws'; }

  async imageId() {
    const value = text(((await this.call('ssm', 'get-parameter', ['--name', IMAGE_PARAMETER])).Parameter as Json | undefined)?.Value);
    if (!/^ami-[0-9a-f]+$/.test(value)) throw new MachineError('other', 'NoImage', 'The image parameter gave no image id.');
    return value;
  }
  async defaultSubnets(): Promise<Subnet[]> {
    const output = await this.call('ec2', 'describe-subnets', ['--filters', JSON.stringify([{ Name: 'default-for-az', Values: ['true'] }])]);
    return list(output.Subnets).map(subnet => ({ id: text(subnet.SubnetId), zone: text(subnet.AvailabilityZone) })).sort((a, b) => a.zone.localeCompare(b.zone));
  }
  async namedSubnets(ids: readonly string[]): Promise<Subnet[]> {
    checkSubnetIds(ids);
    const output = await this.call('ec2', 'describe-subnets', ['--subnet-ids', ...ids]);
    return list(output.Subnets).map(subnet => ({ id: text(subnet.SubnetId), zone: text(subnet.AvailabilityZone), network: text(subnet.VpcId) })).sort((a, b) => a.zone.localeCompare(b.zone));
  }
  async securityGroup(name: string, tags: Tags, subnetId?: string): Promise<string> {
    const vpc = subnetId ? (await this.namedSubnets([subnetId]))[0]?.network
      : text(list((await this.call('ec2', 'describe-vpcs', ['--filters', JSON.stringify([{ Name: 'is-default', Values: ['true'] }])])).Vpcs)[0]?.VpcId);
    if (!vpc) throw new MachineError('not-found', 'NoDefaultNetwork', subnetId ? `The subnet ${subnetId} names no network.` : 'The account has no default network in this region.');
    const found = list((await this.call('ec2', 'describe-security-groups', ['--filters', JSON.stringify([{ Name: 'group-name', Values: [name] }, { Name: 'vpc-id', Values: [vpc] }])])).SecurityGroups)[0];
    if (found) {
      if (list(found.IpPermissions).length) throw new MachineError('other', 'InboundRules', `The security group ${name} admits inbound traffic; boxes need one that admits none.`);
      return text(found.GroupId);
    }
    try {
      return text((await this.call('ec2', 'create-security-group', ['--group-name', name, '--description', SECURITY_GROUP_DESCRIPTION, '--vpc-id', vpc,
        '--tag-specifications', JSON.stringify([{ ResourceType: 'security-group', Tags: tagList(tags) }])])).GroupId);
    } catch (error) {
      // Another create made it meanwhile.
      if (!(error instanceof MachineError) || error.code !== 'InvalidGroup.Duplicate') throw error;
      return this.securityGroup(name, tags, subnetId);
    }
  }
  async securityGroups(selection: Selection) {
    if ('ids' in selection && !selection.ids.length) return [];
    return list((await this.call('ec2', 'describe-security-groups', selectionArguments(selection, '--group-ids'))).SecurityGroups)
      .map(group => ({ id: text(group.GroupId), name: text(group.GroupName), tags: tagsOf(group.Tags) }));
  }
  async deleteSecurityGroup(groupId: string) { await this.call('ec2', 'delete-security-group', ['--group-id', groupId]); }
  private async rootDevice(imageId: string) {
    if (!this.rootDevices.has(imageId)) {
      const image = list((await this.call('ec2', 'describe-images', ['--image-ids', imageId])).Images)[0];
      const device = text(image?.RootDeviceName);
      if (!device) throw new MachineError('not-found', 'NoImage', `The image ${imageId} names no root device.`);
      this.rootDevices.set(imageId, device);
    }
    return this.rootDevices.get(imageId)!;
  }
  async launch(request: MachineLaunch) {
    const [machine] = parseMachines(await this.call('ec2', 'run-instances', runInstancesArguments(request, await this.rootDevice(request.imageId))));
    if (!machine) throw new MachineError('other', 'NoInstance', 'The launch answered no machine.');
    return machine;
  }
  async machines(selection: Selection) {
    if ('ids' in selection && !selection.ids.length) return [];
    return parseMachines(await this.call('ec2', 'describe-instances', selectionArguments(selection, '--instance-ids')));
  }
  async disks(selection: Selection) {
    if ('ids' in selection && !selection.ids.length) return [];
    return parseDisks(await this.call('ec2', 'describe-volumes', selectionArguments(selection, '--volume-ids')));
  }
  async spotRequests(selection: Selection) {
    if ('ids' in selection && !selection.ids.length) return [];
    return parseSpotRequests(await this.call('ec2', 'describe-spot-instance-requests', selectionArguments(selection, '--spot-instance-request-ids')));
  }
  async stop(machineId: string) { await this.call('ec2', 'stop-instances', ['--instance-ids', machineId]); }
  async start(machineId: string) { await this.call('ec2', 'start-instances', ['--instance-ids', machineId]); }
  async terminate(machineId: string) { await this.call('ec2', 'terminate-instances', ['--instance-ids', machineId]); }
  async setType(machineId: string, type: string) { await this.call('ec2', 'modify-instance-attribute', ['--instance-id', machineId, '--instance-type', JSON.stringify({ Value: type })]); }
  async detachDisk(diskId: string) { await this.call('ec2', 'detach-volume', ['--volume-id', diskId]); }
  async attachDisk(diskId: string, machineId: string, device: string) { await this.call('ec2', 'attach-volume', ['--volume-id', diskId, '--instance-id', machineId, '--device', device]); }
  async deleteDisk(diskId: string) { await this.call('ec2', 'delete-volume', ['--volume-id', diskId]); }
  async growDisk(diskId: string, sizeGb: number) { await this.call('ec2', 'modify-volume', ['--volume-id', diskId, '--size', String(sizeGb)]); }
  async diskGrowth(diskId: string): Promise<DiskGrowth | undefined> {
    try {
      const state = text(list((await this.call('ec2', 'describe-volumes-modifications', ['--volume-ids', diskId])).VolumesModifications).at(-1)?.ModificationState);
      return ['modifying', 'optimizing', 'completed', 'failed'].includes(state) ? state as DiskGrowth : undefined;
    } catch (error) { if (error instanceof MachineError && error.kind === 'not-found') return undefined; throw error; }
  }
  async cancelSpotRequests(requestIds: readonly string[]) { if (requestIds.length) await this.call('ec2', 'cancel-spot-instance-requests', ['--spot-instance-request-ids', ...requestIds]); }
  async tag(resourceIds: readonly string[], tags: Tags) { await this.call('ec2', 'create-tags', ['--resources', ...resourceIds, '--tags', JSON.stringify(tagList(tags))]); }
  async untag(resourceIds: readonly string[], keys: readonly string[]) { await this.call('ec2', 'delete-tags', ['--resources', ...resourceIds, '--tags', JSON.stringify(keys.map(Key => ({ Key })))]); }
  async remoteCommandsReady(machineId: string) {
    const output = await this.call('ssm', 'describe-instance-information', ['--filters', JSON.stringify([{ Key: 'InstanceIds', Values: [machineId] }])]);
    return list(output.InstanceInformationList).some(entry => entry.InstanceId === machineId && entry.PingStatus === 'Online');
  }
  async runScript(machineId: string, script: string) {
    const id = text(((await this.call('ssm', 'send-command', sendCommandArguments(machineId, script))).Command as Json | undefined)?.CommandId);
    if (!id) throw new MachineError('other', 'NoCommand', 'The remote command was not accepted.');
    return id;
  }
  async scriptResult(commandId: string, machineId: string) {
    try { return parseScriptResult(await this.call('ssm', 'get-command-invocation', ['--command-id', commandId, '--instance-id', machineId])); }
    catch (error) { if (error instanceof MachineError && error.kind === 'not-found') return undefined; throw error; }
  }
  /** The proxy command starts this program; it has to run on this computer (its processor type) or no link comes up. */
  async sessionPluginReady() {
    try { await this.run(SESSION_PLUGIN, ['--version'], 10_000); }
    catch { throw new MachineError('other', 'SessionPluginUnavailable', `The session plugin (${SESSION_PLUGIN}) is missing or cannot run on this computer; boxes are reached through it. Install the build for this computer's processor and try again.`); }
  }
  proxyCommand(machineId: string) {
    return [this.executable, 'ssm', 'start-session', '--target', machineId, '--document-name', 'AWS-StartSSHSession', '--parameters', 'portNumber=%p', '--profile', this.configuration.profile, '--region', this.configuration.region];
  }
  /** The on-demand hourly price of a Linux machine type in a region, from the price list (BOX-COST-05). */
  async onDemandHourly(type: string, region: string) {
    if (!MACHINE_TYPE.test(type)) throw new Error('Name a machine type, such as m7g.large.');
    checkConfiguration({ profile: this.configuration.profile, region });
    return parseListPrice(await this.call('pricing', 'get-products', ['--service-code', 'AmazonEC2', '--filters', term('instanceType', type), term('regionCode', region), term('operatingSystem', 'Linux'),
      term('tenancy', 'Shared'), term('preInstalledSw', 'NA'), term('capacitystatus', 'Used'), '--max-items', '1'], 30_000, PRICE_LIST_REGION));
  }
  /** The latest spot price of a Linux machine type in a zone. */
  async spotHourly(type: string, zone: string) {
    if (!MACHINE_TYPE.test(type) || !ZONE.test(zone)) throw new Error('Name a machine type and a zone.');
    return parseSpotPrice(await this.call('ec2', 'describe-spot-price-history', ['--instance-types', type, '--availability-zone', zone, '--product-descriptions', 'Linux/UNIX',
      '--start-time', new Date().toISOString(), '--max-items', '1'], 30_000));
  }
  /** The price of a gp3 disk per GB and month in a region, from the price list. */
  async diskPerGbMonth(region: string) {
    checkConfiguration({ profile: this.configuration.profile, region });
    return parseListPrice(await this.call('pricing', 'get-products', ['--service-code', 'AmazonEC2', '--filters', term('productFamily', 'Storage'), term('volumeApiName', 'gp3'), term('regionCode', region), '--max-items', '1'], 30_000, PRICE_LIST_REGION));
  }
  async identity() { const output = await this.call('sts', 'get-caller-identity'); return { account: text(output.Account), arn: text(output.Arn) }; }
  async instanceProfileExists(name: string) {
    try { await this.call('iam', 'get-instance-profile', ['--instance-profile-name', name]); return true; }
    catch (error) { if (error instanceof MachineError && error.kind === 'not-found') return false; throw error; }
  }
}
