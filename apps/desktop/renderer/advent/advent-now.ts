import { activeGiftIds } from '../../../../packages/core/advent/advent.ts';
import type { AdventSettings } from '../../../../packages/core/advent/advent.ts';
import { adventClock } from './advent-date-pin.ts';

/** The Advent calendar's clock: the real time, or the date a test run pinned (ADVENT-02). */
export const adventNow = adventClock(location.search);
/** The appearance gifts in effect now (ADVENT-06); none when a test run pinned the calendar off. */
export function activeAdventGifts(advent: AdventSettings): Set<string> {
  const now = adventNow();
  return now ? activeGiftIds(advent, now) : new Set();
}
