import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SupervisorConnection } from './client.ts';
import { SUPERVISOR_PROTOCOL } from './protocol.ts';
import { LOCAL_SUPERVISOR, SupervisorRouter } from './supervisors.ts';
import { serveLocal } from '../workspace-service/local-rpc.ts';
import type { RpcPeer } from '../workspace-service/local-rpc.ts';
import { prepareWorkspace } from '../workspace-service/paths.ts';

/** A protocol stand-in that records each call it gets and owns the sessions named in `sessions`. */
async function fakeSupervisor(name: string, sessions: string[]) {
  const directory = await mkdtemp(join(tmpdir(), `craft-router-${name}-`)), paths = prepareWorkspace(directory);
  const calls: string[] = [], peers: RpcPeer[] = [];
  const server = await serveLocal(paths.socket, paths.secret, (method, input, peer) => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    const sessionId = (input as { sessionId?: string } | undefined)?.sessionId;
    calls.push(sessionId ? `${method}:${sessionId}` : method);
    if (method === 'sessions.list' || method === 'sessions.managed') return sessions.map(id => ({ id, nodeId: `node-${id}`, state: 'running' }));
    if (method === 'sessions.attach') peers.push(peer);
    return { supervisor: name, sessionId };
  });
  return { calls, address: { socket: paths.socket, token: paths.secret }, notify: (data: unknown) => { for (const peer of peers) peer.notify('session', data); },
    async close() { await server.close(); await rm(directory, { recursive: true, force: true }); } };
}

test('session calls go to the supervisor the session belongs to; lists hold every supervisor\'s sessions', async () => {
  const local = await fakeSupervisor('local', ['here']), box = await fakeSupervisor('box', ['there']);
  const router = new SupervisorRouter(new SupervisorConnection(local.address));
  try {
    router.add('box-1', new SupervisorConnection(box.address));
    router.bind('launched-there', 'box-1');
    assert.deepEqual(await router.call('sessions.input', { sessionId: 'launched-there', data: 'x' }), { supervisor: 'box', sessionId: 'launched-there' });
    assert.deepEqual(await router.call('sessions.input', { sessionId: 'unknown', data: 'x' }), { supervisor: 'local', sessionId: 'unknown' }, 'a session nobody bound is local');
    const listed = await router.call<{ id: string }[]>('sessions.list');
    assert.deepEqual(listed.map(session => session.id), ['here', 'there']);
    assert.equal(await router.supervisorOf('there'), 'box-1', 'a listed session is bound to the supervisor that listed it');
    await router.call('sessions.resize', { sessionId: 'there', cols: 80, rows: 24 });
    await router.call('sessions.stop', { sessionId: 'here' });
    assert.deepEqual(box.calls, ['sessions.input:launched-there', 'sessions.list', 'sessions.resize:there']);
    assert.deepEqual(local.calls, ['sessions.input:unknown', 'sessions.list', 'sessions.stop:here']);
    await router.call('diagnostics.configure', {});
    assert.equal(local.calls.at(-1), 'diagnostics.configure', 'calls about no session go to the local supervisor');
  } finally { router.close(); await local.close(); await box.close(); }
});

test('a session whose supervisor is not registered fails instead of reaching another machine', async () => {
  const local = await fakeSupervisor('local', []);
  const router = new SupervisorRouter(new SupervisorConnection(local.address), sessionId => sessionId === 'saved-there' ? 'box-gone' : undefined);
  try {
    await assert.rejects(router.call('sessions.read', { sessionId: 'saved-there' }), (error: Error & { code?: string }) => error.code === 'SUPERVISOR_NOT_CONNECTED');
    assert.deepEqual(local.calls, []);
    assert.equal(router.supervisorIds().join(), LOCAL_SUPERVISOR);
  } finally { router.close(); await local.close(); }
});

test('a list does not fail when a remote supervisor is unreachable', async () => {
  const local = await fakeSupervisor('local', ['here']), box = await fakeSupervisor('box', ['there']);
  const router = new SupervisorRouter(new SupervisorConnection(local.address));
  try {
    router.add('box-1', new SupervisorConnection(box.address));
    await box.close();
    assert.deepEqual((await router.call<{ id: string }[]>('sessions.list')).map(session => session.id), ['here']);
  } finally { router.close(); await local.close(); }
});

test('events and reconnections of every supervisor reach the listeners, also of one added later', async () => {
  const local = await fakeSupervisor('local', []), box = await fakeSupervisor('box', []);
  const router = new SupervisorRouter(new SupervisorConnection(local.address));
  const events: unknown[] = []; let connections = 0;
  router.onNotification(notification => { events.push(notification.data); });
  router.onConnect(() => { connections++; });
  try {
    router.add('box-1', new SupervisorConnection(box.address)); router.bind('there', 'box-1');
    await router.call('sessions.attach', { sessionId: 'here' });
    await router.call('sessions.attach', { sessionId: 'there' });
    assert.equal(connections, 2);
    local.notify({ from: 'local' }); box.notify({ from: 'box' });
    const deadline = Date.now() + 2000;
    while (events.length < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(events.map(event => (event as { from: string }).from).sort(), ['box', 'local']);
    router.remove('box-1');
    assert.throws(() => router.remove(LOCAL_SUPERVISOR));
    assert.deepEqual(router.supervisorIds(), [LOCAL_SUPERVISOR]);
  } finally { router.close(); await local.close(); await box.close(); }
});

test('a session another supervisor lists is never moved off the supervisor it is bound to, and appears once', async () => {
  const local = await fakeSupervisor('local', ['shared']), box = await fakeSupervisor('box', ['shared', 'launched-here', 'on-other-box', 'there']);
  const other = await fakeSupervisor('other', ['on-other-box']);
  const router = new SupervisorRouter(new SupervisorConnection(local.address));
  try {
    router.add('box-1', new SupervisorConnection(box.address)); router.add('box-2', new SupervisorConnection(other.address));
    router.bind('launched-here', LOCAL_SUPERVISOR); router.bind('on-other-box', 'box-2');
    const listed = await router.call<{ id: string }[]>('sessions.list');
    assert.deepEqual(listed.map(session => session.id), ['shared', 'there', 'on-other-box']);
    assert.equal(await router.supervisorOf('launched-here'), LOCAL_SUPERVISOR);
    assert.equal(await router.supervisorOf('on-other-box'), 'box-2');
    assert.equal(await router.supervisorOf('there'), 'box-1');
  } finally { router.close(); await local.close(); await box.close(); await other.close(); }
});

test('a remote supervisor that never answers holds a session list back only briefly, and others are asked at the same time', async () => {
  const local = await fakeSupervisor('local', ['here']), box = await fakeSupervisor('box', ['there']);
  const directory = await mkdtemp(join(tmpdir(), 'craft-router-silent-')), paths = prepareWorkspace(directory);
  const silent = await serveLocal(paths.socket, paths.secret, method => method === 'hello' ? { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' } : new Promise(() => {}));
  const router = new SupervisorRouter(new SupervisorConnection(local.address), undefined, { remoteListMs: 200 });
  try {
    router.add('silent', new SupervisorConnection({ socket: paths.socket, token: paths.secret }));
    router.add('box-1', new SupervisorConnection(box.address));
    const started = Date.now();
    assert.deepEqual((await router.call<{ id: string }[]>('sessions.list')).map(session => session.id), ['here', 'there']);
    assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  } finally { router.close(); await local.close(); await box.close(); await silent.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a list holds the sessions of the supervisors that answer: an unreachable local one does not fail a box\'s, and alone it still fails', async () => {
  const box = await fakeSupervisor('box', ['there']);
  const missing = { socket: join(tmpdir(), 'craft-router-missing.sock'), token: 'a'.repeat(64) };
  const router = new SupervisorRouter(new SupervisorConnection(missing), undefined, { remoteListMs: 2000 });
  try {
    await assert.rejects(router.call('sessions.list'), 'with no other supervisor the local failure is the answer');
    router.add('box-1', new SupervisorConnection(box.address));
    assert.deepEqual((await router.call<{ id: string }[]>('sessions.list')).map(session => session.id), ['there']);
    assert.deepEqual((await router.call<{ id: string }[]>('sessions.managed', { view: 'active' })).map(session => session.id), ['there']);
  } finally { router.close(); await box.close(); }
});
