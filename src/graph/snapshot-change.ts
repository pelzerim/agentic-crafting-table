import type { WorkspaceState } from '../../packages/core/control.ts';
import type { WorkspaceSnapshot } from '../../packages/workspace-service/protocol.ts';

/** The lists of a workspace state whose members have ids. Everything else in a snapshot is small and travels whole. */
const LISTS = ['nodes', 'resources', 'links', 'todos'] as const;
type List = typeof LISTS[number];
type Member = { id: string };

/** What changed in one list: the members that are new or read differently, the id order when membership or order changed,
 * and the length the list has afterwards, so a receiver that applied it to another list notices. */
export interface ListChange { changed: Member[]; ids?: string[]; size: number }
/** A snapshot as the difference from the snapshot sent before it (`base` is that one's cursor). */
export interface SnapshotChange { base: number; snapshot: Omit<WorkspaceSnapshot, 'state'> & { state: Omit<WorkspaceState, List> }; lists: Partial<Record<List, ListChange>> }
/** What a window is sent for each snapshot: the difference, or the whole snapshot when there is nothing to take a difference from. */
export type SnapshotMessage = SnapshotChange | { full: WorkspaceSnapshot };

const listsOf = (state: WorkspaceState) => state as unknown as Record<List, Member[]>;

/** The sender's side: remembers how each member of the last snapshot read, and describes the next snapshot as a change from it.
 * A window with a large map then receives the few members that changed instead of every member again. */
export class SnapshotChanges {
  private sent?: { cursor: number; layer: WorkspaceSnapshot['layer']; text: Record<List, Map<string, string>>; order: Record<List, string[]> };
  next(snapshot: WorkspaceSnapshot): SnapshotMessage {
    const lists = listsOf(snapshot.state), usable = LISTS.every(field => Array.isArray(lists[field]));
    if (!usable) { this.sent = undefined; return { full: snapshot }; }
    const text = {} as Record<List, Map<string, string>>, order = {} as Record<List, string[]>, changes: Partial<Record<List, ListChange>> = {};
    const previous = this.sent?.layer === snapshot.layer ? this.sent : undefined;
    for (const field of LISTS) {
      const before = previous?.text[field], read = new Map<string, string>(), ids: string[] = [], changed: Member[] = [];
      for (const member of lists[field]) {
        const now = JSON.stringify(member);
        read.set(member.id, now); ids.push(member.id);
        if (before?.get(member.id) !== now) changed.push(member);
      }
      text[field] = read; order[field] = ids;
      const was = previous?.order[field], reordered = !was || was.length !== ids.length || was.some((id, index) => id !== ids[index]);
      if (changed.length || reordered) changes[field] = { changed, ...(reordered ? { ids } : {}), size: ids.length };
    }
    this.sent = { cursor: snapshot.cursor, layer: snapshot.layer, text, order };
    if (!previous) return { full: snapshot };
    const { state, ...rest } = snapshot, scalar = { ...state } as Record<string, unknown>;
    for (const field of LISTS) delete scalar[field];
    return { base: previous.cursor, snapshot: { ...rest, state: scalar as Omit<WorkspaceState, List> }, lists: changes };
  }
}

/** The receiver's side: the snapshot `change` describes, built on `current`. Members that did not change keep their objects and
 * a list without changes keeps its array, so what is drawn from them is not drawn again.
 * - `current` is the snapshot the change was taken from: the change is applied.
 * - `current` is already at the change's cursor (the window took that state from its own command's answer): only what travels
 *   whole is taken, the lists stay.
 * - anything else: undefined. The receiver reads the workspace again. */
export function applySnapshotChange(current: WorkspaceSnapshot, change: SnapshotChange): WorkspaceSnapshot | undefined {
  if (current.layer !== change.snapshot.layer) return undefined;
  const state = { ...change.snapshot.state } as Record<string, unknown>, held = listsOf(current.state);
  if (change.base !== current.cursor) {
    if (change.snapshot.cursor !== current.cursor) return undefined;
    for (const field of LISTS) state[field] = held[field];
    return { ...change.snapshot, state: state as WorkspaceState };
  }
  for (const field of LISTS) {
    const part = change.lists[field];
    if (!part) { state[field] = held[field]; continue; }
    const fresh = new Map(part.changed.map(member => [member.id, member])), before = new Map(held[field].map(member => [member.id, member]));
    const ids = part.ids ?? held[field].map(member => member.id), members: Member[] = [];
    for (const id of ids) { const member = fresh.get(id) ?? before.get(id); if (!member) return undefined; members.push(member); }
    if (members.length !== part.size) return undefined;
    state[field] = members;
  }
  return { ...change.snapshot, state: state as WorkspaceState };
}
