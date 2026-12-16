import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedRequest, OncallClient, ONCALL_BODY_LIMIT, ONCALL_SENTENCES, oncallTransport } from './checkly-oncall.ts';
import { oncallConnection } from './checkly-oncall-connection.ts';
import { credentialStore, providerCredential } from './keychain.ts';
import { budgetLine, requestBudget, resetRequestBudgets } from './request-budget.ts';
import { ACME, CHECKOUT, DISK, INCIDENT, MIRA, ONCALL_KEY, PRIMARY, oncallFixture } from '../../tests/fixtures/checkly-oncall.ts';
const signal = () => AbortSignal.timeout(3000);
const leaks = (value: unknown) => JSON.stringify(value, (_, entry) => entry instanceof Error ? { ...entry, message: entry.message } : entry).includes(ONCALL_KEY);

test('the keychain reader accepts the on call provider under its own service and names it in its error', async () => {
  const calls: string[][] = [];
  assert.equal(await providerCredential('checkly-oncall', async args => { calls.push(args); return `${ONCALL_KEY}\n`; }, credentialStore('darwin'))(signal()), ONCALL_KEY);
  assert.deepEqual(calls, [['find-generic-password', '-s', 'dev.agentcraftingtable.checkly-oncall', '-a', 'default', '-w']]);
  await assert.rejects(providerCredential('checkly-oncall', async () => 'short')(signal()), /^Error: Checkly credentials are unavailable in /);
  assert.throws(() => providerCredential('other' as never, async () => ONCALL_KEY), /Unsupported credential provider/);
});

test('the transport sends only allow-listed requests to the fixed origin with the key, the account and no redirect', async () => {
  const fixture = oncallFixture(), sent: { url: string; init: RequestInit }[] = [];
  const transport = oncallTransport(ONCALL_KEY, ACME, async (url, init) => { sent.push({ url: String(url), init: init! }); return fixture.fetch(url, init); });
  await transport.read('/v1/on-call/me', signal());
  assert.equal(sent[0].url, 'https://api.checklyhq.com/v1/on-call/me');
  assert.equal(sent[0].init.redirect, 'error');
  const headers = new Headers(sent[0].init.headers);
  assert.equal(headers.get('authorization'), `Bearer ${ONCALL_KEY}`); assert.equal(headers.get('x-checkly-account'), ACME);
  await transport.read('/v1/accounts', signal());
  assert.equal(new Headers(sent[1].init.headers).get('x-checkly-account'), null, 'the accounts list names no account');
  for (const path of ['/v1/checks', '/v1/alert-groups?state=FIRING&state=bogus', `/v1/alert-groups?search=${'x'.repeat(201)}`, '/v1/alert-groups?search=a%0Ab', '/v1/alert-groups?search=a&search=b', '/v1/alert-groups?from=yesterday', '/v1/alert-groups?until=2026-12-01T00:00:00Z', '/v1/response-incidents?search=x', '/v1/alert-groups/not-a-uuid', `/v1/alert-groups/${CHECKOUT}/../../checks`, `/v1/alert-groups/${CHECKOUT}%2Fresolve`,
    '//evil.example/v1/accounts', '/v1/accounts#x', '/v1/accounts?limit=1000', '/v1/on-call/me?limit=1&limit=2', `/v1/on-call/schedules/${PRIMARY}/shifts?from=yesterday`])
    await assert.rejects(transport.read(path, signal()), /Unsupported Checkly request/, path);
  for (const [path, body] of [[`/v1/alert-groups/${CHECKOUT}/acknowledge`, { note: 'x' }], [`/v1/alert-groups/${CHECKOUT}/snooze`, { until: 'tomorrow' }], [`/v1/alert-groups/${CHECKOUT}/snooze`, { extendByMs: 60_000 }],
    [`/v1/alert-groups/${CHECKOUT}/escalate`, { stepRunCount: 1 }], [`/v1/alert-groups/${CHECKOUT}/escalate`, { stepRunCount: 1, escalationVersion: 'v', extra: true }], [`/v1/alert-groups/${CHECKOUT}/delete`, undefined], ['/v1/accounts', undefined]] as const)
    await assert.rejects(transport.write(path, body as never, signal()), /Unsupported Checkly request/, path);
  assert.equal(sent.length, 2, 'nothing refused was sent');
  assert.deepEqual(allowedRequest('GET', '/v1/alert-groups?state=FIRING&state=ACKNOWLEDGED&limit=100'), { account: true });
  assert.deepEqual(allowedRequest('POST', `/v1/alert-groups/${CHECKOUT}/escalate`, { stepRunCount: 2, escalationVersion: 'v1' }), { account: true, write: 'escalate' });
  assert.deepEqual(allowedRequest('GET', '/v1/accounts/me/members?type=member&limit=100'), { account: true });
  assert.deepEqual(allowedRequest('GET', '/v1/alert-groups?search=Checkout+API&from=2026-11-15T00%3A00%3A00.000Z&limit=100'), { account: true });
  assert.throws(() => oncallTransport('bad key with spaces', ACME), /expired or lacks permission/);
});

test('the client reads every list whole, follows pages, keeps unknown states as words and resolves member names', async () => {
  const fixture = oncallFixture();
  fixture.data.groups[1].state = 'ACKNOWLEDGED';
  for (let index = 0; index < 150; index++) fixture.data.incidents.push({ ...fixture.data.incidents[0], id: `40000000-0000-4000-8000-${String(index + 2).padStart(12, '0')}`, number: 100 + index, status: 'TRIAGE' });
  const incidents = await fixture.client.openIncidents(signal());
  assert.equal(incidents.length, 151); assert.equal(incidents[1].status, 'TRIAGE');
  assert.equal(fixture.calls.filter(call => call.path.startsWith('/v1/response-incidents')).length, 2);
  const groups = await fixture.client.openAlertGroups(signal());
  assert.deepEqual(groups.map(group => group.id).sort(), [CHECKOUT, DISK, groups.find(group => group.priority === 'P2')!.id].sort());
  assert.match(fixture.calls.find(call => call.path.startsWith('/v1/alert-groups'))!.path, /state=FIRING&state=ACKNOWLEDGED/);
  assert.deepEqual(await fixture.client.members(signal()), { [MIRA]: 'Mira Okafor', '10000000-0000-4000-8000-000000000002': 'Jonas Weller' });
  assert.equal((await fixture.client.incident(INCIDENT, signal())).slackChannel?.channelName, 'inc-12-checkout');
  assert.equal((await fixture.client.shifts(PRIMARY, new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), signal())).length, 2);
  fixture.reply('GET /v1/response-incidents', { status: 200, body: { incidents: [], nextId: 'next' } });
  await assert.rejects(fixture.client.openIncidents(signal()), /more pages than the app reads/);
  fixture.reply('GET /v1/response-incidents', { status: 200, body: { incidents: [], nextId: 'c'.repeat(4096) } });
  await assert.rejects(fixture.client.openIncidents(signal()), /more pages than the app reads/, 'a cursor of 4096 characters is followed');
  fixture.reply('GET /v1/response-incidents', { status: 200, body: { incidents: [{ id: 'x' }] } });
  await assert.rejects(fixture.client.openIncidents(signal()), /content the app cannot read/);
});

test('refusals become the sentences of the connection rules, and the key never shows in an error', async () => {
  const fixture = oncallFixture(), cases: [string, Parameters<typeof fixture.reply>[1], RegExp | string, (client: OncallClient) => Promise<unknown>][] = [
    ['GET /v1/on-call/me', fixture.refusal(401, `Bad key ${ONCALL_KEY}`), ONCALL_SENTENCES.credential, client => client.me(signal())],
    ['GET /v1/on-call/me', fixture.refusal(403, 'Forbidden'), ONCALL_SENTENCES.noPerson, client => client.me(signal())],
    ['GET /v1/on-call/me', fixture.refusal(403, 'On-call is not enabled for this account'), ONCALL_SENTENCES.featureOff, client => client.me(signal())],
    ['GET /v1/alert-groups', fixture.refusal(403, 'Forbidden'), ONCALL_SENTENCES.credential, client => client.openAlertGroups(signal())],
    ['GET /v1/alert-groups', fixture.refusal(403, 'Account not accessible', 'ERR_ACCOUNT_NOT_ACCESSIBLE'), ONCALL_SENTENCES.credential, client => client.openAlertGroups(signal())],
    ['GET /v1/alert-groups', 'network', ONCALL_SENTENCES.unreachable, client => client.openAlertGroups(signal())],
    [`POST /v1/alert-groups/${CHECKOUT}/acknowledge`, fixture.refusal(403, 'Missing alerts:respond'), ONCALL_SENTENCES.writeForbidden, client => client.acknowledge(CHECKOUT, signal())],
    [`POST /v1/alert-groups/${CHECKOUT}/acknowledge`, fixture.refusal(409, 'resolved'), ONCALL_SENTENCES.resolvedAlready, client => client.acknowledge(CHECKOUT, signal())],
    [`POST /v1/alert-groups/${CHECKOUT}/snooze`, fixture.refusal(409, 'resolved'), ONCALL_SENTENCES.resolvedAlready, client => client.snooze(CHECKOUT, '2030-01-01T09:00:00.000Z', signal())],
    [`POST /v1/alert-groups/${CHECKOUT}/escalate`, fixture.refusal(409, 'stale'), ONCALL_SENTENCES.escalationMoved, client => client.escalate(CHECKOUT, 1, 'v1', signal())],
  ];
  for (const [route, reply, sentence, run] of cases) {
    fixture.reply(route, reply);
    await assert.rejects(run(fixture.client), (error: Error & { outcomeUnknown?: boolean }) => {
      assert.equal(error.message, sentence, route); assert.ok(!leaks(error), route); assert.ok(!error.outcomeUnknown, route); return true;
    });
    fixture.reply(route, undefined);
  }
});

test('a write without an answer is outcome unknown and is never sent twice', async () => {
  const fixture = oncallFixture(), route = `POST /v1/alert-groups/${CHECKOUT}/resolve`;
  for (const reply of ['network', { status: 502, body: { message: 'bad gateway' } }, { status: 200, body: { unexpected: true } }] as const) {
    fixture.reply(route, reply);
    const before = fixture.calls.length;
    await assert.rejects(fixture.client.resolve(CHECKOUT, signal()), (error: Error & { outcomeUnknown?: boolean; code?: string }) => error.outcomeUnknown === true && error.message === ONCALL_SENTENCES.outcomeUnknown);
    assert.equal(fixture.calls.length - before, 1);
  }
  fixture.reply(route, 'hang');
  await assert.rejects(fixture.client.resolve(CHECKOUT, AbortSignal.timeout(50)), (error: Error & { outcomeUnknown?: boolean }) => error.outcomeUnknown === true);
  fixture.reply(route, undefined);
  const resolved = await fixture.client.resolve(CHECKOUT, signal());
  assert.equal(resolved.state, 'RESOLVED');
  assert.deepEqual(fixture.calls.filter(call => call.method === 'POST').map(call => call.body), [undefined, undefined, undefined, undefined, undefined]);
});

test('a 429 gives a retry time to the account budget; an answer above 1 MiB is refused', async () => {
  let now = 1_000_000; resetRequestBudgets({ now: () => now, sleep: async ms => { now += ms; } });
  const fixture = oncallFixture(), budget = requestBudget('checkly-oncall', ACME), transport = oncallTransport(ONCALL_KEY, ACME, fixture.fetch, budget);
  fixture.reply('GET /v1/on-call/me', { status: 429, body: { message: 'slow down' }, headers: { 'retry-after': '30' } });
  await assert.rejects(transport.read('/v1/on-call/me', signal()), (error: Error & { retryAt?: number }) => error.message === ONCALL_SENTENCES.rateLimited && error.retryAt! > Date.now());
  assert.match(budgetLine(budget.status()), /^Checkly(?! On-call)/);
  fixture.reply('GET /v1/on-call/me', { status: 200, body: { asOf: 'x', onCall: false, currentAssignments: [], padding: 'x'.repeat(ONCALL_BODY_LIMIT) } });
  await assert.rejects(oncallTransport(ONCALL_KEY, ACME, fixture.fetch).read('/v1/on-call/me', signal()), /too large/);
  resetRequestBudgets();
});

test('connecting lists the accounts the key may use by name and never returns the key', async () => {
  const fixture = oncallFixture(), adapter = oncallConnection(async () => ONCALL_KEY, key => oncallTransport(key, undefined, fixture.fetch), credentialStore('darwin'));
  const accounts = await adapter.accounts(signal());
  assert.deepEqual(accounts.map(account => [account.id, account.label]), [[ACME, 'Acme']]);
  assert.equal(adapter.name, 'Checkly'); assert.match(adapter.setupSteps![2].text, /^Click Connect Checkly and choose the account\./); assert.ok(!leaks(accounts)); assert.ok(!leaks(adapter.setupSteps)); assert.ok(!adapter.setupHint.includes(ONCALL_KEY));
  assert.match(adapter.setupHint, /dev\.agentcraftingtable\.checkly-oncall/);
  const [create] = adapter.setupSteps!;
  assert.equal(create.link?.url, 'https://app.checklyhq.com/settings/user/api-keys'); assert.ok(create.text.includes(create.link!.text));
  assert.equal(fixture.calls[0].account, undefined);
});

test('the history read asks for the title since a time and keeps only groups of exactly that title, at most 300', async () => {
  const now = Date.parse('2026-12-15T12:00:00Z'), fixture = oncallFixture(now), from = new Date(now - 30 * 86_400_000).toISOString();
  fixture.data.history.push({ ...fixture.data.history[0], id: '33000000-0000-4000-8000-0000000000ff', title: 'Checkout API latency above 2 s (EU)' });
  const groups = await fixture.client.alertHistory('Checkout API latency above 2 s', from, signal());
  assert.deepEqual(groups.map(group => group.title).every(title => title === 'Checkout API latency above 2 s'), true);
  assert.equal(groups.length, 6, 'the open group and the five resolved ones of the last 30 days');
  assert.match(fixture.calls.at(-1)!.path, /^\/v1\/alert-groups\?search=Checkout\+API\+latency\+above\+2\+s&from=2026-11-15T12%3A00%3A00\.000Z&limit=100$/);
  fixture.data.history.push(...Array.from({ length: 400 }, (_, index) => ({ ...fixture.data.history[0], id: `34000000-0000-4000-8000-${String(index).padStart(12, '0')}` })));
  fixture.calls.length = 0;
  assert.equal((await fixture.client.alertHistory('Checkout API latency above 2 s', from, signal())).length, 299, 'three pages of 100, less the one of another title');
  assert.equal(fixture.calls.length, 3, 'three pages at most');
  assert.deepEqual(await fixture.client.alertHistory('  ', from, signal()), []);
});

test('declaring an incident is one POST with exactly a trimmed name and a known severity, answered with the incident', async () => {
  for (const body of [{ name: 'Checkout down', severity: 'MAJOR' }, { name: 'x'.repeat(255), severity: 'MINOR' }, { name: 'Ä', severity: 'CRITICAL' }, { name: 'Disk', severity: 'MEDIUM' }])
    assert.deepEqual(allowedRequest('POST', '/v1/response-incidents', body), { account: true, write: 'declare' }, JSON.stringify(body));
  for (const body of [undefined, {}, { name: 'Checkout down' }, { name: 'Checkout down', severity: 'major' }, { name: 'Checkout down', severity: 'SEV1' }, { name: ' Checkout', severity: 'MAJOR' }, { name: 'Checkout ', severity: 'MAJOR' },
    { name: '', severity: 'MAJOR' }, { name: 'x'.repeat(256), severity: 'MAJOR' }, { name: 'a\nb', severity: 'MAJOR' }, { name: 'a\u007fb', severity: 'MAJOR' }, { name: 1, severity: 'MAJOR' }, { name: 'Checkout down', severity: 'MAJOR', lead: 'me' }])
    assert.equal(allowedRequest('POST', '/v1/response-incidents', body), undefined, JSON.stringify(body));
  assert.equal(allowedRequest('POST', '/v1/response-incidents?notify=1', { name: 'Checkout down', severity: 'MAJOR' }), undefined);
  assert.equal(allowedRequest('POST', `/v1/response-incidents/${INCIDENT}`, { name: 'Checkout down', severity: 'MAJOR' }), undefined);

  const fixture = oncallFixture();
  const incident = await fixture.client.declareIncident('Checkout down', 'MAJOR', signal());
  assert.equal(incident.name, 'Checkout down'); assert.equal(incident.severity, 'MAJOR'); assert.equal(incident.lead?.id, MIRA);
  assert.deepEqual(fixture.calls.map(call => [call.method, call.path, call.body]), [['POST', '/v1/response-incidents', { name: 'Checkout down', severity: 'MAJOR' }]]);
  assert.equal(fixture.data.incidents.length, 2, 'the incident is in the list afterwards');

  fixture.reply('POST /v1/response-incidents', fixture.refusal(403, 'Forbidden'));
  await assert.rejects(fixture.client.declareIncident('Checkout down', 'MAJOR', signal()), (error: Error) => error.message === ONCALL_SENTENCES.declareForbidden && /response-incidents:create/.test(error.message));
  for (const reply of ['network', { status: 502, body: { message: 'Bad gateway' } }, { status: 201, body: { id: 'not an incident' } }] as const) {
    fixture.reply('POST /v1/response-incidents', reply as never);
    const before = fixture.calls.length;
    await assert.rejects(fixture.client.declareIncident('Checkout down', 'MAJOR', signal()), (error: Error & { outcomeUnknown?: boolean }) => error.outcomeUnknown === true && error.message === 'Checkly did not confirm the incident. Look at the incidents before you declare it again.');
    assert.equal(fixture.calls.length - before, 1, 'never sent twice');
  }
});

test('the setup step names both permissions a key needs', () => {
  const adapter = oncallConnection(async () => ONCALL_KEY, key => oncallTransport(key, undefined, oncallFixture().fetch), credentialStore('darwin'));
  assert.match(adapter.setupSteps![0].text, /alerts:respond/); assert.match(adapter.setupSteps![0].text, /response-incidents:create/);
});
