import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { christmasGreetingDue, christmasGreetingShown } from '../../../../packages/core/advent/advent.ts';
import type { AppSettings } from '../../../../packages/core/settings.ts';
import { PIXEL_GLYPHS } from '../../../../src/resource-plugins/pixel-glyphs.ts';
import type { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';
import { GREETING_LINES, GREETING_MS, garlandGrid, greetingFlakes, greetingOpacity, letteringGrid, letteringRows, greetingScale, greetingStarts, dismissGreeting } from './advent-greeting.ts';
import { useReducedMotion } from './advent-rules.ts';
import { adventNow } from './advent-now.ts';
import { updateAdvent } from './advent-write.ts';

const FRAME_MS = 1000 / 30, TICK_MS = 150;
const STAR = ['..X..', '.XXX.', 'XXXXX', '.XXX.', '..X..'];

function GridSvg({ grid, scale, className }: { grid: PixelGrid; scale: number; className: string }) {
  return <svg className={className} viewBox={`0 0 ${grid.width} ${grid.height}`} width={grid.width * scale} height={grid.height * scale} shapeRendering="crispEdges" aria-hidden="true">
    {grid.paths().map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}
  </svg>;
}

/** Silver stars and snowflakes drifting down from the top of the window, in whole pixels, at most 30 frames a second. */
function GreetingSky({ since }: { since: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current, context = element?.getContext('2d');
    if (!element || !context) return;
    const width = innerWidth, height = innerHeight, scale = devicePixelRatio || 1, flakes = greetingFlakes(since % 100_000);
    element.width = Math.round(width * scale); element.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const style = getComputedStyle(element), colours = { star: style.getPropertyValue('--act-advent-star').trim(), flake: style.getPropertyValue('--act-advent-flake').trim() };
    const sprite = { star: STAR, flake: PIXEL_GLYPHS[8]['snowflake-small'] };
    let frame = 0, last = 0;
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      if (time - last < FRAME_MS) return;
      last = time;
      const elapsed = Date.now() - since;
      context.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        if (elapsed < flake.delay) continue;
        const seconds = (elapsed - flake.delay) / 1000, x = Math.round((flake.x * width + Math.sin(seconds * .8 + flake.sway) * 10) / 2) * 2, y = Math.round((seconds * flake.speed - 16) / 2) * 2;
        context.fillStyle = colours[flake.kind];
        sprite[flake.kind].forEach((row, dy) => [...row].forEach((cell, dx) => { if (cell === 'X') context.fillRect(x + dx * 2, y + dy * 2, 2, 2); }));
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [since]);
  return <canvas ref={canvas} className="advent-greeting-sky" aria-hidden="true" />;
}

/** The Christmas greeting (ADVENT-C6): on 24, 25 and 26 December, the first time the map shows that day, while the
 * calendar and the greeting are on, or when the calendar sheet asks for it again. It stays ten seconds and fades in four
 * steps; a click, any key or Escape sends it away at once and does nothing else. It takes no focus. While it may not show
 * (an item open, the Undermap, Settings open, the window hidden) it waits. Under reduced motion only the still lettering and garlands. */
export function ChristmasGreeting({ advent, allowed, request }: { advent: AppSettings['advent']; allowed: boolean; request: number }) {
  const [since, setSince] = useState<number>(), [now, setNow] = useState(() => Date.now()), still = useReducedMotion();
  // The day it showed, until the saved settings say so too.
  const shownOn = useRef<string>(undefined), today = adventNow(), day = today?.toDateString();
  const due = greetingStarts({ allowed, showing: Boolean(since), due: Boolean(today && christmasGreetingDue(advent, today)), shownToday: day === shownOn.current });
  useEffect(() => {
    if (!due) return;
    shownOn.current = day; setSince(Date.now());
    void updateAdvent(window.craftingTable, saved => christmasGreetingShown(saved, adventNow() ?? new Date())).catch(() => {});
  }, [due]);
  useEffect(() => { if (request && allowed) setSince(Date.now()); }, [request]);
  useEffect(() => { if (!allowed) setSince(undefined); }, [allowed]);
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    const dismiss = (event: KeyboardEvent) => dismissGreeting(event, () => setSince(undefined));
    addEventListener('keydown', dismiss, true);
    return () => { clearInterval(timer); removeEventListener('keydown', dismiss, true); };
  }, [since]);
  const opacity = since ? greetingOpacity(now - since) : 0;
  useEffect(() => { if (since && opacity === 0) setSince(undefined); }, [since, opacity]);
  if (!since || opacity === 0) return null;
  const longest = Math.max(...GREETING_LINES.map(line => letteringRows(line)[0].length)), scale = greetingScale(innerWidth);
  const away = (event: { preventDefault(): void; stopPropagation(): void }) => dismissGreeting(event, () => setSince(undefined));
  return <div className="advent-greeting" data-still={still || undefined} style={{ opacity: still && now - since >= GREETING_MS ? 0 : opacity } as CSSProperties}
    onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }} onClick={away} onContextMenu={away} onWheel={() => setSince(undefined)}>
    {!still && <GreetingSky since={since} />}
    <div className="advent-greeting-card" role="status">
      <GridSvg grid={garlandGrid(longest + 2)} scale={scale} className="advent-greeting-garland" />
      <GridSvg grid={letteringGrid(GREETING_LINES[0])} scale={scale * 2} className="advent-greeting-line" />
      <GridSvg grid={letteringGrid(GREETING_LINES[1], { edge: false })} scale={scale} className="advent-greeting-line" />
      <GridSvg grid={garlandGrid(longest + 2)} scale={scale} className="advent-greeting-garland" />
      <span className="advent-greeting-words">{GREETING_LINES.join(' ')}</span>
    </div>
  </div>;
}
