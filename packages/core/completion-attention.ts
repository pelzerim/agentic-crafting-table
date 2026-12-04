import type { GraphNode } from '../../src/graph/graph.ts';
import type { AttentionOutcome } from '../../src/graph/attention.ts';
import type { WorkspaceCommand } from './control.ts';

/** Stable producer event IDs make completion replay/reconnect idempotent. The note
 * is the short Needs me reason, e.g. "Agent finished"; `outcome` is given when finishing is not by itself good. */
export function completionAttention(node: GraphNode, eventId: string, note: string, outcome?: AttentionOutcome): WorkspaceCommand[] {
  return node.attentionEvents?.completion === eventId ? [] : [
    { type: 'attention.set', id: node.id, source: 'completion', reason: 'finished', note, ...(outcome ? { outcome } : {}), eventId },
  ];
}

/** Whether an agent's goal was met at or after `at` (a turn end, or the time an event was observed): then the goal's end
 * speaks for that turn, and the agent's idle notice after it, or its turn end read after it, adds nothing (BOX-GOAL-03).
 * The one rule both the hook path and the goal path ask, whichever of the two journals is read first. */
export function goalMetSince(goal: { state?: string; endedAt?: string } | undefined, at: string | number | undefined) {
  if (goal?.state !== 'met' || !goal.endedAt) return false;
  const since = typeof at === 'number' ? at : Date.parse(at ?? '');
  return !Number.isFinite(since) || Date.parse(goal.endedAt) >= since;
}
