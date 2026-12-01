import test from 'node:test';
import assert from 'node:assert/strict';
import { ADVENT_DOORS, activeGiftIds, adventRailSlot, closedDoorsLine, adventDoorGrid, adventMapMenu, adventSettingsSummary, adventDoorNote, adventSundays, candleRowsShorter, lightableCandles, litCandles, lightCandle, christmasColoured, setChristmasColoured, adventCalendar, adventSeason, availableDoors, openDoor, openedDoorIds, setGiftSwitchedOn, christmasGreetingDue, christmasGreetingOn, christmasGreetingShown, setChristmasGreeting, untilNextAdventDay, adventSettingsSections, type AdventSettings } from './advent.ts';

const on = (year: number, month: number, day: number, hour = 9) => new Date(year, month - 1, day, hour);
const fresh: AdventSettings = { enabled: true, opened: {}, switchedOff: [] };

test('the calendar has 24 doors numbered by their place in the list, each with its own id, a title, a one-line description and a kind', () => {
  assert.equal(ADVENT_DOORS.length, 24);
  assert.deepEqual(ADVENT_DOORS.map(door => door.day), Array.from({ length: 24 }, (_, index) => index + 1));
  assert.equal(new Set(ADVENT_DOORS.map(door => door.id)).size, 24);
  for (const door of ADVENT_DOORS) {
    assert.match(door.id, /^[a-z][a-z0-9-]*$/, door.id);
    assert.ok(door.title.length > 0 && door.description.length > 0, door.id);
    assert.ok(!door.description.includes('\n'), door.id);
    assert.ok(['appearance', 'activity'].includes(door.kind), door.id);
  }
  assert.deepEqual(ADVENT_DOORS.slice(0, 2).map(door => [door.id, door.title, door.kind, door.ready]), [['santa-hats', 'Santa hats', 'appearance', true], ['snow', 'Snow', 'appearance', true]]);
  assert.deepEqual(ADVENT_DOORS.filter(door => door.ready).map(door => door.day), Array.from({ length: 24 }, (unused, index) => index + 1), 'every door is ready');
  assert.deepEqual(ADVENT_DOORS.slice(2, 5).map(door => door.id), ['christmas-tree-item', 'santa-sled', 'christmas-plot-colour']);
});

test('the season runs from 1 to 31 December; doors open one a day up to the 24th', () => {
  assert.equal(adventSeason(on(2026, 11, 30, 23)), undefined);
  assert.deepEqual(adventSeason(on(2026, 12, 1, 0)), { year: 2026, lastAvailableDay: 1, today: 1 });
  assert.deepEqual(adventSeason(on(2026, 12, 13)), { year: 2026, lastAvailableDay: 13, today: 13 });
  assert.deepEqual(adventSeason(on(2026, 12, 24, 23)), { year: 2026, lastAvailableDay: 24, today: 24 });
  assert.deepEqual(adventSeason(on(2026, 12, 25)), { year: 2026, lastAvailableDay: 24, today: undefined });
  assert.deepEqual(adventSeason(on(2026, 12, 31, 23)), { year: 2026, lastAvailableDay: 24, today: undefined });
  assert.equal(adventSeason(on(2027, 1, 1, 0)), undefined, 'gone on 1 January');
  assert.equal(adventSeason(on(2027, 1, 6)), undefined);
  assert.equal(adventSeason(on(2027, 7, 1)), undefined);
});

test('doors become available on their day and stay available until the season ends', () => {
  assert.deepEqual(availableDoors(on(2026, 12, 3)).map(door => door.day), [1, 2, 3]);
  assert.equal(availableDoors(on(2026, 12, 31)).length, 24);
  assert.equal(availableDoors(on(2026, 11, 15)).length, 0);
});

test('opening a door is remembered per season year, once, and leaves other years alone', () => {
  const opened = openDoor(openDoor(fresh, 2026, 'snow'), 2026, 'snow');
  assert.deepEqual(opened.opened, { 2026: ['snow'] });
  assert.deepEqual(openedDoorIds(opened, 2026), new Set(['snow']));
  assert.deepEqual(openedDoorIds(opened, 2027), new Set());
  assert.deepEqual(openDoor(opened, 2025, 'santa-hats').opened, { 2025: ['santa-hats'], 2026: ['snow'] });
  assert.equal(openDoor(fresh, 2026, 'no-such-door'), fresh, 'an unknown door opens nothing');
});

test('a gift is switched off and on again by its id', () => {
  const off = setGiftSwitchedOn(fresh, 'snow', false);
  assert.deepEqual(off.switchedOff, ['snow']);
  assert.deepEqual(setGiftSwitchedOn(off, 'snow', false).switchedOff, ['snow']);
  assert.deepEqual(setGiftSwitchedOn(off, 'snow', true).switchedOff, []);
});

test('the calendar shows the latest unopened door and counts the earlier ones still closed', () => {
  const day3 = adventCalendar(fresh, on(2026, 12, 3))!;
  assert.equal(day3.year, 2026);
  assert.equal(day3.shownDoor?.day, 3);
  assert.deepEqual(day3.earlierClosedDoors.map(door => door.day), [1, 2]);
  const todayOpened = adventCalendar(openDoor(fresh, 2026, ADVENT_DOORS[2].id), on(2026, 12, 3))!;
  assert.equal(todayOpened.shownDoor?.day, 2, 'an earlier closed door takes its place');
  assert.deepEqual(todayOpened.earlierClosedDoors.map(door => door.day), [1]);
  const allOpened = ADVENT_DOORS.slice(0, 3).reduce((settings, door) => openDoor(settings, 2026, door.id), fresh);
  assert.equal(adventCalendar(allOpened, on(2026, 12, 3))!.shownDoor, undefined);
  assert.equal(adventCalendar(fresh, on(2026, 12, 30))!.shownDoor?.day, 24);
});

test('the calendar shows nothing when switched off or out of season', () => {
  assert.equal(adventCalendar({ ...fresh, enabled: false }, on(2026, 12, 3)), undefined);
  assert.equal(adventCalendar(fresh, on(2026, 11, 30)), undefined);
  assert.equal(adventCalendar(fresh, on(2027, 1, 1)), undefined);
});

test('each available door carries whether it is opened and whether its gift is switched on', () => {
  const settings = setGiftSwitchedOn(openDoor(fresh, 2026, 'snow'), 'snow', false);
  const doors = adventCalendar(settings, on(2026, 12, 2))!.doors;
  assert.deepEqual(doors.map(door => [door.id, door.opened, door.switchedOn]), [['santa-hats', false, true], ['snow', true, false]]);
});

test('a gift is active while the calendar is on and in season, its door opened this season, it is ready and not switched off', () => {
  const opened = openDoor(openDoor(fresh, 2026, 'santa-hats'), 2026, 'snow');
  assert.deepEqual(activeGiftIds(opened, on(2026, 12, 2)), new Set(['santa-hats', 'snow']));
  assert.deepEqual(activeGiftIds(opened, on(2026, 12, 31, 23)), new Set(['santa-hats', 'snow']));
  assert.deepEqual(activeGiftIds(opened, on(2027, 1, 1)), new Set(), 'the season is over on 1 January');
  assert.deepEqual(activeGiftIds({ ...opened, enabled: false }, on(2026, 12, 2)), new Set());
  assert.deepEqual(activeGiftIds(setGiftSwitchedOn(opened, 'snow', false), on(2026, 12, 2)), new Set(['santa-hats']));
  assert.deepEqual(activeGiftIds(openDoor(fresh, 2025, 'snow'), on(2026, 12, 2)), new Set(), 'opened in an earlier season');
  for (const door of ADVENT_DOORS.filter(candidate => !candidate.ready)) assert.ok(!activeGiftIds(openDoor(fresh, 2026, door.id), on(2026, 12, 31)).has(door.id), `${door.id} is not built`);
});

test('an opened door says what its gift does now: in effect and where to switch it off, or that it arrives in a later build', () => {
  assert.equal(adventDoorNote(ADVENT_DOORS[1]), 'Unlocked. Switch it off any time in Settings → Advent Calendar.');
  assert.equal(adventDoorNote({ ...ADVENT_DOORS.find(door => door.id === 'tic-tac-toe')!, ready: false }), 'Arrives in a later build.');
  assert.equal(adventDoorNote({ ...ADVENT_DOORS.find(door => door.kind === 'activity')!, ready: true }), undefined, 'a ready activity has its Start button instead');
});

test('the gifts carry the titles and kinds the calendar specification names; the four map gifts are appearance gifts', () => {
  assert.deepEqual(ADVENT_DOORS.map(door => door.title), ['Santa hats', 'Snow', 'Christmas tree', 'Santa’s sled', 'Christmas plot colour', 'Advent wreath', 'Christmas project colour', 'Christmas outfits',
    'Christmas rail and toolbar', 'Candy cane cursor', 'Christmas video', 'Fairy lights', 'A Christmas poem', 'Cocoa break', 'Tic-tac-toe', 'Morning stretch', 'Cinnamon rolls', 'Rock paper scissors',
    'Fireplace', 'Snow on cards', 'Fortune cookie', 'Memory', 'Snowman', 'Star and Christmas card']);
  const activities = ADVENT_DOORS.filter(door => door.kind === 'activity').map(door => door.day);
  assert.deepEqual(activities, [11, 13, 15, 16, 17, 18, 19, 21, 22]);
  assert.deepEqual(ADVENT_DOORS.filter(door => door.inMapMenu).map(door => door.id), ['christmas-critters', 'candy-cane-cursor', 'fairy-lights', 'snow', 'snow-settles'].sort((a, b) => ADVENT_DOORS.findIndex(door => door.id === a) - ADVENT_DOORS.findIndex(door => door.id === b)));
});

test('the Advent Sundays are the last Sunday on or before 24 December and the three before it', () => {
  const days = (year: number) => adventSundays(year).map(date => `${date.getMonth() + 1}-${date.getDate()}`);
  assert.deepEqual(days(2026), ['11-29', '12-6', '12-13', '12-20'], '24 December 2026 is a Thursday');
  assert.deepEqual(days(2028), ['12-3', '12-10', '12-17', '12-24'], '24 December 2028 is a Sunday');
  assert.deepEqual(days(2027), ['11-28', '12-5', '12-12', '12-19']);
});

test('on and after the n-th Advent Sunday n candles can be lit, counted in local days', () => {
  assert.equal(lightableCandles(on(2026, 11, 28, 23)), 0);
  assert.equal(lightableCandles(on(2026, 11, 29, 0)), 1);
  assert.equal(lightableCandles(on(2026, 12, 5)), 1);
  assert.equal(lightableCandles(on(2026, 12, 6)), 2);
  assert.equal(lightableCandles(on(2026, 12, 20)), 4);
  assert.equal(lightableCandles(on(2026, 12, 31)), 4);
});

test('a candle lit on earlier Sundays is one pixel row shorter per Sunday passed since', () => {
  assert.deepEqual(candleRowsShorter(on(2026, 11, 29)), [0, 0, 0, 0]);
  assert.deepEqual(candleRowsShorter(on(2026, 12, 13)), [2, 1, 0, 0]);
  assert.deepEqual(candleRowsShorter(on(2026, 12, 24)), [3, 2, 1, 0]);
});

test('the sheet shows all 24 doors: opened, today on red once opened, earlier closed ones, and locked ones still to come', () => {
  const settings = openDoor(openDoor(fresh, 2026, 'santa-hats'), 2026, 'christmas-tree-item');
  const grid = adventDoorGrid(settings, on(2026, 12, 3))!;
  assert.equal(grid.length, 24);
  assert.deepEqual(grid.slice(0, 5).map(door => door.state), ['opened', 'closed', 'today', 'later', 'later']);
  assert.equal(adventDoorGrid(fresh, on(2026, 12, 3))![2].state, 'closed', 'today stays closed until it is opened');
  assert.ok(adventDoorGrid(settings, on(2026, 12, 28))!.every(door => door.state !== 'today' && door.state !== 'later'), 'after the 24th no door is today and none is locked');
  assert.equal(adventDoorGrid(fresh, on(2026, 11, 3)), undefined);
});

test('Settings lists the opened appearance gifts, names the opened activities, and only counts the doors still closed or to come', () => {
  let settings = fresh;
  for (const id of ['santa-hats', 'snow', 'christmas-tree-item', 'christmas-video']) settings = openDoor(settings, 2026, id);
  settings = setGiftSwitchedOn(settings, 'snow', false);
  const summary = adventSettingsSummary(settings, on(2026, 12, 13));
  assert.deepEqual(summary.gifts.map(row => [row.door.day, row.state, row.switchedOn]), [[1, 'switch', true], [2, 'switch', false], [3, 'switch', true]]);
  assert.deepEqual(summary.activityDays, [11]);
  assert.equal(summary.closedCount, 9, 'days 4 to 10, 12 and 13');
  assert.equal(summary.toComeCount, 11);
  assert.equal(summary.nextDay, 14);
  assert.deepEqual(adventSettingsSummary(fresh, on(2026, 11, 13)), { gifts: [], activityDays: [], closedCount: 0, toComeCount: 24, nextDay: 1 }, 'before the season every door is still to come');
  assert.equal(adventSettingsSummary(fresh, on(2026, 12, 28)).nextDay, undefined);
});

test('the map menu has Christmas while the calendar is on and in season: a tick per opened, ready gift of the menu, and Open Advent Calendar', () => {
  const settings = setGiftSwitchedOn(openDoor(openDoor(fresh, 2026, 'snow'), 2026, 'santa-hats'), 'snow', false);
  assert.deepEqual(adventMapMenu(settings, on(2026, 12, 3)), { id: 'advent-menu', label: 'Christmas', children: [
    { id: 'advent:snow', label: 'Snow', checked: false },
    { id: 'advent-open', label: 'Open Advent Calendar', divider: true },
  ] });
  assert.deepEqual(adventMapMenu(fresh, on(2026, 12, 3))?.children?.map(child => child.id), ['advent-open']);
  assert.equal(adventMapMenu({ ...settings, enabled: false }, on(2026, 12, 3)), undefined);
  assert.equal(adventMapMenu(settings, on(2027, 2, 3)), undefined);
});

test('the theme gifts are built: plot and project colour, the wreath, rail and toolbar, the candy cane, fairy lights and snow on cards', () => {
  const ready = (id: string) => ADVENT_DOORS.find(door => door.id === id)!;
  for (const id of ['christmas-plot-colour', 'christmas-project-colour', 'advent-wreath', 'christmas-chrome', 'candy-cane-cursor', 'fairy-lights', 'snow-settles']) assert.equal(ready(id).ready, true, id);
  const settings = ['fairy-lights', 'snow-settles', 'candy-cane-cursor'].reduce((advent, id) => openDoor(advent, 2026, id), fresh);
  assert.deepEqual(adventMapMenu(settings, on(2026, 12, 20))?.children?.map(child => child.id), ['advent:candy-cane-cursor', 'advent:fairy-lights', 'advent:snow-settles', 'advent-open']);
});

test('the wreath’s candles start every local day unlit; a reached candle lights and stays lit for that day only', () => {
  const sunday = on(2026, 12, 6, 10), later = on(2026, 12, 6, 23), nextDay = on(2026, 12, 7, 0);
  assert.deepEqual(litCandles(undefined, sunday), []);
  const one = lightCandle(undefined, sunday, 1);
  assert.deepEqual(one, { day: '2026-12-06', lit: [1] });
  assert.deepEqual(litCandles(one, later), [1]);
  assert.deepEqual(litCandles(lightCandle(one, later, 0), later), [0, 1]);
  assert.deepEqual(lightCandle(lightCandle(one, later, 0), later, 1), { day: '2026-12-06', lit: [0, 1] }, 'lighting a lit candle changes nothing');
  assert.deepEqual(litCandles(one, nextDay), [], 'a new day starts unlit');
  assert.deepEqual(lightCandle(one, nextDay, 0), { day: '2026-12-07', lit: [0] }, 'yesterday’s candles are not carried over');
  assert.equal(lightCandle(undefined, sunday, 2), undefined, 'the 3rd candle waits for the 3rd Advent');
  assert.equal(lightCandle(one, sunday, 3), undefined);
  assert.deepEqual(litCandles({ day: '2026-12-06', lit: [0, 3, 'x', 1] }, sunday), [0, 1], 'what cannot be lit yet is not shown lit');
  assert.deepEqual(litCandles({ day: 7 }, sunday), []);
});

test('Christmas plots and projects are kept by id in their gift’s options, so another colour choice is never lost', () => {
  assert.deepEqual([...christmasColoured(fresh, 'christmas-plot-colour')], []);
  const one = setChristmasColoured(fresh, 'christmas-plot-colour', 'plot-1', true);
  assert.deepEqual(one.giftOptions, { 'christmas-plot-colour': { ids: ['plot-1'] } });
  const two = setChristmasColoured(setChristmasColoured(one, 'christmas-plot-colour', 'plot-2', true), 'christmas-plot-colour', 'plot-1', true);
  assert.deepEqual([...christmasColoured(two, 'christmas-plot-colour')], ['plot-1', 'plot-2']);
  assert.deepEqual([...christmasColoured(setChristmasColoured(two, 'christmas-plot-colour', 'plot-1', false), 'christmas-plot-colour')], ['plot-2']);
  const project = setChristmasColoured(two, 'christmas-project-colour', 'project-1', true);
  assert.deepEqual(project.giftOptions?.['christmas-plot-colour'], { ids: ['plot-1', 'plot-2'] }, 'each gift keeps its own');
  assert.deepEqual([...christmasColoured({ ...fresh, giftOptions: { 'christmas-plot-colour': { ids: ['a', 3, 'b'] } } }, 'christmas-plot-colour')], ['a', 'b']);
});

test('the rail slot shows the latest closed door, counts the earlier ones and names them in its tooltip', () => {
  assert.deepEqual(adventRailSlot(fresh, on(2026, 12, 5)), { day: 5, earlierClosed: 4, label: 'Advent Calendar · door 5, 4 earlier doors closed' });
  assert.deepEqual(adventRailSlot(fresh, on(2026, 12, 1)), { day: 1, earlierClosed: 0, label: 'Advent Calendar · door 1' });
  const firstOpened = ADVENT_DOORS.slice(1, 3).reduce((settings, door) => openDoor(settings, 2026, door.id), fresh);
  assert.deepEqual(adventRailSlot(firstOpened, on(2026, 12, 3)), { day: 1, earlierClosed: 0, label: 'Advent Calendar · door 1' });
  const oneEarlier = openDoor(fresh, 2026, ADVENT_DOORS[0].id);
  assert.equal(adventRailSlot(oneEarlier, on(2026, 12, 3))!.label, 'Advent Calendar · door 3, 1 earlier door closed');
  const allOpened = ADVENT_DOORS.slice(0, 3).reduce((settings, door) => openDoor(settings, 2026, door.id), fresh);
  assert.deepEqual(adventRailSlot(allOpened, on(2026, 12, 3)), { day: undefined, earlierClosed: 0, label: 'Advent Calendar' });
});

test('the rail has no calendar slot while the calendar is off or out of season', () => {
  assert.equal(adventRailSlot({ ...fresh, enabled: false }, on(2026, 12, 3)), undefined);
  assert.equal(adventRailSlot(fresh, on(2026, 11, 30)), undefined);
  assert.equal(adventRailSlot(fresh, on(2027, 1, 1)), undefined);
});

test('the sheet names the earlier doors still closed in one line', () => {
  assert.equal(closedDoorsLine([10]), 'Day 10 is still closed.');
  assert.equal(closedDoorsLine([10, 11]), 'Day 10 and Day 11 are still closed.');
  assert.equal(closedDoorsLine([3, 4, 5]), 'Day 3, Day 4 and Day 5 are still closed.');
});

test('the Christmas greeting is due on 24, 25 and 26 December once a day while the calendar and the greeting are on (C6)', () => {
  for (const day of [24, 25, 26]) assert.equal(christmasGreetingDue(fresh, on(2026, 12, day)), true, `${day} December`);
  for (const date of [on(2026, 12, 23), on(2026, 12, 27), on(2027, 1, 2), on(2026, 11, 24)]) assert.equal(christmasGreetingDue(fresh, date), false, date.toDateString());
  assert.equal(christmasGreetingDue({ ...fresh, enabled: false }, on(2026, 12, 24)), false, 'not with the calendar off');
  const shown = christmasGreetingShown(fresh, on(2026, 12, 24, 23));
  assert.equal(christmasGreetingDue(shown, on(2026, 12, 24, 23)), false, 'once a day');
  assert.equal(christmasGreetingDue(shown, on(2026, 12, 25, 0)), true, 'the next local day it shows again');
  assert.equal(christmasGreetingOn(fresh), true, 'on by default');
  const off = setChristmasGreeting(fresh, false);
  assert.equal(christmasGreetingOn(off), false);
  assert.equal(christmasGreetingDue(off, on(2026, 12, 25)), false);
  assert.equal(christmasGreetingOn(setChristmasGreeting(off, true)), true);
  assert.deepEqual(christmasGreetingShown({ ...fresh, giftOptions: { 'christmas-greeting': { off: true }, snow: { x: 1 } } }, on(2026, 12, 26)).giftOptions,
    { 'christmas-greeting': { off: true, shownOn: '2026-12-26' }, snow: { x: 1 } }, 'other choices are kept');
});

test('the calendar waits for the next local midnight only while it is on, from 30 November to 31 December; otherwise it waits for nothing (ADVENT-G9)', () => {
  assert.equal(untilNextAdventDay(on(2026, 12, 5, 22), true), 2 * 3600_000);
  assert.equal(untilNextAdventDay(new Date(2026, 11, 31, 23, 59, 30), true), 30_000, 'New Year’s Eve ends the season at midnight');
  assert.equal(untilNextAdventDay(on(2026, 12, 5), false), undefined, 'off');
  assert.equal(untilNextAdventDay(on(2026, 11, 30, 23), true), 3600_000, '30 November waits for 1 December');
  assert.equal(untilNextAdventDay(on(2026, 11, 29, 23), true), undefined, 'before that');
  assert.equal(untilNextAdventDay(on(2027, 1, 1, 0), true), undefined, 'after it');
  assert.equal(untilNextAdventDay(on(2026, 12, 5), true, false), undefined, 'not built in');
});

test('Settings has an Advent Calendar entry only in season; from 1 January to 30 November, in a test run without a date or not built in, none at all', () => {
  assert.deepEqual(adventSettingsSections(on(2026, 12, 1, 0)), ['Advent Calendar']);
  assert.deepEqual(adventSettingsSections(new Date(2026, 11, 31, 23, 59)), ['Advent Calendar']);
  assert.deepEqual(adventSettingsSections(on(2027, 1, 1, 0)), []);
  assert.deepEqual(adventSettingsSections(on(2026, 11, 30, 23)), []);
  assert.deepEqual(adventSettingsSections(undefined), []);
  assert.deepEqual(adventSettingsSections(on(2026, 12, 5), false), []);
});
