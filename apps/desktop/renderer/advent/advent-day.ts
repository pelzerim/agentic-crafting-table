import { untilNextAdventDay } from '../../../../packages/core/advent/advent.ts';

type Timer = unknown;
/** Notices a new local day for the calendar (ADVENT-02): one timer to the next local midnight while the calendar is on from
 * 30 November to 31 December, and a recheck of the date when the window is shown or focused again or the system resumes,
 * since a timer does not run during sleep and aims at the old zone's midnight after a time-zone change. With the calendar
 * off nothing is set up. `changed` runs once per new day. */
export function watchAdventDay({ now, enabled, changed, setTimer, clearTimer, listen }: {
  now(): Date | undefined; enabled: boolean; changed(): void;
  setTimer(run: () => void, ms: number): Timer; clearTimer(timer: Timer): void;
  listen(event: 'visibilitychange' | 'focus' | 'resume', run: () => void): () => void;
}): () => void {
  if (!enabled) return () => {};
  let day = now()?.toDateString(), timer: Timer | undefined;
  const schedule = () => {
    if (timer !== undefined) clearTimer(timer);
    const at = now(), wait = at && untilNextAdventDay(at, enabled);
    timer = wait === undefined ? undefined : setTimer(check, wait + 50);
  };
  const check = () => {
    const today = now()?.toDateString();
    if (today !== day) { day = today; changed(); }
    schedule();
  };
  schedule();
  const stops = (['visibilitychange', 'focus', 'resume'] as const).map(event => listen(event, check));
  return () => { if (timer !== undefined) clearTimer(timer); stops.forEach(stop => stop()); };
}
