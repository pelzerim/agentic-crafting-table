import { randomBytes, timingSafeEqual } from 'node:crypto';
import * as z from 'zod/v4';
import type { CommandGuard, WorkspaceState } from '../core/control.ts';
import type { PluginStorage } from '../plugin-sdk/host.ts';
import { isArchived } from '../../src/graph/archive.ts';
import { findById } from '../../src/graph/lookup.ts';

/** Fields of an agent item that say where it runs; only the person sets them, through the window (BOX-RUNTIME-02). */
export const PERSON_ONLY_AGENT_FIELDS = ['runsOn', 'boxSetupFor'] as const;
/** Storage of the host's record of where the person placed agent items. */
export const BOX_PLACEMENTS_STORAGE = 'host.box-placements';
const placementSchema = z.object({ boxId: z.string().uuid(), setupFor: z.string().min(1).max(200).optional() }).strict();
export type BoxPlacement = z.infer<typeof placementSchema>;

const agentData = (state: WorkspaceState, nodeId: string) => {
  const node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId);
  return resource?.pluginId === 'agent.session' ? { node: node!, data: resource.data } : undefined;
};
const field = (data: Record<string, unknown>, name: string) => typeof data[name] === 'string' ? data[name] as string : undefined;

/** Refuses any command of an agent, a provider or the system that adds, changes or removes where an agent item runs: on a
 * new item, through an update, a data patch, an import or a replay alike. The person's own commands pass here; a launch
 * still needs the person's placement (`BoxPlacements.check`). */
export const personOnlyAgentFields: CommandGuard = (before, after, actor) => {
  if (actor.kind === 'user') return undefined;
  for (const resource of after.resources) {
    if (resource.pluginId !== 'agent.session') continue;
    const previous = findById(before.resources, resource.id);
    if (PERSON_ONLY_AGENT_FIELDS.some(name => field(resource.data, name) !== (previous ? field(previous.data, name) : undefined)))
      return 'Only the person chooses where an agent runs; an agent cannot set or change it.';
  }
  return undefined;
};

/**
 * Where the person placed agent items on boxes. A launch on a box
 * needs a placement that matches the item's `runsOn`, so a value that reached the graph any other way never launches
 * with prompts off. One agent item runs on a box; the box's setup agent belongs to that item.
 */
export class BoxPlacements {
  private storage: PluginStorage;
  constructor(storage: PluginStorage) { this.storage = storage; }
  placement(nodeId: string): BoxPlacement | undefined {
    const parsed = placementSchema.safeParse(this.storage.get('placements', nodeId)?.value);
    return parsed.success ? parsed.data : undefined;
  }
  /** Records the person's choice that `nodeId` runs on `boxId`, refusing a second agent item on the box. */
  place(state: WorkspaceState, nodeId: string, boxId: string, setupFor?: string) {
    this.refuseSecondAgent(state, nodeId, boxId, setupFor);
    this.storage.put('placements', nodeId, { boxId, ...(setupFor ? { setupFor } : {}) });
  }
  /** Throws unless the item's `runsOn` (and `boxSetupFor`) are the person's placement and no other agent item runs there. */
  check(state: WorkspaceState, nodeId: string, data: Record<string, unknown>) {
    const boxId = field(data, 'runsOn'), placed = this.placement(nodeId);
    if (!boxId) return;
    if (!placed || placed.boxId !== boxId || placed.setupFor !== field(data, 'boxSetupFor'))
      throw new Error('This agent\'s box was not chosen by the person; it does not start there. Start it on the box from the window.');
    this.refuseSecondAgent(state, nodeId, boxId, placed.setupFor);
  }
  /** The agent item whose grants a session of `nodeId` on `supervisorId` gets: the item itself, or for a setup agent the
   * item it sets the box up for; undefined when the item is not the person's placement on that box. */
  secretsOwner(state: WorkspaceState, nodeId: string, supervisorId: string) {
    const agent = agentData(state, nodeId), placed = this.placement(nodeId);
    if (!agent || !placed || placed.boxId !== supervisorId || field(agent.data, 'runsOn') !== supervisorId || placed.setupFor !== field(agent.data, 'boxSetupFor')) return undefined;
    return placed.setupFor ?? nodeId;
  }
  /** The box an agent item runs on as the person placed it, or undefined: what the box tools act on (BOX-MCP-01). */
  boxOf(state: WorkspaceState, nodeId: string) {
    const boxId = field(agentData(state, nodeId)?.data ?? {}, 'runsOn');
    return boxId && this.secretsOwner(state, nodeId, boxId) ? boxId : undefined;
  }
  private refuseSecondAgent(state: WorkspaceState, nodeId: string, boxId: string, setupFor?: string) {
    const owner = setupFor ?? nodeId;
    const other = state.nodes.find(node => {
      if (node.id === nodeId || isArchived(node, state.nodes)) return false;
      // Only an item the person placed there counts; one that only names the box can never launch there.
      const data = agentData(state, node.id)?.data;
      if (!data || field(data, 'runsOn') !== boxId || this.placement(node.id)?.boxId !== boxId) return false;
      // The box's own item and its setup agent belong together.
      return node.id !== owner && field(data, 'boxSetupFor') !== owner;
    });
    if (other) throw new Error(`This box already runs the agent “${other.title}”; one agent runs on a box.`);
  }
}

/** The package that runs boxes; the host services about secrets and placements are given to it alone. */
export const BOXES_PACKAGE = 'box';
export function boxOnlyServices<T extends object>(pluginId: string, services: T): T | Record<string, never> { return pluginId === BOXES_PACKAGE ? services : {}; }

/** The service credentials of box agents' tool bridges (BOX-MCP-04): each names the box and the item it acts for, and a
 * request made with one is held to the box allowlist. They live in memory only and end with the bridge. */
export class BoxCallerTokens {
  private callers = new Map<string, { boxId: string; nodeId: string }>();
  issue(boxId: string, nodeId: string) {
    const token = randomBytes(32).toString('hex');
    this.callers.set(token, { boxId, nodeId });
    return token;
  }
  revoke(token: string) { this.callers.delete(token); }
  revokeBox(boxId: string) { for (const [token, caller] of this.callers) if (caller.boxId === boxId) this.callers.delete(token); }
  find(token: unknown) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return undefined;
    for (const [known, caller] of this.callers) if (timingSafeEqual(Buffer.from(known), Buffer.from(token))) return caller;
    return undefined;
  }
}
