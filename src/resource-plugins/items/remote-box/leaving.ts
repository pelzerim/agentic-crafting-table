import type { WorkspaceCommand, WorkspaceState } from '../../../../packages/core/control.ts';
import { isOffMap } from '../../../graph/archive.ts';
import { dollars } from '../../../../packages/remote-boxes/cost.ts';
import type { BoxView } from './card.ts';

/** A box whose agent leaves the map, for the question of what happens to it (BOX-MAP-05). */
export interface LeavingBox { boxId: string; itemId: string; title: string; goalRunning: boolean }

/**
 * The boxes of the box agents that the person's commands take off the map: sent to the Undermap, archived or deleted, alone,
 * in a selection or with their project; each box once. A box that is gone, an agent already off the map (unless it is
 * deleted) and the setup agents of a box are not asked about.
 */
export function boxesLeavingTheMap(state: Pick<WorkspaceState, 'nodes' | 'resources'>, commands: readonly WorkspaceCommand[], boxes: readonly BoxView[]): LeavingBox[] {
  const leaving = new Map<string, boolean>();
  const take = (id: string, deleted: boolean) => {
    const target = state.nodes.find(node => node.id === id);
    if (!target) return;
    const members = target.resourceId ? [target] : state.nodes.filter(node => node.projectId === target.id);
    for (const member of members) leaving.set(member.id, (leaving.get(member.id) ?? false) || deleted);
  };
  for (const command of commands) {
    if (command.type === 'node.archive' || command.type === 'node.below') take(command.id, false);
    else if (command.type === 'node.delete') take(command.id, true);
    else if (command.type === 'nodes.action' && (command.action === 'archive' || command.action === 'below')) for (const id of command.ids) take(id, false);
  }
  const found = new Map<string, LeavingBox>();
  for (const [id, deleted] of leaving) {
    const node = state.nodes.find(entry => entry.id === id)!, data = state.resources.find(resource => resource.id === node.resourceId)?.data;
    const box = boxes.find(entry => entry.itemId === id && entry.state !== 'gone' && entry.id === data?.runsOn);
    if (!box || found.has(box.id) || (isOffMap(node, state.nodes as never) && !deleted)) continue;
    found.set(box.id, { boxId: box.id, itemId: id, title: node.title, goalRunning: (data?.goal as { state?: string } | undefined)?.state === 'running' });
  }
  return [...found.values()];
}

/**
 * The reminder of a box stopped (or interrupted) for longer than the person's days (BOX-COST-06): once per period, again that
 * many days after the person kept it; none while the setting is off.
 */
export function stoppedReminder(box: BoxView, days: number | undefined, now: number) {
  if (!days || (box.state !== 'stopped' && box.state !== 'interrupted') || !box.stateSince) return undefined;
  const day = 24 * 60 * 60_000, stopped = Math.floor((now - Date.parse(box.stateSince)) / day);
  if (stopped < days || (box.stoppedReminderKeptAt && now - Date.parse(box.stoppedReminderKeptAt) < days * day)) return undefined;
  const disk = box.costEstimate ? `its disk costs about ${dollars(box.costEstimate.diskMonthlyUsd)} a month` : 'its disk still costs';
  return { days: stopped, text: `Box ${box.id.slice(0, 8)} has been stopped for ${stopped} days; ${disk}. Terminate it or keep it.` };
}

/** How an item action ends when the person cancels the question about its box: an error of its own kind, with no message, so
 * every caller that shows errors shows nothing and stops. */
export class LeavingCancelled extends Error {
  constructor() { super(''); this.name = 'LeavingCancelled'; }
}
/** What the person reads when the box operation they chose for an item that left the map failed: the item went, the box did not. */
export function boxChoiceFailure(choice: 'stop' | 'terminate', title: string, reason: string) {
  return `${title} left the map, but its box ${choice === 'stop' ? 'did not stop' : 'was not terminated'}: ${reason}`;
}
