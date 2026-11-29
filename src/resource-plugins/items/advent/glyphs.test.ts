import test from 'node:test';
import assert from 'node:assert/strict';
import { PIXEL_GLYPHS } from '../../pixel-glyphs.ts';

const mirror = (rows: readonly string[]) => rows.map(row => [...row].reverse().join(''));

test('the Advent glyphs: 12×12 in rows 1 to 10, 8×8 marks, symmetric where the object is, each unlike every other glyph', () => {
  const big = PIXEL_GLYPHS[12] as Record<string, readonly string[]>, small = PIXEL_GLYPHS[8] as Record<string, readonly string[]>;
  const symmetric = new Set(['gift', 'tree', 'snowman', 'tic-tac-toe', 'fortune-cookie', 'star', 'bauble', 'snowflake', 'candle', 'gift-small', 'snowflake-small', 'lock']);
  const check = (glyphs: Record<string, readonly string[]>, names: string[], size: number) => {
    for (const name of names) {
      const rows = glyphs[name];
      assert.ok(rows, `${name} exists at ${size}×${size}`);
      assert.equal(rows.length, size, name);
      assert.ok(rows.every(row => row.length === size && /^[.X]+$/.test(row)), name);
      if (size === 12) assert.ok(rows[0] === '.'.repeat(12) && rows[11] === '.'.repeat(12), `${name} keeps to rows 1 to 10`);
      if (symmetric.has(name)) assert.deepEqual(mirror(rows), rows, `${name} is symmetric`);
      for (const [other, otherRows] of Object.entries(glyphs)) if (other !== name) assert.notDeepEqual(otherRows, rows, `${name} differs from ${other}`);
    }
  };
  check(big, ['gift', 'tree', 'snowman', 'poem', 'cup', 'tic-tac-toe', 'mitten', 'fortune-cookie', 'memory-cards', 'star', 'bauble', 'snowflake', 'candle', 'sled'], 12);
  check(small, ['gift-small', 'snowflake-small', 'lock'], 8);
});

test('the play gifts of the Advent calendar: the cocoa cup with its steam moved, and the raccoon of the morning stretch', async () => {
  const big = PIXEL_GLYPHS[12] as Record<string, readonly string[]>;
  for (const name of ['cup-steam', 'raccoon']) {
    const rows = big[name];
    assert.ok(rows, `${name} exists at 12×12`);
    assert.equal(rows.length, 12, name);
    assert.ok(rows.every(row => row.length === 12 && /^[.X]+$/.test(row)), name);
    assert.ok(rows[0] === '.'.repeat(12) && rows[11] === '.'.repeat(12), `${name} keeps to rows 1 to 10`);
    for (const [other, otherRows] of Object.entries(big)) if (other !== name) assert.notDeepEqual(otherRows, rows, `${name} differs from ${other}`);
  }
  assert.deepEqual(big['cup-steam'].slice(4), big.cup.slice(4), 'the same cup, only the steam moves');
  assert.notDeepEqual(big['cup-steam'].slice(0, 4), big.cup.slice(0, 4));
  assert.deepEqual(mirror(big.raccoon), big.raccoon, 'the raccoon face is symmetric');
  const { readFileSync } = await import('node:fs');
  const icons = readFileSync(new URL('../../../../apps/desktop/renderer/icons.tsx', import.meta.url), 'utf8');
  assert.match(icons, /'cup-steam': 'cup-steam'/); assert.match(icons, /raccoon: 'raccoon'/);
});
