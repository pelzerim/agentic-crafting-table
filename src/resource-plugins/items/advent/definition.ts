import { defineResourcePlugin } from '../../define.ts';
import { TREE_HEIGHT, TREE_WIDTH, validDecorationData } from './tree.ts';
import { SLED_HEIGHT, SLED_SCALE, SLED_WIDTH, validSledData } from './sled.ts';
import { SNOWMAN_HEIGHT, SNOWMAN_WIDTH } from './snowman.ts';

export const TREE_TYPE = 'advent.christmas-tree', SLED_TYPE = 'advent.sled', SNOWMAN_TYPE = 'advent.snowman';
const settingsHelp = 'From the Advent calendar. It shows on the map only while its gift is on; switched off, it is kept and comes back with the gift.';

/** The Christmas tree (Day 3): a pixel tree standing on the map, decorated in its own view. Its decorations are its data:
 * `decorations`, a list of `{ kind, x, y }` in tree pixels; `christmasEve` is set once the Day 24 star and lights arrived. */
export const christmasTree = defineResourcePlugin({
  settingsHelp: `A block-built Christmas tree to stand on the map. Open it to decorate it from a tray of baubles, lights, candy canes and more. ${settingsHelp}`,
  id: TREE_TYPE, apiVersion: 1, schemaVersion: 1, name: 'Christmas tree', icon: 'tree', preferredView: 'focus',
  advent: { gift: 'christmas-tree-item' },
  view: { width: 720, height: 620, minWidth: 560 },
  mapSizes: { defaultSize: 'small', sizes: {
    small: { width: TREE_WIDTH * 2, height: TREE_HEIGHT * 2, summaryLines: 0, description: 'The tree and its decorations, 2 px a pixel.' },
  } },
  appearance: { tone: 'mint', shape: 'rounded', size: 'small', width: TREE_WIDTH * 2, sprite: true },
  creation: { label: 'Add Christmas tree', shortLabel: 'Tree' },
  fields: {},
  validateData: data => validDecorationData(data.decorations) && (data.christmasEve === undefined || typeof data.christmasEve === 'boolean'),
});

/** The sled's card: its 62×22 sprite on the map's minimum card height. */
export const SLED_CARD = { width: SLED_WIDTH * SLED_SCALE, height: Math.max(24, SLED_HEIGHT * SLED_SCALE) };
/** Santa's sled (Day 4): parked on the map, driven with the arrow keys or W A S D by the map's sled layer. It keeps the way
 * it faces in `facing`; its place is its place on the map. */
export const santaSled = defineResourcePlugin({
  settingsHelp: `Santa in his sled behind a reindeer, parked on the map. Click it, or focus it and press Enter, to drive it with the arrow keys or W A S D; Escape parks it. ${settingsHelp}`,
  id: SLED_TYPE, apiVersion: 1, schemaVersion: 1, name: 'Santa’s sled', icon: 'sled', preferredView: 'focus',
  advent: { gift: 'santa-sled' }, archiveLabel: 'Remove sled',
  view: { width: 560, height: 320, minWidth: 420 },
  mapSizes: { defaultSize: 'small', sizes: {
    small: { ...SLED_CARD, summaryLines: 0, description: 'The sled and its reindeer, 2 px a pixel.' },
  } },
  appearance: { tone: 'rose', shape: 'rounded', size: 'small', width: SLED_CARD.width, sprite: true },
  creation: { label: 'Add Santa’s sled', shortLabel: 'Sled' },
  fields: {},
  validateData: validSledData,
});

/** The snowman (Day 23): a pixel snowman standing on the map, like the tree; it keeps no data of its own. */
export const snowman = defineResourcePlugin({
  settingsHelp: `A block-built snowman to stand beside your Christmas tree. ${settingsHelp}`,
  id: SNOWMAN_TYPE, apiVersion: 1, schemaVersion: 1, name: 'Snowman', icon: 'snowman', preferredView: 'focus',
  advent: { gift: 'snowman-item' },
  view: { width: 480, height: 560, minWidth: 360 },
  mapSizes: { defaultSize: 'small', sizes: {
    small: { width: SNOWMAN_WIDTH * 2, height: SNOWMAN_HEIGHT * 2, summaryLines: 0, description: 'The snowman, 2 px a pixel.' },
  } },
  appearance: { tone: 'blue', shape: 'rounded', size: 'small', width: SNOWMAN_WIDTH * 2, sprite: true },
  creation: { label: 'Add snowman', shortLabel: 'Snowman' },
  fields: {},
});
