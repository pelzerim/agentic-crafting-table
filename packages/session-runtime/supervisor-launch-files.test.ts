import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from './client.ts';
import { startSupervisor } from './supervisor.ts';
import { followedConversation } from './agent-hook-event.ts';
import type { SessionRecord } from './protocol.ts';

test('BOX-RUNTIME-02: a launch brings its files, written in its own launch folder on the supervisor\'s machine before the process starts', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-files-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  const folder = join(directory, 'agent-launches', 'session-files');
  const launched = await client.call<{ session: SessionRecord }>('sessions.launch', { sessionId: 'session-files', requestId: 'session-files', nodeId: 'n', workspaceId: 'w',
    executable: '/bin/sh', args: ['-c', `cat ${join(folder, 'plugin/hooks/hooks.json')}`], cwd: directory, cols: 80, rows: 24,
    files: { 'plugin/hooks/hooks.json': '{"hooks":{}}', 'plugin/.claude-plugin/plugin.json': '{"name":"p"}' } });
  assert.notEqual(launched.session.state, 'failed', String(launched.session.error));
  assert.equal(readFileSync(join(folder, 'plugin/hooks/hooks.json'), 'utf8'), '{"hooks":{}}');
  assert.equal(statSync(join(folder, 'plugin/hooks/hooks.json')).mode & 0o777, 0o600);
  assert.equal(statSync(join(folder, 'plugin/hooks')).mode & 0o777, 0o700);
  for (const name of ['../escape.json', '/etc/escape', 'plugin/../../escape', '']) {
    await assert.rejects(client.call('sessions.launch', { sessionId: `bad-${name.length}`, requestId: `bad-${name.length}`, nodeId: 'n', workspaceId: 'w', executable: '/bin/true', args: [], cwd: directory, cols: 80, rows: 24, files: { [name]: 'x' } }), `refused: ${name}`);
  }
});

test('a conversation switch followed on another machine is written in that supervisor\'s launch folder, where its hooks read it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-follow-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  const next = '0b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a';
  await client.call('conversations.follow', { sessionId: 'session-follow', nativeSessionId: next });
  assert.equal(followedConversation(directory, 'session-follow'), next);
  await assert.rejects(client.call('conversations.follow', { sessionId: '../outside', nativeSessionId: next }));
});

test('launch files and a followed conversation are never written through a linked folder', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-links-')), outside = await mkdtemp(join(tmpdir(), 'craft-supervisor-outside-'));
  t.after(async () => { await rm(directory, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); });
  const supervisor = await startSupervisor(directory), client = await connectSupervisor(directory);
  t.after(async () => { client.close(); await supervisor.close(); });
  const { mkdirSync, symlinkSync, readdirSync } = await import('node:fs');
  mkdirSync(join(directory, 'agent-launches'), { recursive: true });
  symlinkSync(outside, join(directory, 'agent-launches', 'linked-session'));
  await assert.rejects(client.call('sessions.launch', { sessionId: 'linked-session', requestId: 'linked-session', nodeId: 'n', workspaceId: 'w', executable: '/bin/true', args: [], cwd: directory, cols: 80, rows: 24, files: { 'plugin/hooks/hooks.json': '{}' } }).then(result => { if ((result as { session: SessionRecord }).session.state === 'failed') throw new Error((result as { session: SessionRecord }).session.error); }), /link/);
  mkdirSync(join(directory, 'agent-launches', 'inner-session'));
  symlinkSync(outside, join(directory, 'agent-launches', 'inner-session', 'plugin'));
  const inner = await client.call<{ session: SessionRecord }>('sessions.launch', { sessionId: 'inner-session', requestId: 'inner-session', nodeId: 'n', workspaceId: 'w', executable: '/bin/true', args: [], cwd: directory, cols: 80, rows: 24, files: { 'plugin/hooks/hooks.json': '{}' } });
  assert.equal(inner.session.state, 'failed'); assert.match(String(inner.session.error), /link/);
  await assert.rejects(client.call('conversations.follow', { sessionId: 'linked-session', nativeSessionId: '0b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a' }), /link/);
  assert.deepEqual(readdirSync(outside), [], 'nothing was written outside');
});
