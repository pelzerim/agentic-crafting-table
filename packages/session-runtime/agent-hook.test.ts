import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { serveLocal } from '../workspace-service/local-rpc.ts';
import { prepareWorkspace } from '../workspace-service/paths.ts';
import { SUPERVISOR_PROTOCOL } from './protocol.ts';

test('a hook gives up by itself when it never gets an answer, so no process stays behind', { timeout: 8_000 }, async t => {
  const hook = spawn(process.execPath, [join(import.meta.dirname, 'agent-hook.ts'), 'directory', 'node', 'session', 'launch'], { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => hook.kill('SIGKILL'));
  const [code] = await once(hook, 'exit');
  assert.equal(code, 0);
});

test('with --supervisor a hook reports to the supervisor of its machine and prints the reply held there', { timeout: 8_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-hook-supervisor-')), paths = prepareWorkspace(directory);
  const reports: unknown[] = [];
  const server = await serveLocal(paths.socket, paths.secret, (method, input) => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method !== 'hooks.report') throw new Error('Unexpected fixture request');
    reports.push(input);
    return { sessionTitle: 'Named on the table' };
  });
  t.after(async () => { await server.close(); await rm(directory, { recursive: true, force: true }); });
  const native = randomUUID(), process_ = randomUUID();
  const hook = spawn(process.execPath, [join(import.meta.dirname, 'agent-hook.ts'), '--supervisor', directory, 'node-1', process_, native], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => hook.kill('SIGKILL'));
  let stdout = ''; hook.stdout.on('data', data => { stdout += data; });
  hook.stdin.end(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: native }));
  const [code] = await once(hook, 'exit');
  assert.equal(code, 0);
  assert.equal(reports.length, 1);
  const report = reports[0] as { sessionId: string; event: Record<string, unknown> };
  assert.equal(report.sessionId, process_);
  assert.deepEqual([report.event.event, report.event.nodeId, report.event.processSessionId, report.event.nativeSessionId], ['UserPromptSubmit', 'node-1', process_, native]);
  assert.equal(typeof report.event.observedAt, 'number');
  assert.deepEqual(JSON.parse(stdout), { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: 'Named on the table' } });
});

test('a local hook tells the supervisor of its machine when the turn ends, beside reporting to the workspace service', { timeout: 8_000 }, async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'craft-hook-workspace-')), supervisorDirectory = await mkdtemp(join(tmpdir(), 'craft-hook-turns-'));
  const paths = prepareWorkspace(supervisorDirectory), signals: unknown[] = [];
  const server = await serveLocal(paths.socket, paths.secret, (method, input) => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method !== 'goals.signal') throw new Error('Unexpected fixture request');
    signals.push(input); return {};
  });
  t.after(async () => { await server.close(); await rm(workspace, { recursive: true, force: true }); await rm(supervisorDirectory, { recursive: true, force: true }); });
  const native = randomUUID(), process_ = randomUUID();
  const run = async (event: Record<string, unknown>) => {
    const hook = spawn(process.execPath, [join(import.meta.dirname, 'agent-hook.ts'), workspace, 'node-1', process_, native, supervisorDirectory], { stdio: ['pipe', 'ignore', 'ignore'] });
    t.after(() => hook.kill('SIGKILL'));
    hook.stdin.end(JSON.stringify({ session_id: native, ...event }));
    const [code] = await once(hook, 'exit');
    assert.equal(code, 0);
  };
  await run({ hook_event_name: 'Stop' });
  await run({ hook_event_name: 'PreToolUse', tool_name: 'Bash' });
  await run({ hook_event_name: 'Notification', notification_type: 'permission_prompt' });
  await run({ hook_event_name: 'Stop', background_tasks: [{ id: 'job-1', type: 'shell', status: 'running' }, { id: 'mate', type: 'teammate', status: 'running' }] });
  assert.deepEqual(signals, [{ sessionId: process_, signal: 'turn-ended', conversationId: native }, { sessionId: process_, signal: 'tool-used', conversationId: native }, { sessionId: process_, signal: 'asking', conversationId: native },
    { sessionId: process_, signal: 'turn-ended', conversationId: native, background: [{ type: 'shell' }] }]);
});
