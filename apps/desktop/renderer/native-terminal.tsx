import { sessionInputChunks } from '../../../packages/session-runtime/input-chunks.ts';
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import type { SessionRecord, SessionSnapshot } from '../../../packages/session-runtime/protocol.ts';
import { TerminalSurface } from './terminal.tsx';
import type { TerminalChannel } from './terminal.tsx';
import { performanceMetrics } from './performance.ts';
import { replayTailBytes, terminalPreferences, terminalPreferencesReady } from './terminal-preferences.ts';
import { InlineConfirm } from './settings-ui.tsx';
import { stopNeedsConfirm } from './session-stop.ts';
import { sessionChip } from '../../../src/resource-plugins/state-chips.ts';
import { ErrorBoundary, PanelError, rootErrorOptions } from './error-screen.tsx';
import type { AgentGoalView, AgentPromptStatus, NativeTerminalOptions } from '../../../src/resource-plugins/types.ts';
import { GoalForm, GoalStatus, isGoalRunning } from './agent-goal.tsx';
import { AgentMessagesButton, AgentMessagesEditor, useAgentMessages, useNoticesAside } from './agent-messages.tsx';
import { BoxForm, BoxMenuItems, BoxProgress, BoxWaiting, useBox, useBoxHealthShown } from './box-panel.tsx';
import type { BoxFormKind } from './box-panel.tsx';
import { runBoxes } from './use-boxes.ts';
import type { BoxView } from '../../../src/resource-plugins/items/remote-box/card.ts';
import { boxHealthToggle, setupAgentControl } from '../../../src/resource-plugins/items/remote-box/card.ts';
import { costDetail, costLine } from '../../../packages/remote-boxes/cost.ts';
import type { BoxMenuEntry } from '../../../src/resource-plugins/items/remote-box/card.ts';
import type { AgentProviderId } from '../../../packages/core/settings.ts';
import { PixelGlyph } from './ui/pixel-glyph.tsx';
import { SubagentsButton, SubagentsPopover, useSubagents } from './subagents.tsx';
import { finishedGroupKey, gutterButtons, moveButton, subagentList } from './subagents-view.ts';
import { useAgentViewFeatures } from './agent-view-settings.ts';
import type { SubagentRow } from '../../../packages/core/subagent-handoff.ts';

/** Recent output for a fresh view, sized to the scrollback it can keep; older output is skipped. */
const replayTail = (onBox: boolean) => replayTailBytes(terminalPreferences().scrollback, onBox);

let readsInFlight = 0;
async function readSession(sessionId: string, after: number, onBox: boolean, through?: number) {
  const started = performance.now();
  performanceMetrics.record('terminal.read-inflight', ++readsInFlight);
  try {
    if (after === 0) await terminalPreferencesReady();
    const snapshot = await window.craftingTable.sessionRead(sessionId, after, true, through, after === 0 ? replayTail(onBox) : undefined);
    if (!snapshot.chunks.length) performanceMetrics.record('terminal.empty-read', 1);
    return snapshot;
  } finally { readsInFlight--; performanceMetrics.record('terminal.read', performance.now() - started); }
}

type Consumer = (data: string) => void | Promise<void>;
class NativeChannel implements TerminalChannel {
  id: string;
  history = '';
  sequence = 0;
  running = false;
  readOnly = false;
  private inputDisabled = false;
  private deleted = false;
  private consumption = Promise.resolve();
  private output = new Set<Consumer>();
  private inputs = new Set<() => void>();
  onInput(listener: () => void) { this.inputs.add(listener); return () => { this.inputs.delete(listener); }; }
  private reset = new Set<Consumer>();
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private size?: { cols: number; rows: number };
  private error: (message: string) => void;
  constructor(id: string, error: (message: string) => void) { this.id = id; this.error = error; }
  onOutput(listener: Consumer) { this.output.add(listener); return () => { this.output.delete(listener); }; }
  onReset(listener: Consumer) { this.reset.add(listener); return () => { this.reset.delete(listener); }; }
  consume(snapshot: SessionSnapshot) {
    const next = this.consumption.then(() => this.applySnapshot(snapshot));
    this.consumption = next.catch(() => {}); return next;
  }
  /** Clear the view and start again from a bounded replay of the recording. */
  restart() {
    const next = this.consumption.then(async () => { if (this.deleted) return; this.sequence = 0; await Promise.all([...this.reset].map(listener => listener(''))); });
    this.consumption = next.catch(() => {}); return next;
  }
  private async applySnapshot(snapshot: SessionSnapshot) {
    if (this.deleted) return;
    this.inputDisabled = snapshot.session.readOnly === true;
    const wasRunning = this.running;
    this.running = !this.readOnly && snapshot.session.state === 'running' && snapshot.session.displayThroughSequence === undefined;
    // A view fitted before its process started could not resize the PTY then.
    if (!wasRunning && this.running && this.size && (this.size.cols !== snapshot.session.cols || this.size.rows !== snapshot.session.rows)) this.resize(this.size.cols, this.size.rows);
    if (snapshot.session.recordingDeletedAt) {
      if (!this.deleted) { this.deleted = true; this.sequence = 0; await Promise.all([...this.reset].map(listener => listener(''))); }
      return;
    }
    const gap = this.sequence > 0 && snapshot.firstSequence > this.sequence + 1;
    if (gap && !this.readOnly) performanceMetrics.record('terminal.output-gap', snapshot.firstSequence - this.sequence - 1);
    const data = snapshot.chunks.filter(chunk => chunk.sequence > this.sequence).map(chunk => chunk.data).join('');
    this.sequence = Math.max(this.sequence, snapshot.lastSequence);
    if (data || gap) await Promise.all([...(gap ? this.reset : this.output)].map(listener => listener(data)));
    // Numeric delivery evidence only: a caught-up terminal can still display a
    // provider's unfinished reply. Quiet output alone is not a model failure.
    if (!this.readOnly) performanceMetrics.record('terminal.backlog-chunks', Math.max(0, (snapshot.recordingEnd ?? snapshot.lastSequence) - this.sequence));
  }
  write(data: string, encoding?: 'binary') {
    if (this.running && !this.inputDisabled) {
      const started = performance.now();
      // A large paste arrives as one write; IPC keeps its pieces in order.
      for (const chunk of sessionInputChunks(data)) void window.craftingTable.sessionInput(this.id, chunk, encoding).then(() => { for (const input of this.inputs) input(); }).catch(error => this.error(error.message))
        .finally(() => performanceMetrics.record('terminal.input', performance.now() - started));
    }
  }
  resize(cols: number, rows: number) {
    // A view squeezed below a usable terminal sends no size the supervisor refuses; the last one stands.
    if (cols < 2 || rows < 2) return;
    this.size = { cols, rows }; clearTimeout(this.resizeTimer); this.resizeTimer = setTimeout(() => { if (this.running) void window.craftingTable.sessionResize(this.id, cols, rows).catch(error => this.error(error.message)); }, 80); }
  /** Asks a running full-screen program to redraw: one row shorter, then back. A replay that skipped earlier output cannot rebuild
   * a screen drawn by cursor moves (Codex, Claude Code); their redraw on the size change can. */
  repaint() {
    const size = this.size;
    if (!this.running || !size || size.rows < 2) return;
    clearTimeout(this.resizeTimer);
    void window.craftingTable.sessionResize(this.id, size.cols, size.rows - 1)
      .then(() => new Promise(resolve => setTimeout(resolve, 120)))
      .then(() => window.craftingTable.sessionResize(this.id, size.cols, size.rows))
      .catch(error => this.error((error as Error).message));
  }
  dispose() { clearTimeout(this.resizeTimer); }
}

type TerminalOptions = NativeTerminalOptions;

function SessionMenu({ open, setOpen, resume, resumeDisabled, prompt, promptDisabled, message, goal, messages, subagents, stop, stopDisabled, box, boxEntry, health, setupAgent }: {
  open: boolean; setOpen(open: boolean): void;
  /** Move a subagent to the map (AGENT-HANDOFF-01), while the agent has one: its rows open below the entry. */
  subagents?: { rows: readonly SubagentRow[]; move(agentId: string): void; moving?: string };
  resume?(): void; resumeDisabled: boolean; prompt(): void; promptDisabled: boolean; message: string; goal?(): void; messages?(): void; stop(): void; stopDisabled: boolean;
  box?: BoxView; boxEntry?(entry: BoxMenuEntry['id']): void;
  /** Show or Hide box health, while the box has health to hide. */
  health?: { shown: boolean; toggle(): void };
  /** Show or Hide box setup agent, while the box has one. */
  setupAgent?: { label: string; run(): void };
}) {
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const [subagentsShown, setSubagentsShown] = useState(false), [groupsShown, setGroupsShown] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { if (!open) { setSubagentsShown(false); setGroupsShown(new Set()); } }, [open]);
  const grouped = subagentList(subagents?.rows ?? []);
  const showGroup = (key: string, shown: boolean) => setGroupsShown(current => { const next = new Set(current); if (shown) next.add(key); else next.delete(key); return next; });
  const subagentItem = (row: SubagentRow) => { const button = moveButton(row.agentId, subagents!.moving); return <button key={row.agentId} role="menuitem" disabled={button.disabled} aria-busy={button.busy || undefined} onClick={() => { close(true); subagents!.move(row.agentId); }}>{row.description}<small>{button.busy ? button.label : row.detail}</small></button>; };
  const close = (focus = false) => { setOpen(false); if (focus) trigger.current?.focus(); };
  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const anchor = trigger.current!.getBoundingClientRect(), panel = menu.current!;
      panel.style.left = `${Math.max(8, Math.min(anchor.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.top = `${Math.max(8, Math.min(anchor.bottom + 6, innerHeight - panel.offsetHeight - 8))}px`;
    };
    fit(); menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside, true); window.addEventListener('resize', fit);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', fit); };
  }, [open, setOpen]);
  return <><button ref={trigger} aria-label="Agent session menu" aria-haspopup="menu" aria-expanded={open}
    onClick={() => setOpen(!open)} onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); } }}>Session ▾</button>
    {open && createPortal(<div ref={menu} className="native-session-menu" role="menu" aria-label="Agent session actions" data-shortcuts="off"
      onPointerDown={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); close(true); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
        if (event.key === 'Tab') { close(true); return; }
        const buttons = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }
      }}>
      <button role="menuitem" disabled={resumeDisabled || !resume} onClick={() => { close(true); resume?.(); }}>Resume / reconnect</button>
      {goal && <button role="menuitem" onClick={() => { close(); goal(); }}>Goal…</button>}
      {messages && <button role="menuitem" onClick={() => { close(); messages(); }}>Queued messages…</button>}
      {subagents && subagents.rows.length > 0 && <>
        <button role="menuitem" aria-haspopup="menu" aria-expanded={subagentsShown} onClick={() => setSubagentsShown(!subagentsShown)}>Move a subagent to the map</button>
        {subagentsShown && <div className="native-session-submenu" role="group" aria-label="Move a subagent to the map">
          {grouped.summary && <p>{grouped.summary}</p>}
          {grouped.running.map(subagentItem)}
          {grouped.groups.map(group => { const shown = groupsShown.has(group.key); return <Fragment key={group.key}>
            <button role="menuitem" aria-haspopup="menu" aria-expanded={shown} onClick={() => showGroup(group.key, !shown)}
              onKeyDown={event => { const next = finishedGroupKey(shown, event.key); if (next !== undefined && event.key.startsWith('Arrow')) { event.preventDefault(); showGroup(group.key, next); } }}>{group.label}</button>
            {shown && <div className="native-session-submenu" role="group" aria-label={group.label}>{group.rows.map(subagentItem)}</div>}
          </Fragment>; })}
        </div>}
      </>}
      <button role="menuitem" disabled={promptDisabled} aria-describedby="agent-prompt-explanation" onClick={() => { close(true); prompt(); }}>Add system prompt</button>
      <p id="agent-prompt-explanation">{message}</p>
      {box && boxEntry && <><hr /><BoxMenuItems box={box} part="changes" choose={entry => { close(true); boxEntry(entry); }} /></>}
      {health && <button role="menuitem" onClick={() => { close(true); health.toggle(); }}>{health.shown ? 'Hide box health' : 'Show box health'}</button>}
      {setupAgent && <button role="menuitem" onClick={() => { close(true); setupAgent.run(); }}>{setupAgent.label}</button>}
      <hr />
      <button role="menuitem" className="session-stop" disabled={stopDisabled} onClick={() => { close(true); stop(); }}>Stop session</button>
      {box && boxEntry && <BoxMenuItems box={box} part="irreversible" choose={entry => { close(true); boxEntry(entry); }} />}
    </div>, document.body)}
  </>;
}

const thinkingControls: Record<AgentProviderId, { key?: string; hint: string }> = {
  claude: { key: '\x0f', hint: 'Toggle Claude’s transcript (Ctrl+O)' },
  codex: { key: '\x14', hint: 'Toggle Codex’s transcript (Ctrl+T)' },
  pi: { key: '\x14', hint: 'Toggle thinking blocks in Pi (Ctrl+T)' },
  opencode: { key: '\x10', hint: 'Open OpenCode commands (Ctrl+P), then choose Toggle thinking' },
  gemini: { hint: 'In Gemini, open /settings and set Inline Thinking to Full or Off.' },
  grok: { hint: 'In Grok, press Tab to focus scrollback, then press Ctrl+E to toggle thinking blocks.' },
};

function ThinkingControl({ provider, disabled, send }: { provider: string; disabled: boolean; send(key: string): void }) {
  const popoverId = useId();
  const control = Object.hasOwn(thinkingControls, provider) ? thinkingControls[provider as AgentProviderId] : undefined;
  if (!control) return null;
  const key = control.key;
  return <>
    <button type="button" className="terminal-thinking nodrag" aria-label="Thinking details" title={control.hint}
      disabled={disabled} popoverTarget={key ? undefined : popoverId}
      onClick={key ? event => { event.stopPropagation(); send(key); } : undefined}>
      <PixelGlyph name="file" size={12} />
    </button>
    {!key && <div id={popoverId} popover="auto" className="terminal-thinking-help" data-shortcuts="off">{control.hint}</div>}
  </>;
}

function NativeTerminal({ sessionId, active, options }: { sessionId: string; active: boolean; options: TerminalOptions & { toolbar?: HTMLElement } }) {
  useLayoutEffect(() => { performanceMetrics.record('terminal.commit', 1); });
  const [session, setSession] = useState<SessionRecord>(), [error, setError] = useState(''), [readError, setReadError] = useState(''), [truncated, setTruncated] = useState(false);
  const [skipped, setSkipped] = useState(false), [replaying, setReplaying] = useState(true);
  const [busy, setBusy] = useState(false);
  const [recordingRevision, refreshRecording] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false), [promptStatus, setPromptStatus] = useState<AgentPromptStatus>();
  const [promptError, setPromptError] = useState('');
  const [launchLabel, setLaunchLabel] = useState(options.launchLabel);
  const terminalContent = useRef<HTMLDivElement>(null);
  useEffect(() => options.observeLaunchLabel?.(setLaunchLabel), [options.observeLaunchLabel]);
  const [goal, setGoal] = useState<AgentGoalView>(), [goalOpen, setGoalOpen] = useState(false), [goalRevision, refreshGoal] = useState(0);
  const { box, refresh: refreshBox } = useBox(options.boxId), [boxForm, setBoxForm] = useState<BoxFormKind>();
  const [messagesOpen, setMessagesOpen] = useState(false), [messageDraft, setMessageDraft] = useState(''), messagesButton = useRef<HTMLButtonElement>(null);
  // Settings → Agents → In the agent's view: a feature switched off takes its button, popover and menu entry with it.
  const features = useAgentViewFeatures(), queueMessages = features.messageQueue ? options.messages : undefined, subagentOptions = features.subagents ? options.subagents : undefined;
  const agentMessages = useAgentMessages(queueMessages, active, messagesOpen);
  useNoticesAside(Boolean(queueMessages) && active, messagesOpen, messagesButton);
  const closeMessages = () => { setMessagesOpen(false); messagesButton.current?.focus(); };
  // The subagents popover and the queue's are open one at a time.
  const [subagentsOpen, setSubagentsOpen] = useState(false), subagentsButton = useRef<HTMLButtonElement>(null);
  const subagents = useSubagents(subagentOptions, active);
  const gutter = gutterButtons({ queue: Boolean(queueMessages), subagents: Boolean(subagentOptions) });
  useEffect(() => { if (!queueMessages) setMessagesOpen(false); if (!gutter.includes('subagents')) setSubagentsOpen(false); }, [queueMessages, gutter.join()]);
  const closeSubagents = () => { setSubagentsOpen(false); subagentsButton.current?.focus(); };
  // A refusal is shown as an error; a move that went ahead with a caveat as a status line.
  const [handoffStatus, setHandoffStatus] = useState('');
  const moveSubagent = (agentId: string) => {
    const description = subagents.rows.find(row => row.agentId === agentId)?.description ?? 'the subagent';
    setHandoffStatus(`Moving “${description}” to the map…`);
    void action(async () => {
      try { const reply = await subagents.move(agentId); setHandoffStatus(reply.moved ? reply.notice ?? '' : ''); if (!reply.moved) setError(reply.notice ?? 'Nothing was moved.'); }
      catch (error) { setHandoffStatus(''); throw error; }
      finally { setSubagentsOpen(false); }
    });
  };
  const onBox = Boolean(options.boxId);
  const [healthShown, setHealthShown] = useBoxHealthShown(options.boxId);
  const boxEntry = (entry: BoxMenuEntry['id']) => {
    if (!box) return;
    if (entry === 'start' || entry === 'stop') { void action(async () => { await runBoxes({ operation: entry, boxId: box.id }); refreshBox(); }); return; }
    setBoxForm(entry);
  };
  const metadata = useRef(''), opening = useRef(true);
  const channel = useMemo(() => new NativeChannel(sessionId, setError), [sessionId]);
  useEffect(() => () => channel.dispose(), [channel]);
  useEffect(() => { if (!active) { setMenuOpen(false); setMessagesOpen(false); setSubagentsOpen(false); } else opening.current = true; }, [active]);
  useEffect(() => {
    if (!active || !options.prompt || (!menuOpen && promptStatus?.state !== 'queued')) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      let pending = promptStatus?.state === 'queued';
      try {
        const next = await options.prompt!('status');
        if (cancelled) return;
        setPromptError(''); pending = next.state === 'queued';
        setPromptStatus(previous => previous?.state === next.state && previous.message === next.message ? previous : next);
      } catch (error) { if (!cancelled) setPromptError((error as Error).message); }
      if (!cancelled && pending) timer = setTimeout(() => { void read(); }, 1000);
    };
    void read(); return () => { cancelled = true; clearTimeout(timer); };
  }, [active, menuOpen, options.prompt, promptStatus?.state]);
  // A running goal is read again while the view is open; an ended one, or none, only when the view opens or changes it.
  useEffect(() => {
    if (!active || !options.goal) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const next = await options.goal!.read().catch(() => undefined);
      if (cancelled) return;
      setGoal(next);
      if (isGoalRunning(next)) timer = setTimeout(() => { void read(); }, 5000);
    };
    void read(); return () => { cancelled = true; clearTimeout(timer); };
  }, [active, options.goal, goalRevision]);
  useEffect(() => {
    let cancelled = false;
    const deleted = window.craftingTable.onRecordingDeleted(id => {
      if (id === sessionId) { refreshRecording(value => value + 1); }
    });
    // A disconnected desktop may have missed a deletion notification.
    const connected = window.craftingTable.onConnection(status => {
      if (status === 'connected') void window.craftingTable.sessionRead(sessionId, Number.MAX_SAFE_INTEGER, true).then(snapshot => {
        if (!cancelled && snapshot.session.recordingDeletedAt) { refreshRecording(value => value + 1); }
      }).catch(() => {});
    });
    return () => { cancelled = true; deleted(); connected(); };
  }, [sessionId]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false, repainted = false, timer: ReturnType<typeof setTimeout>, idleReads = 0, reading = false, interactiveUntil = 0, caughtUp = false, again = false, watched = false;
    // A retained view missed output while inactive. Catch up page by page, but
    // once the backlog exceeds a fresh view's replay, restart from that replay.
    let behind = channel.sequence > 0 ? 0 : undefined;
    const read = async () => {
      if (cancelled || reading) return;
      reading = true;
      let more = false;
      try {
        const snapshot = await readSession(sessionId, channel.sequence, onBox).catch(error => {
          if (opening.current && options.startWhenStopped && (error as { code?: string }).code === 'SESSION_NOT_FOUND') return undefined;
          throw error;
        });
        if (cancelled) return;
        const ended = !snapshot || ['exited', 'failed', 'lost'].includes(snapshot.session.state);
        const retired = Boolean(snapshot?.session.archivedAt || snapshot?.session.recordingDeletedAt);
        if (opening.current && options.startWhenStopped && ended && !retired && options.resume) { opening.current = false; void action(options.resume); return; }
        opening.current = false;
        if (!snapshot) return;
        setReadError('');
        // Session metadata rarely changes. Output belongs to xterm, not React state.
        const encoded = JSON.stringify(snapshot.session);
        if (encoded !== metadata.current) { metadata.current = encoded; setSession(snapshot.session); }
        setTruncated(snapshot.truncated);
        if (snapshot.replayFrom) { setSkipped(true); if (!repainted) { repainted = true; setTimeout(() => channel.repaint(), 300); } }
        idleReads = snapshot.chunks.length ? 0 : idleReads + 1;
        if (behind !== undefined) behind += snapshot.chunks.reduce((total, chunk) => total + chunk.data.length, 0);
        if (behind !== undefined && snapshot.hasMore && behind > replayTail(onBox)) { behind = undefined; await channel.restart(); more = true; }
        else {
          if (!snapshot.hasMore) behind = undefined;
          // Replaying bounded pages also recovers bytes missed while the view was closed.
          await channel.consume(snapshot); more = Boolean(snapshot.hasMore);
          if (!more && ['exited', 'failed', 'lost'].includes(snapshot.session.state)) return;
        }
      } catch (error) { if (!cancelled) setReadError((error as Error).message); }
      finally { reading = false; if (!more && !caughtUp) { caughtUp = true; setReplaying(false); } }
      // Watched sessions announce new output, so the poll only backs up a missed
      // notification; an unwatched one keeps a short response window after input.
      const delay = more || again ? 0 : !watched && performance.now() < interactiveUntil ? 16 : Math.min(100, 16 * (idleReads + 1));
      again = false;
      if (!cancelled) timer = setTimeout(() => { void read(); }, delay);
    };
    const wake = () => { idleReads = 0; clearTimeout(timer); if (reading) again = true; else void read(); };
    const offActivity = window.craftingTable.onSessionActivity(sessionIds => { if (sessionIds.includes(sessionId)) wake(); });
    void window.craftingTable.sessionAttach(sessionId).then(() => { if (!cancelled) watched = true; }, () => {});
    const offInput = channel.onInput(() => {
      // Wake the idle poll on input, then keep a short response window for the
      // CLI's redraw. One reader drains output in order; wheel bursts cannot
      // create overlapping reads or wait out the 100ms idle backoff.
      interactiveUntil = performance.now() + 300; wake();
    });
    void read(); return () => { cancelled = true; clearTimeout(timer); offInput(); offActivity(); void window.craftingTable.sessionDetach(sessionId).catch(() => {}); };
  }, [active, sessionId, channel, recordingRevision]);
  const action = async (run: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await run(); } catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  };
  const [confirmStop, setConfirmStop] = useState(false);
  const stop = () => { setConfirmStop(false); void action(() => window.craftingTable.sessionStop(sessionId)); };
  const requestStop = async () => {
    const activity = options.agentMenu && session ? await window.craftingTable.workspaceRead().then(({ state }) => state.nodes.find(node => node.id === session.nodeId)?.activity, () => undefined) : undefined;
    if (stopNeedsConfirm(session, Boolean(options.agentMenu), activity)) setConfirmStop(true); else stop();
  };
  const state = sessionChip(session?.state, Boolean(session?.stopRequestedAt));
  const stopDisabled = busy || !session || !['starting', 'running'].includes(session.state) || !!session.stopRequestedAt;
  const toolbar = <div className="terminal-status">
      <span className="view-chip terminal-state" data-tone={state.tone}>{state.label}</span>
      {box?.costEstimate && <small className="terminal-cost" title={costDetail(box.costEstimate)}>{costLine(box.costEstimate)}</small>}
      {launchLabel && <small className="terminal-launch" title={options.observeLaunchLabel ? 'Provider, model and effort this session runs on now' : 'Launch provider and model; the native session may change its model'}>{launchLabel}</small>}
      <span className="terminal-directory" title={session?.cwd}>{session?.cwd}</span>
      {truncated && <small title="This older session only retained its last output">Partial recording</small>}
      {skipped && !session?.recordingDeletedAt && <small title="Only the most recent output was replayed into this view. The full recording is kept.">Earlier output skipped</small>}
      {session?.recordingDeletedAt && <small>Recording deleted</small>}
      {options.agentMenu ? <>
        {options.resume && session && ['lost', 'failed'].includes(session.state) && <button disabled={busy} onClick={() => { void action(options.resume!); }}>Resume</button>}
        <SessionMenu open={active && menuOpen} setOpen={setMenuOpen}
          resume={options.resume && (() => { void action(options.resume!); })} resumeDisabled={busy}
          prompt={() => { void action(async () => setPromptStatus(await options.prompt!('queue'))); }}
          promptDisabled={busy || !options.prompt || session?.state !== 'running' || !!session.stopRequestedAt || promptStatus?.state === 'queued' || promptStatus?.state === 'unavailable'}
          message={options.prompt ? promptStatus?.message ?? 'Adds the workbench guide and current project context with your next prompt. Claude’s own system instructions stay intact.' : 'Adding context to a running session is available for Claude and Codex.'}
          goal={options.goal && (() => setGoalOpen(true))}
          messages={queueMessages && (() => { setSubagentsOpen(false); setMessagesOpen(true); })}
          subagents={subagentOptions && { rows: subagents.rows, move: moveSubagent, moving: subagents.moving }}
          stop={() => { void requestStop(); }} stopDisabled={stopDisabled} box={box} boxEntry={boxEntry}
          health={box && boxHealthToggle(box) ? { shown: healthShown, toggle: () => setHealthShown(!healthShown) } : undefined}
          setupAgent={box && setupAgentControl(box) ? { label: setupAgentControl(box)!.label, run: () => { void action(async () => { await runBoxes({ operation: setupAgentControl(box)!.operation, boxId: box.id }); refreshBox(); }); } } : undefined} />
      </> : <>
        {options.resume && <button disabled={busy || (options.resumeWhenStopped && (!session || ['running', 'starting'].includes(session.state)))} onClick={() => { void action(options.resume!); }}>{options.resumeLabel ?? 'Resume / reconnect'}</button>}
        <span className="terminal-stop-divider" aria-hidden="true" />
        <button className="session-stop" aria-busy={busy || undefined} disabled={stopDisabled} onClick={() => { void requestStop(); }}>Stop session</button>
      </>}
      {options.agentProvider && <ThinkingControl provider={options.agentProvider}
        disabled={session?.state !== 'running' || !!session.stopRequestedAt || !!session.readOnly || session.displayThroughSequence !== undefined}
        send={key => { channel.write(key); terminalContent.current?.querySelector('textarea')?.focus({ preventScroll: true }); }} />}
    </div>;
  return <div className="native-terminal" data-session-state={session?.state ?? 'connecting'} data-agent-messages={gutter.length ? true : undefined}>
    {options.toolbar ? active && createPortal(toolbar, options.toolbar) : toolbar}
    {confirmStop && session?.state === 'running' && !session.stopRequestedAt && <div className="terminal-stop-confirm">
      <InlineConfirm confirmLabel="Stop" keepLabel="Keep running" busy={busy} cancel={() => setConfirmStop(false)} confirm={stop}
        message={<><b>Stop {options.agentName ?? 'the agent'}?</b> The current turn is lost. The conversation and recording are kept, so you can resume later.</>} />
    </div>}
    {(error || readError || promptError) && <div className="terminal-error" role="alert">{error || readError || promptError}</div>}
    {promptStatus && ['queued', 'acknowledged'].includes(promptStatus.state) && <div className="terminal-prompt-status" role="status">{promptStatus.message}</div>}
    {handoffStatus && <div className="terminal-prompt-status" role="status">{handoffStatus}</div>}
    {box && <BoxProgress box={box} healthShown={healthShown} start={() => { void action(async () => { await runBoxes({ operation: 'start', boxId: box.id }); refreshBox(); }); }} />}
    {box && boxForm && <BoxForm box={box} kind={boxForm} close={() => setBoxForm(undefined)} done={() => { setBoxForm(undefined); refreshBox(); }} />}
    {goal && <GoalStatus goal={goal} onBox={Boolean(options.boxId)} />}
    {goalOpen && options.goal && <GoalForm goal={goal} busy={busy} onBox={Boolean(options.boxId)} cancel={() => setGoalOpen(false)}
      start={input => { void action(async () => { await options.goal!.set(input); setGoalOpen(false); refreshGoal(revision => revision + 1); }); }}
      confirm={() => { void action(async () => { await options.goal!.confirm(); setGoalOpen(false); refreshGoal(revision => revision + 1); }); }}
      resume={() => { void action(async () => { await options.goal!.resume(); setGoalOpen(false); refreshGoal(revision => revision + 1); }); }}
      stop={() => { void action(async () => { await options.goal!.stop(); setGoalOpen(false); refreshGoal(revision => revision + 1); }); }} />}
    <div ref={terminalContent} className="terminal-content" aria-busy={replaying || undefined}><TerminalSurface channel={channel} active={active} nativeShiftEnter={options.agentMenu} nativePaste={options.nativePaste} selectionCut={options.selectionCut} readOnly={Boolean(session?.readOnly) || session?.state !== 'running'} /></div>
    {gutter.length > 0 && <div className="agent-messages-gutter">
      {gutter.includes('queue') && <AgentMessagesButton view={agentMessages.view} open={messagesOpen} button={messagesButton} name={options.agentName ?? 'the agent'} toggle={() => { if (messagesOpen) closeMessages(); else { setSubagentsOpen(false); setMessagesOpen(true); } }} />}
      {gutter.includes('subagents') && <SubagentsButton rows={subagents.rows} open={subagentsOpen} button={subagentsButton} toggle={() => { if (subagentsOpen) closeSubagents(); else { setMessagesOpen(false); setSubagentsOpen(true); } }} />}
    </div>}
    {gutter.includes('subagents') && active && subagentsOpen && <SubagentsPopover rows={subagents.rows} name={options.agentName ?? 'the agent'} left={subagentsButton.current?.offsetLeft ?? 0}
      moving={subagents.moving} close={closeSubagents} move={agentId => { moveSubagent(agentId); }} />}
    {queueMessages && active && messagesOpen && <AgentMessagesEditor view={agentMessages.view} run={agentMessages.run} error={agentMessages.error} name={options.agentName ?? 'the agent'}
      close={closeMessages} draft={messageDraft} setDraft={setMessageDraft} />}
  </div>;
}

/** A box agent with no session yet shows its box instead of a terminal, until its launch. */
function TerminalOrBox({ sessionId, active, options }: { sessionId: string; active: boolean; options: TerminalOptions & { toolbar?: HTMLElement } }) {
  const [awaiting, setAwaiting] = useState(Boolean(options.awaitingBox));
  useEffect(() => options.observeAwaitingBox?.(setAwaiting), [options.observeAwaitingBox]);
  return awaiting && options.boxId ? <BoxWaiting boxId={options.boxId} /> : <NativeTerminal sessionId={sessionId} active={active} options={options} />;
}

export function mountNativeTerminal(sessionId: string, container: HTMLElement, options: TerminalOptions = {}) {
  const toolbar = options.inlineToolbar ? undefined : container.closest('[data-expanded-item-id],[data-item-id]')?.querySelector<HTMLElement>('.session-toolbar-slot') ?? undefined;
  const root = createRoot(container, rootErrorOptions); let active = true;
  const render = () => root.render(<ErrorBoundary fallback={(error, reset) => <PanelError error={error} retry={reset} />}><TerminalOrBox sessionId={sessionId} active={active} options={{ ...options, toolbar }} /></ErrorBoundary>);
  render();
  return { setActive(value: boolean) { active = value; render(); }, dispose() { root.unmount(); } };
}

