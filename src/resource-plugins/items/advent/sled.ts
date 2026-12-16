import type { JsonObject } from '../../types.ts';
import { PixelGrid, mirroredRows } from './pixels.ts';
import type { Palette } from './pixels.ts';

/** Santa's sled (Day 4): Santa in a red sled with brass runners behind one reindeer, facing right, 2 px a pixel on the map. */
const SANTA = ['......RRRW......', '.....RRRRR......', '.....WWWWW......', '.SS..FFFKF......', 'SSSS.WWWWWF.....', 'SSSSRRWWWRR.....', 'GGGGGGGGGGGGGG.Y', 'GDDDDDDDDDDDDG.Y', '.GDDDDDDDDDDG..Y', '..Y.......Y..YY.', 'YYYYYYYYYYYYY...'];
/** The reindeer in its two leg frames. */
const DEER = [
  ['.........A.A.', '.........AAA.', '..........B..', '.........BKBB', '.........BBBN', '.BBBBBBBBBB..', 'BBBBBBBBBBB..', '.BLLLLLLLB...', '.B.B....B.B..', '.B.B....B.B..'],
  ['.........A.A.', '.........AAA.', '..........B..', '.........BKBB', '.........BBBN', '.BBBBBBBBBB..', 'BBBBBBBBBBB..', '.BLLLLLLLB...', '..BB....BB...', '.B..B..B..B..'],
];
const PALETTE: Palette = {
  R: '--act-advent-red', W: '--act-advent-snow-hi', F: '--act-advent-skin', K: '--act-advent-coal', S: '--act-advent-bark-hi', G: '--act-advent-sled', D: '--act-advent-sled-lo',
  Y: '--act-advent-runner', A: '--act-advent-antler', B: '--act-advent-deer', L: '--act-advent-deer-belly', N: '--act-advent-red',
};
export const SLED_WIDTH = 31, SLED_HEIGHT = 11;
/** Map pixels a sprite pixel, the sled's speed in map pixels a second, and how far it runs between two runner dots. */
export const SLED_SCALE = 2, SLED_SPEED = 110, TRAIL_EVERY = 10;
export type Facing = 'left' | 'right';

export function sledGrid(frame: 0 | 1, facing: Facing): PixelGrid {
  const rows = [...SANTA.map(row => row.padEnd(SLED_WIDTH, '.'))].map(row => [...row]);
  DEER[frame].forEach((row, y) => [...row].forEach((letter, x) => { if (letter !== '.') rows[y + 1][x + 18] = letter; }));
  rows[7][16] = rows[7][17] = 'Y';
  const joined = rows.map(row => row.join(''));
  return new PixelGrid(SLED_WIDTH, SLED_HEIGHT).draw(facing === 'right' ? joined : mirroredRows(joined), PALETTE);
}

export type Direction = 'up' | 'down' | 'left' | 'right';
/** The keys that steer while driving, by `KeyboardEvent.code`: the arrow keys and W A S D wherever they sit on the keyboard. */
/** Where focus is not on the map: a text field, a menu, a dialog or a terminal. Driving reads no key there, and focus
 * moving there parks the sled. */
export const OFF_MAP_FOCUS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="listbox"], .terminal-host';
export const DRIVE_KEYS: Readonly<Record<string, Direction>> = { ArrowUp: 'up', KeyW: 'up', ArrowLeft: 'left', KeyA: 'left', ArrowDown: 'down', KeyS: 'down', ArrowRight: 'right', KeyD: 'right' };
/** The keys the sled takes while driven without acting on them, so they do not zoom the map: Q and E wherever they sit. */
export const WITHHELD_KEYS: ReadonlySet<string> = new Set(['KeyQ', 'KeyE']);
/** What a key does while the sled is driven: steer, park on Escape, withhold it from the map, or nothing, so it reaches
 * the app. Nothing with a modifier held or while focus is off the map (`offMap`). */
export function sledKey(event: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, offMap: boolean): Direction | 'park' | 'withhold' | undefined {
  if (offMap) return undefined;
  if (event.key === 'Escape') return 'park';
  if (event.metaKey || event.ctrlKey || event.altKey) return undefined;
  return WITHHELD_KEYS.has(event.code) ? 'withhold' : DRIVE_KEYS[event.code];
}
/** A driving sled: its centre in map pixels, the way it faces, and how far it ran since its last runner dots. */
export type DrivingSled = { x: number; y: number; facing: Facing; moved: number };

/** One step of driving: the held directions move the sled at SLED_SPEED, as fast on a diagonal; it faces the way it last
 * moved sideways. `trail` is how many pairs of runner dots the step leaves, one every TRAIL_EVERY map pixels. */
export function steer(sled: DrivingSled, held: ReadonlySet<Direction>, seconds: number): { sled: DrivingSled; trail: number } {
  const dx = Number(held.has('right')) - Number(held.has('left')), dy = Number(held.has('down')) - Number(held.has('up')), length = Math.hypot(dx, dy);
  if (!length || seconds <= 0) return { sled, trail: 0 };
  const distance = SLED_SPEED * seconds, moved = sled.moved + distance;
  return {
    sled: { x: sled.x + dx / length * distance, y: sled.y + dy / length * distance, facing: dx ? dx > 0 ? 'right' : 'left' : sled.facing, moved: moved % TRAIL_EVERY },
    trail: Math.floor(moved / TRAIL_EVERY),
  };
}
/** Where a pair of runner dots goes: at the back end of the runners, under the sled. */
export function runnerDots({ x, y, facing }: { x: number; y: number; facing: Facing }) {
  const width = SLED_WIDTH * SLED_SCALE, height = SLED_HEIGHT * SLED_SCALE, left = Math.round(x - width / 2), top = Math.round(y - height / 2);
  const back = facing === 'right' ? left + 2 : left + width - 4;
  return [{ x: back, y: top + 20 }, { x: back, y: top + 16 }];
}
const MARGIN = 40;
/** How far to pan the map, in screen pixels, to keep the sled's box MARGIN inside the view. */
export function keepInView(box: { left: number; top: number; width: number; height: number }, view: { width: number; height: number }) {
  const along = (start: number, size: number, room: number) => start < MARGIN ? MARGIN - start : start + size > room - MARGIN ? room - MARGIN - (start + size) : 0;
  return { x: along(box.left, box.width, view.width), y: along(box.top, box.height, view.height) };
}
/** A sled keeps the way it faces, `facing: 'left'` or `'right'`; anything else is kept as it is. */
export const validSledData = (data: JsonObject) => data.facing === undefined || data.facing === 'left' || data.facing === 'right';
export const sledFacing = (data: JsonObject): Facing => data.facing === 'left' ? 'left' : 'right';
