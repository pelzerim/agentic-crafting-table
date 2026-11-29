import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from './client.ts';
import { startSupervisor } from './supervisor.ts';
import type { MachineActivity } from './protocol.ts';

async function until(fn: () => Promise<boolean>) {
  const deadline = Date.now() + 10_000;
  while (!(await fn())) { if (Date.now() > deadline) throw new Error('Timed out'); await new Promise(done => setTimeout(done, 25)); }
}

test('a supervisor answers its activity: the last input or output, a running goal, an attached client, and a notice that the machine stops', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-machine-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const startedAt = Date.now();
  let supervisor = await startSupervisor(directory);
  let client = await connectSupervisor(directory), viewer = await connectSupervisor(directory);
  t.after(async () => { client.close(); viewer.close(); await supervisor.close(); });
  const first = await client.call<MachineActivity>('machine.activity');
  assert.ok(Date.parse(first.lastActivityAt) >= startedAt - 1000, 'a supervisor that just started counts as active');
  assert.deepEqual({ goalRunning: first.goalRunning, clientsAttached: first.clientsAttached, stopping: first.stopping }, { goalRunning: false, clientsAttached: false, stopping: undefined });
  await client.call('sessions.launch', { sessionId: 'reader', requestId: 'reader', nodeId: 'n', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'read line; echo "got $line"; sleep 5'], cwd: directory, cols: 80, rows: 24 });
  await viewer.call('sessions.attach', { sessionId: 'reader' });
  assert.equal((await client.call<MachineActivity>('machine.activity')).clientsAttached, true);
  const before = (await client.call<MachineActivity>('machine.activity')).lastActivityAt;
  await new Promise(done => setTimeout(done, 20));
  await client.call('sessions.input', { sessionId: 'reader', data: 'x\r' });
  await until(async () => (await client.call<MachineActivity>('machine.activity')).lastActivityAt > before);
  await viewer.call('sessions.detach', { sessionId: 'reader' });
  assert.equal((await client.call<MachineActivity>('machine.activity')).clientsAttached, false);
  await client.call('machine.stopping', { stopsAt: '2026-11-25T08:02:00Z', action: 'stop' });
  await assert.rejects(client.call('machine.stopping', { stopsAt: 'soon', action: 'stop' }));
  assert.deepEqual((await client.call<MachineActivity>('machine.activity')).stopping?.stopsAt, '2026-11-25T08:02:00Z');
  client.close(); viewer.close(); await supervisor.close();
  supervisor = await startSupervisor(directory); client = await connectSupervisor(directory); viewer = await connectSupervisor(directory);
  assert.equal((await client.call<MachineActivity>('machine.activity')).stopping?.action, 'stop', 'the notice is journaled');
});

test('output that differs only in its numbers, such as a clock redrawn, is not activity', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-machine-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  await client.call('sessions.launch', { sessionId: 'clock', requestId: 'clock', nodeId: 'n', workspaceId: 'w', executable: '/bin/sh',
    args: ['-c', 'i=0; while [ $i -lt 15 ]; do i=$((i+1)); printf "time %s\\n" "$i"; sleep 0.1; done; sleep 5'], cwd: directory, cols: 80, rows: 24, watchActivity: true });
  await new Promise(done => setTimeout(done, 400));
  const first = (await client.call<MachineActivity>('machine.activity')).lastActivityAt;
  await new Promise(done => setTimeout(done, 800));
  assert.equal((await client.call<MachineActivity>('machine.activity')).lastActivityAt, first);
});

test('only a launch that asks for it has its output read as activity: a box agent\'s does, others do not', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-machine-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  const before = (await client.call<MachineActivity>('machine.activity')).lastActivityAt;
  await new Promise(done => setTimeout(done, 20));
  await client.call('sessions.launch', { sessionId: 'plain', requestId: 'plain', nodeId: 'n', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'echo one; echo two; sleep 5'], cwd: directory, cols: 80, rows: 24 });
  await new Promise(done => setTimeout(done, 400));
  assert.equal((await client.call<MachineActivity>('machine.activity')).lastActivityAt, before);
  await client.call('sessions.launch', { sessionId: 'watched', requestId: 'watched', nodeId: 'm', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'echo three; sleep 5'], cwd: directory, cols: 80, rows: 24, watchActivity: true });
  await until(async () => (await client.call<MachineActivity>('machine.activity')).lastActivityAt > before);
});

test('a request a schema refuses comes back as a plain sentence, never the schema\'s raw issue list, as a terminal too small to resize shows', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-plain-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  const refused = await client.call('sessions.resize', { sessionId: 'any', cols: 80, rows: 1 }).then(() => undefined, (error: Error) => error.message);
  assert.equal(refused, 'The request was refused: rows must be at least 2.');
});
