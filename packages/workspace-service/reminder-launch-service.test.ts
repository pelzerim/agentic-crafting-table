import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from './server.ts';
import { connectWorkspace } from './client.ts';
import { prepareWorkspace } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import type { LaunchRequest, SessionSnapshot } from '../session-runtime/protocol.ts';
import type { Reminder, RemindersSnapshot } from '../core/reminders.ts';

// 7 October 2026 is a Wednesday; times are machine-local (MAP-REMINDERS-AGENT).
const at = (hours: number, minutes = 0) => new Date(2026, 9, 7, hours, minutes).getTime();
async function until(check: () => boolean | Promise<boolean>) {
  const end = Date.now() + 5000;
  while (!(await check())) { if (Date.now() > end) throw new Error('timed out'); await new Promise(resolve => setTimeout(resolve, 20)); }
}

test('a reminder run goes through the start form path of the real service: placed, checked and started, and recorded', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'act-reminder-launch-')));
  const runtimeDirectory = join(directory, 'runtime'), paths = prepareWorkspace(runtimeDirectory);
  const launched: LaunchRequest[] = [];
  // Real local IPC, simulated supervisor replies: no agent process starts here.
  const runtime = await serveLocal(paths.socket, paths.secret, (method, input) => {
    if (method === 'hello') return { protocol: 1, service: 'sessions' };
    if (method === 'diagnostics.configure') return {};
    if (method === 'sessions.list') return [];
    const launch = input as LaunchRequest;
    if (method === 'sessions.launch') launched.push(launch);
    const prior = launched.find(entry => entry.sessionId === (launch.sessionId ?? (input as { sessionId: string }).sessionId)) ?? launched[0];
    return { session: { ...prior, native: undefined, id: prior.sessionId, state: 'running', createdAt: '', updatedAt: '' }, chunks: [], firstSequence: 1, lastSequence: 0, truncated: false } satisfies SessionSnapshot;
  });
  const clock = { now: at(8) }, ticks: (() => void)[] = [];
  const service = await startWorkspaceService(directory, undefined, { directory: runtimeDirectory, executable: process.execPath, entrypoint: 'unused', electronRuntime: false },
    { assignments: [], reviews: {}, workflows: {}, reminderClock: { now: () => clock.now, schedule: tick => { ticks.push(tick); return () => {}; } } });
  const client = await connectWorkspace(directory);
  try {
    await service.control.dispatch({ commandId: 'seed', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [
      { type: 'project.create', id: 'p', title: 'Notes', position: { x: 0, y: 0 }, workingDirectory: directory }] });
    const action = { kind: 'agent', provider: 'claude', model: 'opus', cwd: directory, prompt: 'Prepare my standup notes.', projectId: 'p', catchUpHours: 2 } as const;
    const standup: Reminder = { id: 'standup', label: 'Standup prep', enabled: true, rules: [{ days: ['wed'], time: '08:30' }], action };
    const broken: Reminder = { id: 'broken', label: 'Broken', enabled: true, rules: [{ days: ['wed'], time: '08:30' }], action: { ...action, provider: 'nope' } };
    await client.call('reminders.save', { list: [standup, broken] });
    const runs = async () => (await client.call<RemindersSnapshot>('reminders.save', { list: [standup, broken] })).runs ?? [];

    clock.now = at(8, 30); ticks[0]();
    await until(async () => (await runs()).length === 2);
    const [started] = (await runs()).filter(run => run.reminderId === 'standup'), [failed] = (await runs()).filter(run => run.reminderId === 'broken');
    assert.equal(started.outcome, 'started');
    assert.equal(failed.outcome, 'failed');
    assert.equal(failed.detail, 'Unsupported agent provider', 'the start path refuses an agent ACT does not offer, and the run records why');
    assert.equal(launched.length, 1);
    assert.equal(launched[0].cwd, directory);
    assert.equal(launched[0].nodeId, started.nodeId);
    const node = (await service.control.read()).nodes.find(entry => entry.id === started.nodeId)!;
    assert.equal(node.projectId, 'p');
    assert.equal(node.title, 'Standup prep');
  } finally { client.close(); await service.close(); await runtime.close(); await rm(directory, { recursive: true, force: true }); }
});
