import { agentMessageCounts, agentMessageState, holdOf } from '../../../packages/core/agent-messages.ts';
import type { AgentMessage, AgentMessagesView } from '../../../packages/core/agent-messages.ts';

type Counts = { count: number; armed: number };

/** What the corner control shows (QUEUE-02): nothing but its glyph while nothing is queued. */
export function cornerState(view: AgentMessagesView | undefined, name: string): { label: string; count?: number; armed?: { count: number; text: string; held: boolean } } {
  const { count, armed } = view ? agentMessageCounts(view) : { count: 0, armed: 0 };
  if (!count) return { label: 'Queued messages: none' };
  const held = Boolean(armed && holdOf(view!.condition, name, view!.backgroundWork));
  return { label: `Queued messages: ${count}${armed ? `, ${armed} ${held ? 'held' : 'armed'}` : ''}`, count, ...(armed ? { armed: { count: armed, text: `${armed} ${held ? 'held' : 'next'}`, held } } : {}) };
}

/** What a key in the composer does (QUEUE-03): Enter alone is a new line. */
export function composerAction(event: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return undefined;
  return event.shiftKey ? 'add-armed' as const : 'add' as const;
}

/** How far a key moves a row: Up/Down on its grip, Alt+Up/Alt+Down anywhere in it. */
export function rowMove(event: { key: string; altKey: boolean }, onGrip: boolean) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return undefined;
  if (!event.altKey && !onGrip) return undefined;
  return event.key === 'ArrowUp' ? -1 : 1;
}

/** The order while `id` is dragged above the row at `over` in `ids`, or below every row when `over` is -1. */
export function dragOrder(ids: readonly string[], id: string, over: number) {
  const from = ids.indexOf(id), to = over < 0 ? ids.length - 1 : over > from ? over - 1 : over;
  if (to === from) return [...ids];
  const rest = ids.filter(entry => entry !== id);
  return [...rest.slice(0, to), id, ...rest.slice(to)];
}

/** The title of a row's When finished button. */
export function armButtonTitle(view: AgentMessagesView, message: AgentMessage, name: string) {
  return view.sendInOrder && !message.armedAt && !message.failure ? 'Automatically send arms every message' : `Send when ${name} has finished its turn`;
}

/** The counts the map's cards show, only while Settings → Map → Item cards shows queued messages (QUEUE-13). */
export const cardQueuedMarks = (enabled: boolean, counts: Readonly<Record<string, Counts>> | undefined) => enabled ? counts : undefined;
export const queuedMarkLabel = (queued: Counts) => `${queued.count} queued ${queued.count === 1 ? 'message' : 'messages'}${queued.armed ? `, ${queued.armed} armed` : ''}`;

/** How soon an open agent view reads its queue again; undefined while nothing is queued and the editor is closed, since
 * only the editor adds a message. */
export function pollDelay(view: AgentMessagesView | undefined, open: boolean) {
  if (!view) return 4000;
  if (!open && !view.messages.length) return undefined;
  return open || view.messages.some(message => agentMessageState(view, message) !== 'waiting') ? 1000 : 4000;
}

/** Where the bottom-left notices start, in window pixels, so they leave the corner control and its popover free: past
 * the rightmost of those that lie where the notices show (their 20 px inset, 520 px wide, the lower 60% of the window).
 * Undefined when none does, and the notices keep their place. */
export function noticesLeft(rects: readonly { left: number; right: number; top: number; bottom: number }[], viewport: { width: number; height: number }) {
  const covered = rects.filter(rect => rect.left < 20 + 520 && rect.bottom > viewport.height * .4);
  return covered.length ? Math.round(Math.max(...covered.map(rect => rect.right)) + 12) : undefined;
}

/** The queue button's tooltip (QUEUE-02): what it is, then how many wait and how many go when the agent finishes. */
export function queueTooltip(view: AgentMessagesView | undefined, name: string) {
  const { count, armed } = view ? agentMessageCounts(view) : { count: 0, armed: 0 };
  if (!count) return 'Queued messages';
  const held = Boolean(armed && holdOf(view!.condition, name, view!.backgroundWork)), waiting = count - armed;
  const parts = [...(waiting ? [`${waiting} waiting`] : []), ...(armed ? [held ? `${armed} held` : `${armed} ${armed === 1 ? 'goes' : 'go'} when ${name} finishes`] : [])];
  return `Queued messages · ${parts.join(', ')}`;
}

/** Who put a message in the queue, when it was not the person: the table's own note (a moved subagent's). */
export const messageOrigin = (message: AgentMessage) => message.fromTable ? 'From ACT' : undefined;
