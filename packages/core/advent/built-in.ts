/** Whether the Advent calendar is part of the app (docs/advent-calendar.md, "Removing the calendar"). With it false the app
 * behaves as if the calendar did not exist: no season, nothing mounted, no Settings entry, no menu rows, no Advent item
 * types registered or offered, no reminder kept; saved `advent` settings and Advent items are kept as they are. */
export const ADVENT_CALENDAR_BUILT_IN = true;

/** The bundled package that brings the Advent item types. */
export const ADVENT_PACKAGE_ID = 'advent';
/** The bundled packages to register: all of them, less the Advent package while the calendar is not built in. */
export function withAdventPackage<Entry extends { manifest: unknown }>(entries: readonly Entry[], builtIn = ADVENT_CALENDAR_BUILT_IN): readonly Entry[] {
  return builtIn ? entries : entries.filter(entry => (entry.manifest as { id?: unknown }).id !== ADVENT_PACKAGE_ID);
}
