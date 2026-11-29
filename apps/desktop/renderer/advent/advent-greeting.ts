import { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';

/** The Christmas greeting (ADVENT-C6): its words, its pixel letters, its garlands and the stars and flakes that drift
 * down with it. */
export const GREETING_LINES = ['Merry Christmas,', 'have a nice time with your family!'] as const;
/** How long it stays; then it fades in four steps of FADE_STEP_MS. Stars and flakes stop coming at SPAWN_UNTIL_MS. */
export const GREETING_MS = 10_000, FADE_STEP_MS = 150, SPAWN_UNTIL_MS = 6_000;

/** Eight rows a letter: capitals and ascenders from the top, the x-height from the third row, the baseline on the seventh,
 * descenders on the eighth. */
export const GREETING_FONT: Readonly<Record<string, readonly string[]>> = {
  M: ['X...X', 'XX.XX', 'X.X.X', 'X.X.X', 'X...X', 'X...X', 'X...X', '.....'],
  C: ['.XXX.', 'X...X', 'X....', 'X....', 'X....', 'X...X', '.XXX.', '.....'],
  a: ['.....', '.....', '.XXX.', '....X', '.XXXX', 'X...X', '.XXXX', '.....'],
  c: ['.....', '.....', '.XXX.', 'X....', 'X....', 'X....', '.XXX.', '.....'],
  e: ['.....', '.....', '.XXX.', 'X...X', 'XXXXX', 'X....', '.XXXX', '.....'],
  f: ['..XX', '.X..', 'XXXX', '.X..', '.X..', '.X..', '.X..', '....'],
  h: ['X....', 'X....', 'X.XX.', 'XX..X', 'X...X', 'X...X', 'X...X', '.....'],
  i: ['.X.', '...', 'XX.', '.X.', '.X.', '.X.', 'XXX', '...'],
  l: ['XX.', '.X.', '.X.', '.X.', '.X.', '.X.', 'XXX', '...'],
  m: ['.....', '.....', 'XX.X.', 'X.X.X', 'X.X.X', 'X.X.X', 'X.X.X', '.....'],
  n: ['.....', '.....', 'X.XX.', 'XX..X', 'X...X', 'X...X', 'X...X', '.....'],
  o: ['.....', '.....', '.XXX.', 'X...X', 'X...X', 'X...X', '.XXX.', '.....'],
  r: ['....', '....', 'X.XX', 'XX..', 'X...', 'X...', 'X...', '....'],
  s: ['.....', '.....', '.XXXX', 'X....', '.XXX.', '....X', 'XXXX.', '.....'],
  t: ['.X..', '.X..', 'XXXX', '.X..', '.X..', '.X..', '..XX', '....'],
  u: ['.....', '.....', 'X...X', 'X...X', 'X...X', 'X..XX', '.XX.X', '.....'],
  v: ['.....', '.....', 'X...X', 'X...X', 'X...X', '.X.X.', '..X..', '.....'],
  w: ['.....', '.....', 'X...X', 'X...X', 'X.X.X', 'X.X.X', '.X.X.', '.....'],
  y: ['.....', '.....', 'X...X', 'X...X', 'X...X', '.XXXX', '....X', '.XXX.'],
  ',': ['..', '..', '..', '..', '..', '.X', '.X', 'X.'],
  '!': ['XX', 'XX', 'XX', 'XX', 'XX', '..', 'XX', '..'],
  ' ': ['...', '...', '...', '...', '...', '...', '...', '...'],
};

/** A line of text as pixel rows, two empty columns between letters so their white edges do not join them. */
export function letteringRows(text: string): string[] {
  const glyphs = [...text].map(letter => {
    const glyph = GREETING_FONT[letter];
    if (!glyph) throw new Error(`There is no pixel letter for "${letter}"`);
    return glyph;
  });
  return Array.from({ length: 8 }, (_, row) => glyphs.map(glyph => glyph[row]).join('..'));
}
/** A line in Advent red with a white pixel edge, so it reads on both themes; without the edge, in the bright ink, which an
 * edge would run together at the small line's size. */
export function letteringGrid(text: string, { edge = true }: { edge?: boolean } = {}): PixelGrid {
  const rows = letteringRows(text);
  if (!edge) return new PixelGrid(rows[0].length, rows.length).draw(rows, { X: '--act-ink-bright' }, 0, 0);
  return new PixelGrid(rows[0].length + 2, rows.length + 2).draw(rows, { X: '--act-advent-red' }, 1, 1).outline('--act-advent-snow-hi');
}
/** Screen pixels per pixel of the small line (the first line takes twice as many): the greeting about half the window wide,
 * never under 2. */
export function greetingScale(windowWidth: number): number {
  return Math.max(2, Math.floor(windowWidth * .5 / letteringRows(GREETING_LINES[1])[0].length));
}
/** A fir garland `width` pixels long: needles in two greens over a darker row, a red bauble with a white glint every
 * twelve pixels. */
export function garlandGrid(width: number): PixelGrid {
  const grid = new PixelGrid(width, 5);
  for (let x = 0; x < width; x++) {
    if (x % 2 === 0) grid.set(x, 0, '--act-advent-needle');
    grid.set(x, 1, x % 3 === 2 ? '--act-advent-needle' : '--act-advent-needle-hi');
    grid.set(x, 2, x % 2 ? '--act-advent-needle-lo' : '--act-advent-needle');
    if (x % 12 === 6) grid.draw(['RW', 'DR'], { R: '--act-advent-red', W: '--act-advent-snow-hi', D: '--act-advent-red-deep' }, x, 3);
  }
  return grid;
}

/** The greeting's opacity `elapsed` ms after it appeared: whole until GREETING_MS, then four steps down to gone. */
export function greetingOpacity(elapsed: number): number {
  if (elapsed < GREETING_MS) return 1;
  const step = Math.floor((elapsed - GREETING_MS) / FADE_STEP_MS);
  return step >= 4 ? 0 : (4 - step) / 5;
}

export type GreetingFlake = { kind: 'star' | 'flake'; x: number; delay: number; speed: number; sway: number };
/** A few dozen silver stars and snowflakes that drift down from the top of the window, the last starting before
 * SPAWN_UNTIL_MS. The same seed gives the same sky. */
export function greetingFlakes(seed: number, count = 36): GreetingFlake[] {
  let state = seed >>> 0 || 1;
  const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
  return Array.from({ length: count }, (_, index) => ({
    kind: index % 3 === 0 ? 'star' : 'flake', x: next(), delay: Math.floor(next() * SPAWN_UNTIL_MS * .95), speed: 18 + Math.round(next() * 16), sway: next() * Math.PI * 2,
  }));
}

/** Whether the greeting starts now: allowed (on the plain map), not already showing, due today and not yet shown this local day. */
export function greetingStarts({ allowed, showing, due, shownToday }: { allowed: boolean; showing: boolean; due: boolean; shownToday: boolean }): boolean {
  return allowed && !showing && due && !shownToday;
}
/** A key or a click while the greeting shows sends it away and does nothing else (ADVENT-C6). */
export function dismissGreeting(event: { preventDefault(): void; stopPropagation(): void }, hide: () => void): void {
  event.preventDefault(); event.stopPropagation(); hide();
}
