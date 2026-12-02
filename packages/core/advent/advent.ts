import type { MenuAction } from '../context-menu.ts';
import { ADVENT_CALENDAR_BUILT_IN } from './built-in.ts';

/** The Advent calendar (ADVENT-01 … ADVENT-08): 24 doors, one a day from 1 to 24 December. A door's day is its place in
 * ADVENT_GIFTS, so adding or reordering a gift is a change to that list only. Everything here takes the date it is asked
 * about, so callers inject their own clock. */

/** `appearance` changes how the app looks or behaves and has its own switch once available; `activity` is started from a button. */
export type AdventKind = 'appearance' | 'activity';
/** `ready` is false for a gift whose door can be opened but whose goodie arrives in a later build. `inMapMenu` puts an
 * appearance gift's switch in the map menu's Christmas submenu (ADVENT-C5). */
export type AdventGift = { id: string; title: string; description: string; kind: AdventKind; ready: boolean; inMapMenu?: true };
export type AdventDoor = AdventGift & { day: number };

export const ADVENT_GIFTS: readonly AdventGift[] = [
  { id: 'santa-hats', title: 'Santa hats', description: 'The working animals wear Santa hats.', kind: 'appearance', ready: true },
  { id: 'snow', title: 'Snow', description: 'Light snow falls behind the cards on the map.', kind: 'appearance', ready: true, inMapMenu: true },
  { id: 'christmas-tree-item', title: 'Christmas tree', description: 'A pixel Christmas tree on the map; open it to decorate it.', kind: 'appearance', ready: true },
  { id: 'santa-sled', title: 'Santa’s sled', description: 'Santa’s sled parks on the map; click it to drive it with the arrow keys.', kind: 'appearance', ready: true },
  { id: 'christmas-plot-colour', title: 'Christmas plot colour', description: 'Plots can be painted Christmas red, with a garland.', kind: 'appearance', ready: true },
  { id: 'advent-wreath', title: 'Advent wreath', description: 'A wreath bottom left; light a candle each Advent Sunday.', kind: 'appearance', ready: true },
  { id: 'christmas-project-colour', title: 'Christmas project colour', description: 'Projects can be painted Christmas green, with a garland.', kind: 'appearance', ready: true },
  { id: 'christmas-critters', title: 'Christmas outfits', description: 'The working animals dress up and carry presents and trees.', kind: 'appearance', ready: true, inMapMenu: true },
  { id: 'christmas-chrome', title: 'Christmas rail and toolbar', description: 'A garland on the tool rail and on open items.', kind: 'appearance', ready: true },
  { id: 'candy-cane-cursor', title: 'Candy cane cursor', description: 'The pointer on the map is a candy cane.', kind: 'appearance', ready: true, inMapMenu: true },
  { id: 'christmas-video', title: 'Christmas video', description: 'A Christmas video on your map.', kind: 'activity', ready: true },
  { id: 'fairy-lights', title: 'Fairy lights', description: 'Links between your items carry a string of small lights.', kind: 'appearance', ready: true, inMapMenu: true },
  { id: 'christmas-poem', title: 'A Christmas poem', description: 'Christina Rossetti’s “A Christmas Carol”, two verses.', kind: 'activity', ready: true },
  { id: 'cocoa-break', title: 'Cocoa break', description: 'A reminder every day at 12:00 to take a cocoa break.', kind: 'appearance', ready: true },
  { id: 'tic-tac-toe', title: 'Tic-tac-toe', description: 'Star against Bauble on a three by three board.', kind: 'activity', ready: true },
  { id: 'morning-stretch', title: 'Morning stretch', description: 'Five short stretches, led by the raccoon.', kind: 'activity', ready: true },
  { id: 'cinnamon-rolls', title: 'Cinnamon rolls', description: 'A cinnamon rolls recipe video.', kind: 'activity', ready: true },
  { id: 'rock-paper-scissors', title: 'Rock paper scissors', description: 'Knitted mittens, first to three.', kind: 'activity', ready: true },
  { id: 'fireplace-video', title: 'Fireplace', description: 'Hours of a burning fireplace, with no music.', kind: 'activity', ready: true },
  { id: 'snow-settles', title: 'Snow on cards', description: 'Snow settles on top of the cards.', kind: 'appearance', ready: true, inMapMenu: true },
  { id: 'fortune-cookie', title: 'Fortune cookie', description: 'Crack a cookie for one of twenty fortunes.', kind: 'activity', ready: true },
  { id: 'memory-game', title: 'Memory', description: 'Eight pairs of Christmas cards to find.', kind: 'activity', ready: true },
  { id: 'snowman-item', title: 'Snowman', description: 'A pixel snowman beside the tree.', kind: 'appearance', ready: true },
  { id: 'star-and-card', title: 'Star and Christmas card', description: 'A star and lights on the tree, and a Christmas card.', kind: 'appearance', ready: true },
];
export const ADVENT_DOORS: readonly AdventDoor[] = ADVENT_GIFTS.map((gift, index) => ({ ...gift, day: index + 1 }));

/** What Settings keeps (ADVENT-05): the calendar's switch, the doors opened in each season (by the year its December
 * falls in), the ids of gifts switched off, and each gift's further choices. */
export type AdventSettings = { enabled: boolean; opened: Record<string, string[]>; switchedOff: string[]; giftOptions?: Record<string, Record<string, unknown>> };

const LAST_DAY = ADVENT_DOORS.length;
/** The season a date falls in: `year` of its December, the last door available, and today's door while doors still open. */
export type AdventSeason = { year: number; lastAvailableDay: number; today: number | undefined };
export function adventSeason(now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): AdventSeason | undefined {
  if (!builtIn) return undefined;
  const month = now.getMonth(), date = now.getDate();
  if (month === 11) return { year: now.getFullYear(), lastAvailableDay: Math.min(date, LAST_DAY), today: date <= LAST_DAY ? date : undefined };
  return undefined;
}
/** How long until the next local midnight, the only moment the calendar's day changes, while the calendar is on from
 * 30 November (so 1 December arrives at midnight) to 31 December; otherwise nothing to wait for, so nothing is scheduled
 * (ADVENT-G9). */
export function untilNextAdventDay(now: Date, enabled: boolean, builtIn = ADVENT_CALENDAR_BUILT_IN): number | undefined {
  const eve = now.getMonth() === 10 && now.getDate() === 30;
  if (!builtIn || !enabled || !(eve || adventSeason(now, builtIn))) return undefined;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}
/** The Settings pages the calendar adds (ADVENT-C4): its own, in season only; from 1 January to 30 November, in a test run
 * without a date (`now` undefined) or when not built in, none. */
export function adventSettingsSections(now: Date | undefined, builtIn = ADVENT_CALENDAR_BUILT_IN): string[] {
  return now && adventSeason(now, builtIn) ? ['Advent Calendar'] : [];
}
export function availableDoors(now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): AdventDoor[] {
  const season = adventSeason(now, builtIn);
  return season ? ADVENT_DOORS.filter(door => door.day <= season.lastAvailableDay) : [];
}
export function openedDoorIds(settings: AdventSettings, year: number): Set<string> { return new Set(settings.opened[String(year)] ?? []); }

export function openDoor<Settings extends AdventSettings>(settings: Settings, year: number, id: string): Settings {
  if (!ADVENT_DOORS.some(door => door.id === id) || openedDoorIds(settings, year).has(id)) return settings;
  return { ...settings, opened: { ...settings.opened, [String(year)]: [...settings.opened[String(year)] ?? [], id] } };
}
export function setGiftSwitchedOn<Settings extends AdventSettings>(settings: Settings, id: string, on: boolean): Settings {
  const others = settings.switchedOff.filter(other => other !== id);
  return { ...settings, switchedOff: on ? others : [...others, id] };
}

export type AdventDoorState = AdventDoor & { opened: boolean; switchedOn: boolean };
/** What the calendar shows on a date (ADVENT-02, ADVENT-03): nothing while switched off or out of season; otherwise the
 * available doors, the latest one still closed as the gift, and the closed doors before it. */
export type AdventCalendar = { year: number; doors: AdventDoorState[]; shownDoor: AdventDoorState | undefined; earlierClosedDoors: AdventDoorState[] };
export function adventCalendar(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): AdventCalendar | undefined {
  const season = adventSeason(now, builtIn);
  if (!settings.enabled || !season) return undefined;
  const opened = openedDoorIds(settings, season.year), off = new Set(settings.switchedOff);
  const doors = availableDoors(now, builtIn).map(door => ({ ...door, opened: opened.has(door.id), switchedOn: !off.has(door.id) }));
  const closed = doors.filter(door => !door.opened), shownDoor = closed.at(-1);
  return { year: season.year, doors, shownDoor, earlierClosedDoors: closed.slice(0, -1) };
}
/** The appearance gifts in effect (ADVENT-06): opened this season, ready, and switched on, while the calendar is. */
export function activeGiftIds(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): Set<string> {
  return new Set(adventCalendar(settings, now, builtIn)?.doors.filter(door => door.kind === 'appearance' && door.ready && door.opened && door.switchedOn).map(door => door.id) ?? []);
}
/** The line an opened door shows under its description (ADVENT-04); a ready activity shows its Start button instead. */
export function adventDoorNote(door: AdventDoor): string | undefined {
  if (!door.ready) return 'Arrives in a later build.';
  return door.kind === 'appearance' ? 'Unlocked. Switch it off any time in Settings → Advent Calendar.' : undefined;
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
/** The four Advent Sundays of the season whose December falls in `year` (Day 6): the fourth is the last Sunday on or before
 * 24 December, the others the three Sundays before it. */
export function adventSundays(year: number): Date[] {
  const christmasEve = new Date(year, 11, 24), fourth = new Date(year, 11, 24 - christmasEve.getDay());
  return [3, 2, 1, 0].map(weeks => new Date(year, 11, fourth.getDate() - weeks * 7));
}
/** How many of the wreath's candles can be lit on a local date: one per Advent Sunday reached. */
export function lightableCandles(now: Date): number {
  const today = startOfDay(now).getTime();
  return adventSundays(now.getFullYear()).filter(sunday => sunday.getTime() <= today).length;
}
/** How many pixel rows each candle has burnt down: one per Advent Sunday passed since it could first be lit. */
export function candleRowsShorter(now: Date): number[] {
  const lit = lightableCandles(now);
  return [0, 1, 2, 3].map(candle => candle < lit ? lit - 1 - candle : 0);
}

/** The wreath's candles lit today (Day 6), from its gift options: what was lit on another day, or cannot be lit yet, is
 * unlit. */
export type WreathCandles = { day: string; lit: number[] };
const localDay = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
export function litCandles(options: Readonly<Record<string, unknown>> | undefined, now: Date): number[] {
  if (options?.day !== localDay(now) || !Array.isArray(options.lit)) return [];
  const lightable = lightableCandles(now);
  return [...new Set(options.lit.filter((candle): candle is number => Number.isInteger(candle) && candle >= 0 && candle < lightable))].sort();
}
/** The wreath's options after lighting `candle` today; undefined when it cannot be lit yet. */
export function lightCandle(options: Readonly<Record<string, unknown>> | undefined, now: Date, candle: number): WreathCandles | undefined {
  if (!Number.isInteger(candle) || candle < 0 || candle >= lightableCandles(now)) return undefined;
  return { day: localDay(now), lit: [...new Set([...litCandles(options, now), candle])].sort() };
}

/** The plots (Day 5) or projects (Day 7) painted Christmas, by id, kept in that gift's options beside their own colour
 * choice, which they show again out of effect. */
export function christmasColoured(settings: AdventSettings, giftId: string): Set<string> {
  const ids = settings.giftOptions?.[giftId]?.ids;
  return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
}
export function setChristmasColoured<Settings extends AdventSettings>(settings: Settings, giftId: string, id: string, on: boolean): Settings {
  const ids = christmasColoured(settings, giftId);
  if (on) ids.add(id); else ids.delete(id);
  return { ...settings, giftOptions: { ...settings.giftOptions, [giftId]: { ...settings.giftOptions?.[giftId], ids: [...ids] } } };
}

/** A door in the calendar sheet (ADVENT-C3): `today` once today's door is opened, `closed` for an available door still shut,
 * `later` for a door whose day has not come. */
export type AdventGridDoor = AdventDoor & { state: 'opened' | 'today' | 'closed' | 'later' };
export function adventDoorGrid(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): AdventGridDoor[] | undefined {
  const season = adventSeason(now, builtIn);
  if (!season) return undefined;
  const opened = openedDoorIds(settings, season.year);
  return ADVENT_DOORS.map(door => ({ ...door, state: door.day > season.lastAvailableDay ? 'later' : !opened.has(door.id) ? 'closed' : door.day === season.today ? 'today' : 'opened' }));
}

/** Settings → Advent Calendar (ADVENT-C4): a row per opened appearance gift (`switch`, or `later` while its goodie is not
 * built), the days of opened activities, and counts of the doors still closed and still to come, with the next door's day. */
export type AdventSettingsSummary = { gifts: { door: AdventDoor; state: 'switch' | 'later'; switchedOn: boolean }[]; activityDays: number[]; closedCount: number; toComeCount: number; nextDay: number | undefined };
export function adventSettingsSummary(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): AdventSettingsSummary {
  const season = adventSeason(now, builtIn), opened = season ? openedDoorIds(settings, season.year) : new Set<string>(), off = new Set(settings.switchedOff);
  const lastAvailableDay = season?.lastAvailableDay ?? 0, openedDoors = ADVENT_DOORS.filter(door => door.day <= lastAvailableDay && opened.has(door.id));
  return {
    gifts: openedDoors.filter(door => door.kind === 'appearance').map(door => ({ door, state: door.ready ? 'switch' : 'later', switchedOn: !off.has(door.id) })),
    activityDays: openedDoors.filter(door => door.kind === 'activity').map(door => door.day),
    closedCount: lastAvailableDay - openedDoors.length,
    toComeCount: ADVENT_DOORS.length - lastAvailableDay,
    nextDay: lastAvailableDay < ADVENT_DOORS.length && (!season || season.today) ? lastAvailableDay + 1 : undefined,
  };
}

/** The map menu's Christmas submenu (ADVENT-C5) while the calendar is on and in season: a ticked row per opened, ready gift
 * marked `inMapMenu`, whose tick is its switch, then Open Advent Calendar. */
export function adventMapMenu(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): MenuAction | undefined {
  const calendar = adventCalendar(settings, now, builtIn);
  if (!calendar) return undefined;
  const rows = calendar.doors.filter(door => door.inMapMenu && door.ready && door.opened).map(door => ({ id: `advent:${door.id}` as const, label: door.title, checked: door.switchedOn }));
  return { id: 'advent-menu', label: 'Christmas', children: [...rows, { id: 'advent-open', label: 'Open Advent Calendar', ...(rows.length ? { divider: true } : {}) }] };
}
/** The calendar's slot at the end of the tool rail (ADVENT-C1) while the calendar is on and in season: the door the present
 * carries (none once every available door is open), how many doors up to today are still closed, and the slot's name and tooltip. */
export type AdventRailSlot = { day: number | undefined; closed: number; label: string };
export function adventRailSlot(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): AdventRailSlot | undefined {
  const calendar = adventCalendar(settings, now, builtIn);
  if (!calendar) return undefined;
  const day = calendar.shownDoor?.day, earlierClosed = calendar.earlierClosedDoors.length;
  const earlier = earlierClosed ? `, ${earlierClosed} earlier ${earlierClosed === 1 ? 'door' : 'doors'} closed` : '';
  return { day, closed: earlierClosed + (day === undefined ? 0 : 1), label: day === undefined ? 'Advent Calendar' : `Advent Calendar · door ${day}${earlier}` };
}
/** The sheet's line under the selected door (ADVENT-C3) naming the earlier doors still closed. */
export function closedDoorsLine(days: readonly number[]): string {
  const named = days.map(day => `Day ${day}`);
  return named.length === 1 ? `${named[0]} is still closed.` : `${named.slice(0, -1).join(', ')} and ${named.at(-1)} are still closed.`;
}

/** The Christmas greeting (ADVENT-C6) keeps its switch and the local day it last showed in `giftOptions`, under this key. */
export const CHRISTMAS_GREETING = 'christmas-greeting';
const GREETING_DAYS = [24, 25, 26];
const greetingOptions = (settings: AdventSettings) => settings.giftOptions?.[CHRISTMAS_GREETING] ?? {};
/** Settings → Advent Calendar → Christmas greeting, on by default. */
export const christmasGreetingOn = (settings: AdventSettings) => greetingOptions(settings).off !== true;
export function setChristmasGreeting<Settings extends AdventSettings>(settings: Settings, on: boolean): Settings {
  const rest = { ...greetingOptions(settings) };
  delete rest.off;
  return { ...settings, giftOptions: { ...settings.giftOptions, [CHRISTMAS_GREETING]: on ? rest : { ...rest, off: true } } };
}
/** Whether the greeting shows today: 24, 25 or 26 December, the calendar and the greeting on, not shown yet this local day. */
export function christmasGreetingDue(settings: AdventSettings, now: Date, builtIn = ADVENT_CALENDAR_BUILT_IN): boolean {
  return Boolean(adventSeason(now, builtIn)) && settings.enabled && christmasGreetingOn(settings) && now.getMonth() === 11 && GREETING_DAYS.includes(now.getDate()) && greetingOptions(settings).shownOn !== localDay(now);
}
export function christmasGreetingShown<Settings extends AdventSettings>(settings: Settings, now: Date): Settings {
  return { ...settings, giftOptions: { ...settings.giftOptions, [CHRISTMAS_GREETING]: { ...greetingOptions(settings), shownOn: localDay(now) } } };
}
