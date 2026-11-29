import test from 'node:test';
import assert from 'node:assert/strict';
import { goalMetSince } from './completion-attention.ts';

test('a met goal speaks for the turn it ended and for what comes after it, never for a later turn', () => {
  const met = { state: 'met', endedAt: '2026-11-26T17:24:30.000Z' };
  assert.equal(goalMetSince(met, '2026-11-26T17:24:29.000Z'), true, 'the turn the goal ended');
  assert.equal(goalMetSince(met, Date.parse('2026-11-26T17:24:30.000Z')), true);
  assert.equal(goalMetSince(met, '2026-11-26T17:40:00.000Z'), false, 'a turn the person started after the goal');
  assert.equal(goalMetSince(met, undefined), true, 'no turn end known: the goal is the last word');
  assert.equal(goalMetSince({ state: 'running' }, undefined), false);
  assert.equal(goalMetSince(undefined, '2026-11-26T17:24:29.000Z'), false);
});
