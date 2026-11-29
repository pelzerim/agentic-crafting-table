import { adventPinnedDay } from '../../../../packages/core/advent/clock.ts';

export const ADVENT_DATE_PARAMETER = 'advent';
/** A test run decides the Advent calendar's date (`ACT_TEST_ADVENT_DATE=YYYY-MM-DD`), and without one shows no calendar, so
 * screenshots of unrelated journeys do not depend on the month they run in. Outside tests the clock decides. */
export function adventDatePin(testMode: boolean, value: string | undefined): string | undefined {
  if (!testMode) return undefined;
  return adventPinnedDay(value) ? value : 'off';
}
/** The calendar's clock in the renderer: the pinned day at noon, no date at all when pinned off, the real time otherwise. */
export function adventClock(search: string, now: () => Date = () => new Date()): () => Date | undefined {
  const pin = new URLSearchParams(search).get(ADVENT_DATE_PARAMETER);
  if (pin === null) return now;
  const pinned = adventPinnedDay(pin);
  return () => pinned && new Date(pinned);
}
