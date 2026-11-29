import type { Palette } from './advent-sprites.ts';

/** Day 6, Advent wreath: four candles in a row on a fir branch (an Adventsgesteck) at the bottom left of the map, above the
 * zoom bar. One pixel here is 2 px on screen. The pixels and the placement live here; `wreath.tsx` draws them. */
export const WREATH = {
  width: 68, height: 50, pixel: 2,
  /** Drawn larger on screen, 3 px a pixel, from its bottom left corner. */
  scale: 1.5,
  /** The left edge of each candle in px, standing 6 px into the branch. */
  candles: [8, 24, 40, 56], candleFoot: 6, candleWidth: 4, candleRows: 8,
  /** Where it stands: at the zoom bar's left edge, 8 px over its top (54 px up); and over the toasts, which start 20 px up. */
  left: 84, bottom: 62, toastsBottom: 20, overToasts: 8,
  /** How long the match strikes before the candle burns, and how long each flame frame shows, in seconds. */
  strike: .3, flicker: .8,
} as const;

/** G and g the needles in two greens, R the berries, B the wood under them. */
export const BRANCH = [
  '.G...G...G...G...G...G...G...G...G',
  'gGGgGGgGGgGGgGGgGGgGGgGGgGGgGGgGGg',
  'gGRGgGgRGgGGRGgGgRGgGGRGgGgRGgGGRG',
  '..gBgBgBgBgBgBgBgBgBgBgBgBgBgBgB..',
] as const;
export const BRANCH_PALETTE: Palette = { G: '--act-advent-green', g: '--act-advent-green-deep', R: '--act-advent-red', B: '--act-advent-bark' };
/** The two frames a flame flickers between: F the flame, C its core. */
export const FLAME = [['.F.', 'FFF', 'FCF', '.C.'], ['F..', '.FF', 'FCF', '.C.']] as const;
export const FLAME_PALETTE: Palette = { F: '--act-advent-flame', C: '--act-advent-flame-core' };
/** The matchstick held to a candle: R its head, S the stick. */
export const MATCH = ['.....RR.', '.....RR.', '....S...', '...S....', '..S.....', '.S......', 'S.......', '........'] as const;
export const MATCH_PALETTE: Palette = { R: '--act-advent-red', S: '--act-copper' };

/** A candle's wax in px: eight rows, less one per Sunday it has burnt (`candleRowsShorter`). */
export const candleHeight = (shorter: number) => (WREATH.candleRows - shorter) * WREATH.pixel;
/** The wreath's distance from the bottom: above the zoom bar, or over the toasts while `toasts` px of them show. */
export const wreathBottom = (toasts: number) => Math.max(WREATH.bottom, toasts > 0 ? WREATH.toastsBottom + toasts + WREATH.overToasts : 0);
