import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { armButtonTitle, cardQueuedMarks, composerAction, cornerState, dragOrder, noticesLeft, pollDelay, queuedMarkLabel, rowMove } from './agent-messages-view.ts';
import type { AgentMessagesView } from '../../../packages/core/agent-messages.ts';

const message = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: id, createdAt: '2026-11-29T10:00:00.000Z', ...extra });
const view = (messages: ReturnType<typeof message>[], options: Partial<AgentMessagesView> = {}): AgentMessagesView =>
  ({ sendInOrder: false, messages, condition: 'working', alreadyWaiting: false, atPrompt: false, ...options });

test('QUEUE-02: with nothing queued the corner is one glyph and no number; with messages their count, and armed ones “next”, or “held” while a hold applies', () => {
  assert.deepEqual(cornerState(undefined, 'Claude'), { label: 'Queued messages: none' });
  assert.deepEqual(cornerState(view([]), 'Claude'), { label: 'Queued messages: none' });
  assert.deepEqual(cornerState(view([message('a'), message('b')]), 'Claude'), { label: 'Queued messages: 2', count: 2 });
  const armed = view([message('a', { armedAt: '2026-11-29T10:00:00.000Z' }), message('b')]);
  assert.deepEqual(cornerState(armed, 'Claude'), { label: 'Queued messages: 2, 1 armed', count: 2, armed: { count: 1, text: '1 next', held: false } });
  assert.deepEqual(cornerState({ ...armed, condition: 'asking' }, 'Claude'), { label: 'Queued messages: 2, 1 held', count: 2, armed: { count: 1, text: '1 held', held: true } });
});

test('QUEUE-02: the gutter of an agent view reserves the corner control’s whole height, so it never covers the terminal or leaves the view', () => {
  const css = readFileSync(new URL('./styles/agent-messages.css', import.meta.url), 'utf8'), terminal = readFileSync(new URL('./styles/terminal.css', import.meta.url), 'utf8');
  const rule = (source: string, selector: string) => new RegExp(`(^|\\n)${selector.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`).exec(source)?.[2] ?? '';
  const px = (body: string, property: string) => Number(new RegExp(`(?:^|\\s|;)${property}:\\s*(-?\\d+)px`).exec(body)?.[1]);
  const gutter = rule(css, '.agent-messages-gutter'), gap = px(rule(terminal, '.native-terminal'), 'gap');
  assert.equal(px(gutter, 'height'), 26);
  assert.ok(gap >= 0);
  assert.doesNotMatch(gutter, /margin|position/, 'it takes its own room in the view, never borrowed from the edge');
  assert.equal(px(rule(css, '.agent-messages-button'), 'height'), 20);
  assert.equal(px(rule(css, '.agent-messages-editor'), 'width'), 460);
});

test('QUEUE-03: in the composer Enter is a new line, Cmd+Enter adds and Cmd+Shift+Enter adds armed', () => {
  assert.equal(composerAction({ key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: false }), undefined);
  assert.equal(composerAction({ key: 'Enter', metaKey: true, ctrlKey: false, shiftKey: false }), 'add');
  assert.equal(composerAction({ key: 'Enter', metaKey: false, ctrlKey: true, shiftKey: false }), 'add');
  assert.equal(composerAction({ key: 'Enter', metaKey: true, ctrlKey: false, shiftKey: true }), 'add-armed');
  assert.equal(composerAction({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: false }), undefined);
});

test('QUEUE-03: Up and Down on the grip move a row, Alt+Up and Alt+Down anywhere in it; other keys do not', () => {
  assert.equal(rowMove({ key: 'ArrowUp', altKey: false }, true), -1);
  assert.equal(rowMove({ key: 'ArrowDown', altKey: false }, true), 1);
  assert.equal(rowMove({ key: 'ArrowDown', altKey: false }, false), undefined, 'plain arrows elsewhere in the row move the caret, not the row');
  assert.equal(rowMove({ key: 'ArrowUp', altKey: true }, false), -1);
  assert.equal(rowMove({ key: 'Enter', altKey: true }, true), undefined);
});

test('QUEUE-03: dragging a row over another puts it there', () => {
  assert.deepEqual(dragOrder(['a', 'b', 'c'], 'a', 2), ['b', 'a', 'c'], 'above the third row');
  assert.deepEqual(dragOrder(['a', 'b', 'c'], 'a', -1), ['b', 'c', 'a'], 'below every row');
  assert.deepEqual(dragOrder(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(dragOrder(['a', 'b', 'c'], 'b', 1), ['a', 'b', 'c'], 'over its own place');
});

test('QUEUE-03, -06: When finished says why it cannot be pressed while Automatically send arms every message', () => {
  assert.equal(armButtonTitle(view([message('a')], { sendInOrder: true }), message('a'), 'Claude'), 'Automatically send arms every message');
  assert.equal(armButtonTitle(view([message('a')]), message('a'), 'Claude'), 'Send when Claude has finished its turn');
});

test('QUEUE-13: cards show the queue mark only while the setting is on, with the count, armed apart', () => {
  const counts = { agent: { count: 3, armed: 1 } };
  assert.equal(cardQueuedMarks(false, counts), undefined);
  assert.equal(cardQueuedMarks(true, undefined), undefined);
  assert.deepEqual(cardQueuedMarks(true, counts), counts);
  assert.equal(queuedMarkLabel({ count: 3, armed: 1 }), '3 queued messages, 1 armed');
  assert.equal(queuedMarkLabel({ count: 1, armed: 0 }), '1 queued message');
});

test('QUEUE-13: the card mark is the 8×8 queue glyph, in the pending tone while armed, never Needs me amber', () => {
  const css = readFileSync(new URL('./styles/agent-messages.css', import.meta.url), 'utf8');
  assert.match(css, /\.item-indicators \.card-agent-messages\[data-armed\] \{\s*color: var\(--act-pending\);/);
  assert.doesNotMatch(css, /--act-attention|--act-cue-waiting/);
  const map = readFileSync(new URL('./project-map.tsx', import.meta.url), 'utf8');
  assert.match(map, /className="card-agent-messages"[^>]*data-armed=\{queued\.armed \? true : undefined\}/);
  assert.match(map, /<ItemIcon icon="queue" size=\{8\} \/>/);
});

test('QUEUE-02: the view reads its queue every second while the editor is open or a message is armed or typed, every few seconds otherwise, and not again while nothing is queued', () => {
  assert.equal(pollDelay(view([]), false), undefined, 'nothing queued, editor closed: nothing can change it but the editor');
  assert.equal(pollDelay(view([]), true), 1000);
  assert.equal(pollDelay(view([message('a')]), false), 4000);
  assert.equal(pollDelay(view([message('a', { armedAt: '2026-11-29T10:00:00.000Z' })]), false), 1000);
  assert.equal(pollDelay(undefined, false), 4000, 'read again after a failed read');
});

test('QUEUE-03: a row keeps its cue and actions on one line: the cue takes what is left and is cut with its full text as a tooltip', () => {
  const css = readFileSync(new URL('./styles/agent-messages.css', import.meta.url), 'utf8');
  const rule = (selector: string) => new RegExp(`(^|\\n)${selector.replace(/[.[\]>]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[2] ?? '';
  assert.match(rule('.agent-messages-foot'), /flex-wrap: nowrap;/);
  assert.match(rule('.agent-messages-cue'), /min-width: 0;/);
  assert.match(rule('.agent-messages-cue > span'), /text-overflow: ellipsis;[\s\S]*white-space: nowrap;|white-space: nowrap;[\s\S]*text-overflow: ellipsis;/);
  const width = Number(/width: (\d+)px;/.exec(rule('.agent-messages-editor'))?.[1]);
  assert.ok(width >= 384 && width <= 460, String(width));
  const editor = readFileSync(new URL('./agent-messages.tsx', import.meta.url), 'utf8');
  assert.match(editor, /<span className="agent-messages-cue" title=\{cue \|\| undefined\}>/);
});

test('QUEUE-02, -03: the bottom-left notices move aside while the corner control or its popover sits where they show, and stay put otherwise', () => {
  const viewport = { width: 1600, height: 1000 };
  assert.equal(noticesLeft([{ left: 100, right: 130, top: 900, bottom: 920 }], viewport), 142, 'past the corner control');
  assert.equal(noticesLeft([{ left: 100, right: 130, top: 900, bottom: 920 }, { left: 100, right: 520, top: 480, bottom: 890 }], viewport), 532, 'past the open popover');
  assert.equal(noticesLeft([{ left: 100, right: 130, top: 200, bottom: 220 }], viewport), undefined, 'high above the notices');
  assert.equal(noticesLeft([{ left: 900, right: 930, top: 900, bottom: 920 }], viewport), undefined, 'right of where notices show');
  assert.equal(noticesLeft([], viewport), undefined);
  const overlays = readFileSync(new URL('./styles/overlays.css', import.meta.url), 'utf8');
  assert.match(overlays, /\.workspace-notices \{[^}]*left: var\(--act-notices-left, 20px\);/);
});

test('QUEUE-13: on a card in Needs me the card mark is drawn in neutral ink, never a tone that reads as amber', () => {
  const css = readFileSync(new URL('./styles/agent-messages.css', import.meta.url), 'utf8');
  assert.match(css, /\.map-card\[data-tier\] \.item-indicators \.card-agent-messages,\s*\.map-card\[data-tier\] \.item-indicators \.card-agent-messages\[data-armed\] \{\s*color: var\(--act-ink-dim\);/);
});

test('QUEUE-02: the queue button’s tooltip says what it is and how many wait or go when the agent finishes', async () => {
  const { queueTooltip } = await import('./agent-messages-view.ts');
  assert.equal(queueTooltip(undefined, 'Claude'), 'Queued messages');
  assert.equal(queueTooltip(view([message('a'), message('b'), message('c', { armedAt: '2026-11-29T10:00:00.000Z' })]), 'Claude'), 'Queued messages · 2 waiting, 1 goes when Claude finishes');
  assert.equal(queueTooltip(view([message('a', { armedAt: '2026-11-29T10:00:00.000Z' }), message('b', { armedAt: '2026-11-29T10:00:00.000Z' })]), 'Claude'), 'Queued messages · 2 go when Claude finishes');
  assert.equal(queueTooltip(view([message('a', { armedAt: '2026-11-29T10:00:00.000Z' })], { condition: 'asking' }), 'Claude'), 'Queued messages · 1 held');
});

test('QUEUE-07: an armed message held by background work at a turn end says so, and the tooltip counts it as held', async () => {
  const { holdOf } = await import('../../../packages/core/agent-messages.ts');
  const { queueTooltip } = await import('./agent-messages-view.ts');
  assert.deepEqual(holdOf('working', 'Claude', 3), { kind: 'background', banner: 'Goes when Claude’s background work ends · 3 running' });
  assert.equal(holdOf('working', 'Claude'), undefined);
  assert.equal(queueTooltip(view([message('a', { armedAt: '2026-11-29T10:00:00.000Z' })], { condition: 'working', backgroundWork: 3 }), 'Claude'), 'Queued messages · 1 held');
  assert.equal(cornerState(view([message('a', { armedAt: '2026-11-29T10:00:00.000Z' })], { condition: 'working', backgroundWork: 3 }), 'Claude').armed?.held, true);
});

test('QUEUE-03, AGENT-HANDOFF-01: a message the table queued is labelled as ACT’s; the person’s own are not', async () => {
  const { messageOrigin } = await import('./agent-messages-view.ts');
  assert.equal(messageOrigin(message('a', { fromTable: true })), 'From ACT');
  assert.equal(messageOrigin(message('b')), undefined);
});
