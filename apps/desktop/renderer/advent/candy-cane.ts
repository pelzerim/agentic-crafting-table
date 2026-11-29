/** Day 10, Candy cane cursor: the pointer over the map is a candy cane, and a fast move leaves sugar crumbs. The pixels and
 * the trail's rules live here; `candy-cane.tsx` puts them on the map. */

/** 16×16, drawn at 2×: K the deep red outline, R red and W white stripes. The straight tip is the top left corner, the hook
 * bottom right. */
export const CANE = [
  'KK..............', 'KWK.............', 'KRWK............', '.KRWK...........', '..KWRK..........', '...KWRK.........', '....KRWK........', '.....KRWK.......',
  '......KWRK..KK..', '.......KWRKKRWK.', '........KRWRWKRK', '.........KRWK.WK', '..........KK..RK', '..............K.', '................', '................',
] as const;
export const CANE_PALETTE = { K: '--act-advent-red-deep', R: '--act-advent-red', W: '--act-advent-snow-hi' } as const;
type CaneColours = Record<keyof typeof CANE_PALETTE, string>;

/** The CSS cursor: the cane as an SVG data URI in the given colours (the tokens' current values; a cursor image cannot
 * read CSS variables), its hot spot on the tip, the system arrow if the image fails. */
export function caneCursor(colours: CaneColours): string {
  const paths = new Map<string, string>();
  CANE.forEach((row, y) => [...row].forEach((cell, x) => { if (cell !== '.') paths.set(cell, `${paths.get(cell) ?? ''}M${x} ${y}h1v1h-1z`); }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 16 16" shape-rendering="crispEdges">${[...paths].map(([cell, d]) => `<path fill="${colours[cell as keyof CaneColours]}" d="${d}"/>`).join('')}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 1 1, default`;
}

/** The sugar trail: a 2 px crumb every `every` px of a move faster than `fast` px a second, at most `most` at once, each
 * gone in `life` seconds, in `colours` in turn. */
export const SUGAR = { every: 28, fast: 300, most: 8, life: .6, size: 2, colours: ['--act-advent-red', '--act-advent-snow-hi', '--act-advent-green'] } as const;
export type SugarTrail = { travelled: number; dropped: number };
/** One pointer move of `distance` px over `seconds`, with `alive` crumbs showing: the trail after it, and the colour of the
 * crumb it drops, if any. A slow move starts the count again. */
export function sugarTrail(trail: SugarTrail, distance: number, seconds: number, alive: number): { trail: SugarTrail; crumb?: typeof SUGAR.colours[number] } {
  if (seconds <= 0 || distance / seconds < SUGAR.fast) return { trail: { ...trail, travelled: 0 } };
  const travelled = trail.travelled + distance;
  if (travelled < SUGAR.every) return { trail: { ...trail, travelled } };
  if (alive >= SUGAR.most) return { trail: { ...trail, travelled: 0 } };
  return { trail: { travelled: 0, dropped: trail.dropped + 1 }, crumb: SUGAR.colours[trail.dropped % SUGAR.colours.length] };
}
