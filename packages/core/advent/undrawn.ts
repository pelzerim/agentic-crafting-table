import { christmasTree, santaSled, snowman } from '../../../src/resource-plugins/items/advent/definition.ts';
import { activeGiftIds } from './advent.ts';
import type { AdventSettings } from './advent.ts';
import { ADVENT_CALENDAR_BUILT_IN } from './built-in.ts';

const ITEM_TYPES = [christmasTree, santaSled, snowman];

/** The Advent item types the map does not draw now (ADVENT-G4): those whose gift is not in effect, so all of them out of
 * season, with the calendar off, or when a test run pinned the calendar off (`now` undefined). Their items are kept but take
 * no part in layout. None when the calendar is not built in, since the types are not registered then. */
export function adventUndrawnTypes(advent: AdventSettings, now: Date | undefined, builtIn = ADVENT_CALENDAR_BUILT_IN): Set<string> {
  if (!builtIn) return new Set();
  const active = now ? activeGiftIds(advent, now, builtIn) : new Set<string>();
  return new Set(ITEM_TYPES.filter(type => !active.has(type.advent!.gift)).map(type => type.id));
}

/** Whether a gift's items are placed clear now (`node.place`): once a season when they are drawn again, since something may
 * have been put where they stood while they were not drawn, and whenever their gift is switched on again in this session
 * (`wasInEffect` false). `options.placedIn` keeps the season they were last placed in. Out of effect, never. */
export function adventItemsPlacedAgain({ inEffect, wasInEffect, options, season }: { inEffect: boolean; wasInEffect: boolean | undefined; options: { placedIn?: unknown }; season: string }): { place: boolean; options?: { placedIn: string } } {
  if (!inEffect) return { place: false };
  if (options.placedIn !== season) return { place: true, options: { placedIn: season } };
  return { place: wasInEffect === false };
}
