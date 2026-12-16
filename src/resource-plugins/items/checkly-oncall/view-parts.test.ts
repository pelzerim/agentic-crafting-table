import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupTone, initials, kindTone, since, stateTone } from './view-parts.ts';

test('a person\'s tile shows the first and last initial, one letter for a single name, and "?" without one', () => {
  assert.deepEqual(['Mira Okafor', 'Mira van der Okafor', 'sam', '  ', 'Éva Ölmez'].map(initials), ['MO', 'MO', 'S', '?', 'ÉÖ']);
});

test('how long ago: minutes, then hours, then days; nothing for a time that is missing, unreadable or still to come', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  assert.deepEqual(['2026-12-16T11:59:40Z', '2026-12-16T11:40:00Z', '2026-12-16T09:10:00Z', '2026-12-15T11:00:00Z', '2026-12-13T11:00:00Z', '2026-12-16T12:05:00Z', 'soon', null].map(value => since(value, now)),
    ['now', '20 min', '2 h', '25 h', '3 d', '', '', '']);
});

test('timeline marks: red where the alert asks for someone, blue where someone took it, green where it ended, plain for a kind the app does not know', () => {
  assert.deepEqual(['GROUP_OPENED', 'ESCALATION_STEP_PAGED', 'ACKNOWLEDGED', 'SNOOZED', 'UNACKNOWLEDGED', 'RESOLVED', 'RUNBOOK_LINKED'].map(kindTone), ['error', 'error', 'info', 'info', 'error', 'ok', 'neutral']);
  assert.deepEqual(['FIRING', 'ACKNOWLEDGED', 'RESOLVED', 'OTHER'].map(stateTone), ['error', 'info', 'ok', 'neutral']);
});

test('an alert group is red only while it fires and no snooze holds it', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  assert.deepEqual([['FIRING', null], ['FIRING', '2026-12-16T13:00:00Z'], ['FIRING', '2026-12-16T11:00:00Z'], ['ACKNOWLEDGED', null], ['RESOLVED', '2026-12-16T13:00:00Z']]
    .map(([state, snoozedUntil]) => groupTone({ state, snoozedUntil } as never, now)), ['error', 'info', 'error', 'info', 'ok']);
});

test('the open views take every colour from a token', () => {
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});
