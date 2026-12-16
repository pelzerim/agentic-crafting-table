import type { CommandGuard, WorkspaceState } from './control.ts';
import type { ResourcePluginRegistry } from '../../src/resource-plugins/registry.ts';

/**
 * What a caller that comes through a box's tool endpoint may do on this computer (BOX-MCP-04). The box is treated as
 * hostile: the service allows only what is listed here, each for the item the person placed on that box, and refuses
 * everything else. A tool or operation added later is refused until it is listed; a test fails while it is neither.
 */
export interface BoxCaller { boxId: string; nodeId: string }

/** The table's MCP tools, as a box agent's bridge registers them. */
export const BOX_CALLER_TOOLS = {
  allowed: ['workspace_read', 'workspace_apply', 'workspace_run', 'goal_set', 'goal_status', 'goal_stop', 'secrets_list', 'secrets_request', 'needs_me_raise', 'needs_me_withdraw', 'background_wait', 'box_status', 'box_resize', 'box_disk_grow', 'box_idle_set'],
  denied: ['workspace_diagnostics', 'workspace_recordings', 'workspace_delete_recording', 'workspace_settings', 'workspace_connections', 'workspace_sync_connections', 'workspace_plugins',
    'workspace_creation_options', 'workspace_sessions', 'workspace_skills', 'workspace_run_skill', 'workspace_runtime_sessions', 'workspace_manage_session', 'workspace_stop_session',
    'workspace_create_item', 'workspace_subagents', 'workspace_move_subagent_to_map', 'workspace_report_review_fixes', 'workspace_report_validation', 'workspace_report_investigation', 'box_setup_status', 'box_setup_retry', 'box_setup_use_subnets'],
} as const;

/** Runtime operations: an allowed one lists the `arguments.operation` values it takes, or `any`. */
export const BOX_CALLER_ACTIONS = {
  allowed: {
    'agent.goal': ['set', 'status', 'stop'], 'agent.secrets': ['list', 'request'], 'box.boxes': ['own-status', 'own-resize', 'own-grow', 'own-idle'],
    'agent.context': 'any', 'agent.context.ack': 'any', 'agent.wait': 'any',
  } as Readonly<Record<string, readonly string[] | 'any'>>,
  denied: ['checkly-oncall.show', 'checkly-oncall.investigation', 'agent.start', 'agent.resume', 'agent.reply', 'agent.context.inject', 'agent.title', 'agent.messages', 'agent.hurry', 'agent.subagents', 'agent.subagents.own', 'secrets', 'terminal.start', 'terminal.startup', 'terminal.input', 'session.read', 'skill.run',
    'pr.comments', 'pr.review.options', 'pr.review.status', 'review.result', 'review.retry', 'review.findings', 'pr.review.codex', 'pr.review.claude', 'pr.review.workflow', 'review.loop',
    'pr.architecture', 'resource.read', 'resource.actions', 'resource.action', 'resource.content', 'resource.context', 'resource.viewed', 'resource.opened', 'plot', 'map.undo', 'map.tidy',
    'video.notes', 'rollout.validation', 'github.rollout.autoDeploy', 'linear.ticket.pulls', 'notion.page.comments', 'github.issue.pulls'],
} as const;

/** The service methods a box caller's bridge reaches at all; every other method is refused. */
export const BOX_CALLER_METHODS = ['hello', 'plugins.loaded', 'read', 'apply', 'runtime.run'] as const;
/** The fields of its own item a box agent may report, as agents report their status. */
const STATUS_FIELDS = new Set(['type', 'id', 'summary', 'activity', 'attention', 'attentionNote', 'attentionOutcome', 'lastLine']);
/** The fields of an item a box agent adds from a URL, and of each of its links. */
/** The item types a box agent may add from a URL, each reviewed for what its reading of a URL does with the person's
 * accounts; a type outside this set is refused whatever its definition says. A Slack message is not one: its title is
 * the start of the message text. */
export const BOX_URL_TYPES: ReadonlySet<string> = new Set(['github.issue', 'github.pull-request', 'github.rollout', 'linear.ticket', 'notion.page', 'web.link']);
/** How many items a box agent adds in one request and in all (each a provider read with the person's accounts). */
export const BOX_ITEMS_PER_REQUEST = 10, BOX_ITEMS_IN_ALL = 50;
const URL_ITEM_FIELDS = new Set(['type', 'id', 'resourceId', 'pluginId', 'data', 'links']), URL_ITEM_LINK_FIELDS = new Set(['otherId', 'kind', 'newItemIs']);

const refusal = (what: string) => new Error(`An agent on a box may not ${what}: it reaches only its own item and its own box.`);
const notOwn = () => new Error('An agent on a box acts only on its own item.');

/** An item a box agent adds: one of the reviewed types created from a URL (`BOX_URL_TYPES`), its data only `{ url }`, read by that type as the person's own
 * URL would be, linked only to the agent's own item as a reference, and marked with the box it came from. */
function urlItemFromBox(caller: BoxCaller, command: Record<string, unknown>, registry: Pick<ResourcePluginRegistry, 'get' | 'matchUrl'>) {
  const refused = () => refusal('add an item other than one from a URL, with data { url } and linked to its own item as a reference');
  const creation = registry.get(String(command.pluginId))?.creation, data = command.data as Record<string, unknown> | undefined, links = command.links;
  if (!BOX_URL_TYPES.has(String(command.pluginId)) || creation?.mode !== 'url' || creation.action !== 'resource.attach' || Object.keys(command).some(key => !URL_ITEM_FIELDS.has(key))) throw refused();
  if (!data || Object.keys(data).length !== 1 || typeof data.url !== 'string') throw refused();
  if (!Array.isArray(links) || !links.length) throw refused();
  for (const entry of links as Record<string, unknown>[]) {
    if (entry.otherId !== caller.nodeId) throw notOwn();
    if (entry.kind !== 'reference' || Object.keys(entry).some(key => !URL_ITEM_LINK_FIELDS.has(key))) throw refused();
  }
  const match = registry.matchUrl(data.url).find(candidate => candidate.pluginId === command.pluginId);
  if (!match) throw new Error(`An agent on a box adds this URL only as the type it matches: it does not match ${String(command.pluginId).slice(0, 60)}.`);
  return { ...command, title: match.title, data: match.data, fromBox: caller.boxId };
}

/** Whether a box agent created the resource and every link of its items carries a box's mark: what only a box added and
 * the person has not linked. Such an item starts nothing on this computer by itself (no automatic review, no generated
 * title). A resource the person had before is never held, whoever links it. */
export function addedByBoxOnly(state: Pick<WorkspaceState, 'nodes' | 'links' | 'resources'>, resourceId: string) {
  if (!state.resources.find(resource => resource.id === resourceId)?.addedFromBox) return false;
  const nodes = new Set(state.nodes.filter(node => node.resourceId === resourceId).map(node => node.id));
  const links = state.links.filter(link => nodes.has(link.sourceId) || nodes.has(link.targetId));
  return links.length > 0 && links.every(link => link.addedFromBox);
}

/** How many items the agent item has added from that box: the items at the other end of its links carrying the box. */
function boxItemsAdded(state: Pick<WorkspaceState, 'links'>, boxId: string, nodeId: string) {
  return new Set(state.links.filter(link => link.addedFromBox === boxId && (link.sourceId === nodeId || link.targetId === nodeId))
    .map(link => link.sourceId === nodeId ? link.targetId : link.sourceId)).size;
}
const boxItemsRefusal = (added: number) => `An agent on a box adds at most ${BOX_ITEMS_IN_ALL} items to the map; it has added ${added}. Ask the person to add more.`;
/** The same cap inside the commit, so requests checked side by side cannot pass it together. */
export const boxItemsCap: CommandGuard = (before, after, actor) => {
  if (actor.kind !== 'agent') return undefined;
  const boxes = new Set(after.links.filter(link => link.addedFromBox && (link.sourceId === actor.id || link.targetId === actor.id)).map(link => link.addedFromBox!));
  for (const boxId of boxes) {
    const now = boxItemsAdded(after, boxId, actor.id);
    if (now > BOX_ITEMS_IN_ALL && now > boxItemsAdded(before, boxId, actor.id)) return boxItemsRefusal(boxItemsAdded(before, boxId, actor.id));
  }
  return undefined;
};

/** The map as a box caller sees it: the named nodes, their resources and the links between them; no other item, no
 * to-do and no view. A node in `brief` stands on a resource the person had before: it and its resource are given by id,
 * type and title only. */
export function boxCallerState(state: WorkspaceState, nodeIds: ReadonlySet<string>, brief: ReadonlySet<string> = new Set()) {
  const nodes = state.nodes.filter(node => nodeIds.has(node.id)), resourceIds = new Set(nodes.map(node => node.resourceId));
  const briefResources = new Set(nodes.filter(node => brief.has(node.id)).map(node => node.resourceId));
  return { version: state.version, revision: state.revision,
    nodes: nodes.map(node => brief.has(node.id) ? { id: node.id, title: node.title, ...(node.resourceId ? { resourceId: node.resourceId } : {}) } : node),
    resources: state.resources.filter(resource => resourceIds.has(resource.id)).map(resource => briefResources.has(resource.id) ? { id: resource.id, pluginId: resource.pluginId, title: resource.title } : resource),
    links: state.links.filter(link => nodeIds.has(link.sourceId) && nodeIds.has(link.targetId)), todos: [], view: {} };
}

/** Checks one request of a box caller. It answers `result` when the service answers it here (a read of the caller's own
 * item), or `args` to run with (the actor set to the item); anything not allowed throws with the reason. */
export function boxCallerRequest(caller: BoxCaller, method: string, args: Record<string, unknown> | undefined, state: WorkspaceState,
  boxOf: (state: WorkspaceState, nodeId: string) => string | undefined, registry: Pick<ResourcePluginRegistry, 'get' | 'matchUrl'>): { args?: Record<string, unknown>; result?: unknown } {
  if (!(BOX_CALLER_METHODS as readonly string[]).includes(method)) throw refusal(`call ${method.slice(0, 60)}`);
  const input = args ?? {};
  if (method === 'hello' || method === 'plugins.loaded') return { args: input };
  if (boxOf(state, caller.nodeId) !== caller.boxId) throw new Error('This item is no longer placed on this box; its tools are closed.');
  switch (method) {
    case 'read': return { result: { state: boxCallerState(state, new Set([caller.nodeId])) } };
    case 'apply': {
      const commands = Array.isArray(input.commands) ? input.commands as Record<string, unknown>[] : [];
      if (!commands.length) throw refusal('apply that');
      const adding = commands.filter(command => command.type === 'item.add').length;
      if (adding > BOX_ITEMS_PER_REQUEST) throw new Error(`An agent on a box adds at most ${BOX_ITEMS_PER_REQUEST} items in one request.`);
      const added = adding ? boxItemsAdded(state, caller.boxId, caller.nodeId) : 0;
      if (added + adding > BOX_ITEMS_IN_ALL) throw new Error(boxItemsRefusal(added));
      const checked = commands.map(command => {
        if (command.type === 'item.add') return urlItemFromBox(caller, command, registry);
        if (command.id !== caller.nodeId) throw notOwn();
        if (command.type === 'attention.set') return command;
        if (command.type !== 'node.update' || Object.keys(command).some(key => !STATUS_FIELDS.has(key))) throw refusal(`change items (${String(command.type).slice(0, 40)}) beyond the status of its own item`);
        return command;
      });
      return { args: { ...input, commands: checked, actor: { kind: 'agent', id: caller.nodeId } } };
    }
    case 'runtime.run': {
      if (input.caller !== undefined) throw new Error('An agent on a box never acts as the window.');
      const action = String(input.action ?? ''), operations = BOX_CALLER_ACTIONS.allowed[action], argumentsOf = (input.arguments ?? {}) as Record<string, unknown>;
      if (!operations || (operations !== 'any' && !operations.includes(String(argumentsOf.operation)))) throw refusal(`run ${action.slice(0, 60)}${argumentsOf.operation ? ` ${String(argumentsOf.operation).slice(0, 40)}` : ''}`);
      if (input.nodeId !== caller.nodeId || (argumentsOf.agentNodeId !== undefined && argumentsOf.agentNodeId !== caller.nodeId)) throw notOwn();
      return { args: input };
    }
  }
  throw refusal(`call ${method}`);
}
