import test from 'node:test';
import assert from 'node:assert/strict';
import { seedOf, seededRandom } from './advent-seed.ts';

test('a seed is a fixed number for a text, and its random sequence repeats in [0, 1)', () => {
  assert.equal(seedOf('item-1'), seedOf('item-1'));
  assert.notEqual(seedOf('item-1'), seedOf('item-2'));
  const one = seededRandom(seedOf('a')), two = seededRandom(seedOf('a'));
  const values = Array.from({ length: 50 }, () => one());
  assert.deepEqual(values, Array.from({ length: 50 }, () => two()));
  assert.ok(values.every(value => value >= 0 && value < 1));
  assert.ok(new Set(values).size > 40);
});
