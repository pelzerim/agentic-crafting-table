import { PIXEL_GLYPHS } from '../../../../src/resource-plugins/pixel-glyphs.ts';
import type { MemoryGlyph } from '../../../../packages/core/advent/advent-memory.ts';
import type { Palette } from './advent-sprites.ts';

type Sprite = { rows: readonly string[]; palette: Palette };

/** Day 14: the cocoa cup, 16×15, drawn at 3 px a pixel. S steam, M and m the marshmallow, R the rim, C cocoa, U the mug, E its
 * eyes and mouth, P its cheeks, D the saucer. */
export const CUP_PALETTE: Palette = {
  S: '--act-advent-steam', M: '--act-advent-mallow', m: '--act-advent-mallow-shade', R: '--act-advent-cup-rim', C: '--act-advent-cocoa',
  U: '--act-advent-cup', E: '--act-advent-cup-ink', P: '--act-advent-cheek', D: '--act-line-strong',
};
const CUP = [
  '................', '................', '................', '................', '................',
  '..RRRRRRRRRRR...', '..RCCCCCCCCCR...', '..UUUUUUUUUUUUU.', '..UUUUUUUUUUU.U.', '..UUUEUUUEUUU.U.',
  '..UUUEUUUEUUUUU.', '..UPUUEUEUUPU...', '...UUUUEUUUU....', '....UUUUUUU.....', '.DDDDDDDDDDDDD..',
];
/** The cup repeats after this many steps; a step is `CUP_STEP_MS`. */
export const CUP_STEPS = 8;
export const CUP_STEP_MS = 320;
/** The cup at `step`: two wisps of steam rising in turn, the marshmallow up for two steps and down for two, and the eyes shut
 * while it blinks. */
export function cupFrame(step: number, blink: boolean): string[] {
  const rows = CUP.map(row => [...row]), at = step % CUP_STEPS;
  const put = (x: number, y: number, letter: string) => { rows[y][x] = letter; };
  [5, 9].forEach((x, wisp) => { for (let y = 0; y < 4; y++) if ((y + at + wisp) % 4 !== 3) put(x + (y + at + wisp) % 2, y, 'S'); });
  const up = at % 4 < 2;
  if (up) { put(6, 4, 'M'); put(7, 4, 'M'); put(8, 4, 'm'); }
  put(6, 5, 'M'); put(7, 5, 'M'); put(8, 5, 'm'); put(6, 6, up ? 'C' : 'M'); put(7, 6, up ? 'C' : 'M');
  if (blink) { put(5, 9, 'U'); put(9, 9, 'U'); }
  return rows.map(row => row.join(''));
}

/** Day 15: the person's star (the 12×12 `star` glyph in silver) and Bauble's red bauble (B body, C cap, H glint,
 * S band), drawn at 4 px a pixel. */
export const STAR_PIECE: Sprite = { rows: PIXEL_GLYPHS[12].star, palette: { X: '--act-advent-star-ink' } };
export const BAUBLE_PIECE: Sprite = {
  rows: ['............', '.....CC.....', '....CCCC....', '...BBBBBB...', '..BHHBBBBB..', '.BHBBBBBBBB.', '.SSSSSSSSSS.', '.BBBBBBBBBB.', '.BBBBBBBBBB.', '..BBBBBBBB..', '...BBBBBB...', '............'],
  palette: { B: '--act-advent-red', C: '--act-line-strong', H: '--act-advent-snow-hi', S: '--act-advent-snow-hi' },
};

/** Day 16: the raccoon of the morning stretch, 18×21 in the working raccoon's tones (B fur, D band, L pale), at 8 px a pixel. */
export const RACCOON_PALETTE: Palette = { B: '--act-working-raccoon', D: '--act-working-raccoon-band', L: '--act-working-raccoon-pale' };
type Arms = 'down' | 'up' | 'over-left' | 'over-right' | 'shrug' | 'hips' | 'swing-a' | 'swing-b';
type Pose = { arms: Arms; lift?: number; headX?: number; headY?: number; eyes?: number; legs?: 'stand' | 'march-a' | 'march-b' };
const HEAD = ['BB........BB', 'BLB......BLB', 'BBBBBBBBBBBB', 'BBBBBBBBBBBB', 'BDDDDBBDDDDB', 'DDLDDBBDDLDD', 'BDDDDLLDDDDB', '.BBLLLLLLBB.', '..BBLDDLBB..'];
const BODY = ['.BBBBBBBB.', 'BBLLLLLLBB', 'BBLLLLLLBB', 'BBLLLLLLBB', '.BBBBBBBB.'];
const WIDTH = 18, HEIGHT = 21;
function raccoonPose({ arms, lift = 0, headX = 0, headY = 0, eyes = 0, legs = 'stand' }: Pose): string[] {
  const rows = Array.from({ length: HEIGHT }, () => Array<string>(WIDTH).fill('.'));
  const put = (x: number, y: number, letter: string) => { if (y >= 0 && y < HEIGHT && x >= 0 && x < WIDTH) rows[y][x] = letter; };
  const body = 12 - lift, headLeft = 3 + headX, headTop = 3 - lift + headY;
  const leg = (x: number, bottom: number) => { for (let y = body + 5; y <= bottom; y++) { put(x, y, 'B'); put(x + 1, y, 'B'); } };
  leg(5, legs === 'march-a' ? 18 : 20); leg(11, legs === 'march-b' ? 18 : 20);
  if (legs === 'march-a') put(6, 19, 'D'); else if (legs === 'march-b') put(12, 19, 'D');
  for (const [x, y, letter] of [[14, body + 4, 'D'], [15, body + 4, 'B'], [16, body + 3, 'D'], [16, body + 2, 'B'], [17, body + 1, 'D']] as const) put(x, y, letter);
  BODY.forEach((row, y) => [...row].forEach((letter, x) => { if (letter !== '.') put(4 + x, body + y, letter); }));
  HEAD.forEach((row, y) => [...row].forEach((letter, x) => { if (letter !== '.') put(headLeft + x, headTop + y, y === 5 && letter === 'L' ? 'D' : letter); }));
  put(headLeft + 2 + eyes, headTop + 5, 'L'); put(headLeft + 9 + eyes, headTop + 5, 'L');
  const left: [number, number, string?][] = [], right: [number, number, string?][] = [];
  const reach = (side: typeof left, x: number) => { for (let y = headTop + 1; y <= body + 1; y++) side.push([x, y]); };
  switch (arms) {
    case 'up': reach(left, 2); reach(right, 15); left.push([2, headTop, 'L']); right.push([15, headTop, 'L']); break;
    case 'over-left': reach(right, 16); right.push([15, headTop, 'B'], [14, headTop - 1, 'L']); left.push([3, body + 1], [3, body + 2], [3, body + 3, 'L']); break;
    case 'over-right': reach(left, 1); left.push([2, headTop, 'B'], [3, headTop - 1, 'L']); right.push([14, body + 1], [14, body + 2], [14, body + 3, 'L']); break;
    case 'shrug': left.push([3, body], [3, body + 1], [3, body + 2, 'L']); right.push([14, body], [14, body + 1], [14, body + 2, 'L']); break;
    case 'hips': left.push([3, body + 1], [2, body + 2], [3, body + 3, 'L']); right.push([14, body + 1], [15, body + 2], [14, body + 3, 'L']); break;
    case 'swing-a': left.push([3, body + 1], [2, body + 2], [1, body + 3, 'L']); right.push([14, body + 1], [14, body + 2], [15, body + 1, 'L']); break;
    case 'swing-b': left.push([3, body + 1], [3, body + 2], [2, body + 1, 'L']); right.push([14, body + 1], [15, body + 2], [16, body + 3, 'L']); break;
    default: left.push([3, body + 1], [3, body + 2], [3, body + 3, 'L']); right.push([14, body + 1], [14, body + 2], [14, body + 3, 'L']);
  }
  for (const [x, y, letter = 'B'] of [...left, ...right]) put(x, y, letter);
  return rows.map(row => row.join(''));
}
/** The two poses of each stretch, in the order of `STRETCHES`. */
export const STRETCH_POSES: readonly (readonly [string[], string[]])[] = ([
  [{ arms: 'up' }, { arms: 'up', lift: 1 }],
  [{ arms: 'over-left', headX: -1 }, { arms: 'over-right', headX: 1 }],
  [{ arms: 'down' }, { arms: 'shrug', headY: 1 }],
  [{ arms: 'hips', eyes: -1, headX: -1 }, { arms: 'hips', eyes: 1, headX: 1 }],
  [{ arms: 'swing-a', legs: 'march-a' }, { arms: 'swing-b', legs: 'march-b' }],
] satisfies [Pose, Pose][]).map(([first, second]) => [raccoonPose(first), raccoonPose(second)] as const);
/** The raccoon lying down after the last stretch. */
export const RACCOON_LYING = ['..BBBB.L.', 'DBBBBBDD.', 'BDBDBDLL.'];

/** Day 18: the knitted mittens, 14×13 at 6 px a pixel (M body, D line, C cuff, W cuff stitch). The Kit's is drawn mirrored. */
export const MITTENS: Readonly<Record<'rock' | 'paper' | 'scissors', readonly string[]>> = {
  rock: ['....MMMMMM....', '...MMMMMMMM...', '..MMMMMMMMMM..', '..MMMMMMMMMMM.', '..MMMMMMMMMMM.', '.MMMMMMMMMMMM.', '.MMMMMMMMMMMM.', '.MDDDDDDMMMMM.', '..MMMMMMMMMM..', '...MMMMMMMM...', '...CCCCCCCC...', '...CWCWCWCW...', '...CCCCCCCC...'],
  paper: ['.....MMMM.....', '....MMMMMM....', '....MMMMMM....', '....MMMMMM....', '.M..MMMMMM....', '.MM.MMMMMM....', '.MMMMMMMMM....', '..MMMMMMMM....', '...MMMMMMM....', '....MMMMMM....', '....CCCCCC....', '....CWCWCW....', '....CCCCCC....'],
  scissors: ['..MM.....MM...', '..MM....MM....', '...MM...MM....', '...MM..MM.....', '....MMMMM.....', '...MMMMMMM....', '..MMMMMMMM....', '..MDDMMMMM....', '...MMMMMMM....', '....MMMMMM....', '....CCCCCC....', '....CWCWCW....', '....CCCCCC....'],
};
export const MITTEN_PALETTES: Readonly<Record<'you' | 'kit', Palette>> = {
  you: { M: '--act-advent-mitten', D: '--act-advent-mitten-line', C: '--act-advent-cuff', W: '--act-advent-cuff-line' },
  kit: { M: '--act-advent-mitten-opp', D: '--act-advent-mitten-opp-line', C: '--act-advent-cuff', W: '--act-advent-cuff-line' },
};

/** Day 21: the fortune cookie, 18×11 at 6 px a pixel (K cookie, H its glint, D the fold). */
export const COOKIE: Sprite = {
  rows: ['......KKKKKK......', '....KKKKKKKKKK....', '...KKHHKKKKKKKK...', '..KKHKKKKKKKKKKK..', '.KKKKKKKKKKKKKKKK.', '.KKKKKKKKKKKKKKKK.', 'KKKKKKKKDDKKKKKKKK', 'KKKKKKKDDDDKKKKKKK', '.KKKKKDD..DDKKKKK.', '..KKKDD....DDKKK..', '...DDD......DDD...'],
  palette: { K: '--act-advent-cookie', H: '--act-advent-cookie-light', D: '--act-advent-cookie-shade' },
};

/** Day 22: each memory pair's glyph in its own existing tone. */
export const MEMORY_TONES: Readonly<Record<MemoryGlyph, `--act-${string}`>> = {
  star: '--act-advent-star-ink', bauble: '--act-tone-coral', tree: '--act-tone-green', snowflake: '--act-info',
  gift: '--act-card-violet', candle: '--act-copper', mitten: '--act-card-rose', bell: '--act-card-teal',
};
