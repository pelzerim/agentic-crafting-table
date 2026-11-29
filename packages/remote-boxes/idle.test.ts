import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_IDLE_MINUTES, idleDecision, idleMinutesFrom } from './idle.ts';

const now = Date.parse('2026-11-25T12:00:00Z'), minutes = (count: number) => new Date(now - count * 60_000).toISOString();
const quiet = (count: number) => ({ lastActivityAt: minutes(count), goalRunning: false, clientsAttached: false });

test('BOX-COST-01: idle after the idle time without input or output, with no goal running and no client attached', () => {
  assert.equal(idleDecision({ now, idleMinutes: 60, activity: quiet(59) }).shutdown, false);
  assert.equal(idleDecision({ now, idleMinutes: 60, activity: quiet(60) }).shutdown, true);
  assert.equal(idleDecision({ now, idleMinutes: 60, activity: { ...quiet(600), goalRunning: true } }).shutdown, false, 'a running goal keeps the box up');
  assert.equal(idleDecision({ now, idleMinutes: 60, activity: { ...quiet(600), clientsAttached: true } }).shutdown, false, 'an attached client keeps the box up');
  assert.equal(idleDecision({ now, idleMinutes: 5, activity: quiet(6) }).shutdown, true, 'the idle time is whatever the file says');
});

test('BOX-COST-01: a supervisor that does not answer counts as idle after fifteen minutes', () => {
  const first = idleDecision({ now, idleMinutes: 60 });
  assert.deepEqual(first, { shutdown: false, reason: 'the supervisor does not answer yet', unansweredSince: now });
  assert.equal(idleDecision({ now: now + 14 * 60_000, idleMinutes: 60, unansweredSince: first.unansweredSince }).shutdown, false);
  assert.equal(idleDecision({ now: now + 15 * 60_000, idleMinutes: 60, unansweredSince: first.unansweredSince }).shutdown, true);
  assert.equal(idleDecision({ now, idleMinutes: 60, activity: quiet(1), unansweredSince: now - 3600_000 }).unansweredSince, undefined, 'an answer clears it');
});

test('the idle file holds whole minutes; anything else is the default', () => {
  assert.equal(idleMinutesFrom('5\n'), 5);
  for (const text of [undefined, '', 'soon', '0', '-3', '1.5', '20000']) assert.equal(idleMinutesFrom(text), DEFAULT_IDLE_MINUTES);
});

test('BOX-COST-01: a silence noted before the machine last booted, or by a check long ago, starts counting again', () => {
  const bootedAt = now - 5 * 60_000;
  const before = idleDecision({ now, idleMinutes: 60, unansweredSince: now - 3 * 3600_000, previousCheckAt: now - 2 * 3600_000, bootedAt });
  assert.deepEqual([before.shutdown, before.unansweredSince], [false, now], 'the silence of the last run of the machine does not count');
  const stale = idleDecision({ now, idleMinutes: 60, unansweredSince: now - 3 * 3600_000, previousCheckAt: now - 20 * 60_000, bootedAt: now - 24 * 3600_000 });
  assert.equal(stale.shutdown, false, 'a check twenty minutes ago is too old to continue');
  const kept = idleDecision({ now, idleMinutes: 60, unansweredSince: now - 16 * 60_000, previousCheckAt: now - 5 * 60_000, bootedAt: now - 24 * 3600_000 });
  assert.equal(kept.shutdown, true);
});
