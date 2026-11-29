import test from 'node:test';
import assert from 'node:assert/strict';
import { draftChanges } from '../settings-changes.ts';
import { settingsSchema } from '../../../../packages/core/settings.ts';

test('Advent calendar changes mark the Advent Calendar page', () => {
  const saved = settingsSchema.parse({});
  assert.deepEqual(draftChanges(saved, { ...saved, advent: { ...saved.advent, switchedOff: ['snow'] } }), ['Advent Calendar']);
});
