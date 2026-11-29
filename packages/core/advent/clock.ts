const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** The day `value` (`YYYY-MM-DD`) names, at noon local time; undefined when it is not a real date. */
export function adventPinnedDay(value: string | null | undefined): Date | undefined {
  const match = value?.match(DATE);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number), date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}
/** The calendar's clock outside the renderer (ADVENT-02): the real time, or in a test run (`ACT_TEST_DATA_DIR`) the day
 * `ACT_TEST_ADVENT_DATE` pins, and no date at all without one, as the renderer sees it. */
export function adventClockFromEnvironment(env: Readonly<Record<string, string | undefined>>): () => Date | undefined {
  if (!env.ACT_TEST_DATA_DIR) return () => new Date();
  const pinned = adventPinnedDay(env.ACT_TEST_ADVENT_DATE);
  return () => pinned && new Date(pinned);
}
