import { seedOf, seededRandom } from './advent-seed.ts';

/** Day 20, Snow on cards: a thin, uneven cap of snow on a card's top edge, outside its face. One pixel here is 2 px on the
 * card. The shape lives here; `snow-cap.tsx` draws it. */
export const SNOW_CAP = {
  /** The card's stepped corner: the straight top edge starts and ends this many px in from the sides. */
  corner: 8, pixel: 2, lowest: 1, highest: 3,
  body: '--act-advent-snow-hi', edge: '--act-advent-snow-lo',
} as const;

/** The cap's height in rows, one 2 px column at a time along the straight top edge: a slow walk between one and three
 * rows, seeded by the item so it never changes as the card moves, thinning to one row at both ends. */
export function snowCap(seed: string, width: number): number[] {
  const columns = Math.max(0, Math.floor((width - 2 * SNOW_CAP.corner) / SNOW_CAP.pixel)), random = seededRandom(seedOf(seed)), heights: number[] = [];
  let rows = 2;
  for (let column = 0; column < columns; column++) {
    const step = random();
    if (column % 2 === 0) rows = Math.min(SNOW_CAP.highest, Math.max(SNOW_CAP.lowest, rows + (step < .3 ? -1 : step > .72 ? 1 : 0)));
    heights.push(rows);
  }
  return heights.map((rows, column) => Math.min(rows, 1 + Math.min(column, columns - 1 - column)));
}

/** The cap as SVG paths in px, standing on the card's top edge (the bottom of a 6 px box): the top pixel of each column is
 * its edge, the rest its body. */
export function snowCapPaths(heights: readonly number[]): { edge: string; body: string } {
  const box = SNOW_CAP.highest * SNOW_CAP.pixel, pixel = SNOW_CAP.pixel;
  let edge = '', body = '';
  heights.forEach((rows, column) => {
    const x = SNOW_CAP.corner + column * pixel, top = box - rows * pixel;
    edge += `M${x} ${top}h${pixel}v${pixel}h-${pixel}z`;
    if (rows > 1) body += `M${x} ${top + pixel}h${pixel}v${(rows - 1) * pixel}h-${pixel}z`;
  });
  return { edge, body };
}
