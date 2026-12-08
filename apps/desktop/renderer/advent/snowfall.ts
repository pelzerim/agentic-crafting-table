/** Day 2, Snow: slow flakes behind the cards. The pixels and the motion live here; `snowfall.tsx` draws them. */
export const SNOW = {
  /** One flake per this many square pixels of map view, up to `maxFlakes`. */
  pixelsPerFlake: 9_000, maxFlakes: 200,
  /** Fall speeds in px per second, and the sideways sway in px per second. */
  slowest: 10, fastest: 22, drift: 6,
  /** The longest step a frame takes, in seconds, so a window shown again does not throw the flakes. */
  longestStep: .1,
  /** The largest flake, in px: how far above the top or left of the left edge a flake may be drawn. */
  largestFlake: 4,
  /** The cursors the snow meets, each an outline falling flakes go around (convex, in px from the hot spot) and the left
   * edge of the pile's base from the hot spot; the base lies on the outline's topmost row. The open hand over the ground
   * (the system's grab and grabbing cursors, 16 px with the hot spot in the middle), the arrow over a link (its usual size,
   * hot spot at the tip) and the candy cane (its drawn cells, `CANE` at 2 px a cell, hot spot at 1, 1). */
  cursors: {
    hand: { outline: [[-3, -8], [4, -8], [7, -4], [7, 4], [4, 8], [-4, 8], [-7, 3], [-7, -3]], baseLeft: -6 },
    arrow: { outline: [[0, 0], [12, 12], [8, 18], [0, 16]], baseLeft: -4 },
    cane: { outline: [[-1, -1], [3, -1], [27, 15], [31, 19], [31, 25], [29, 27], [27, 27], [19, 25], [-1, 5]], baseLeft: -4 },
  },
  /** A falling flake keeps `margin` px off the cursor's outline and the pile; it starts going around them `above` px before
   * it reaches them, pushed sideways at most `push` px a second. */
  clearance: { above: 8, margin: 1, push: 120 },
  /** Snow on a resting pointer. The pointer rests once it stayed `restDelay` seconds within `stillWithin` px of where it
   * stopped. Small flakes then settle on its top, in `columns` columns of 2 px on the cursor's base, at most
   * `cap` of them; a settled flake rolls to a neighbouring column whose surface is more than `steepest` px lower. A small
   * flake within `catch.above` px above that base and `catch.beside` px beside it is steered at most `catch.steer` px a second
   * towards a column of its own, with its sway kept, so the pile catches what falls close to it and nothing further away. */
  pile: { restDelay: .6, stillWithin: 3, cap: 6, base: { columns: 6 }, steepest: 2, catch: { above: 48, beside: 28, steer: 15 } },
} as const;
export type Flake = { x: number; y: number; speed: number; size: 2 | 4; phase: number; settled?: true };
export type SnowCursor = keyof typeof SNOW.cursors;
/** The pointer on the window, in the canvas's pixels; `resting` once it has kept still for the rest delay; the cursor that
 * shows, the arrow unless said. */
export type SnowPointer = { x: number; y: number; resting: boolean; cursor?: SnowCursor };
/** Where the pointer came to rest, and when (ms, the clock of pointer events and frames), and the cursor showing there. */
export type PointerRest = { x: number; y: number; since: number; cursor: SnowCursor };

const flakeAt = (x: number, y: number, random: () => number): Flake => ({
  x, y, speed: SNOW.slowest + random() * (SNOW.fastest - SNOW.slowest), size: random() < .7 ? 2 : 4, phase: random() * Math.PI * 2,
});
export function createSnow(width: number, height: number, random: () => number): Flake[] {
  const count = Math.min(SNOW.maxFlakes, Math.round(width * height / SNOW.pixelsPerFlake));
  return Array.from({ length: count }, () => flakeAt(random() * width, random() * height, random));
}
/** The pointer rest after the pointer was seen at `at`: kept while the pointer stays within `stillWithin` px of where it came
 * to rest, so a trembling hand does not shed the pile; a new rest from `time` once it moved further. */
export function pointerRest(rest: PointerRest | undefined, at: { x: number; y: number }, time: number, cursor: SnowCursor = 'arrow'): PointerRest {
  if (rest && Math.hypot(at.x - rest.x, at.y - rest.y) <= SNOW.pile.stillWithin) return rest.cursor === cursor ? rest : { ...rest, cursor };
  return { x: at.x, y: at.y, since: time, cursor };
}
/** The pointer the snow meets at `time`, or none while the pointer is off the ground or has no place. */
export function snowPointer(rest: PointerRest | undefined, time: number): SnowPointer | undefined {
  if (!rest || !Number.isFinite(rest.x) || !Number.isFinite(rest.y)) return undefined;
  return { x: rest.x, y: rest.y, resting: time - rest.since >= SNOW.pile.restDelay * 1000, cursor: rest.cursor };
}

/** What the snow reads of an element under the pointer: its classes and its parent. */
export type ElementUnderPointer = { classList: { contains(name: string): boolean }; parentElement: ElementUnderPointer | null };
const isElement = (target: unknown): target is ElementUnderPointer => typeof (target as ElementUnderPointer | null)?.classList?.contains === 'function';
const within = (element: ElementUnderPointer, className: string) => {
  for (let at: ElementUnderPointer | null = element; at; at = at.parentElement) if (at.classList.contains(className)) return true;
  return false;
};
/** The cursor the snow meets over `target`: on the map's ground the open hand (`grab`, and `grabbing` while it pans), or the
 * candy cane while it shows there; on a link the arrow. A card, a title, a plot sign or anything else is above the snow,
 * which is behind it there, so none. */
export function cursorOver(target: unknown, caneShows: boolean): SnowCursor | undefined {
  if (!isElement(target) || !within(target, 'map-area')) return undefined;
  if (target.classList.contains('react-flow__pane')) return caneShows && !target.classList.contains('dragging') ? 'cane' : 'hand';
  return within(target, 'react-flow__edge') ? 'arrow' : undefined;
}
type Origin = { left: number; top: number };
type ListenerTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
/** Follows the pointer for the snow in `rest`: one passive listener on `events` (the window) for the pointer's moves, one for
 * it leaving the window. A move over the ground or a link keeps or starts a rest with the cursor showing there
 * (`cursorOver`, the cane while `caneShows()`), in pixels from the map's corner on the window, `origin()`, read only when the
 * pointer comes onto the ground or a link from elsewhere; a move anywhere else, or leaving the window, ends it. Returns what
 * removes both listeners. */
export function followPointer(events: ListenerTarget, origin: () => Origin, rest: { current: PointerRest | undefined }, caneShows: () => boolean = () => false): () => void {
  let place: Origin | undefined, wasOnGround = false;
  const pointerMoved = (event: { target: unknown; clientX: number; clientY: number; timeStamp: number }) => {
    const cursor = cursorOver(event.target, caneShows()), ground = cursor !== undefined;
    if (ground && (!wasOnGround || !place)) place = origin();
    wasOnGround = ground;
    rest.current = cursor && place ? pointerRest(rest.current, { x: Math.round(event.clientX - place.left), y: Math.round(event.clientY - place.top) }, event.timeStamp, cursor) : undefined;
  };
  const pointerLeft = (event: { relatedTarget: unknown }) => { if (!event.relatedTarget) { rest.current = undefined; wasOnGround = false; } };
  events.addEventListener('pointermove', pointerMoved as unknown as EventListener, { passive: true });
  events.addEventListener('pointerout', pointerLeft as unknown as EventListener, { passive: true });
  return () => {
    events.removeEventListener('pointermove', pointerMoved as unknown as EventListener);
    events.removeEventListener('pointerout', pointerLeft as unknown as EventListener);
  };
}

const released = ({ x, y, speed, size, phase }: Flake): Flake => ({ x, y, speed, size, phase });
/** A flake moved so that it is drawn at `to` on the window, from where it is drawn now. */
const drawnAt = (flake: Flake, now: { x: number; y: number }, to: { x: number; y: number }): Flake => ({ ...flake, x: flake.x + to.x - now.x, y: flake.y + to.y - now.y });
const clamp = (value: number, most: number) => Math.max(-most, Math.min(most, value));
/** The settled flakes by their index: the column each lies in and its top, on the window. */
type Pile = Map<number, { column: number; top: number }>;
/** The pile's base on the window under a resting pointer: its left edge and its top. */
type Base = { left: number; top: number };
/** The top of the pile in `column`: the highest settled flake there other than `except` whose top is at or below `below`, or
 * the base. */
function pileTop(pile: Pile, base: Base, column: number, below = -Infinity, except = -1): number {
  let top = base.top;
  for (const [index, lying] of pile) if (index !== except && lying.column === column && lying.top >= below - .5) top = Math.min(top, lying.top);
  return top;
}
const columnOf = (base: Base, x: number) => Math.round((x - base.left) / 2);

/** Each settled flake one frame on: it drops onto what is under it, rolls a column towards a side more than `steepest` px
 * lower, or off an end of the base unless it lies on the base itself. Changes `next` and `pile` in place. */
function settlePile(next: Flake[], pile: Pile, base: Base, shift: SnowShift, width: number, height: number) {
  const columns = SNOW.pile.base.columns;
  for (const [index, lying] of pile) {
    const flake = next[index], bottom = lying.top + flake.size, under = pileTop(pile, base, lying.column, bottom, index);
    const side = Math.sin(flake.phase) >= 0 ? 1 : -1;
    let column = lying.column, lowest = under + SNOW.pile.steepest;
    for (const direction of [side, -side]) {
      const beside = lying.column + direction;
      const surface = beside < 0 || beside >= columns ? base.top + SNOW.pile.steepest : pileTop(pile, base, beside, -Infinity, index);
      if (surface > lowest) { column = beside; lowest = surface; }
    }
    const now = flakeOnScreen(flake, shift, width, height);
    if (column < 0 || column >= columns) {
      pile.delete(index);
      next[index] = released(drawnAt(flake, now, { x: base.left + column * 2, y: now.y }));
      continue;
    }
    const to = { x: base.left + column * 2, y: pileTop(pile, base, column, bottom, index) - flake.size };
    pile.set(index, { column, top: to.y });
    next[index] = drawnAt(flake, now, to);
  }
}

/** A small falling flake near a resting pointer's pile, after its move from `before` to `fallen` (drawn at `at`): settled on
 * the pile where it reaches it, or steered towards its own column while it is close above the base; undefined when it is not
 * near the pile. */
function catchOnPile(index: number, before: Flake, fallen: Flake, at: { x: number; y: number }, pile: Pile, base: Base, step: number): Flake | undefined {
  const columns = SNOW.pile.base.columns, from = at.y - (fallen.y - before.y);
  if (fallen.size !== 2 || pile.size >= SNOW.pile.cap || from + fallen.size > base.top) return undefined;
  const column = columnOf(base, at.x);
  if (column >= 0 && column < columns) {
    const top = pileTop(pile, base, column);
    if (top - fallen.size >= 0 && from + fallen.size <= top + 1e-9 && at.y + fallen.size >= top) {
      pile.set(index, { column, top: top - fallen.size });
      return { ...drawnAt(fallen, at, { x: base.left + column * 2, y: top - fallen.size }), settled: true };
    }
  }
  const { above, beside, steer } = SNOW.pile.catch;
  if (base.top - (at.y + fallen.size) > above || at.x < base.left - beside || at.x > base.left + columns * 2 + beside) return undefined;
  const own = Math.floor(((fallen.phase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2) * columns);
  return { ...fallen, x: fallen.x + clamp(base.left + own * 2 - (at.x - (fallen.x - before.x)), steer * step) };
}

type Across = { from: number; to: number };
/** Where a convex outline lies across the rows `top` to `bottom`: its leftmost and rightmost x there, or none. */
export function outlineAcross(outline: readonly (readonly [number, number])[], top: number, bottom: number): Across | undefined {
  let from = Infinity, to = -Infinity;
  const cross = (x: number, y: number, nextX: number, nextY: number, row: number) => {
    if ((y - row) * (nextY - row) >= 0) return;
    const crossing = x + (nextX - x) * (row - y) / (nextY - y);
    from = Math.min(from, crossing); to = Math.max(to, crossing);
  };
  for (let index = 0; index < outline.length; index++) {
    const [x, y] = outline[index], [nextX, nextY] = outline[(index + 1) % outline.length];
    if (y >= top && y <= bottom) { from = Math.min(from, x); to = Math.max(to, x); }
    cross(x, y, nextX, nextY, top); cross(x, y, nextX, nextY, bottom);
  }
  return from <= to ? { from, to } : undefined;
}

/** What a falling flake goes around this frame: the cursor's outline, the pile's base and top while a pile lies on it, and
 * the box on the window outside which a flake cannot meet either. */
type Obstacle = { outline: readonly (readonly [number, number])[]; base: Base; pileTop: number | undefined; box: { left: number; right: number; top: number; bottom: number } };
function obstacleAt(pointer: SnowPointer, pile: Pile, base: Base): Obstacle {
  const outline = SNOW.cursors[pointer.cursor ?? 'arrow'].outline, { above, margin } = SNOW.clearance, flake = SNOW.largestFlake;
  let pileTop: number | undefined;
  for (const lying of pile.values()) pileTop = Math.min(pileTop ?? Infinity, lying.top);
  const xs = outline.map(([x]) => pointer.x + x), ys = outline.map(([, y]) => pointer.y + y);
  if (pileTop !== undefined) { xs.push(base.left, base.left + SNOW.pile.base.columns * 2); ys.push(pileTop); }
  return { outline, base, pileTop, box: { left: Math.min(...xs) - margin - flake, right: Math.max(...xs) + margin, top: Math.min(...ys) - above - flake, bottom: Math.max(...ys) } };
}

/** A falling flake drawn at `at` pushed sideways off the cursor's outline and the pile, on its own side unless that side is
 * past the edge of the window, at most `push` px a second. */
function goAroundPointer(fallen: Flake, at: { x: number; y: number }, pointer: SnowPointer, obstacle: Obstacle, step: number, width: number): Flake {
  const { box, base, pileTop } = obstacle;
  if (at.x < box.left || at.x > box.right || at.y < box.top || at.y > box.bottom) return fallen;
  const { above, margin, push } = SNOW.clearance, top = at.y - pointer.y, bottom = top + fallen.size + above;
  let across = outlineAcross(obstacle.outline, top, bottom);
  if (pileTop !== undefined && at.y <= base.top && at.y + fallen.size + above >= pileTop) {
    const from = base.left - pointer.x, to = from + SNOW.pile.base.columns * 2;
    across = across ? { from: Math.min(across.from, from), to: Math.max(across.to, to) } : { from, to };
  }
  if (!across) return fallen;
  const toLeft = pointer.x + across.from - margin - fallen.size, toRight = pointer.x + across.to + margin;
  if (at.x <= toLeft || at.x >= toRight) return fallen;
  const middle = pointer.x + (across.from + across.to) / 2, onRight = at.x + fallen.size / 2 > middle || (at.x + fallen.size / 2 === middle && Math.sin(fallen.phase) >= 0);
  const inside = (x: number) => x >= 0 && x <= width - fallen.size;
  const to = onRight ? (inside(toRight) || !inside(toLeft) ? toRight : toLeft) : (inside(toLeft) || !inside(toRight) ? toLeft : toRight);
  return { ...fallen, x: fallen.x + clamp(to - at.x, push * step) };
}

/** The flakes `seconds` later: down by their speed, swaying sideways; one that left the bottom starts again above the top.
 * With a `pointer` on the window (the flakes drawn with `shift`), a falling flake goes around it; on a resting pointer small
 * flakes that fall close to it settle on a pile over its top. Once the pointer moves or leaves, the settled flakes fall on
 * from where they lay. */
export function stepSnow(flakes: readonly Flake[], seconds: number, width: number, height: number, random: () => number, pointer?: SnowPointer, shift: SnowShift = { x: 0, y: 0 }): Flake[] {
  const step = Math.max(0, Math.min(seconds, SNOW.longestStep)), resting = pointer?.resting ? pointer : undefined;
  const next = flakes.map(flake => flake.settled && !resting ? released(flake) : flake);
  const cursor = SNOW.cursors[resting?.cursor ?? 'arrow'], pile: Pile = new Map();
  const base = { left: (resting?.x ?? 0) + cursor.baseLeft, top: (resting?.y ?? 0) + Math.min(...cursor.outline.map(([, y]) => y)) };
  if (resting) next.forEach((flake, index) => {
    if (!flake.settled) return;
    const at = flakeOnScreen(flake, shift, width, height);
    pile.set(index, { column: columnOf(base, at.x), top: at.y });
  });
  settlePile(next, pile, base, shift, width, height);
  let obstacle = pointer && obstacleAt(pointer, pile, base), obstacleSize = pile.size;
  return next.map((flake, index) => {
    if (flake.settled) return flake;
    const y = flake.y + flake.speed * step;
    if (y > height) return { ...flake, x: random() * width, y: -flake.size };
    const phase = flake.phase + step, fallen = { ...flake, y, phase, x: flake.x + Math.sin(phase) * SNOW.drift * step };
    if (!pointer || !obstacle) return fallen;
    const at = flakeOnScreen(fallen, shift, width, height), caught = resting && catchOnPile(index, flake, fallen, at, pile, base, step);
    if (caught) return caught;
    if (pile.size !== obstacleSize) { obstacle = obstacleAt(pointer, pile, base); obstacleSize = pile.size; }
    return goAroundPointer(fallen, at, pointer, obstacle, step, width);
  });
}
/** The flakes after a pan moved their shift from `from` to `to`: a settled flake stays where it lay on the window and falls on
 * from there; the others go with the ground. */
export function releaseOnPan(flakes: readonly Flake[], from: SnowShift, to: SnowShift): Flake[] {
  return flakes.map(flake => flake.settled ? released({ ...flake, x: flake.x - (to.x - from.x), y: flake.y - (to.y - from.y) }) : flake);
}
/** The rest after a pan at `now`: the pointer stays where it is on the window, still in the way of the flakes, and its rest
 * delay starts again, so the pile it held is let go. */
export function restAfterPan(rest: PointerRest | undefined, now: number): PointerRest | undefined {
  return rest && { ...rest, since: now };
}
/** What lies still under reduced motion: the big flakes where they are. */
export function stillSnow(flakes: readonly Flake[]): Flake[] { return flakes.filter(flake => flake.size === 4); }
export type SnowShift = { x: number; y: number };
/** The flakes' shift after the camera went from one viewport to another: a pan carries the snow with the ground, a zoom leaves
 * the flakes where they are on the window. */
export function snowPan(shift: SnowShift, from: { x: number; y: number; zoom: number }, to: { x: number; y: number; zoom: number }): SnowShift {
  if (from.zoom !== to.zoom || (from.x === to.x && from.y === to.y)) return shift;
  return { x: shift.x + to.x - from.x, y: shift.y + to.y - from.y };
}
const around = (value: number, size: number) => { const span = size + SNOW.largestFlake; return ((value + SNOW.largestFlake) % span + span) % span - SNOW.largestFlake; };
/** Where a shifted flake is drawn: one that left a side of the window comes back on the opposite side. */
export function flakeOnScreen(flake: Flake, shift: SnowShift, width: number, height: number): { x: number; y: number } {
  return { x: around(flake.x + shift.x, width), y: around(flake.y + shift.y, height) };
}
