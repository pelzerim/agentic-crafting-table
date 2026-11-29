import { PixelGrid } from './pixels.ts';
import type { Palette } from './pixels.ts';

/** The snowman (Day 23), built like the tree: three tiers of bevelled snow blocks, a coal hat with a teal band, coal eyes
 * and buttons, a carrot nose, a red scarf and twig arms, outlined; 2 px a pixel on the map. */
export const SNOWMAN_WIDTH = 30, SNOWMAN_HEIGHT = 49;
const BEVEL = ['LLLM', 'LMMD', 'LMMD', 'MDDD'];
const SNOW: Palette = { L: '--act-advent-snow-hi', M: '--act-advent-snow', D: '--act-advent-snow-lo' };
const COAL = '--act-advent-coal', SCARF = '--act-advent-red', SCARF_SHADE = '--act-advent-red-deep', CARROT = '--act-tone-coral', TWIG = '--act-advent-bark';

export function snowmanGrid(): PixelGrid {
  const grid = new PixelGrid(SNOWMAN_WIDTH, SNOWMAN_HEIGHT), set = (x: number, y: number, token: Parameters<PixelGrid['set']>[2]) => grid.set(x + 1, y + 1, token);
  const tier = (left: number, right: number, top: number, bottom: number) => { for (let x = left; x < right; x += 4) for (let y = top; y < bottom; y += 4) grid.draw(BEVEL, SNOW, x + 1, y + 1); };
  tier(8, 20, 6, 18); tier(4, 24, 18, 30); tier(0, 28, 30, 46);
  for (let x = 10; x < 18; x++) { for (let y = 0; y < 4; y++) set(x, y, y === 0 ? '--act-advent-coal-hi' : COAL); set(x, 4, '--act-card-teal'); }
  for (let x = 8; x < 20; x++) set(x, 5, COAL);
  for (const [x, y] of [[10, 9], [11, 9], [10, 10], [11, 10], [16, 9], [17, 9], [16, 10], [17, 10]]) set(x, y, COAL);
  for (const [x, y] of [[13, 12], [14, 12], [15, 12], [16, 12], [13, 13], [14, 13]]) set(x, y, CARROT);
  for (const [x, y] of [[10, 15], [12, 16], [15, 16], [17, 15]]) set(x, y, COAL);
  for (let x = 8; x < 20; x++) { set(x, 17, SCARF); set(x, 18, x % 3 ? SCARF : SCARF_SHADE); }
  for (let y = 19; y < 24; y++) { set(16, y, SCARF); set(17, y, SCARF_SHADE); }
  set(16, 24, SCARF);
  for (const [x, y] of [[13, 21], [14, 21], [13, 22], [14, 22], [13, 25], [14, 25], [13, 26], [14, 26], [13, 34], [14, 34], [13, 35], [14, 35]]) set(x, y, COAL);
  for (const [x, y] of [[3, 22], [2, 21], [1, 20], [0, 19], [2, 19], [24, 22], [25, 21], [26, 20], [27, 19], [25, 19]]) set(x, y, TWIG);
  return grid.outline('--act-advent-outline');
}
