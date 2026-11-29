import { seedOf, seededRandom } from './advent-seed.ts';
import type { GarlandPart } from './advent-garland.ts';
import type { Palette } from './advent-sprites.ts';

/** Days 5 and 7, Christmas plot and project colour: a fir garland along the edge of a Christmas plot or project, and small
 * presents on its corners. Outlines are world px; `christmas-colours.tsx` draws them on the map's ground. */
type Point = { x: number; y: number };
const square = (x: number, y: number, size: number) => `M${x} ${y}h${size}v${size}h-${size}z`;

/** The garland along a closed outline: a 2 px needle every 2 px of the edge, 1 to 3 px inside it, about a third deep green;
 * a 4 px red bauble with a white glint hanging over the edge every four cells of `cell` px. */
export function garlandAlong(outline: readonly Point[], seed: string, cell: number): GarlandPart[] {
  const random = seededRandom(seedOf(seed)), area = outline.reduce((sum, point, index) => { const next = outline[(index + 1) % outline.length]; return sum + point.x * next.y - next.x * point.y; }, 0);
  const inward = Math.sign(area) || 1, every = cell * 4;
  let light = '', deep = '', baubles = '', glints = '', walked = 0, nextBauble = every / 2;
  outline.forEach((from, index) => {
    const to = outline[(index + 1) % outline.length], length = Math.hypot(to.x - from.x, to.y - from.y);
    if (!length) return;
    const ux = (to.x - from.x) / length, uy = (to.y - from.y) / length, nx = -uy * inward, ny = ux * inward;
    for (let along = 0; along < length; along += 2) {
      const depth = 1 + Math.floor(random() * 3), middle = along + 1, needle = square(Math.round(from.x + ux * middle + nx * depth) - 1, Math.round(from.y + uy * middle + ny * depth) - 1, 2);
      if (random() < .35) deep += needle; else light += needle;
    }
    while (nextBauble < walked + length) {
      const along = nextBauble - walked, x = Math.round(from.x + ux * along - nx) - 2, y = Math.round(from.y + uy * along - ny) - 2;
      baubles += square(x, y, 4); glints += square(x + 1, y + 1, 1);
      nextBauble += every;
    }
    walked += length;
  });
  return [{ token: '--act-advent-green', d: light }, { token: '--act-advent-green-deep', d: deep }, { token: '--act-advent-red', d: baubles }, { token: '--act-advent-snow-hi', d: glints }];
}

/** Three small presents, 8 pixels wide at 2 px: red with a green ribbon, green with a red one, white with a red one. */
export const SMALL_PRESENTS: readonly { rows: readonly string[]; palette: Palette }[] = [
  { rows: ['..G..G..', '...GG...', 'RRRGGRRR', 'DDDGGDDD', '.RRGGRR.', '.RRGGRR.', '.RRGGRR.', '.DDDDDD.'], palette: { G: '--act-advent-green', R: '--act-advent-red', D: '--act-advent-red-deep' } },
  { rows: ['..R..R..', '...RR...', 'GGGRRGGG', 'HHHRRHHH', '.GGRRGG.', '.GGRRGG.', '.HHHHHH.'], palette: { G: '--act-advent-green', H: '--act-advent-green-deep', R: '--act-advent-red' } },
  { rows: ['...RR...', 'WWWRRWWW', 'SSSRRSSS', '.WWRRWW.', '.WWRRWW.', '.SSSSSS.'], palette: { W: '--act-advent-snow-hi', S: '--act-advent-snow-lo', R: '--act-advent-red' } },
];
export type PlacedPresent = { corner: Point; present: number; x: number; y: number };
/** `count` presents on different corners of the outline, chosen by the seed; each stands on its corner. */
export function christmasPresents(outline: readonly Point[], seed: string, count: number): PlacedPresent[] {
  const random = seededRandom(seedOf(seed)), corners = outline.map((_, index) => index);
  for (let index = corners.length - 1; index > 0; index--) { const other = Math.floor(random() * (index + 1)); [corners[index], corners[other]] = [corners[other], corners[index]]; }
  return corners.slice(0, count).map((corner, index) => {
    const present = (index + Math.floor(random() * SMALL_PRESENTS.length)) % SMALL_PRESENTS.length, rows = SMALL_PRESENTS[present].rows;
    return { corner: outline[corner], present, x: outline[corner].x - rows[0].length, y: outline[corner].y - rows.length * 2 };
  });
}

const EDGES = new WeakMap<readonly Point[], Map<string, { parts: GarlandPart[]; presents: PlacedPresent[] }>>();
/** The garland and presents along one outline, worked out once per outline and kept while the map keeps that outline. */
export function christmasEdge(outline: readonly Point[], seed: string, cell: number, count: number) {
  const key = `${seed}\n${cell}\n${count}`, byKey = EDGES.get(outline) ?? new Map<string, { parts: GarlandPart[]; presents: PlacedPresent[] }>();
  EDGES.set(outline, byKey);
  const found = byKey.get(key);
  if (found) return found;
  const edge = { parts: garlandAlong(outline, seed, cell), presents: christmasPresents(outline, seed, count) };
  byKey.set(key, edge);
  return edge;
}
