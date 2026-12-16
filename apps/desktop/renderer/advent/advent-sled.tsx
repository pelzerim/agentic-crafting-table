import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useReactFlow, useStore } from '@xyflow/react';
import { SLED_TYPE } from '../../../../src/resource-plugins/items/advent/definition.ts';
import { DRIVE_EVENT } from '../../../../src/resource-plugins/items/advent/sled-views.ts';
import { DRIVE_KEYS, OFF_MAP_FOCUS, SLED_HEIGHT, sledKey, SLED_SCALE, SLED_WIDTH, keepInView, runnerDots, sledFacing, sledGrid, steer } from '../../../../src/resource-plugins/items/advent/sled.ts';
import type { Direction, DrivingSled } from '../../../../src/resource-plugins/items/advent/sled.ts';
import type { AdventItem } from './advent-rules.ts';
import { useReducedMotion } from './advent-rules.ts';
import { AdventContext } from './advent-scene.ts';
import { PixelGlyph } from '../ui/pixel-glyph.tsx';

const WIDTH = SLED_WIDTH * SLED_SCALE, HEIGHT = SLED_HEIGHT * SLED_SCALE, LEG_MS = 180, DOT_MS = 1500;
type Drive = { item: AdventItem; sled: DrivingSled; leg: 0 | 1 };
type Dot = { id: number; x: number; y: number };

function SledSprite({ leg, facing }: { leg: 0 | 1; facing: DrivingSled['facing'] }) {
  return <svg viewBox={`0 0 ${SLED_WIDTH} ${SLED_HEIGHT}`} width={WIDTH} height={HEIGHT} shapeRendering="crispEdges" aria-hidden="true">
    {sledGrid(leg, facing).paths().map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}</svg>;
}

/** The bar at the bottom of the map while the sled is driven: the keys, a four-way pad that steers while pressed, and Park. */
function DriveBar({ hold, park }: { hold(direction: Direction, held: boolean): void; park(): void }) {
  const host = document.querySelector<HTMLElement>('.live-workspace');
  const pad = (direction: Direction, label: string, glyph: 'chevron' | 'chevron-left' | 'chevron-right') => <button type="button" className={`advent-sled-pad-${direction}`} aria-label={label}
    onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); hold(direction, true); }}
    onPointerUp={() => hold(direction, false)} onPointerCancel={() => hold(direction, false)} onLostPointerCapture={() => hold(direction, false)}>
    <PixelGlyph name={glyph} /></button>;
  return host ? createPortal(<div className="advent-sled-bar" role="region" aria-label="Driving Santa’s sled">
    <span className="advent-sled-keys"><kbd><PixelGlyph name="chevron" className="act-glyph advent-up" /></kbd><kbd><PixelGlyph name="chevron-left" /></kbd><kbd><PixelGlyph name="chevron" /></kbd><kbd><PixelGlyph name="chevron-right" /></kbd> or <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> steer</span>
    <span className="advent-sled-keys"><kbd>Esc</kbd> park</span>
    <span className="advent-sled-pad" role="group" aria-label="Steer">{pad('up', 'Up', 'chevron')}{pad('left', 'Left', 'chevron-left')}{pad('down', 'Down', 'chevron')}{pad('right', 'Right', 'chevron-right')}</span>
    <button type="button" className="advent-sled-park" onClick={park}>Park</button>
  </div>, host) : null;
}

/** Day 4, driving Santa's sled: under the cards in the map's viewport. A click on a parked sled, or Enter while it is
 * focused, starts driving: the parked card hides and this layer draws the sled where it goes, its reindeer's legs
 * alternating, two runner dots every 10 px fading in 1.5 s (none and still legs under reduced motion). Arrow keys and
 * W A S D steer and do not reach the map; the map pans to keep the sled 40 px inside the view. Keys are read only while focus
 * is on the map. Escape, Park, a click on the map, focus moving to a text field, menu, dialog or terminal, the window losing
 * focus or the layer going away (an item opened) parks it: its place is saved like a move. */
export function SledLayer() {
  const { world, fail } = useContext(AdventContext), flow = useReactFlow(), still = useReducedMotion();
  const width = useStore(state => state.width), height = useStore(state => state.height);
  const [drive, setDrive] = useState<Drive>(), [hidden, setHidden] = useState<string>(), [dots, setDots] = useState<Dot[]>([]);
  const current = useRef<Drive>(undefined), held = useRef(new Set<Direction>()), dotId = useRef(0), dotTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  current.current = drive;
  const begin = (item: AdventItem | undefined) => {
    if (!item || current.current) return;
    held.current.clear(); setHidden(item.nodeId);
    setDrive({ item, sled: { x: item.position.x, y: item.position.y, facing: sledFacing(item.data), moved: 0 }, leg: 0 });
  };
  const park = () => {
    const parked = current.current;
    if (!parked) return;
    current.current = undefined; held.current.clear(); setDrive(undefined);
    const place = { x: Math.round(parked.sled.x), y: Math.round(parked.sled.y) }, facing = parked.sled.facing;
    void (async () => {
      try {
        if (place.x !== parked.item.position.x || place.y !== parked.item.position.y) await world.move(parked.item.nodeId, place);
        if (facing !== sledFacing(parked.item.data)) await world.saveData(parked.item.nodeId, { ...parked.item.data, facing });
      } catch (error) { fail(error instanceof Error ? error.message : String(error)); } finally { setHidden(id => id === parked.item.nodeId ? undefined : id); }
    })();
  };
  const parkRef = useRef(park); parkRef.current = park;
  useEffect(() => () => { parkRef.current(); dotTimers.current.forEach(clearTimeout); }, []);
  useEffect(() => {
    const clicked = (event: Event) => begin(world.items(SLED_TYPE).find(item => item.resourceId === (event as CustomEvent<{ resourceId?: string }>).detail?.resourceId));
    const enter = (event: KeyboardEvent) => {
      const node = document.activeElement instanceof HTMLElement && document.activeElement.matches('.react-flow__node') ? document.activeElement : undefined;
      if (event.key !== 'Enter' || current.current || !node?.querySelector('.advent-sled-face')) return;
      event.preventDefault(); event.stopPropagation();
      begin(world.items(SLED_TYPE).find(item => item.nodeId === node.dataset.id));
    };
    document.addEventListener(DRIVE_EVENT, clicked);
    document.addEventListener('keydown', enter, true);
    return () => { document.removeEventListener(DRIVE_EVENT, clicked); document.removeEventListener('keydown', enter, true); };
  }, [world]);
  const driving = Boolean(drive);
  useEffect(() => {
    if (!driving) return;
    const offMap = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(OFF_MAP_FOCUS));
    const down = (event: KeyboardEvent) => {
      const action = sledKey(event, offMap(event.target));
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      if (action === 'park') parkRef.current(); else if (action !== 'withhold') held.current.add(action);
    };
    const up = (event: KeyboardEvent) => { const direction = DRIVE_KEYS[event.code]; if (direction) held.current.delete(direction); };
    const press = (event: PointerEvent) => { if (!(event.target instanceof Element && event.target.closest('.advent-sled-bar'))) parkRef.current(); };
    const blur = () => parkRef.current();
    const focus = (event: FocusEvent) => { if (offMap(event.target)) parkRef.current(); };
    let frame = 0, last = 0, legClock = 0;
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      const seconds = last ? Math.min(.05, (time - last) / 1000) : 0;
      last = time;
      const now = current.current;
      if (!now || !held.current.size) { if (now?.leg) setDrive({ ...now, leg: 0 }); return; }
      const step = steer(now.sled, held.current, seconds);
      legClock += seconds * 1000;
      const leg = still ? 0 : legClock >= LEG_MS ? (legClock = 0, now.leg ? 0 : 1) : now.leg;
      if (step.trail && !still) {
        const placed = Array.from({ length: Math.min(step.trail, 2) }, () => runnerDots(step.sled).map(dot => ({ ...dot, id: dotId.current++ }))).flat();
        setDots(old => [...old, ...placed]);
        const timer = setTimeout(() => { dotTimers.current.delete(timer); setDots(old => old.filter(dot => !placed.includes(dot))); }, DOT_MS);
        dotTimers.current.add(timer);
      }
      const next = { ...now, sled: step.sled, leg: leg as 0 | 1 };
      current.current = next; setDrive(next);
      const viewport = flow.getViewport(), box = { left: (step.sled.x - WIDTH / 2) * viewport.zoom + viewport.x, top: (step.sled.y - HEIGHT / 2) * viewport.zoom + viewport.y, width: WIDTH * viewport.zoom, height: HEIGHT * viewport.zoom };
      const pan = keepInView(box, { width, height });
      if (pan.x || pan.y) void flow.setViewport({ x: viewport.x + pan.x, y: viewport.y + pan.y, zoom: viewport.zoom });
    };
    frame = requestAnimationFrame(tick);
    addEventListener('keydown', down, true); addEventListener('keyup', up, true); addEventListener('blur', blur);
    document.addEventListener('pointerdown', press, true); document.addEventListener('focusin', focus);
    return () => {
      document.removeEventListener('focusin', focus);
      cancelAnimationFrame(frame);
      removeEventListener('keydown', down, true); removeEventListener('keyup', up, true); removeEventListener('blur', blur);
      document.removeEventListener('pointerdown', press, true);
    };
  }, [driving, still, width, height, flow]);
  return <>
    {hidden && <style>{`.react-flow__node[data-id="${CSS.escape(hidden)}"]{opacity:0;pointer-events:none}`}</style>}
    {dots.map(dot => <i key={dot.id} className="advent-sled-dot" aria-hidden="true" style={{ left: dot.x, top: dot.y }} />)}
    {drive && <div className="advent-sled-driving" role="img" aria-label="Santa’s sled, driving" style={{ left: Math.round((drive.sled.x - WIDTH / 2) / 2) * 2, top: Math.round((drive.sled.y - HEIGHT / 2) / 2) * 2 }}>
      <SledSprite leg={drive.leg} facing={drive.sled.facing} /></div>}
    {drive && <DriveBar hold={(direction, down) => { if (down) held.current.add(direction); else held.current.delete(direction); }} park={() => parkRef.current()} />}
  </>;
}
