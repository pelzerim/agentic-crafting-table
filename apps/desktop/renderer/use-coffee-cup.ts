import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { COFFEE_GAP_MS } from '../../../packages/core/agent-coffee.ts';
import { COFFEE_TIP_MS, OVERLAYS, alongCard, coffeeBlocked, coffeeGesture, cupCursor, cupState } from './coffee-pointer.ts';
import { useColorScheme } from './color-scheme.ts';
import { isMac } from './shortcuts.ts';

type Modifiers = Parameters<typeof coffeeGesture>[0];
const PRESS_SLACK = 4;
/** The pour: true when the agent was served. */
export type CoffeePour = (nodeId: string, along: number) => Promise<boolean>;

/**
 * The coffee cup over the map (AGENT-COFFEE-01): the cursor while Ctrl and Alt are held, and the map's capture handlers
 * that make a click (or, on macOS, the context menu a Ctrl+click becomes) on a card the pour, never an open, a select or a
 * menu. `itemOpen`: an item view has the map.
 */
export function useCoffeeCup(itemOpen: boolean, pour: CoffeePour | undefined) {
  const [held, setHeld] = useState(false), [servedAt, setServedAt] = useState<number>(), [, setTick] = useState(0), pouring = useRef(false);
  /** Where the cup's press began: a release far from it, or one whose press began without the cup, pours nothing. */
  const pressed = useRef<{ x: number; y: number }>(undefined);
  const scheme = useColorScheme();
  const active = (event: Modifiers) => Boolean(pour) && coffeeGesture(event) && !coffeeBlocked({ itemOpen, focused: document.activeElement, overlay: Boolean(document.querySelector(OVERLAYS)) });
  const activeNow = useRef(active); activeNow.current = active;
  useEffect(() => {
    const update = (event: KeyboardEvent | PointerEvent) => setHeld(activeNow.current(event)), off = () => setHeld(false);
    window.addEventListener('keydown', update, true); window.addEventListener('keyup', update, true); window.addEventListener('pointermove', update, { capture: true, passive: true });
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', update, true); window.removeEventListener('keyup', update, true); window.removeEventListener('pointermove', update, { capture: true });
      window.removeEventListener('blur', off);
    };
  }, []);
  useEffect(() => { if (itemOpen) setHeld(false); }, [itemOpen]);
  useEffect(() => {
    if (servedAt === undefined) return;
    const timers = [COFFEE_TIP_MS, COFFEE_GAP_MS].map(ms => setTimeout(() => setTick(tick => tick + 1), Math.max(0, servedAt + ms - Date.now())));
    return () => timers.forEach(clearTimeout);
  }, [servedAt]);
  const cup = cupState(servedAt, Date.now());
  const cursor = useMemo(() => {
    if (!held) return undefined;
    const style = getComputedStyle(document.documentElement), token = (name: string) => style.getPropertyValue(name).trim();
    return cupCursor(cup, { cup: token('--act-working-sheep'), coffee: token('--act-working-coffee'), outline: token('--act-paper-ink') });
  }, [held, cup, scheme]);
  const pourAt = (event: React.MouseEvent) => {
    const card = (event.target as Element).closest('.react-flow__node'), id = card?.getAttribute('data-id');
    if (!id || !pour || pouring.current || cupState(servedAt, Date.now()) !== 'steaming') return;
    pouring.current = true;
    void pour(id, alongCard(event.clientX, card!.getBoundingClientRect())).then(served => { if (served) setServedAt(Date.now()); }, () => {}).finally(() => { pouring.current = false; });
  };
  const stop = (event: React.SyntheticEvent) => { event.preventDefault(); event.stopPropagation(); };
  return {
    cursor,
    /** True when the press belongs to the cup and the map must do nothing with it. */
    pointerDown: (event: React.PointerEvent) => { if (!active(event)) { pressed.current = undefined; return false; } pressed.current = { x: event.clientX, y: event.clientY }; stop(event); return true; },
    /** True when the click was the pour. */
    click: (event: React.MouseEvent) => {
      if (!active(event)) return false;
      const from = pressed.current; pressed.current = undefined;
      stop(event);
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) <= PRESS_SLACK) pourAt(event);
      return true;
    },
    handlers: {
      onDoubleClickCapture: (event: React.MouseEvent) => { if (active(event)) stop(event); },
      // macOS turns a Ctrl+click into this event; elsewhere it is a right click, which opens no menu while the cup is held and pours nothing.
      onContextMenuCapture: (event: React.MouseEvent) => { if (!active(event)) return; pressed.current = undefined; stop(event); if (isMac()) pourAt(event); },
    },
  };
}
