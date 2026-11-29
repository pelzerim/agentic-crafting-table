import test from 'node:test';
import assert from 'node:assert/strict';
import { watchAdventDay } from './advent-day.ts';

function harness(start: Date, enabled = true) {
  let now = start;
  const timers = new Map<number, { ms: number; run(): void }>(), listeners = new Map<string, () => void>(), changes: string[] = [];
  let id = 0;
  const stop = watchAdventDay({
    now: () => now, enabled, changed: () => changes.push(now.toDateString()),
    setTimer: (run, ms) => { timers.set(++id, { ms, run }); return id; }, clearTimer: timer => { timers.delete(timer as number); },
    listen: (name, run) => { listeners.set(name, run); return () => listeners.delete(name); },
  });
  return { timers, listeners, changes, stop, set(next: Date) { now = next; } };
}

test('from 30 November to 31 December one timer waits for the next local midnight; firing notes the new day and waits for the next', () => {
  const day = harness(new Date(2026, 10, 30, 23));
  assert.deepEqual([...day.timers.values()].map(timer => timer.ms), [3600_000 + 50]);
  day.set(new Date(2026, 11, 1, 0, 0, 1));
  [...day.timers.values()][0].run();
  assert.equal(day.changes.length, 1);
  assert.equal(day.timers.size, 1, 'the next midnight');
  day.stop();
  assert.equal(day.timers.size, 0);
  assert.equal(day.listeners.size, 0);
});

test('waking, a time-zone change or coming back to the window rechecks the date, since the timer does not run during sleep', () => {
  const day = harness(new Date(2026, 11, 3, 23));
  assert.deepEqual([...day.listeners.keys()].sort(), ['focus', 'resume', 'visibilitychange']);
  day.listeners.get('focus')!();
  assert.deepEqual(day.changes, [], 'the same day: nothing');
  day.set(new Date(2026, 11, 4, 8));
  day.listeners.get('resume')!();
  assert.equal(day.changes.length, 1);
  assert.deepEqual([...day.timers.values()].map(timer => timer.ms), [16 * 3600_000 + 50], 'one timer, aimed at the new midnight');
});

test('out of the window or with the calendar off there is no timer', () => {
  assert.equal(harness(new Date(2026, 6, 14)).timers.size, 0);
  assert.equal(harness(new Date(2027, 0, 1, 1)).timers.size, 0);
  const off = harness(new Date(2026, 11, 5), false);
  assert.equal(off.timers.size, 0);
  assert.equal(off.listeners.size, 0);
});
