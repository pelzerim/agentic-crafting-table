import { BOX_SIZES } from '../../../../packages/remote-boxes/sizes.ts';
import type { BoxRecord } from './boxes.ts';

/** What the window reads of a box record. */
import type { CostEstimate } from '../../../../packages/remote-boxes/cost.ts';
import type { CloudLook } from './clouds.ts';

export type BoxView = Pick<BoxRecord, 'id' | 'itemId' | 'state' | 'size' | 'market' | 'diskGb' | 'idleMinutes'> & Partial<Pick<BoxRecord,
  'step' | 'error' | 'installLines' | 'roundTrip' | 'interruptedAt' | 'operation' | 'failed' | 'transfer' | 'setup' | 'agent' | 'signInExpired' | 'stateSince' | 'region' | 'createdAt' | 'pendingBundle' | 'advanceError' | 'lastFailure' | 'tools' | 'fellBackFromSpot' | 'readFailure' | 'boxSetupAgent' | 'stoppedReminderKeptAt'>> & {
  /** Whether a box setup agent's item (the one on the box or the one fixing it here) is off the map now; absent when it has none
   * or their items are gone. */
  boxSetupAgentHidden?: boolean;
  /** What the box costs, as estimated when it was read (BOX-COST-05). */
  costEstimate?: CostEstimate;
  /** The reminder of a box stopped for long, when it is due (BOX-COST-06). */
  stoppedReminder?: { days: number; text: string } };

const time = (iso: string | undefined, timeZone?: string) => iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }) : '';
const OPERATION_LINES: Record<string, string> = { start: 'Starting the box', stop: 'Stopping the box', grow: 'Growing the disk', market: 'Moving to a new machine', replace: 'Moving to a new machine',
  connect: 'Connecting to the box', restart: 'Restarting the box supervisor', terminate: 'Terminating the box', setup: 'Setting up the box' };

/** A provider's or a box's error as a plain sentence for the card; the text itself is shown only in Settings. */
const FAILURES: [RegExp, string][] = [
  [/capacity/i, 'the provider has no capacity for it now'], [/not authori[sz]ed|AccessDenied|UnauthorizedOperation|permission/i, 'the profile may not do this; see Settings → Remote boxes'],
  [/not connected/i, 'the box is not connected'], [/timed out|did not connect|did not finish in time/i, 'the box did not answer in time'],
  [/another installation/i, 'the box belongs to another installation'], [/reviewed it|review it again|changed since/i, 'the transfer list changed; review it again'],
  [/another account/i, 'the profile now reaches another account'], [/spot request/i, 'the provider is still stopping it; try again later'],
];
export function plainFailure(error: string) { return FAILURES.find(([pattern]) => pattern.test(error))?.[1]; }

/** How the box's clouds are drawn at its own agent's card (BOX-MAP-06), or undefined for none: a box that is gone, or another
 * item than the box's agent (its setup agent on the box among them). */
export function boxCloudLook(box: BoxView | undefined, itemId: string): CloudLook | undefined {
  if (!box || box.state === 'gone' || box.itemId !== itemId) return undefined;
  return box.state === 'stopped' ? 'stopped' : box.state === 'interrupted' ? 'interrupted' : 'running';
}

/** The one line a box puts on its agent's card (BOX-MAP-03), or undefined when the agent's own line stands: a connected
 * box whose agent has started. */
export function boxCardLine(box: BoxView, timeZone?: string): string | undefined {
  const fixed = box.boxSetupAgent?.result === 'fixed' && box.boxSetupAgent.said && box.agent && !box.agent.launchedAt ? ` · setup agent: ${box.boxSetupAgent.said}` : '';
  const shown = boxStateLine(box, timeZone), state = shown && `${shown}${fixed}`;
  const line = state && box.fellBackFromSpot && box.market === 'on-demand' && box.state !== 'gone' ? `${state} · spot had no capacity, it runs on demand` : state;
  // The provider could not be read: the last known state stays, with when it was last seen.
  if (!box.readFailure || box.state === 'gone') return line;
  const seen = `last seen ${time(box.readFailure.lastSeenAt ?? box.readFailure.since, timeZone)}`;
  return line ? `${line} · ${seen}` : `Box ${seen}`;
}
/** Why the provider could not be read for the box, for its row in Settings. */
export function boxReadText(box: BoxView) { return box.readFailure ? `could not be read: ${box.readFailure.reason}` : undefined; }
/** Spot had no capacity for the box, so it runs on demand: the sentence Settings shows in its row. */
export function fellBackText(box: BoxView, timeZone?: string) {
  return box.fellBackFromSpot && box.market === 'on-demand' ? `Spot had no capacity at ${time(box.fellBackFromSpot.at, timeZone)}, so it runs on demand at the on-demand price` : undefined;
}
function boxStateLine(box: BoxView, timeZone?: string): string | undefined {
  if (box.state === 'gone') return 'Box gone';
  if (box.signInExpired) return 'Sign-in expired on the box';
  if (box.operation && box.state !== 'creating' && box.state !== 'installing')
    return box.operation.kind === 'resize' ? box.market === 'spot' ? 'Moving to a new machine' : 'Changing size' : OPERATION_LINES[box.operation.kind] ?? 'Working on the box';
  if (!box.operation && box.failed && box.error && fixing(box)) return `A setup agent is fixing: ${box.error.split('\n')[0].slice(0, 160)}`;
  if (box.state === 'creating') return `Creating the box${box.step ? ` · ${box.step}` : ''}`;
  if (box.state === 'installing') return `Installing${box.installLines?.length ? ` · ${box.installLines.at(-1)}` : ''}`;
  if (box.failed && box.error) { const plain = plainFailure(box.error); return `Box ${box.failed.kind} failed${plain ? `: ${plain}` : '; see Settings → Remote boxes'}`; }
  if (box.state === 'interrupted') return `Interrupted by the provider at ${time(box.interruptedAt, timeZone)}`;
  if (box.state === 'stopped') return `Box stopped${box.stateSince ? ` since ${time(box.stateSince, timeZone)}` : ''} · Start box in its view`;
  if (box.state === 'not connected') return 'Box not connected';
  if (box.agent?.launchedAt && box.agent.silent) return 'Claude on the box has not started';
  if (box.agent && !box.agent.launchedAt) {
    if ((box.agent.failedLaunches ?? 0) >= 3) return 'The agent did not start on the box';
    if (box.setup?.result === 'stopped') return 'Box setup stopped';
    return 'Setting up the box';
  }
  return undefined;
}

/** The box setup agent works on the box's last failure (BOX-SETUP-AGENT-08). */
const fixing = (box: BoxView) => Boolean(box.boxSetupAgent && !box.boxSetupAgent.result && box.boxSetupAgent.handedFailure === box.lastFailure?.count);
/** What the box setup agent does or did, for the waiting agent's view and the box's row in Settings. */
export function setupAgentLine(box: BoxView) {
  const agent = box.boxSetupAgent;
  if (!agent) return undefined;
  if (!agent.result) return `A setup agent is fixing: ${(fixing(box) && box.error ? box.error : agent.failure.error).split('\n')[0].slice(0, 160)}`;
  if (agent.result === 'fixed') return `The setup agent fixed it${agent.said ? `: ${agent.said}` : ''}`;
  return `The setup agent tried: ${agent.said ?? agent.reason ?? 'it said nothing'}`;
}
/** Show box setup agent while one of its setup agents' items is off the map, Hide once shown; nothing without one. One control
 * covers the setup agent on the box and the one fixing it here. */
export function setupAgentControl(box: BoxView): { operation: 'show-setup-agent' | 'hide-setup-agent'; label: string } | undefined {
  if (box.boxSetupAgentHidden === undefined) return undefined;
  return box.boxSetupAgentHidden ? { operation: 'show-setup-agent', label: 'Show box setup agent' } : { operation: 'hide-setup-agent', label: 'Hide box setup agent' };
}

/** The line in an opened box agent that says where it runs, and the round trip (BOX-LINK-05). */
export function boxDetailLine(box: BoxView, data?: Record<string, unknown>) {
  const size = BOX_SIZES[box.size];
  const reach = box.state === 'connected' ? box.roundTrip ? `${Math.round(box.roundTrip.median)} ms round trip` : 'connected' : box.state;
  return `Runs on a box · ${box.size}, ${size.cpus} vCPU ${size.memoryGb} GB · ${box.market === 'spot' ? 'spot' : 'on demand'} · ${box.diskGb} GB · ${reach}${box.tools ? ' · the agent\'s tools are not reachable; the app tries again' : ''}${data?.boxFork ? ' · a fork of this conversation runs there in the background' : ''}${box.fellBackFromSpot && box.market === 'on-demand' ? ' · spot had no capacity, so it runs on demand at the on-demand price' : ''}`;
}

/** The map's agents on a box, by node id, with their item data: one pass over the resources, and the nodes are read only
 * when some resource runs on a box, so a map without boxes pays one scan of its resources and nothing more. */
export function boxAgentData(nodes: readonly { id: string; resourceId?: string }[], resources: readonly { id: string; data: Record<string, unknown> }[]) {
  const onBox = new Map<string, Record<string, unknown>>();
  for (const resource of resources) if (typeof resource.data?.runsOn === 'string') onBox.set(resource.id, resource.data);
  const agents = new Map<string, Record<string, unknown>>();
  if (!onBox.size) return agents;
  for (const node of nodes) { const data = node.resourceId ? onBox.get(node.resourceId) : undefined; if (data) agents.set(node.id, data); }
  return agents;
}

/** The box an agent item runs on, by its `runsOn`. */
export function boxOfItem(data: Record<string, unknown> | undefined, boxes: readonly BoxView[]) {
  const id = typeof data?.runsOn === 'string' ? data.runsOn : undefined;
  return id ? boxes.find(box => box.id === id) : undefined;
}

export interface BoxMenuEntry { id: 'start' | 'stop' | 'resize…' | 'grow…' | 'idle…' | 'terminate…'; label: string; disabled?: boolean; irreversible?: boolean }
/** What Terminate box… says before the person confirms: exactly what is deleted, and what is not. */
export const TERMINATE_MESSAGE = 'The box\'s machine and its disk are deleted, with everything on the disk: the clone of the repository, work not pushed, the agent\'s conversation there and the box\'s copies of its secrets. This cannot be undone. Nothing on this computer is deleted, and the item stays on the map.';
/** The box entries of its agent's session menu, all the person's. One operation runs at a time; terminate goes ahead. */
export function boxMenuEntries(box: BoxView): BoxMenuEntry[] {
  if (box.state === 'gone') return [];
  const busy = Boolean(box.operation), connected = box.state === 'connected';
  const stopped = box.state === 'stopped' || box.state === 'interrupted';
  return [
    stopped ? { id: 'start', label: 'Start box', disabled: busy } : { id: 'stop', label: 'Stop box', disabled: busy || box.state === 'creating' || box.state === 'installing' },
    { id: 'resize…', label: 'Change size…', disabled: busy },
    { id: 'grow…', label: 'Grow disk…', disabled: busy },
    { id: 'idle…', label: 'Idle time…', disabled: busy || !connected },
    { id: 'terminate…', label: 'Terminate box…', irreversible: true },
  ].map(entry => (entry.disabled ? entry : { id: entry.id, label: entry.label, ...(entry.irreversible ? { irreversible: true } : {}) }) as BoxMenuEntry);
}

/** Whether the box's health may be hidden above its agent's terminal: a met setup's doctor lines behind a launched agent. They
 * are hidden by default and shown from the Session menu; everything that needs the person stays without it. */
export function boxHealthToggle(box: BoxView) {
  return Boolean(box.agent?.launchedAt && box.setup?.result === 'met' && box.setup.doctor?.length);
}
/** The doctor's lines as one line, once the agent runs and they need no room of their own. */
export function doctorSummary(lines: readonly string[], result: 'met' | 'stopped' | string | undefined) {
  return `${result === 'met' ? 'Box set up' : 'Box setup stopped'} · ${lines.filter(line => /^ok\b/.test(line)).length} of ${lines.length} ok`;
}
