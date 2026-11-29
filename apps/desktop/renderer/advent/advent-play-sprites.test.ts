import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PIXEL_GLYPHS } from '../../../../src/resource-plugins/pixel-glyphs.ts';
import { MEMORY_PAIRS } from '../../../../packages/core/advent/advent-memory.ts';
import { BAUBLE_PIECE, COOKIE, CUP_PALETTE, CUP_STEPS, MEMORY_TONES, MITTENS, MITTEN_PALETTES, RACCOON_LYING, RACCOON_PALETTE, STAR_PIECE, STRETCH_POSES, cupFrame } from './advent-play-sprites.ts';
import type { Palette } from './advent-sprites.ts';

const tokens = readFileSync(join(import.meta.dirname, '../tokens.css'), 'utf8');
function everyLetterIsAToken(rows: readonly string[], palette: Palette, name: string) {
  for (const letter of new Set(rows.join('').replaceAll('.', ''))) {
    assert.ok(palette[letter], `${name}: ${letter} has a colour`);
    assert.ok(tokens.includes(`${palette[letter]}:`), `${name}: ${palette[letter]} is a token`);
  }
}
const cells = (rows: readonly string[], letter: string) => rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === letter ? [`${x},${y}`] : []));

test('the cocoa cup is 16×15 in the cup tokens, with steam that moves and a marshmallow that bobs', () => {
  for (let step = 0; step < CUP_STEPS; step++) {
    const rows = cupFrame(step, false);
    assert.equal(rows.length, 15);
    assert.ok(rows.every(row => row.length === 16));
    everyLetterIsAToken(rows, CUP_PALETTE, `cup ${step}`);
  }
  assert.notDeepEqual(cells(cupFrame(0, false), 'S'), cells(cupFrame(1, false), 'S'), 'the steam moves');
  assert.notDeepEqual(cells(cupFrame(0, false), 'M'), cells(cupFrame(2, false), 'M'), 'the marshmallow bobs');
  assert.deepEqual(cupFrame(0, false), cupFrame(CUP_STEPS, false), 'the steps repeat');
});

test('a blink closes both eyes and changes nothing else', () => {
  const open = cupFrame(3, false), shut = cupFrame(3, true);
  assert.equal(cells(shut, 'E').length, cells(open, 'E').length - 2);
  assert.deepEqual(cells(shut, 'S'), cells(open, 'S'));
});

test('the tic-tac-toe pieces are 12×12: the star glyph in the section tone and a red bauble with a cap and a white band', () => {
  assert.deepEqual(STAR_PIECE.rows, PIXEL_GLYPHS[12].star);
  assert.deepEqual(STAR_PIECE.palette, { X: '--act-advent-star-ink' });
  assert.equal(BAUBLE_PIECE.rows.length, 12);
  assert.ok(BAUBLE_PIECE.rows.every(row => row.length === 12));
  everyLetterIsAToken(BAUBLE_PIECE.rows, BAUBLE_PIECE.palette, 'bauble');
  assert.equal(BAUBLE_PIECE.palette.B, '--act-advent-red');
});

test('the stretch raccoon is 18×21 in the working raccoon’s tones, two poses a stretch, and lies down at the end', () => {
  assert.equal(STRETCH_POSES.length, 5);
  for (const [index, poses] of STRETCH_POSES.entries()) {
    assert.equal(poses.length, 2);
    for (const rows of poses) {
      assert.equal(rows.length, 21, `stretch ${index}`);
      assert.ok(rows.every(row => row.length === 18), `stretch ${index}`);
      everyLetterIsAToken(rows, RACCOON_PALETTE, `stretch ${index}`);
      assert.ok(rows[20].includes('B'), 'feet on the mat');
    }
    assert.notDeepEqual(poses[0], poses[1], `stretch ${index} has two different poses`);
  }
  assert.ok(RACCOON_LYING.every(row => row.length === RACCOON_LYING[0].length));
  everyLetterIsAToken(RACCOON_LYING, RACCOON_PALETTE, 'lying');
  assert.deepEqual(Object.values(RACCOON_PALETTE), ['--act-working-raccoon', '--act-working-raccoon-band', '--act-working-raccoon-pale']);
});

test('the knitted mittens are 14×13 for rock, paper and scissors, the person’s red and the Kit’s blue, with striped cuffs', () => {
  assert.deepEqual(Object.keys(MITTENS), ['rock', 'paper', 'scissors']);
  for (const [hand, rows] of Object.entries(MITTENS)) {
    assert.equal(rows.length, 13, hand);
    assert.ok(rows.every(row => row.length === 14), hand);
    everyLetterIsAToken(rows, MITTEN_PALETTES.you, hand);
    everyLetterIsAToken(rows, MITTEN_PALETTES.kit, hand);
    assert.ok(rows.slice(-3).join('').includes('W'), `${hand} has a striped cuff`);
  }
  assert.equal(MITTEN_PALETTES.you.M, '--act-advent-mitten');
  assert.equal(MITTEN_PALETTES.kit.M, '--act-advent-mitten-opp');
});

test('the fortune cookie is 18×11 in the cookie tokens and symmetric', () => {
  assert.equal(COOKIE.rows.length, 11);
  assert.ok(COOKIE.rows.every(row => row.length === 18));
  everyLetterIsAToken(COOKIE.rows, COOKIE.palette, 'cookie');
  assert.deepEqual(COOKIE.rows.map(row => row.replaceAll('H', 'K')), COOKIE.rows.map(row => [...row.replaceAll('H', 'K')].reverse().join('')), 'symmetric but for its glint');
});

test('each memory pair has its own existing tone, and none is new', () => {
  assert.deepEqual(Object.keys(MEMORY_TONES), MEMORY_PAIRS.map(pair => pair.glyph));
  assert.equal(new Set(Object.values(MEMORY_TONES)).size, MEMORY_PAIRS.length);
  assert.equal(MEMORY_TONES.star, '--act-advent-star-ink', 'the star is silver, never gold');
  for (const token of Object.values(MEMORY_TONES)) {
    assert.ok(tokens.includes(`${token}:`), `${token} is a token`);
    if (token !== MEMORY_TONES.star) assert.ok(!token.startsWith('--act-advent-'), `${token} is an existing tone`);
  }
  for (const { glyph } of MEMORY_PAIRS) assert.ok((PIXEL_GLYPHS[12] as Record<string, unknown>)[glyph], `${glyph} is a 12×12 glyph`);
});

test('the still pair of stretch poses keeps its own size and fits the mat: both 4 px a pixel, side by side, not stretched', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/advent/advent-play.css'), 'utf8');
  assert.match(css, /\.advent-stretch-pair \{[^}]*align-items: flex-end;/, 'a stretched flex item would grow with the mat');
  const width = Math.max(...STRETCH_POSES[0][0].map(row => row.length)) * 4 * 2 + 12;
  assert.ok(width <= 320 - 2 * 12 - 2 * 12, `${width} px fits the mat of a 320 px window`);
});
