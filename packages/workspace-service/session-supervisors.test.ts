import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import { SessionCoordinator } from './sessions.ts';
import type { PreparedSession } from './sessions.ts';
import { prepareWorkspace, readWorkspaceSecret, workspacePaths } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';
import { connectSupervisor } from '../session-runtime/client.ts';
import { startSupervisor } from '../session-runtime/supervisor.ts';
import type { LaunchRequest, SessionSnapshot } from '../session-runtime/protocol.ts';

/** A protocol stand-in for one supervisor: it accepts launches and records every call by method and session. */
async function fakeSupervisor(directory: string) {
  const paths = prepareWorkspace(directory), calls: string[] = [], accepted = new Map<string, SessionSnapshot>();
  const server = await serveLocal(paths.socket, paths.secret, async (method, input) => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method === 'diagnostics.configure') return {};
    const sessionId = (input as { sessionId?: string } | undefined)?.sessionId;
    calls.push(sessionId ? `${method}:${sessionId}` : method);
    if (method === 'sessions.list') return [...accepted.values()].map(value => value.session);
    if (method === 'sessions.launch') {
      const launch = input as LaunchRequest;
      if (!accepted.has(launch.sessionId)) accepted.set(launch.sessionId, { session: { id: launch.sessionId, requestId: launch.requestId, nodeId: launch.nodeId, workspaceId: launch.workspaceId, cwd: launch.cwd, cols: 100, rows: 30, state: 'running', createdAt: '2026-11-25', updatedAt: '2026-11-25' }, chunks: [], firstSequence: 1, lastSequence: 0, truncated: false });
      return accepted.get(launch.sessionId);
    }
    if (method === 'sessions.read') return accepted.get(sessionId!);
    return {};
  });
  return { calls, address: { socket: paths.socket, token: paths.secret }, close: () => server.close() };
}

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'craft-session-supervisors-'));
  const local = await fakeSupervisor(join(directory, 'runtime')), box = await fakeSupervisor(join(directory, 'box'));
  let store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const coordinators: SessionCoordinator[] = [];
  const coordinator = () => {
    const value = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
    coordinators.push(value); return value;
  };
  const plan = (id: string, supervisorId?: string): PreparedSession => ({ requestId: id, nodeId: `node-${id}`, action: 'terminal.create', ...(supervisorId ? { supervisorId } : {}),
    launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'local:fixture', executable: '/bin/sh', args: [], cwd: directory, cols: 100, rows: 30 },
    commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'terminal.session', title: id, position: { x: 400 * coordinators.length, y: 0 }, data: { sessionId: id, workspaceId: 'local:fixture', shell: '/bin/sh', cwd: directory } }] });
  return { local, box, coordinator, plan, get store() { return store; }, get control() { return control; },
    reopen() { store.close(); store = new SqliteStore(join(directory, 'workspace.sqlite')); control = new WorkspaceControl(store); },
    async close() { for (const value of coordinators) await value.close(); await local.close(); await box.close(); store.close(); await rm(directory, { recursive: true, force: true }); } };
}

test('a session launched on another supervisor stays there for every later call, also after the workspace service restarts', async () => {
  const f = await fixture();
  try {
    const first = f.coordinator(); first.addSupervisor('box-1', f.box.address);
    await first.launchPrepared(f.plan('remote', 'box-1'));
    await first.launchPrepared(f.plan('here'));
    await first.runtime.call('sessions.input', { sessionId: 'remote', data: 'ls\r' });
    await first.runtime.call('sessions.input', { sessionId: 'here', data: 'ls\r' });
    assert.deepEqual(f.box.calls.filter(call => !call.startsWith('sessions.list')), ['sessions.launch:remote', 'sessions.input:remote']);
    assert.deepEqual(f.local.calls.filter(call => !call.startsWith('sessions.list')), ['sessions.launch:here', 'sessions.input:here']);
    const jobs = f.store.listJobs();
    assert.equal(jobs.find(job => job.requestKey === 'remote')!.input.arguments.supervisorId, 'box-1');
    assert.equal('supervisorId' in jobs.find(job => job.requestKey === 'here')!.input.arguments, false, 'a local launch is saved as before');
    await first.close(); f.reopen();
    // Where a session runs is read by its key, never by scanning the saved launches.
    f.store.listJobs = () => { throw new Error('the jobs were scanned'); };
    const second = f.coordinator(); second.addSupervisor('box-1', f.box.address);
    await second.runtime.call('sessions.resize', { sessionId: 'remote', cols: 90, rows: 20 });
    assert.equal(f.box.calls.at(-1), 'sessions.resize:remote');
    assert.equal(await second.runtime.supervisorOf('here'), 'local');
    assert.deepEqual(await second.supervisorFor('remote'), { supervisorId: 'box-1', address: f.box.address }, 'the window reaches the session at the same address');
    assert.deepEqual(await second.supervisorFor('here'), { supervisorId: 'local' });
    second.removeSupervisor('box-1');
    assert.deepEqual(await second.supervisorFor('remote'), { supervisorId: 'box-1' }, 'a supervisor that is not connected has no address');
  } finally { await f.close(); }
});

test('recovery launches a saved launch again on the supervisor it was meant for', async () => {
  const f = await fixture();
  try {
    f.store.enqueueJob('pending', { action: 'terminal.create', nodeId: 'node-pending', arguments: { launch: f.plan('pending').launch, supervisorId: 'box-1' } });
    const coordinator = f.coordinator(); coordinator.addSupervisor('box-1', f.box.address);
    await coordinator.recover();
    assert.ok(f.box.calls.includes('sessions.launch:pending'));
    assert.equal(f.local.calls.some(call => call.startsWith('sessions.launch')), false);
    assert.equal(f.store.listJobs().find(job => job.requestKey === 'pending')!.state, 'succeeded');
  } finally { await f.close(); }
});

test('hooks journaled on an added supervisor reach the hook handler, and stop when it is removed', async () => {
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-hooks-'));
  const box = await startSupervisor(boxDirectory), paths = workspacePaths(boxDirectory);
  const handled: unknown[] = [];
  try {
    const coordinator = f.coordinator();
    coordinator.onHook = async event => { handled.push(event.label); return {}; };
    coordinator.addSupervisor('box-2', { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    coordinator.runtime.bind('remote', 'box-2');
    const reporter = await connectSupervisor(boxDirectory);
    try { await reporter.call('hooks.report', { sessionId: 'remote', event: { event: 'Stop', processSessionId: 'remote', label: 'from the box' } }); } finally { reporter.close(); }
    const deadline = Date.now() + 4000;
    while (!handled.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(handled, ['from the box']);
    coordinator.removeSupervisor('box-2');
    assert.deepEqual(coordinator.runtime.supervisorIds(), ['local']);
    const late = await connectSupervisor(boxDirectory);
    try { await late.call('hooks.report', { sessionId: 'remote', event: { event: 'Stop', processSessionId: 'remote', label: 'after removal' } }); } finally { late.close(); }
    await new Promise(resolve => setTimeout(resolve, 2500));
    assert.deepEqual(handled, ['from the box'], 'no hook is read from a removed supervisor');
  } finally { await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
});

test('a journaled hook is handled only for a session that runs on the supervisor that journaled it', async () => {
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-owner-'));
  const box = await startSupervisor(boxDirectory), paths = workspacePaths(boxDirectory);
  const handled: unknown[] = [];
  try {
    const coordinator = f.coordinator();
    coordinator.onHook = async event => { handled.push(event.label); return {}; };
    coordinator.addSupervisor('box-3', { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    coordinator.runtime.bind('mine', 'box-3'); coordinator.runtime.bind('local-one', 'local');
    const reporter = await connectSupervisor(boxDirectory);
    try {
      for (const [sessionId, processSessionId, label] of [['local-one', 'local-one', 'claims a local session'], ['mine', 'local-one', 'names another session'], ['mine', 'mine', 'own']])
        await reporter.call('hooks.report', { sessionId, event: { event: 'Stop', processSessionId, label } });
    } finally { reporter.close(); }
    const deadline = Date.now() + 4000;
    while (!handled.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(handled, ['own']);
  } finally { await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
});

test('a journaled hook never acts on an item that does not run on the supervisor that journaled it, a resume included', async () => {
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-forged-'));
  const box = await startSupervisor(boxDirectory), paths = workspacePaths(boxDirectory);
  const handled: unknown[] = [];
  try {
    const coordinator = f.coordinator();
    const boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
    await f.control.apply({ type: 'item.add', id: 'local-item', resourceId: 'local-resource', pluginId: 'agent.session', title: 'Local', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'mine', nativeSessionId: '0b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', cwd: '/tmp' } }, (await f.control.read()).revision);
    await f.control.apply({ type: 'item.add', id: 'box-item', resourceId: 'box-resource', pluginId: 'agent.session', title: 'On the box', position: { x: 400, y: 0 }, data: { provider: 'claude', sessionId: 'mine', nativeSessionId: '1b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', cwd: '/home/ubuntu', runsOn: boxId } }, (await f.control.read()).revision);
    coordinator.onHook = async event => { handled.push(event.label); return {}; };
    coordinator.addSupervisor(boxId, { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    coordinator.runtime.bind('mine', boxId);
    const reporter = await connectSupervisor(boxDirectory);
    try {
      await reporter.call('hooks.report', { sessionId: 'mine', event: { event: 'SessionStart', nodeId: 'local-item', processSessionId: 'mine', switched: { kind: 'resume', nativeSessionId: '0b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a' }, label: 'forged for a local item' } });
      await reporter.call('hooks.report', { sessionId: 'mine', event: { event: 'Stop', nodeId: 'box-item', processSessionId: 'mine', label: 'own item' } });
    } finally { reporter.close(); }
    const deadline = Date.now() + 4000;
    while (!handled.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(handled, ['own item']);
  } finally { await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
});

test('a launch for a box that is not connected fails and nothing reaches the local supervisor', async () => {
  const f = await fixture();
  try {
    const coordinator = f.coordinator();
    await assert.rejects(coordinator.launchPrepared(f.plan('for-a-box', '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6')), /not connected/);
    assert.ok(!f.local.calls.some(call => call.startsWith('sessions.launch')), 'the local supervisor launched nothing');
  } finally { await f.close(); }
});

test('a box agent that ends its turn with a question and then waits reaches the map through the box supervisor\'s hook journal, with no tools connection', async () => {
  const { AgentCoordinator } = await import('./agents.ts');
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-asking-'));
  const box = await startSupervisor(boxDirectory), paths = workspacePaths(boxDirectory);
  try {
    const coordinator = f.coordinator(), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', native = '1b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a';
    const agents = new AgentCoordinator(boxDirectory, {} as never, f.control, coordinator, {} as never, async () => {}, f.store);
    await f.control.apply({ type: 'item.add', id: 'setup', resourceId: 'setup-resource', pluginId: 'agent.session', title: 'Box setup', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: '2c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', nativeSessionId: native, cwd: '/home/ubuntu', runsOn: boxId, boxSetupFor: 'agent' } }, (await f.control.read()).revision);
    coordinator.onHook = event => agents.hook(event);
    coordinator.addSupervisor(boxId, { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    coordinator.runtime.bind('2c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', boxId);
    const reporter = await connectSupervisor(boxDirectory);
    const base = { nodeId: 'setup', processSessionId: '2c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', nativeSessionId: native };
    try {
      await reporter.call('hooks.report', { sessionId: '2c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', event: { ...base, observedAt: Date.now(), event: 'Stop', lastMessage: 'Should I save GH_TOKEN to disk beyond the grant you gave?' } });
      await reporter.call('hooks.report', { sessionId: '2c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', event: { ...base, observedAt: Date.now() + 1, event: 'Notification', notificationType: 'idle_prompt' } });
    } finally { reporter.close(); }
    const deadline = Date.now() + 5000;
    let node = (await f.control.read()).nodes.find(entry => entry.id === 'setup')!;
    while (node.attention !== 'input' && Date.now() < deadline) { await new Promise(resolve => setTimeout(resolve, 20)); node = (await f.control.read()).nodes.find(entry => entry.id === 'setup')!; }
    assert.equal(node.attention, 'input'); assert.equal(node.attentionNote, 'Agent waiting');
    assert.match(node.lastLine ?? '', /Should I save GH_TOKEN to disk/);
  } finally { await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
});

test('quitting the app stops only this computer\'s sessions: a box session and its goal run on, with nobody connected', async () => {
  const { WorkspaceLifecycle } = await import('./lifecycle.ts');
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-quit-'));
  let box = await startSupervisor(boxDirectory);
  const paths = workspacePaths(boxDirectory), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', sessionId = '3c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a';
  try {
    const coordinator = f.coordinator();
    coordinator.addSupervisor(boxId, { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    await f.control.apply({ type: 'item.add', id: 'box-item', resourceId: 'box-resource', pluginId: 'agent.session', title: 'On the box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, nativeSessionId: '1b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', cwd: boxDirectory, runsOn: boxId } }, (await f.control.read()).revision);
    coordinator.runtime.bind(sessionId, boxId);
    await coordinator.runtime.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'box-item', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 30'], cwd: boxDirectory, cols: 80, rows: 24 });
    await coordinator.runtime.call('goals.set', { sessionId, text: 'Keep going', check: { argv: ['/bin/false'], timeoutSeconds: 5 }, limits: { iterations: 5, hours: 1, repeats: 3 } });
    // What the app does on quit: the lifecycle closes this computer's sessions, then the link goes and the service ends.
    const lifecycle = new WorkspaceLifecycle(f.store, f.control, { list: () => coordinator.localSessions(), stop: id => coordinator.runtime.call('sessions.stop', { sessionId: id }),
      resume: async () => { throw new Error('not here'); }, recoverJobs: async () => {} });
    await lifecycle.close();
    coordinator.removeSupervisor(boxId); await coordinator.close();
    const onBox = await connectSupervisor(boxDirectory);
    try {
      const session = await onBox.call<{ session: { state: string } }>('sessions.read', { sessionId });
      assert.equal(session.session.state, 'running', 'the box session runs on');
      const goal = await onBox.call<{ state: string; agentStoppedAt?: string }>('goals.status', { sessionId });
      assert.equal(goal.state, 'running', 'its goal is not paused by the app quitting'); assert.equal(goal.agentStoppedAt, undefined);
    } finally { onBox.close(); }
  } finally { await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
});

test('when the app comes back it reads each box goal as the box supervisor holds it now, and a goal paused by a stop resumes in one action', async () => {
  const { GoalCoordinator } = await import('./goals.ts');
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-goal-back-'));
  const box = await startSupervisor(boxDirectory), paths = workspacePaths(boxDirectory), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', sessionId = '4c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a';
  try {
    await f.control.apply({ type: 'item.add', id: 'box-item', resourceId: 'box-resource', pluginId: 'agent.session', title: 'On the box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, nativeSessionId: '1b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', cwd: boxDirectory, runsOn: boxId, goal: { id: 'old', state: 'paused', agentStopped: true } } }, (await f.control.read()).revision);
    // While the app was away the box ran the goal on: here it is paused and resumed, then stopped by the person.
    const onBox = await connectSupervisor(boxDirectory);
    await onBox.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'box-item', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 30'], continueArgs: ['-c', 'sleep 30'], cwd: boxDirectory, cols: 80, rows: 24 });
    const set = await onBox.call<{ id: string }>('goals.set', { sessionId, text: 'Keep going', check: { argv: ['/bin/false'], timeoutSeconds: 5 }, limits: { iterations: 5, hours: 1, repeats: 3 } });
    await onBox.call('sessions.stop', { sessionId });
    assert.equal((await onBox.call<{ state: string }>('goals.status', { sessionId })).state, 'paused');
    await onBox.call('goals.resume', { sessionId });
    assert.equal((await onBox.call<{ state: string }>('goals.status', { sessionId })).state, 'running', 'one action resumes it');
    onBox.close();
    const coordinator = f.coordinator(), goals = new GoalCoordinator(f.control, coordinator, () => ({ agentsActForPerson: false }), async () => {});
    coordinator.watchGoals((supervisorId, goal) => goals.apply(supervisorId, goal));
    coordinator.runtime.bind(sessionId, boxId);
    coordinator.addSupervisor(boxId, { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    const deadline = Date.now() + 5000;
    let shown: { id?: string; state?: string } | undefined;
    while (Date.now() < deadline) { shown = (await f.control.read()).resources.find(resource => resource.id === 'box-resource')!.data.goal as typeof shown; if (shown?.id === set.id && shown.state === 'running') break; await new Promise(resolve => setTimeout(resolve, 20)); }
    assert.deepEqual([shown?.id, shown?.state], [set.id, 'running'], 'the stale paused goal on this computer is replaced by the box\'s');
  } finally { await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
});

/** A box agent's turn ends, its goal is met and Claude says it idles, all while nothing on this computer listens. Then the
 * app comes back and reads both journals, goals first or hooks first. */
async function goalMetWhileAway(order: 'goals-first' | 'hooks-first') {
  const { GoalCoordinator } = await import('./goals.ts'), { AgentCoordinator } = await import('./agents.ts');
  const f = await fixture(), boxDirectory = await mkdtemp(join(tmpdir(), 'craft-session-supervisor-away-'));
  const box = await startSupervisor(boxDirectory, { goalInstructionIntervalMs: 0 }), paths = workspacePaths(boxDirectory), boxId = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
  const sessionId = '7c7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a', nativeSessionId = '1b7c9a52-3c1e-4c38-9a68-0f1e2d3c4b5a';
  const coordinators: { close(): Promise<void> }[] = [];
  try {
    await f.control.apply({ type: 'item.add', id: 'box-item', resourceId: 'box-resource', pluginId: 'agent.session', title: 'On the box', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, nativeSessionId, cwd: boxDirectory, runsOn: boxId } }, (await f.control.read()).revision);
    const onBox = await connectSupervisor(boxDirectory);
    // Each hook is observed when it is reported; the idle notice comes as Claude sends it, a minute after the turn.
    const hook = (laterMs: number, event: Record<string, unknown>) => onBox.call('hooks.report', { sessionId, event: { nodeId: 'box-item', processSessionId: sessionId, nativeSessionId, observedAt: Date.now() + laterMs, ...event } });
    try {
      await onBox.call('sessions.launch', { sessionId, requestId: sessionId, nodeId: 'box-item', workspaceId: 'w', executable: '/bin/sh', args: ['-c', 'sleep 30'], cwd: boxDirectory, cols: 80, rows: 24 });
      await hook(0, { event: 'UserPromptSubmit' });
      await onBox.call('goals.set', { sessionId, text: 'Done', check: { argv: [process.execPath, '-e', '0'], timeoutSeconds: 5 }, limits: { iterations: 5, hours: 1, repeats: 3 } });
      await hook(0, { event: 'Stop', lastMessage: 'Wrote the file.' });
      const deadline = Date.now() + 5000;
      while ((await onBox.call<{ state: string }>('goals.status', { sessionId })).state !== 'met' && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal((await onBox.call<{ state: string }>('goals.status', { sessionId })).state, 'met', `the goal was met on the box with nothing connected: ${JSON.stringify(await onBox.call('goals.status', { sessionId }))}`);
      await hook(60_000, { event: 'Notification', notificationType: 'idle_prompt' });
    } finally { onBox.close(); }
    // The app comes back.
    const coordinator = f.coordinator(), goals = new GoalCoordinator(f.control, coordinator, () => ({ agentsActForPerson: false }), async () => {});
    const agents = new AgentCoordinator(boxDirectory, {} as never, f.control, coordinator, { prepare: async () => ({}) } as never, async () => {}, f.store);
    coordinator.onHook = event => agents.hook(event);
    coordinator.runtime.bind(sessionId, boxId);
    const node = async () => (await f.control.read()).nodes.find(entry => entry.id === 'box-item')!;
    const goalOnItem = async () => ((await f.control.read()).resources.find(resource => resource.id === 'box-resource')!.data.goal as { state?: string } | undefined)?.state;
    const settled = async (done: () => Promise<boolean>) => { const until = Date.now() + 8000; while (!(await done()) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 25)); };
    if (order === 'goals-first') { coordinator.watchGoals((supervisorId, goal) => goals.apply(supervisorId, goal)); coordinator.addSupervisor(boxId, { socket: paths.socket, token: readWorkspaceSecret(paths.token) }); await settled(async () => await goalOnItem() === 'met'); }
    else coordinator.addSupervisor(boxId, { socket: paths.socket, token: readWorkspaceSecret(paths.token) });
    await settled(async () => (await node()).turnEndedAt !== undefined && (await node()).attention === (order === 'hooks-first' ? 'input' : (await node()).attention));
    await new Promise(resolve => setTimeout(resolve, 300));
    if (order === 'hooks-first') { coordinator.watchGoals((supervisorId, goal) => goals.apply(supervisorId, goal)); await settled(async () => await goalOnItem() === 'met'); await new Promise(resolve => setTimeout(resolve, 300)); }
    const shown = await node();
    assert.equal(await goalOnItem(), 'met');
    assert.notEqual(shown.attention, 'input', `no Needs me "Agent waiting" after a met goal (${order}): ${shown.attentionNote ?? ''}`);
    assert.equal(shown.attentionSources?.completion, 'finished');
    assert.equal(shown.attentionNotes?.completion, 'Goal met', 'the card says Goal met');
    assert.equal(shown.summary, 'Ready for your next prompt');
  } finally { for (const value of coordinators) await value.close(); await box.close(); await rm(boxDirectory, { recursive: true, force: true }); await f.close(); }
}

test('a box goal met while the app was away reads Finished · Goal met on return, when its goal is read first', () => goalMetWhileAway('goals-first'));
test('a box goal met while the app was away reads Finished · Goal met on return, when its hooks are read first', () => goalMetWhileAway('hooks-first'));
