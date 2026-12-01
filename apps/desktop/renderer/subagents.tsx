import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { groupSubagentRows, subagentsButton } from '../../../packages/core/subagent-handoff.ts';
import { finishedGroupKey, moveButton, subagentsTooltip } from './subagents-view.ts';
import { GutterTip } from './gutter-tip.tsx';
import type { SubagentRow } from '../../../packages/core/subagent-handoff.ts';
import type { NativeTerminalOptions } from '../../../src/resource-plugins/types.ts';
import { PixelGlyph } from './ui/pixel-glyph.tsx';

/** How often an open agent view reads its subagents again. */
const SUBAGENTS_READ_MS = 5_000;
export type SubagentMoveReply = { moved: boolean; notice?: string };

/** The agent's subagents that can be moved to the map (AGENT-HANDOFF-01), read while its view is open. `moving` is the
 * subagent being moved until the service has answered. */
export function useSubagents(subagents: NativeTerminalOptions['subagents'], active: boolean) {
  const [rows, setRows] = useState<SubagentRow[]>([]), [revision, refresh] = useState(0), [moving, setMoving] = useState<string>();
  useEffect(() => {
    if (!active || !subagents) return;
    let cancelled = false, timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try { const reply = await subagents.run({ operation: 'list' }) as unknown as { subagents: SubagentRow[] }; if (!cancelled) setRows(reply.subagents); }
      catch { /* The list stays as it was; the next read may reach the service. */ }
      if (!cancelled) timer = setTimeout(() => { void read(); }, SUBAGENTS_READ_MS);
    };
    void read(); return () => { cancelled = true; clearTimeout(timer); };
  }, [active, subagents, revision]);
  const move = async (agentId: string) => {
    setMoving(agentId);
    try { return await subagents!.run({ operation: 'move', agentId }) as unknown as SubagentMoveReply; }
    finally { setMoving(undefined); refresh(value => value + 1); }
  };
  return { rows, move, moving };
}

/** The gutter button beside the queue's: the glyph and how many subagents run, dim while none does, also while there are none. */
export function SubagentsButton({ rows, open, toggle, button }: { rows: readonly SubagentRow[]; open: boolean; toggle(): void; button: RefObject<HTMLButtonElement | null> }) {
  const shown = subagentsButton(rows);
  return <GutterTip text={subagentsTooltip(rows)} open={open}><button ref={button} type="button" className="agent-messages-button subagents-button" data-queued={shown.running ? true : undefined} aria-expanded={open} aria-haspopup="dialog"
    aria-label={shown.label} onClick={toggle}>
    <PixelGlyph name="subagent-out" size={12} />
    <span className="agent-messages-count">{shown.running}</span>
  </button></GutterTip>;
}

/** The list the button opens, anchored to it and growing upward: one row per running subagent with Move to the map, then the
 * finished ones under one row, “Finished · N”, closed each time the list opens. */
export function SubagentsPopover({ rows, name, left, move, close, moving }: { rows: readonly SubagentRow[]; name: string; left: number; move(agentId: string): void; close(): void; moving?: string }) {
  const list = useRef<HTMLOListElement>(null), [finishedOpen, setFinishedOpen] = useState(false), { running, finished } = groupSubagentRows(rows);
  useEffect(() => { list.current?.querySelector('button')?.focus(); }, []);
  const subagentRow = (row: SubagentRow) => { const button = moveButton(row.agentId, moving); return <li key={row.agentId} className="subagents-row" data-running={row.running || undefined}>
    <span className="subagents-description" title={row.description}>{row.description}</span>
    <span className="subagents-detail">{row.detail}</span>
    <button type="button" className="agent-messages-action" disabled={button.disabled} aria-busy={button.busy || undefined} onClick={() => move(row.agentId)}>{button.label}</button>
  </li>; };
  const finishedRow = finished && <li key="finished" className="subagents-finished">
    <button type="button" aria-expanded={finishedOpen} onClick={() => setFinishedOpen(!finishedOpen)}
      onKeyDown={event => { const next = finishedGroupKey(finishedOpen, event.key); if (next !== undefined && event.key.startsWith('Arrow')) { event.preventDefault(); setFinishedOpen(next); } }}>
      <PixelGlyph name={finishedOpen ? 'chevron' : 'chevron-right'} />{finished.label}</button>
  </li>;
  return <div className="subagents-popover" role="dialog" aria-label={`Subagents of ${name}`} data-shortcuts="off" data-owns-escape style={{ left }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); } }}>
    <div className="agent-messages-head">
      <PixelGlyph name="subagent-out" size={12} /><h4>Move a subagent to the map</h4>
      <button type="button" className="agent-messages-icon" aria-label="Close subagents" title="Close" onClick={close}><PixelGlyph name="close" /></button>
    </div>
    <ol className="subagents-list" ref={list}>
      {!running.length && <li className="agent-messages-empty">No subagent is running.</li>}
      {running.map(subagentRow)}
      {finishedRow}
      {finished && finishedOpen && finished.rows.map(subagentRow)}
    </ol>
  </div>;
}
