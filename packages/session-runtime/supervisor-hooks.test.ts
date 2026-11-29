import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectSupervisor } from './client.ts';
import { startSupervisor } from './supervisor.ts';
import type { JournaledHook } from './journal.ts';

test('a supervisor journals reported hooks, tells subscribers, and answers a prompt hook with the reply held for it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-hooks-'));
  const supervisor = await startSupervisor(directory);
  const reader = await connectSupervisor(directory), reporter = await connectSupervisor(directory);
  try {
    await reader.call('hooks.subscribe');
    await reader.call('hooks.reply', { sessionId: 'session-a', reply: { sessionTitle: 'Named', context: { deliveryId: 'one' } } });
    const told = once(reader, 'notification');
    const started = await reporter.call('hooks.report', { sessionId: 'session-a', event: { event: 'SessionStart', processSessionId: 'session-a' } });
    assert.deepEqual(started, { sessionTitle: 'Named', context: { deliveryId: 'one' } });
    const [notification] = await told;
    assert.equal(notification.event, 'hook');
    assert.deepEqual(await reporter.call('hooks.report', { sessionId: 'session-a', event: { event: 'UserPromptSubmit' } }), {}, 'a reply is printed once');
    await reporter.call('hooks.report', { sessionId: 'session-a', event: { event: 'Stop' } });
    const { events } = await reader.call<{ events: JournaledHook[] }>('hooks.read', {});
    assert.deepEqual(events.map(entry => entry.event.event), ['SessionStart', 'UserPromptSubmit', 'Stop']);
    assert.equal((notification.data as { sequence: number }).sequence, events[0].sequence);
    await reader.call('hooks.acknowledge', { through: events[1].sequence });
    assert.deepEqual((await reader.call<{ events: JournaledHook[] }>('hooks.read', {})).events.map(entry => entry.event.event), ['Stop']);
    await assert.rejects(reporter.call('hooks.report', { sessionId: 'session-a', event: { event: 'Stop', lastMessage: 'x'.repeat(70_000) } }), /too large/);
  } finally { reader.close(); reporter.close(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a box turn end whose hooks report background work still running is not checked; the next turn end is, and a tool use is counted as work', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-supervisor-hook-goal-'));
  const supervisor = await startSupervisor(directory, { goalInstructionIntervalMs: 0 });
  const client = await connectSupervisor(directory), sessionId = '6c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a';
  try {
    await client.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'node-1', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 30'], cwd: directory, cols: 80, rows: 24 });
    await client.call('hooks.report', { sessionId, event: { event: 'UserPromptSubmit' } });
    await client.call('goals.set', { sessionId, text: 'Keep going', check: { argv: ['/bin/false'], timeoutSeconds: 5 }, limits: { iterations: 5, hours: 1, repeats: 3 } });
    const goal = () => client.call<{ iterations: number; lastCheck?: { at: string }; toolUsedSinceCheck?: boolean }>('goals.status', { sessionId });
    await client.call('hooks.report', { sessionId, event: { event: 'PreToolUse', toolName: 'Bash' } });
    assert.equal((await goal()).toolUsedSinceCheck, true);
    await client.call('hooks.report', { sessionId, event: { event: 'Stop', backgroundTasks: [{ id: 'job-1', type: 'shell', status: 'running' }] } });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal((await goal()).lastCheck, undefined, 'not checked while its background work runs');
    await client.call('hooks.report', { sessionId, event: { event: 'UserPromptSubmit' } });
    await client.call('hooks.report', { sessionId, event: { event: 'Stop', backgroundTasks: [{ id: 'job-1', type: 'shell', status: 'completed' }] } });
    const deadline = Date.now() + 5000;
    while (!(await goal()).lastCheck && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok((await goal()).lastCheck, 'checked at the turn end with nothing left running');
  } finally { client.close(); await supervisor.close(); await rm(directory, { recursive: true, force: true }); }
});
