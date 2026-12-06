import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldEscape, holdEscape } from './held-escape.ts';

const down = (repeat = false, key = 'Escape') => ({ type: 'keydown', key, repeat }), up = { type: 'keyup', key: 'Escape', repeat: false };

test('repeats of an Escape that closed something are swallowed until the key is released', () => {
  assert.equal(heldEscape(down(true)), false, 'nothing closed: a held Escape stays what it is');
  holdEscape();
  assert.equal(heldEscape(down(true)), true); assert.equal(heldEscape(down(true, 'a')), false, 'other keys pass'); assert.equal(heldEscape(down(true)), true);
  assert.equal(heldEscape(up), false); assert.equal(heldEscape(down(true)), false);
});

test('a new press passes even when the release was never seen', () => {
  holdEscape();
  assert.equal(heldEscape(down()), false); assert.equal(heldEscape(down(true)), false);
});
