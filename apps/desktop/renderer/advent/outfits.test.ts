import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANIMALS, FRONT, SHEEP } from '../grazing.ts';
import { FRONT_HAT, OUTFITS, SANTA_HATS, hatRows, outfitRows, outfitSeed, outfitsFor, wearsSantaHat } from './outfits.ts';

const mirrored = (row: string) => [...row].reverse().join('');

test('Santa hats sit on the head of each walking animal and kit, two tones, the bobble hanging behind', () => {
  const heads = { sheep: [5, 6], raccoon: [6, 7, 8], kit: [4, 5, 6] } as const;
  const sprites = { sheep: SHEEP[0], raccoon: ANIMALS.raccoon.walk[0], kit: ANIMALS.raccoon.kit![0] };
  for (const [name, hat] of Object.entries(SANTA_HATS) as [keyof typeof heads, readonly string[]][]) {
    assert.equal(hat.length, 3, name);
    assert.ok(hat.every(row => row.length === sprites[name][0].length && /^[.RW]+$/.test(row)), name);
    const trim = [...hat[2]].flatMap((cell, x) => cell === 'W' ? [x] : []);
    assert.deepEqual(trim, heads[name], `${name}: the trim covers the head`);
    const bobble = [...hat[0]].indexOf('W');
    assert.ok(bobble >= 0 && bobble < heads[name][0], `${name}: the bobble hangs behind the head`);
  }
  assert.deepEqual(hatRows('sheep'), [...SANTA_HATS.sheep, ...SANTA_HATS.sheep.map(mirrored)], 'facing right, then left');
  assert.deepEqual(hatRows('raccoon', true), [...SANTA_HATS.kit, ...SANTA_HATS.kit.map(mirrored)]);
  assert.deepEqual(hatRows('raccoon'), [...SANTA_HATS.raccoon, ...SANTA_HATS.raccoon.map(mirrored)]);
});

test('an animal facing out of the card wears its hat from the front: the trim across the top of its head, the bobble to one side', () => {
  assert.equal(FRONT_HAT.length, 3);
  for (const front of [FRONT, ANIMALS.raccoon.front]) assert.ok(FRONT_HAT.every(row => row.length === front[0].length && /^[.RW]+$/.test(row)));
  assert.deepEqual([...FRONT_HAT[2]].flatMap((cell, x) => cell === 'W' ? [x] : []), [1, 2, 3], 'over the head, between the raccoon\'s ears');
  assert.ok([...FRONT[0]].slice(1, 4).every(cell => cell !== '.'), 'the sheep\'s head top is under the trim');
  assert.equal([...FRONT_HAT[0]].indexOf('W'), 4, 'the bobble hangs to the side');
});

test('posed and sleeping animals keep the hat on their head row; only an ended or idle mark, which has no animal, has none', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/advent/advent.css'), 'utf8'), mark = readFileSync(join(import.meta.dirname, 'outfits-mark.tsx'), 'utf8');
  const hidden = css.match(/([^{}]*)\{\s*display: none;\s*\}/g)!.filter(rule => rule.includes('.working-mark') && rule.includes('>span'));
  assert.equal(hidden.length, 1);
  assert.match(hidden[0], /^\s*\.working-mark:is\(\[data-pose=ended\],\[data-pose=mill\]\)>i>span\s*\{/);
  assert.match(css, /\[data-pose=asleep\]>i:first-child>span \{\s*translate: 0 2px;/, 'lying, the head is a row lower');
  assert.match(css, /\[data-animal=sheep\]\[data-variant=graze\]\[data-pose=shearing\]>i:first-child>span \{\s*translate: 0 calc\(var\(--shorn\) \* 2px\);/, 'shorn, the head is a row lower');
  assert.match(css, /\[data-pose=asking\]>i:first-child>span \{\s*--hat-red: var\(--working-hat-front-red\);\s*--hat-trim: var\(--working-hat-front-trim\);/);
  assert.match(css, /\[data-pose=fallen\]>i:first-child>span \{[^}]*scale: 1 -1;/, 'on its back, the hat lies upside down beside it');
  assert.match(mark, /--working-hat-front-\$\{part\}|'--working-hat-front-red'/);
});

test('Christmas outfits: hat or gift sled for sheep by the item seed, a tree on every raccoon and a present while a command runs, a scarf on kits (Day 8)', () => {
  const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
  for (const [name, outfit] of Object.entries(OUTFITS)) {
    assert.ok(outfit.rows.every(row => row.length === outfit.rows[0].length), name);
    for (const letter of new Set(outfit.rows.join('').replaceAll('.', ''))) {
      assert.ok(outfit.palette[letter], `${name} ${letter}`);
      assert.ok(tokens.includes(`${outfit.palette[letter]}:`), outfit.palette[letter]);
    }
    assert.deepEqual(outfitRows(name as keyof typeof OUTFITS), [...outfit.rows, ...outfit.rows.map(mirrored)], 'facing right, then left');
  }
  assert.deepEqual(OUTFITS['sheep-hat'].rows, SANTA_HATS.sheep, 'the sheep hat is the Santa hat');
  assert.deepEqual([0, 1, 2].map(index => outfitsFor({ animal: 'sheep', kits: true, index, seed: 4 })), [['sheep-hat'], ['sheep-sled'], ['sheep-hat']], 'the seed picks, helpers alternate');
  assert.deepEqual(outfitsFor({ animal: 'sheep', kits: true, index: 0, seed: 5 }), ['sheep-sled']);
  assert.deepEqual(outfitsFor({ animal: 'raccoon', kits: true, index: 0, seed: 0 }), ['raccoon-tree']);
  assert.deepEqual(outfitsFor({ animal: 'raccoon', kits: true, index: 0, seed: 0, command: true }), ['raccoon-tree', 'raccoon-present']);
  assert.deepEqual(outfitsFor({ animal: 'raccoon', kits: true, index: 1, seed: 0 }), ['kit-scarf']);
  assert.deepEqual(outfitsFor({ animal: 'raccoon', kits: false, index: 1, seed: 0 }), ['raccoon-tree']);
  assert.equal(outfitSeed('item-a'), outfitSeed('item-a'));
  assert.notEqual(outfitSeed('item-a') % 2, outfitSeed('item-b') % 2);
  assert.ok(OUTFITS['sheep-sled'].x < 0, 'the sled is pulled behind the sheep');
  assert.equal(OUTFITS['raccoon-present'].x, ANIMALS.raccoon.width + 1, 'the present is pushed in front, where the can stands');
  assert.equal(OUTFITS['kit-scarf'].rows[0].length, ANIMALS.raccoon.kit![0][0].length);
});

test('with Santa hats in effect too, an animal whose outfit has no hat wears the Santa hat over it; a hatted sheep wears one hat', () => {
  assert.equal(wearsSantaHat({ hats: true, outfits: ['sheep-sled'] }), true);
  assert.equal(wearsSantaHat({ hats: true, outfits: ['raccoon-tree', 'raccoon-present'] }), true);
  assert.equal(wearsSantaHat({ hats: true, outfits: ['kit-scarf'] }), true);
  assert.equal(wearsSantaHat({ hats: true, outfits: ['sheep-hat'] }), false, 'its outfit is the hat');
  assert.equal(wearsSantaHat({ hats: false, outfits: ['sheep-sled'] }), false);
  assert.equal(wearsSantaHat({ hats: true, outfits: [] }), true, 'without outfits the hats are as on Day 1');
});
