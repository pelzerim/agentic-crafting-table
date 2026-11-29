import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADVENT_DOORS } from '../../../../packages/core/advent/advent.ts';
import { PixelGrid } from '../../../../src/resource-plugins/items/advent/pixels.ts';
import { cardThumbnails, twinklePick } from './advent-card.ts';
import { GIFT_THUMBNAILS, presentThumbnail } from './advent-thumbnails.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');

test('the Christmas card holds the 24 gifts in day order, each as the thumbnail its gift supplies, the present where none does', () => {
  const tree = () => new PixelGrid(2, 2).draw(['XX', 'X.'], { X: '--act-advent-needle' });
  const thumbnails = cardThumbnails({ 'christmas-tree-item': { thumbnail: tree }, snow: {} });
  assert.deepEqual(thumbnails.map(thumbnail => [thumbnail.day, thumbnail.title]), ADVENT_DOORS.map(door => [door.day, door.title]));
  assert.deepEqual(thumbnails[2].grid.paths(), tree().paths());
  assert.deepEqual(thumbnails[1].grid.paths(), presentThumbnail().paths(), 'a gift without a thumbnail shows the present');
});

test('every gift has a pixel thumbnail of its own, in tokens, no two alike', () => {
  assert.deepEqual(Object.keys(GIFT_THUMBNAILS).sort(), ADVENT_DOORS.map(door => door.id).sort());
  const drawn = Object.entries(GIFT_THUMBNAILS).map(([id, thumbnail]) => [id, JSON.stringify(thumbnail().paths())] as const);
  for (const [id, paths] of drawn) {
    assert.ok(paths.length > 2, id);
    for (const { token } of JSON.parse(paths) as { token: string }[]) assert.ok(tokens.includes(`${token}:`), `${id} ${token}`);
  }
  assert.equal(new Set(drawn.map(([, paths]) => paths)).size, drawn.length);
});

test('three lights dim at a time, never the same one twice in a pick', () => {
  let state = 0;
  const random = () => { state = (state + .37) % 1; return state; };
  const pick = twinklePick(10, random);
  assert.equal(pick.length, 3);
  assert.equal(new Set(pick).size, 3);
  assert.ok(pick.every(index => index >= 0 && index < 10));
  assert.deepEqual(twinklePick(2, random).sort(), [0, 1], 'fewer lights than three: all of them');
  assert.deepEqual(twinklePick(0, random), []);
});

test('thumbnails of white things carry the sprite outline, and the snowflake is a blue that reads on a light tile', () => {
  const tokensOf = (id: string) => GIFT_THUMBNAILS[id]().paths().map(path => path.token);
  for (const id of ['santa-hats', 'star-and-card', 'snowman-item', 'snow-settles']) assert.ok(tokensOf(id).includes('--act-advent-outline'), id);
  assert.deepEqual(tokensOf('snow'), ['--act-advent-bulb-blue']);
});
