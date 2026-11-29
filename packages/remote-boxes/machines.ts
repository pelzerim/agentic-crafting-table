/** The machines, disks and requests of one cloud account that boxes are made of, behind one interface. The app never
 * names the provider outside this package; the workspace service talks to `BoxMachines` only. */

export type Market = 'spot' | 'on-demand';
export type MachineState = 'pending' | 'running' | 'stopping' | 'stopped' | 'shutting-down' | 'terminated';
export type DiskState = 'creating' | 'available' | 'in-use' | 'deleting' | 'deleted' | 'error';
export type SpotRequestState = 'open' | 'active' | 'closed' | 'cancelled' | 'failed' | 'disabled';
export type Tags = Readonly<Record<string, string>>;

export interface Machine {
  id: string; state: MachineState; type: string; zone: string; subnetId: string;
  /** The device name the machine boots from. */
  rootDevice: string;
  disks: readonly { device: string; diskId: string; deleteOnTermination?: boolean }[];
  market: Market; spotRequestId?: string; tags: Tags; launchedAt?: string;
  /** When a stopped machine stopped, as the provider says. */
  stoppedAt?: string;
}
export interface Disk {
  id: string; state: DiskState; sizeGb: number; zone: string;
  attachments: readonly { machineId: string; device: string; state: string }[];
  tags: Tags;
}
/** `statusCode` is the provider's reason, such as `instance-stopped-no-capacity`. */
export interface SpotRequest { id: string; state: SpotRequestState; statusCode?: string; machineId?: string; tags: Tags }
/** A spot machine the provider stopped to take back capacity, as its request's status says; a stop the person or the
 * machine itself asked for is not one. `marked-for-stop` comes before either and decides nothing. */
export const INTERRUPTED_STATUS = /^instance-stopped-(?:by-price|no-capacity|capacity-oversubscribed|by-experiment)$/;
/** `network`: the network the subnet is in, where the provider says it. */
export interface Subnet { id: string; zone: string; network?: string }
export interface SecurityGroup { id: string; name: string; tags: Tags }
export type DiskGrowth = 'modifying' | 'optimizing' | 'completed' | 'failed';
export type ScriptStatus = 'pending' | 'running' | 'success' | 'failed';
export interface ScriptResult { status: ScriptStatus; exitCode?: number; stdout: string; stderr: string }

export interface MachineLaunch {
  imageId: string; type: string; subnetId: string; securityGroupId: string; instanceProfile: string; diskGb: number; market: Market;
  /** On the machine and on its root disk (and its spot request). */
  tags: Tags;
  /** The same token launches nothing twice: a launch retried after a crash finds the machine the first one made. */
  launchToken: string;
}
/** Which resources a listing returns: those carrying a tag key (with any value, or one value), or the named ids. */
export type Selection = { tagKey: string; value?: string } | { ids: readonly string[] };

export interface BoxMachines {
  /** The current base image for a box. */
  imageId(): Promise<string>;
  /** The default network's subnet in each zone. */
  defaultSubnets(): Promise<Subnet[]>;
  /** The named subnets with their zone and network, in the order of their zones; a subnet the account does not have is refused. */
  namedSubnets(ids: readonly string[]): Promise<Subnet[]>;
  /** The id of the named group that admits no inbound traffic, made with `tags` when missing: in the default network, or in
   * the network of `subnetId` when one is named. */
  securityGroup(name: string, tags: Tags, subnetId?: string): Promise<string>;
  securityGroups(selection: Selection): Promise<SecurityGroup[]>;
  deleteSecurityGroup(groupId: string): Promise<void>;
  launch(request: MachineLaunch): Promise<Machine>;
  machines(selection: Selection): Promise<Machine[]>;
  disks(selection: Selection): Promise<Disk[]>;
  spotRequests(selection: Selection): Promise<SpotRequest[]>;
  stop(machineId: string): Promise<void>;
  start(machineId: string): Promise<void>;
  terminate(machineId: string): Promise<void>;
  /** Changes the type of a stopped machine. */
  setType(machineId: string, type: string): Promise<void>;
  detachDisk(diskId: string): Promise<void>;
  attachDisk(diskId: string, machineId: string, device: string): Promise<void>;
  deleteDisk(diskId: string): Promise<void>;
  growDisk(diskId: string, sizeGb: number): Promise<void>;
  /** The state of the disk's last size change, or undefined when it never had one. */
  diskGrowth(diskId: string): Promise<DiskGrowth | undefined>;
  cancelSpotRequests(requestIds: readonly string[]): Promise<void>;
  tag(resourceIds: readonly string[], tags: Tags): Promise<void>;
  untag(resourceIds: readonly string[], keys: readonly string[]): Promise<void>;
  /** Whether the machine's agent for remote commands answers, so `runScript` reaches it. */
  remoteCommandsReady(machineId: string): Promise<boolean>;
  /** Runs a shell script as root on the machine through the provider's remote commands, never through user data. */
  runScript(machineId: string, script: string): Promise<string>;
  scriptResult(commandId: string, machineId: string): Promise<ScriptResult | undefined>;
  /** Resolves when the local program the proxy command needs runs on this computer; throws a plain refusal otherwise. */
  sessionPluginReady(): Promise<void>;
  /** The program and arguments `ssh` runs as its proxy command to reach the machine by id. */
  proxyCommand(machineId: string): string[];
  /** Prices, for the cost estimate only: a read may fail or answer nothing, and no box operation waits for one (BOX-COST-05). */
  onDemandHourly(type: string, region: string): Promise<number | undefined>;
  spotHourly(type: string, zone: string): Promise<number | undefined>;
  diskPerGbMonth(region: string): Promise<number | undefined>;
  /** Read-only checks before anything is made. */
  identity(): Promise<{ account: string; arn: string }>;
  instanceProfileExists(name: string): Promise<boolean>;
}

/** `quota` is an account limit: another type or zone would not help, so it ends a launch walk like any other error. */
export type MachineErrorKind = 'capacity' | 'quota' | 'not-found' | 'permission' | 'incorrect-state' | 'other';
/** A failed provider call, classified so callers decide by kind: only `capacity` moves a launch on to the next type or zone. */
export class MachineError extends Error {
  readonly kind: MachineErrorKind;
  readonly code: string;
  constructor(kind: MachineErrorKind, code: string, message: string) { super(message); this.name = 'MachineError'; this.kind = kind; this.code = code; }
}
export const isCapacityError = (error: unknown) => error instanceof MachineError && error.kind === 'capacity';
export const isNotFound = (error: unknown) => error instanceof MachineError && error.kind === 'not-found';
