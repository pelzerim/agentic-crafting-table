import { agentViewFeatures } from '../../../packages/core/settings.ts';
import { groupSubagentRows } from '../../../packages/core/subagent-handoff.ts';
import type { SubagentRow } from '../../../packages/core/subagent-handoff.ts';

/** Whether the finished subagents' group is open after a key on its row: Enter and Space toggle it, Right opens and Left
 * closes it. Undefined leaves it as it is. */
export function finishedGroupKey(open: boolean, key: string): boolean | undefined {
  if (key === 'Enter' || key === ' ') return !open;
  if (key === 'ArrowRight' && !open) return true;
  if (key === 'ArrowLeft' && open) return false;
  return undefined;
}

/** The subagents button's tooltip (AGENT-HANDOFF-01). */
export function subagentsTooltip(rows: readonly SubagentRow[]) {
  const unknown = rows.filter(row => row.state === 'unknown').length, running = rows.filter(row => row.running).length - unknown, finished = rows.length - running - unknown;
  if (!rows.length) return 'Subagents · none';
  const parts = [running ? `${running} running` : 'none running', ...(unknown ? [`${unknown} may still be running`] : []), ...(finished && !running ? [`${finished} finished`] : [])];
  return `Subagents · ${parts.join(', ')}`;
}
/** The buttons an agent view's bottom gutter gets: one for each feature that applies to the view and is on. The subagents
 * button stays while there are none, dimmed, so the gutter, and the terminal's rows, never change with the list. No
 * buttons, no gutter. */
export function gutterButtons(features: { queue: boolean; subagents: boolean }): ('queue' | 'subagents')[] {
  return [...(features.queue ? ['queue' as const] : []), ...(features.subagents ? ['subagents' as const] : [])];
}

/** A row's Move to the map button while `moving` (a subagent id) is being moved: that one says Moving…, every one is disabled. */
export function moveButton(agentId: string, moving: string | undefined) {
  return { label: moving === agentId ? 'Moving…' : 'Move to the map', disabled: moving !== undefined, busy: moving === agentId };
}

type AgentViewKey = 'messageQueue' | 'subagents' | 'agentsMoveSubagents';
/** Settings → Agents → In the agent's view: its rows, each with its switch's state. The third shows only while Subagents is on;
 * the queue's row says how many of the person's messages are held while it is off. */
export function agentViewRows(agentView: Partial<Record<AgentViewKey, boolean>> | undefined, heldMessages: number) {
  const features = agentViewFeatures({ agentView });
  const held = !features.messageQueue && heldMessages > 0 ? ` ${heldMessages === 1 ? '1 message is waiting and stays held.' : `${heldMessages} messages are waiting and stay held.`}` : '';
  return [
    { key: 'messageQueue' as const, label: 'Message queue', description: `Write messages for later; they are sent when the agent finishes.${held}`, checked: features.messageQueue },
    { key: 'subagents' as const, label: 'Subagents', description: 'Move a subagent to the map as its own agent.', checked: features.subagents },
    ...(features.subagents ? [{ key: 'agentsMoveSubagents' as const, label: 'Agents may move their own subagents', description: 'Lets an agent do this through its tools, at most 3 an hour.', checked: features.agentsMoveSubagents, dependent: true }] : []),
  ];
}

/** A list of subagents as every place shows it: those known to run, open; the groups that have entries, closed; and, while
 * none is known to run, one line that says what there is (the tooltip's words). */
export function subagentList(rows: readonly SubagentRow[]) {
  const { running, groups } = groupSubagentRows(rows), counts = subagentsTooltip(rows).replace(/^Subagents · /, '');
  const summary = running.length ? undefined : rows.length ? `${counts.charAt(0).toUpperCase()}${counts.slice(1)}.` : 'No subagent is running.';
  return { running, groups, ...(summary ? { summary } : {}) };
}
