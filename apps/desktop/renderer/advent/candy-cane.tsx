import { useEffect, useMemo, useRef, useState } from 'react';
import { CANE_PALETTE, SUGAR, caneCursor, sugarTrail } from './candy-cane.ts';
import type { SugarTrail } from './candy-cane.ts';
import { useReducedMotion } from './advent-rules.ts';
import { useColorScheme } from '../color-scheme.ts';

/** Where the pointer is a cane: the map's ground and its cards. Fields, terminals, open items, menus and panels keep theirs. */
const OVER_MAP = '.live-workspace .map-area :is(.react-flow__pane:not(.dragging),.react-flow__node:not(.dragging) .map-card:not(.expanded))';
type Crumb = { id: number; x: number; y: number; token: string };

/** Day 10, Candy cane cursor, drawn over the map while the gift may draw: the cane as the pointer over the map, and the sugar
 * trail of a fast move; no trail under reduced motion. */
export function CandyCaneLayer() {
  const scheme = useColorScheme(), still = useReducedMotion();
  const cursor = useMemo(() => {
    const style = getComputedStyle(document.documentElement);
    return caneCursor({ K: style.getPropertyValue(CANE_PALETTE.K).trim(), R: style.getPropertyValue(CANE_PALETTE.R).trim(), W: style.getPropertyValue(CANE_PALETTE.W).trim() });
  }, [scheme]);
  const [crumbs, setCrumbs] = useState<Crumb[]>([]), alive = useRef(0);
  useEffect(() => {
    if (still) return;
    let trail: SugarTrail = { travelled: 0, dropped: 0 }, last: { x: number; y: number; at: number } | undefined, next = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const move = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.matches(`${OVER_MAP}, ${OVER_MAP} *`)) { last = undefined; return; }
      const at = { x: event.clientX, y: event.clientY, at: event.timeStamp };
      if (last) {
        const step = sugarTrail(trail, Math.hypot(at.x - last.x, at.y - last.y), (at.at - last.at) / 1000, alive.current);
        trail = step.trail;
        if (step.crumb) {
          const crumb = { id: next++, x: Math.round(at.x + 4 + Math.random() * 6), y: Math.round(at.y + 6 + Math.random() * 6), token: step.crumb };
          alive.current++; setCrumbs(shown => [...shown, crumb]);
          const timer = setTimeout(() => { timers.delete(timer); alive.current--; setCrumbs(shown => shown.filter(other => other.id !== crumb.id)); }, SUGAR.life * 1000);
          timers.add(timer);
        }
      }
      last = at;
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { window.removeEventListener('pointermove', move); for (const timer of timers) clearTimeout(timer); alive.current = 0; setCrumbs([]); };
  }, [still]);
  return <>
    <style>{`${OVER_MAP} { cursor: ${cursor}; }`}</style>
    {crumbs.map(crumb => <i key={crumb.id} className="advent-sugar" aria-hidden="true" style={{ left: crumb.x, top: crumb.y, background: `var(${crumb.token})` }} />)}
  </>;
}
