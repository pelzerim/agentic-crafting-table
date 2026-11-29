import { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';
import type { Palette, Token } from '../../../../src/resource-plugins/items/advent/pixels.ts';
import { PIXEL_GLYPHS } from '../../../../src/resource-plugins/pixel-glyphs.ts';
import { DECORATIONS, treeGrid } from '../../../../src/resource-plugins/items/advent/tree.ts';
import { sledGrid } from '../../../../src/resource-plugins/items/advent/sled.ts';
import { snowmanGrid } from '../../../../src/resource-plugins/items/advent/snowman.ts';
import { RACCOON, SHEEP } from '../grazing.ts';
import { OUTFITS, SANTA_HATS } from './outfits.ts';
import { CANE, CANE_PALETTE } from './candy-cane.ts';
import { SMALL_PRESENTS } from './christmas-colours.ts';
import { COOKIE, CUP_PALETTE, MITTENS, MITTEN_PALETTES, RACCOON_PALETTE, STRETCH_POSES, cupFrame } from './advent-play-sprites.ts';

/** Each gift's thumbnail on the Christmas card (Day 24), by gift id: its own sprite, or its glyph in one of its colours. The
 * registry's entries hand them to the card (`AdventGiftModule.thumbnail`). */
const sprite = (rows: readonly string[], palette: Palette, outline?: Token) => {
  const grid = new PixelGrid(rows[0].length + (outline ? 2 : 0), rows.length + (outline ? 2 : 0)).draw(rows, palette, outline ? 1 : 0, outline ? 1 : 0);
  return outline ? grid.outline(outline) : grid;
};
const glyph = (name: keyof typeof PIXEL_GLYPHS[12], token: Token) => sprite(PIXEL_GLYPHS[12][name], { X: token });
const SHEEP_PALETTE: Palette = { X: '--act-working-sheep', H: '--act-working-sheep-head', R: '--act-advent-red', W: '--act-advent-snow-hi' };
const RACCOON_TONES: Palette = { B: '--act-working-raccoon', D: '--act-working-raccoon-band', L: '--act-working-raccoon-pale' };
const FLAME: Palette = { F: '--act-advent-flame', W: '--act-advent-wax', G: '--act-advent-needle', g: '--act-advent-needle-lo', R: '--act-advent-red' };

export const GIFT_THUMBNAILS: Readonly<Record<string, () => PixelGrid>> = {
  'santa-hats': () => new PixelGrid(9, 8).draw(SHEEP[0], SHEEP_PALETTE, 1, 3).draw(SANTA_HATS.sheep, SHEEP_PALETTE, 1, 1).outline('--act-advent-outline'),
  snow: () => glyph('snowflake', '--act-advent-bulb-blue'),
  'christmas-tree-item': () => treeGrid(),
  'santa-sled': () => sledGrid(0, 'right'),
  'christmas-plot-colour': () => sprite(['GgGRGgGgRGgG', 'r..........r', 'r..PP......r', 'r..PP...PP.r', 'r.......PP.r', 'rrrrrrrrrrrr'],
    { G: '--act-advent-needle', g: '--act-advent-needle-lo', R: '--act-advent-red', r: '--act-advent-red-deep', P: '--act-advent-red' }),
  'advent-wreath': () => sprite(['.F..F..F..F.', '.W..W..W..W.', '.W..W..W..W.', '.W..W..W..W.', 'GgGRgGgRGgGg', '.gGgGgGgGgG.'], FLAME),
  'christmas-project-colour': () => sprite(['GgGRGgGgRGgG', 'n..........n', 'n.PP.......n', 'n.PP...PP..n', 'n.......PP.n', 'nnnnnnnnnnnn'],
    { G: '--act-advent-needle', g: '--act-advent-needle-lo', R: '--act-advent-red', n: '--act-advent-green-deep', P: '--act-advent-green' }),
  'christmas-critters': () => {
    const tree = OUTFITS['raccoon-tree'];
    return new PixelGrid(RACCOON[0][0].length, tree.above + RACCOON[0].length).draw(RACCOON[0], RACCOON_TONES, 0, tree.above).draw(tree.rows, tree.palette, tree.x, 0);
  },
  'christmas-chrome': () => sprite(['GgGgGgGgGgGg', 'gGRgGgGgRgGg', '..R.....R...', '............', 'SSSSSSSSSSSS'],
    { G: '--act-advent-needle', g: '--act-advent-needle-lo', R: '--act-advent-red', S: '--act-hotbar-slot' }),
  'candy-cane-cursor': () => sprite(CANE.slice(0, 14), CANE_PALETTE),
  'christmas-video': () => glyph('video', '--act-advent-red'),
  'fairy-lights': () => sprite(['CCCCCCCCCCCC', '.c..c..c..c.', 'RR.GG.BB.WW.', 'RR.GG.BB.WW.'],
    { C: '--act-advent-bulb-cap', c: '--act-advent-bulb-cap', R: '--act-advent-red', G: '--act-advent-green', B: '--act-advent-bulb-blue', W: '--act-advent-bulb-white' }),
  'christmas-poem': () => glyph('poem', '--act-advent-green'),
  'cocoa-break': () => sprite(cupFrame(0, false), CUP_PALETTE),
  'tic-tac-toe': () => glyph('tic-tac-toe', '--act-advent-star-ink'),
  'morning-stretch': () => sprite(STRETCH_POSES[0][0], RACCOON_PALETTE),
  'cinnamon-rolls': () => glyph('video', '--act-advent-cookie'),
  'rock-paper-scissors': () => sprite(MITTENS.rock, MITTEN_PALETTES.you),
  'fireplace-video': () => glyph('video', '--act-advent-flame'),
  'snow-settles': () => sprite(['.WWW.WWWWW..', 'WSWWWWSWWWWW', 'L..........L', 'L..........L', 'L..........L', 'LLLLLLLLLLLL'],
    { W: '--act-advent-snow-hi', S: '--act-advent-snow-lo', L: '--act-advent-outline' }),
  'fortune-cookie': () => sprite(COOKIE.rows, COOKIE.palette),
  'memory-game': () => glyph('memory-cards', '--act-advent-bulb-blue'),
  'snowman-item': () => snowmanGrid(),
  'star-and-card': () => sprite(DECORATIONS.star.rows, DECORATIONS.star.palette, '--act-advent-outline'),
};
/** The present, for a gift whose entry supplies no thumbnail. */
export const presentThumbnail = () => sprite(SMALL_PRESENTS[0].rows, SMALL_PRESENTS[0].palette);
