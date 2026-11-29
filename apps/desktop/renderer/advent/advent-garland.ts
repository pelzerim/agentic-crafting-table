import { seedOf, seededRandom } from './advent-seed.ts';

/** The fir garland of Days 5, 7 and 9: 2 px needles in two greens with red baubles. A tile sags once across its width; the
 * frame bar repeats it, the rail shows one. */
export const GARLAND = { height: 14, pixel: 2, rows: 3, sag: 2, baubleFrom: 14, baubleEvery: 34, baubleSize: 4 } as const;
export type GarlandPart = { token: string; d: string };

const square = (x: number, y: number, size: number) => `M${x} ${y}h${size}v${size}h-${size}z`;
/** A tile `width` px wide, as one path per colour: the needles, about a third of them deep, rows thinned at random, hanging
 * up to 2 px lower towards the middle; then the baubles with their glints. */
export function garlandTile(width: number, seed: string): GarlandPart[] {
  const random = seededRandom(seedOf(seed)), { pixel, rows, baubleSize } = GARLAND;
  const sag = (x: number) => Math.round(Math.sin(x / width * Math.PI) * GARLAND.sag / pixel) * pixel;
  let light = '', deep = '', baubles = '', glints = '';
  for (let x = 0; x < width; x += pixel) for (let row = 0; row < rows; row++) {
    if (random() < .18) continue;
    const needle = square(x, row * pixel + sag(x), pixel);
    if (random() < .3) deep += needle; else light += needle;
  }
  for (let x = GARLAND.baubleFrom; x + baubleSize <= width; x += GARLAND.baubleEvery) {
    const y = rows * pixel + sag(x);
    baubles += square(x, y, baubleSize); glints += square(x + 1, y + 1, 1);
  }
  return [{ token: '--act-advent-green', d: light }, { token: '--act-advent-green-deep', d: deep }, { token: '--act-advent-red', d: baubles }, { token: '--act-advent-snow-hi', d: glints }];
}
