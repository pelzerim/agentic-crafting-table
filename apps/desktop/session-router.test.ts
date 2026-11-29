import test from 'node:test';
import assert from 'node:assert/strict';
import { windowSessionRouter } from './session-router.ts';
import type { SupervisorConnection } from '../../packages/session-runtime/client.ts';

/** Stands in for one supervisor connection, recording the calls it gets. */
function connection(name: string, calls: string[]) {
  return { call: async (method: string, input?: { sessionId?: string }) => { calls.push(`${name}:${method}:${input?.sessionId ?? ''}`); return name; },
    onNotification: () => () => {}, onConnect: () => () => {}, close: () => {} } as unknown as SupervisorConnection;
}

test('the window sends a session\'s terminal calls to the supervisor the workspace service says it runs on', async () => {
  const calls: string[] = [], lookups: string[] = [], connected: string[] = [];
  const router = windowSessionRouter(connection('local', calls), async sessionId => {
    lookups.push(sessionId);
    return sessionId === 'remote' ? { supervisorId: 'box-1', address: { socket: '/tmp/box.sock', token: 'a'.repeat(64) } } : { supervisorId: 'local' };
  }, address => { connected.push(address.socket); return connection('box', calls); });
  assert.equal(await router.call('sessions.input', { sessionId: 'remote', data: 'x' }), 'box');
  assert.equal(await router.call('sessions.input', { sessionId: 'remote', data: 'y' }), 'box');
  assert.equal(await router.call('sessions.input', { sessionId: 'here', data: 'x' }), 'local');
  assert.deepEqual(lookups, ['remote', 'here'], 'each session is looked up once');
  assert.deepEqual(connected, ['/tmp/box.sock'], 'one connection per supervisor');
});

test('when the workspace service cannot say, a session is local as before', async () => {
  const calls: string[] = [];
  const router = windowSessionRouter(connection('local', calls), async () => { throw new Error('Workspace service unavailable'); }, () => { throw new Error('No remote connection expected'); });
  assert.equal(await router.call('sessions.resize', { sessionId: 'here', cols: 80, rows: 24 }), 'local');
});

test('a session the workspace service could not answer for is asked about again once a short hold has passed', async () => {
  const calls: string[] = []; let available = false; const clock = { now: 0 };
  const router = windowSessionRouter(connection('local', calls), async () => {
    if (!available) throw new Error('Workspace service unavailable');
    return { supervisorId: 'box-1', address: { socket: '/tmp/box.sock', token: 'a'.repeat(64) } };
  }, () => connection('box', calls), { now: () => clock.now });
  assert.equal(await router.call('sessions.read', { sessionId: 'remote' }), 'local');
  available = true;
  assert.equal(await router.call('sessions.read', { sessionId: 'remote' }), 'local', 'within the hold the service is not asked');
  clock.now += 60_000;
  assert.equal(await router.call('sessions.read', { sessionId: 'remote' }), 'box');
});

test('a session the local supervisor holds is local without asking the workspace service, and stays bound', async () => {
  const calls: string[] = []; let lookups = 0;
  const local = { call: async (method: string, input?: { sessionId?: string }) => { calls.push(`local:${method}:${input?.sessionId ?? ''}`); return method === 'sessions.list' ? [{ id: 'here' }] : 'local'; },
    onNotification: () => () => {}, onConnect: () => () => {}, close: () => {} } as unknown as SupervisorConnection;
  const router = windowSessionRouter(local, async () => { lookups++; return { supervisorId: 'box-1' }; }, () => connection('box', calls));
  assert.equal(await router.call('sessions.input', { sessionId: 'here', data: 'x' }), 'local');
  assert.equal(await router.call('sessions.input', { sessionId: 'here', data: 'y' }), 'local');
  assert.equal(lookups, 0);
  assert.equal(calls.filter(call => call === 'local:sessions.list:').length, 1, 'read once, then bound');
});

test('while the workspace service does not answer, later calls do not wait for it again', async () => {
  const calls: string[] = []; let lookups = 0;
  const router = windowSessionRouter(connection('local', calls), () => { lookups++; return new Promise(() => {}); }, () => connection('box', calls), { lookupMs: 40 });
  assert.equal(await router.call('sessions.input', { sessionId: 'a', data: 'x' }), 'local');
  const started = Date.now();
  assert.equal(await router.call('sessions.input', { sessionId: 'b', data: 'x' }), 'local');
  assert.ok(Date.now() - started < 30, 'no second wait');
  assert.equal(lookups, 1);
});

test('a session on a supervisor without a connection fails and is asked about again, never cached', async () => {
  const calls: string[] = []; let address: { socket: string; token: string } | undefined; let lookups = 0;
  const router = windowSessionRouter(connection('local', calls), async () => { lookups++; return { supervisorId: 'box-1', ...(address ? { address } : {}) }; }, () => connection('box', calls));
  await assert.rejects(router.call('sessions.input', { sessionId: 'remote', data: 'x' }), (error: Error & { code?: string }) => error.code === 'SUPERVISOR_NOT_CONNECTED');
  address = { socket: '/tmp/box.sock', token: 'a'.repeat(64) };
  assert.equal(await router.call('sessions.input', { sessionId: 'remote', data: 'x' }), 'box');
  router.remove('box-1');
  await assert.rejects(router.call('sessions.input', { sessionId: 'remote', data: 'y' }), (error: Error & { code?: string }) => error.code === 'SUPERVISOR_NOT_CONNECTED');
  assert.equal(await router.call('sessions.input', { sessionId: 'remote', data: 'z' }), 'box', 'a lost connection makes the next call ask again');
  assert.equal(lookups, 3);
  assert.deepEqual(calls.filter(call => call.startsWith('local') && !call.startsWith('local:sessions.list')), [], 'nothing went to the local supervisor');
});

test('while another supervisor is known, a failed lookup fails the call instead of sending it to the local supervisor', async () => {
  const calls: string[] = []; let available = true;
  const router = windowSessionRouter(connection('local', calls), async sessionId => {
    if (!available) throw new Error('Workspace service unavailable');
    return sessionId === 'remote' ? { supervisorId: 'box-1', address: { socket: '/tmp/box.sock', token: 'a'.repeat(64) } } : { supervisorId: 'local' };
  }, () => connection('box', calls));
  await router.call('sessions.read', { sessionId: 'remote' });
  available = false;
  await assert.rejects(router.call('sessions.input', { sessionId: 'unknown', data: 'x' }), (error: Error & { code?: string }) => error.code === 'SUPERVISOR_LOOKUP_FAILED');
  assert.deepEqual(calls.filter(call => call.startsWith('local') && !call.startsWith('local:sessions.list')), []);
});

test('calls for one session made while its lookup runs share it and keep their order', async () => {
  const calls: string[] = []; let lookups = 0, answer!: (value: { supervisorId: string; address: { socket: string; token: string } }) => void;
  const router = windowSessionRouter(connection('local', calls), () => { lookups++; return new Promise(resolve => { answer = resolve; }); }, () => ({
    call: async (method: string, input: { data?: string }) => { calls.push(`box:${input.data}`); return 'box'; }, onNotification: () => () => {}, onConnect: () => () => {}, close: () => {},
  }) as unknown as SupervisorConnection);
  const typed = ['a', 'b', 'c'].map(data => router.call('sessions.input', { sessionId: 'remote', data }));
  while (!lookups) await new Promise(resolve => setImmediate(resolve));
  answer({ supervisorId: 'box-1', address: { socket: '/tmp/box.sock', token: 'a'.repeat(64) } });
  await Promise.all(typed);
  assert.equal(lookups, 1);
  assert.deepEqual(calls.filter(call => call.startsWith('box')), ['box:a', 'box:b', 'box:c']);
});
