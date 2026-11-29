import type { AgentGoalView } from '../resource-plugins/types.ts';

/** Providers whose turns the supervisor sees, so they can take a goal: Claude through its hooks, Codex through its native status. */
export const GOAL_PROVIDERS: readonly string[] = ['claude', 'codex'];

/** Why a goal stopped, as Needs me and the agent's view say it. */
export const GOAL_STOP_REASONS: Record<NonNullable<AgentGoalView['stopReason']>, string> = {
  iterations: 'iteration limit reached', hours: 'hours limit reached', repeats: 'no progress: the agent did no work and the check did not change', person: 'stopped by you', 'not-continued': 'the agent could not be started again', replaced: 'replaced by a new goal', 'agent-errors': 'the agent’s turns kept ending in errors', 'not-responding': 'the agent did not respond',
};
export const goalStopNote = (reason: AgentGoalView['stopReason']) => `Goal stopped: ${reason ? GOAL_STOP_REASONS[reason] : 'stopped'}`;

/** One line about an agent's goal: where it stands and what its last check said. A goal on a box runs on with the app
 * closed, and its line says so. */
export function goalStatusText(goal: AgentGoalView, where: { onBox?: boolean } = {}) {
  const check = !goal.lastCheck ? 'not checked yet' : goal.lastCheck.timedOut ? 'last check timed out'
    : `last check exited ${goal.lastCheck.exitCode ?? 'without a code'}${goal.lastCheck.line ? `: ${goal.lastCheck.line}` : ''}`;
  if (goal.state === 'proposed') return 'Goal proposed by the agent · accept or decline it in Goal…';
  if (goal.state === 'met') return 'Goal met';
  if (goal.state === 'stopped') return `${goalStopNote(goal.stopReason)} · ${check}`;
  if (goal.state === 'paused' && goal.agentStopped) return 'Goal paused: the agent was stopped · resume it in Goal…';
  if (goal.state === 'paused') return `Goal paused while the agent asks you · ${check}`;
  const tasks = goal.waitingFor?.tasks ?? [], labels = tasks.flatMap(task => task.label ? [task.label] : []);
  const waiting = tasks.length ? `waiting for ${tasks.length} background ${tasks.length === 1 ? 'task' : 'tasks'} of the agent${labels.length ? `: ${labels.join('; ')}` : ''}` : check;
  return `Goal · instruction ${goal.iterations} of ${goal.limits.iterations} · ${waiting}${where.onBox ? ' · continues while the app is closed' : ''}`;
}

/** The Goal form's hours: whole quarter hours from a quarter hour, so a short goal can be held to 15 minutes. */
export const GOAL_HOURS_INPUT = { min: 0.25, max: 720, step: 0.25 } as const;
/** An hours limit as the form says it beside the field: minutes below an hour. */
export function goalHoursText(hours: number) {
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}
