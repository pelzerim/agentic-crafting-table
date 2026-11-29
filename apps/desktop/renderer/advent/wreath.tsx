import { useContext, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { candleRowsShorter, lightCandle, lightableCandles, litCandles } from '../../../../packages/core/advent/advent.ts';
import { AdventContext } from './advent-gifts.tsx';
import { useReducedMotion } from './advent-rules.ts';
import { adventNow } from './advent-now.ts';
import { spritePaths } from './advent-sprites.ts';
import type { Palette } from './advent-sprites.ts';
import { CanvasMenu } from '../canvas-menu.tsx';
import { BRANCH, BRANCH_PALETTE, FLAME, FLAME_PALETTE, MATCH, MATCH_PALETTE, WREATH, candleHeight, wreathBottom } from './wreath.ts';

const GIFT = 'advent-wreath', ORDINALS = ['1st', '2nd', '3rd', '4th'];
function Sprite({ rows, palette, className }: { rows: readonly string[]; palette: Palette; className?: string }) {
  return <svg className={className} aria-hidden="true" width={rows[0].length * WREATH.pixel} height={rows.length * WREATH.pixel} viewBox={`0 0 ${rows[0].length} ${rows.length}`} shapeRendering="crispEdges">
    {spritePaths(rows, palette).map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}</svg>;
}

/** How tall the toasts in the bottom left corner stand, in px; 0 while none shows. */
function useToastsHeight(wreath: React.RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const notices = wreath.current?.closest('.live-workspace')?.querySelector<HTMLElement>(':scope > .workspace-notices');
    if (!notices) return;
    const measure = () => setHeight(notices.querySelector('.act-toast') ? notices.offsetHeight : 0);
    const observer = new ResizeObserver(measure), children = new MutationObserver(measure);
    observer.observe(notices); children.observe(notices, { childList: true }); measure();
    return () => { observer.disconnect(); children.disconnect(); };
  }, [wreath]);
  return height;
}

/** Day 6, Advent wreath, drawn over the map while the gift may draw. A candle reached by an Advent Sunday shows a matchstick on
 * hover or focus; a click or Enter strikes it for 0.3 s and lights it until the day ends. Right click: Hide wreath. */
export function AdventWreathLayer() {
  const scene = useContext(AdventContext), now = adventNow(), still = useReducedMotion(), root = useRef<HTMLDivElement>(null);
  const [striking, setStriking] = useState<number>(), [menu, setMenu] = useState<{ x: number; y: number }>(), toasts = useToastsHeight(root);
  useEffect(() => { if (striking === undefined) return; const timer = setTimeout(() => setStriking(undefined), WREATH.strike * 1000); return () => clearTimeout(timer); }, [striking]);
  if (!now) return null;
  const options = scene.advent?.giftOptions?.[GIFT], lit = litCandles(options, now), lightable = lightableCandles(now), shorter = candleRowsShorter(now);
  const light = (candle: number) => {
    if (candle >= lightable || lit.includes(candle) || striking !== undefined) return;
    const write = () => scene.changeAdvent(advent => {
      const candles = lightCandle(advent.giftOptions?.[GIFT], adventNow() ?? now, candle);
      return candles ? { ...advent, giftOptions: { ...advent.giftOptions, [GIFT]: candles } } : advent;
    });
    if (still) { write(); return; }
    setStriking(candle); setTimeout(write, WREATH.strike * 1000);
  };
  return <><div ref={root} className="advent-wreath" role="group" aria-label="Advent wreath" style={{ left: WREATH.left, bottom: wreathBottom(toasts), width: WREATH.width, height: WREATH.height, transform: `scale(${WREATH.scale})`, transformOrigin: 'bottom left' }}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); const host = root.current!.offsetParent!.getBoundingClientRect(); setMenu({ x: event.clientX - host.left, y: event.clientY - host.top }); }}>
    <Sprite className="advent-wreath-branch" rows={BRANCH} palette={BRANCH_PALETTE} />
    {WREATH.candles.map((left, candle) => {
      const reached = candle < lightable, burning = lit.includes(candle), height = candleHeight(shorter[candle]);
      return <button key={candle} type="button" className="advent-candle" tabIndex={reached && !burning ? 0 : -1} data-reached={reached || undefined} data-lit={burning || undefined} data-striking={striking === candle || undefined}
        aria-label={burning ? `Candle ${candle + 1}, lit` : reached ? `Light candle ${candle + 1}` : `Candle ${candle + 1}, from the ${ORDINALS[candle]} Advent`} aria-disabled={!reached || burning || undefined}
        style={{ left, bottom: WREATH.candleFoot, height: height + 12, '--wax': `${height}px` } as CSSProperties} onClick={() => light(candle)}>
        <i className="advent-candle-wax" /><i className="advent-candle-wick" />
        {burning && <span className="advent-candle-flame"><Sprite rows={FLAME[0]} palette={FLAME_PALETTE} /><Sprite rows={FLAME[1]} palette={FLAME_PALETTE} /></span>}
        {reached && !burning && <span className="advent-candle-match"><Sprite rows={MATCH} palette={MATCH_PALETTE} /><Sprite className="advent-candle-match-flame" rows={FLAME[0]} palette={FLAME_PALETTE} /></span>}
      </button>;
    })}
  </div>
  {menu && <CanvasMenu screen={menu} label="Advent wreath" actions={[{ id: `advent:${GIFT}`, label: 'Hide wreath' }]} close={() => setMenu(undefined)}
    act={() => { setMenu(undefined); scene.hideGift(GIFT, 'Wreath hidden'); }} />}</>;
}
