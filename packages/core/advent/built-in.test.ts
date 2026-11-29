import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVENT_CALENDAR_BUILT_IN, ADVENT_PACKAGE_ID, withAdventPackage } from './built-in.ts';
import { ADVENT_DOORS, activeGiftIds, adventCalendar, adventDoorGrid, adventMapMenu, adventSeason, adventSettingsSummary, christmasGreetingDue, openDoor } from './advent.ts';

const everything = ADVENT_DOORS.reduce((settings, door) => openDoor(settings, 2026, door.id), { enabled: true, opened: {}, switchedOff: [] as string[], giftOptions: {} });
const christmas = new Date(2026, 11, 24, 12);

test('the calendar is built in: one constant decides whether it exists at all', () => {
  assert.equal(ADVENT_CALENDAR_BUILT_IN, true);
  assert.ok(adventSeason(christmas));
});

test('with the calendar not built in, every seam is inert: no season, no calendar, no gift in effect, no menu, no greeting, no Settings rows', () => {
  assert.equal(adventSeason(christmas, false), undefined);
  assert.equal(adventCalendar(everything, christmas, false), undefined);
  assert.deepEqual(activeGiftIds(everything, christmas, false), new Set());
  assert.equal(adventDoorGrid(everything, christmas, false), undefined);
  assert.equal(adventMapMenu(everything, christmas, false), undefined);
  assert.equal(christmasGreetingDue(everything, christmas, false), false);
  const summary = adventSettingsSummary(everything, christmas, false);
  assert.deepEqual([summary.gifts, summary.activityDays], [[], []]);
});

test('with the calendar not built in, the Advent item package is not registered; other packages are untouched', () => {
  const entries = [{ manifest: { id: 'note' } }, { manifest: { id: ADVENT_PACKAGE_ID } }, { manifest: { id: 'video' } }];
  assert.deepEqual(withAdventPackage(entries, false).map(entry => entry.manifest.id), ['note', 'video']);
  assert.deepEqual(withAdventPackage(entries, true), entries);
});
