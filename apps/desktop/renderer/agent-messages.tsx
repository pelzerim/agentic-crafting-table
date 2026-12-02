import { useEffect, useRef, useState } from 'react';
import { useCloseOnRightClick } from './right-click-dismissal.ts';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { agentMessageCounts, agentMessageCue, agentMessageState, holdOf, sendNowRefusal } from '../../../packages/core/agent-messages.ts';
import { armButtonTitle, composerAction, cornerState, dragOrder, messageOrigin, noticesLeft, pollDelay, queueTooltip, rowMove } from './agent-messages-view.ts';
import { GutterTip } from './gutter-tip.tsx';
import type { AgentMessage, AgentMessagesView } from '../../../packages/core/agent-messages.ts';
import type { JsonObject, NativeTerminalOptions } from '../../../src/resource-plugins/types.ts';
import { PixelGlyph } from './ui/pixel-glyph.tsx';
import { InlineConfirm } from './settings-ui.tsx';

type Reply = AgentMessagesView & { goalQuestion?: string; askingQuestion?: string };

/** The item's queued messages, read while its view is open, as often as `pollDelay` says for what the last read found. */
export function useAgentMessages(messages: NativeTerminalOptions['messages'], active: boolean, open: boolean) {
  const [view, setView] = useState<Reply>(), [error, setError] = useState(''), [revision, refresh] = useState(0);
  const cadence = pollDelay(view, open);
  useEffect(() => {
    if (!active || !messages) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      let next: Reply | undefined;
      try { next = await messages.run({ operation: 'list' }) as unknown as Reply; if (!cancelled) { setView(next); setError(''); } }
      catch (failure) { if (!cancelled) setError((failure as Error).message); }
      const wait = pollDelay(next, open);
      if (!cancelled && wait !== undefined) timer = setTimeout(() => { void read(); }, wait);
    };
    void read(); return () => { cancelled = true; clearTimeout(timer); };
  }, [active, messages, open, cadence, revision]);
  const run = async (input: JsonObject) => {
    const next = await messages!.run(input) as unknown as Reply;
    setView(next); setError(''); refresh(value => value + 1);
    return next;
  };
  return { view, error, setError, run };
}

/** While `active`, keeps the bottom-left notices clear of the corner control and the open popover, which move with the
 * view; the notices go back when the view closes. */
export function useNoticesAside(active: boolean, open: boolean, button: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const place = () => {
      const parts = [button.current, open ? button.current?.closest('.native-terminal')?.querySelector('.agent-messages-editor') : null].filter((part): part is Element => Boolean(part));
      const left = noticesLeft(parts.map(part => part.getBoundingClientRect()), { width: innerWidth, height: innerHeight });
      if (left === undefined) root.style.removeProperty('--act-notices-left'); else root.style.setProperty('--act-notices-left', `${left}px`);
    };
    place();
    const timer = setInterval(place, 400);
    return () => { clearInterval(timer); root.style.removeProperty('--act-notices-left'); };
  }, [active, open, button]);
}

/** The corner control in the view's bottom gutter (QUEUE-02): a faint glyph while nothing is queued. */
export function AgentMessagesButton({ view, open, toggle, button, name }: { view?: AgentMessagesView; open: boolean; toggle(): void; button: RefObject<HTMLButtonElement | null>; name: string }) {
  const corner = cornerState(view, name);
  return <GutterTip text={queueTooltip(view, name)} open={open}><button ref={button} type="button" className="agent-messages-button" data-queued={corner.count ? true : undefined} aria-expanded={open} aria-haspopup="dialog"
    aria-label={corner.label} onClick={toggle}>
    <PixelGlyph name="queue" size={12} />
    {corner.count ? <span className="agent-messages-count">{corner.count}</span> : null}
    {corner.armed && <span className="agent-messages-armed" data-held={corner.armed.held || undefined}><PixelGlyph name="hourglass" />{corner.armed.text}</span>}
  </button></GutterTip>;
}

const editKey = (event: ReactKeyboardEvent) => composerAction(event) !== undefined;

/** The editor popover anchored to the corner (QUEUE-03): non-modal, the terminal keeps its size. */
export function AgentMessagesEditor({ view, run, error, name, close, draft, setDraft }: {
  view?: Reply; run(input: JsonObject): Promise<Reply>; error: string; name: string; close(): void; draft: string; setDraft(draft: string): void;
}) {
  const [editing, setEditing] = useState<{ id: string; text: string }>(), [failure, setFailure] = useState(''), [question, setQuestion] = useState<{ id: string; kind: 'goal' | 'asking'; text: string; askingConfirmed: boolean }>();
  const [goalConfirmed, setGoalConfirmed] = useState(false), [now, setNow] = useState(Date.now()), [order, setOrder] = useState<string[]>();
  const composer = useRef<HTMLTextAreaElement>(null), list = useRef<HTMLOListElement>(null);
  /** The edit in progress, read by its blur: Escape clears it first, so a cancelled edit is never saved. */
  const edit = useRef<{ id: string; text: string } | undefined>(undefined);
  const startEdit = (next?: { id: string; text: string }) => { edit.current = next; setEditing(next); };
  useEffect(() => { composer.current?.focus(); }, []);
  useCloseOnRightClick(close);
  const counting = view?.messages.some(message => message.sendAfter && Date.parse(message.sendAfter) > now);
  useEffect(() => { if (!counting) return; const timer = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(timer); }, [counting]);
  useEffect(() => { setNow(Date.now()); }, [view]);
  const act = async (input: JsonObject) => {
    try { const next = await run(input); setFailure(''); return next; } catch (problem) { setFailure((problem as Error).message); return undefined; }
  };
  const add = async (armed: boolean) => {
    const text = draft.trim();
    if (!text) return;
    if (await act({ operation: 'add', text, ...(armed ? { armed: true } : {}) })) { setDraft(''); composer.current?.focus(); }
  };
  /** A goal's question is asked once per open editor; "may still be asking" on every send it applies to. */
  const send = async (message: AgentMessage, confirmed: { goal: boolean; asking: boolean } = { goal: goalConfirmed, asking: false }) => {
    const next = await act({ operation: 'send', id: message.id, ...(confirmed.goal ? { goalConfirmed: true } : {}), ...(confirmed.asking ? { askingConfirmed: true } : {}) });
    if (next?.askingQuestion) setQuestion({ id: message.id, kind: 'asking', text: next.askingQuestion, askingConfirmed: false });
    else if (next?.goalQuestion) setQuestion({ id: message.id, kind: 'goal', text: next.goalQuestion, askingConfirmed: confirmed.asking });
  };
  const save = async () => {
    const current = edit.current;
    if (!current) return;
    startEdit(undefined);
    const text = current.text.trim(), message = view?.messages.find(entry => entry.id === current.id);
    if (text && message && text !== message.text) await act({ operation: 'edit', id: current.id, text });
  };
  const move = (id: string, by: number) => {
    const index = view?.messages.findIndex(message => message.id === id) ?? -1, to = index + by;
    if (index < 0 || !view || to < 0 || to >= view.messages.length) return;
    void act({ operation: 'move', id, index: to });
  };
  const drag = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (event.button !== 0 || !view) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    let ids = view.messages.map(message => message.id);
    setOrder(ids);
    const target = event.currentTarget;
    const moved = (pointer: PointerEvent) => {
      const rows = [...list.current?.querySelectorAll<HTMLElement>(':scope > li[data-id]') ?? []];
      const over = rows.findIndex(row => { const box = row.getBoundingClientRect(); return pointer.clientY < box.top + box.height / 2; });
      const next = dragOrder(ids, id, over);
      if (next.join() === ids.join()) return;
      ids = next; setOrder(ids);
    };
    const ended = () => {
      target.removeEventListener('pointermove', moved); target.removeEventListener('pointerup', ended); target.removeEventListener('pointercancel', ended);
      const index = ids.indexOf(id);
      setOrder(undefined);
      if (index !== view.messages.findIndex(message => message.id === id)) void act({ operation: 'move', id, index });
    };
    target.addEventListener('pointermove', moved); target.addEventListener('pointerup', ended); target.addEventListener('pointercancel', ended);
  };
  const messages = order && view ? order.flatMap(id => view.messages.filter(message => message.id === id)) : view?.messages ?? [];
  const hold = view && holdOf(view.condition, name, view.backgroundWork), refusal = view && sendNowRefusal(view.condition, name, view.atPrompt);
  const armedCount = view ? agentMessageCounts(view).armed : 0;
  return <div className="agent-messages-editor" role="dialog" aria-label={`Queued messages for ${name}`} data-shortcuts="off"
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); }
    }}>
    <div className="agent-messages-head">
      <PixelGlyph name="queue" size={12} /><h4>Queued for {name}</h4><span className="agent-messages-head-count">{view?.messages.length ?? 0}</span>
      <label className="agent-messages-order" title="Every message is armed and sent top to bottom, one per turn">
        <input type="checkbox" role="switch" checked={view?.sendInOrder ?? false} disabled={!view} onChange={event => { void act({ operation: 'order', sendInOrder: event.target.checked }); }} />Automatically send</label>
      <button type="button" className="agent-messages-icon" aria-label="Close queued messages" title="Close" onClick={close}><PixelGlyph name="close" /></button>
    </div>
    <div className="agent-messages-main">
      {hold && armedCount > 0 && <div className="agent-messages-banner" role="status"><PixelGlyph name={hold.kind === 'asking' ? 'asking' : 'info'} /><span>{hold.banner}</span></div>}
      {(failure || error) && <div className="agent-messages-error" role="alert">{failure || error}</div>}
      {question && <div className="agent-messages-confirm"><InlineConfirm message={question.text} confirmLabel={question.kind === 'asking' ? 'Send anyway' : 'Send'} keepLabel="Keep" cancel={() => setQuestion(undefined)}
        confirm={() => {
          const message = view?.messages.find(entry => entry.id === question.id), goal = goalConfirmed || question.kind === 'goal';
          setQuestion(undefined); if (goal) setGoalConfirmed(true);
          if (message) void send(message, { goal, asking: question.kind === 'asking' || question.askingConfirmed });
        }} /></div>}
      <ol className="agent-messages-list" ref={list}>
        {!messages.length && <li className="agent-messages-empty">Nothing queued. Write something for {name} below; send it now, or arm it to go when {name} finishes its turn.</li>}
        {view && messages.map((message, index) => {
          const state = agentMessageState(view, message), locked = state === 'sending', countdown = Boolean(message.sendAfter && Date.parse(message.sendAfter) > now);
          const cue = agentMessageCue(view, message, now, name), armedByOrder = view.sendInOrder && !message.armedAt && state !== 'failed';
          return <li key={message.id} data-id={message.id} className="agent-messages-row" data-state={countdown ? 'countdown' : state} data-held={state === 'armed' && hold ? true : undefined} data-dragging={order && order.indexOf(message.id) !== view.messages.findIndex(entry => entry.id === message.id) || undefined}
            aria-label={`Message ${index + 1} of ${messages.length}`}
            onKeyDown={event => { const by = rowMove(event, false); if (by) { event.preventDefault(); move(message.id, by); } }}>
            <button type="button" className="agent-messages-grip" aria-label={`Move message ${index + 1}. Up and Down arrows move it`} disabled={locked}
              onPointerDown={event => drag(event, message.id)}
              onKeyDown={event => { const by = event.altKey ? undefined : rowMove(event, true); if (by) { event.preventDefault(); event.stopPropagation(); move(message.id, by); } }}><PixelGlyph name="grip" /></button>
            {editing?.id === message.id
              ? <textarea className="agent-messages-edit" aria-label="Edit message" autoFocus value={editing.text} onChange={event => startEdit({ id: message.id, text: event.target.value })}
                onFocus={event => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
                onBlur={() => { void save(); }}
                onKeyDown={event => {
                  if (editKey(event)) { event.preventDefault(); void save(); }
                  else if (event.key === 'Escape') { event.preventDefault(); startEdit(undefined); }
                }} />
              : <button type="button" className="agent-messages-text" title="Click to edit" disabled={locked} onClick={() => startEdit({ id: message.id, text: message.text })}>{message.text}</button>}
            <div className="agent-messages-foot">
              {messageOrigin(message) && <span className="view-chip agent-messages-origin">{messageOrigin(message)}</span>}
              <span className="agent-messages-cue" title={cue || undefined}>{state === 'sending' ? <PixelGlyph name="spinner" /> : state === 'failed' ? <PixelGlyph name="cross" /> : state === 'armed' ? <PixelGlyph name="hourglass" /> : null}<span>{cue}</span></span>
              {countdown && <button type="button" className="agent-messages-action" onClick={() => { void act({ operation: 'wait', id: message.id }); }}>Wait for next turn</button>}
              <button type="button" className="agent-messages-action" disabled={locked || Boolean(refusal)} title={refusal || `Type it into ${name} now`} onClick={() => { void send(message); }}>
                <PixelGlyph name={state === 'failed' ? 'retry' : 'send'} /><span>{state === 'failed' ? 'Retry now' : 'Send now'}</span></button>
              <button type="button" className="agent-messages-action" aria-pressed={Boolean(message.armedAt) && state !== 'failed'} disabled={locked || armedByOrder} title={armButtonTitle(view, message, name)}
                onClick={() => { void act({ operation: message.armedAt && state !== 'failed' ? 'disarm' : 'arm', id: message.id }); }}><PixelGlyph name="send-next" /><span>When finished</span></button>
              <button type="button" className="agent-messages-icon agent-messages-delete" aria-label="Delete message" title="Delete" disabled={locked} onClick={() => { void act({ operation: 'remove', id: message.id }).then(() => composer.current?.focus()); }}><PixelGlyph name="close" /></button>
            </div>
          </li>;
        })}
      </ol>
    </div>
    <div className="agent-messages-compose">
      <textarea ref={composer} rows={2} value={draft} aria-label="New queued message" placeholder="A message for later… (several lines are fine)" onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { const action = composerAction(event); if (action) { event.preventDefault(); void add(action === 'add-armed'); } }} />
      <div className="agent-messages-compose-actions"><span className="agent-messages-keys">Cmd+Enter adds</span>
        <button type="button" className="agent-messages-action" disabled={!draft.trim()} onClick={() => { void add(true); }}><PixelGlyph name="send-next" /><span>Add, when finished</span></button>
        <button type="button" className="agent-messages-action" data-primary disabled={!draft.trim()} onClick={() => { void add(false); }}><PixelGlyph name="plus" size={12} /><span>Add</span></button></div>
    </div>
  </div>;
}

