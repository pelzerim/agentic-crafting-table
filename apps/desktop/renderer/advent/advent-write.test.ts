import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsSchema } from '../../../../packages/core/settings.ts';
import type { SettingsSnapshot } from '../../../../packages/core/settings.ts';
import { openDoor } from '../../../../packages/core/advent/advent.ts';
import { changeGiftOptions, updateAdvent } from './advent-write.ts';

function fakeSettings(conflicts = 0) {
  let snapshot: SettingsSnapshot = { revision: 4, value: settingsSchema.parse({ recentColors: ['#112233'] }) };
  const writes: SettingsSnapshot[] = [];
  return {
    writes, current: () => snapshot,
    bridge: {
      settingsRead: async () => snapshot,
      settingsWrite: async (input: { expectedRevision: number; value: SettingsSnapshot['value'] }) => {
        if (conflicts-- > 0) { snapshot = { ...snapshot, revision: snapshot.revision + 1 }; throw new Error('Settings changed elsewhere'); }
        assert.equal(input.expectedRevision, snapshot.revision);
        snapshot = { revision: snapshot.revision + 1, value: input.value }; writes.push(snapshot);
        return snapshot;
      },
    },
  };
}

test('a calendar change is written onto the newest settings and leaves the rest as they are', async () => {
  const settings = fakeSettings();
  await updateAdvent(settings.bridge, advent => openDoor(advent, 2026, 'snow'));
  assert.deepEqual(settings.current().value.advent.opened, { 2026: ['snow'] });
  assert.deepEqual(settings.current().value.recentColors, ['#112233']);
});

test('a write another change beat is tried once more on the newer settings, then the error is passed on', async () => {
  const once = fakeSettings(1);
  await updateAdvent(once.bridge, advent => ({ ...advent, enabled: false }));
  assert.equal(once.current().value.advent.enabled, false);
  const twice = fakeSettings(2);
  await assert.rejects(updateAdvent(twice.bridge, advent => ({ ...advent, enabled: false })), /changed elsewhere/);
  assert.equal(twice.writes.length, 0);
});

test('a gift’s further choices change under its own id and leave the other gifts’ choices as they are', () => {
  const advent = { ...settingsSchema.parse({}).advent, giftOptions: { snow: { heavy: true }, 'fortune-cookie': { fortune: 3, seen: [3] } } };
  const changed = changeGiftOptions(advent, 'fortune-cookie', options => ({ ...options, fortune: 4 }));
  assert.deepEqual(changed.giftOptions, { snow: { heavy: true }, 'fortune-cookie': { fortune: 4, seen: [3] } });
  assert.deepEqual(changeGiftOptions({ ...advent, giftOptions: {} }, 'cocoa-break', () => ({ added: '2026' })).giftOptions, { 'cocoa-break': { added: '2026' } });
  assert.equal(settingsSchema.safeParse({ advent: changed }).success, true, 'what is kept is valid settings');
});
