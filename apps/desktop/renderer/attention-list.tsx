import { BadgeChips } from './badge-chips.tsx';
import { mapBadges } from '../../../src/graph/badges.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceState } from '../../../packages/core/control.ts';
import type { AttentionHistoryEntry } from '../../../packages/workspace-service/sqlite-store.ts';
import { NEEDS_ME, attentionAge, attentionReceipt, attentionCounts, attentionLabel, attentionReasons, attentionTierInfo, attentionTiers, needsMeButton, orderAttention } from '../../../src/graph/attention.ts';
import type { AttentionCounting, AttentionItem, AttentionOrder } from '../../../src/graph/attention.ts';
import { isArchived, isBelow } from '../../../src/graph/archive.ts';
import { agentSaid } from '../../../packages/core/last-line.ts';
import { RailPanel } from './rail-panel.tsx';
import type { PanelSize } from './rail-panel.tsx';
import { RailDwell, useRailTool } from './rail-state.ts';
import { AttentionHistoryPages } from './attention-history-pages.ts';
import { shortcutKey, useWorkspaceShortcuts } from './shortcuts.ts';
import { ItemIcon } from './icons.tsx';
import { TierCounts, TierMark } from './ui/tier-mark.tsx';
import { AttentionPhrases } from './ui/attention-phrases.tsx';
import { PixelGlyph } from './ui/pixel-glyph.tsx';
import { Button } from './ui/button.tsx';

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
/** Time of day today, weekday and time this week, otherwise the date. */
const short = (at: number) => {
  const date = new Date(at), now = new Date(), days = (now.setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000;
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return days <= 0 ? time : days < 7 ? `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${time}` : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const PANEL_WIDTH = 400;
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}#]+/gu) ?? [];
/** The summary without the parts that only repeat the reason shown above it. */
const freshSummary = (summary: string, reasons: string[]) => {
  const said = new Set(reasons.flatMap(words));
  return summary.split(' · ').filter(part => !words(part).every(word => said.has(word))).join(' · ');
};
/** What the agent last said, or its recap, wins over its status summary; either drops the parts that only repeat the reason. */
const rowSummary = (node: WorkspaceState['nodes'][number] | undefined, reasons: string[]) => agentSaid(node) ?? freshSummary(node?.summary.trim() ?? '', reasons);
const FOCUSABLE = 'button:not(:disabled),[href],[tabindex]:not([tabindex="-1"])';
/** Groups the person folded in Needs me, remembered on this Mac only. */
const FOLDED_KEY = 'craft.needsMe.folded';
const readFolded = (): string[] => { try { const value = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]'); return Array.isArray(value) ? value.filter(entry => typeof entry === 'string') : []; } catch { return []; } };
function useFolded() {
  const [folded, setFolded] = useState(() => new Set(readFolded()));
  const toggle = (group: string) => setFolded(old => {
    const next = new Set(old); if (!next.delete(group)) next.add(group);
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify([...next])); } catch { /* the fold lasts for this window */ }
    return next;
  });
  return { folded, toggle };
}
/** Newest or oldest first within a tier, remembered on this Mac only. */
const ORDER_KEY = 'craft.needsMe.order';
function useTimeOrder() {
  const [time, setTime] = useState<AttentionOrder>(() => { try { return localStorage.getItem(ORDER_KEY) === 'oldest' ? 'oldest' : 'newest'; } catch { return 'newest'; } });
  const flip = () => setTime(old => { const next = old === 'newest' ? 'oldest' : 'newest'; try { localStorage.setItem(ORDER_KEY, next); } catch { /* the order lasts for this window */ } return next; });
  return { time, flip };
}
/** Keys typed into text or a terminal belong there, Escape included. */
const TYPING = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],.terminal-surface,.xterm';
const covers = (panel: DOMRect, card: DOMRect) => {
  const width = Math.min(panel.right, card.right) - Math.max(panel.left, card.left), height = Math.min(panel.bottom, card.bottom) - Math.max(panel.top, card.top);
  return width > 0 && height > 0 && width * height > card.width * card.height / 4;
};

/** Seen Needs me cycles, newest first; scrolling to the end loads the next page. */
function useAttentionHistory(refresh: string) {
  const [pages] = useState(() => new AttentionHistoryPages((offset, limit) => window.craftingTable.attentionHistory(offset, limit), view => setView(view)));
  const [view, setView] = useState(pages.view);
  useEffect(() => { void pages.reload(); }, [refresh, pages]);
  return { ...view, retry: () => void pages.retry(), next: () => void pages.next() };
}

interface AttentionRowsProps { items: AttentionItem[]; muted?: AttentionItem[];
  /** Whether Finished joins the number (Settings → Notifications); it is always listed. */
  counting?: AttentionCounting; state: WorkspaceState; reveal(id: string): void; locate(id: string): void; highlight(id: string | undefined): void; dismiss(id: string, receipt?: ReturnType<typeof attentionReceipt>): unknown; openWeb?(id: string): boolean; unavailable(message: string): void }

/** Needs me as the rail's top tool: the slot takes the shape of the highest tier present and counts
 * Asking me and My turn. It is amber-filled while one of those waits, quiet with a dim dot when only
 * Finished remains, and a plain "!" at zero. Its sheet follows the rail's rules: rest to peek, click or N to keep open. */
export function NeedsMeTool({ size, onSize, ...props }: AttentionRowsProps & { size: PanelSize; onSize(size: PanelSize): void }) {
  const fold = useFolded(), { time, flip } = useTimeOrder(), [mutedOpen, setMutedOpen] = useState(false), [clearing, setClearing] = useState(false);
  const rows = { ...props, items: orderAttention(props.items, time), muted: orderAttention(props.muted ?? [], time) };
  // Clear all is Seen on every row shown right now: folded groups and closed Muted are left alone.
  const shown = [...rows.items.filter(item => !fold.folded.has(item.tier)), ...(mutedOpen ? rows.muted : [])];
  // Receipts freeze at click time, so attention that arrives while earlier rows clear stays unread.
  const clearAll = async () => { const receipts = shown.map(item => attentionReceipt(item.aliases, item.node.id)); setClearing(true); try { for (const receipt of receipts) await rows.dismiss(receipt.id, receipt); } finally { setClearing(false); } };
  const { rail, open, pinned } = useRailTool('attention'), counts = attentionCounts(rows.items, rows.counting), count = counts.needsMe, button = needsMeButton(counts);
  const outcome = counts.top && counts.outcomes[counts.top];
  // The slot is filled for the highest tier that is counted; uncounted Finished work only tints it.
  const filled = counts.top && (counts.top !== 'finished' || count > 0);
  const root = useRef<HTMLElement>(null), closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined), takeFocus = useRef(false);
  const [draft, setDraft] = useState<PanelSize>(), [resizing, setResizing] = useState(false), [occluded, setOccluded] = useState(false);
  const sheet = () => root.current?.querySelector<HTMLElement>('.rail-panel-sheet');
  const close = () => {
    clearTimeout(closeTimer.current);
    if (sheet()?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('.rail-panel-toggle')?.focus({ preventScroll: true });
    rail.unpin('attention'); rail.close('attention');
  };
  const slotClick = () => { clearTimeout(closeTimer.current); if (open && pinned) close(); else { takeFocus.current = true; rail.pin('attention'); } };
  useWorkspaceShortcuts({ 'rail.attention': slotClick, 'attention.toggle': slotClick });
  // Keeping it open moves focus to the first row; a peek leaves focus where it was.
  useLayoutEffect(() => {
    if (!open || !takeFocus.current) return;
    takeFocus.current = false;
    const items = [...sheet()?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []];
    (items.find(item => item.matches('.attention-entry')) ?? items.find(item => !item.closest('.rail-panel-header,.rail-panel-resize')) ?? items[0])?.focus({ preventScroll: true });
  }, [open, pinned]);
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || (event.target instanceof Element && event.target.closest(TYPING))) return;
      closeRef.current();
    };
    window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape);
  }, [open]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const leave = () => { clearTimeout(closeTimer.current); if (!pinned && !resizing) closeTimer.current = setTimeout(() => rail.close('attention'), 240); };
  const shownSize = draft ?? size;
  return <RailPanel slot="attention" label="Needs me" className="needs-me-tool" role="dialog" rootRef={root} open={open} close={close} closeLabel="Close needs me" size={shownSize} defaultWidth={PANEL_WIDTH}
    sheetClassName="attention-list" sheetData={{ 'data-occluded': occluded || undefined }} data={{ 'data-pinned': pinned || undefined }}
    onSize={next => { if (resizing) setDraft(next); else onSize(next); }} onResizing={active => { setResizing(active); if (active) { clearTimeout(closeTimer.current); setDraft(size); } else { if (draft) onSize(draft); setDraft(undefined); } }}
    onPointerEnter={() => clearTimeout(closeTimer.current)} onPointerLeave={leave}
    onKeyDownCapture={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); } }}
    toggle={{ label: button.label, title: button.title, pressed: pinned, className: `${filled ? 'needs-me-button' : 'needs-me-quiet'}${counts.top ? ` needs-me-tier-${counts.top}` : ''}${outcome && outcome !== 'neutral' ? ` needs-me-${outcome}` : ''}`,
      shortcut: `${shortcutKey('rail.attention')} ${shortcutKey('attention.toggle')}`, onClick: slotClick, onDwell: () => { clearTimeout(closeTimer.current); rail.open('attention'); },
      icon: counts.top ? <TierMark tier={counts.top} outcome={outcome} className="needs-me-shape" /> : <ItemIcon icon="bang" />, badge: count > 0 && <span className="needs-me-count" aria-hidden="true">{count}</span> }}
    heading={<><h2 className="needs-me-title">{NEEDS_ME}</h2>{counts.top && <span className="needs-me-tiers"><TierCounts counts={counts} /></span>}
      <span className="needs-me-actions">
        <Button size="sm" variant="quiet" className="needs-me-order" title={time === 'newest' ? 'Show the oldest first in each group' : 'Show the newest first in each group'} onClick={flip}>{time === 'newest' ? 'Newest first' : 'Oldest first'}</Button>
        {shown.length > 0 && <Button size="sm" variant="quiet" className="needs-me-clear" title="Mark every row shown here as seen" disabled={clearing} onClick={() => void clearAll()}>Clear all</Button>}
      </span></>}>
    <AttentionRows {...rows} fold={fold} mutedOpen={mutedOpen} setMutedOpen={setMutedOpen} close={close} occluded={setOccluded} />
  </RailPanel>;
}

/** `muted` are the rows of muted projects (MAP-25): never counted, kept behind one collapsed line. */
function AttentionRows({ items, muted = [], counting, state, reveal, locate, highlight, dismiss, openWeb, unavailable, close, occluded: setOccluded, fold: { folded, toggle }, mutedOpen, setMutedOpen }: AttentionRowsProps & {
  close(): void; occluded(value: boolean): void; fold: ReturnType<typeof useFolded>; mutedOpen: boolean; setMutedOpen(update: (open: boolean) => boolean): void }) {
  const [hovered, setHovered] = useState<string>(), [focused, setFocused] = useState<string>();
  const nodes = useMemo(() => new Map(state.nodes.map(node => [node.id, node])), [state.nodes]);
  const badges = useMemo(() => mapBadges(state.nodes, state.resources, state.links).onItems, [state.nodes, state.resources, state.links]);
  const history = useAttentionHistory([...items, ...muted].map(item => item.identity).join('\n')), end = useRef<HTMLDivElement>(null), next = useRef(history.next); next.current = history.next;
  useEffect(() => {
    if (!end.current || !history.more || history.failed) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) next.current(); });
    observer.observe(end.current); return () => observer.disconnect();
  }, [history.more, history.loads, history.failed]);
  const earlier = (entry: AttentionHistoryEntry) => {
    const node = nodes.get(entry.nodeId) ?? (entry.resourceId ? state.nodes.find(node => node.resourceId === entry.resourceId && !isArchived(node, state.nodes)) ?? state.nodes.find(node => node.resourceId === entry.resourceId) : undefined);
    const live = node && !isArchived(node, state.nodes) ? node : undefined;
    return { node, live, status: !node ? 'Deleted · no longer on your table' : !live ? 'Archived' : isBelow(live, state.nodes) ? 'In Undermap' : undefined };
  };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const summaries = new Map([...items, ...muted].map(item => [item.identity, rowSummary(nodes.get(item.node.id), item.details)]));
  // An Earlier row opens once the pointer rests on it, or at once for keyboard focus; the pointer's row wins.
  const [pointedEarlier, setPointedEarlier] = useState<string>(), [focusedEarlier, setFocusedEarlier] = useState<string>(), earlierDwellKey = useRef<string>(undefined);
  const [earlierDwell] = useState(() => new RailDwell(() => setPointedEarlier(earlierDwellKey.current)));
  useEffect(() => () => earlierDwell.dispose(), [earlierDwell]);
  // A row that left the list, or a folded Earlier, holds nothing open.
  const shownEarlier = new Set(folded.has('earlier') ? [] : history.entries.map(entry => entry.key));
  const openEarlier = [pointedEarlier, focusedEarlier].find(key => key && shownEarlier.has(key));
  const inspected = [...items, ...(mutedOpen ? muted : [])].filter(item => !folded.has(item.tier)).find(item => item.identity === (hovered ?? focused))?.node.id;
  useEffect(() => { highlight(inspected); return () => highlight(undefined); }, [inspected, highlight]);
  useEffect(() => {
    const card = inspected && document.querySelector(`[data-item-id="${CSS.escape(inspected)}"]`);
    const panel = document.querySelector('.attention-list');
    setOccluded(Boolean(card && panel && covers(panel.getBoundingClientRect(), card.getBoundingClientRect())));
    return () => setOccluded(false);
  }, [inspected, setOccluded]);
  useEffect(() => {
    const clear = () => { setHovered(undefined); setFocused(undefined); earlierDwell.leave(); setPointedEarlier(undefined); setFocusedEarlier(undefined); };
    window.addEventListener('blur', clear); return () => window.removeEventListener('blur', clear);
  }, [earlierDwell]);
  const row = (item: AttentionItem, muted = false) => <div key={item.identity} className="attention-row" data-tier={item.tier} data-outcome={muted ? undefined : item.outcome}
      onPointerEnter={() => { setHovered(item.identity); setFocused(undefined); setFocusedEarlier(undefined); }} onPointerLeave={() => setHovered(undefined)}
      onPointerDown={() => setFocused(undefined)}
      onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
      onAuxClick={event => { if (event.button !== 1) return; event.preventDefault(); openWeb?.(item.node.id); dismiss(item.node.id); }}
      onFocusCapture={event => { if (event.target.matches(':focus-visible')) setFocused(item.identity); }}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined); }}>
    <button className="attention-entry" aria-label={`Open ${item.node.title}`} aria-description={attentionLabel(item.tier, item.details.join(' · '))} onClick={() => { reveal(item.node.id); close(); }}>
      <strong>{item.node.title}<BadgeChips badges={badges.get(item.node.id)} /></strong><span className="attention-reason" data-tier={item.tier}><TierMark tier={item.tier} outcome={item.outcome} /><AttentionPhrases details={item.details} outcomes={item.outcomes} />{attentionAge(item.since, now) && <span className="attention-age"> · {attentionAge(item.since, now)}</span>}</span>
      {summaries.get(item.identity) && <span className="attention-summary" data-said={agentSaid(nodes.get(item.node.id)) ? true : undefined} title={summaries.get(item.identity)}>{summaries.get(item.identity)}</span>}
      <small>{[...new Set(item.aliases.map(alias => nodes.get(alias.projectId ?? '')?.title ?? 'Floating item'))].join(' · ')}{item.node.completedAt ? ' · Marked done' : ''}</small>
    </button><div className="attention-actions">
      <Button size="sm" className="attention-dismiss" aria-label={`Dismiss ${item.node.title} from Needs me`} title="Mark as seen" onClick={() => dismiss(item.node.id)}><PixelGlyph name="check" />Seen</Button>
      <Button size="sm" className="attention-locate" aria-label={`Go to ${item.node.title} on map`} title="Show on map" onClick={() => locate(item.node.id)}><PixelGlyph name="crosshair" />Map</Button>
    </div></div>;
  return <>
    {!items.length && <p>Nothing needs me.</p>}
    {attentionTiers.map(tier => { const group = items.filter(item => item.tier === tier), info = attentionTierInfo[tier], open = !folded.has(tier);
      return group.length > 0 && <div key={tier} className="attention-tier" role="group" aria-label={info.name} data-tier={tier} data-folded={open ? undefined : true}>
        <h3><button type="button" className="attention-fold" aria-expanded={open} title={open ? `Collapse ${info.name}` : `Expand ${info.name}`} onClick={() => toggle(tier)}>
          <TierMark tier={tier} outcome={attentionCounts(group).outcomes[tier]} /><span>{info.name} · {group.length}</span>{tier === 'finished' && !counting?.countFinished && <small>not counted</small>}<PixelGlyph name="chevron" /></button></h3>{open && group.map(item => row(item))}</div>; })}
    {muted.length > 0 && <div className="attention-muted" role="group" aria-label="Muted projects">
      <button type="button" className="attention-muted-toggle" aria-expanded={mutedOpen} title="In muted projects; not counted anywhere and not announced" onClick={() => setMutedOpen(open => !open)}>
        <PixelGlyph name="moon" /><span>Muted · {muted.length}</span><PixelGlyph name="chevron" /></button>
      {mutedOpen && muted.map(item => row(item, true))}
    </div>}
    {(history.entries.length > 0 || history.failed) && <div className="attention-earlier" role="group" aria-label="Earlier" data-folded={folded.has('earlier') || undefined} onWheel={() => earlierDwell.leave()}>
      <h3><button type="button" className="attention-fold" aria-expanded={!folded.has('earlier')} title={folded.has('earlier') ? 'Expand Earlier' : 'Collapse Earlier'} onClick={() => { earlierDwell.leave(); setPointedEarlier(undefined); toggle('earlier'); }}>
        <span>Earlier</span><PixelGlyph name="chevron" /></button></h3>
      {!folded.has('earlier') && history.entries.map(entry => { const { node, live, status } = earlier(entry), open = () => { if (!node) return; if (!live) { unavailable('This item is archived or unavailable. Restore it from Archive to show it on the map.'); return; } reveal(node.id); close(); };
        const seen = `${entry.outcome === 'seen' ? 'Seen' : 'Cleared'} ${short(entry.seenAt)}`;
        const reasons = entry.notes?.length ? entry.notes : entry.reasons.map(reason => attentionReasons[reason]);
        // An archived or deleted item shows only what the entry stored; a live one adds what it is doing now.
        const summary = live && rowSummary(live, reasons);
        const recordLine = [entry.project, entry.raisedAt ? `Raised ${when(entry.raisedAt)}` : '', `${entry.outcome === 'seen' ? 'Seen' : 'Cleared'} ${when(entry.seenAt)}`, live?.completedAt ? 'Marked done' : ''].filter(Boolean).join(' · ');
        return <div key={entry.key} className="attention-row" data-gone={!node || undefined}
          onPointerEnter={event => { earlierDwellKey.current = entry.key; earlierDwell.enter(event.clientX, event.clientY); setFocusedEarlier(key => key === entry.key ? key : undefined); }}
          onPointerMove={event => { earlierDwellKey.current = entry.key; earlierDwell.move(event.clientX, event.clientY); }}
          onPointerLeave={() => { earlierDwell.leave(); setPointedEarlier(key => key === entry.key ? undefined : key); }}
          onPointerDown={() => earlierDwell.click()}
          onFocusCapture={event => { if (event.target.matches(':focus-visible')) setFocusedEarlier(entry.key); }}
          onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedEarlier(key => key === entry.key ? undefined : key); }}>
          <button className="attention-entry" aria-label={`Open earlier ${entry.title}`} disabled={!node} onClick={open}
            aria-description={[reasons.join(' · '), status, summary, recordLine].filter(Boolean).join(' · ')}>
            <strong>{entry.title}</strong><span>· {reasons.join(' · ')}{status ? ` · ${status}` : ''}</span>
            <small className="attention-time">{seen}</small>
          </button>
          {live && <div className="attention-actions"><Button size="sm" className="attention-locate" aria-label={`Go to earlier ${entry.title} on map`} title="Show on map" onClick={() => locate(live.id)}><PixelGlyph name="crosshair" /></Button></div>}
          {openEarlier === entry.key && <EarlierDetail reasons={reasons} status={status} summary={summary} said={Boolean(summary && agentSaid(live))} recordLine={recordLine} />}
        </div>; })}
      {folded.has('earlier') ? null : history.failed ? <p className="attention-more-error" role="alert">Couldn't load earlier<Button size="sm" onClick={history.retry}>Retry</Button></p>
        : history.more && <div ref={end} className="attention-more" role="status"><i aria-hidden="true" />Loading earlier…</div>}
    </div>}
  </>;
}

/** An open Earlier row's full reason, what its item is doing now and its stored record. It is drawn over the
 * rows below, or above when there is more room there, and lets the pointer through, so no row moves under the
 * pointer. Where neither side has room for all of it, it is cut to the sheet. */
function EarlierDetail({ reasons, status, summary, said, recordLine }: { reasons: string[]; status?: string; summary?: string; said: boolean; recordLine: string }) {
  const ref = useRef<HTMLDivElement>(null), reason = reasons.join(' · ');
  useLayoutEffect(() => {
    const detail = ref.current, row = detail?.parentElement?.getBoundingClientRect(), sheet = detail?.closest('.rail-panel-body')?.getBoundingClientRect();
    if (!detail || !row || !sheet) return;
    detail.style.maxHeight = '';
    const height = detail.offsetHeight, below = sheet.bottom - row.bottom, above = row.top - sheet.top;
    const up = height > below && above > below, room = Math.max(0, up ? above : below);
    detail.toggleAttribute('data-above', up);
    if (height > room) detail.style.maxHeight = `${room}px`;
    const lies = detail.getBoundingClientRect();
    const covered = [...detail.parentElement!.parentElement!.querySelectorAll<HTMLElement>(':scope > .attention-row')]
      .filter(other => { const box = other.getBoundingClientRect(); return other !== detail.parentElement && box.bottom > lies.top && box.top < lies.bottom; });
    for (const other of covered) other.toggleAttribute('data-covered', true);
    return () => { for (const other of covered) other.removeAttribute('data-covered'); };
  }, [reason, status, summary, recordLine]);
  return <div ref={ref} className="attention-earlier-detail" aria-hidden="true">
    <span className="attention-earlier-reason"><AttentionPhrases details={reasons} outcomes={[]} />{status && ` · ${status}`}</span>
    {summary && <span className="attention-earlier-summary" data-said={said || undefined}>{summary}</span>}
    <small>{recordLine}</small>
  </div>;
}
