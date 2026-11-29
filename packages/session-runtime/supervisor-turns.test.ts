import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from './client.ts';
import { startSupervisor } from './supervisor.ts';
import { nextTurn } from './goals.ts';
import type { SessionRecord, SessionSnapshot, SessionTurn } from './protocol.ts';

test('QUEUE-06: a turn record follows the signals the goal loop reads, counts each one, and a ready never overrides a turn at work', () => {
  const at = '2026-11-29T10:00:00.000Z';
  const working = nextTurn(undefined, 'working', [], at)!;
  assert.deepEqual(working, { signal: 'working', sequence: 1, at });
  assert.equal(nextTurn(working, 'ready', [], at), undefined, 'a SessionStart while the agent works is not a new turn');
  assert.equal(nextTurn(working, 'tool-used', [], at), undefined, 'a tool use says nothing about the turn');
  assert.deepEqual(nextTurn(working, 'turn-ended', [{ type: 'shell' }, { type: 'subagent', label: 'tests' }], at), { signal: 'turn-ended', sequence: 2, at, background: 2 });
  const ended = nextTurn(working, 'turn-ended', [], at)!;
  assert.deepEqual(ended, { signal: 'turn-ended', sequence: 2, at });
  assert.deepEqual(nextTurn(ended, 'ready', [], at), { signal: 'ready', sequence: 3, at });
  assert.deepEqual(nextTurn(ended, 'asking', [], at), { signal: 'asking', sequence: 3, at });
});

test('QUEUE-06: the supervisor keeps each session’s last turn signal on its record, from hooks and from goals.signal, and across its own restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-turns-'));
  let supervisor = await startSupervisor(directory);
  let client = await connectSupervisor(directory);
  const sessionId = '0c5f3a1e-8f6b-4a8a-9d1e-2b3c4d5e6f70';
  try {
    await client.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'node-1', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 30'], cwd: directory, cols: 80, rows: 24 });
    const turn = async () => (await client.call<SessionSnapshot>('sessions.read', { sessionId, after: Number.MAX_SAFE_INTEGER })).session.turn;
    assert.equal(await turn(), undefined);
    await client.call('hooks.report', { sessionId, event: { event: 'UserPromptSubmit' } });
    assert.equal((await turn())?.signal, 'working');
    await client.call('hooks.report', { sessionId, event: { event: 'Stop', backgroundTasks: [{ id: 'job-1', type: 'shell', status: 'running' }] } });
    assert.deepEqual({ ...await turn(), at: undefined }, { signal: 'turn-ended', sequence: 2, background: 1, at: undefined });
    await client.call('goals.signal', { sessionId, signal: 'asking' });
    assert.equal((await turn())?.signal, 'asking');
    await client.call('hooks.report', { sessionId, event: { event: 'Stop' } });
    const ended = await turn();
    assert.deepEqual({ signal: ended?.signal, sequence: ended?.sequence, background: ended?.background }, { signal: 'turn-ended', sequence: 4, background: undefined });
    const listed = (await client.call<SessionRecord[]>('sessions.list')).find(session => session.id === sessionId);
    assert.deepEqual(listed?.turn, ended, 'the session list carries it too');
    client.close(); await supervisor.close();
    supervisor = await startSupervisor(directory); client = await connectSupervisor(directory);
    assert.deepEqual((await client.call<SessionRecord[]>('sessions.list')).find(session => session.id === sessionId)?.turn, ended, 'kept in the journal');
  } finally { client.close(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});

test('QUEUE-06: the session record says when the person last typed in its terminal; input the table sends is never the person’s', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-typed-'));
  const supervisor = await startSupervisor(directory);
  const client = await connectSupervisor(directory);
  const sessionId = '1d6a4b2f-9a7c-4b9b-8e2f-3c4d5e6f7a81';
  try {
    await client.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'node-1', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 30'], cwd: directory, cols: 80, rows: 24 });
    const listed = async () => (await client.call<SessionRecord[]>('sessions.list')).find(session => session.id === sessionId);
    await client.call('sessions.input', { sessionId, data: 'from the table' });
    assert.equal((await listed())?.personInputAt, undefined);
    const before = Date.now();
    await client.call('sessions.input', { sessionId, data: 'h', source: 'user' });
    const typedAt = (await listed())?.personInputAt;
    assert.ok(typeof typedAt === 'number' && typedAt >= before && typedAt <= Date.now(), String(typedAt));
    assert.equal((await client.call<SessionSnapshot>('sessions.read', { sessionId, after: Number.MAX_SAFE_INTEGER })).session.personInputAt, typedAt);
  } finally { client.close(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});

test('QUEUE-06: a session start in the middle of a turn is no turn end: after asking or a turn end still running background work, ready changes nothing', () => {
  const at = '2026-11-29T10:00:00.000Z';
  const asking: SessionTurn = { signal: 'asking', sequence: 3, at };
  assert.equal(nextTurn(asking, 'ready', [], at), undefined, 'an auto-compact SessionStart while a question was answered');
  assert.equal(nextTurn({ signal: 'turn-ended', sequence: 3, at, background: 1 }, 'ready', [], at), undefined);
  for (const previous of [undefined, { signal: 'turn-ended', sequence: 3, at }, { signal: 'turn-failed', sequence: 3, at }, { signal: 'ready', sequence: 3, at }] as (SessionTurn | undefined)[])
    assert.equal(nextTurn(previous, 'ready', [], at)?.signal, 'ready', JSON.stringify(previous));
});

test('QUEUE-06: a goal that starts a session’s process again under the same id clears its turn record, so the new process’s start counts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-relaunch-'));
  const supervisor = await startSupervisor(directory, { goalFailureBackoffMs: [20] });
  const client = await connectSupervisor(directory);
  const sessionId = '2e7b5c3a-0b8d-4cac-9f3a-4d5e6f7a8b92';
  try {
    await client.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'node-1', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 0.5'], continueArgs: ['-c', 'sleep 30'], cwd: directory, cols: 80, rows: 24 });
    await client.call('hooks.report', { sessionId, event: { event: 'UserPromptSubmit' } });
    await client.call('goals.set', { sessionId, text: 'Keep going', check: { argv: ['/bin/false'], timeoutSeconds: 5 }, limits: { iterations: 5, hours: 1, repeats: 3 } });
    const read = async () => (await client.call<SessionSnapshot>('sessions.read', { sessionId, after: Number.MAX_SAFE_INTEGER })).session;
    assert.equal((await read()).turn?.signal, 'working');
    const deadline = Date.now() + 8000;
    while (!((await read()).state === 'running' && (await read()).pid && (await read()).turn === undefined) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal((await read()).turn, undefined, 'the new process starts without the old turn');
    await client.call('hooks.report', { sessionId, event: { event: 'SessionStart' } });
    assert.equal((await read()).turn?.signal, 'ready');
  } finally { client.close(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});
