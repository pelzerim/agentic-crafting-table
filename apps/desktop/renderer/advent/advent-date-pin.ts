import { adventPinnedDay } from '../../../../packages/core/advent/clock.ts';

export const ADVENT_DATE_PARAMETER = 'advent';
/** A test run decides the Advent calendar's date (`ACT_TEST_ADVENT_DATE=YYYY-MM-DD`), and without one shows no calendar, so
 * screenshots of unrelated journeys do not depend on the month they run in. Outside tests the clock decides. */
export function adventDatePin(testMode: boolean, value: string | undefined): string | undefined {
  if (!testMode) return undefined;
  return adventPinnedDay(value) ? value : 'off';
}
export const SNOW_SEED_PARAMETER = 'advent-snow-seed';
/** What a test launch puts in the page address for the calendar: the date pin, and the snow's seed when
 * `ACT_TEST_ADVENT_SNOW_SEED` is a whole number, so a test can wait for snow that falls the same way each run. Nothing
 * outside tests. */
export function adventTestQuery(testMode: boolean, environment: { ACT_TEST_ADVENT_DATE?: string; ACT_TEST_ADVENT_SNOW_SEED?: string }): [string, string][] {
  const date = adventDatePin(testMode, environment.ACT_TEST_ADVENT_DATE), seed = environment.ACT_TEST_ADVENT_SNOW_SEED;
  if (!date) return [];
  return seed && /^\d+$/.test(seed) ? [[ADVENT_DATE_PARAMETER, date], [SNOW_SEED_PARAMETER, seed]] : [[ADVENT_DATE_PARAMETER, date]];
}
/** The snow's random numbers: from the seed in the page address when a test set one, `Math.random` otherwise. */
export function snowRandom(search: string): () => number {
  const seed = new URLSearchParams(search).get(SNOW_SEED_PARAMETER);
  if (!seed || !/^\d+$/.test(seed)) return Math.random;
  let state = Number(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}
/** The calendar's clock in the renderer: the pinned day at noon, no date at all when pinned off, the real time otherwise. */
export function adventClock(search: string, now: () => Date = () => new Date()): () => Date | undefined {
  const pin = new URLSearchParams(search).get(ADVENT_DATE_PARAMETER);
  if (pin === null) return now;
  const pinned = adventPinnedDay(pin);
  return () => pinned && new Date(pinned);
}
