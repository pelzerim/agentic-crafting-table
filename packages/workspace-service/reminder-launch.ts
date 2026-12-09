import { randomUUID } from 'node:crypto';
import type { WorkspaceState } from '../core/control.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';
import { isDrawn } from '../../src/graph/archive.ts';
import { findById } from '../../src/graph/lookup.ts';
import type { ReminderLaunch } from './reminders.ts';

/** The start of an agent reminder's session (MAP-REMINDERS-AGENT): the same request as the start form, with the
 * reminder's provider, model, folder and prompt, in its project. No box and no worktree: it runs on this computer in
 * the folder as it is. It lands beside the last run of the same reminder while that is on the map in the same
 * project, otherwise beside the project; the map moves it to the nearest clear spot. */
export function reminderLaunchRequest(state: WorkspaceState, { reminder, lastNodeId }: ReminderLaunch, id: () => string = randomUUID): ResourceCreate {
  const action = reminder.action;
  if (!action) throw new Error('This reminder does not start an agent.');
  const project = action.projectId ? findById(state.nodes, action.projectId) : undefined;
  if (action.projectId && (!project || !isDrawn(project, state.nodes))) throw new Error('The project of this reminder is no longer on the map. Choose another one.');
  const last = lastNodeId ? findById(state.nodes, lastNodeId) : undefined;
  const beside = last && isDrawn(last, state.nodes) && last.projectId === action.projectId ? last : project;
  return {
    requestId: id(), nodeId: id(), resourceId: id(), pluginId: 'agent.session', title: reminder.label,
    ...(action.projectId ? { projectId: action.projectId } : {}),
    position: beside ? { x: beside.position.x + 40, y: beside.position.y + 40 } : { x: 0, y: 0 },
    data: { provider: action.provider, model: action.model, cwd: action.cwd, task: action.prompt },
  };
}
