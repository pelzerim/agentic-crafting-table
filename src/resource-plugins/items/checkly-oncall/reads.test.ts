import test from 'node:test';
import assert from 'node:assert/strict';
import { OncallReads, whoIsMe } from './reads.ts';
import { CHECKOUT, DATABASE, INCIDENT, MIRA, oncallData, oncallFixture } from '../../../../tests/fixtures/checkly-oncall.ts';

const CONNECTION = 'oncall-fixture';
const signal = () => AbortSignal.timeout(2000);

test('each list stands alone: a failed one keeps its last good copy and says so, the others are read afresh', async () => {
  const fixture = oncallFixture(), reads = new OncallReads(async () => fixture.client);
  const first = await reads.lists(CONNECTION, signal());
  assert.deepEqual(first.paused ?? [], []);
  fixture.reply('GET /v1/alert-groups', 'network');
  fixture.data.incidents[0].name = 'Checkout recovered';
  const second = await reads.lists(CONNECTION, signal(), 0);
  assert.deepEqual(second.groups.map(group => group.id), first.groups.map(group => group.id), 'the last good copy of the failed list');
  assert.equal(second.incidents[0].name, 'Checkout recovered', 'the other lists are fresh');
  assert.deepEqual(second.paused?.map(part => [part.list, part.readAt]), [['groups', first.readAt]]);
  fixture.reply('GET /v1/alert-groups', undefined);
  fixture.reply(`GET /v1/response-incidents/${INCIDENT}/alert-groups`, fixture.refusal(404, 'Not found'));
  const third = await reads.lists(CONNECTION, signal(), 0);
  assert.deepEqual(third.incidentGroups[INCIDENT], [CHECKOUT], 'one incident whose groups failed keeps its last copy; the minute is not lost');
  assert.deepEqual(third.paused?.map(part => part.list), ['incidentGroups']);
});

test('a failed list with no good copy yet fails the read', async () => {
  const fixture = oncallFixture(), reads = new OncallReads(async () => fixture.client);
  fixture.reply('GET /v1/response-incidents', 'network');
  await assert.rejects(reads.lists(CONNECTION, signal()), /could not reach|Checkly is/);
});

test('a 422 on the schedules list is asked once more with a smaller page, and only once', async () => {
  const fixture = oncallFixture(), reads = new OncallReads(async () => fixture.client);
  const limits = () => fixture.calls.filter(call => call.path.startsWith('/v1/on-call/schedules/on-calls')).map(call => new URL(call.path, 'https://fixture.invalid').searchParams.get('limit'));
  fixture.data.onCallsPageLimit = 10;
  const lists = await reads.lists(CONNECTION, signal());
  assert.equal(lists.onCalls.length, fixture.data.onCalls.length);
  assert.deepEqual(limits(), ['100', '10']);
  fixture.data.onCallsPageLimit = 5;
  const kept = await reads.lists(CONNECTION, signal(), 0);
  assert.deepEqual(limits(), ['100', '10', '100', '10'], 'one smaller page, no more');
  assert.deepEqual(kept.paused?.map(part => part.list), ['onCalls']);
});

test('I am the one person on call in my assignments, also when I hold two schedules', () => {
  const data = oncallData(), [assignment] = data.me.currentAssignments, primary = data.onCalls[0];
  const second = { ...assignment, schedule: { ...assignment.schedule, id: DATABASE, name: 'Database' } };
  const me = { ...data.me, currentAssignments: [assignment, second] }, onCalls = [primary, { ...primary, schedule: second.schedule }];
  assert.equal(whoIsMe(me as never, onCalls as never), MIRA);
});
