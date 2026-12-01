import { randomBytes, randomUUID } from 'node:crypto';
import * as z from 'zod/v4';
import type { PluginStorage } from '../../../../packages/plugin-sdk/host.ts';
import type { SupervisorAddress } from '../../../../packages/session-runtime/client.ts';
import { BOX_DEFAULTS, BOX_SIZE_NAMES, BOX_SIZES, MAXIMUM_DISK_GB } from '../../../../packages/remote-boxes/sizes.ts';
import type { MachineActivity } from '../../../../packages/session-runtime/protocol.ts';
import { idleDecision } from '../../../../packages/remote-boxes/idle.ts';
import { boxLine, boxLines, maskAccountText } from '../../../../packages/remote-boxes/box-text.ts';
import { plainFailure } from './card.ts';
import { doctorCommand } from '../../../../packages/remote-boxes/doctor.ts';
import { claudeWaitsFor, trustScreen } from '../../../../packages/session-runtime/claude-screens.ts';
import { redactSecrets } from '../../../../packages/session-runtime/redact.ts';
import type { BoxSize } from '../../../../packages/remote-boxes/sizes.ts';
import type { BoxCloud, BoxIdentity, BoxInventory, BoxPlacement, MoveState } from '../../../../packages/remote-boxes/lifecycle.ts';
import { INSTALLATION_TAG, TimedOut } from '../../../../packages/remote-boxes/lifecycle.ts';
import { BOX_MCP_SOCKET, BOX_MCP_TOKEN, BOX_SUPERVISOR_DIRECTORY, PERMANENT_AFTER, knownHostsLine, permanentLinkFailure, supervisorSocketOnBox } from '../../../../packages/remote-boxes/link.ts';
import type { BoxLink, LinkPaths, LinkState, LinkTarget } from '../../../../packages/remote-boxes/link.ts';
import { boxFacts, boxFactsCommand, bundleDirectory, growFilesystemCommand, idleCommand, INSTALL_SCRIPT, installScript, installStatus, installStatusCommand, needsInstall, startInstallCommand } from '../../../../packages/remote-boxes/install.ts';
import type { SupervisorBundle } from '../../../../packages/remote-boxes/install.ts';
import type { Market } from '../../../../packages/remote-boxes/machines.ts';
import { MachineError } from '../../../../packages/remote-boxes/machines.ts';
import { MAXIMUM_SUBNETS, checkConfiguration, checkSubnetIds } from '../../../../packages/remote-boxes/cli-machines.ts';
import type { JsonObject, JsonValue } from '../../types.ts';
import { BOX_GIT_IDENTITY, BOX_INSTRUCTIONS, BOX_SKILLS, TRANSFER_DEFAULTS, boxProjectFolder, gitIdentityFile, includeGitIdentityCommand, offeredSources, transferList } from './transfer.ts';
import type { TransferChoices, TransferEntry, TransferSources } from './transfer.ts';
import { BOX_HOME } from '../../../../packages/remote-boxes/install.ts';
import { stoppedReminder } from './leaving.ts';
import { setupAgentCause, setupAgentChange, setupAgentPrompt } from '../../../../packages/remote-boxes/setup-agent.ts';
import { BoxPrices } from '../../../../packages/remote-boxes/prices.ts';
import type { KeptPrice } from '../../../../packages/remote-boxes/prices.ts';
import { costEstimate, nextCost } from '../../../../packages/remote-boxes/cost.ts';
import type { BoxCost, CostState } from '../../../../packages/remote-boxes/cost.ts';
import { setupAgentEnvironment } from '../../../../packages/remote-boxes/setup-agent-environment.ts';

export type BoxState = 'creating' | 'installing' | 'connected' | 'not connected' | 'stopped' | 'interrupted' | 'gone';
export type BoxOperationKind = 'create' | 'start' | 'stop' | 'resize' | 'grow' | 'market' | 'terminate' | 'replace' | 'connect' | 'restart' | 'setup';
import { AGENT_LIMIT_DEFAULTS, agentChangeRefusal } from './agent-limits.ts';
import type { AgentChange, AgentLimits } from './agent-limits.ts';
export { AGENT_LIMIT_DEFAULTS };
export interface BoxConfiguration { profile?: string; region?: string; instanceProfile?: string; size: BoxSize; diskGb: number; idleHours: number; market: Market; interruptionWaitMinutes: number; agentLimits: AgentLimits;
  /** The person's "Stop a box after it has run for … hours, whatever it is doing"; off when absent. */
  maxRunHours?: number;
  /** The person's "When spot has no capacity": a spot launch without capacity anywhere it may run is made on demand, or fails. */
  whenSpotHasNoCapacity: 'on-demand' | 'wait';
  /** The subnets new boxes are made in instead of the default network's, all of one network; absent is the default network. */
  subnetIds?: string[];
  /** The person's "When setting up a box fails": a box setup agent fixes it (BOX-SETUP-AGENT-07), or the person is told. */
  whenSetupFails: 'setup-agent' | 'tell-me';
  /** What goes to a box (BOX-SETUP-02): every skill but the unticked ones, the standing instructions, the repository. */
  transfer: TransferChoices;
  /** "Remind me about a box stopped for (days)" (BOX-COST-06); null is off. */
  remindStoppedDays: number | null }
export interface BoxRecord {
  id: string; itemId: string;
  /** The profile and account the box was made in; it is always reached through them, whatever the configuration says later. */
  profile?: string; account?: string;
  region: string; size: BoxSize; diskGb: number; idleMinutes: number; market: Market;
  state: BoxState;
  /** What a running operation is doing now, such as `launching`. */
  step?: string; error?: string;
  placement?: BoxPlacement;
  /** The pinned host key, read once through remote commands (BOX-LINK-02). */
  hostKey?: string;
  uid?: number; installedBundle?: string;
  /** The last lines of the box's install log. */
  installLines?: string[];
  roundTrip?: { min: number; median: number; p95: number; samples: number; at: string };
  interruptedAt?: string;
  /** The provider could not be read for the box at the last refresh: why, in plain words, since when, and when it last was. */
  readFailure?: { reason: string; since: string; lastSeenAt?: string };
  /** Spot had no capacity when the box was made or its disk moved, so it runs on demand: since when. */
  fellBackFromSpot?: { at: string };
  move?: MoveState;
  /** The operation under way: saved before it starts, so one that died with the service is continued at the next start. */
  /** `by: 'agent'`: the box's own agent asked for it through its tools. */
  operation?: { kind: BoxOperationKind; input: JsonObject; startedAt: string; by?: 'agent' | 'box setup agent' };
  /** The last operation that failed, for `retry`. */
  failed?: { kind: BoxOperationKind; input: JsonObject };
  /** The agent's tools on the box when they could not be reached: the sub-step that failed (endpoint, forward, token), its
   * masked reason, how often it was tried and when it is tried again. Absent while they work. */
  tools?: { step: string; error: string; attempts: number; nextAt?: string };
  /** The last failure with the step it failed at, masked; kept through later operations and a terminate, so the reason
   * can be found afterwards. */
  lastFailure?: { kind: BoxOperationKind; step?: string; error: string; at: string;
    /** How many operations of this box have failed, this one included: what tells one failure from the next. */
    count?: number;
    /** The provider's error code, or `TimedOut` for a wait the app gave up: what a setup agent's start is decided by. */
    code?: string };
  filesystemGrowPending?: boolean;
  /** A newer build prepared on the box, waiting until no session runs on its supervisor or the person restarts it. */
  pendingBundle?: string;
  /** The machine a create launched, saved as soon as the launch answers. */
  launchedMachineId?: string;
  /** The project the box's agent works on: its folder here, whose repository goes to the box, and its setup command. */
  transfer?: { projectFolder?: string; projectSetup?: string[] };
  /** The setup agent's session on the box (BOX-SETUP-04), its check, how its goal ended and the doctor's lines then. */
  setup?: { sessionId: string; startedAt: string; check?: string[]; result?: 'met' | 'stopped'; reason?: string; doctor?: string[];
    /** The setup agent's item, and its terminal's last lines while it runs (cleaned, tokens masked). */
    nodeId?: string; lastLines?: string[] };
  /** The agent the person placed on the box: its creation request, shown on the map at once and launched once the box is
   * connected and its setup met (or the person starts it anyway). */
  agent?: { request: JsonObject; launchedAt?: string;
    /** Launches that failed, the last one's reason and when the next is tried; after three the agent waits for the person. */
    failedLaunches?: number; error?: string; nextLaunchAt?: string;
    /** Launched but silent: no hook in the first minutes; what its screen waits for and its last lines. */
    silent?: { waitsFor?: string; lines: string[]; at: string } };
  /** Why moving the placed agent on last failed, when it did. */
  advanceError?: string;
  /** The ids of the setup agent's launch, kept from before it starts until the setup is recorded, so a retry after a cut-off
   * launch starts the same item and launch again instead of a second one. */
  setupLaunch?: { nodeId: string; requestId: string; resourceId: string;
    /** Its link to the box's agent, kept with the launch so a retry asks for the same one. */
    connections?: BoxAgentLink[] };
  /** The doctor found the agent's sign-in on the box expired (BOX-SETUP-05). */
  signInExpired?: boolean;
  /** How many times the app connected to the box, and the connect whose sign-in notice was raised and whether the person
   * cleared it: the notice is raised at most once per connect. */
  connects?: number;
  signInNotice?: { connect: number; dismissed?: boolean };
  /** The Needs me note last put on the box's item, so the same note is not written again. */
  shownAttention?: string;
  /** Since when the machine runs, as the app saw it: for the person's longest running time. */
  runningSince?: string;
  /** Since when the box supervisor has not answered the app's activity reads, for the app's own idle stop. */
  unansweredSince?: number;
  /** The changes its agent made through the box tools in the last day, for the rate limits. */
  agentChanges?: { kind: AgentChange; at: string }[];
  /** When the box last changed state: running since, stopped since. */
  stateSince?: string;
  /** When the person last kept the box after its stopped-box reminder (BOX-COST-06). */
  stoppedReminderKeptAt?: string;
  /** The agent whose item was deleted, kept so an undone delete gives the box its agent back; dropped once it takes another. */
  deletedAgent?: { itemId: string; agent?: BoxRecord['agent'] };
  /** When the app last found the box's machine running, the end of its machine hours when it is next found stopped. */
  seenRunningAt?: string;
  /** What the cost estimate is made from (BOX-COST-05): its machine stretches with their prices and its disk over time. */
  cost?: BoxCost;
  /** The box setup agent (BOX-SETUP-AGENT-01): a session on this computer, off the map, that finds and fixes why the box did not
   * come up. Its item, its session, the failure it was started for, the last failure handed to it, and how it ended: fixed
   * once the box was set up, or given up, with what it said at its end. */
  boxSetupAgent?: { nodeId: string; requestId: string; resourceId: string; sessionId: string; startedAt: string;
    failure: { kind: BoxOperationKind; step?: string; error: string; code?: string };
    /** It gave up, and the box came up afterwards: a later failure may start a new one. */
    boxUpAfterwards?: true;
    /** The last cause it was told of, and when; absent until one is told after its start. */
    told?: { cause: string; at: string };
    /** The count of the last failure it was started for or told of (`lastFailure.count`). */
    handedFailure: number;
    result?: 'fixed' | 'gave up'; reason?: string; said?: string;
    /** When the trust screen of its own folder was answered, and when its goal was set (once its session reported). */
    trustAnsweredAt?: string; goalSetAt?: string };
  createdAt: string; updatedAt: string;
}
/** The map link from the agent waiting for its box to an agent that sets the box up: context, shown on hover, as a validation
 * agent is linked to its rollout. */
export interface BoxAgentLink { id: string; otherId: string; kind: 'context'; sourceIsNew: false; label: string; reveal: 'hover' }
const linkToAgent = (itemId: string): BoxAgentLink[] | undefined => itemId === 'none' ? undefined : [{ id: randomUUID(), otherId: itemId, kind: 'context', sourceIsNew: false, label: 'Box setup', reveal: 'hover' }];
export type BoxLinkLike = Pick<BoxLink, 'start' | 'stop' | 'command' | 'copy' | 'forwardToBox' | 'onState' | 'state' | 'lastError' | 'failuresInRow'> & { target: LinkTarget };
export interface BoxDependencies {
  storage: PluginStorage;
  cloud(configuration: { profile: string; region: string; onDemandWhenNoSpot: boolean }): BoxCloud;
  /** What the account fields offer before the person saved any, read from this computer's command line configuration. */
  accountDefaults?(): Promise<{ profile?: string; region?: string; instanceProfile?: string }>;
  link(paths: LinkPaths, target: LinkTarget): BoxLinkLike;
  /** Where the box supervisors are registered with the session coordinator. */
  supervisors?: { addSupervisor(supervisorId: string, address: SupervisorAddress): void; removeSupervisor(supervisorId: string): void };
  /** The installation's key pair (BOX-LINK-01), made on first use. */
  keys(): Promise<{ keyFile: string; publicKey: string }>;
  /** A short private folder for the link's sockets and its known-hosts file. */
  runtimeDirectory(): string;
  writeKnownHosts(path: string, text: string): void;
  bundle(): SupervisorBundle;
  workspaceHash: string;
  /** The protocol a supervisor at the address answers. */
  hello(address: SupervisorAddress): Promise<number>;
  /** How many sessions run or start on the supervisor at the address. */
  liveSessions(address: SupervisorAddress): Promise<number>;
  roundTrip(address: SupervisorAddress): Promise<{ min: number; median: number; p95: number; samples: number }>;
  changed?(): void;
  /** Where what goes to a box is read on this computer. */
  transferSources?: TransferSources;
  /** Records the person's choice that an agent item runs on a box (BOX-RUNTIME-02); `setupFor` names the box's own item a
   * setup agent belongs to. */
  placeAgent?(nodeId: string, boxId: string, setupFor?: string): Promise<void>;
  /** Starts the setup agent on the box with its opening prompt, and sets its goal. */
  setup?: {
    start(request: { requestId: string; nodeId: string; resourceId: string; pluginId: 'agent.session'; title: string; position: { x: number; y: number }; placedBy?: string; connections?: BoxAgentLink[]; hidden: { label: string }; data: { provider: 'claude'; runsOn: string; cwd: string; boxSetupFor?: string } }, prompt: string): Promise<{ sessionId: string }>;
    goal(goal: { sessionId: string; text: string; check: { argv: string[]; timeoutSeconds: number }; limits: { iterations: number; hours: number; repeats: number } }): Promise<void>;
    /** Ends a met setup agent's session and leaves its item finished, with no Needs me; the item stays for the record. */
    end?(sessionId: string, nodeId: string): Promise<void>;
  };
  /** Shows the agent the person placed on a box at once, and launches it later as the same item. `resume` starts an item's
   * ended conversation again, as the person's Resume does; an item whose process runs is left as it is. */
  agents?: { place(request: JsonObject): Promise<void>; launchPlaced(request: JsonObject): Promise<unknown>; resume?(nodeId: string): Promise<unknown> };
  /** The goal of an agent item's current session, when it has one. */
  itemGoal?(nodeId: string): Promise<{ state: string } | undefined>;
  /** How long a start waits for its agent's resume; RESUME_WAIT_MS by default. */
  resumeWaitMs?: number;
  /** Whether an agent item's session has reported a hook since it launched. */
  sessionHeard?(nodeId: string): Promise<boolean>;
  /** A session's last terminal lines, cleaned and with token-shaped strings masked. */
  sessionLines?(sessionId: string): Promise<string[]>;
  /** How the goal of a session on a box stands, read from the session coordinator. */
  goalState?(sessionId: string): Promise<{ state: string; reason?: string } | undefined>;
  /** Raises Needs me on an item with a note, or clears it with undefined. */
  attention?(nodeId: string, note: string | undefined): Promise<void>;
  /** Writes one line to the service log. */
  log?(line: string): void;
  /** The app's tool endpoint of each connected box (BOX-MCP-03), on a local socket the link forwards to the box. */
  mcp?: { open(boxId: string, path: string, token: string): Promise<void>; close(boxId: string): Promise<void> };
  /** The box an agent item runs on, as the person placed it; undefined for an item that runs on this computer. */
  ownBox?(nodeId: string): Promise<string | undefined>;
  /** What the supervisor at the address reports of the box's activity. */
  activity?(address: SupervisorAddress): Promise<MachineActivity>;
  now?(): number;
  pollMs?: number;
  connectTimeoutMs?: number;
  /** When the agent's item last ended a turn, as its hooks said. */
  turnEndedAt?(nodeId: string): Promise<string | undefined>;
  /** How long a change the agent asked for that ends its process waits for its turn to end; AGENT_CHANGE_DELAY_MS by default. */
  agentChangeDelayMs?: number;
  /** The box setup agent's session on this computer (BOX-SETUP-AGENT-01): started off the map without permission prompts, with
   * the box profile's variables and only its own tools; given its goal, told of a new failure, ended, shown, hidden, removed. */
  boxSetupAgent?: {
    start(request: { requestId: string; nodeId: string; resourceId: string; title: string; placedBy?: string; connections?: BoxAgentLink[] }, launch: { boxId: string; prompt: string; environment: Record<string, string>; tools: string[] }): Promise<{ sessionId: string }>;
    goal(goal: { sessionId: string; text: string; check: { argv: string[]; timeoutSeconds: number }; limits: { iterations: number; hours: number; repeats: number } }): Promise<void>;
    message(sessionId: string, text: string): Promise<void>;
    /** The empty folder it works in, made for the box and removed with its item, in each form Claude Code may show it (resolved
     * first, as given, and from the home folder as ~). */
    folders(boxId: string): string[];
    /** Its terminal's last lines, unmasked: read by the app to recognise its folder on a screen, never shown or kept. */
    screen(sessionId: string): Promise<string[]>;
    /** Keys typed into its terminal: only the answer to the trust screen of its own folder. */
    input(sessionId: string, data: string): Promise<void>;
    /** Stops its session and leaves its item idle with the summary, without Needs me. */
    end(sessionId: string, nodeId: string, summary: string): Promise<void>;
    /** Stops its session and deletes its item and its status file. */
    remove(nodeId: string, sessionId: string, boxId: string): Promise<void>;
    show(nodeId: string, near?: string): Promise<void>;
    hide(nodeId: string): Promise<void>;
    /** Whether its item is off the map now; undefined when the item is gone. */
    hidden(nodeId: string): Promise<boolean | undefined>;
    /** The last line its agent said. */
    lastLine(nodeId: string): Promise<string | undefined>;
    /** Writes what its goal's check reads, and answers the file's path. */
    writeStatus(boxId: string, text: string): string;
  };
  /** Whether an agent item is still on the workspace (on the map, below it or archived); a box whose item was deleted becomes a
   * box without an agent (BOX-MAP-05). */
  itemExists?(nodeId: string): Promise<boolean>;
  /** How long box_setup_retry waits for the operation before it answers that it still runs; SETUP_RETRY_WAIT_MS by default. */
  setupRetryWaitMs?: number;
  /** How long closing waits for the operations under way; 10 seconds by default. */
  closeWaitMs?: number;
  installTimeoutMs?: number;
}

const STORAGE = { boxes: 'boxes', configuration: 'configuration' } as const;
/** A change the agent asked for that ends its process starts at its next turn end, or this long after the tool's answer,
 * whichever comes first: the answer reaches the agent and its last message reaches the journal before the box goes away. */
export const AGENT_CHANGE_DELAY_MS = 5000;
/** Why the provider could not be read for a box, in plain words: an expired sign-in of the profile is one line, any
 * other cause the card's plain failure or its own text. */
function providerReadReason(said: string) {
  if (/expired|ExpiredToken|refresh failed|Unable to locate credentials|NoCredential|could not be found.*profile|sso session/i.test(said)) return 'the sign-in of the box profile has expired; sign in again with the provider\'s command';
  return plainFailure(said) ?? said;
}
/** The box user's id on the image; read from the box after the first connect and kept. */
const DEFAULT_UID = 1000;
/** Operations only the person runs, through the window. Resizing and growing for the box's own agent is a separate
 * allowance with its own check, not a change to this list. */
export const PERSON_ONLY_OPERATIONS = ['configure', 'create', 'start', 'stop', 'resize', 'grow', 'market', 'move', 'terminate', 'idle', 'connect', 'disconnect', 'retry', 'restart', 'inventory', 'transfer-sources', 'setup', 'place', 'launch-agent', 'dismiss-notice',
  'show-setup-agent', 'hide-setup-agent', 'keep-stopped'] as const;

const boxId = z.string().uuid();
/** The creation request of the agent the person places on a box, as the start form sends it. */
const agentRequest = z.object({ requestId: z.string().uuid(), nodeId: z.string().min(1).max(200), resourceId: z.string().min(1).max(200), pluginId: z.literal('agent.session'), title: z.string().max(500),
  position: z.object({ x: z.number(), y: z.number() }).strict(), projectId: z.string().min(1).max(200).optional(),
  data: z.object({ provider: z.literal('claude'), model: z.string().min(1).max(100).optional(), task: z.string().max(32_000).optional() }).strict() }).strict();
/** The project's own setup command, run in its clone on the box and checked by the doctor. */
const projectSetup = z.array(z.string().min(1).max(4096)).min(1).max(30).optional();
const operationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('configuration') }).strict(),
  z.object({ operation: z.literal('account-defaults') }).strict(),
  z.object({ operation: z.literal('configure'), profile: z.string().max(64).optional(), region: z.string().max(32).optional(), instanceProfile: z.string().regex(/^[\w+=,.@-]{1,128}$/).optional(),
    size: z.enum(BOX_SIZE_NAMES).optional(), diskGb: z.number().int().min(20).max(MAXIMUM_DISK_GB).optional(), idleHours: z.number().min(0.1).max(168).optional(),
    market: z.enum(['spot', 'on-demand']).optional(), interruptionWaitMinutes: z.number().int().min(1).max(24 * 60).optional(),
    whenSpotHasNoCapacity: z.enum(['on-demand', 'wait']).optional(),
    whenSetupFails: z.enum(['setup-agent', 'tell-me']).optional(),
    remindStoppedDays: z.number().int().min(1).max(365).nullable().optional(),
    transfer: z.object({ uncheckedSkills: z.array(z.string().min(1).max(100)).max(1000).optional(), instructions: z.boolean().optional(), repository: z.boolean().optional() }).strict().optional(),
    maxRunHours: z.number().min(0.5).max(24 * 30).nullable().optional(),
    subnetIds: z.array(z.string().max(64)).max(MAXIMUM_SUBNETS).optional(),
    agentLimits: z.object({ largestSize: z.enum(BOX_SIZE_NAMES).optional(), largestDiskGb: z.number().int().min(20).max(MAXIMUM_DISK_GB).optional(), longestIdleHours: z.number().min(0.1).max(168).optional() }).strict().optional() }).strict(),
  z.object({ operation: z.literal('list') }).strict(),
  z.object({ operation: z.literal('status'), boxId }).strict(),
  z.object({ operation: z.literal('inventory') }).strict(),
  z.object({ operation: z.literal('create'), itemId: z.string().min(1).max(200).default('none'), size: z.enum(BOX_SIZE_NAMES).optional(), diskGb: z.number().int().min(20).max(MAXIMUM_DISK_GB).optional(),
    idleHours: z.number().min(0.1).max(168).optional(), market: z.enum(['spot', 'on-demand']).optional(), agent: agentRequest.optional(), projectFolder: z.string().min(1).max(4096).optional(), projectSetup }).strict(),
  z.object({ operation: z.literal('place'), boxId, agent: agentRequest, projectFolder: z.string().min(1).max(4096).optional(), projectSetup }).strict(),
  z.object({ operation: z.literal('launch-agent'), boxId }).strict(),
  z.object({ operation: z.literal('dismiss-notice'), boxId }).strict(),
  z.object({ operation: z.enum(['start', 'stop', 'terminate', 'connect', 'disconnect', 'retry', 'move', 'restart']), boxId }).strict(),
  z.object({ operation: z.literal('resize'), boxId, size: z.enum(BOX_SIZE_NAMES) }).strict(),
  z.object({ operation: z.literal('grow'), boxId, diskGb: z.number().int().min(20).max(MAXIMUM_DISK_GB) }).strict(),
  z.object({ operation: z.literal('market'), boxId, market: z.enum(['spot', 'on-demand']) }).strict(),
  z.object({ operation: z.literal('idle'), boxId, minutes: z.number().int().min(1).max(7 * 24 * 60) }).strict(),
  z.object({ operation: z.literal('transfer-sources') }).strict(),
  z.object({ operation: z.literal('setup'), boxId, projectFolder: z.string().min(1).max(4096).optional(), projectSetup }).strict(),
  z.object({ operation: z.literal('own-status'), agentNodeId: z.string().min(1).max(200) }).strict(),
  z.object({ operation: z.literal('own-resize'), agentNodeId: z.string().min(1).max(200), size: z.enum(BOX_SIZE_NAMES) }).strict(),
  z.object({ operation: z.literal('own-grow'), agentNodeId: z.string().min(1).max(200), diskGb: z.number().int().min(20).max(MAXIMUM_DISK_GB) }).strict(),
  z.object({ operation: z.literal('own-idle'), agentNodeId: z.string().min(1).max(200), minutes: z.number().int().min(1).max(7 * 24 * 60) }).strict(),
  z.object({ operation: z.enum(['show-setup-agent', 'hide-setup-agent', 'keep-stopped']), boxId }).strict(),
  z.object({ operation: z.enum(['setup-status', 'setup-retry']), agentNodeId: z.string().min(1).max(200) }).strict(),
  z.object({ operation: z.literal('setup-use-subnets'), agentNodeId: z.string().min(1).max(200), subnetIds: z.array(z.string().max(64)).max(MAXIMUM_SUBNETS) }).strict(),
]);
/** The operations an agent runs on the box it runs on (BOX-MCP-01), within the person's limits. */
export const OWN_BOX_OPERATIONS = ['own-status', 'own-resize', 'own-grow', 'own-idle'] as const;
/** The operations a box setup agent runs on the box it sets up (BOX-SETUP-AGENT-04, -05): the box comes from the agent's own item. */
export const SETUP_AGENT_OPERATIONS = ['setup-status', 'setup-retry', 'setup-use-subnets'] as const;
/** What Show and Hide call the box setup agent's item. */
export const BOX_SETUP_AGENT_LABEL = 'box setup agent';
/** The table tools a box setup agent's bridge registers, and nothing else. */
export const SETUP_AGENT_TOOLS = ['box_setup_status', 'box_setup_retry', 'box_setup_use_subnets'] as const;
/** The operations that bring a box up; when one fails, a box setup agent may fix it. */
const BRING_UP: readonly BoxOperationKind[] = ['create', 'start', 'connect'];
/** The goal states the box supervisor continues by itself once it runs again. */
const GOAL_CONTINUED_BY_SUPERVISOR = new Set(['running', 'paused']);
/** How long a start waits for its agent's resume before the box is free for the next operation. */
const RESUME_WAIT_MS = 60_000;
/** The box setup agent's goal limits: half an hour and a few instructions (BOX-SETUP-AGENT-04). */
const SETUP_AGENT_LIMITS = { iterations: 8, hours: 0.5, repeats: 3 };
/** At most one message into a box setup agent this often, and one new setup agent for a box this often. */
const SETUP_AGENT_MESSAGE_GAP_MS = 5 * 60_000, SETUP_AGENT_START_GAP_MS = 24 * 60 * 60_000;
/** A failure's cause and step, which tells a new cause from one the setup agent already knows. */
/** The items of a box's setup agents: the one on the box (BOX-SETUP-04) and the one fixing it here (BOX-SETUP-AGENT-01). */
const setupAgentNodes = (record: BoxRecord) => [record.setup?.nodeId, record.boxSetupAgent?.nodeId].filter((nodeId): nodeId is string => Boolean(nodeId));
/** The folder a trust screen names is the setup agent's own: compared without the spaces a wrapped line may add or drop. */
const sameFolder = (shown: string, own: string) => shown.replace(/\s+/g, '') === own.replace(/\s+/g, '');
const causeKey = (failure: { kind: string; step?: string; code?: string }) => `${failure.step ?? ''} ${setupAgentCause(failure) ?? ''}`;
/** The app's own end for a box setup agent: its goal's half hour and a margin, whether or not the goal's end was read. */
const SETUP_AGENT_DEADLINE_MS = 35 * 60_000;
const SETUP_AGENT_OVERDUE = 'Your 35 minutes are over: the app ends this setup, and the person decides what comes next.';
/** How long box_setup_retry waits for the operation it runs before it answers that it still runs. */
export const SETUP_RETRY_WAIT_MS = 8 * 60_000;
/** The line the box setup agent's goal check looks for in its status file. */
const SET_UP_LINE = 'box: set up';
/** How long a launched agent on a box may stay without a hook before it counts as not started. */
const LAUNCH_SILENCE_MS = 2 * 60_000;
/** The waits before the agent's tools are tried again, the last one repeated. */
const TOOLS_BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000];
/** How often a placed agent's launch is tried before it waits for the person, and the waits between tries. */
const MAX_LAUNCH_ATTEMPTS = 3, LAUNCH_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** The setup agent's limits: a few instructions, a couple of hours (BOX-SETUP-04). */
const SETUP_LIMITS = { iterations: 5, hours: 2, repeats: 3 };
class KeyRefused extends Error {}
/** A failure as a setup agent reads it (BOX-SETUP-AGENT-03): the cause in the app's words, and the provider's own error text only
 * for a failure the provider coded; a failure after the box answered may carry the box's text, so it gets the app's words alone. */
function failureForAgent(failure: NonNullable<BoxRecord['lastFailure']>) {
  const cause = setupAgentCause(failure) ?? 'The app did not bring the box up; the person sees the details in Settings → Remote boxes.';
  return { cause, ...(failure.code && failure.code !== 'TimedOut' ? { providerError: failure.error } : {}) };
}
/** The protocol number a box supervisor answers; anything else it says is not passed on. */
function checkedProtocol(value: unknown) {
  if (!Number.isInteger(value)) throw new Error('The box supervisor answered no protocol number.');
  return value as number;
}
/** The typed code of a failure: the provider's, or `TimedOut`; none for any other error. */
const failureCode = (error: unknown) => error instanceof MachineError ? error.code : error instanceof TimedOut ? 'TimedOut' : undefined;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as JsonValue;

/**
 * Boxes as the workspace service holds them (sections 4, 4a, 5): a record per box in the package's storage, every
 * operation run in the background with its step on the record, the link to each box and the box supervisor registered
 * with the session coordinator while it is connected.
 */
export class Boxes {
  private deps: BoxDependencies;
  private running = new Map<string, Promise<void>>();
  private links = new Map<string, BoxLinkLike>();
  private registered = new Set<string>();
  private addresses = new Map<string, SupervisorAddress>();
  /** The local socket of each box's tool endpoint while it is open. */
  private forwards = new Map<string, string>();
  /** The token of each box's open tool endpoint, kept with it in memory only. */
  private toolTokens = new Map<string, string>();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  /** Prices as far as they are known, read in the background for the cost estimate. */
  private prices: BoxPrices;
  /** The box setup agent pass under way for each box. */
  private following = new Map<string, Promise<void>>();
  /** Whether `start` ran in this service, so the first one alone ends the setup agents a stopped service left. */
  private started = false;
  /** The refresh under way; one at a time. */
  private refreshing?: Promise<void>;
  /** When each box was last read from the provider in this run. */
  private seenAt = new Map<string, string>();
  constructor(deps: BoxDependencies) {
    this.deps = deps;
    // The last read prices are kept for the next start, so a box's stretch begins at a read price when one is known.
    const kept = deps.storage.get(STORAGE.configuration, 'prices')?.value as { entries?: KeptPrice[] } | undefined;
    this.prices = new BoxPrices(() => this.now(), { kept: Array.isArray(kept?.entries) ? kept.entries : [], keep: entries => { deps.storage.put(STORAGE.configuration, 'prices', json({ entries })); } });
  }

  configuration(): BoxConfiguration {
    const saved = this.deps.storage.get(STORAGE.configuration, 'current')?.value as Partial<BoxConfiguration> | undefined;
    return { size: BOX_DEFAULTS.size, diskGb: BOX_DEFAULTS.diskGb, idleHours: BOX_DEFAULTS.idleHours, market: BOX_DEFAULTS.market, interruptionWaitMinutes: BOX_DEFAULTS.interruptionWaitMinutes, whenSpotHasNoCapacity: 'on-demand', whenSetupFails: 'setup-agent', remindStoppedDays: 7,
      ...saved, agentLimits: { ...AGENT_LIMIT_DEFAULTS, ...saved?.agentLimits }, transfer: { ...TRANSFER_DEFAULTS, ...saved?.transfer } };
  }
  list() { return this.deps.storage.list(STORAGE.boxes).map(row => row.value as unknown as BoxRecord); }
  get(id: string) { return this.deps.storage.get(STORAGE.boxes, id)?.value as unknown as BoxRecord | undefined; }

  async run(input: JsonObject): Promise<JsonValue> {
    const request = operationSchema.parse(input);
    switch (request.operation) {
      case 'configuration': return json(this.configuration());
      case 'account-defaults': return json(await this.deps.accountDefaults?.() ?? {});
      case 'configure': {
        const current = this.configuration();
        const next = { ...current, ...Object.fromEntries(Object.entries(request).filter(([key, value]) => key !== 'operation' && value !== undefined)),
          agentLimits: { ...current.agentLimits, ...Object.fromEntries(Object.entries(request.agentLimits ?? {}).filter(([, value]) => value !== undefined)) },
          transfer: { ...current.transfer, ...Object.fromEntries(Object.entries(request.transfer ?? {}).filter(([, value]) => value !== undefined)) } } as BoxConfiguration;
        if (request.maxRunHours === null) delete next.maxRunHours;
        if (request.remindStoppedDays === null) next.remindStoppedDays = null;
        if (request.subnetIds) checkSubnetIds(request.subnetIds);
        if (request.subnetIds?.length === 0) delete next.subnetIds;
        if (next.profile !== undefined || next.region !== undefined) checkConfiguration({ profile: next.profile ?? '', region: next.region ?? '' });
        this.deps.storage.put(STORAGE.configuration, 'current', json(next));
        return json(next);
      }
      case 'list': return json(await Promise.all(this.list().map(record => this.forWindow(record))));
      case 'status': {
        // A status is what the account shows now: a box that stopped itself never reads connected once it was looked at.
        const record = this.required(request.boxId);
        if (record.state !== 'gone' && !record.operation && !this.running.has(record.id) && record.placement) await this.look(record, this.configuration(), undefined, false).catch(() => {});
        return json(await this.forWindow(this.get(request.boxId)!));
      }
      case 'inventory': {
        // Only boxes of this installation's records are the app's; any other found by tag is shown as unknown.
        const listed = await this.cloud().inventory(), recorded = new Set(this.list().filter(box => box.state !== 'gone').map(box => box.id)), installation = this.installationId();
        return json(listed.map((box: BoxInventory) => {
          const ours = recorded.has(box.boxId) && [...box.machines, ...box.disks].every(resource => resource.tags[INSTALLATION_TAG] === installation);
          return { ...box, recorded: ours, unknown: !ours };
        }));
      }
      case 'create': {
        const configuration = this.configuration();
        if (!configuration.instanceProfile) throw new Error('Name the instance profile boxes run with in Settings → Remote boxes first.');
        this.cloud();
        const at = this.isoNow(), size = request.size ?? configuration.size, diskGb = request.diskGb ?? configuration.diskGb, idleHours = request.idleHours ?? configuration.idleHours, market = request.market ?? configuration.market;
        const record: BoxRecord = { id: randomUUID(), itemId: request.agent?.nodeId ?? request.itemId, profile: configuration.profile, region: configuration.region!, size, diskGb, idleMinutes: Math.round(idleHours * 60), market, state: 'creating', step: 'record', createdAt: at, updatedAt: at,
          ...(request.projectFolder || request.projectSetup ? { transfer: { ...(request.projectFolder ? { projectFolder: request.projectFolder } : {}), ...(request.projectSetup ? { projectSetup: request.projectSetup } : {}) } } : {}) };
        if (request.agent) await this.showAgent(record, request.agent);
        this.save(record);
        // BOX-CONFIG-02: the last box's values are the next one's defaults.
        this.deps.storage.put(STORAGE.configuration, 'current', json({ ...configuration, size, diskGb, idleHours, market }));
        this.begin(record.id, 'create', {});
        return json(record);
      }
      case 'place': {
        const record = this.required(request.boxId);
        if (record.agent || record.itemId !== 'none') throw new Error('This box already runs an agent; one agent runs on a box.');
        if (record.state === 'gone') throw new Error('This box is gone.');
        const placed: BoxRecord = { ...record, itemId: request.agent.nodeId, ...(request.projectFolder || request.projectSetup ? { transfer: { ...record.transfer, ...(request.projectFolder ? { projectFolder: request.projectFolder } : {}), ...(request.projectSetup ? { projectSetup: request.projectSetup } : {}) } } : {}) };
        await this.showAgent(placed, request.agent);
        const saved = this.save({ ...placed, agent: { request: json(request.agent) as JsonObject } });
        if (saved.state === 'stopped' && !saved.operation) this.begin(saved.id, 'start', {});
        else await this.advance(saved.id);
        return json(this.get(saved.id)!);
      }
      case 'dismiss-notice': {
        const record = this.required(request.boxId);
        if (record.signInNotice) this.save({ ...record, signInNotice: { ...record.signInNotice, dismissed: true } });
        await this.showAttention(this.get(record.id)!);
        return json(this.get(record.id)!);
      }
      case 'launch-agent': {
        const record = this.required(request.boxId);
        if (!record.agent) throw new Error('No agent waits to start on this box.');
        await this.launchAgent(this.save({ ...record, agent: { ...record.agent, failedLaunches: 0, nextLaunchAt: undefined } }));
        return json(this.get(record.id)!);
      }
      case 'start': case 'stop': case 'terminate': case 'connect': case 'restart':
        this.begin(this.required(request.boxId).id, request.operation, {});
        return json(this.get(request.boxId)!);
      case 'disconnect': this.disconnect(request.boxId); return json(this.save({ ...this.required(request.boxId), state: 'not connected' }));
      case 'retry': {
        const record = this.required(request.boxId);
        if (!record.failed) throw new Error('Nothing failed on this box.');
        this.begin(record.id, record.failed.kind, record.failed.input);
        return json(this.get(record.id)!);
      }
      case 'move': this.begin(this.required(request.boxId).id, 'replace', {}); return json(this.get(request.boxId)!);
      case 'resize': {
        const record = this.required(request.boxId);
        if (request.size === record.size) throw new Error(`The box is already ${record.size}.`);
        this.begin(record.id, 'resize', { size: request.size }); return json(this.get(request.boxId)!);
      }
      case 'grow': {
        const record = this.required(request.boxId);
        if (request.diskGb <= record.diskGb) throw new Error(`The disk is ${record.diskGb} GB; it grows only to a larger size, never shrinks.`);
        this.begin(record.id, 'grow', { diskGb: request.diskGb }); return json(this.get(request.boxId)!);
      }
      case 'market': this.begin(this.required(request.boxId).id, 'market', { market: request.market }); return json(this.get(request.boxId)!);
      case 'transfer-sources': {
        if (!this.deps.transferSources) throw new Error('This app cannot read what goes to a box here.');
        return json(offeredSources(this.deps.transferSources));
      }
      case 'setup': {
        const record = this.required(request.boxId);
        if (request.projectFolder || request.projectSetup) this.save({ ...record, transfer: { ...record.transfer, ...(request.projectFolder ? { projectFolder: request.projectFolder } : {}), ...(request.projectSetup ? { projectSetup: request.projectSetup } : {}) } });
        this.begin(record.id, 'setup', {});
        return json(this.get(request.boxId)!);
      }
      case 'own-status': return json(await this.ownStatus(await this.ownBox(request.agentNodeId)));
      case 'own-resize': {
        const record = await this.ownBox(request.agentNodeId), { largestSize } = this.configuration().agentLimits;
        if (BOX_SIZE_NAMES.indexOf(request.size) > BOX_SIZE_NAMES.indexOf(largestSize)) throw new Error(`The largest size the person allows agents is ${largestSize}; ask the person for a larger box.`);
        if (request.size === record.size) throw new Error(`The box is already ${record.size}.`);
        this.refuseBusy(record); this.countAgentChange(record, 'resize');
        // Answered first: the change ends the agent's process, so it starts only after the agent has its answer.
        const answeredAt = this.isoNow();
        this.begin(record.id, 'resize', { size: request.size }, false, { by: 'agent', waitFor: () => this.agentTurnEnd(request.agentNodeId, answeredAt) });
        const size = BOX_SIZES[request.size], named = `${request.size} (${size.cpus} vCPU, ${size.memoryGb} GB)`;
        const change = record.market === 'spot' ? `The box moves to a new machine of size ${named}: its disk moves with it, with everything on it.`
          : `The box stops, changes to ${named} and starts again.`;
        return json({ message: `${change} Your process ends while the box is stopped; with a goal, the box supervisor starts you again afterwards and the goal continues where it was. Without one, the person resumes you.` });
      }
      case 'own-grow': {
        const record = await this.ownBox(request.agentNodeId), { largestDiskGb } = this.configuration().agentLimits;
        if (request.diskGb > largestDiskGb) throw new Error(`The person allows agents a disk of at most ${largestDiskGb} GB; ask the person for more.`);
        if (request.diskGb <= record.diskGb) throw new Error(`The disk is ${record.diskGb} GB; it grows only to a larger size, never shrinks.`);
        this.refuseBusy(record); this.countAgentChange(record, 'grow');
        this.begin(record.id, 'grow', { diskGb: request.diskGb });
        return json({ message: `The disk grows to ${request.diskGb} GB while the box runs; its filesystem follows.` });
      }
      case 'own-idle': {
        const record = await this.ownBox(request.agentNodeId), { longestIdleHours } = this.configuration().agentLimits;
        if (request.minutes > longestIdleHours * 60) throw new Error(`The person allows agents an idle time of at most ${longestIdleHours} hours; ask the person for longer.`);
        const refused = agentChangeRefusal('idle', record.agentChanges ?? [], this.now());
        if (refused) throw new Error(refused);
        await this.setIdle(record, request.minutes);
        this.countAgentChange(this.get(record.id)!, 'idle');
        return json({ message: `The box stops itself after ${request.minutes} minutes without input, output, a running goal or a watching client.` });
      }
      case 'idle': return json(await this.setIdle(this.required(request.boxId), request.minutes));
      case 'keep-stopped': return json(this.save({ ...this.required(request.boxId), stoppedReminderKeptAt: this.isoNow() }));
      case 'show-setup-agent': case 'hide-setup-agent': {
        const record = this.required(request.boxId), nodes = setupAgentNodes(record), deps = this.deps.boxSetupAgent;
        if (!nodes.length || !deps) throw new Error('This box has no setup agent.');
        for (const nodeId of nodes) {
          if (request.operation === 'show-setup-agent') await deps.show(nodeId, record.itemId !== 'none' ? record.itemId : undefined);
          else await deps.hide(nodeId);
        }
        return json(await this.withSetupAgentVisibility(this.get(record.id)!));
      }
      case 'setup-status': return json(this.setupAgentStatus(this.setupAgentBox(request.agentNodeId, false)));
      case 'setup-retry': {
        const record = this.setupAgentBox(request.agentNodeId, true);
        if (this.setupAgentOverdue(record)) throw new Error(SETUP_AGENT_OVERDUE);
        return json(await this.setupAgentRetry(record.id));
      }
      case 'setup-use-subnets': {
        const record = this.setupAgentBox(request.agentNodeId, true);
        if (this.setupAgentOverdue(record)) throw new Error(SETUP_AGENT_OVERDUE);
        // Checked against the account first, so the agent learns a wrong list from its tool, not from a failed create.
        checkSubnetIds(request.subnetIds);
        if (request.subnetIds.length) {
          const subnets = await this.boxCloud(record).machines.namedSubnets(request.subnetIds), missing = request.subnetIds.filter(id => !subnets.some(subnet => subnet.id === id));
          if (missing.length) throw new Error(`The account has no subnet ${missing.join(', ')} in this region.`);
          if (new Set(subnets.map(subnet => subnet.network)).size > 1) throw new Error('The named subnets are in more than one network; name subnets of one network.');
        }
        const saved = await this.run({ operation: 'configure', subnetIds: request.subnetIds }) as unknown as BoxConfiguration;
        return json({ subnetIds: saved.subnetIds ?? [], message: saved.subnetIds ? `New boxes and retried creates use ${saved.subnetIds.join(', ')}.` : 'New boxes and retried creates use the default network.' });
      }
    }
  }

  /** A box record as the window reads it: with its cost estimate now (BOX-COST-05) and whether its setup agent's item is off
   * the map. */
  private async forWindow(record: BoxRecord) {
    const view = { ...(await this.withSetupAgentVisibility(record)), costEstimate: this.costEstimate(record) }, reminder = stoppedReminder(view, this.configuration().remindStoppedDays ?? undefined, this.now());
    return reminder ? { ...view, stoppedReminder: reminder } : view;
  }
  /** What the cost is made of now: whether the machine runs, on which type and market, and the disk; a box that is gone has
   * neither. */
  private costState(record: BoxRecord): CostState {
    if (record.state === 'gone') return { running: false, market: record.market, diskGb: 0, terminated: true };
    const running = Boolean(record.placement) && ['connected', 'not connected', 'installing', 'creating'].includes(record.state);
    return { running, ...(record.placement ? { type: record.placement.type } : {}), market: record.placement?.market ?? record.market, diskGb: record.diskGb };
  }
  private machinePrice(record: BoxRecord) {
    const placement = record.placement;
    return this.prices.machine(() => this.boxCloud(record).machines, record.region, placement?.type ?? BOX_SIZES[record.size].types[0], placement?.market ?? record.market, placement?.zone);
  }
  /** The estimate of a box's cost now: a month at the current prices and the cost so far. */
  private costEstimate(record: BoxRecord) {
    const state = this.costState(record), at = this.isoNow();
    return costEstimate(record.cost ?? nextCost(undefined, state, at, () => this.machinePrice(record)), state, state.running ? this.machinePrice(record) : undefined,
      this.prices.disk(() => this.boxCloud(record).machines, record.region), this.now());
  }
  private async withSetupAgentVisibility(record: BoxRecord) {
    const deps = this.deps.boxSetupAgent;
    const states = deps ? (await Promise.all(setupAgentNodes(record).map(nodeId => deps.hidden(nodeId).catch(() => undefined)))).filter(state => state !== undefined) : [];
    return states.length ? { ...record, boxSetupAgentHidden: states.some(Boolean) } : record;
  }
  /** The box a setup agent sets up, from its own item, never from its input; `working`: only while it is at work. */
  private setupAgentBox(nodeId: string, working: boolean) {
    const record = this.list().find(box => box.boxSetupAgent?.nodeId === nodeId && box.state !== 'gone');
    if (!record) throw new Error('These tools are for the setup agent of a box; this agent sets up none.');
    if (working && record.boxSetupAgent!.result) throw new Error('This setup agent is no longer at work on its box.');
    return record;
  }
  /** What box_setup_status answers: the box as the app holds it. */
  private setupAgentStatus(record: BoxRecord) {
    const configuration = this.configuration();
    return { boxId: record.id, state: record.state, ...(record.step ? { step: record.step } : {}), ...(record.operation ? { operation: { kind: record.operation.kind, startedAt: record.operation.startedAt } } : {}),
      ...(record.failed ? { failed: { kind: record.failed.kind, ...(record.lastFailure?.step ? { step: record.lastFailure.step } : {}) } } : {}),
      ...(record.lastFailure ? { lastAttempt: { kind: record.lastFailure.kind, ...(record.lastFailure.step ? { step: record.lastFailure.step } : {}), ...failureForAgent(record.lastFailure), at: record.lastFailure.at } } : {}),
      ...(record.placement ? { placement: { zone: record.placement.zone, subnetId: record.placement.subnetId, type: record.placement.type, market: record.placement.market } } : {}),
      size: record.size, market: record.market, diskGb: record.diskGb, region: record.region, profile: record.profile ?? configuration.profile, subnetIds: configuration.subnetIds ?? [] };
  }
  /** Runs the box's failed operation again for its setup agent, or connects a box that is not connected, and answers how it
   * ended; one that runs longer than the wait is answered as still running. */
  private async setupAgentRetry(id: string) {
    let record = this.get(id)!;
    if (record.state === 'connected' && !record.failed) return { state: 'connected', message: 'The box is connected and installed; nothing failed.' };
    if (!record.operation && !this.running.has(id)) {
      const kind = record.failed?.kind ?? (record.placement ? 'connect' : 'create');
      this.begin(id, kind, record.failed?.input ?? {}, false, { by: 'box setup agent' });
    }
    const wait = this.deps.setupRetryWaitMs ?? SETUP_RETRY_WAIT_MS;
    await Promise.race([this.running.get(id), new Promise(resolve => setTimeout(resolve, wait).unref?.())]);
    record = this.get(id)!;
    if (record.operation) return { state: record.state, message: `The ${record.operation.kind} still runs${record.step ? ` at ${record.step}` : ''}; read box_setup_status in a while.` };
    if (record.failed) return { state: record.state, failed: { kind: record.failed.kind, ...(record.lastFailure?.step ? { step: record.lastFailure.step } : {}) }, ...(record.lastFailure ? failureForAgent(record.lastFailure) : {}) };
    return { state: record.state, message: record.state === 'connected' ? 'The box is connected and installed.' : `The box is ${record.state}.` };
  }
  /** The box setup agent's part after every operation and refresh (BOX-SETUP-AGENT-01, -04, -06): a bring-up failure not handed
   * to it yet starts it, or is told to the one at work; its status file follows the box; its goal's end, or its silence, ends it. */
  private followSetupAgent(id: string, handled = false): Promise<void> {
    // One pass per box at a time: a refresh that comes while one starts its agent waits for it rather than starting another.
    const under = this.following.get(id);
    if (under) return under.catch(() => {}).then(() => (handled ? this.followSetupAgent(id, true) : undefined));
    const pass = this.followSetupAgentOnce(id, handled).finally(() => { this.following.delete(id); });
    this.following.set(id, pass);
    return pass;
  }
  private async followSetupAgentOnce(id: string, handled: boolean) {
    const deps = this.deps.boxSetupAgent;
    let record = this.get(id);
    // A box found gone takes its setup agent with it.
    if (deps && record?.state === 'gone' && setupAgentNodes(record).length) { await this.removeSetupAgent(id); return; }
    // The app's own end holds also while an operation runs: a goal past its hours does not stop the process by itself.
    if (deps && record && this.setupAgentOverdue(record)) { await this.finishSetupAgent(id, 'no end within the app\'s 35 minutes'); return; }
    if (!deps || !record || record.state === 'gone' || record.operation || this.running.has(id)) return;
    // Only a failure the account can fix is a setup agent's (BOX-SETUP-AGENT-01), and only one recorded with its count: a failure
    // kept from before failures were counted is the person's.
    // A box that came up after its setup agent gave up may have one again for a later failure.
    if (record.boxSetupAgent?.result === 'gave up' && !record.boxSetupAgent.boxUpAfterwards && record.state === 'connected' && !record.failed)
      record = this.save({ ...record, boxSetupAgent: { ...record.boxSetupAgent, boxUpAfterwards: true } });
    const failure = record.failed && BRING_UP.includes(record.failed.kind) && record.lastFailure?.count !== undefined && setupAgentCause(record.lastFailure) ? record.lastFailure : undefined, agent = record.boxSetupAgent;
    if (failure && agent?.handedFailure !== failure.count) {
      if (handled && agent && !agent.result) record = this.save({ ...record, boxSetupAgent: { ...agent, handedFailure: failure.count! } });
      else if (agent && !agent.result) {
        // Told only of a new cause, and at most once in five minutes; it reads the box with box_setup_status meanwhile.
        const told = agent.told ?? { cause: causeKey(agent.failure), at: new Date(0).toISOString() }, cause = causeKey(failure);
        const tell = cause !== told.cause && this.now() - Date.parse(told.at) >= SETUP_AGENT_MESSAGE_GAP_MS;
        if (tell) await deps.message(agent.sessionId, `The box's ${failure.kind} failed again${failure.step ? ` at ${failure.step}` : ''}: ${setupAgentCause(failure)} Fix the cause and call box_setup_retry.`);
        record = this.save({ ...this.get(id)!, boxSetupAgent: { ...agent, handedFailure: failure.count!, ...(tell ? { told: { cause, at: this.isoNow() } } : {}) } });
      } else if ((agent?.result !== 'gave up' || agent.boxUpAfterwards) && this.configuration().whenSetupFails === 'setup-agent' && record.account
        // At most one new setup agent a day for a box.
        && !(agent && this.now() - Date.parse(agent.startedAt) < SETUP_AGENT_START_GAP_MS)
        // The account is read again right before: an agent never starts in another account than the box's.
        && await this.sameAccount(record, this.boxCloud(record)).catch(() => false)) record = await this.startSetupAgent(record, failure);
    }
    const current = record.boxSetupAgent;
    if (!current || current.result) return;
    const statusText = [record.state === 'connected' && !record.failed ? SET_UP_LINE : `box: ${record.state}`,
      ...(record.failed && record.lastFailure ? [`failed: ${record.failed.kind}${record.lastFailure.step ? ` at ${record.lastFailure.step}` : ''}: ${setupAgentCause(record.lastFailure) ?? 'see Settings → Remote boxes'}`] : [])].join('\n');
    const statusFile = deps.writeStatus(id, `${statusText}\n`);
    const heard = await this.deps.sessionHeard?.(current.nodeId).catch(() => true) ?? true, age = this.now() - Date.parse(current.startedAt);
    if (!current.goalSetAt) {
      // The goal goes to a session that takes input: one that has reported. Before that, its screen is read: the trust screen
      // of its own folder is answered once; any other screen is the person's, and the agent gives up at once naming it.
      if (heard) {
        try { await deps.goal({ sessionId: current.sessionId, text: `Bring box ${id} up: the app has it connected and installed.`, check: { argv: ['/bin/sh', '-c', `cat "$0"; grep -qx '${SET_UP_LINE}' "$0"`, statusFile], timeoutSeconds: 30 }, limits: SETUP_AGENT_LIMITS }); }
        catch (error) { await this.finishSetupAgent(id, `its goal could not be set: ${boxLine((error as Error).message, 200)}`); return; }
        this.save({ ...this.get(id)!, boxSetupAgent: { ...this.get(id)!.boxSetupAgent!, goalSetAt: this.isoNow() } });
      } else {
        const lines = await deps.screen(current.sessionId).catch(() => []), trust = trustScreen(lines);
        const own = trust !== undefined && deps.folders(id).some(folder => sameFolder(trust.folder, folder));
        if (own && !current.trustAnsweredAt) {
          await deps.input(current.sessionId, trust.keys);
          this.save({ ...this.get(id)!, boxSetupAgent: { ...current, trustAnsweredAt: this.isoNow() } });
          return;
        }
        const waitsFor = own ? undefined : claudeWaitsFor(lines);
        if (waitsFor) { await this.finishSetupAgent(id, `did not start: ${waitsFor}`); return; }
      }
    }
    const goal = await this.deps.goalState?.(current.sessionId).catch(() => undefined);
    // The silence counts from the trust answer when there was one: the session starts then.
    const silent = !heard && this.now() - Date.parse(current.trustAnsweredAt ?? current.startedAt) >= LAUNCH_SILENCE_MS, ended = goal?.state === 'met' || goal?.state === 'stopped', overdue = age >= SETUP_AGENT_DEADLINE_MS;
    if (!ended && !silent && !overdue) return;
    const lines = silent ? await this.deps.sessionLines?.(current.sessionId).catch(() => []) ?? [] : [];
    const reason = silent ? `did not start: ${claudeWaitsFor(lines) ?? 'no sign of it after two minutes'}` : ended ? goal?.reason && boxLine(goal.reason, 100) : 'no end within the app\'s 35 minutes';
    await this.finishSetupAgent(id, reason || undefined);
  }
  /** A setup agent still at work past the app's own end. */
  private setupAgentOverdue(record: BoxRecord) {
    const agent = record.boxSetupAgent;
    return Boolean(agent && !agent.result && this.now() - Date.parse(agent.startedAt) >= SETUP_AGENT_DEADLINE_MS);
  }
  /** Ends the box's setup agent at work: fixed when the box is set up, else given up with the reason; its session stops. */
  private async finishSetupAgent(id: string, reason?: string) {
    const record = this.get(id), current = record?.boxSetupAgent;
    if (!record || !current || current.result) return;
    const set = record.state === 'connected' && !record.failed, said = setupAgentChange(await this.deps.boxSetupAgent?.lastLine(current.nodeId).catch(() => undefined),
      await this.deps.boxSetupAgent?.screen(current.sessionId).catch(() => []) ?? []);
    this.save({ ...record, boxSetupAgent: { ...current, result: set ? 'fixed' : 'gave up', ...(reason && !set ? { reason } : {}), ...(said ? { said: maskAccountText(redactSecrets(boxLine(said, 300))) } : {}) } });
    await this.deps.boxSetupAgent?.end(current.sessionId, current.nodeId, set ? 'Box set up' : 'Box setup agent stopped')
      .catch(error => this.deps.log?.(`box ${id.slice(0, 8)} setup agent: its session could not be ended: ${(error as Error).message}`));
    await this.showAttention(this.get(id)!);
  }
  /** For a box terminated or found gone: ends and removes its setup agent here and the item of its setup agent on the box, whose
   * conversation lived on its disk, and forgets them. */
  private async removeSetupAgent(id: string) {
    const agent = this.get(id)?.boxSetupAgent;
    if (agent) {
      await this.deps.boxSetupAgent?.remove(agent.nodeId, agent.sessionId, id)
        .catch(error => this.deps.log?.(`box ${id.slice(0, 8)} setup agent: its item could not be removed: ${(error as Error).message}`));
      this.save({ ...this.get(id)!, boxSetupAgent: undefined });
    }
    const setup = this.get(id)?.setup;
    if (!setup?.nodeId) return;
    await this.deps.boxSetupAgent?.remove(setup.nodeId, setup.sessionId, id)
      .catch(error => this.deps.log?.(`box ${id.slice(0, 8)} setup: its item could not be removed: ${(error as Error).message}`));
    this.save({ ...this.get(id)!, setup: { ...setup, nodeId: undefined } });
  }
  /** Starts the box's setup agent for a failure: one per box, so one that ended before is removed first. */
  private async startSetupAgent(record: BoxRecord, failure: NonNullable<BoxRecord['lastFailure']>) {
    const deps = this.deps.boxSetupAgent!, configuration = this.configuration(), earlier = record.boxSetupAgent;
    if (earlier) await deps.remove(earlier.nodeId, earlier.sessionId, record.id);
    const size = BOX_SIZES[record.size], profile = record.profile ?? configuration.profile ?? '';
    const prompt = setupAgentPrompt({ boxId: record.id, installationId: this.installationId(), account: record.account!, failure: { kind: failure.kind, ...(failure.step ? { step: failure.step } : {}), cause: setupAgentCause(failure)! },
      size: record.size, cpus: size.cpus, memoryGb: size.memoryGb, market: record.market, diskGb: record.diskGb, profile, region: record.region, instanceProfile: configuration.instanceProfile ?? '',
      ...(configuration.subnetIds ? { subnetIds: configuration.subnetIds } : {}) });
    const links = linkToAgent(record.itemId);
    const request = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), title: 'Box setup agent', ...(links ? { placedBy: record.itemId, connections: links } : {}) };
    const started = { nodeId: request.nodeId, requestId: request.requestId, resourceId: request.resourceId, startedAt: this.isoNow(),
      failure: { kind: failure.kind, ...(failure.step ? { step: failure.step } : {}), error: failure.error, ...(failure.code ? { code: failure.code } : {}) }, handedFailure: failure.count! };
    let sessionId: string;
    try { ({ sessionId } = await deps.start(request, { boxId: record.id, prompt, environment: setupAgentEnvironment({ profile, region: record.region }), tools: [...SETUP_AGENT_TOOLS] })); }
    catch (error) {
      // Kept as given up, so the next refresh does not start it again; the failure is the person's.
      this.save({ ...this.get(record.id)!, boxSetupAgent: { ...started, sessionId: '', result: 'gave up', reason: `could not start: ${boxLine((error as Error).message, 200)}` } });
      await this.showAttention(this.get(record.id)!);
      return this.get(record.id)!;
    }
    const now = this.get(record.id);
    // Terminated or gone meanwhile: the agent just started has no box to set up.
    if (!now || now.state === 'gone' || now.operation?.kind === 'terminate' || this.running.has(`${record.id}#terminate`)) {
      await deps.remove(request.nodeId, sessionId, record.id).catch(error => this.deps.log?.(`box ${record.id.slice(0, 8)} setup agent: its item could not be removed: ${(error as Error).message}`));
      return this.get(record.id) ?? record;
    }
    const saved = this.save({ ...now, boxSetupAgent: { ...started, sessionId } });
    deps.writeStatus(record.id, `box: ${saved.state}\nfailed: ${failure.kind}${failure.step ? ` at ${failure.step}` : ''}: ${setupAgentCause(failure)}\n`);
    return this.get(record.id)!;
  }

  /** Records the person's placement of an agent on the box and shows its item on the map now (BOX-MAP-02). */
  private async showAgent(record: BoxRecord, agent: z.infer<typeof agentRequest>) {
    if (!this.deps.placeAgent || !this.deps.agents) throw new Error('Agents cannot be placed on a box here.');
    await this.deps.placeAgent(agent.nodeId, record.id);
    await this.deps.agents.place(json({ ...agent, data: { ...agent.data, runsOn: record.id } }) as JsonObject);
    record.agent = { request: json(agent) as JsonObject };
  }
  private async launchAgent(record: BoxRecord) {
    if (record.state !== 'connected') throw new Error('The box is not connected.');
    const request = { ...record.agent!.request, data: { ...(record.agent!.request.data as JsonObject), runsOn: record.id } };
    try { await this.deps.agents!.launchPlaced(json(request) as JsonObject); }
    catch (error) {
      // A failing launch backs off and stops after a few attempts; the person's Start agent tries again.
      const agent = this.get(record.id)!.agent!, failed = (agent.failedLaunches ?? 0) + 1;
      this.save({ ...this.get(record.id)!, agent: { ...agent, failedLaunches: failed, error: boxLine((error as Error).message, 500), nextLaunchAt: new Date(this.now() + LAUNCH_BACKOFF_MS[Math.min(failed, LAUNCH_BACKOFF_MS.length) - 1]).toISOString() } });
      throw error;
    }
    this.save({ ...this.get(record.id)!, agent: { request: this.get(record.id)!.agent!.request, launchedAt: this.isoNow() } });
  }
  /** A started box gets its agent back (BOX-MAP-07): the conversation that ended with the stop is resumed, and the agent
   * counts as launched now, so one that hangs at a screen is noticed and a healthy one is not flagged. A goal the box
   * supervisor continues is left to it. A resume that fails or does not answer in time leaves the box started and is logged. */
  private async resumeAgent(id: string) {
    const record = this.get(id), resume = this.deps.agents?.resume;
    if (!record?.agent?.launchedAt || record.state !== 'connected' || record.operation || !resume) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const goal = await this.deps.itemGoal?.(record.itemId);
      if (goal && GOAL_CONTINUED_BY_SUPERVISOR.has(goal.state)) return;
      const answered = await Promise.race([resume(record.itemId).then(() => true), new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), this.deps.resumeWaitMs ?? RESUME_WAIT_MS); })]);
      if (!answered) throw new Error('the resume did not answer in time');
      const now = this.get(id);
      if (now?.agent) this.save({ ...now, agent: { ...now.agent, launchedAt: this.isoNow(), silent: undefined } });
      this.deps.log?.(`box ${id.slice(0, 8)} agent resumed after start`);
    } catch (error) { this.deps.log?.(`box ${id.slice(0, 8)} agent not resumed after start: ${boxLine((error as Error).message, 300)}`); }
    finally { clearTimeout(timer); }
  }
  /** Moves a box's placed agent on: the box is set up with what Settings says goes to it, the doctor's lines are kept,
   * and the agent starts once the setup is met. What waits for the person is Needs me on the agent's item. */
  private async advance(id: string) {
    try {
      let record = this.get(id);
      if (!record?.agent || record.state === 'gone') return;
      if (!record.agent.launchedAt && record.state === 'connected' && !record.operation && !this.running.has(id)) {
        // A setup that failed waits for the person's retry; it is never begun again by itself.
        if (!record.setup && record.failed?.kind !== 'setup') { this.begin(id, 'setup', {}); return; }
        if (record.setup && !record.setup.result) record = await this.watchSetupStart(record);
        if (record.setup && !record.setup.result) {
          const goal = await this.deps.goalState?.(record.setup.sessionId);
          if (goal?.state === 'met' || goal?.state === 'stopped') {
            const doctor = await this.doctorLines(id, record.setup.check, record.setup.sessionId);
            record = this.save({ ...this.get(id)!, setup: { ...record.setup, result: goal.state, ...(goal.reason ? { reason: boxLine(goal.reason, 100) } : {}), ...(doctor ? { doctor } : {}) },
              signInExpired: Boolean(doctor?.some(line => /^FAIL\s+agent-sign-in:.*sign-in expired/.test(line))) });
            // A met setup has nothing left to do: its signed-in process does not idle on the box. A stopped one stays for the person.
            if (goal.state === 'met' && record.setup?.nodeId) await this.deps.setup?.end?.(record.setup.sessionId, record.setup.nodeId)
              .catch(error => this.deps.log?.(`box ${id.slice(0, 8)} setup: its agent could not be ended: ${(error as Error).message}`));
          }
        }
        const agent = record.agent!;
        const due = (agent.failedLaunches ?? 0) < MAX_LAUNCH_ATTEMPTS && (!agent.nextLaunchAt || Date.parse(agent.nextLaunchAt) <= this.now());
        if (record.setup?.result === 'met' && due) { await this.launchAgent(record).catch(() => {}); record = this.get(id)!; }
      }
      if (record.agent?.launchedAt) record = await this.watchAgentStart(record);
      if (record.advanceError) record = this.save({ ...record, advanceError: undefined });
      await this.showAttention(record);
    } catch (error) {
      // Shown on the box, and tried again at the next refresh.
      const current = this.get(id);
      if (current) this.save({ ...current, advanceError: boxLine((error as Error).message, 500) });
    }
  }
  /** A setup agent keeps its last lines on the box for the view; one that reports no hook within the bound is stopped with
   * what its screen waits for, rather than waiting out its goal. */
  private async watchSetupStart(record: BoxRecord) {
    const setup = record.setup!, lines = await this.deps.sessionLines?.(setup.sessionId).catch(() => undefined) ?? setup.lastLines ?? [];
    const heard = setup.nodeId ? await this.deps.sessionHeard?.(setup.nodeId).catch(() => true) ?? true : true;
    const silent = !heard && this.now() - Date.parse(setup.startedAt) >= LAUNCH_SILENCE_MS;
    return this.save({ ...this.get(record.id)!, setup: { ...setup, lastLines: lines,
      ...(silent ? { result: 'stopped' as const, reason: `did not start: ${claudeWaitsFor(lines) ?? 'no sign of it after two minutes'}` } : {}) } });
  }
  /** A launched agent that reports no hook within the bound is Needs me with what its screen waits for; it clears once it speaks. */
  private async watchAgentStart(record: BoxRecord) {
    const agent = record.agent!, heard = await this.deps.sessionHeard?.(record.itemId).catch(() => true) ?? true;
    if (heard) return agent.silent ? this.save({ ...this.get(record.id)!, agent: { ...agent, silent: undefined } }) : record;
    if (agent.silent || this.now() - Date.parse(agent.launchedAt!) < LAUNCH_SILENCE_MS) return record;
    const sessionId = String((agent.request as { requestId?: unknown }).requestId ?? ''), lines = await this.deps.sessionLines?.(sessionId).catch(() => []) ?? [];
    return this.save({ ...this.get(record.id)!, agent: { ...agent, silent: { ...(claudeWaitsFor(lines) ? { waitsFor: claudeWaitsFor(lines) } : {}), lines, at: this.isoNow() } } });
  }
  /** The doctor's lines on the box for the setup's check, without running the project's own setup command again. */
  private async doctorLines(id: string, check: string[] | undefined, sessionId?: string) {
    const link = this.links.get(id);
    if (!link || link.state !== 'connected') return undefined;
    const argv = (check ?? ['/usr/local/bin/act-box', 'doctor']).slice(0, check?.includes('--') ? check.indexOf('--') : undefined);
    const text = await link.command(doctorCommand(argv, sessionId)).catch(() => undefined);
    return text === undefined ? undefined : boxLines(text, 40);
  }

  /** The one note a box puts on its agent's item, or none. */
  private attentionFor(record: BoxRecord) {
    if (!record.agent) return undefined;
    if (record.signInExpired && !(record.signInNotice?.connect === (record.connects ?? 0) && record.signInNotice.dismissed)) return 'Sign-in expired on the box';
    // While its setup agent works on the failure, nothing waits for the person.
    if (record.failed && !record.operation && !(record.boxSetupAgent && !record.boxSetupAgent.result && record.boxSetupAgent.handedFailure === record.lastFailure?.count)) return `Box ${record.failed.kind} failed`;
    if (record.agent.launchedAt) return record.agent.silent ? 'Claude on the box has not started' : undefined;
    if ((record.agent.failedLaunches ?? 0) >= MAX_LAUNCH_ATTEMPTS) return 'The agent did not start on the box';
    if (record.setup?.result === 'stopped') return 'Box setup stopped';
    return undefined;
  }
  private async showAttention(record: BoxRecord) {
    const note = this.attentionFor(record);
    if (note === record.shownAttention || !this.deps.attention) return;
    await this.deps.attention(record.itemId, note);
    const signIn = note === 'Sign-in expired on the box' && record.signInNotice?.connect !== (record.connects ?? 0) ? { signInNotice: { connect: record.connects ?? 0 } } : {};
    this.save({ ...this.get(record.id)!, shownAttention: note, ...signIn });
  }
  /** The person's longest running time, enforced by the app whatever the box does: a box that has run that long stops. */
  private stopAfterRunLimit(id: string) {
    const record = this.get(id), hours = this.configuration().maxRunHours;
    if (!hours || !record?.runningSince || record.operation || this.running.has(id) || !['connected', 'not connected', 'installing'].includes(record.state)) return;
    if (this.now() - Date.parse(record.runningSince) >= hours * 60 * 60_000) this.begin(id, 'stop', {});
  }
  /** The idle stop does not rest on the box: while connected the app reads the box supervisor's activity itself and stops
   * an idle box through the provider, whatever the box's own timer does. */
  private async stopWhenIdle(id: string) {
    const record = this.get(id), address = this.addresses.get(id);
    if (!record || record.state !== 'connected' || record.operation || this.running.has(id) || !address || !this.deps.activity) return;
    const activity = await this.deps.activity(address).catch(() => undefined);
    const decision = idleDecision({ now: this.now(), idleMinutes: record.idleMinutes, activity, unansweredSince: record.unansweredSince });
    this.save({ ...this.get(id)!, unansweredSince: decision.unansweredSince });
    if (decision.shutdown) { this.deps.log?.(`box ${id.slice(0, 8)} idle: stopped by the app (${decision.reason})`); this.begin(id, 'stop', {}); }
  }
  /** The box an agent item runs on as the person placed it, never one the agent names. */
  private async ownBox(nodeId: string) {
    const id = await this.deps.ownBox?.(nodeId);
    const record = id ? this.get(id) : undefined;
    if (!record || record.state === 'gone') throw new Error('This agent does not run on a box; the box tools are for an agent on its own box.');
    return record;
  }
  /** Refuses an agent's change beyond the app's rate limits, or counts it. */
  private countAgentChange(record: BoxRecord, kind: AgentChange) {
    const now = this.now(), refused = agentChangeRefusal(kind, record.agentChanges ?? [], now);
    if (refused) throw new Error(refused);
    const recent = (record.agentChanges ?? []).filter(change => now - Date.parse(change.at) < 24 * 60 * 60_000);
    this.save({ ...this.get(record.id)!, agentChanges: [...recent, { kind, at: this.isoNow() }] });
  }
  private refuseBusy(record: BoxRecord) {
    const busy = this.get(record.id)?.operation;
    if (busy || this.running.has(record.id)) throw new Error(`Another operation runs on this box: ${busy?.kind ?? 'working'}. Try again once it is done.`);
  }
  private async setIdle(record: BoxRecord, minutes: number) {
    const link = this.links.get(record.id);
    if (!link || link.state !== 'connected') throw new Error('The box is not connected.');
    await link.command(idleCommand(minutes));
    return this.save({ ...this.get(record.id)!, idleMinutes: minutes });
  }
  /** What an agent reads of its own box: size, market, disk, idle time, time until the idle stop and the round trip. */
  private async ownStatus(record: BoxRecord) {
    const link = this.links.get(record.id), address = this.addresses.get(record.id), connected = link?.state === 'connected';
    const disk = connected ? await link!.command('df -B1 --output=used,avail / | tail -n 1').then(text => {
      const [used, free] = text.trim().split(/\s+/).map(Number);
      return Number.isFinite(used) && Number.isFinite(free) ? { usedGb: Math.round(used / 2 ** 30), freeGb: Math.round(free / 2 ** 30) } : undefined;
    }).catch(() => undefined) : undefined;
    const activity = address ? await this.deps.activity?.(address).catch(() => undefined) : undefined;
    const quiet = activity ? Math.floor((this.now() - Date.parse(activity.lastActivityAt)) / 60_000) : undefined;
    // While a goal runs or someone watches, the idle time starts counting only once that ends.
    const waitsFor = !activity ? undefined : activity.goalRunning ? 'a running goal to end' : activity.clientsAttached ? 'the person to stop watching a session' : undefined;
    const size = BOX_SIZES[record.size];
    return { state: record.state, size: record.size, cpus: size.cpus, memoryGb: size.memoryGb, market: record.market, diskGb: record.diskGb, disk: disk ?? 'unknown',
      idleMinutes: record.idleMinutes, ...(!activity ? { idleStop: 'unknown: the box supervisor did not answer' } : waitsFor ? { idleStopInMinutes: record.idleMinutes, idleStopWaitsFor: waitsFor } : { idleStopInMinutes: Math.max(0, record.idleMinutes - quiet!) }),
      ...(record.roundTrip ? { roundTripMs: record.roundTrip.median } : {}), ...(record.operation ? { operation: record.operation.kind } : {}),
      agentLimits: this.configuration().agentLimits, cost: (({ monthlyUsd, soFarUsd, hourly, kind }) => ({ monthlyUsd, soFarUsd, hourly, kind }))(this.costEstimate(record)) };
  }
  /** Runs a script on a connected box through its link, for the supervised live run. */
  command(id: string, script: string) {
    const link = this.links.get(id);
    if (!link || link.state !== 'connected') throw new Error('The box is not connected.');
    return link.command(script);
  }
  /** Continues every operation that was under way when the service stopped, connects the boxes that were connected, and
   * reads every box's state from the account once a minute. */
  start() {
    // A setup agent at work when the service stopped is not resumed: its session went with the service, and a resume would
    // not carry its launch options. It ends as given up; the failure is the person's.
    if (!this.started) for (const record of this.list()) if (record.boxSetupAgent && !record.boxSetupAgent.result && !this.following.has(record.id)) {
      const pass = this.finishSetupAgent(record.id, 'the app started again').finally(() => { this.following.delete(record.id); });
      this.following.set(record.id, pass);
    }
    this.started = true;
    for (const record of this.list()) {
      if (this.running.has(record.id)) continue;
      if (record.operation) this.begin(record.id, record.operation.kind, record.operation.input, true);
      // A start again (the window's recovery calls it) leaves a link that is up alone: tearing it down would end the tools'
      // bridges and every view's attach for nothing.
      else if (this.links.get(record.id)?.state === 'connected' && this.registered.has(record.id)) continue;
      else if (record.state === 'connected' || record.state === 'not connected') {
        // No link is up yet, so none of these boxes is connected until its link is.
        this.save({ ...record, state: 'not connected' });
        this.begin(record.id, 'connect', {});
      }
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => { void this.refresh().catch(() => {}); }, 60_000);
    this.timer.unref?.();
  }
  /** Waits for the operations under way, for tests and shutdown. */
  async settled() { while (this.running.size || this.following.size) await Promise.allSettled([...this.running.values(), ...this.following.values()]); await this.prices.settled(); }
  /** Stops the refresh, waits a while for the operations under way and names those it left: each is saved on its box and
   * continues at the next start. */
  async close() {
    this.closed = true; clearInterval(this.timer);
    const under = [...this.running.values()];
    if (under.length) await Promise.race([Promise.allSettled(under), new Promise(resolve => setTimeout(resolve, this.deps.closeWaitMs ?? 10_000).unref?.())]);
    for (const id of this.running.keys()) this.deps.log?.(`box ${id.slice(0, 8)} ${this.get(id)?.operation?.kind ?? 'an operation'} was still running when the service stopped; it continues at the next start`);
    for (const id of [...this.links.keys()]) this.disconnect(id);
  }

  /** Reads each box's machine from the account and sets its state; an interrupted box not back within the wait time
   * moves its disk (BOX-SPOT-03), and a running box no link holds is connected. */
  refresh() {
    this.refreshing ??= this.refreshOnce().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  private async refreshOnce() {
    const configuration = this.configuration(), accounts = new Map<string, string>();
    for (const record of this.list()) {
      // Not awaited: a pass that waits on a launch or a provider call holds back no box's refresh, idle stop or run limit;
      // the pass runs once per box at a time all the same.
      void this.followSetupAgent(record.id).catch(error => { this.deps.log?.(`box ${record.id.slice(0, 8)} setup agent: ${(error as Error).message}`); });
      if (record.itemId !== 'none' && record.state !== 'gone' && this.deps.itemExists && !(await this.deps.itemExists(record.itemId).catch(() => true))) {
        this.deps.log?.(`box ${record.id.slice(0, 8)}: its agent's item was deleted; the box has no agent now`);
        this.save({ ...this.get(record.id)!, itemId: 'none', agent: undefined, shownAttention: undefined, deletedAgent: { itemId: record.itemId, ...(record.agent ? { agent: record.agent } : {}) } });
      } else if (record.itemId === 'none' && record.deletedAgent && record.state !== 'gone' && this.deps.itemExists && await this.deps.itemExists(record.deletedAgent.itemId).catch(() => false)) {
        // The delete was undone: the item is back, and the box has taken no other agent since.
        this.deps.log?.(`box ${record.id.slice(0, 8)}: its agent's item is back; the box is its again`);
        this.save({ ...this.get(record.id)!, itemId: record.deletedAgent.itemId, ...(record.deletedAgent.agent ? { agent: record.deletedAgent.agent } : {}), deletedAgent: undefined });
      }
      if (record.state === 'gone' || record.operation || this.running.has(record.id) || !record.placement) continue;
      // One box the provider cannot be read for does not keep the others from their refresh, idle stop and run limit.
      try { await this.look(record, configuration, accounts); }
      catch (error) { this.readFailed(record.id, error as Error); continue; }
      this.seenAt.set(record.id, this.isoNow());
      if (this.get(record.id)?.readFailure) this.save({ ...this.get(record.id)!, readFailure: undefined });
      await this.retryTools(record.id).catch(() => {});
      await this.stopWhenIdle(record.id);
      this.stopAfterRunLimit(record.id);
      await this.advance(record.id);
    }
  }
  /** Keeps why a box could not be read, logged once per reason, its account ids masked; the last known state stays. */
  private readFailed(id: string, error: Error) {
    const record = this.get(id)!, said = maskAccountText(boxLine(error.message, 300)), reason = providerReadReason(said);
    if (record.readFailure?.reason === reason) return;
    this.deps.log?.(`box ${id.slice(0, 8)} could not be read: ${said}`);
    this.save({ ...record, readFailure: { reason, since: this.isoNow(), ...(this.seenAt.get(id) ?? record.stateSince ? { lastSeenAt: this.seenAt.get(id) ?? record.stateSince } : {}) } });
  }
  /** Sets one box's state from what the account shows of its machine. A machine that is stopping or stopped is never
   * connected, whatever its link has noticed yet. Without `act` it only reads: no move, connect or restart is begun. */
  private async look(record: BoxRecord, configuration: BoxConfiguration, accounts = new Map<string, string>(), act = true) {
    const cloud = this.boxCloud(record);
    if (!(await this.sameAccount(record, cloud, accounts))) return;
    const found = await cloud.find(record.id);
    if (!found.machine && !found.disk) { this.save({ ...this.get(record.id)!, state: 'gone', step: undefined }); await this.removeSetupAgent(record.id); return; }
    if (!found.placement) return;
    let current = { ...this.get(record.id)!, placement: found.placement };
    if (found.machine!.state === 'stopped' || found.machine!.state === 'stopping') {
      current = this.closeStretchAt(current, found.machine!.stoppedAt);
      if (await cloud.interrupted(found.placement)) {
        const since = current.interruptedAt ?? this.isoNow();
        this.save({ ...current, state: 'interrupted', interruptedAt: since });
        if (act && this.now() - Date.parse(since) >= configuration.interruptionWaitMinutes * 60_000) this.begin(record.id, 'replace', {});
      } else { this.disconnect(record.id); this.save({ ...current, state: 'stopped', interruptedAt: undefined }); }
    } else if (found.machine!.state === 'running') {
      const link = this.links.get(record.id), address = this.addresses.get(record.id);
      if (!link) { if (act) this.begin(record.id, 'connect', {}); else this.save({ ...current, state: 'not connected' }); }
      else if (act && current.pendingBundle && address && link.state === 'connected' && (await this.deps.liveSessions(address).catch(() => 1)) === 0) this.begin(record.id, 'restart', {});
      else this.save({ ...current, interruptedAt: undefined, state: link.state === 'connected' && this.registered.has(record.id) ? 'connected' : 'not connected' });
      this.save({ ...this.get(record.id)!, seenRunningAt: this.isoNow() });
    }
  }
  /** A machine found stopped ran until the provider says it stopped, else until the app last saw it run: its open stretch is
   * closed there rather than now, so the hours the app was closed are not counted (BOX-COST-05). */
  private closeStretchAt<Box extends BoxRecord>(record: Box, stoppedAt: string | undefined): Box {
    const open = record.cost?.stretches.at(-1);
    if (!record.cost || !open || open.end) return record;
    const start = Date.parse(open.start), wanted = Date.parse(stoppedAt ?? record.seenRunningAt ?? this.isoNow());
    const end = new Date(Math.min(this.now(), Math.max(start, Number.isNaN(wanted) ? this.now() : wanted))).toISOString();
    return { ...record, cost: { ...record.cost, stretches: record.cost.stretches.map(stretch => stretch === open ? { ...stretch, end } : stretch) } };
  }

  /** Resolves at the agent's next turn end after `since`, or after AGENT_CHANGE_DELAY_MS, whichever comes first. */
  private async agentTurnEnd(nodeId: string, since: string) {
    const deadline = Date.now() + (this.deps.agentChangeDelayMs ?? AGENT_CHANGE_DELAY_MS);
    while (Date.now() < deadline && !this.closed) {
      const ended = await this.deps.turnEndedAt?.(nodeId).catch(() => undefined);
      if (ended && Date.parse(ended) > Date.parse(since)) return;
      await new Promise(resolve => setTimeout(resolve, Math.min(250, Math.max(0, deadline - Date.now()))));
    }
  }
  private begin(id: string, kind: BoxOperationKind, input: JsonObject, resumed = false, options: { by?: 'agent' | 'box setup agent'; waitFor?: () => Promise<void> } = {}) {
    if (this.closed) throw new Error('The workspace is closing.');
    const busy = this.get(id)?.operation;
    // Terminate goes ahead of whatever runs; that operation finds the box gone, and what it made afterwards is removed.
    const ahead = kind === 'terminate' && (this.running.has(id) || Boolean(busy)) && !this.running.has(`${id}#terminate`);
    if (!ahead && (this.running.has(id) || (busy && !resumed))) throw new Error(`The box is busy: ${busy?.kind ?? 'working'}.`);
    const key = ahead ? `${id}#terminate` : id;
    const record = this.save({ ...this.required(id), operation: { kind, input, startedAt: this.isoNow(), ...(options.by ? { by: options.by } : {}) }, error: undefined, failed: undefined });
    const work = (options.waitFor ? options.waitFor().then(() => this.perform(this.get(id) ?? record, kind, input)) : this.perform(record, kind, input))
      .then(() => { const now = this.get(id); if (now && (now.operation?.kind === kind || now.state !== 'gone')) this.save({ ...now, operation: now.operation?.kind === kind ? undefined : now.operation, step: undefined }); })
      .catch(async error => {
        const now = this.get(id);
        if (!now) return;
        if (now.state === 'gone' && kind !== 'terminate') return;
        const state = kind === 'create' || kind === 'terminate' ? now.state : await this.stateAfterFailure(id);
        const message = maskAccountText(boxLine((error as Error).message, 500)), step = now.step;
        this.deps.log?.(`box ${id.slice(0, 8)} ${kind} failed${step ? ` at ${step}` : ''}: ${message}`);
        this.save({ ...this.get(id)!, state, operation: now.operation?.kind === kind ? undefined : now.operation, step: undefined, error: message, failed: { kind, input },
          lastFailure: { kind, ...(step ? { step } : {}), error: message, at: this.isoNow(), count: (now.lastFailure?.count ?? 0) + 1, ...(failureCode(error) ? { code: failureCode(error) } : {}) } });
      })
      .then(async () => {
        if (kind === 'terminate' || this.get(id)?.state !== 'gone') return;
        await this.boxCloud(this.get(id)!).terminate(id).catch(() => {});
      })
      .finally(() => { this.running.delete(key); });
    this.running.set(key, work.then(() => this.followSetupAgent(id, options.by === 'box setup agent').catch(error => { this.deps.log?.(`box ${id.slice(0, 8)} setup agent: ${(error as Error).message}`); }))
      .then(() => kind === 'start' ? this.resumeAgent(id) : undefined)
      .then(() => { this.stopAfterRunLimit(id); return this.advance(id); }).catch(() => {}));
  }
  private async perform(record: BoxRecord, kind: BoxOperationKind, input: JsonObject) {
    const cloud = this.boxCloud(record), identity = { boxId: record.id, itemId: record.itemId, workspaceHash: this.deps.workspaceHash, installationId: this.installationId() };
    if (!(await this.sameAccount(record, cloud))) throw new Error(`The profile ${record.profile ?? ''} now reaches another account than the one this box was made in; the box was not changed.`);
    if (!record.account) this.save({ ...this.get(record.id)!, account: (await cloud.machines.identity()).account });
    if (kind !== 'create' && !(await cloud.ownedBy(record.id, identity.installationId))) throw new Error('This box\'s resources carry another installation\'s tag; it is not changed from here.');
    const step = (value: string) => { this.save({ ...this.get(record.id)!, step: value }); };
    // The record follows the disk: once a move has put it on the replacement, the record names the replacement.
    const saveMove = (move: MoveState | undefined) => { this.save({ ...this.get(record.id)!, move, ...(move?.placement ? { placement: move.placement } : {}) }); };
    const configuration = this.configuration(), instanceProfile = configuration.instanceProfile ?? '';
    if (kind !== 'create' && kind !== 'terminate') await this.followDisk(record.id, cloud);
    switch (kind) {
      case 'create': {
        this.save({ ...this.get(record.id)!, state: 'creating' });
        try {
          const placement = await cloud.create(identity, { size: record.size, diskGb: record.diskGb, market: record.market, instanceProfile, securityGroupName: 'act-box', ...(configuration.subnetIds ? { subnetIds: configuration.subnetIds } : {}) }, step,
            machineId => { this.save({ ...this.get(record.id)!, launchedMachineId: machineId }); });
          this.save({ ...this.get(record.id)!, placement, ...this.marketAfter(record.market, placement) });
          return await this.connect(record.id);
        } catch (error) { await this.stopAfterFailure(record.id); throw error; }
      }
      case 'connect': {
        if (this.get(record.id)!.move) { await this.finishMove(record.id, identity, saveMove, step); return this.connect(record.id); }
        // A machine the account shows stopping or stopped is not waited for: the box is stopped until someone starts it.
        const placement = this.placed(record.id), machineState = await cloud.machineState(placement.machineId);
        if (machineState === 'stopped' || machineState === 'stopping') {
          this.disconnect(record.id);
          const interrupted = await cloud.interrupted(placement), current = this.get(record.id)!;
          this.save({ ...current, state: interrupted ? 'interrupted' : 'stopped', interruptedAt: interrupted ? current.interruptedAt ?? this.isoNow() : undefined });
          return;
        }
        return this.connect(record.id);
      }
      case 'restart': return this.connect(record.id, { restart: true });
      case 'start': {
        if (this.get(record.id)!.move) { await this.finishMove(record.id, identity, saveMove, step); return this.connect(record.id); }
        // A spot machine the provider will not start now (no capacity, or its request still being stopped) stays stopped;
        // starting it later or moving the disk to another type brings the box back.
        const placement = await cloud.start(this.placed(record.id)).catch(error => {
          if (!(error instanceof MachineError) || !(error.kind === 'capacity' || error.code === 'IncorrectSpotRequestState')) throw error;
          this.save({ ...this.get(record.id)!, state: 'stopped' });
          throw new Error(`${error.kind === 'capacity' ? 'The provider has no capacity to start this box now' : 'The provider is still stopping this box\'s spot request'} (${error.code}); try again later or move the disk.`);
        });
        this.save({ ...this.get(record.id)!, placement, interruptedAt: undefined });
        return this.connect(record.id);
      }
      case 'stop': {
        this.disconnect(record.id);
        await cloud.stop(this.placed(record.id));
        this.save({ ...this.get(record.id)!, state: 'stopped' });
        return;
      }
      case 'resize': case 'market': case 'replace': {
        const before = this.placed(record.id), wasRunning = (await cloud.machineState(before.machineId)) === 'running';
        this.disconnect(record.id);
        const move = this.get(record.id)!.move, size = (kind === 'resize' ? input.size : record.size) as BoxSize;
        const moving = () => kind === 'resize' ? cloud.resize(identity, before, size, instanceProfile, move, saveMove, step)
          : kind === 'market' ? cloud.setMarket(identity, before, input.market as Market, record.size, instanceProfile, move, saveMove, step)
            : cloud.replaceInterrupted(identity, before, record.size, instanceProfile, move, saveMove, step);
        const placement = await moving().catch(async error => {
          await this.followDisk(record.id, cloud).catch(() => {});
          if (this.get(record.id)!.move?.oldRequestCancelled) throw new Error(`${(error as Error).message} The old machine's spot request is cancelled, so the box does not come back by itself: retry the move.`);
          throw error;
        });
        this.save({ ...this.get(record.id)!, placement, size, interruptedAt: undefined, ...this.marketAfter(kind === 'market' ? input.market as Market : record.market, placement, kind === 'market') });
        // A new machine may have made new host keys. The key is pinned again only from the authenticated remote commands,
        // never from what ssh is shown.
        if (placement.machineId !== before.machineId) {
          step('keys');
          this.save({ ...this.get(record.id)!, hostKey: await cloud.trust(placement.machineId, (await this.deps.keys()).publicKey) });
        }
        if (wasRunning || placement.machineId !== before.machineId || kind === 'replace') return this.connect(record.id);
        this.save({ ...this.get(record.id)!, state: 'stopped' });
        return;
      }
      case 'grow': {
        const diskGb = await cloud.grow(this.placed(record.id), input.diskGb as number), link = this.links.get(record.id);
        this.save({ ...this.get(record.id)!, diskGb, filesystemGrowPending: true });
        if (link?.state === 'connected') { await link.command(growFilesystemCommand); this.save({ ...this.get(record.id)!, filesystemGrowPending: false }); }
        return;
      }
      case 'setup': return this.setUp(record.id);
      case 'terminate': {
        this.disconnect(record.id);
        await cloud.terminate(record.id);
        // The box's setup agent goes with it.
        await this.removeSetupAgent(record.id);
        this.save({ ...this.get(record.id)!, state: 'gone', placement: undefined, hostKey: undefined, move: undefined, installLines: undefined, roundTrip: undefined });
        return;
      }
    }
  }

  /** What goes to the box for its agent's project, by the Settings choices. */
  private async transferEntries(record: BoxRecord): Promise<TransferEntry[]> {
    if (!this.deps.transferSources) throw new Error('This app cannot read what goes to a box here.');
    return transferList({ projectFolder: record.transfer?.projectFolder, projectSetup: record.transfer?.projectSetup }, this.deps.transferSources, this.configuration().transfer);
  }
  /** Copies what Settings says goes to the box and starts the setup agent with `act-box doctor` as its goal (BOX-SETUP-02,
   * -04). Secrets are not copied here: they reach the box supervisor with each launch and on every connect (SECRET-05). */
  private async setUp(id: string) {
    const record = this.get(id)!, link = this.links.get(id), sources = this.deps.transferSources!, setup = this.deps.setup;
    if (!link || link.state !== 'connected') throw new Error('The box is not connected.');
    if (!setup || !this.deps.placeAgent) throw new Error('This app cannot start a setup agent here.');
    const chosen = await this.transferEntries(record), step = (value: string) => { this.save({ ...this.get(id)!, step: value }); };
    step('copying');
    // Every file is read before the first copy, so a file that cannot be read stops the setup before anything leaves.
    const files: { path: string; content: Buffer; mode: number }[] = [];
    for (const entry of chosen) {
      if (entry.kind === 'skill') for (const file of entry.files) {
        // The size limit holds on what is read: a file larger than its listing is not copied whole.
        const content = sources.read(`${entry.source}/${file.path}`);
        if (content.length > file.size) throw new Error(`The skill file ${entry.name}/${file.path} changed since it was listed; set the box up again.`);
        files.push({ path: `${BOX_SKILLS}/${entry.name}/${file.path}`, content, mode: 0o644 });
      }
      else if (entry.kind === 'instructions') files.push({ path: BOX_INSTRUCTIONS, content: sources.read(entry.source), mode: 0o644 });
    }
    if (chosen.some(entry => entry.kind === 'git-identity')) {
      const [name, email] = await Promise.all([sources.git(undefined, ['config', '--global', 'user.name']), sources.git(undefined, ['config', '--global', 'user.email'])]);
      if (!name || !email) throw new Error('This computer\'s git has no user name or email to copy.');
      files.push({ path: BOX_GIT_IDENTITY, content: Buffer.from(gitIdentityFile(name, email)), mode: 0o600 });
    }
    for (const file of files) await link.copy(file.path, file.content, file.mode);
    if (files.some(file => file.path === BOX_GIT_IDENTITY)) {
      await link.command(includeGitIdentityCommand);
      // Read back as git and the doctor read it, before anything starts on it.
      const email = (await link.command('git config --global --includes user.email || true\n')).trim();
      if (!email) throw new Error('The git identity did not reach the box: git on the box reads no user.email after the copy.');
    }
    step('setup agent');
    const repository = chosen.find((entry): entry is Extract<TransferEntry, { kind: 'repository' }> => entry.kind === 'repository');
    const projectSetup = chosen.find((entry): entry is Extract<TransferEntry, { kind: 'project-setup' }> => entry.kind === 'project-setup')?.argv;
    const folder = repository ? boxProjectFolder(repository.remote) : undefined;
    const check = ['/usr/local/bin/act-box', 'doctor', ...(repository && folder ? ['--repository', folder, '--branch', repository.branch, ...(projectSetup ? ['--', ...projectSetup] : [])] : [])];
    const prompt = [
      'You are setting up this box so that the work of its project can run here. The base tools are installed: git, gh, Node, tmux, docker and the agent CLIs.',
      ...(repository && folder ? [`Clone ${repository.remote} into ${folder} with gh or git and check out the branch ${repository.branch}.`] : []),
      ...(projectSetup ? [`Then run the project's own setup in that folder: ${JSON.stringify(projectSetup)}, and fix what stops it on this box.`] : []),
      `You are done when \`${['act-box', ...check.slice(1)].map(part => (/^[A-Za-z0-9_./=:-]+$/.test(part) ? part : JSON.stringify(part))).join(' ')}\` prints no FAIL line; it is the goal's check.`,
      'Never print, log or commit a secret. A failing fact you cannot fix (a missing sign-in, a missing grant) is for the person: say which and stop.',
    ].join('\n\n');
    // The setup agent belongs to the box's own item: placed by this setup the person started, given that item's grants.
    const launch = this.get(id)!.setupLaunch ?? { nodeId: randomUUID(), requestId: randomUUID(), resourceId: randomUUID(), ...(record.itemId !== 'none' ? { connections: linkToAgent(record.itemId) } : {}) };
    this.save({ ...this.get(id)!, setupLaunch: launch });
    const node = launch.nodeId, owner = record.itemId !== 'none' ? record.itemId : undefined;
    const beside = record.agent?.request.position as { x: number; y: number } | undefined;
    await this.deps.placeAgent(node, id, owner);
    const { sessionId } = await setup.start({ requestId: launch.requestId, nodeId: node, resourceId: launch.resourceId, pluginId: 'agent.session', title: 'Box setup', position: beside ? { x: beside.x, y: beside.y + 160 } : { x: 0, y: 0 }, hidden: { label: BOX_SETUP_AGENT_LABEL },
      ...(owner ? { placedBy: owner, connections: launch.connections } : {}), data: { provider: 'claude', runsOn: id, cwd: BOX_HOME, ...(owner ? { boxSetupFor: owner } : {}) } }, prompt);
    await setup.goal({ sessionId, text: 'Bring this box up for its project until act-box doctor passes.', check: { argv: check, timeoutSeconds: 3600 }, limits: SETUP_LIMITS });
    this.save({ ...this.get(id)!, setup: { sessionId, startedAt: this.isoNow(), check, nodeId: node }, setupLaunch: undefined });
  }
  /** What a box is after a failed operation: connected only while its link and supervisor are; otherwise stopped when its
   * machine is, and not connected when it runs or is gone. */
  private async stateAfterFailure(id: string): Promise<BoxState> {
    const link = this.links.get(id);
    if (link?.state === 'connected' && this.registered.has(id)) return 'connected';
    const placement = this.get(id)?.placement;
    const machineState = placement ? await Promise.resolve().then(() => this.boxCloud(this.get(id)!).machineState(placement.machineId)).catch(() => undefined) : undefined;
    return machineState === 'stopped' || machineState === 'stopping' ? 'stopped' : 'not connected';
  }
  /** Names the machine that holds the box's disk, as the account shows it, when the record names another. */
  private async followDisk(id: string, cloud: BoxCloud) {
    const current = this.get(id)!;
    if (!current.placement) return;
    const located = await cloud.locate(id);
    if (located && located.machineId !== current.placement.machineId) this.save({ ...current, placement: located });
  }
  /** The market a box runs on once placed, and whether that is on demand because spot had no capacity. `chosen`: the person
   * asked for this market, so an earlier fallback no longer explains it. */
  private marketAfter(asked: Market, placement: BoxPlacement, chosen = false): Partial<Pick<BoxRecord, 'market' | 'fellBackFromSpot'>> {
    if (asked === 'spot' && placement.market === 'on-demand') return { market: 'on-demand', fellBackFromSpot: { at: this.isoNow() } };
    return { market: placement.market, ...(placement.market === 'spot' || chosen ? { fellBackFromSpot: undefined } : {}) };
  }
  /** Completes a move that stopped half way, from its saved state and what the account shows. */
  private async finishMove(id: string, identity: BoxIdentity, saveMove: (move: MoveState | undefined) => void, step: (value: string) => void) {
    const record = this.get(id)!, cloud = this.boxCloud(record);
    const placement = await cloud.move(identity, this.placed(id), record.move!, saveMove, step).catch(async error => { await this.followDisk(id, cloud).catch(() => {}); throw error; });
    this.save({ ...this.get(id)!, placement, interruptedAt: undefined, ...this.marketAfter(record.move!.market, placement) });
    this.save({ ...this.get(id)!, hostKey: await this.boxCloud(record).trust(placement.machineId, (await this.deps.keys()).publicKey) });
  }
  /** A create that failed after its launch leaves no machine running without an idle stop: it is stopped, its disk kept,
   * and its placement saved, so retry continues it and terminate removes it. */
  private async stopAfterFailure(id: string) {
    this.disconnect(id);
    const cloud = this.boxCloud(this.get(id)!), found = await cloud.find(id).catch(() => undefined);
    if (!found?.machine) return;
    if (found.placement) this.save({ ...this.get(id)!, placement: found.placement });
    if (found.machine.state === 'running' || found.machine.state === 'pending') await cloud.machines.stop(found.machine.id).catch(() => {});
  }
  /** Pins the host key on first use, holds the link, installs when the box has another build or protocol, and registers
   * the box supervisor (BOX-LINK-01 … -05, BOX-RUNTIME-04). */
  private async connect(id: string, options: { restart?: boolean } = {}) {
    let record = this.get(id)!;
    const placement = this.placed(id), keys = await this.deps.keys();
    if (!record.hostKey) {
      this.save({ ...record, step: 'keys' });
      record = this.save({ ...this.get(id)!, hostKey: await this.boxCloud(record).trust(placement.machineId, keys.publicKey) });
    }
    this.save({ ...record, step: 'link' });
    let link = this.openLink(record, keys.keyFile);
    try { await this.waitConnected(link); }
    catch (error) {
      // The box no longer knows this installation's key (it was made again): it is installed once more through remote
      // commands, and the host key read there must be the pinned one.
      if (!(error instanceof KeyRefused)) throw error;
      this.save({ ...this.get(id)!, step: 'keys' });
      const hostKey = await this.boxCloud(record).trust(placement.machineId, keys.publicKey);
      if (hostKey !== record.hostKey) throw new Error('The box answered remote commands with another host key than the one pinned; the connection is refused.');
      link = this.openLink(record, keys.keyFile); await this.waitConnected(link);
    }
    let facts = boxFacts(await link.command(boxFactsCommand));
    if (facts.uid !== (record.uid ?? DEFAULT_UID)) {
      record = this.save({ ...this.get(id)!, uid: facts.uid });
      link = this.openLink(record, keys.keyFile); await this.waitConnected(link);
    }
    const bundle = this.deps.bundle();
    const address = () => ({ socket: this.paths(id, keys.keyFile).localSocket, token: facts.token! });
    // A supervisor with live sessions is never restarted for a new build unless the person asks: the build is prepared
    // beside it and switched once no session runs.
    const live = async () => facts.token ? this.deps.liveSessions(address()).catch(() => 0) : 0;
    let installed = false;
    if (needsInstall({ installedBundle: facts.installedBundle }, bundle) && (options.restart || this.get(id)!.pendingBundle !== bundle.hash || (await live()) === 0)) {
      const restart = options.restart || (await live()) === 0;
      await this.install(id, link, bundle, restart); facts = boxFacts(await link.command(boxFactsCommand));
      installed = restart;
      this.save({ ...this.get(id)!, pendingBundle: restart ? undefined : bundle.hash });
    }
    if (!facts.token) throw new Error('The box supervisor has no token.');
    let protocol = checkedProtocol(await this.deps.hello(address()));
    if (protocol !== bundle.protocol) {
      if (installed) throw new Error(`The box supervisor answers protocol ${protocol}; this app speaks ${bundle.protocol}.`);
      const sessions = await live();
      if (sessions > 0 && !options.restart) throw new Error(`The box supervisor answers protocol ${protocol}; this app speaks ${bundle.protocol}. ${sessions} session${sessions === 1 ? '' : 's'} run on it: restart it to switch.`);
      await this.install(id, link, bundle, true); facts = boxFacts(await link.command(boxFactsCommand));
      this.save({ ...this.get(id)!, pendingBundle: undefined });
      protocol = checkedProtocol(await this.deps.hello(address()));
      if (protocol !== bundle.protocol) throw new Error(`The box supervisor answers protocol ${protocol}; this app speaks ${bundle.protocol}.`);
    }
    if (this.get(id)!.filesystemGrowPending) { await link.command(growFilesystemCommand); this.save({ ...this.get(id)!, filesystemGrowPending: false }); }
    if (this.registered.has(id)) this.deps.supervisors?.removeSupervisor(id);
    this.deps.supervisors?.addSupervisor(id, address()); this.registered.add(id); this.addresses.set(id, address());
    await this.openTools(id, link, keys.keyFile).catch(() => {});
    const roundTrip = await this.deps.roundTrip(address()).catch(() => undefined);
    const connects = (this.get(id)!.connects ?? 0) + 1;
    this.deps.log?.(`box ${id.slice(0, 8)} connected (connect ${connects}, after ${this.get(id)!.operation?.kind ?? 'a reconnect'})`);
    this.save({ ...this.get(id)!, state: 'connected', step: undefined, connects, installedBundle: facts.installedBundle, ...(roundTrip ? { roundTrip: { ...roundTrip, at: this.isoNow() } } : {}) });
  }
  /** Opens the app's tool endpoint for the box with a fresh token, puts the token on the box for its agents' tool pipe and
   * forwards the endpoint there (BOX-MCP-03). A box whose forward fails keeps working without the tools. */
  private async openTools(id: string, link: BoxLinkLike, keyFile: string) {
    if (!this.deps.mcp) return;
    const local = this.paths(id, keyFile).localSocket.replace(/\.sock$/, '.mcp');
    // An endpoint already open stays, with its token and the bridges on it; only a step after it is done again.
    const open = this.forwards.get(id) === local ? this.toolTokens.get(id) : undefined, token = open ?? randomBytes(32).toString('hex');
    let step = 'endpoint';
    try {
      if (!open) { await this.deps.mcp.open(id, local, token); this.forwards.set(id, local); this.toolTokens.set(id, token); }
      // The forward prepares the box's folder (0700, a stale socket removed) before the token is put in it.
      step = 'forward'; await link.forwardToBox(BOX_MCP_SOCKET, local);
      this.deps.log?.(`box ${id.slice(0, 8)} tools forwarded`);
      step = 'token'; await link.copy(BOX_MCP_TOKEN, Buffer.from(`${token}\n`), 0o600);
      if (this.get(id)!.tools) this.save({ ...this.get(id)!, tools: undefined });
    } catch (error) { this.toolsFailed(id, step, error as Error); }
  }
  /** Tools that cannot be reached never fail the box: the sub-step is kept and logged, and tried again with backoff. */
  private toolsFailed(id: string, step: string, error: Error) {
    const attempts = (this.get(id)!.tools?.attempts ?? 0) + 1, message = maskAccountText(boxLine(error.message, 500));
    this.deps.log?.(`box ${id.slice(0, 8)} tools failed at ${step}: ${message}`);
    this.save({ ...this.get(id)!, tools: { step, error: message, attempts, nextAt: new Date(this.now() + TOOLS_BACKOFF_MS[Math.min(attempts, TOOLS_BACKOFF_MS.length) - 1]).toISOString() } });
  }
  /** Tries the tools of a connected box again once their backoff has passed. */
  private async retryTools(id: string) {
    const record = this.get(id), link = this.links.get(id);
    if (!record?.tools?.nextAt || record.state !== 'connected' || record.operation || this.running.has(id) || link?.state !== 'connected' || Date.parse(record.tools.nextAt) > this.now()) return;
    await this.openTools(id, link, (await this.deps.keys()).keyFile);
  }
  private async install(id: string, link: BoxLinkLike, bundle: SupervisorBundle, restart: boolean) {
    this.save({ ...this.get(id)!, state: 'installing', step: 'copying' });
    for (const file of bundle.files) await link.copy(`${bundleDirectory(bundle.hash)}/${file.name}`, file.content);
    await link.copy(INSTALL_SCRIPT, Buffer.from(installScript(bundle, this.get(id)!.idleMinutes, { restart })), 0o700);
    this.save({ ...this.get(id)!, step: 'installing' });
    await link.command(startInstallCommand(bundle.hash));
    const deadline = this.now() + (this.deps.installTimeoutMs ?? 45 * 60_000);
    for (;;) {
      const { status, lastLines } = installStatus(await link.command(installStatusCommand));
      this.save({ ...this.get(id)!, installLines: lastLines });
      if ((status.state === (restart ? 'done' : 'prepared')) && status.hash === bundle.hash) return;
      if (status.state === 'failed') throw new Error(`The install step failed at ${status.step}; the box keeps its log in ~/.act-box/install.log.`);
      if (this.now() > deadline) throw new Error('The install step did not finish in time.');
      await new Promise(resolve => setTimeout(resolve, this.deps.pollMs ?? 5000));
    }
  }
  private paths(id: string, keyFile: string): LinkPaths {
    const directory = this.deps.runtimeDirectory(), short = id.replace(/-/g, '').slice(0, 12);
    return { keyFile, knownHostsFile: `${directory}/${short}.known_hosts`, controlPath: `${directory}/${short}.ctl`, localSocket: `${directory}/${short}.sock` };
  }
  private openLink(record: BoxRecord, keyFile: string) {
    this.links.get(record.id)?.stop();
    const paths = this.paths(record.id, keyFile);
    this.deps.writeKnownHosts(paths.knownHostsFile, knownHostsLine(record.id, record.hostKey!));
    const link = this.deps.link(paths, { boxId: record.id, machineId: this.placed(record.id).machineId, remoteSocket: supervisorSocketOnBox(BOX_SUPERVISOR_DIRECTORY, record.uid ?? DEFAULT_UID),
      proxyCommand: this.boxCloud(record).machines.proxyCommand(this.placed(record.id).machineId) });
    this.links.set(record.id, link);
    link.onState((state: LinkState, reason?: string) => {
      const now = this.get(record.id);
      if (!now || this.links.get(record.id) !== link) return;
      this.deps.log?.(`box ${record.id.slice(0, 8)} link ${state}${reason ? `: ${maskAccountText(boxLine(reason, 300))}` : ''}`);
      if (state === 'host key refused') { this.unregister(record.id); this.save({ ...now, state: 'not connected', error: reason && boxLine(reason, 500) }); return; }
      if (now.operation) return;
      if (state === 'connected' && this.registered.has(record.id)) {
        // A connection the link made again on its own has lost the forward of the tool endpoint.
        const local = this.forwards.get(record.id);
        if (local) void link.forwardToBox(BOX_MCP_SOCKET, local).then(() => { if (this.get(record.id)?.tools) this.save({ ...this.get(record.id)!, tools: undefined }); },
          error => { this.toolsFailed(record.id, 'forward', error as Error); });
        this.save({ ...now, state: 'connected', error: undefined });
      }
      if (state === 'not connected') this.save({ ...now, state: 'not connected', ...(reason ? { error: boxLine(reason, 500) } : {}) });
    });
    link.start();
    return link;
  }
  private async waitConnected(link: BoxLinkLike) {
    const deadline = this.now() + (this.deps.connectTimeoutMs ?? 5 * 60_000);
    while (link.state !== 'connected') {
      if (link.state === 'host key refused') throw new Error('The box answered with another host key than the one pinned; the connection is refused.');
      if (link.lastError && /Permission denied \(publickey/.test(link.lastError)) throw new KeyRefused(link.lastError);
      if (link.failuresInRow >= PERMANENT_AFTER && permanentLinkFailure(link.lastError)) throw new Error(`The box cannot be reached from this computer: ${link.lastError}`);
      if (this.now() > deadline) throw new Error(`The box did not connect: ${link.lastError ?? 'no answer'}.`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  private disconnect(id: string) {
    this.unregister(id);
    const link = this.links.get(id); this.links.delete(id); link?.stop();
  }
  private unregister(id: string) {
    this.addresses.delete(id);
    this.toolTokens.delete(id);
    if (this.forwards.delete(id)) void this.deps.mcp?.close(id).catch(() => {});
    if (this.registered.delete(id)) this.deps.supervisors?.removeSupervisor(id);
  }
  private cloud(region?: string) {
    const configuration = this.configuration();
    if (!configuration.profile || !configuration.region) throw new Error('Name the profile and region boxes use in Settings → Remote boxes first.');
    return this.deps.cloud({ profile: configuration.profile, region: region || configuration.region, onDemandWhenNoSpot: configuration.whenSpotHasNoCapacity === 'on-demand' });
  }
  /** This installation's id, made on first use; every box it makes is tagged with it. */
  installationId() {
    const saved = this.deps.storage.get(STORAGE.configuration, 'installation')?.value;
    if (typeof saved === 'string') return saved;
    const made = randomUUID();
    this.deps.storage.put(STORAGE.configuration, 'installation', made);
    return made;
  }
  /** The box's own profile and region; boxes from before profiles were kept use the configured one. */
  private boxCloud(record: BoxRecord) {
    const profile = record.profile ?? this.configuration().profile;
    if (!profile) throw new Error('Name the profile boxes use in Settings → Remote boxes first.');
    return this.deps.cloud({ profile, region: record.region, onDemandWhenNoSpot: this.configuration().whenSpotHasNoCapacity === 'on-demand' });
  }
  /** Whether the box's profile still reaches the account it was made in; true for a box whose account is not known yet. */
  private async sameAccount(record: BoxRecord, cloud: BoxCloud, seen = new Map<string, string>()) {
    if (!record.account) return true;
    const key = `${record.profile ?? ''}`;
    if (!seen.has(key)) seen.set(key, (await cloud.machines.identity()).account);
    return seen.get(key) === record.account;
  }
  private placed(id: string) {
    const placement = this.get(id)?.placement;
    if (!placement) throw new Error('The box has no machine yet.');
    return placement;
  }
  private required(id: string) {
    const record = this.get(id);
    if (!record) throw new Error('No such box.');
    return record;
  }
  private save(record: BoxRecord) {
    const previous = this.get(record.id);
    const saved = { ...record, updatedAt: this.isoNow(), ...(previous?.state !== record.state ? { stateSince: this.isoNow() } : {}) };
    // The cost record follows the machine and the disk: a stretch opens and closes with its running, a step with each disk size.
    saved.cost = nextCost(record.cost, this.costState(saved), saved.updatedAt, () => this.machinePrice(saved));
    // Running since the first connect after a start; a stopped, interrupted or gone box runs no more.
    if (saved.state === 'connected' && !saved.runningSince) saved.runningSince = this.isoNow();
    if (saved.state === 'stopped' || saved.state === 'interrupted' || saved.state === 'gone') delete saved.runningSince;
    if (saved.itemId !== 'none') delete saved.deletedAgent;
    this.deps.storage.put(STORAGE.boxes, record.id, json(saved));
    this.deps.changed?.();
    return saved;
  }
  private now() { return this.deps.now?.() ?? Date.now(); }
  private isoNow() { return new Date(this.now()).toISOString(); }
}
