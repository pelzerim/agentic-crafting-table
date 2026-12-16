import { useEffect, useRef } from 'react';
import { matchWorkspaceShortcut, shortcutsPaused, targetKeepsKeys, WORKSPACE_SHORTCUTS } from './shortcuts.ts';

type Point = { x: number; y: number };
type Viewport = Point & { zoom: number };
/** One frame of held keys: the translation in screen pixels and the factor the zoom is multiplied by. */
export type HeldKeysStep = Point & { zoom: number };
export type MapPanKeyId = 'map.panUp' | 'map.panLeft' | 'map.panDown' | 'map.panRight';
export type MapZoomKeyId = 'map.zoomInHeld' | 'map.zoomOutHeld';
export type MapHeldKeyId = MapPanKeyId | MapZoomKeyId;
type HeldKeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing' | 'defaultPrevented'>;

/** Screen pixels per second, the same at every zoom; Shift multiplies it. */
export const MAP_PAN_KEY_SPEED = 800;
const SHIFT_FACTOR = 3;
/** The longest time one frame moves for, so a stalled frame does not jump the map. */
const LONGEST_STEP_SECONDS = .05;
/** Which way each key moves the viewport's translation: W shows what is above, so the board moves down. */
const DIRECTIONS: Readonly<Record<MapPanKeyId, Point>> = { 'map.panUp': { x: 0, y: 1 }, 'map.panLeft': { x: 1, y: 0 }, 'map.panDown': { x: 0, y: -1 }, 'map.panRight': { x: -1, y: 0 } };
/** Doublings of the zoom per second: Q doubles it, E halves it. */
const ZOOM_DOUBLINGS: Readonly<Record<MapZoomKeyId, number>> = { 'map.zoomInHeld': 1, 'map.zoomOutHeld': -1 };

const keyAt = (code: string) => WORKSPACE_SHORTCUTS.find(binding => 'code' in binding && binding.code === code)?.id as MapHeldKeyId | undefined;

/** The held map key a press holds, by its place on the keyboard; none with Command, Control or Alt held, while composing,
 * once consumed, or when the character it types is a one-press workspace key (Dvorak types , for Settings on W). */
export function mapHeldKey(event: HeldKeyEvent): MapHeldKeyId | undefined {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.defaultPrevented) return;
  const { key, ctrlKey, metaKey, altKey, shiftKey, isComposing, defaultPrevented } = event;
  if (matchWorkspaceShortcut({ key, ctrlKey, metaKey, altKey, shiftKey, isComposing, defaultPrevented, repeat: false })) return;
  return keyAt(event.code);
}

/** Any key but Shift and the held map keys ends the movement: a modifier for a shortcut, Enter, Escape. */
export const keyStopsHeldKeys = (event: HeldKeyEvent) => event.key !== 'Shift' && !mapHeldKey(event);

/** The viewport's speed in screen pixels per second for the held keys: as fast on a diagonal, opposite keys cancel. */
export function mapPanVelocity(held: ReadonlySet<MapHeldKeyId>, fast: boolean): Point {
  let x = 0, y = 0;
  for (const id of held) if (id in DIRECTIONS) { x += DIRECTIONS[id as MapPanKeyId].x; y += DIRECTIONS[id as MapPanKeyId].y; }
  const length = Math.hypot(x, y);
  if (!length) return { x: 0, y: 0 };
  const speed = MAP_PAN_KEY_SPEED * (fast ? SHIFT_FACTOR : 1) / length;
  return { x: x * speed, y: y * speed };
}

/** Doublings of the zoom per second for the held keys: Q and E together cancel. */
export function mapZoomRate(held: ReadonlySet<MapHeldKeyId>, fast: boolean): number {
  let doublings = 0;
  for (const id of held) if (id in ZOOM_DOUBLINGS) doublings += ZOOM_DOUBLINGS[id as MapZoomKeyId];
  return doublings * (fast ? SHIFT_FACTOR : 1);
}

/** The viewport after one step of held keys: translated, then zoomed around `centre` within `limits`, so the world
 * point at the centre stays put. Undefined when the step changes nothing, as at a zoom limit. */
export function heldKeysViewport(viewport: Viewport, step: HeldKeysStep, centre: Point, limits: { min: number; max: number }): Viewport | undefined {
  const zoom = Math.min(limits.max, Math.max(limits.min, viewport.zoom * step.zoom)), scale = zoom / viewport.zoom;
  const x = viewport.x + step.x, y = viewport.y + step.y;
  const next = scale === 1 ? { x, y, zoom } : { x: centre.x - (centre.x - x) * scale, y: centre.y - (centre.y - y) * scale, zoom };
  return next.x === viewport.x && next.y === viewport.y && next.zoom === viewport.zoom ? undefined : next;
}

/** The held map keys and the time of the last frame; `advance` moves and zooms the map by the time since, in one `move`
 * a frame. Key events change only which keys are held, so the map moves in frames alone. While only panning, each frame
 * moves whole device pixels and carries what is left over into the next, so text stays sharp at the same average speed.
 * `settle` runs once when a movement ends, so the view is saved then and not on every frame. */
export class MapHeldKeys {
  private held = new Set<MapHeldKeyId>();
  private fast = false;
  private last: number | undefined;
  private remainder: Point = { x: 0, y: 0 };
  private moved = false;
  private readonly move: (by: HeldKeysStep) => void;
  private readonly settle: () => void;

  constructor(move: (by: HeldKeysStep) => void, settle: () => void = () => {}) { this.move = move; this.settle = settle; }

  get moving() { return this.held.size > 0; }

  /** A repeat of a key that is not held (it was stopped while still down) starts nothing. */
  press(id: MapHeldKeyId, fast: boolean, repeat = false) {
    if (repeat && !this.held.has(id)) return;
    this.fast = fast; this.held.add(id);
  }

  release(id: MapHeldKeyId, fast: boolean) {
    this.fast = fast; this.held.delete(id);
    if (!this.held.size) this.stop();
  }

  shift(fast: boolean) { this.fast = fast; }

  /** One frame at time `now`, with `devicePixel` the size of a device pixel in screen pixels. The first frame of a
   * movement only records the time; a frame time before the last one moves nothing. */
  advance(now: number, devicePixel: number) {
    if (!this.held.size) return;
    if (this.last === undefined) { this.last = now; return; }
    if (now <= this.last) return;
    const seconds = Math.min(LONGEST_STEP_SECONDS, (now - this.last) / 1000);
    this.last = now;
    const velocity = mapPanVelocity(this.held, this.fast), doublings = mapZoomRate(this.held, this.fast);
    const x = velocity.x * seconds + this.remainder.x, y = velocity.y * seconds + this.remainder.y;
    const step = doublings ? { x, y } : { x: Math.round(x / devicePixel) * devicePixel, y: Math.round(y / devicePixel) * devicePixel };
    this.remainder = { x: x - step.x, y: y - step.y };
    if (step.x || step.y || doublings) { this.moved = true; this.move({ ...step, zoom: 2 ** (doublings * seconds) }); }
  }

  stop() {
    this.held.clear(); this.last = undefined; this.remainder = { x: 0, y: 0 };
    if (this.moved) { this.moved = false; this.settle(); }
  }
}

/** W, A, S and D move the map and Q and E zoom it while `active` and the map has the keyboard. Keys another listener
 * consumed first never start it; a pointer press, any other key, focus moving into a field, a menu or
 * dialog opening, the window losing focus or closing stop it. `settle` runs when the movement ends. */
export function useMapHeldKeys(active: boolean, move: (by: HeldKeysStep) => void, settle: () => void) {
  const latest = useRef({ move, settle }); latest.current = { move, settle };
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const keys = new MapHeldKeys(by => latest.current.move(by), () => latest.current.settle());
    const stop = () => { keys.stop(); cancelAnimationFrame(frame); frame = 0; };
    const tick = (time: number) => {
      frame = 0;
      if (shortcutsPaused() || targetKeepsKeys(document.activeElement)) { stop(); return; }
      keys.advance(time, 1 / window.devicePixelRatio);
      if (keys.moving) frame = requestAnimationFrame(tick);
    };
    const other = (event: KeyboardEvent) => {
      if (!keys.moving) return;
      if (keyStopsHeldKeys(event)) stop(); else if (event.key === 'Shift') keys.shift(true);
    };
    const down = (event: KeyboardEvent) => {
      const id = mapHeldKey(event);
      if (!id || targetKeepsKeys(event.target) || shortcutsPaused()) return;
      event.preventDefault();
      keys.press(id, event.shiftKey, event.repeat);
      frame ||= requestAnimationFrame(tick);
    };
    const up = (event: KeyboardEvent) => {
      const id = keyAt(event.code);
      if (id) keys.release(id, event.shiftKey); else if (event.key === 'Shift') keys.shift(false);
    };
    const focus = (event: FocusEvent) => { if (targetKeepsKeys(event.target)) stop(); };
    window.addEventListener('keydown', other, true); window.addEventListener('keydown', down); window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', stop, true); window.addEventListener('blur', stop); window.addEventListener('pagehide', stop); document.addEventListener('focusin', focus);
    return () => {
      stop();
      window.removeEventListener('keydown', other, true); window.removeEventListener('keydown', down); window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', stop, true); window.removeEventListener('blur', stop); window.removeEventListener('pagehide', stop); document.removeEventListener('focusin', focus);
    };
  }, [active]);
}
