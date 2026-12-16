import { canonical, SCENE_FIELDS } from './control.ts';
import type { CommandEnvelope, WorkspaceCommand, WorkspaceState } from './control.ts';
import type { ResourcePluginRegistry } from '../../src/resource-plugins/registry.ts';
import { todoList } from '../../src/graph/todos.ts';
import { agentRequestSource, attentionTierOf } from '../../src/graph/attention.ts';
import { shownFor } from '../../src/graph/archive.ts';
import { mapBadges } from '../../src/graph/badges.ts';
import type { AttentionReason } from '../../src/graph/attention.ts';

type Resource = WorkspaceState['resources'][number];
type Node = WorkspaceState['nodes'][number];
/** What a rule may look at: the workspace the command would apply to, who sends it, and the item types (an item's provider
 * identity and generated title field); without them every item of the same type counts as possibly the same item, and
 * every edit as renaming the item. */
export interface RevisionContext { state: WorkspaceState; actor: CommandEnvelope['actor']; registry?: Pick<ResourcePluginRegistry, 'identity' | 'resolve'> }
type CommandOf<T extends WorkspaceCommand['type']> = Extract<WorkspaceCommand, { type: T }>;
/** What a command acts on, read from the workspace it is applied to: the ids of nodes, resources, links and to-dos
 * (`subjects`); nodes it reaches without placing them, where only a change other than where they stand counts (`around`);
 * whether it leaves titles as they are, so a subject that was only renamed does not count (`keepsTitles`);
 * whether it acts on every item's place (`map`), the order of the to-do list or the view; nodes whose session status it
 * writes (`status`); and sessions it stops, which must not have started working or asking since (`stops`). */
export interface ActedOn { subjects: readonly string[]; around?: readonly string[]; keepsTitles?: true; map?: true; todoOrder?: true; view?: true; status?: readonly string[]; stops?: readonly string[] }
/** `why` reads after "it": the reason a revision is needed, or for a free command why none is. A conditional rule
 * is free while `free` holds; `otherwise` is the reason given when it does not. `actsOn` is what a command that needs a
 * revision acts on beyond the ids it names; a stale revision is accepted only when none of that changed since. */
export type RevisionRule<C extends WorkspaceCommand = WorkspaceCommand> =
  | { free: true; why: string }
  | { free: false; why: string; actsOn?: (command: C, context: RevisionContext) => ActedOn }
  | { free: (command: C, context: RevisionContext) => boolean; why: string; otherwise: string; actsOn?: (command: C, context: RevisionContext) => ActedOn };

const ownNode = (id: string, { actor }: RevisionContext) => actor.kind === 'agent' && actor.id === id;
/** Fields an agent reports about its own session. Title, colour, working directory and indicators belong to the user or the host. */
const STATUS_FIELDS: ReadonlySet<string> = new Set(['type', 'id', 'summary', 'activity', 'attention', 'attentionNote', 'attentionOutcome']);
const positions = 'overwrites positions the user may be changing';
const named = (command: WorkspaceCommand) => [...namedIds(command)];
/** What the reducer reaches past the ids a command names, read from the workspace it is applied to. Each is a superset
 * of what the reducer follows, so the two cannot drift apart by one of them following a link the other does not. */
const reach = {
  /** A project's items: archiving, sending below, surfacing, restoring, deleting or merging a project reaches each of them. */
  members: (ids: readonly string[], state: WorkspaceState) => state.nodes.filter(node => node.projectId && ids.includes(node.projectId)).map(node => node.id),
  /** The links touching the items and the items at their other ends: a to-do brings its attached items when it is sent,
   * and deleting removes the links (control.ts `sendBlock`, `node.delete`). */
  linked: (ids: readonly string[], state: WorkspaceState) => state.links.filter(link => ids.includes(link.sourceId) || ids.includes(link.targetId)).flatMap(link => [link.id, link.sourceId, link.targetId]),
  /** The badge notes drawn on the items and the links that make them badges, picked by `mapBadges` as the reducer
   * picks what travels with a moved or sent-below item (control.ts `moveItems`, `sendBelowDraft`). */
  badges: (ids: readonly string[], state: WorkspaceState) => {
    const onItems = mapBadges(state.nodes, state.resources, state.links).onItems;
    const notes = new Set(ids.flatMap(id => (onItems.get(id) ?? []).map(badge => badge.noteId)));
    const links = state.links.filter(link => ids.includes(link.sourceId) && notes.has(link.targetId) || ids.includes(link.targetId) && notes.has(link.sourceId));
    return { links: links.map(link => link.id), notes: [...notes] };
  },
  /** The other nodes showing the item. */
  aliases: (id: string, state: WorkspaceState) => {
    const resourceId = state.nodes.find(node => node.id === id)?.resourceId;
    return resourceId ? state.nodes.filter(node => node.id !== id && node.resourceId === resourceId).map(node => node.id) : [];
  },
  /** The items a provider reading or a rebind can merge into: another item with the provider identity the record would
   * get, its resource and the nodes showing it (control.ts `item.resolve`, `item.bind`). */
  merging: (id: string, change: Partial<Resource>, { state, registry }: RevisionContext) => {
    const record = state.resources.find(resource => resource.id === state.nodes.find(node => node.id === id)?.resourceId);
    if (!record) return [];
    const key = registry?.identity({ ...record, ...change });
    const into = state.resources.filter(resource => resource.id !== record.id && (registry ? key !== undefined && registry.identity(resource) === key : resource.pluginId === record.pluginId)).map(resource => resource.id);
    return [...into, ...state.nodes.filter(node => node.resourceId && into.includes(node.resourceId)).map(node => node.id)];
  },
  /** List-only to-dos attached to the items, which deleting or merging rewrites. */
  holding: (ids: readonly string[], state: WorkspaceState) => state.todos.filter(todo => todo.nodeIds.some(id => ids.includes(id))).map(todo => todo.id),
  /** A list-only to-do's attached items, and the ids its placement creates (control.ts `placeChecklist`). */
  placed: (command: { id: string; nodeId?: string }, state: WorkspaceState) => {
    const record = state.todos.find(todo => todo.id === command.id);
    return record && command.nodeId ? [...record.nodeIds, ...[...record.nodeIds.keys()].map(index => `${command.nodeId}:todo:${index}`), `${command.nodeId}:item`, `${command.nodeId}:todo:item`] : [];
  },
};
/** Archiving or deleting stops a session: it acts on whether each one started working or asking since. */
const stopping = (ids: readonly string[]): ActedOn => ({ subjects: ids, stops: ids });
/** Whether the session on a node started working, or raised attention of the Asking me or My turn tier, between two
 * readings: a stale command must not stop it. Going idle, a Finished-tier signal, an acknowledgement or a recap is not a start. */
const started = (before: Node | undefined, after: Node) => {
  const waiting = (reason: AttentionReason) => attentionTierOf[reason] !== 'finished';
  const raised = (after.attentionVersion ?? 0) > (before?.attentionVersion ?? 0);
  const sources = Object.entries(after.attentionSources ?? {}) as [string, AttentionReason][];
  return after.activity === 'working' && before?.activity !== 'working'
    || sources.some(([source, reason]) => waiting(reason) && (raised || before?.attentionSources?.[source] !== reason))
    || !sources.length && after.attention !== 'none' && waiting(after.attention) && (raised || before?.attention !== after.attention);
};
/** The node and the other nodes showing the same item, which share its attention. */
const aliases = (id: string, state: WorkspaceState) => [id, ...reach.aliases(id, state)];
/** An item edit acts on the item (its resource, through the node); the other nodes showing it only when the edit renames
 * them, which it does when it changes the type's generated title field (control.ts `item.update`). */
const item = (command: WorkspaceCommand & { id: string; data?: Record<string, unknown> }, { state, registry }: RevisionContext): ActedOn => {
  const record = state.resources.find(resource => resource.id === state.nodes.find(node => node.id === command.id)?.resourceId);
  const field = record && registry ? (() => { const resolved = registry.resolve(record); return resolved.available ? resolved.plugin.generatedTitle?.field : undefined; })() : undefined;
  const renames = command.type === 'item.update' && record && (registry ? field !== undefined && record.data[field] !== command.data?.[field] : true);
  return renames ? { subjects: [...named(command), ...reach.aliases(command.id, state)] } : { subjects: named(command), keepsTitles: true };
};
/** Items sent below with the badge notes that go below with them. */
const carrying = (ids: readonly string[], state: WorkspaceState, more: readonly string[] = []): ActedOn => {
  const badges = reach.badges(ids, state);
  return { subjects: [...ids, ...more, ...badges.links], around: badges.notes };
};
/** A session's own status report acts on nothing another writer holds: it is last-writer-wins by design. Status written on
 * another node acts on that node's status too, so a stale clear never removes attention raised since. */
const ownReport = <C extends Extract<WorkspaceCommand, { type: 'node.update' | 'attention.set' }>>(free: (command: C, context: RevisionContext) => boolean) =>
  (command: C, context: RevisionContext): ActedOn => free(command, context) ? { subjects: [] }
    : { subjects: named(command), ...writesStatus(command) && !ownNode(command.id, context) ? { status: aliases(command.id, context.state) } : {} };
const writesStatus = (command: WorkspaceCommand) => command.type === 'attention.set' || Object.keys(command).some(key => SESSION_STATUS.has(key) || key === 'attentionSeen');
const ownStatus = (command: CommandOf<'node.update'>, context: RevisionContext) => ownNode(command.id, context) && Object.keys(command).every(key => STATUS_FIELDS.has(key));
/** Its own node, or its own Needs me request on the item that stands for it (NEEDS-ME-AGENT-REQUEST): a source only that agent writes. */
const ownAttention = (command: CommandOf<'attention.set'>, context: RevisionContext) => ownNode(command.id, context)
  || context.actor.kind === 'agent' && command.source === agentRequestSource(context.actor.id) && (command.reason === null || shownFor(context.state.nodes, context.actor.id)?.id === command.id);

/** Whether a command may be applied without the revision its sender last read. Free means it only adds, or carries
 * its own guard, so applying it to the newest workspace cannot undo a change the sender has not seen. Every command
 * type has a row; the reducer still checks the revision of every envelope it is given. */
export const COMMAND_REVISION_RULES: { readonly [T in WorkspaceCommand['type']]: RevisionRule<CommandOf<T>> } = {
  'item.create': { free: true, why: 'adds a new item under a new id; its links are ensured, and an invalid one refuses the item' },
  'item.add': { free: true, why: 'adds a new item under a new id; its links are ensured, and an invalid one refuses the item' },
  'project.create': { free: true, why: 'adds a new project under a new id' },
  'attention.acknowledge': { free: true, why: 'names the attention versions it acknowledges, so a newer alert stays unread' },
  'attention.restore': { free: true, why: 'names the attention versions it puts back into Needs me, so a newer alert is left as it is' },
  'node.todo.label': { free: true, why: 'names the title it was written for and is refused once that title changed' },
  'node.title.generated': { free: true, why: 'names the title it was written for and is refused once that title changed' },
  'link.save': { free: (command, { state }) => !state.links.some(link => link.id === command.link.id),
    why: 'adds a new link; limits, duplicates and cycles are checked against the current map', otherwise: 'replaces a link that already exists' },
  'todo.save': { free: (command, { state }) => !state.todos.some(todo => todo.id === command.todo.id),
    why: 'adds a new to-do to the list', otherwise: 'replaces a to-do that already exists' },
  'node.todo': { free: command => command.enabled, why: 'adds the item to the task list, which changes nothing when it is already there', otherwise: 'takes the item off the task list' },
  'node.attach': { free: (command, { state }) => command.projectId !== null && !state.nodes.find(node => node.id === command.id)?.projectId,
    why: 'gives an item without a project its first one', otherwise: 'moves the item out of the project it is in' },
  'node.update': { free: ownStatus, actsOn: ownReport(ownStatus),
    why: 'reports the calling session\'s own summary, activity and attention', otherwise: 'changes a node other than your own session, or its title, colour, working directory or indicators' },
  'attention.set': { free: ownAttention, actsOn: ownReport(ownAttention),
    why: 'raises or clears one attention source on the calling session\'s own node, or its own Needs me request on the item that stands for it', otherwise: 'changes attention on a node other than your own session' },
  'todo.move': { free: false, why: 'moves, ticks or reopens a to-do whose place you may not have seen', actsOn: command => ({ subjects: named(command), ...command.horizon === 'done' ? {} : { todoOrder: true as const } }) },
  'todo.dismiss': { free: false, why: 'hides or shows a ticket waiting in the inbox' },
  'todo.context': { free: true, why: 'sets one text on a to-do; it never moves, completes or removes anything, and an append keeps what is there' },
  'item.update': { free: false, why: 'replaces the item\'s data, including fields changed since your last read', actsOn: (command, context) => item(command, context) },
  'item.resolve': { free: false, why: 'replaces the item\'s data with a provider reading and may merge it into another item', actsOn: (command, context) => {
    const acted = item(command, context);
    return { ...acted, subjects: [...acted.subjects, ...reach.merging(command.id, { data: command.data }, context)] };
  } },
  'item.bind': { free: false, why: 'rebinds the item\'s provider account and may merge it into another item', actsOn: (command, context) => {
    const acted = item(command, context);
    return { ...acted, subjects: [...acted.subjects, ...reach.merging(command.id, { connectionId: command.connectionId }, context)] };
  } },
  'item.convert': { free: false, why: 'replaces the item\'s type and data', actsOn: (command, context) => ({ ...item(command, context), subjects: [...named(command), ...reach.aliases(command.id, context.state)], status: aliases(command.id, context.state) }) },
  'node.move': { free: false, why: positions },
  'nodes.move': { free: false, why: positions },
  'node.resize': { free: false, why: 'overwrites a size the user may be changing and can move neighbours' },
  'layout.repair': { free: false, why: 'moves every overlapping item on the map', actsOn: () => ({ subjects: [], map: true }) },
  'nodes.send': { free: false, why: 'moves existing items to another project and place', actsOn: (command, { state }) => ({ subjects: [...named(command), ...reach.linked(named(command), state)] }) },
  'todo.send': { free: false, why: 'moves an existing to-do and its items to another project', actsOn: (command, { state }) => ({ subjects: [...named(command), ...reach.linked(named(command), state), ...reach.placed(command, state)] }) },
  'todo.place': { free: false, why: 'moves an existing to-do onto the map or to another place', actsOn: (command, { state }) => ({ subjects: [...named(command), ...reach.linked(named(command), state), ...reach.placed(command, state)] }) },
  'node.archive': { free: false, why: 'takes an item or project off the map and stops its session', actsOn: (command, { state }) => stopping([...named(command), ...reach.members(named(command), state)]) },
  'node.below': { free: false, why: 'takes an item or project off the map', actsOn: (command, { state }) => carrying(named(command), state, reach.members(named(command), state)) },
  'node.surface': { free: false, why: 'returns an item to the map and places it', actsOn: (command, { state }) => ({ subjects: [...named(command), ...reach.members(named(command), state)] }) },
  'node.place': { free: false, why: 'moves an item to a clear spot' },
  'node.hide': { free: false, why: 'takes an item off the map' },
  'node.show': { free: false, why: 'returns a hidden item to the map and places it' },
  'node.restore': { free: false, why: 'returns an archived item to the map and places it', actsOn: (command, { state }) => ({ subjects: [...named(command), ...reach.members(named(command), state)] }) },
  'node.delete': { free: false, why: 'permanently removes an item with its links', actsOn: (command, { state }) => ({ ...stopping([...named(command), ...reach.members(named(command), state)]),
    subjects: [...named(command), ...reach.members(named(command), state), ...state.links.filter(link => link.sourceId === command.id || link.targetId === command.id).map(link => link.id), ...reach.holding(named(command), state)],
    ...state.view.nodeId === command.id ? { view: true as const } : {} }) },
  'node.rework': { free: true, why: 'sets or clears one note saying what is being changed on an item; it never moves, completes or removes anything' },
  'nodes.action': { free: false, why: 'changes every item of a selection made from an earlier read', actsOn: (command, context) => {
    const each = command.ids.map(id => actedOn(command.action === 'add-todo' || command.action === 'remove-todo' ? { type: 'node.todo', id, enabled: command.action === 'add-todo' } : { type: `node.${command.action}`, id } as WorkspaceCommand, context));
    return { subjects: each.flatMap(acted => acted.subjects), around: each.flatMap(acted => acted.around ?? []), stops: each.flatMap(acted => acted.stops ?? []),
      ...each.some(acted => acted.todoOrder) ? { todoOrder: true as const } : {} };
  } },
  'node.complete': { free: false, why: 'sets the done state, which the user may have just changed, and unblocks what it blocks' },
  'node.reopen': { free: false, why: 'clears the done state, which the user may have just changed, and places the item again' },
  'project.merge': { free: false, why: 'moves every item of a project into another and archives it; agents may not apply it at all', actsOn: (command, { state }) => ({ subjects: [...named(command), command.into, ...reach.members(named(command), state), ...reach.holding(named(command), state)] }) },
  'project.mute': { free: false, why: 'is the user\'s display choice; agents may not apply it at all' },
  'link.remove': { free: false, why: 'removes a link' },
  'todos.reorder': { free: false, why: 'orders the list as it was when you read it', actsOn: command => ({ subjects: named(command), todoOrder: true }) },
  'todo.archive': { free: false, why: 'takes a to-do off the list' },
  'todo.restore': { free: false, why: 'returns an archived to-do to the list' },
  'todo.remove': { free: false, why: 'permanently removes a to-do' },
  'view.set': { free: false, why: 'overwrites the user\'s view of the map', actsOn: command => ({ subjects: named(command), view: true }) },
};

/** The same decision for requests outside the command union that carry a revision, by MCP tool. */
export const REQUEST_REVISION_RULES = {
  workspace_apply: { free: 'per command', why: 'follows COMMAND_REVISION_RULES; a batch is free only when every command in it is' },
  workspace_create_item: { free: true, why: 'adds a new item and its connections under new ids; requestId makes a retry the same request' },
  workspace_run_skill: { free: true, why: 'adds a new agent item under new ids; requestId makes a retry the same request' },
  'workspace_run skill.run': { free: true, why: 'is the same request as workspace_run_skill' },
  workspace_settings: { free: false, why: 'replaces all settings; its revision is the settings revision, not the workspace one' },
} as const;

/** Refuses an envelope sent without a revision when the workspace it would apply to does not allow that. */
export function revisionGuard(state: WorkspaceState, envelope: Pick<CommandEnvelope, 'actor' | 'commands'>): void {
  const refusal = revisionRefusal(envelope.commands, { state, actor: envelope.actor });
  if (refusal) throw Object.assign(new Error(refusal), { code: 'REVISION_REQUIRED' });
}

/** Why these commands cannot be applied without a revision, or nothing when all of them can. */
export function revisionRefusal(commands: readonly WorkspaceCommand[], context: RevisionContext): string | undefined {
  for (const command of commands) {
    const rule = COMMAND_REVISION_RULES[command.type] as RevisionRule;
    const reason = typeof rule.free === 'function' ? (rule.free(command, context) ? undefined : (rule as { otherwise: string }).otherwise) : rule.free ? undefined : rule.why;
    if (reason) return `${command.type} needs expectedRevision: it ${reason}. Pass the revision from workspace_read.`;
  }
  return undefined;
}

/** Node fields that sessions and providers report on their own, many times a minute. A user's command does not act on them. */
const SESSION_STATUS: ReadonlySet<string> = new Set([...SCENE_FIELDS, 'summary', 'lastLine', 'recap', 'turnEndedAt', 'activity', 'activityAt', 'indicators', 'pips', 'cardFill',
  'attention', 'attentionNote', 'attentionNotes', 'attentionOutcome', 'attentionOutcomes', 'attentionSources', 'attentionVersion', 'attentionSeenVersion', 'attentionSoundVersion', 'agentRequestRaised', 'attentionAt', 'attentionEvents']);

/** The ids `commands` name (as `id`, `ids` or `…Id` at any depth); `map:<nodeId>` to-do ids name their node. */
function namedIds(value: unknown, key = '', into = new Set<string>()): Set<string> {
  if (typeof value === 'string' && (key === 'id' || key === 'ids' || key.endsWith('Id') || key.endsWith('Ids'))) into.add(value.replace(/^map:/, ''));
  else if (Array.isArray(value)) for (const item of value) namedIds(item, key, into);
  else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) namedIds(item, name, into);
  return into;
}

/** What changed between two workspaces apart from session status: the nodes (with the item behind them), resources,
 * links and to-dos whose saved fields differ, and among those nodes the ones whose only change is where they stand
 * (`placed`); whether the order of the to-do list or the view changed; and, apart, the nodes whose session status (other
 * than the scene) changed, and the sessions that started working or began asking (`started`). */
export interface WorkspaceChanges { subjects: string[]; placed: string[]; retitled: string[]; todoOrder: boolean; view: boolean; status: string[]; started: string[] }
const PLACEMENT: ReadonlySet<string> = new Set(['position', 'mapPosition']);
const TITLE: ReadonlySet<string> = new Set(['title', 'titleChosen', 'generatedTitle']);
/** The ids of the rows a commit inserted, rewrote or removed, per table; nothing else can have changed. */
export interface WrittenRows { nodes: ReadonlySet<string>; resources: ReadonlySet<string>; links: ReadonlySet<string>; todos: ReadonlySet<string> }
/** Compares only the records `written` names when it is given, so the cost follows what a commit wrote, not the size of the map. */
export function workspaceChanges(before: WorkspaceState, after: WorkspaceState, written?: WrittenRows): WorkspaceChanges {
  const differ = <T extends { id: string }>(was: readonly T[], now: readonly T[], ids: ReadonlySet<string> | undefined, saved: (record: T) => unknown = record => record) => {
    const keyed = (records: readonly T[]) => new Map(records.flatMap(record => !ids || ids.has(record.id) ? [[record.id, canonical(saved(record))] as const] : []));
    const [a, b] = [keyed(was), keyed(now)];
    return [...new Set([...a.keys(), ...b.keys()])].filter(id => a.get(id) !== b.get(id));
  };
  const fields = (keep: (name: string) => boolean) => (node: WorkspaceState['nodes'][number]) => Object.fromEntries(Object.entries(node).filter(([name]) => keep(name)));
  const resources = new Set(differ(before.resources, after.resources, written?.resources));
  const nodes = differ(before.nodes, after.nodes, written?.nodes, fields(name => !SESSION_STATUS.has(name)));
  const unplaced = new Set(differ(before.nodes, after.nodes, nodes.length ? new Set(nodes) : new Set(), fields(name => !SESSION_STATUS.has(name) && !PLACEMENT.has(name))));
  const was = new Map(before.nodes.flatMap(node => !written || written.nodes.has(node.id) ? [[node.id, node] as const] : []));
  const behind = resources.size ? [...before.nodes, ...after.nodes].filter(node => node.resourceId && resources.has(node.resourceId)).map(node => node.id) : [];
  const untitled = <T extends { id: string }>(was: readonly T[], now: readonly T[], ids: readonly string[]) =>
    new Set(ids.length ? differ(was, now, new Set(ids), record => Object.fromEntries(Object.entries(record).filter(([name]) => !SESSION_STATUS.has(name) && !TITLE.has(name)))) : []);
  const retitledResources = [...resources].filter(id => !untitled(before.resources, after.resources, [...resources]).has(id));
  const nodesUntitled = untitled(before.nodes, after.nodes, nodes);
  const retitledNodes = [...new Set([...nodes, ...behind])].filter(id => !nodesUntitled.has(id)
    && (!behind.includes(id) || [...before.nodes, ...after.nodes].every(node => node.id !== id || !node.resourceId || retitledResources.includes(node.resourceId))));
  const links = differ(before.links, after.links, written?.links), todos = differ(before.todos, after.todos, written?.todos);
  const order = (state: WorkspaceState) => { const list = todoList(state); return canonical([list.inbox, list.next, list.later].map(rows => rows.map(row => row.id))); };
  // The list's order reads saved fields only (todoEntries), never session status.
  const listMayMove = nodes.length > 0 || resources.size > 0 || links.length > 0 || todos.length > 0;
  const subjects = [...new Set([...nodes, ...behind, ...resources, ...links, ...todos])].sort();
  return { subjects, placed: nodes.filter(id => !unplaced.has(id) && !behind.includes(id) && !resources.has(id)).sort(), retitled: [...retitledResources, ...retitledNodes].sort(),
    todoOrder: listMayMove && order(before) !== order(after), view: canonical(before.view) !== canonical(after.view),
    status: differ(before.nodes, after.nodes, written?.nodes, fields(name => SESSION_STATUS.has(name) && !SCENE_FIELDS.has(name))).sort(),
    started: after.nodes.filter(node => (!written || written.nodes.has(node.id)) && started(was.get(node.id), node)).map(node => node.id).sort() };
}

/** What `commands` act on that `changes` touched: the ids, or `the map`, `the to-do order` or `the view`. Commands
 * that never need a revision act on nothing here. The others, conditional ones included (once a revision is given, a
 * to-do, link or project that was removed or left since must not come back), act on the ids they name and on what
 * their rule's `actsOn` adds, read from `context.state`. Empty means applying them to that workspace acts on exactly
 * what their sender saw. */
export function staleConflicts(changes: WorkspaceChanges, commands: readonly WorkspaceCommand[], context: RevisionContext): string[] {
  const changed = new Set(changes.subjects), placed = new Set(changes.placed), retitled = new Set(changes.retitled), status = new Set(changes.status), live = new Set(changes.started), found = new Set<string>();
  for (const command of commands) {
    const rule = COMMAND_REVISION_RULES[command.type] as RevisionRule;
    const acted = actedOn(command, context);
    if (acted.map && (changes.subjects.length || changes.todoOrder)) found.add('the map');
    if (acted.todoOrder && changes.todoOrder) found.add('the to-do order');
    if (acted.view && changes.view) found.add('the view');
    for (const id of acted.subjects) if (changed.has(id) && !(acted.keepsTitles && retitled.has(id))) found.add(id);
    for (const id of acted.around ?? []) if (changed.has(id) && !placed.has(id)) found.add(id);
    for (const id of acted.status ?? []) if (status.has(id)) found.add(id);
    for (const id of acted.stops ?? []) if (live.has(id)) found.add(id);
  }
  return [...found];
}

/** What one command acts on in `context.state`: nothing for a command that never needs a revision, otherwise the ids it
 * names and what its rule's `actsOn` adds. */
export function actedOn(command: WorkspaceCommand, context: RevisionContext): ActedOn {
  const rule = COMMAND_REVISION_RULES[command.type] as RevisionRule;
  if (rule.free === true) return { subjects: [] };
  return 'actsOn' in rule && rule.actsOn ? rule.actsOn(command, context) : { subjects: named(command) };
}

/** What `commands` act on that changed between the workspace the sender saw and `head`, apart from session status. */
export function changedSubjects(seen: WorkspaceState, head: WorkspaceState, commands: readonly WorkspaceCommand[], actor: CommandEnvelope['actor'] = { kind: 'user', id: 'desktop' }): string[] {
  return staleConflicts(workspaceChanges(seen, head), commands, { state: head, actor });
}

/** How many times a stale user action is moved to the newest workspace before its conflict is reported. */
export const LATEST_RETRIES = 3;
/** Applies `commands` to `seen`; when other writes landed first, applies them to the newest workspace instead, as long
 * as nothing they name changed there apart from session status. `read` returns the newest workspace after a failure. */
export async function applyToLatest<T>(seen: WorkspaceState, commands: readonly WorkspaceCommand[], send: (revision: number) => Promise<T>, read: () => Promise<WorkspaceState | undefined>): Promise<T> {
  for (let attempt = 0, revision = seen.revision; ; attempt++) {
    try { return await send(revision); }
    catch (error) {
      const head = await read();
      if ((error as { code?: string }).code !== 'REVISION_CONFLICT' || !head || attempt >= LATEST_RETRIES) throw error;
      if (changedSubjects(seen, head, commands).length) throw Object.assign(new Error('This changed elsewhere while you were acting on it. Check it and try again.'), { code: 'REVISION_CONFLICT' });
      revision = head.revision;
    }
  }
}
