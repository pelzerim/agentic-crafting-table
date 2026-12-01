import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { BOX_SIZE_NAMES } from '../../../packages/remote-boxes/sizes.ts';
import type { BoxSize } from '../../../packages/remote-boxes/sizes.ts';
import { TERMINATE_MESSAGE, boxCardLine, boxHealthToggle, boxMenuEntries, doctorSummary, setupAgentControl, setupAgentLine } from '../../../src/resource-plugins/items/remote-box/card.ts';
import type { BoxMenuEntry, BoxView } from '../../../src/resource-plugins/items/remote-box/card.ts';
import { sizeLabel } from '../../../src/resource-plugins/items/remote-box/start-form.ts';
import { InlineConfirm } from './settings-ui.tsx';
import type { LeavingBox } from '../../../src/resource-plugins/items/remote-box/leaving.ts';
import { runBoxes, useBoxes } from './use-boxes.ts';
import { BoxWaitStrip, useBoxStrip } from './box-wait.tsx';

/** What the person chose for the boxes of agents leaving the map (BOX-MAP-05); `cancel` cancels the whole action. */
export type BoxLeavingChoice = 'stop' | 'terminate' | 'keep' | 'cancel';
/** Asks what happens to the boxes of the box agents the person takes off the map: Stop box (focused), Terminate box… through
 * the box's own confirmation, or Keep running. Escape cancels the whole action. */
export function BoxLeavingQuestion({ boxes, answer }: { boxes: readonly LeavingBox[]; answer(choice: BoxLeavingChoice): void }) {
  const [terminating, setTerminating] = useState(false), stop = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!terminating) stop.current?.focus(); }, [terminating]);
  const several = boxes.length > 1, goals = boxes.filter(box => box.goalRunning);
  return <div className="box-leaving-question" role="alertdialog" aria-label="What happens to the box" data-owns-escape
    onKeyDown={event => { if (event.key === 'Escape' && !terminating) { event.preventDefault(); event.stopPropagation(); answer('cancel'); } }}>
    <p><b>{several ? `${boxes.map(box => box.title).join(', ')} run on boxes.` : `${boxes[0].title} runs on a box.`}</b> {several ? 'Their boxes keep running until they stop themselves, and their disks cost until the boxes are terminated.' : 'Its box keeps running until it stops itself, and its disk costs until the box is terminated.'}
      {goals.length ? ` ${goals.map(box => box.title).join(', ')}: a goal is running on it and continues if the box keeps running.` : ''}</p>
    {terminating
      ? <InlineConfirm confirmLabel="Terminate box" keepLabel="Keep the box" cancel={() => setTerminating(false)} confirm={() => answer('terminate')}
        message={<><b>Terminate {several ? `these ${boxes.length} boxes` : 'this box'}?</b> {TERMINATE_MESSAGE}{several ? <> Deleted for each: {boxes.map(box => `${box.title}'s machine and disk`).join('; ')}.</> : null}</>} />
      : <div className="terminal-goal-actions">
        <button type="button" ref={stop} onClick={() => answer('stop')}>Stop box</button>
        <button type="button" className="session-stop" onClick={() => setTerminating(true)}>Terminate box…</button>
        <button type="button" onClick={() => answer('keep')}>Keep running</button>
        <button type="button" onClick={() => answer('cancel')}>Cancel</button>
      </div>}
  </div>;
}

export type BoxFormKind = 'resize…' | 'grow…' | 'idle…' | 'terminate…';
/** The record of one box while a view shows it. */
export function useBox(id: string | undefined) {
  const { boxes, refresh } = useBoxes(Boolean(id));
  return { box: id ? boxes.find(box => box.id === id) : undefined, refresh };
}

/** The box entries of the agent's session menu: the changes after the session's own entries, and the irreversible one
 * last, after Stop session, in the same irreversible warm sand (`--act-irreversible-*`), never Needs me amber. */
export function BoxMenuItems({ box, part, choose }: { box: BoxView; part: 'changes' | 'irreversible'; choose(entry: BoxMenuEntry['id']): void }) {
  const entries = boxMenuEntries(box).filter(entry => Boolean(entry.irreversible) === (part === 'irreversible'));
  return <>{entries.map(entry => <button key={entry.id} role="menuitem" className={entry.irreversible ? 'session-stop' : undefined} disabled={entry.disabled} onClick={() => choose(entry.id)}>{entry.label}</button>)}</>;
}

/** The view of an agent placed on a box that has no session yet: the box's progress, the setup agent's last lines and
 * the doctor's, and the person's next step; no terminal until there is a session to show. */
export function BoxWaiting({ boxId }: { boxId: string }) {
  const { box, refresh } = useBox(boxId), [form, setForm] = useState<BoxFormKind>(), [error, setError] = useState(''), strip = useBoxStrip(box);
  const run = (input: Record<string, unknown>) => { setError(''); void runBoxes({ ...input, boxId }).then(refresh, failure => setError((failure as Error).message)); };
  if (!box) return <section className="box-waiting" role="region" aria-label="Waiting for its box"><p>Reading the box…</p></section>;
  const connected = box.state === 'connected', setupAgent = setupAgentControl(box), agentLine = setupAgentLine(box);
  return <section className="box-waiting" role="region" aria-label="Waiting for its box">
    {strip && <BoxWaitStrip strip={strip} />}
    <p><b>The agent starts once its box is set up.</b> {boxCardLine(box) ?? 'Setting up the box'}</p>
    {agentLine && agentLine !== boxCardLine(box) && <p role="status">{agentLine}</p>}
    <BoxProgress box={box} start={() => run({ operation: 'start' })} strip={false} />
    {box.setup?.reason && <p role="status">{box.setup.reason}</p>}
    {box.setup?.lastLines?.length ? <><b>Box setup, last lines</b><pre>{box.setup.lastLines.join('\n')}</pre></> : null}
    <div className="terminal-goal-actions">
      {connected && box.setup?.result === 'stopped' && <button type="button" onClick={() => run({ operation: 'launch-agent' })}>Start the agent anyway</button>}
      {setupAgent && <button type="button" onClick={() => run({ operation: setupAgent.operation })}>{setupAgent.label}</button>}
      <button type="button" className="session-stop" onClick={() => setForm('terminate…')}>Terminate box…</button>
    </div>
    {form && <BoxForm box={box} kind={form} close={() => setForm(undefined)} done={() => { setForm(undefined); refresh(); }} />}
    {error && <p role="alert">{error}</p>}
  </section>;
}

const HEALTH_SHOWN_KEY = 'craft.box.healthShown';
const readHealthShown = (): string[] => { try { const value = JSON.parse(localStorage.getItem(HEALTH_SHOWN_KEY) ?? '[]'); return Array.isArray(value) ? value.filter(entry => typeof entry === 'string') : []; } catch { return []; } };
/** Whether a box's health shows above its agent's terminal, remembered per box in this window's storage; hidden by default. */
export function useBoxHealthShown(boxId: string | undefined): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(() => Boolean(boxId && readHealthShown().includes(boxId)));
  const change = (next: boolean) => {
    if (!boxId) return;
    setShown(next);
    const others = readHealthShown().filter(id => id !== boxId);
    try { localStorage.setItem(HEALTH_SHOWN_KEY, JSON.stringify(next ? [...others, boxId] : others)); } catch { /* the choice lasts for this view */ }
  };
  return [shown, change];
}

/** What the box shows inside its agent's view: the strip of what it waits for (BOX-MAP-08) with its line, the install's last
 * lines while it is made, and the doctor's lines once its setup ended. A met setup's lines behind a launched agent show only
 * when the person asked (`healthShown`). `strip` false leaves the strip to a view that draws its own. */
export function BoxProgress({ box, start, healthShown = false, strip: drawsStrip = true }: { box: BoxView; start(): void; healthShown?: boolean; strip?: boolean }) {
  const shownStrip = useBoxStrip(box), strip = drawsStrip ? shownStrip : undefined;
  const install = (box.state === 'creating' || box.state === 'installing') && box.installLines?.length ? box.installLines : undefined;
  const doctor = box.setup?.result && (!boxHealthToggle(box) || healthShown) ? box.setup.doctor : undefined;
  // A box starts only when the person asks: opening its agent, a restored view or a read never starts it.
  const stopped = (box.state === 'stopped' || box.state === 'interrupted') && !box.operation;
  const agentError = !box.agent?.launchedAt ? box.agent?.error : undefined;
  if (!strip && !install && !doctor && !box.error && !box.signInExpired && !stopped && !agentError && !box.advanceError && !box.agent?.silent) return null;
  return <div className="box-progress" role="status">
    {strip && <BoxWaitStrip strip={strip} />}
    {strip && strip.pose !== 'stopped' && <p>{boxCardLine(box)}</p>}
    {stopped && <p>The box is stopped; it costs only its disk. <button type="button" onClick={start}>Start box</button></p>}
    {install && <><b>Installing</b><pre>{install.slice(-8).join('\n')}</pre></>}
    {doctor && (box.agent?.launchedAt
      ? <><b>{doctorSummary(doctor, box.setup!.result)}</b><pre>{doctor.join('\n')}</pre></>
      : <><b>{box.setup!.result === 'met' ? 'Box set up' : 'Box setup stopped'}</b><pre>{doctor.join('\n')}</pre></>)}
    {box.error && <p role="alert">{box.error}</p>}
    {agentError && <p role="alert">The agent did not start: {agentError}</p>}
    {box.agent?.silent && <><p role="status">Claude on the box has not started{box.agent.silent.waitsFor ? `; it waits for ${box.agent.silent.waitsFor}` : ''}.</p><pre>{box.agent.silent.lines.join('\n')}</pre></>}
    {box.advanceError && <p role="alert">{box.advanceError}</p>}
    {box.signInExpired && <p>The agent's sign-in on the box expired; grant it a new one in Settings → Secrets. <button type="button" onClick={() => { void runBoxes({ operation: 'dismiss-notice', boxId: box.id }); }}>Clear notice</button></p>}
  </div>;
}

/** The forms the box's menu opens in its agent's view: one at a time, closed with Escape. All the person's. */
export function BoxForm({ box, kind, close, done }: { box: BoxView; kind: BoxFormKind; close(): void; done(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [size, setSize] = useState<BoxSize>(box.size), [diskGb, setDiskGb] = useState(box.diskGb), [idleHours, setIdleHours] = useState(Math.round(box.idleMinutes / 6) / 10);
  const run = async (input: Record<string, unknown>) => {
    setBusy(true); setError('');
    try { await runBoxes({ ...input, boxId: box.id }); done(); } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  };
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
  const actions = (submit: string, disabled = false) => <div className="terminal-goal-actions"><button type="button" onClick={close}>Cancel</button><button type="submit" disabled={busy || disabled}>{submit}</button></div>;
  if (kind === 'terminate…') return <div className="terminal-goal-form" data-owns-escape>
    <InlineConfirm confirmLabel="Terminate box" keepLabel="Keep the box" busy={busy} cancel={close} confirm={() => { void run({ operation: 'terminate' }); }}
      message={<><b>Terminate this box?</b> {TERMINATE_MESSAGE}</>} />
    {error && <p role="alert">{error}</p>}
  </div>;
  if (kind === 'resize…') return <form className="terminal-goal-form" aria-label="Change size" data-owns-escape onKeyDown={escape} onSubmit={event => { event.preventDefault(); void run({ operation: 'resize', size }); }}>
    <label>Size<select value={size} onChange={event => setSize(event.target.value as BoxSize)}>{BOX_SIZE_NAMES.map(name => <option key={name} value={name}>{sizeLabel(name)}</option>)}</select></label>
    <p>{box.market === 'spot' ? 'The box stops and its disk moves to a new machine of that size.' : 'The box stops, changes size and starts again.'} The agent's process ends meanwhile; a goal continues afterwards.</p>
    {actions('Change size', size === box.size)}{error && <p role="alert">{error}</p>}
  </form>;
  if (kind === 'grow…') return <form className="terminal-goal-form" aria-label="Grow disk" data-owns-escape onKeyDown={escape} onSubmit={event => { event.preventDefault(); void run({ operation: 'grow', diskGb }); }}>
    <label>Disk (GB)<input type="number" min={box.diskGb} max={16384} step={1} value={diskGb} onChange={event => setDiskGb(Number(event.target.value))} /></label>
    <p>The disk grows while the box runs; it never shrinks. A larger disk costs more while the box exists, also while it is stopped.</p>
    {actions('Grow disk', diskGb <= box.diskGb)}{error && <p role="alert">{error}</p>}
  </form>;
  return <form className="terminal-goal-form" aria-label="Idle time" data-owns-escape onKeyDown={escape} onSubmit={event => { event.preventDefault(); void run({ operation: 'idle', minutes: Math.max(1, Math.round(idleHours * 60)) }); }}>
    <label>Stops itself after (hours idle)<input type="number" min={0.1} max={168} step={0.1} value={idleHours} onChange={event => setIdleHours(Number(event.target.value))} /></label>
    <p>Idle: no input or output, no running goal and no one watching. A stopped box costs only its disk.</p>
    {actions('Set idle time')}{error && <p role="alert">{error}</p>}
  </form>;
}
