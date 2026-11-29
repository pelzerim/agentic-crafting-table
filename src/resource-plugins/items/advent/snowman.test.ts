import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SNOWMAN_HEIGHT, SNOWMAN_WIDTH, snowmanGrid } from './snowman.ts';

const tokens = readFileSync(join(import.meta.dirname, '../../../../apps/desktop/renderer/tokens.css'), 'utf8');

test('the snowman is built like the tree: three tiers of snow blocks, coal hat with a teal band, carrot, red scarf, twig arms, outlined', () => {
  const grid = snowmanGrid();
  assert.deepEqual([grid.width, grid.height], [SNOWMAN_WIDTH, SNOWMAN_HEIGHT]);
  const tones = new Set<string>(grid.paths().map(path => path.token));
  for (const token of ['--act-advent-snow-hi', '--act-advent-snow', '--act-advent-snow-lo', '--act-advent-coal', '--act-card-teal', '--act-tone-coral', '--act-advent-red', '--act-advent-bark', '--act-advent-outline']) assert.ok(tones.has(token), token);
  for (const token of tones) assert.ok(tokens.includes(`${token}:`), token);
  const widest = (from: number, to: number) => Math.max(...Array.from({ length: to - from }, (_, row) => Array.from({ length: grid.width }, (_, x) => grid.get(x, from + row) === '--act-advent-snow-hi' || grid.get(x, from + row) === '--act-advent-snow' || grid.get(x, from + row) === '--act-advent-snow-lo' ? 1 : 0).reduce<number>((sum, lit) => sum + lit, 0)));
  assert.ok(widest(7, 19) < widest(19, 31) && widest(19, 31) < widest(31, 47), 'the tiers widen downwards');
});
