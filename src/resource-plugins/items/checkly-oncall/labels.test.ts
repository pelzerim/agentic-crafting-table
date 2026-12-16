import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertCues, alertFill, alertLabel, alertSnapshot, askingPeriod, clock, incidentLabel, incidentSnapshot, shiftAttention, shiftCues, shiftLabel, sourceName, words } from './labels.ts';
import type { OncallAlertGroup, OncallIncident } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { JONAS, MIRA, oncallData } from '../../../../tests/fixtures/checkly-oncall.ts';
import { whoIsMe } from './reads.ts';

const now = new Date(2026, 11, 15, 14, 30).getTime();
const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const data = () => oncallData(now);
const group = (change: Partial<OncallAlertGroup> = {}) => ({ ...data().groups[0], ...change }) as unknown as OncallAlertGroup;

test('times are absolute: the clock today, the weekday within six days, the date further away', () => {
  assert.equal(clock(local(15, 14, 12), now), '14:12');
  assert.equal(clock(local(17, 9), now), 'Thu 09:00');
  assert.equal(clock(local(14, 23, 5), now), 'Mon 23:05');
  assert.equal(clock(local(31, 9), now), '31 Dec 09:00');
  assert.equal(clock(null, now), 'at an unknown time');
  assert.equal(words('ESCALATION_STEP_PAGED'), 'Escalation step paged');
});

test('an alert label leads with its state and names its first source, its kind without a name, and how many more', () => {
  assert.equal(alertLabel(group({ firedAt: local(15, 14, 12) }), now), 'Firing since 14:12 · Checkout API');
  assert.equal(alertLabel(group({ state: 'ACKNOWLEDGED', acknowledgedAt: local(15, 13, 40) }), now), 'Acknowledged 13:40 · Checkout API');
  assert.equal(alertLabel(group({ snoozedUntil: local(15, 16) }), now), 'Snoozed until 16:00 · Checkout API');
  assert.equal(alertLabel(group({ state: 'ACKNOWLEDGED', snoozedUntil: local(16, 9) }), now), 'Snoozed until Wed 09:00 · Checkout API');
  assert.equal(alertLabel(group({ state: 'RESOLVED', resolvedAt: local(14, 14, 25) }), now), 'Resolved Mon 14:25 · Checkout API');
  assert.equal(alertLabel(group({ state: 'SUPPRESSED' }), now), 'Suppressed · Checkout API', 'an unknown state is shown in plain words');
  assert.equal(sourceName({ alertSources: [{ sourceType: 'WEBHOOK' }] }), 'Webhook');
  assert.equal(sourceName({ alertSources: [{ name: 'Queue worker' }, { name: 'Queue API' }] }), 'Queue worker +1');
  assert.equal(sourceName({ alertSources: [] }), 'no source');
});

test('alert cues: priority red only while firing and not snoozed for P1 and P2, then the incident in violet, then the alert count', () => {
  const firing = group({ priority: 'P2', alertCount: 3 });
  assert.deepEqual(alertCues(firing, { number: 12 }, now).map(cue => [cue.label, cue.tone]), [['P2', 'red'], ['INC-12', 'violet'], ['3 alerts', 'neutral']]);
  assert.deepEqual(alertCues(group({ priority: 'P3', alertCount: 1 }), undefined, now).map(cue => [cue.label, cue.tone]), [['P3', 'neutral']]);
  assert.equal(alertCues(group({ priority: 'P1', snoozedUntil: local(15, 16) }), undefined, now)[0].tone, 'neutral');
  assert.equal(alertCues(group({ priority: 'P1', state: 'ACKNOWLEDGED' }), undefined, now)[0].tone, 'neutral');
  assert.deepEqual(alertCues(group({ priority: null, alertCount: 1 }), undefined, now), []);
});

test('an alert face is error while firing, info while acknowledged or snoozed, plain when resolved, and a resolved alert is done', () => {
  assert.equal(alertFill(group(), now), 'error');
  assert.equal(alertFill(group({ state: 'ACKNOWLEDGED' }), now), 'info');
  assert.equal(alertFill(group({ snoozedUntil: local(15, 16) }), now), 'info');
  assert.equal(alertFill(group({ state: 'RESOLVED' }), now), undefined);
  const resolved = alertSnapshot(group({ state: 'RESOLVED', resolvedAt: local(15, 14) }), { onCall: true, now });
  assert.equal(resolved.done, true); assert.equal(resolved.activity, 'complete'); assert.equal(resolved.cardFill, undefined); assert.equal(resolved.attentionReason, null);
});

test('a firing alert that pages me asks me once per asking period, and stops when acknowledged, snoozed, resolved or off call', () => {
  const firing = group({ priority: 'P1', firedAt: local(15, 14, 10), lastFiredAt: local(15, 14, 10) }), asking = alertSnapshot(firing, { onCall: true, now, memory: {} });
  assert.deepEqual([asking.attentionReason, asking.attentionOutcome, asking.attentionNote], ['input', 'bad', 'P1 alert firing']);
  assert.deepEqual(asking.dataPatch, { askingPeriod: asking.attentionEventId, asking: true }, 'the card keeps its period');
  assert.equal(alertSnapshot(group({ priority: null }), { onCall: true, now }).attentionNote, 'Alert firing');
  const kept = { askingPeriod: String(asking.attentionEventId), asking: true }, later = now + 600_000;
  const refired = alertSnapshot({ ...firing, lastFiredAt: local(15, 14, 25), firingCount: 4 }, { onCall: true, now: later, memory: kept });
  assert.equal(refired.attentionEventId, asking.attentionEventId, 'firing again inside the period rings nothing'); assert.equal(refired.dataPatch, undefined);
  for (const quiet of [{ ...firing, state: 'ACKNOWLEDGED' }, { ...firing, snoozedUntil: local(15, 16) }, { ...firing, state: 'RESOLVED' }]) {
    const snapshot = alertSnapshot(quiet, { onCall: true, now, memory: kept });
    assert.equal(snapshot.attentionReason, null); assert.deepEqual(snapshot.dataPatch, { askingPeriod: kept.askingPeriod, asking: false });
  }
  assert.equal(alertSnapshot(firing, { onCall: false, now }).attentionReason, null);
  const back = alertSnapshot({ ...firing, acknowledgedAt: null }, { onCall: true, now: later, memory: { askingPeriod: kept.askingPeriod } });
  assert.notEqual(back.attentionEventId, asking.attentionEventId, 'asking again after it stopped is a new period, though the provider nulled the acknowledgement');
  assert.notEqual(askingPeriod({ ...firing, acknowledgedAt: new Date(now + 60_000).toISOString() }, true, kept, later).id, kept.askingPeriod, 'an acknowledgement after the period began, seen between two reads, starts a new one');
  assert.notEqual(askingPeriod({ ...firing, snoozedUntil: new Date(now + 60_000).toISOString() }, true, kept, later).id, kept.askingPeriod, 'a snooze that ended after the period began starts a new one');
  assert.equal(askingPeriod({ ...firing, snoozedUntil: new Date(now - 60_000).toISOString() }, true, kept, later).id, kept.askingPeriod, 'a snooze that ended before it began changes nothing');
});

test('the shift label says on call until the earliest end, off call with the next shift when known, and cues count in order', () => {
  const lists = data(), facts = { me: lists.me, onCalls: lists.onCalls, groups: lists.groups as unknown as OncallAlertGroup[], incidents: lists.incidents as unknown as OncallIncident[], alertsOnMap: 'paging' };
  facts.me.currentAssignments[0].endsAt = local(17, 9);
  assert.equal(shiftLabel(facts, now), 'On call until Thu 09:00 · Platform primary');
  const second = { ...facts.me.currentAssignments[0], schedule: { ...facts.me.currentAssignments[0].schedule, id: 'other', name: 'Other' }, endsAt: local(16, 9) };
  assert.equal(shiftLabel({ ...facts, me: { ...facts.me, currentAssignments: [...facts.me.currentAssignments, second] } }, now), 'On call until Wed 09:00 · Other +1');
  assert.equal(shiftLabel({ ...facts, me: { ...facts.me, currentAssignments: [{ ...facts.me.currentAssignments[0], endsAt: null }] } }, now), 'On call · Platform primary');
  assert.equal(shiftLabel({ ...facts, me: { ...facts.me, onCall: false, currentAssignments: [] }, nextShiftAt: local(21, 9) }, now), 'Off call · next Mon 09:00');
  assert.equal(shiftLabel({ ...facts, me: { ...facts.me, onCall: false, currentAssignments: [] } }, now), 'Off call');
  assert.equal(shiftLabel({ ...facts, me: undefined, meError: 'This key has no person behind it. Use a user API key.' }, now), 'This key has no person behind it. Use a user API key.');
  assert.deepEqual(shiftCues(facts, now).map(cue => [cue.label, cue.tone]), [['1 firing', 'red'], ['1 acknowledged', 'neutral'], ['1 incident', 'violet'], ['Database: nobody on call', 'red']]);
  assert.deepEqual(shiftCues({ ...facts, me: { ...facts.me, onCall: false } }, now).map(cue => cue.label), ['1 incident', 'Database: nobody on call'], 'off call nothing pages me');
  assert.deepEqual(shiftCues({ ...facts, onCalls: facts.onCalls.filter(entry => entry.state === 'UNRESOLVED') }, now).map(cue => cue.label), ['1 firing', '1 acknowledged', '1 incident'], 'a schedule that cannot be resolved right now is not a gap');
});

test('with alerts kept off the map the On-call item asks for the alerts that ask me, and a new asking alert gives a new event', () => {
  const lists = data(), base = { me: lists.me, onCalls: lists.onCalls, groups: lists.groups as unknown as OncallAlertGroup[], incidents: [], alertsOnMap: 'none' };
  const first = shiftAttention(base, now);
  assert.deepEqual([first.attentionReason, first.attentionOutcome, first.attentionNote], ['input', 'bad', '1 alert firing']);
  assert.deepEqual(shiftAttention(base, now + 60_000, { periods: first.periods, event: first.event }).attentionEventId, first.attentionEventId, 'the same alerts asking ring once');
  const more = shiftAttention({ ...base, groups: [...base.groups, group({ id: '30000000-0000-4000-8000-000000000009', firedAt: new Date(now - 60_000).toISOString() })] }, now + 60_000, { periods: first.periods, event: first.event });
  assert.equal(more.attentionNote, '2 alerts firing'); assert.notEqual(more.attentionEventId, first.attentionEventId);
  assert.equal(shiftAttention({ ...base, alertsOnMap: 'paging' }, now).attentionReason, null);
  assert.equal(shiftAttention({ ...base, alertsOnMap: 'paging' }, now, { periods: {} }, [base.groups[0].id]).attentionNote, '1 alert firing', 'an alert the limit left without a card');
  assert.equal(shiftAttention({ ...base, alertsOnMap: 'all' }, now).attentionReason, null);
});

test('an incident is titled by its number, labelled by status, severity and lead, tinted while open and done when resolved', () => {
  const incident = data().incidents[0] as unknown as OncallIncident, open = incidentSnapshot(incident, now);
  assert.equal(open.title, 'INC-12 Checkout degraded'); assert.equal(open.label, 'Investigating · Major · lead Mira Okafor'); assert.equal(open.cardFill, 'info');
  assert.deepEqual(open.indicators?.map(cue => cue.label), ['1 alert group']);
  const resolved = incidentSnapshot({ ...incident, status: 'RESOLVED', resolvedAt: local(15, 15, 4) }, now);
  assert.equal(resolved.label, 'Resolved 15:04 · Major'); assert.equal(resolved.done, true); assert.equal(resolved.cardFill, undefined);
  assert.equal(incidentLabel({ ...incident, status: 'TRIAGE', lead: null }, now), 'Triage · Major');
});

test('who I am is learned only from exactly one person on my rotation, never guessed', () => {
  const lists = data(), me = lists.me as unknown as Parameters<typeof whoIsMe>[0], onCalls = lists.onCalls as unknown as Parameters<typeof whoIsMe>[1];
  assert.equal(whoIsMe(me, onCalls), MIRA);
  const shared = onCalls.map(entry => ({ ...entry, onCall: [...entry.onCall, ...entry.onCall.map(person => ({ ...person, user: { ...person.user, id: JONAS } }))] }));
  assert.equal(whoIsMe(me, shared), undefined, 'two people on the same rotation');
  assert.equal(whoIsMe(me && { ...me, onCall: false }, onCalls), undefined);
});

test('an open alert or incident card is read every minute however long it stays unchanged; a resolved one slows down', () => {
  for (const state of ['FIRING', 'ACKNOWLEDGED']) assert.equal(alertSnapshot(group({ state }), { onCall: true, now }).pollWithinMs, 60_000, state);
  assert.equal(alertSnapshot(group({ snoozedUntil: local(15, 18) }), { onCall: true, now }).pollWithinMs, 60_000, 'snoozed');
  assert.equal(alertSnapshot(group({ state: 'RESOLVED', resolvedAt: local(15, 14) }), { onCall: true, now }).pollWithinMs, undefined);
  const incident = { id: '40000000-0000-4000-8000-000000000001', number: 12, name: 'Checkout degraded', severity: 'MAJOR', status: 'INVESTIGATING', startedAt: local(15, 14), resolvedAt: null, declaredBy: null, lead: null, alertGroupCount: 1 };
  assert.equal(incidentSnapshot(incident as never, now).pollWithinMs, 60_000);
  assert.equal(incidentSnapshot({ ...incident, status: 'RESOLVED', resolvedAt: local(15, 15) } as never, now).pollWithinMs, undefined);
});

test('without knowing whether I am on call, an alert keeps asking in its period until it stops firing, and never starts asking', () => {
  const firing = group({ priority: 'P1' }), kept = { askingPeriod: `${firing.id}:${new Date(now - 60_000).toISOString()}`, asking: true };
  const still = alertSnapshot(firing, { onCall: undefined, now, memory: kept });
  assert.deepEqual([still.attentionReason, still.attentionEventId, still.dataPatch], ['input', kept.askingPeriod, undefined], 'no new ring');
  assert.equal(alertSnapshot({ ...firing, state: 'ACKNOWLEDGED' }, { onCall: undefined, now, memory: kept }).attentionReason, null);
  assert.equal(alertSnapshot(firing, { onCall: undefined, now, memory: {} }).attentionReason, null);
});
