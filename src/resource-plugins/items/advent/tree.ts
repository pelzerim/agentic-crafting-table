import type { JsonObject } from '../../types.ts';
import { PixelGrid } from './pixels.ts';
import type { Palette, Token } from './pixels.ts';

/** The Christmas tree (Day 3): front-facing bevelled blocks of needles in tiers, a two-block trunk, snow on every exposed
 * block top and a mound of snow at its foot, outlined, in tree pixels (2 px at 100 % on the map, 8 px in its own view).
 * Room above the top block holds the star. */
const BLOCK = 4, LEFT = 1, TOP = 12, CENTRE = LEFT + 18;
const TIERS = [1, 3, 5, 3, 5, 7, 5, 7, 9];
const BEVEL = ['LLLM', 'LMMD', 'LMMD', 'MDDD'];
const NEEDLES: Palette = { L: '--act-advent-needle-hi', M: '--act-advent-needle', D: '--act-advent-needle-lo' };
const BARK: Palette = { L: '--act-advent-bark-hi', M: '--act-advent-bark', D: '--act-advent-bark-lo' };
/** The snow line at the tree's foot, where presents stand, and the mound's wider row under it. */
const SNOW_LINE = TOP + (TIERS.length + 2) * BLOCK - 1, MOUND = { from: CENTRE - 12, to: CENTRE + 11 };
export const TREE_WIDTH = 9 * BLOCK + 2, TREE_HEIGHT = SNOW_LINE + 3;

const needleBlock = (column: number, row: number) => row >= 0 && row < TIERS.length && Math.abs(column - 4) <= (TIERS[row] - 1) / 2;
/** Whether a tree pixel lies on a needle block, its snow included. */
export function needleAt(x: number, y: number): boolean {
  return x >= LEFT && y >= TOP && needleBlock(Math.floor((x - LEFT) / BLOCK), Math.floor((y - TOP) / BLOCK));
}

export type DecorationKind = { label: string; rows: readonly string[]; palette: Palette; place: 'branch' | 'foot' | 'top' };
const COLOURS: readonly [string, string, Token][] = [['red', 'Red', '--act-advent-red'], ['blue', 'Blue', '--act-advent-bulb-blue'], ['violet', 'Violet', '--act-tone-violet'], ['green', 'Green', '--act-advent-green'], ['white', 'White', '--act-advent-bulb-white']];
const CAP: Token = '--act-advent-bulb-cap';
export const STAR_ROWS = ['...SS...', '..SSSS..', 'SSSWWSSS', '.SSWWSS.', '..SSSS..', '.SSSSSS.', '.SS..SS.', '.S....S.'];
/** What the tray offers, in its order. Each is at most 4×4 tree pixels; the present and the star at most 8×8. */
export const DECORATIONS: Readonly<Record<string, DecorationKind>> = {
  ...Object.fromEntries(COLOURS.map(([id, name, token]) => [`bauble-${id}`, { label: `${name} bauble`, rows: ['.k.', 'BWB', 'BBB', '.B.'], palette: { k: CAP, W: id === 'white' ? '--act-advent-star-core' : '--act-advent-snow-hi', B: token }, place: 'branch' }])),
  ...Object.fromEntries(COLOURS.map(([id, name, token]) => [`light-${id}`, { label: `${name} light`, rows: ['k', 'B'], palette: { k: CAP, B: token }, place: 'branch' }])),
  'candy-cane': { label: 'Candy cane', rows: ['.RW', 'W.R', '..W', '..R'], palette: { R: '--act-advent-red', W: '--act-advent-snow-hi' }, place: 'branch' },
  bow: { label: 'Bow', rows: ['R..R', 'RDDR', 'R..R'], palette: { R: '--act-advent-red', D: '--act-advent-red-deep' }, place: 'branch' },
  bell: { label: 'Silver bell', rows: ['.S.', 'SHS', 'SSS', '.k.'], palette: { S: '--act-advent-star-core', H: '--act-advent-star', k: CAP }, place: 'branch' },
  present: { label: 'Present', rows: ['.G.G.', 'RRGRR', 'GGGGG', 'RRGRR', 'RRGRR'], palette: { R: '--act-advent-red', G: '--act-advent-green' }, place: 'foot' },
  snow: { label: 'Tuft of snow', rows: ['.WW.', 'WSSW'], palette: { W: '--act-advent-snow-hi', S: '--act-advent-snow' }, place: 'branch' },
  star: { label: 'Silver star', rows: STAR_ROWS, palette: { S: '--act-advent-star', W: '--act-advent-star-core' }, place: 'top' },
};
export const TRAY_KINDS = Object.keys(DECORATIONS);
/** How many screen pixels a decoration's pixel takes in its tray tile: as large as fits 34 px with its outline, so a two-pixel
 * light can be told apart from the others; on the tree it keeps its real size. */
export function trayIconScale(kind: string): number {
  const { rows } = DECORATIONS[kind];
  return Math.floor(34 / Math.max(rows[0].length + 2, rows.length + 2));
}
/** The tray offers the star only from Day 24. */
export const STAR_KIND = 'star';
export const DECORATION_LIMIT = 80;
const STAR_AT = { x: CENTRE - 4, y: TOP - 9 };

/** A decoration as the tree keeps it: its kind and the tree pixel of its top left. Entries may carry more keys, which are
 * kept as they are; a kind this build does not know is kept and not drawn. */
export type Decoration = { kind: string; x: number; y: number };
type Point = { x: number; y: number };

const size = (kind: DecorationKind) => ({ width: kind.rows[0].length, height: kind.rows.length });
const litPixels = (kind: DecorationKind, at: Point) => kind.rows.flatMap((row, dy) => [...row].flatMap((letter, dx) => letter === '.' ? [] : [{ x: at.x + dx, y: at.y + dy }]));
const inside = ({ x, y }: Point) => x >= 0 && y >= 0 && x < TREE_WIDTH && y < TREE_HEIGHT;

/** Where a decoration of `kind` goes for a pointer at `point`, in tree pixels: snapped to the grid and centred on it on the
 * branches, wherever it touches a needle block; a present on the snow at the foot under the pointer; the star on the top
 * block. Undefined where it may not go. */
export function snapDecoration(kindId: string, point: Point): Point | undefined {
  const kind = DECORATIONS[kindId];
  if (!kind) return undefined;
  if (kind.place === 'top') return { ...STAR_AT };
  const { width, height } = size(kind), x = Math.floor(point.x) - Math.floor(width / 2);
  if (kind.place === 'foot') return x >= MOUND.from && x + width - 1 <= MOUND.to ? { x, y: SNOW_LINE - height + 1 } : undefined;
  const at = { x, y: Math.floor(point.y) - Math.floor(height / 2) }, pixels = litPixels(kind, at);
  return pixels.every(inside) && pixels.some(pixel => needleAt(pixel.x, pixel.y)) ? at : undefined;
}

/** The list with one more decoration, or undefined when it may not go there or the tree is full. There is one star:
 * placing it again moves it. */
export function placeDecoration(list: readonly Decoration[], kind: string, point: Point): Decoration[] | undefined {
  const at = snapDecoration(kind, point), others = kind === STAR_KIND ? list.filter(entry => entry.kind !== STAR_KIND) : list;
  return at && others.length < DECORATION_LIMIT ? [...others, { kind, ...at }] : undefined;
}
export function moveDecoration(list: readonly Decoration[], index: number, point: Point): Decoration[] | undefined {
  const entry = list[index], at = entry && snapDecoration(entry.kind, point);
  return at ? list.map((other, position) => position === index ? { ...other, ...at } : other) : undefined;
}
export const removeDecoration = (list: readonly Decoration[], index: number) => list.filter((_, position) => position !== index);
/** The topmost drawn decoration whose box covers the point, or -1. */
export function decorationAt(list: readonly Decoration[], point: Point): number {
  const x = Math.floor(point.x), y = Math.floor(point.y);
  for (let index = list.length - 1; index >= 0; index--) {
    const entry = list[index], kind = DECORATIONS[entry.kind];
    if (kind && x >= entry.x && y >= entry.y && x < entry.x + size(kind).width && y < entry.y + size(kind).height) return index;
  }
  return -1;
}

const MAX_SAVED = 1000;
const coordinate = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) < MAX_SAVED;
/** What a tree may keep under `decorations`: plain entries with a kind and a place; anything else an entry holds is kept. */
export function validDecorationData(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length <= MAX_SAVED && value.every(entry => typeof entry === 'object' && entry !== null && !Array.isArray(entry)
    && typeof entry.kind === 'string' && entry.kind.length > 0 && entry.kind.length <= 64 && coordinate(entry.x) && coordinate(entry.y)));
}
export function decorationList(data: JsonObject): Decoration[] {
  return Array.isArray(data.decorations) && validDecorationData(data.decorations) ? data.decorations as unknown as Decoration[] : [];
}

/** The decorating view's history: each change keeps the list before it, so Undo takes back the last one, Clear included.
 * A change made elsewhere starts a new history. */
export class DecorationEdits {
  list: Decoration[];
  private readonly earlier: Decoration[][] = [];
  constructor(list: Decoration[]) { this.list = list; }
  apply(next: Decoration[]) { this.earlier.push(this.list); this.list = next; }
  undo(): boolean {
    const previous = this.earlier.pop();
    if (!previous) return false;
    this.list = previous; return true;
  }
  get canUndo() { return this.earlier.length > 0; }
  reset(list: Decoration[]) { this.earlier.length = 0; this.list = list; }
}

/** The star and the string of lights that arrive on Christmas Eve (Day 24), as ordinary decorations: the star first, then
 * lights in red, blue, violet and white on scattered needle blocks, while the tree has room. A tree that has a star keeps it. */
export function withChristmasEve(list: readonly Decoration[]): Decoration[] {
  const colours = ['red', 'blue', 'violet', 'white'], arriving: Decoration[] = list.some(entry => entry.kind === STAR_KIND) ? [] : [{ kind: STAR_KIND, ...STAR_AT }];
  TIERS.forEach((_, row) => { for (let column = 0; column < 9; column++) if (row > 0 && needleBlock(column, row) && (column * 3 + row * 5) % 4 === 1)
    arriving.push({ kind: `light-${colours[arriving.filter(entry => entry.kind !== STAR_KIND).length % colours.length]}`, x: LEFT + column * BLOCK + 1 + row % 2, y: TOP + row * BLOCK + 1 }); });
  return [...list, ...arriving].slice(0, Math.max(list.length, DECORATION_LIMIT));
}

/** The tree with its decorations, as the map and the view draw it: needle and trunk blocks, snow, the mound, the star
 * inside the outline with its dotted halo, then every other decoration on top. */
export function treeGrid(decorations: readonly Decoration[] = []): PixelGrid {
  const grid = new PixelGrid(TREE_WIDTH, TREE_HEIGHT);
  const blocks = TIERS.flatMap((width, row) => Array.from({ length: width }, (_, index) => ({ column: (9 - width) / 2 + index, row, palette: NEEDLES })))
    .concat([9, 10].map(row => ({ column: 4, row, palette: BARK })));
  for (const { column, row, palette } of blocks) {
    const x = LEFT + column * BLOCK, y = TOP + row * BLOCK;
    grid.draw(BEVEL, palette, x, y);
    if (palette === NEEDLES && !needleBlock(column, row - 1)) {
      for (let dx = 0; dx < BLOCK; dx++) grid.set(x + dx, y, '--act-advent-snow-hi');
      if ((column + row) % 2 === 0) grid.set(x + 1, y + 1, '--act-advent-snow');
    }
  }
  for (let x = CENTRE - 10; x < CENTRE + 10; x++) grid.set(x, SNOW_LINE, '--act-advent-snow');
  for (let x = MOUND.from; x <= MOUND.to; x++) grid.set(x, SNOW_LINE + 1, '--act-advent-snow-lo');
  const drawn = decorations.filter(entry => DECORATIONS[entry.kind]), star = drawn.find(entry => entry.kind === STAR_KIND);
  if (star) grid.draw(DECORATIONS.star.rows, DECORATIONS.star.palette, star.x, star.y);
  grid.outline('--act-advent-outline');
  if (star) for (let y = star.y - 4; y < star.y + 12; y++) for (let x = star.x - 4; x < star.x + 12; x++) {
    const distance = Math.hypot(x + .5 - (star.x + 4), y + .5 - (star.y + 4));
    if (distance > 5.2 && distance < 7.5 && (x + y) % 2 === 0 && !grid.get(x, y)) grid.set(x, y, '--act-advent-star-glow');
  }
  for (const entry of drawn) if (entry !== star) grid.draw(DECORATIONS[entry.kind].rows, DECORATIONS[entry.kind].palette, entry.x, entry.y);
  return grid;
}

const STEPS: Readonly<Record<string, Point>> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
/** Where an arrow key moves the decorating view's cursor: a tree pixel, four with Shift, kept on the tree; undefined for
 * any other key. */
export function cursorStep(at: Point, key: string, wide: boolean): Point | undefined {
  const step = STEPS[key], length = wide ? 4 : 1;
  return step && { x: Math.min(TREE_WIDTH - 1, Math.max(0, at.x + step.x * length)), y: Math.min(TREE_HEIGHT - 1, Math.max(0, at.y + step.y * length)) };
}
