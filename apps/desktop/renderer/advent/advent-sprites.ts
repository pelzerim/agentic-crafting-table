/** The Advent calendar's sprites (ADVENT-C1): rows of letters, each letter a colour token, drawn at 2 px a pixel. */
export type Palette = Readonly<Record<string, `--act-${string}`>>;

export const PRESENT_PALETTE: Palette = { R: '--act-advent-red', D: '--act-advent-red-deep', G: '--act-advent-green', W: '--act-advent-snow-hi' };
/** The lid and its bow: the top half of the 16×16 present. */
export const PRESENT_LID = ['................', '....GG....GG....', '...G..G..G..G...', '...G...GG...G...', '.....GGGGGG.....', 'RRRRRRRGGRRRRRRR', 'RRRRRRRGGRRRRRRR', 'DDDDDDDDDDDDDDDD'];
export const PIXEL_DIGITS: Readonly<Record<number, readonly string[]>> = {
  0: ['XXX', 'X.X', 'X.X', 'X.X', 'XXX'], 1: ['.X.', 'XX.', '.X.', '.X.', 'XXX'], 2: ['XXX', '..X', 'XXX', 'X..', 'XXX'], 3: ['XXX', '..X', '.XX', '..X', 'XXX'],
  4: ['X.X', 'X.X', 'XXX', '..X', '..X'], 5: ['XXX', 'X..', 'XXX', '..X', 'XXX'], 6: ['XXX', 'X..', 'XXX', 'X.X', 'XXX'], 7: ['XXX', '..X', '..X', '.X.', '.X.'],
  8: ['XXX', 'X.X', 'XXX', 'X.X', 'XXX'], 9: ['XXX', 'X.X', 'XXX', '..X', 'XXX'],
};
/** The box, the bottom half, with the door's number in white; without a day it is the opened present's empty box. */
export function presentBox(day?: number): string[] {
  const rows = Array.from({ length: 7 }, () => [...'.RRRRRRRRRRRRRR.']).concat([[...'.DDDDDDDDDDDDDD.']]);
  const digits = day === undefined ? '' : String(day), start = digits.length === 1 ? 6 : 4;
  [...digits].forEach((digit, index) => PIXEL_DIGITS[Number(digit)].forEach((row, y) => [...row].forEach((cell, x) => { if (cell === 'X') rows[y + 1][start + index * 4 + x] = 'W'; })));
  return rows.map(row => row.join(''));
}
/** One SVG path per colour of a sprite, in sprite pixels. */
export function spritePaths(rows: readonly string[], palette: Palette): { token: string; d: string }[] {
  const paths = new Map<string, string>();
  rows.forEach((row, y) => [...row].forEach((cell, x) => { if (cell !== '.') paths.set(palette[cell], (paths.get(palette[cell]) ?? '') + `M${x} ${y}h1v1h-1z`); }));
  return [...paths].map(([token, d]) => ({ token, d }));
}
