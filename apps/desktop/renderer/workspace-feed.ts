import type { WorkspaceSnapshot } from '../../../packages/workspace-service/protocol.ts';

/** The snapshot the map holds, for everything else in the window that follows the workspace: item views and package hosts
 * read it here instead of each asking the main process for whole snapshots of their own. */
let held: WorkspaceSnapshot | undefined;
const listeners = new Set<(snapshot: WorkspaceSnapshot) => void>();
export const workspaceFeed = {
  /** Called by the map for every snapshot it takes. */
  publish(snapshot: WorkspaceSnapshot) { held = snapshot; for (const listener of [...listeners]) listener(snapshot); },
  /** Every snapshot the map takes from now on; the returned function stops it. */
  subscribe(listener: (snapshot: WorkspaceSnapshot) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  current: () => held,
};
