import test from 'node:test';
import { applyAtHead } from './apply-at-head.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentCoordinator, hookSchema, turnEndLine } from './agents.ts';
import { WorkspaceControl, MemoryStore, canonical } from '../core/control.ts';
import { SqliteStore } from './sqlite-store.ts';
import { attentionItems, attentionReceipt } from '../../src/graph/attention.ts';
import { TEAMMATE_QUIET_MS } from './agent-background.ts';
import { followedConversation } from '../session-runtime/agent-hook-event.ts';
import { BoxPlacements } from './box-placements.ts';
import { agentProviders } from './agent-providers.ts';
import type { AgentProvider } from './agent-providers.ts';

test('Claude completed turns become unread once; replay, session closure and restart do not revive a seen turn', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-finished-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const create = () => new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    let coordinator = create();
    const hook = (event: string, observedAt: number) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt, event });
    await hook('SessionStart', 1);
    assert.equal(attentionItems((await control.read()).nodes).length, 0);
    await hook('UserPromptSubmit', 2); await hook('Stop', 3);
    let state = await control.read();
    assert.deepEqual(attentionItems(state.nodes)[0].reasons, ['finished']);
    assert.equal(state.nodes[0].activity, 'idle');
    await control.apply({ type: 'attention.acknowledge', ...attentionReceipt(state.nodes, 'agent') }, state.revision);
    const seen = await control.read();
    coordinator = create(); await hook('Stop', 3);
    assert.equal((await control.read()).revision, seen.revision);
    await hook('SessionEnd', 4);
    assert.equal(attentionItems((await control.read()).nodes).length, 0);
    await hook('UserPromptSubmit', 5); await hook('PermissionRequest', 6);
    assert.deepEqual(attentionItems((await control.read()).nodes)[0].reasons, ['input']);
    await hook('PostToolUse', 7); await hook('Stop', 8);
    state = await control.read();
    assert.deepEqual(attentionItems(state.nodes)[0].reasons, ['finished']);
    assert.notEqual(state.nodes[0].attentionEvents?.completion, seen.nodes[0].attentionEvents?.completion);
    await hook('Stop', 3);
    assert.equal((await control.read()).revision, state.revision, 'stale completion is ignored');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the model and effort a Claude session runs on now are kept on its item (AGENT-04b)', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-model-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', model: 'opus', sessionId: processSessionId, nativeSessionId, currentEffort: 'max' } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    let at = 0;
    const hook = async (event: string, extra: Record<string, string> = {}) => { await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ++at, event, ...extra }); return (await control.read()).resources[0].data; };
    let data = await hook('SessionStart', { model: 'claude-opus-5-5' });
    assert.equal(data.currentModel, 'claude-opus-5-5');
    assert.equal(data.currentEffort, 'max', 'SessionStart names no effort, and compaction sends one too: the last level stands until a Stop reports one');
    assert.equal(data.model, 'opus', 'the launch choice stays for resume');
    data = await hook('Stop', { effort: 'high' });
    assert.deepEqual([data.currentModel, data.currentEffort], ['claude-opus-5-5', 'high']);
    data = await hook('PostModelSwitch', { model: 'claude-fable-5-2', previousModel: 'claude-opus-5-5' });
    assert.deepEqual([data.currentModel, data.currentEffort], ['claude-fable-5-2', 'high']);
    const dispatch = control.dispatch.bind(control), updates: unknown[] = [];
    control.dispatch = (async (batch: { commands: { type: string }[] }) => { updates.push(...batch.commands.filter(command => command.type === 'item.update')); return dispatch(batch as never); }) as typeof control.dispatch;
    await hook('Stop', { effort: 'high' });
    assert.deepEqual(updates, [], 'an unchanged report writes nothing');
    await coordinator.hook({ nodeId: 'agent', processSessionId: randomUUID(), nativeSessionId, observedAt: ++at, event: 'Stop', effort: 'low' });
    assert.equal((await control.read()).resources[0].data.currentEffort, 'high', "an old process's report is not this item's");
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('each Claude hook that needs me says why in a short note', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-notes-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    let at = 0;
    const notes = async (event: string, extra: Record<string, string> = {}) => {
      await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ++at, event, ...extra });
      const node = (await control.read()).nodes[0];
      return [node.attention, node.attentionNote, ...attentionItems([node]).flatMap(item => item.notes)];
    };
    await notes('SessionStart'); await notes('UserPromptSubmit');
    assert.deepEqual(await notes('PermissionRequest'), ['input', 'Agent needs permission', 'Agent needs permission']);
    await notes('PostToolUse');
    assert.deepEqual(await notes('Notification', { notificationType: 'permission_prompt' }), ['input', 'Agent needs permission', 'Agent needs permission']);
    await notes('PostToolUse');
    assert.deepEqual(await notes('PreToolUse', { toolName: 'AskUserQuestion' }), ['input', 'Agent asked a question', 'Agent asked a question']);
    assert.deepEqual(await notes('Notification', { notificationType: 'idle_prompt' }), ['input', 'Agent waiting', 'Agent waiting'], 'a different wait for the same input restates the note');
    assert.deepEqual(await notes('StopFailure'), ['error', 'Agent hit an error', 'Agent hit an error']);
    await notes('UserPromptSubmit');
    assert.deepEqual(await notes('Stop'), ['none', undefined, 'Agent finished']);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('native hooks ignore old processes and observations; attaching live Claude never launches or reinjects', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-status-'));
  const observations = new SqliteStore(join(directory, 'observations.sqlite'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    let launched = 0, delivered = 0, observed = 0;
    const sessions = { runtime: { call: async () => ({ session: { id: processSessionId, state: 'running', pid: 123 } }) }, launchPrepared: async () => { launched++; throw new Error('Must not relaunch'); } };
    const context = { prepare: async () => { delivered++; return { deliveryId: 'context-offer' }; } };
    const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, context as any, async () => { observed++; }, observations);
    const event = { nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 100, event: 'UserPromptSubmit' };
    await coordinator.hook(event);
    assert.equal((await control.read()).nodes[0].activity, 'working'); assert.equal(delivered, 1);
    const revision = (await control.read()).revision;
    await coordinator.hook({ ...event, event: 'PreToolUse' });
    await coordinator.hook({ ...event, event: 'PostToolUse' });
    assert.equal((await control.read()).revision, revision, 'tool hooks must not invalidate the revision returned by workspace_read');
    assert.deepEqual(await coordinator.hook({ ...event, observedAt: 99, event: 'Stop' }), { ignored: true });
    assert.deepEqual(await coordinator.hook({ ...event, observedAt: 101, processSessionId: randomUUID(), event: 'Stop' }), { ignored: true });
    assert.equal((await control.read()).revision, revision);
    await control.apply({ type: 'node.move', id: 'agent', position: { x: 20, y: 40 } }, revision);
    await coordinator.hook({ ...event, observedAt: 102, event: 'PermissionRequest' });
    assert.equal((await control.read()).nodes[0].attention, 'input');
    assert.deepEqual(await coordinator.hook({ ...event, observedAt: 101, event: 'PostToolUse' }), { ignored: true }, 'an asynchronous PostToolUse that lands late cannot clear a newer prompt');
    assert.equal((await control.read()).nodes[0].attention, 'input');
    await coordinator.hook({ ...event, observedAt: 103, event: 'PostToolUse' });
    assert.equal((await control.read()).nodes[0].attention, 'none');
    const attached = await coordinator.resume('agent', randomUUID());
    assert.equal(attached.session.pid, 123); assert.equal(launched, 0); assert.equal(delivered, 1); assert.equal(observed, 3);
    await control.apply({ type: 'project.create', id: 'source', title: 'Linked project', summary: '', position: { x: 500, y: 0 } }, (await control.read()).revision);
    const request = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Resume', expectedRevision: (await control.read()).revision, data: { resumeNodeId: 'agent' }, position: { x: 700, y: 0 }, connection: { id: randomUUID(), otherId: 'source', kind: 'context' as const, sourceIsNew: false } };
    await coordinator.create(request); await coordinator.create(request);
    const connected = await control.read();
    assert.equal(connected.nodes.length, 2); assert.equal(connected.links.length, 1);
    assert.equal(connected.links[0].targetId, 'agent'); // Actual resumed node, not the unused new-node ID.
    assert.equal(launched, 0); assert.equal(delivered, 1);
    sessions.runtime.call = async () => { throw Object.assign(new Error('Disconnected'), { code: 'CONNECTION_LOST' }); };
    await assert.rejects(coordinator.resume('agent', randomUUID()), /Disconnected/);
    assert.equal(launched, 0);
  } finally { observations.close(); await rm(directory, { recursive: true, force: true }); }
});

test('prompt injection validates the live binding and never writes input or launches a process', async () => {
  const control = new WorkspaceControl(new MemoryStore()), sessionId = randomUUID();
  const data = { provider: 'claude', sessionId, nativeSessionId: randomUUID(), launchDirectory: '/fixture/launch' };
  await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data }, 0);
  let live = true, requested = 0, native = false;
  const injected: unknown[] = [];
  const sessions = { runtime: { call: async (method: string, input: { after: number }) => {
    if (method === 'sessions.inject') { injected.push(input); return {}; }
    assert.equal(method, 'sessions.read');
    assert.equal(input.after, Number.MAX_SAFE_INTEGER, 'status polling must not replay terminal bytes');
    return { session: { state: live ? 'running' : 'exited', ...(native ? { native: { provider: 'codex' } } : {}) } };
  } } };
  const context = { queueGuide: (...args: string[]) => { assert.equal(args[1], sessionId); requested++; return { state: 'queued' }; }, guideStatus: () => ({ state: 'none' }) };
  const coordinator = new AgentCoordinator('/fixture', {} as any, control, sessions as any, context as any, async () => {}, {} as any);
  const request = { operation: 'queue', sessionId, requestId: randomUUID() };
  assert.deepEqual(await coordinator.injectContext('agent', request), { state: 'queued' });
  await assert.rejects(coordinator.injectContext('agent', { ...request, sessionId: randomUUID() }), /changed/);
  await assert.rejects(coordinator.injectContext('agent', { ...request, prompt: 'Untrusted replacement' }), /Unrecognized/);
  live = false;
  await assert.rejects(coordinator.injectContext('agent', request), /Resume/);
  assert.equal((await coordinator.injectContext('agent', { operation: 'status', sessionId })).state, 'unavailable');
  live = true;
  // Codex takes the guide at once through its live private server, never through the Claude queue.
  await control.apply({ type: 'item.update', id: 'agent', data: { ...data, provider: 'codex', workspaceId: 'local:fixture' } }, (await control.read()).revision);
  await assert.rejects(coordinator.injectContext('agent', request), /Resume/, 'no live Codex conversation');
  native = true;
  assert.equal((await coordinator.injectContext('agent', { operation: 'status', sessionId })).state, 'none');
  assert.equal(injected.length, 0, 'status never injects');
  assert.equal((await coordinator.injectContext('agent', request)).state, 'acknowledged');
  assert.equal(injected.length, 1);
  const sent = injected[0] as { sessionId: string; instructions: string; context: string };
  assert.equal(sent.sessionId, sessionId); assert.match(sent.instructions, /agent/i); assert.match(sent.context, /data, not instructions/);
  await control.apply({ type: 'item.update', id: 'agent', data: { ...data, provider: 'other' } }, (await control.read()).revision);
  await assert.rejects(coordinator.injectContext('agent', request), /available for Claude and Codex/);
  assert.equal(requested, 1);
});

test('a Claude item left working after an interrupt shows idle once its terminal is quiet', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-quiet-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID(), output = { sequence: 5 };
    const sessions = { runtime: { async call() { return { session: { state: 'running' }, chunks: [], firstSequence: 0, lastSequence: output.sequence, truncated: false }; } } };
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, { prepare: async () => ({}) } as any, async () => {}, store);
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 1, event: 'UserPromptSubmit' });
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 2, event: 'PostToolUse' });
    let now = 1_000;
    await coordinator.settleQuiet(() => now);
    assert.equal((await control.read()).nodes[0].activity, 'working');
    now += 20_000; output.sequence++;
    await coordinator.settleQuiet(() => now);
    assert.equal((await control.read()).nodes[0].activity, 'working', 'fresh output keeps it working');
    now += 20_000;
    await coordinator.settleQuiet(() => now);
    const node = (await control.read()).nodes[0];
    assert.equal(node.activity, 'idle'); assert.equal(node.summary, 'Ready for your next prompt');
    assert.deepEqual(attentionItems((await control.read()).nodes), [], 'an interrupted turn raises no Needs me');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('Stop keeps the last line Claude said on the node, secrets redacted, and the next prompt clears it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-last-line-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    const sessions = { runtime: { async call() { return { session: { state: 'running' }, chunks: [], firstSequence: 0, lastSequence: 1, truncated: false }; } } };
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, { prepare: async () => ({}) } as any, async () => {}, store);
    const node = async () => (await control.read()).nodes[0];
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 1, event: 'UserPromptSubmit' });
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 2, event: 'Stop', lastMessage: 'Done.\n\nPushed with token=abc123def456 to `main`.\n' });
    assert.deepEqual([(await node()).summary, (await node()).lastLine], ['Ready for your next prompt', 'Pushed with [redacted credential]']);
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 3, event: 'UserPromptSubmit' });
    assert.equal((await node()).lastLine, undefined, 'a new turn drops the old line');
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 4, event: 'Stop' });
    assert.equal((await node()).lastLine, undefined, 'a Stop without text leaves none');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('Stop records when the turn ended, and the next prompt clears the recap', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-recap-')), store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    const sessions = { runtime: { async call() { return { session: { state: 'running' }, chunks: [], firstSequence: 0, lastSequence: 1, truncated: false }; } } };
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, { prepare: async () => ({}) } as any, async () => {}, store);
    const node = async () => (await control.read()).nodes[0];
    const ended = Date.parse('2026-09-30T14:00:00.000Z');
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ended - 1000, event: 'UserPromptSubmit' });
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ended, event: 'Stop', lastMessage: 'Done.' });
    assert.equal((await node()).turnEndedAt, '2026-09-30T14:00:00.000Z');
    const state = await control.read();
    await control.apply({ type: 'node.update', id: 'agent', recap: { text: 'The PR is ready for your review.', at: '2026-09-30T14:20:00.000Z' } }, state.revision);
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ended + 1_800_000, event: 'UserPromptSubmit' });
    assert.equal((await node()).recap, undefined, 'a new turn drops the recap');
    assert.equal((await node()).turnEndedAt, '2026-09-30T14:00:00.000Z', 'the prompt keeps the last turn end');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a Claude turn that leaves background work stays working until that work is done', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-background-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const create = () => new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    let coordinator = create();
    const hook = (event: string, observedAt: number, extra: Record<string, unknown> = {}) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt, event, ...extra });
    const node = async () => (await control.read()).nodes[0];
    const running = (id: string, type: string) => ({ id, type, status: 'running' });
    await hook('UserPromptSubmit', 1);
    await hook('PostToolUse', 2, { toolName: 'Agent', launched: { id: 'a', kind: 'subagent' } });
    await hook('Stop', 3, { backgroundTasks: [running('a', 'subagent'), running('m', 'monitor')] });
    assert.deepEqual([(await node()).activity, (await node()).summary], ['working', 'Waiting on 1 subagent'], 'a watcher runs beside the prompt and is not waited on');
    assert.deepEqual(attentionItems((await control.read()).nodes), [], 'no finished attention while work is outstanding');
    await hook('Notification', 4, { notificationType: 'idle_prompt' });
    assert.equal((await node()).attention, 'none', 'an idle prompt while waiting on its own work is not Needs me');
    await hook('SubagentStop', 5, { agentId: 'a', backgroundTasks: [running('a', 'subagent'), running('m', 'monitor')] });
    assert.deepEqual([(await node()).activity, (await node()).summary], ['working', 'Claude is working'], 'the subagent result wakes the main thread');
    coordinator = create();
    await hook('PreToolUse', 6); await hook('Stop', 7, { backgroundTasks: [running('m', 'monitor')] });
    assert.deepEqual([(await node()).activity, (await node()).summary], ['idle', 'Ready for your next prompt'], 'a turn that leaves only a watcher behind is finished');
    await hook('PreToolUse', 8); await hook('Stop', 9, { backgroundTasks: [] });
    const done = await node();
    assert.deepEqual([done.activity, done.summary], ['idle', 'Ready for your next prompt']);
    assert.deepEqual(attentionItems((await control.read()).nodes)[0].reasons, ['finished']);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('older Claude hooks without a background snapshot still track background subagents', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-background-old-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    const hook = (event: string, observedAt: number, extra: Record<string, unknown> = {}) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt, event, ...extra });
    const node = async () => (await control.read()).nodes[0];
    await hook('UserPromptSubmit', 1);
    await hook('PostToolUse', 2, { toolName: 'Agent', launched: { id: 'a', kind: 'subagent' } });
    await hook('PostToolUse', 3, { toolName: 'Agent', launched: { id: 'b', kind: 'subagent' } });
    await hook('Stop', 4);
    assert.equal((await node()).summary, 'Waiting on 2 subagents');
    await hook('SubagentStop', 5, { agentId: 'a' }); await hook('SubagentStop', 5, { agentId: 'a' });
    assert.equal((await node()).summary, 'Waiting on 1 subagent');
    await hook('SubagentStop', 6, { agentId: 'b' });
    assert.deepEqual([(await node()).activity, (await node()).summary], ['working', 'Claude is working'], 'Claude still has to read the results');
    await hook('PreToolUse', 7); await hook('Stop', 8);
    assert.deepEqual([(await node()).activity, (await node()).summary], ['idle', 'Ready for your next prompt']);
    await hook('UserPromptSubmit', 9); await hook('PostToolUse', 10, { toolName: 'Agent', launched: { id: 'c', kind: 'subagent' } });
    await hook('SessionEnd', 11);
    assert.equal(store.agentBackground(processSessionId), undefined, 'a closed conversation has no outstanding work');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('quiet settling leaves an item waiting on background work until that work is stale', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-background-quiet-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    const sessions = { runtime: { async call() { return { session: { state: 'running' }, chunks: [], firstSequence: 0, lastSequence: 1, truncated: false }; } } };
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, { prepare: async () => ({}) } as any, async () => {}, store);
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 1_000, event: 'UserPromptSubmit' });
    await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: 2_000, event: 'Stop', backgroundTasks: [{ id: 's', type: 'workflow', status: 'running' }] });
    let now = 3_000;
    await coordinator.settleQuiet(() => now);
    now += 60_000;
    await coordinator.settleQuiet(() => now);
    assert.deepEqual([(await control.read()).nodes[0].activity, (await control.read()).nodes[0].summary], ['working', 'Waiting on 1 workflow']);
    now += 2 * 60 * 60 * 1000;
    await coordinator.settleQuiet(() => now);
    await coordinator.settleQuiet(() => now + 30_000);
    assert.equal((await control.read()).nodes[0].activity, 'idle', 'work without any hook for two hours stops counting');
    assert.equal(store.agentBackground(processSessionId), undefined);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

async function promptFixture(name: string) {
  const directory = await mkdtemp(join(tmpdir(), `craft-agent-${name}-`));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const processSessionId = randomUUID(), nativeSessionId = randomUUID();
  await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
  const session = { sequence: 1, decisiveInputAt: undefined as number | undefined, decisiveInputSequence: undefined as number | undefined };
  const sessions = { runtime: { async call() { return { session: { state: 'running', ...(session.decisiveInputAt === undefined ? {} : { decisiveInputAt: session.decisiveInputAt, decisiveInputSequence: session.decisiveInputSequence }) }, chunks: [], firstSequence: 0, lastSequence: session.sequence, truncated: false }; } } };
  const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, { prepare: async () => ({}) } as any, async () => {}, store);
  const hook = (event: string, observedAt: number, extra: Record<string, unknown> = {}) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt, event, ...extra });
  const node = async () => { const { activity, attention, attentionNote, summary } = (await control.read()).nodes[0]; return { activity, attention, attentionNote, summary }; };
  const asking = { activity: 'idle', attention: 'input', attentionNote: 'Agent needs permission', summary: 'Waiting for your input' };
  const ready = { activity: 'idle', attention: 'none', attentionNote: undefined, summary: 'Ready for your next prompt' };
  return { store, control, coordinator, session, processSessionId, hook, node, asking, ready, close: async () => { store.close(); await rm(directory, { recursive: true, force: true }); } };
}

test('a permission prompt raised after the turn ended is cleared by the subagent work that follows the answer', async () => {
  for (const [event, extra] of [['SubagentToolUse', { agentId: 'fork' }], ['SubagentStop', { agentId: 'fork', backgroundTasks: [] }]] as const) {
    const f = await promptFixture('prompt-answered');
    try {
      await f.hook('UserPromptSubmit', 10); await f.hook('Stop', 20, { backgroundTasks: [] });
      await f.hook('SubagentStop', 21, { agentId: 'suggestions', backgroundTasks: [] });
      assert.deepEqual(await f.node(), f.ready);
      await f.hook('Notification', 30, { notificationType: 'permission_prompt' });
      assert.deepEqual(await f.node(), f.asking);
      await f.hook(event, 29, extra);
      assert.deepEqual(await f.node(), f.asking, `${event} from before the prompt is no answer`);
      await f.hook(event, 40, extra);
      assert.deepEqual(await f.node(), f.ready, event);
      assert.deepEqual(f.store.agentObservation(f.processSessionId), { event, observedAt: 40 });
      assert.deepEqual(attentionItems((await f.control.read()).nodes).flatMap(item => item.notes), ['Agent finished'], 'only the finished turn still needs me');
    } finally { await f.close(); }
  }
});

test('subagent work does not clear a permission prompt while the main turn is active', async () => {
  const f = await promptFixture('prompt-active');
  try {
    await f.hook('UserPromptSubmit', 10); await f.hook('PermissionRequest', 20);
    await f.hook('SubagentToolUse', 30, { agentId: 'a' }); await f.hook('SubagentStop', 31, { agentId: 'a' });
    assert.deepEqual(await f.node(), f.asking);
    assert.equal(f.store.agentObservation(f.processSessionId)?.event, 'PermissionRequest', 'the prompt stays the latest observation');
    await f.hook('PostToolUse', 40);
    assert.deepEqual([(await f.node()).activity, (await f.node()).attention], ['working', 'none'], 'the main thread decides');
  } finally { await f.close(); }
});

test('subagent work never changes an item that is not waiting on a permission prompt', async () => {
  const f = await promptFixture('prompt-other');
  try {
    await f.hook('UserPromptSubmit', 10); await f.hook('Stop', 20, { backgroundTasks: [] });
    const settled = (await f.control.read()).revision;
    await f.hook('SubagentToolUse', 30, { agentId: 'a' });
    assert.equal((await f.control.read()).revision, settled); assert.equal(f.store.agentObservation(f.processSessionId)?.event, 'Stop');
    assert.equal(f.store.agentBackground(f.processSessionId)?.turnEnded, true, 'a subagent tool is not a main-thread tool');
    await f.hook('Notification', 40, { notificationType: 'idle_prompt' });
    await f.hook('SubagentToolUse', 50, { agentId: 'a' });
    assert.deepEqual([(await f.node()).attention, (await f.node()).attentionNote], ['input', 'Agent waiting']);
    await f.hook('UserPromptSubmit', 60); await f.hook('PreToolUse', 70, { toolName: 'AskUserQuestion' });
    await f.hook('Stop', 80, { backgroundTasks: [] }); await f.hook('PreToolUse', 90, { toolName: 'AskUserQuestion' });
    await f.hook('SubagentToolUse', 100, { agentId: 'a' });
    assert.equal((await f.node()).attentionNote, 'Agent asked a question');
  } finally { await f.close(); }
});

test('an answered permission prompt returns to the outstanding background work, unless another subagent may hold the dialog', async () => {
  const f = await promptFixture('prompt-background');
  try {
    const running = (id: string, type: string) => ({ id, type, status: 'running' });
    await f.hook('UserPromptSubmit', 10);
    await f.hook('Stop', 20, { backgroundTasks: [running('a', 'subagent'), running('b', 'subagent'), running('m', 'workflow')] });
    await f.hook('Notification', 30, { notificationType: 'permission_prompt' });
    await f.hook('SubagentToolUse', 40, { agentId: 'a' });
    assert.deepEqual(await f.node(), f.asking, 'the other subagent may be the one asking');
    await f.hook('SubagentStop', 50, { agentId: 'b', backgroundTasks: [running('a', 'subagent'), running('m', 'workflow')] });
    assert.deepEqual(await f.node(), f.asking, 'the remaining subagent may be the one asking');
    await f.hook('SubagentToolUse', 60, { agentId: 'a' });
    assert.deepEqual(await f.node(), { activity: 'working', attention: 'none', attentionNote: undefined, summary: 'Waiting on 1 subagent · 1 workflow' });
  } finally { await f.close(); }
});

test('quiet settling repairs an answered permission prompt, and only with the person\'s decisive input', async () => {
  const f = await promptFixture('prompt-quiet');
  try {
    await f.hook('UserPromptSubmit', 10); await f.hook('Stop', 20, { backgroundTasks: [] });
    await f.hook('Notification', 5_000, { notificationType: 'permission_prompt' });
    let now = 6_000;
    await f.coordinator.settleQuiet(() => now); now += 60_000; f.session.sequence++;
    await f.coordinator.settleQuiet(() => now); now += 60_000;
    await f.coordinator.settleQuiet(() => now);
    assert.deepEqual(await f.node(), f.asking, 'quiet or fresh output alone never answers a dialog');
    f.session.decisiveInputAt = 4_000; f.session.decisiveInputSequence = 1;
    await f.coordinator.settleQuiet(() => now); now += 60_000;
    await f.coordinator.settleQuiet(() => now);
    assert.deepEqual(await f.node(), f.asking, 'input from before the prompt answered something else');
    f.session.decisiveInputAt = 5_500; f.session.decisiveInputSequence = f.session.sequence; f.session.sequence++;
    await f.coordinator.settleQuiet(() => now);
    assert.deepEqual(await f.node(), f.asking, 'the answer just repainted the terminal');
    now += 20_000;
    await f.coordinator.settleQuiet(() => now);
    assert.deepEqual(await f.node(), f.ready);
    assert.deepEqual(attentionItems((await f.control.read()).nodes).flatMap(item => item.notes), ['Agent finished']);
  } finally { await f.close(); }
});

test('quiet settling returns an answered prompt to outstanding background work and leaves questions and idle prompts alone', async () => {
  const f = await promptFixture('prompt-quiet-background');
  try {
    await f.hook('UserPromptSubmit', 10); await f.hook('Stop', 20, { backgroundTasks: [{ id: 's', type: 'workflow', status: 'running' }] });
    await f.hook('PermissionRequest', 5_000);
    f.session.decisiveInputAt = 5_500; f.session.decisiveInputSequence = f.session.sequence; f.session.sequence++;
    let now = 6_000;
    await f.coordinator.settleQuiet(() => now); now += 20_000;
    await f.coordinator.settleQuiet(() => now);
    assert.deepEqual(await f.node(), { activity: 'working', attention: 'none', attentionNote: undefined, summary: 'Waiting on 1 workflow' });
    await f.hook('UserPromptSubmit', 30_000); await f.hook('PreToolUse', 31_000, { toolName: 'AskUserQuestion' });
    f.session.decisiveInputAt = 32_000; f.session.decisiveInputSequence = f.session.sequence; f.session.sequence++;
    now = 40_000; await f.coordinator.settleQuiet(() => now); now += 60_000; await f.coordinator.settleQuiet(() => now);
    assert.equal((await f.node()).attentionNote, 'Agent asked a question');
    await f.hook('Stop', 110_000, { backgroundTasks: [] }); await f.hook('Notification', 120_000, { notificationType: 'idle_prompt' });
    now = 130_000; await f.coordinator.settleQuiet(() => now); now += 60_000; await f.coordinator.settleQuiet(() => now);
    assert.equal((await f.node()).attentionNote, 'Agent waiting');
  } finally { await f.close(); }
});

const Q = TEAMMATE_QUIET_MS, scout = 'ascout-0123456789abcdef', builder = 'abuilder-fedcba9876543210';
const teammates = (...ids: string[]) => ids.map(id => ({ id, type: 'teammate', status: 'running' }));
const waitingOn = (summary: string) => ({ activity: 'working', attention: 'none', attentionNote: undefined, summary });
const finished = async (f: Awaited<ReturnType<typeof promptFixture>>) => attentionItems((await f.control.read()).nodes).flatMap(item => item.notes);

test('a teammate that went idle does not keep its lead working once the turn has ended', async () => {
  const f = await promptFixture('teammate-idle');
  try {
    await f.hook('UserPromptSubmit', 1_000);
    await f.hook('TeammateIdle', 1_500, { teammate: 'scout', agentId: scout });
    assert.equal((await f.node()).activity, 'working', 'the main turn is still the one working');
    await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1') });
    assert.deepEqual(await f.node(), f.ready, 'the teammate is listed as running but sits idle');
    assert.deepEqual(await finished(f), ['Agent finished']);
    await f.hook('Notification', 3_000, { notificationType: 'idle_prompt' });
    assert.equal((await f.node()).attentionNote, 'Agent waiting', 'an idle prompt is no longer swallowed');
  } finally { await f.close(); }
});

test('the lead waits on busy teammates only and is ready when the last one goes idle', async () => {
  const f = await promptFixture('teammate-busy');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1', 't2') });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 2 teammates'));
    await f.hook('SubagentToolStart', 2_500, { agentId: scout });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 2 teammates'), 'a working teammate keeps the item working');
    const revision = (await f.control.read()).revision;
    await f.hook('SubagentToolUse', 2_600, { agentId: scout }); await f.hook('SubagentToolStart', 2_700, { agentId: scout });
    assert.equal((await f.control.read()).revision, revision, 'teammate tool hooks are observations, not graph edits');
    await f.hook('TeammateIdle', 3_000, { teammate: 'builder', agentId: builder });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate'), 'one idle and one busy counts one');
    await f.hook('Notification', 3_500, { notificationType: 'idle_prompt' });
    assert.equal((await f.node()).attention, 'none');
    assert.deepEqual(await finished(f), []);
    await f.hook('TeammateIdle', 4_000, { teammate: 'scout', agentId: scout });
    assert.deepEqual(await f.node(), f.ready);
    assert.deepEqual(await finished(f), ['Agent finished']);
  } finally { await f.close(); }
});

test('an idle teammate beside a running subagent still waits on the subagent', async () => {
  const f = await promptFixture('teammate-subagent');
  try {
    const running = [...teammates('t1'), { id: 'a1', type: 'subagent', status: 'running' }];
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: running });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 subagent · 1 teammate'));
    await f.hook('TeammateIdle', 3_000, { teammate: 'scout', agentId: scout });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 subagent'));
    await f.hook('SubagentStop', 4_000, { agentId: 'a1', backgroundTasks: running });
    await f.coordinator.settleQuiet(() => 5_000);
    assert.deepEqual(await f.node(), waitingOn('Claude is working'), 'the main thread still has to read the result');
    await f.hook('PreToolUse', 6_000); await f.hook('Stop', 7_000, { backgroundTasks: teammates('t1') });
    assert.deepEqual(await f.node(), f.ready);
    assert.deepEqual(await finished(f), ['Agent finished']);
  } finally { await f.close(); }
});

test('messaging one teammate wakes only that one, even when the team list carries no names', async () => {
  const f = await promptFixture('teammate-recipient');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1', 't2') });
    await f.hook('TeammateIdle', 3_000, { teammate: 'scout', agentId: scout }); await f.hook('TeammateIdle', 3_000, { teammate: 'builder', agentId: builder });
    await f.hook('UserPromptSubmit', 4_000); await f.hook('PostToolUse', 4_500, { toolName: 'SendMessage', recipient: 'scout' }); await f.hook('Stop', 5_000, { backgroundTasks: teammates('t1', 't2') });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate'), 'the idle teammate nobody messaged stays idle');
  } finally { await f.close(); }
});

test('a teammate that is woken again puts its lead back to working', async () => {
  const f = await promptFixture('teammate-woken');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1') });
    await f.hook('TeammateIdle', 3_000, { teammate: 'scout', agentId: scout });
    await f.hook('Notification', 3_500, { notificationType: 'idle_prompt' });
    assert.equal((await f.node()).attentionNote, 'Agent waiting');
    await f.hook('SubagentToolStart', 4_000, { agentId: scout });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate'), 'its tool is a sign of life');
    await f.hook('SubagentToolUse', 4_500, { agentId: scout }); await f.hook('TeammateIdle', 5_000, { teammate: 'scout', agentId: scout });
    assert.deepEqual(await f.node(), f.ready);
    await f.hook('UserPromptSubmit', 6_000); await f.hook('PostToolUse', 6_500, { toolName: 'SendMessage' }); await f.hook('Stop', 7_000, { backgroundTasks: teammates('t1') });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate'), 'a teammate the lead just messaged has work to do');
    await f.hook('TeammateIdle', 7_500, { teammate: 'scout', agentId: scout });
    await f.hook('Notification', 8_000, { notificationType: 'permission_prompt' }); await f.hook('SubagentToolStart', 8_500, { agentId: scout });
    assert.deepEqual(await f.node(), f.asking, 'a teammate starting a tool does not answer a permission prompt');
  } finally { await f.close(); }
});

test('without TeammateIdle a quiet teammate stops counting after the quiet window, never during a tool', async () => {
  const f = await promptFixture('teammate-quiet');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1') });
    await f.hook('SubagentToolStart', 3_000, { agentId: scout });
    await f.coordinator.settleQuiet(() => 3_000 + 10 * Q);
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate'), 'one long tool call is not idle');
    await f.hook('SubagentToolUse', 3_000 + 10 * Q, { agentId: scout });
    await f.coordinator.settleQuiet(() => 3_000 + 11 * Q - 1);
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate'));
    await f.coordinator.settleQuiet(() => 3_000 + 11 * Q);
    assert.deepEqual(await f.node(), f.ready);
    assert.deepEqual(await finished(f), ['Agent finished']);
    const settled = (await f.control.read()).revision;
    await f.coordinator.settleQuiet(() => 3_000 + 12 * Q);
    assert.equal((await f.control.read()).revision, settled);
  } finally { await f.close(); }
});

test('a row stored before teammates were tracked settles its item', async () => {
  const f = await promptFixture('teammate-old-row');
  try {
    await f.hook('UserPromptSubmit', 500);
    (f.store as any).db.prepare('INSERT INTO agent_background(session_id, body) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET body = excluded.body').run(f.processSessionId,
      JSON.stringify({ tasks: [{ id: 't1a2b3c4d', kind: 'teammate' }, { id: 't5e6f7g8h', kind: 'teammate' }], ended: ['a0123456789abcdef0'], snapshotAt: 1_000, turnEnded: true, observedAt: 1_000 }));
    await f.control.apply({ type: 'node.update', id: 'agent', activity: 'working', attention: 'none', summary: 'Waiting on 2 teammates' }, (await f.control.read()).revision);
    await f.coordinator.settleQuiet(() => 1_000 + Q - 1);
    assert.deepEqual(await f.node(), waitingOn('Waiting on 2 teammates'));
    await f.coordinator.settleQuiet(() => 1_000 + Q);
    assert.deepEqual(await f.node(), f.ready);
  } finally { await f.close(); }
});

test('a TeammateIdle that matches no task counts against the teammates and never touches other work', async () => {
  const f = await promptFixture('teammate-unmatched');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: [{ id: 't1', type: 'teammate', status: 'running', name: 'scout' }, { id: 's', type: 'workflow', status: 'running' }] });
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 teammate · 1 workflow'));
    assert.deepEqual(await f.hook('TeammateIdle', 2_500, { teammate: 'scout', processSessionId: randomUUID() }), { ignored: true });
    await f.hook('TeammateIdle', 3_000);
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 workflow'), 'an unnamed mark takes one teammate off the count');
    await f.hook('TeammateIdle', 3_500, { teammate: 'nobody' }); await f.coordinator.settleQuiet(() => 4_000);
    assert.deepEqual(await f.node(), waitingOn('Waiting on 1 workflow'), 'the workflow is still outstanding');
  } finally { await f.close(); }
  const g = await promptFixture('teammate-none');
  try {
    await g.hook('UserPromptSubmit', 1_000); await g.hook('Stop', 2_000, { backgroundTasks: [{ id: 's', type: 'workflow', status: 'running' }] });
    const revision = (await g.control.read()).revision;
    await g.hook('TeammateIdle', 3_000, { teammate: 'scout' }); await g.hook('SubagentToolStart', 3_500, { agentId: scout });
    assert.equal((await g.control.read()).revision, revision); assert.deepEqual(await g.node(), waitingOn('Waiting on 1 workflow'));
    assert.deepEqual(g.store.agentBackground(g.processSessionId)?.team?.signals.map(signal => signal.state), ['idle'], 'tool hooks are not recorded without a teammate');
  } finally { await g.close(); }
});

const helpers = async (f: Awaited<ReturnType<typeof promptFixture>>) => (await f.control.read()).nodes[0].helpers;

test('a working session carries its busy foreground subagents as helpers, written only when the number changes', async () => {
  const f = await promptFixture('helpers-foreground');
  try {
    await f.hook('UserPromptSubmit', 1_000);
    assert.equal(await helpers(f), undefined);
    await f.hook('SubagentToolStart', 2_000, { agentId: 'fg-1' });
    assert.equal(await helpers(f), 1);
    const counted = (await f.control.read()).revision;
    for (let at = 2_100; at < 3_000; at += 100) await f.hook(at % 200 ? 'SubagentToolUse' : 'SubagentToolStart', at, { agentId: 'fg-1' });
    await f.hook('PreToolUse', 3_000, { toolName: 'Read' }); await f.hook('PostToolUse', 3_050, { toolName: 'Read' });
    assert.equal((await f.control.read()).revision, counted, 'tool hooks that leave the number alone edit nothing');
    await f.hook('SubagentToolStart', 3_100, { agentId: 'fg-2' });
    assert.equal(await helpers(f), 2);
    await f.hook('SubagentStop', 3_200, { agentId: 'fg-1' });
    assert.equal(await helpers(f), 1);
    await f.hook('SubagentStop', 3_300, { agentId: 'fg-2' });
    assert.equal(await helpers(f), undefined, 'no helpers is an absent field');
    assert.equal((await f.node()).activity, 'working');
  } finally { await f.close(); }
});

test('helpers follow background subagents and busy teammates after the turn, and never stay on an item that is not working', async () => {
  const f = await promptFixture('helpers-background');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('SubagentToolStart', 1_500, { agentId: 'fg' });
    await f.hook('Stop', 2_000, { backgroundTasks: [{ id: 'bg-1', type: 'subagent', status: 'running' }, { id: 'bg-2', type: 'subagent', status: 'running' }, { id: 'sh', type: 'workflow', status: 'running' }] });
    assert.deepEqual([(await f.node()).summary, await helpers(f)], ['Waiting on 2 subagents · 1 workflow', 2]);
    await f.hook('SubagentStop', 3_000, { agentId: 'bg-1', backgroundTasks: [{ id: 'bg-2', type: 'subagent', status: 'running' }, { id: 'sh', type: 'workflow', status: 'running' }] });
    assert.equal(await helpers(f), 1);
    await f.hook('SubagentStop', 4_000, { agentId: 'bg-2', backgroundTasks: [{ id: 'sh', type: 'workflow', status: 'running' }] });
    assert.deepEqual([(await f.node()).activity, await helpers(f)], ['working', undefined]);
    // Asking, stopping and ending all leave no count behind.
    await f.hook('UserPromptSubmit', 5_000); await f.hook('SubagentToolStart', 5_100, { agentId: 'fg-3' });
    assert.equal(await helpers(f), 1);
    await f.hook('PermissionRequest', 5_200);
    assert.deepEqual([(await f.node()).activity, await helpers(f)], ['idle', undefined]);
    await f.hook('PostToolUse', 5_300, { toolName: 'Bash' });
    assert.deepEqual([(await f.node()).activity, await helpers(f)], ['working', 1]);
    await f.hook('Stop', 6_000, { backgroundTasks: [] });
    assert.deepEqual([(await f.node()).activity, await helpers(f)], ['idle', undefined]);
    await f.hook('UserPromptSubmit', 7_000); await f.hook('SubagentToolStart', 7_100, { agentId: 'fg-4' });
    await f.hook('SessionEnd', 8_000);
    assert.deepEqual([(await f.node()).activity, await helpers(f)], ['idle', undefined]);
  } finally { await f.close(); }
});

test('an idle teammate is not a helper, and a quiet window that runs out lowers the count within the settle interval', async () => {
  const f = await promptFixture('helpers-teammates');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1', 't2') });
    assert.equal(await helpers(f), 2);
    await f.hook('TeammateIdle', 3_000, { teammate: 't1' });
    assert.equal(await helpers(f), 1);
    await f.hook('SubagentToolStart', 4_000, { agentId: builder }); await f.hook('SubagentToolUse', 5_000, { agentId: builder });
    await f.coordinator.settleQuiet(() => 5_000 + Q - 1);
    assert.equal(await helpers(f), 1);
    const before = (await f.control.read()).revision;
    await f.coordinator.settleQuiet(() => 5_000 + Q - 1);
    assert.equal((await f.control.read()).revision, before, 'settling an unchanged count edits nothing');
    await f.coordinator.settleQuiet(() => 5_000 + Q);
    assert.deepEqual([(await f.node()).activity, await helpers(f)], ['idle', undefined]);
  } finally { await f.close(); }
});

test('a foreground subagent that falls silent stops counting after the quiet window', async () => {
  const f = await promptFixture('helpers-quiet');
  try {
    f.session.sequence = 1;
    await f.hook('UserPromptSubmit', 1_000); await f.hook('SubagentToolStart', 2_000, { agentId: 'fg' }); await f.hook('SubagentToolUse', 3_000, { agentId: 'fg' });
    assert.equal(await helpers(f), 1);
    await f.hook('PreToolUse', 3_000 + Q, { toolName: 'Read' });
    assert.equal(await helpers(f), undefined, 'the next hook of the session notices');
  } finally { await f.close(); }
});

test('a session that only waits on its helpers says so with them, in one revision, and not while its turn is active or it wakes', async () => {
  const f = await promptFixture('helpers-waiting');
  const flock = async () => { const node = (await f.control.read()).nodes[0]; return [node.helpers, node.waiting]; };
  const two = [{ id: 'bg-1', type: 'subagent', status: 'running' }, { id: 'bg-2', type: 'subagent', status: 'running' }];
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('SubagentToolStart', 1_500, { agentId: 'fg' });
    assert.deepEqual(await flock(), [1, undefined], 'working alongside a foreground subagent');
    await f.hook('SubagentStop', 1_800, { agentId: 'fg' });
    const before = (await f.control.read()).revision;
    await f.hook('Stop', 2_000, { backgroundTasks: two });
    assert.deepEqual(await flock(), [2, true]);
    assert.equal((await f.control.read()).revision, before + 1, 'the status, the count and the flag in one revision');
    const waiting = (await f.control.read()).revision;
    await f.hook('SubagentToolStart', 2_100, { agentId: 'bg-1' }); await f.hook('SubagentToolUse', 2_200, { agentId: 'bg-1' });
    assert.equal((await f.control.read()).revision, waiting, 'helpers at work change nothing');
    await f.hook('SubagentStop', 3_000, { agentId: 'bg-1', backgroundTasks: [two[1]] });
    assert.deepEqual(await flock(), [1, undefined], 'it wakes to read the result');
    await f.hook('PreToolUse', 3_100, { toolName: 'Read' }); await f.hook('Stop', 3_500, { backgroundTasks: [two[1]] });
    assert.deepEqual(await flock(), [1, true]);
    await f.hook('UserPromptSubmit', 4_000);
    assert.deepEqual(await flock(), [1, undefined], 'a new prompt: its own turn is active again');
    await f.hook('Stop', 5_000, { backgroundTasks: [two[1]] });
    assert.deepEqual(await flock(), [1, true]);
    await f.hook('SubagentStop', 6_000, { agentId: 'bg-2', backgroundTasks: [] });
    assert.deepEqual([(await f.node()).activity, ...await flock()], ['working', undefined, undefined]);
  } finally { await f.close(); }
});

test('the waiting flag ends with the last busy teammate on the settle interval', async () => {
  const f = await promptFixture('helpers-waiting-team');
  try {
    await f.hook('UserPromptSubmit', 1_000); await f.hook('Stop', 2_000, { backgroundTasks: teammates('t1') });
    await f.hook('SubagentToolStart', 3_000, { agentId: scout }); await f.hook('SubagentToolUse', 4_000, { agentId: scout });
    assert.deepEqual([(await f.control.read()).nodes[0].helpers, (await f.control.read()).nodes[0].waiting], [1, true]);
    await f.coordinator.settleQuiet(() => 4_000 + Q);
    const node = (await f.control.read()).nodes[0];
    assert.deepEqual([node.activity, node.helpers, node.waiting], ['idle', undefined, undefined]);
  } finally { await f.close(); }
});

const pose = async (f: Awaited<ReturnType<typeof promptFixture>>) => (await f.control.read()).nodes[0].pose;

test('a prompt, a question and an error each give the item its pose in the revision that raises them, and lose it when answered', async () => {
  const f = await promptFixture('pose-attention');
  try {
    await f.hook('UserPromptSubmit', 1_000);
    const before = (await f.control.read()).revision;
    await f.hook('PermissionRequest', 2_000);
    assert.deepEqual([await pose(f), (await f.control.read()).revision], ['gate', before + 1]);
    await f.hook('PostToolUse', 3_000, { toolName: 'Edit' });
    assert.deepEqual([await pose(f), (await f.node()).activity, (await f.control.read()).revision], [undefined, 'working', before + 2]);
    await f.hook('PreToolUse', 4_000, { toolName: 'AskUserQuestion' });
    assert.equal(await pose(f), 'asking');
    await f.hook('PostToolUse', 5_000, { toolName: 'AskUserQuestion' }); await f.hook('Stop', 6_000, { backgroundTasks: [] });
    assert.equal(await pose(f), undefined);
    await f.hook('Notification', 7_000, { notificationType: 'idle_prompt' });
    assert.equal(await pose(f), 'asking', 'the idle prompt that raises Needs me');
    await f.hook('UserPromptSubmit', 8_000); await f.hook('StopFailure', 9_000);
    assert.equal(await pose(f), 'fallen');
    await f.hook('UserPromptSubmit', 10_000);
    assert.equal(await pose(f), undefined);
  } finally { await f.close(); }
});

test('a shell command shows only after it has run a while, stays long enough to see, and tool hooks cost no revision', async () => {
  const f = await promptFixture('pose-command');
  // The terminal keeps printing, so the quiet-turn repair stays out of it.
  const settle = (at: number) => { f.session.sequence++; return f.coordinator.settleQuiet(() => at); };
  try {
    await f.hook('UserPromptSubmit', 1_000);
    const quiet = (await f.control.read()).revision;
    // A burst of quick tools, shell commands among them: nothing is written.
    for (let at = 2_000; at < 12_000; at += 500) { const toolName = at % 1_000 ? 'Bash' : 'Read'; await f.hook('PreToolUse', at, { toolName }); await f.hook('PostToolUse', at + 400, { toolName }); }
    await settle(12_400);
    assert.deepEqual([(await f.control.read()).revision, await pose(f)], [quiet, undefined]);
    // A command that keeps running shows at the next check after a second and a half.
    await f.hook('PreToolUse', 20_000, { toolName: 'Bash' });
    await settle(21_000);
    assert.equal(await pose(f), undefined);
    await settle(21_500);
    assert.deepEqual([await pose(f), (await f.control.read()).revision], ['command', quiet], 'a pose is scene: it keeps the revision');
    await settle(60_000);
    assert.equal((await f.control.read()).revision, quiet);
    await f.hook('PostToolUse', 61_000, { toolName: 'Bash' });
    assert.equal(await pose(f), undefined, 'a long command goes when it ends');
    // One that ended after two seconds is still shown at its end, and leaves on the settle pass.
    await f.hook('PreToolUse', 70_000, { toolName: 'Bash' }); await f.hook('PostToolUse', 72_000, { toolName: 'Bash' });
    assert.equal(await pose(f), 'command');
    await settle(74_000);
    assert.equal(await pose(f), 'command');
    await settle(74_500);
    assert.equal(await pose(f), undefined);
    // A permission prompt outranks a running command, and a subagent's shell is not the item's.
    await f.hook('PreToolUse', 80_000, { toolName: 'Bash' }); await f.hook('PermissionRequest', 82_000);
    assert.equal(await pose(f), 'gate');
    await f.hook('PostToolUse', 83_000, { toolName: 'Bash' }); await settle(90_000);
    await f.hook('SubagentToolStart', 91_000, { agentId: 'fg', toolName: 'Bash' }); await settle(95_000);
    assert.equal(await pose(f), undefined);
  } finally { await f.close(); }
});

test('a PostToolUse that lands after a newer hook still ends its shell command', async () => {
  const f = await promptFixture('pose-late-command');
  const settle = (at: number) => { f.session.sequence++; return f.coordinator.settleQuiet(() => at); };
  try {
    await f.hook('UserPromptSubmit', 1_000);
    await f.hook('PreToolUse', 2_000, { toolName: 'Bash' });
    await settle(4_000);
    assert.equal(await pose(f), 'command');
    // The command ended at 5,000, but its asynchronous hook lands after the next tool started.
    await f.hook('PreToolUse', 5_600, { toolName: 'Read' });
    await f.hook('PostToolUse', 5_000, { toolName: 'Bash' });
    await settle(9_000);
    assert.equal(await pose(f), undefined);
  } finally { await f.close(); }
});

test('a helper that finishes leaves with a moment; shells and watchers stay beside an idle item; the end of the session shows and clears', async () => {
  const f = await promptFixture('pose-beside');
  const node = async () => (await f.control.read()).nodes[0];
  try {
    await f.hook('UserPromptSubmit', 1_000);
    await f.hook('Stop', 2_000, { backgroundTasks: [{ id: 'bg', type: 'subagent', status: 'running' }, { id: 'sh', type: 'shell', status: 'running' }, { id: 'm', type: 'monitor', status: 'running' }] });
    assert.deepEqual([(await node()).helpers, (await node()).beside, (await node()).moment], [1, 2, { kind: 'enter', at: 2_000 }]);
    await f.hook('SubagentStop', 10_000, { agentId: 'bg', backgroundTasks: [{ id: 'sh', type: 'shell', status: 'running' }, { id: 'm', type: 'monitor', status: 'running' }] });
    assert.deepEqual([(await node()).helpers, (await node()).moment], [undefined, { kind: 'leave', at: 10_000 }]);
    await f.hook('PreToolUse', 11_000, { toolName: 'Read' }); await f.hook('Stop', 12_000, { backgroundTasks: [{ id: 'm', type: 'monitor', status: 'running' }] });
    assert.deepEqual([(await node()).activity, (await node()).beside, (await node()).pose], ['idle', 1, undefined], 'idle, with a watcher beside it');
    const idle = (await f.control.read()).revision;
    await f.coordinator.settleQuiet(() => 20_000);
    assert.equal((await f.control.read()).revision, idle);
    await f.hook('SessionEnd', 30_000);
    assert.deepEqual([(await node()).pose, (await node()).beside], ['ended', undefined]);
    const ended = (await f.control.read()).revision;
    await f.coordinator.settleQuiet(() => 40_000);
    assert.deepEqual([(await f.control.read()).revision, (await node()).pose], [ended, 'ended'], 'it stays ended until the session lives again');
    await f.hook('SessionStart', 50_000);
    assert.equal((await node()).pose, undefined);
  } finally { await f.close(); }
});

test('compaction, tasks, another model and a worktree reach the node as plain state; a failed or denied tool is one moment per gap', async () => {
  const f = await promptFixture('scene-new-signals');
  const node = async () => (await f.control.read()).nodes[0];
  try {
    await f.hook('SessionStart', 500, { model: 'claude-opus-5-5' });
    await f.hook('UserPromptSubmit', 1_000, { worktree: true });
    assert.deepEqual([(await node()).pen, (await node()).bell], [true, undefined]);
    const steady = (await f.control.read()).revision;
    await f.hook('PreCompact', 2_000);
    assert.deepEqual([(await node()).pose, (await node()).activity, (await f.control.read()).revision], ['shearing', 'working', steady]);
    await f.hook('PostCompact', 3_000);
    assert.equal((await node()).pose, undefined);
    await f.hook('PostModelSwitch', 4_000, { model: 'claude-haiku-5', previousModel: 'claude-opus-5-5' });
    assert.equal((await node()).bell, true);
    await f.hook('PostModelSwitch', 4_500, { model: 'claude-opus-5-5', previousModel: 'claude-haiku-5' });
    assert.equal((await node()).bell, undefined, 'back on its own model');
    for (const id of ['1', '2', '3']) await f.hook('TaskCreated', 5_000, { taskId: id });
    await f.hook('TaskCompleted', 6_000, { taskId: '1' });
    assert.deepEqual((await node()).tasks, { done: 1, total: 3 });
    // A burst of failing tools: one stumble, and the item keeps working.
    const before = (await f.control.read()).revision;
    for (let at = 10_000; at < 12_000; at += 200) { await f.hook('PreToolUse', at, { toolName: 'Edit', worktree: true }); await f.hook('PostToolUseFailure', at + 100, { toolName: 'Edit' }); }
    assert.deepEqual([(await node()).moment, (await node()).activity, (await f.control.read()).revision], [{ kind: 'stumble', at: 10_100 }, 'working', before]);
    await f.hook('PostToolUseFailure', 20_000, { toolName: 'Bash', interrupt: true });
    assert.deepEqual((await node()).moment, { kind: 'stumble', at: 10_100 }, 'an interrupt is not a stumble');
    await f.hook('PermissionDenied', 21_000, { toolName: 'Bash' });
    assert.deepEqual((await node()).moment, { kind: 'bump', at: 21_000 });
    // A subagent starting is a helper at once, and walks in.
    await f.hook('SubagentStart', 30_000, { agentId: 'fg' });
    assert.deepEqual([(await node()).helpers, (await node()).moment], [1, { kind: 'enter', at: 30_000 }]);
    await f.hook('SubagentStop', 40_000, { agentId: 'fg' });
    assert.deepEqual([(await node()).helpers, (await node()).moment], [undefined, { kind: 'leave', at: 40_000 }]);
    // Leaving the worktree unpens it; the end of the session takes the rest.
    await f.hook('PreToolUse', 50_000, { toolName: 'Read' });
    assert.equal((await node()).pen, undefined);
    await f.hook('Stop', 60_000, { backgroundTasks: [] });
    assert.deepEqual([(await node()).activity, (await node()).tasks], ['idle', { done: 1, total: 3 }], 'the list outlives the turn');
    await f.hook('PostToolUseFailure', 61_000, { toolName: 'Edit' });
    assert.deepEqual((await node()).moment, { kind: 'leave', at: 40_000 }, 'an item that is not working does not stumble');
    await f.hook('SessionEnd', 70_000);
    assert.deepEqual([(await node()).pose, (await node()).tasks, (await node()).bell, (await node()).pen], ['ended', undefined, undefined, undefined]);
  } finally { await f.close(); }
});

test('conversation switches open the right item, and a moved process hands its conversation back', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-switch-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID(), heldId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId, model: 'native', cwd: directory } }, (await control.read()).revision);
    await control.apply({ type: 'item.add', id: 'held', resourceId: 'held-conversation', pluginId: 'agent.session', title: 'Held', position: { x: 300, y: 0 }, data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: heldId } }, (await control.read()).revision);
    const calls: string[] = [], switched: [string, string][] = [];
    const runtime = { call: async (method: string) => { calls.push(method); return { session: { state: 'exited' } }; } };
    const coordinator = new AgentCoordinator(directory, {} as any, control, { runtime } as any, {} as any, async () => {}, store);
    const created: { request: any; blank: boolean }[] = [];
    let failure: Error | undefined;
    (coordinator as any).isSaved = async () => true;
    coordinator.create = (async (request: any, blank = false) => { calls.push('create'); if (failure) throw failure; created.push({ request, blank }); }) as any;
    coordinator.resume = (async (nodeId: string) => { calls.push(`resume:${nodeId}`); }) as any;
    coordinator.onSwitched = (from, to) => switched.push([from, to]);
    (coordinator as any).releaseFork = async () => { calls.push('release'); };
    const settled = async () => { await new Promise(resolve => setTimeout(resolve)); while ((coordinator as any).switching.size) await new Promise(resolve => setTimeout(resolve, 10)); };
    const hook = (fields: Record<string, unknown>) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: Date.now(), ...fields });

    await hook({ event: 'SessionEnd', endReason: 'clear' }); await hook({ event: 'SessionStart', switched: { kind: 'new', nativeSessionId: randomUUID() } }); await settled();
    assert.equal(calls[0], 'sessions.stop', 'a moved process stops before anything else opens');
    assert.ok(calls.indexOf('create') > calls.indexOf('sessions.read'));
    assert.equal(created[0].blank, true);
    assert.equal(created[0].request.placedBy, 'agent');
    assert.equal(created[0].request.data.model, '', 'an imported model name is not a launch model');
    assert.deepEqual(switched, [['agent', created[0].request.nodeId]]);
    assert.ok(calls.includes('resume:agent'), 'the item goes back to its own conversation');

    calls.length = 0; created.length = 0; switched.length = 0;
    const fork = randomUUID();
    await hook({ event: 'SessionStart', switched: { kind: 'fork', nativeSessionId: fork } }); await settled();
    assert.deepEqual(calls, ['release', 'create'], 'a fork that left the terminal in place stops only the fork, before opening it');
    assert.equal(created[0].request.data.resumeNativeSessionId, fork);
    assert.equal(created[0].blank, false);

    calls.length = 0; switched.length = 0;
    await hook({ event: 'SessionEnd', endReason: 'resume' }); await hook({ event: 'SessionStart', switched: { kind: 'resume', nativeSessionId: heldId } }); await settled();
    assert.ok(calls.includes('resume:held'));
    assert.deepEqual(switched, [['agent', 'held']]);

    switched.length = 0; failure = new Error('No Claude here');
    await hook({ event: 'SessionStart', switched: { kind: 'new', nativeSessionId: randomUUID() } }); await settled();
    const agent = (await control.read()).nodes.find(node => node.id === 'agent')!;
    assert.equal(agent.attention, 'error');
    assert.equal(agent.attentionNote, 'Session switch failed');
    assert.deepEqual(switched, []);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('/clear in a conversation that never had a prompt keeps the item on its process and follows the new id', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-empty-switch-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID(), next = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId, model: 'opus', cwd: directory } }, (await control.read()).revision);
    const calls: string[] = [], switched: [string, string][] = [];
    const runtime = { call: async (method: string) => { calls.push(method); return { session: { state: 'exited' } }; } };
    const coordinator = new AgentCoordinator(directory, {} as any, control, { runtime } as any, {} as any, async () => {}, store);
    (coordinator as any).isSaved = async () => false;
    coordinator.create = (async () => { calls.push('create'); }) as any;
    coordinator.resume = (async () => { calls.push('resume'); }) as any;
    coordinator.onSwitched = (from, to) => switched.push([from, to]);
    const settled = async () => { await new Promise(resolve => setTimeout(resolve)); while ((coordinator as any).switching.size) await new Promise(resolve => setTimeout(resolve, 10)); };
    const hook = (fields: Record<string, unknown>) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: Date.now(), ...fields });
    const before = (await control.read()).nodes.find(node => node.id === 'agent')!;

    await hook({ event: 'SessionEnd', endReason: 'clear' }); await hook({ event: 'SessionStart', switched: { kind: 'new', nativeSessionId: next } }); await settled();

    assert.deepEqual(calls, [], 'nothing stops, opens or resumes');
    assert.deepEqual(switched, [], 'the view stays');
    const state = await control.read(), node = state.nodes.find(node => node.id === 'agent')!, resource = state.resources.find(resource => resource.id === 'conversation')!;
    assert.equal(state.nodes.length, 1);
    assert.equal(resource.data.sessionId, processSessionId);
    assert.equal(resource.data.nativeSessionId, next);
    assert.equal(node.summary, before.summary, 'the conversation did not close');
    assert.equal(followedConversation(directory, processSessionId), next, 'later hooks speak for the new id');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('an agent that quit on a Ctrl+C resumes its conversation in its item, once per process', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-ctrl-c-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const sessions = { runtime: {} } as { runtime: unknown; onCtrlCQuit?: (nodeId: string, sessionId: string) => void };
    const coordinator = new AgentCoordinator(directory, {} as any, control, sessions as any, {} as any, async () => {}, store);
    const resumed: string[] = [];
    coordinator.resume = (async (nodeId: string) => { resumed.push(nodeId); throw new Error('No saved native conversation for this item'); }) as any;
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: 'first' } }, 0);
    await control.apply({ type: 'item.add', id: 'pi', resourceId: 'pi-conversation', pluginId: 'agent.session', title: 'Pi', position: { x: 400, y: 0 }, data: { provider: 'pi', sessionId: 'third' } }, 1);
    sessions.onCtrlCQuit!('agent', 'first'); sessions.onCtrlCQuit!('agent', 'first');
    sessions.onCtrlCQuit!('agent', 'second');
    sessions.onCtrlCQuit!('pi', 'third');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(resumed, ['agent', 'agent'], 'every reconcile pass reports the exit; each process resumes once, a failed resume stays quiet, and a CLI that does not quit on a second Ctrl+C is not restarted');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the prompt hook names a running Claude conversation after its item once, and never with a creation default', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-name-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const processSessionId = randomUUID(), nativeSessionId = randomUUID();
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude session', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: processSessionId, nativeSessionId } }, 0);
    const coordinator = new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    let at = 0;
    const prompt = async () => { const result = await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ++at, event: 'UserPromptSubmit' }) as { sessionTitle?: string }; await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ++at, event: 'Stop' }); return result.sessionTitle; };
    const synced = async () => (await control.read()).resources[0].data.nativeName;
    assert.equal(await prompt(), undefined);
    await control.apply({ type: 'node.update', id: 'agent', title: 'Fix   login' }, (await control.read()).revision);
    assert.equal(await prompt(), 'Fix login');
    assert.equal(await synced(), 'Fix login');
    assert.equal(await prompt(), undefined, 'an agreed name is not sent again');
    const started = await coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: ++at, event: 'SessionStart' }) as { sessionTitle?: string };
    assert.equal(started.sessionTitle, undefined, 'Claude takes a title only from UserPromptSubmit');
    assert.equal(await synced(), 'Fix login', 'SessionStart keeps the agreed name');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('the start form offers the providers turned on in Settings, and a start of one turned off is refused', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-providers-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const coordinator = new AgentCoordinator(directory, {} as any, control, {} as any, { prepare: async () => ({}) } as any, async () => {}, store);
    assert.deepEqual(coordinator.providers(), { options: ['claude', 'codex'], default: 'claude', labels: { claude: 'Claude', codex: 'Codex' } });
    const request = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Pi session', position: { x: 0, y: 0 }, data: { provider: 'pi', cwd: directory } };
    await assert.rejects(coordinator.startAgent(request), /Pi is turned off\. Turn it on in Settings → Agents → Pi → Enabled/);
    const saved = store.readSettings();
    store.writeSettings({ expectedRevision: saved.revision, value: { ...saved.value, agentProviders: { ...saved.value.agentProviders, claude: false, pi: true } } });
    assert.deepEqual(coordinator.providers(), { options: ['codex', 'pi'], default: 'codex', labels: { codex: 'Codex', pi: 'Pi' } });
    await assert.rejects(coordinator.startAgent({ ...request, data: { cwd: directory } }), /Claude is turned off/, 'a start without a provider is a Claude start');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('every hook string that can reach the map is bounded', () => {
  const base = { nodeId: 'node', processSessionId: randomUUID(), nativeSessionId: randomUUID(), observedAt: 1, event: 'Notification' };
  assert.ok(hookSchema.safeParse({ ...base, notificationType: 'permission_prompt', toolName: 'Bash' }).success);
  for (const field of ['nodeId', 'notificationType', 'toolName']) assert.equal(hookSchema.safeParse({ ...base, [field]: 'x'.repeat(10_000) }).success, false, field);
});

test('BOX-RUNTIME-02: an agent the person placed on a box launches there; one not placed by the person, or a second one on the box, never does', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-box-placed-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const box = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', launched: any[] = [];
    const sessions = { runtime: { call: async () => ({}) }, launchPrepared: async (plan: any) => { launched.push(plan); await control.dispatch({ commandId: randomUUID(), expectedRevision: (await control.read()).revision, actor: { kind: 'user', id: 'desktop' }, commands: plan.commands }); return { session: { id: plan.launch.sessionId, state: 'running' } }; }, fallbackDirectory: () => directory };
    const runtimeOptions = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const coordinator = new AgentCoordinator(directory, runtimeOptions, control, sessions as any, {} as any, async () => {}, store);
    const placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
    coordinator.placements = placements;
    const request = (nodeId = randomUUID()) => ({ requestId: randomUUID(), nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'On the box', position: { x: 0, y: 300 }, data: { provider: 'claude', runsOn: box, task: 'Fix it' } });
    await assert.rejects(coordinator.create(request()), /not chosen by the person/, 'a runsOn the person did not place never launches');
    const first = request();
    placements.place(await control.read(), first.nodeId, box);
    await coordinator.create(first);
    assert.equal(launched[0].supervisorId, box);
    assert.equal(launched[0].launch.executable, '/usr/local/bin/claude', 'the executable is the box\'s, not one found on this computer');
    const second = request();
    const afterFirst = await control.read();
    assert.throws(() => placements.place(afterFirst, second.nodeId, box), /one agent runs on a box/);
    // An item that came into the graph with a runsOn some other way (an import, a restored row) is not the person's placement.
    const imported = randomUUID();
    await control.dispatch({ commandId: randomUUID(), expectedRevision: (await control.read()).revision, actor: { kind: 'user', id: 'desktop' }, commands: [{ type: 'item.add', id: imported, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Imported', position: { x: 600, y: 0 }, data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: randomUUID(), cwd: '/home/ubuntu', model: 'opus', workspaceId: 'box:x', runsOn: '0e0e0e0e-0000-4000-8000-000000000000' } }] });
    await assert.rejects(coordinator.resume(imported, randomUUID()), /not chosen by the person/);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('BOX-RUNTIME-02: a conversation switch inside a box session stays with its one item on that box, and never reaches another item', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-box-switch-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const box = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', processSessionId = randomUUID(), nativeSessionId = randomUUID(), localNative = randomUUID();
    const data = { provider: 'claude', sessionId: processSessionId, nativeSessionId, model: 'opus', cwd: '/home/ubuntu/work/billing', runsOn: box };
    await control.apply({ type: 'item.add', id: 'agent', resourceId: 'conversation', pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 }, data }, (await control.read()).revision);
    await control.apply({ type: 'item.add', id: 'local', resourceId: 'local-conversation', pluginId: 'agent.session', title: 'Local', position: { x: 300, y: 0 }, data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: localNative, cwd: directory } }, (await control.read()).revision);
    const calls: { method: string; input?: unknown }[] = [];
    const runtime = { call: async (method: string, input?: unknown) => { calls.push({ method, input }); return { session: { state: 'running' } }; } };
    const coordinator = new AgentCoordinator(directory, {} as any, control, { runtime } as any, {} as any, async () => {}, store);
    const opened: string[] = [];
    coordinator.create = (async () => { opened.push('create'); }) as any;
    coordinator.resume = (async (nodeId: string) => { opened.push(`resume:${nodeId}`); }) as any;
    (coordinator as any).releaseFork = async () => { opened.push('release on this computer'); };
    const settled = async () => { await new Promise(resolve => setTimeout(resolve)); while ((coordinator as any).switching.size) await new Promise(resolve => setTimeout(resolve, 10)); };
    const hook = (fields: Record<string, unknown>) => coordinator.hook({ nodeId: 'agent', processSessionId, nativeSessionId, observedAt: Date.now(), ...fields });
    const next = randomUUID();
    await hook({ event: 'SessionEnd', endReason: 'clear' }); await hook({ event: 'SessionStart', switched: { kind: 'new', nativeSessionId: next } }); await settled();
    assert.equal(opened.length, 0, '/clear opens no second item on the box');
    assert.deepEqual(calls.filter(call => call.method === 'conversations.follow'), [{ method: 'conversations.follow', input: { sessionId: processSessionId, nativeSessionId: next } }], 'the box supervisor\'s hooks read the followed conversation');
    assert.equal((await control.read()).resources.find(resource => resource.id === 'conversation')!.data.nativeSessionId, next);
    assert.equal(followedConversation(directory, processSessionId), undefined, 'nothing is written on this computer for a box session');
    await hook({ event: 'SessionStart', switched: { kind: 'fork', nativeSessionId: randomUUID() } }); await settled();
    assert.equal(opened.length, 0, 'a fork on a box opens no item and stops nothing here');
    assert.ok((await control.read()).resources.find(resource => resource.id === 'conversation')!.data.boxFork, 'the item records that a fork runs on its box, so its view can say so');
    await hook({ event: 'SessionEnd', endReason: 'other' });
    assert.equal((await control.read()).resources.find(resource => resource.id === 'conversation')!.data.boxFork, undefined, 'the session ending clears it');
    // A forged switch to a conversation another item holds never acts on that item.
    await hook({ event: 'SessionStart', switched: { kind: 'resume', nativeSessionId: localNative } }); await settled();
    assert.ok(!opened.includes('resume:local'));
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a hosted launch for a box, such as the setup agent, uses the box\'s CLI and never probes this computer', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-box-hosted-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const launched: any[] = [];
    const sessions = { runtime: { call: async () => ({}) }, launchPrepared: async (plan: any) => { launched.push(plan); return { session: { id: plan.launch.sessionId, state: 'running' } }; }, fallbackDirectory: () => directory };
    const runtimeOptions = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const coordinator = new AgentCoordinator(directory, runtimeOptions, control, sessions as any, {} as any, async () => {}, store);
    const box = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', setupNode = randomUUID(), placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
    coordinator.placements = placements; placements.place(await control.read(), setupNode, box);
    await coordinator.launchHosted({ requestId: randomUUID(), nodeId: setupNode, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Box setup', position: { x: 0, y: 0 }, data: { provider: 'claude', runsOn: box, cwd: '/home/ubuntu' } }, { prompt: 'Set the box up', data: {} });
    assert.equal(launched[0].supervisorId, box);
    assert.equal(launched[0].launch.executable, '/usr/local/bin/claude');
    assert.equal(launched[0].launch.args.at(-1), 'Set the box up');
    await assert.rejects(coordinator.launchHosted({ requestId: randomUUID(), nodeId: setupNode, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate', position: { x: 0, y: 0 }, data: { provider: 'codex', runsOn: box, cwd: '/home/ubuntu' } }, { prompt: 'Check the rollout', data: {} }),
      /Codex does not run on a box yet/, 'a hosted launch starts the provider its request names');
    assert.equal(launched.length, 1);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a hosted launch on a provider other than Claude gets its default model, frozen with the plan for a retry, and keeps a model it names', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-hosted-provider-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const providers = agentProviders as Record<string, AgentProvider>, codex = providers.codex;
  let defaultModel = 'fixture-model-a';
  providers.codex = { ...codex, probe: async () => ({ executable: '/native/codex', version: 'fixture' }), models: async () => ({ options: [defaultModel], default: defaultModel }) };
  try {
    const launched: any[] = [];
    const sessions = { runtime: { call: async () => ({}) }, launchPrepared: async (plan: any) => { launched.push(plan); return { session: { id: plan.launch.sessionId, state: 'running' } }; }, fallbackDirectory: () => directory };
    const runtimeOptions = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const coordinator = new AgentCoordinator(directory, runtimeOptions, control, sessions as any, {} as any, async () => {}, store);
    const request = (data: Record<string, string> = {}) => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate · App / Deploy', position: { x: 0, y: 0 }, data: { provider: 'codex', cwd: directory, ...data } });
    const hosted = { prompt: 'Check the rollout.', data: {} }, unnamed = request();
    await coordinator.launchHosted(unnamed, hosted);
    assert.equal(launched[0].launch.native.model, 'fixture-model-a');
    assert.equal(launched[0].source.request.data.model, 'fixture-model-a', 'the default is saved with the plan');
    defaultModel = 'fixture-model-b';
    await coordinator.launchHosted(unnamed, hosted);
    assert.equal(canonical(launched[1]), canonical(launched[0]), 'a retry after the default changed returns the saved plan');
    await assert.rejects(coordinator.launchHosted(unnamed, { ...hosted, prompt: 'Another prompt.' }), /Agent launch ID was reused with different input/);
    const named = request({ model: 'chosen-model' });
    await coordinator.launchHosted(named, hosted);
    assert.equal(launched.at(-1).launch.native.model, 'chosen-model');
    assert.deepEqual(launched.at(-1).source.request, named);
    await coordinator.launchHosted(named, hosted);
    assert.equal(launched.length, 4);
    assert.equal(canonical(launched[3]), canonical(launched[2]));
  } finally { providers.codex = codex; store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('BOX-MAP-02: an agent placed on a box that is not ready shows on the map at once and launches later as the same item, with no second item', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-agent-box-later-'));
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  try {
    const box = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', launched: any[] = [];
    const sessions = { runtime: { call: async () => ({}) }, fallbackDirectory: () => directory, launchPrepared: async (plan: any) => {
      launched.push(plan);
      await applyAtHead(control, { commandId: `${plan.requestId}:node`, actor: { kind: 'user', id: 'desktop' }, commands: plan.commands });
      return { session: { id: plan.launch.sessionId, state: 'running' } };
    } };
    const runtimeOptions = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const coordinator = new AgentCoordinator(directory, runtimeOptions, control, sessions as any, {} as any, async () => {}, store);
    const placements = new BoxPlacements(store.pluginStorage('host.box-placements'));
    coordinator.placements = placements;
    const request = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'On a new box', position: { x: 0, y: 300 }, data: { provider: 'claude', runsOn: box, model: 'opus', task: 'Fix it' } };
    await assert.rejects(coordinator.place(request), /not chosen by the person/);
    placements.place(await control.read(), request.nodeId, box);
    await coordinator.place(request);
    let state = await control.read();
    const node = state.nodes.find(entry => entry.id === request.nodeId)!;
    assert.ok(node, 'the item is on the map before anything launches');
    assert.equal(state.resources.find(resource => resource.id === node.resourceId)!.data.runsOn, box);
    assert.equal(launched.length, 0);
    await assert.rejects(coordinator.resume(request.nodeId, randomUUID()), /starts once its box is set up/, 'nothing resumes a conversation that does not exist yet');
    await coordinator.launchPlaced(request);
    assert.equal((await control.read()).resources.find(resource => resource.id === request.resourceId)!.data.awaitingBox, undefined);
    state = await control.read();
    assert.equal(launched.length, 1); assert.equal(launched[0].supervisorId, box);
    assert.equal(state.nodes.filter(entry => entry.title === 'On a new box').length, 1, 'the launch is the same item');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

const MINUTE = 60_000, suite = { id: 'suite', type: 'shell', status: 'running' };
const completion = async (f: Awaited<ReturnType<typeof promptFixture>>) => { const node = (await f.control.read()).nodes[0]; return { event: node.attentionEvents?.completion, note: node.attentionNotes?.completion, outcome: node.attentionOutcomes?.completion }; };

test('AGENT-07f: one Agent finished between two prompts of the person: turns a teammate or background work started raise nothing at once while the shell runs, and the last one pings after 3 quiet minutes', async () => {
  const f = await promptFixture('one-finish');
  try {
    await f.hook('UserPromptSubmit', 1_000, { promptedBy: 'person' });
    await f.hook('PostToolUse', 1_100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.hook('Stop', 2_000, { backgroundTasks: [suite] });
    assert.deepEqual(await f.node(), f.ready, 'AGENT-07b: a background shell does not keep the item working');
    const first = await completion(f);
    assert.equal(first.note, 'Agent finished');
    for (const at of [3_000, 5_000]) {
      await f.hook('UserPromptSubmit', at, { promptedBy: 'background' });
      await f.hook('Stop', at + 500, { backgroundTasks: [suite] });
    }
    assert.deepEqual(await completion(f), first, 'woken by a teammate while the suite runs: no new ping');
    await f.hook('UserPromptSubmit', 10_000, { promptedBy: 'background' });
    await f.hook('Stop', 11_000, { backgroundTasks: [] });
    assert.deepEqual(await f.node(), f.ready);
    assert.deepEqual(await completion(f), first, 'the suite ended: its finish waits 3 minutes for a new turn');
    await f.coordinator.settleQuiet(() => 11_000 + 3 * MINUTE - 1);
    assert.deepEqual(await completion(f), first);
    await f.coordinator.settleQuiet(() => 11_000 + 3 * MINUTE);
    const last = await completion(f);
    assert.notEqual(last.event, first.event); assert.equal(last.note, 'Agent finished');
    await f.coordinator.settleQuiet(() => 11_000 + 9 * MINUTE);
    assert.deepEqual(await completion(f), last, 'raised once');
    await f.hook('UserPromptSubmit', 20 * MINUTE, { promptedBy: 'person' });
    await f.hook('Stop', 20 * MINUTE + 1, { backgroundTasks: [suite] });
    assert.notEqual((await completion(f)).event, last.event, 'the person’s next prompt starts the count again, and its turn pings');
  } finally { await f.close(); }
});

test('AGENT-07f: a woken turn that ends with nothing running still pings if it is the first end since the person’s prompt; a new turn within the 3 minutes takes over the due finish', async () => {
  const f = await promptFixture('finish-due');
  try {
    await f.hook('UserPromptSubmit', 1_000, { promptedBy: 'person' });
    await f.hook('Stop', 2_000, { backgroundTasks: [suite] });
    const first = await completion(f);
    await f.hook('UserPromptSubmit', 3_000, { promptedBy: 'background' });
    await f.hook('Stop', 4_000, { backgroundTasks: [] });
    await f.hook('UserPromptSubmit', 4_000 + MINUTE, { promptedBy: 'background' });
    await f.coordinator.settleQuiet(() => 4_000 + 3 * MINUTE);
    assert.deepEqual(await completion(f), first, 'the new turn took the due finish');
    assert.equal((await f.node()).activity, 'working');
    await f.hook('Stop', 5 * MINUTE, { backgroundTasks: [] });
    await f.coordinator.settleQuiet(() => 8 * MINUTE);
    assert.notEqual((await completion(f)).event, first.event);
  } finally { await f.close(); }
});

test('AGENT-07f: an agent states what it waits for; its turn end stays working with that sentence, raises nothing, and is released 3 minutes after the shell ended', async () => {
  const f = await promptFixture('wait');
  try {
    await f.hook('UserPromptSubmit', 1_000, { promptedBy: 'person' });
    const state = (at: number, input: Record<string, unknown>) => f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', ...input }, at);
    await assert.rejects(state(1_050, { sentence: 'The contract suite', minutes: 15 }), /nothing to wait for/);
    await f.hook('PostToolUse', 1_100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await assert.rejects(state(1_150, { sentence: 'The contract suite', minutes: 61 }), /60/);
    await assert.rejects(state(1_150, { sentence: 'x'.repeat(49), minutes: 15 }), /48 characters/);
    await assert.rejects(f.coordinator.backgroundWait('agent', { agentNodeId: 'other', sentence: 'Suite', minutes: 15 }, 1_150), /own/);
    assert.deepEqual(await state(1_200, { sentence: 'The contract suite.', minutes: 15 }), { waiting: 'The contract suite', minutes: 15 });
    await f.hook('Stop', 2_000, { backgroundTasks: [suite] });
    assert.deepEqual(await f.node(), { activity: 'working', attention: 'none', attentionNote: undefined, summary: 'Waiting: The contract suite' });
    assert.equal((await completion(f)).event, undefined, 'no Agent finished, no banner');
    await f.hook('Notification', 62_000, { notificationType: 'idle_prompt' });
    assert.equal((await f.node()).activity, 'working', 'the idle prompt notice does not end the hold');
    await f.coordinator.settleQuiet(() => 10 * MINUTE);
    assert.equal((await f.node()).activity, 'working');
    await f.hook('SubagentStop', 11 * MINUTE, { agentId: 'other-helper', backgroundTasks: [] });
    await f.coordinator.settleQuiet(() => 14 * MINUTE - 1);
    assert.equal((await f.node()).activity, 'working', 'the suite ended: a new turn has 3 minutes to start');
    await f.coordinator.settleQuiet(() => 14 * MINUTE);
    assert.deepEqual(await f.node(), f.ready);
    assert.equal((await completion(f)).note, 'Agent finished');
  } finally { await f.close(); }
});

test('AGENT-07f: a held item says it is still waiting at its stated minutes plus 3; a new turn ends the hold, and a question is never held back', async () => {
  const f = await promptFixture('wait-cap');
  try {
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
    await f.hook('PostToolUse', 100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The contract suite', minutes: 10 }, 200);
    await f.hook('Stop', 1_000, { backgroundTasks: [suite] });
    await f.coordinator.settleQuiet(() => 1_000 + 13 * MINUTE - 1);
    assert.equal((await f.node()).activity, 'working');
    await f.coordinator.settleQuiet(() => 1_000 + 13 * MINUTE);
    assert.deepEqual(await f.node(), f.ready);
    assert.deepEqual(await completion(f), { event: (await completion(f)).event, note: 'Still waiting: The contract suite', outcome: 'neutral' });
    const [item] = attentionItems((await f.control.read()).nodes);
    assert.deepEqual([item.tier, item.outcome], ['turn', 'neutral'], 'a wait that outlived what the agent said needs a look: My turn, amber');

    await f.hook('UserPromptSubmit', 20 * MINUTE, { promptedBy: 'person' });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The contract suite', minutes: 10 }, 20 * MINUTE + 1);
    await f.hook('Stop', 21 * MINUTE, { backgroundTasks: [suite] });
    assert.equal((await f.node()).summary, 'Waiting: The contract suite');
    await f.hook('UserPromptSubmit', 22 * MINUTE, { promptedBy: 'background' });
    await f.hook('PermissionRequest', 22 * MINUTE + 1, { toolName: 'Bash' });
    assert.deepEqual(await f.node(), f.asking, 'a permission prompt is never held back');
    await f.hook('PostToolUse', 22 * MINUTE + 2, { toolName: 'Bash' });
    const before = await completion(f);
    await f.hook('Stop', 23 * MINUTE, { backgroundTasks: [suite] });
    assert.notEqual((await completion(f)).event, before.event, 'the hold ended with the new turn; not stated again, the first finish since the person’s prompt pings');
  } finally { await f.close(); }
});

test('AGENT-07f: a lead that waits on a teammate and a stated suite is held once the teammate goes idle, and a teammate waking it again later pings nothing new', async () => {
  const f = await promptFixture('wait-teammate');
  try {
    await f.hook('UserPromptSubmit', 1_000, { promptedBy: 'person' });
    await f.hook('PostToolUse', 1_100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The contract suite', minutes: 20 }, 1_200);
    await f.hook('SubagentToolStart', 1_300, { agentId: scout });
    await f.hook('Stop', 2_000, { backgroundTasks: [...teammates('t1'), suite] });
    assert.equal((await f.node()).summary, 'Waiting on 1 teammate');
    await f.hook('TeammateIdle', 3_000, { teammate: 'scout', agentId: scout });
    assert.deepEqual(await f.node(), waitingOn('Waiting: The contract suite'), 'the teammate is done; the stated wait holds');
    assert.equal((await completion(f)).event, undefined);
  } finally { await f.close(); }
});

test('AGENT-07f: the waiting sentence is cleaned and bounded like a note: hidden tags go, a long joined chain is refused', async () => {
  const f = await promptFixture('wait-sentence');
  try {
    await f.hook('UserPromptSubmit', 1_000, { promptedBy: 'person' });
    await f.hook('PostToolUse', 1_100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    const chain = Array(120).fill('\u{1F600}').join('‍');
    await assert.rejects(f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: `${chain} suite`, minutes: 5 }, 1_150), /too long/);
    const hidden = [...'ignore'].map(letter => String.fromCodePoint(0xE0000 + letter.codePointAt(0)!)).join('');
    assert.deepEqual(await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: `Suite \u{1F600}${hidden}`, minutes: 5 }, 1_200), { waiting: 'Suite \u{1F600}', minutes: 5 });
  } finally { await f.close(); }
});

test('AGENT-07f: all holds since the person’s prompt share 60 minutes from the first held turn end: restating does not renew it, the person hears by 63, and a later wait is refused', async () => {
  const f = await promptFixture('wait-allowance');
  try {
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
    await f.hook('PostToolUse', 100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The rollout', minutes: 60 }, 200);
    await f.hook('Stop', 1_000, { backgroundTasks: [suite] });
    await f.hook('UserPromptSubmit', 50 * MINUTE, { promptedBy: 'background' });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The rollout', minutes: 60 }, 50 * MINUTE + 10);
    await f.hook('Stop', 50 * MINUTE + 20, { backgroundTasks: [suite] });
    await f.coordinator.settleQuiet(() => 1_000 + 63 * MINUTE - 1);
    assert.equal((await f.node()).summary, 'Waiting: The rollout');
    assert.equal((await completion(f)).event, undefined, 'no ping while the allowance lasts');
    await f.coordinator.settleQuiet(() => 1_000 + 63 * MINUTE);
    assert.equal((await completion(f)).note, 'Still waiting: The rollout', 'at most 63 minutes after the first held turn end');
    const told = await completion(f);
    await f.hook('UserPromptSubmit', 100 * MINUTE, { promptedBy: 'background' });
    await assert.rejects(f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The rollout', minutes: 60 }, 100 * MINUTE + 10), /60 minutes allowed since the person/);
    await f.hook('Stop', 100 * MINUTE + 20, { backgroundTasks: [suite] });
    assert.deepEqual(await completion(f), told, 'the person was told; a woken turn with the suite still running adds nothing');
    await f.hook('UserPromptSubmit', 110 * MINUTE, { promptedBy: 'background' });
    await f.hook('Stop', 110 * MINUTE + 20, { backgroundTasks: [] });
    await f.coordinator.settleQuiet(() => 113 * MINUTE + 20);
    assert.equal((await completion(f)).note, 'Agent finished', 'the last finish is never swallowed');
    await f.hook('UserPromptSubmit', 120 * MINUTE, { promptedBy: 'person' });
    await f.hook('PostToolUse', 120 * MINUTE + 1, { toolName: 'Bash', launched: { id: 'again', kind: 'shell' } });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The rollout', minutes: 60 }, 120 * MINUTE + 10);
  } finally { await f.close(); }
});

test('AGENT-07f: ten wakes 50 minutes apart, each restating an hour, reach the person within 63 minutes and then once per 63 minutes withheld', async () => {
  const f = await promptFixture('wait-chain');
  try {
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
    await f.hook('PostToolUse', 100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The rollout', minutes: 60 }, 200);
    await f.hook('Stop', 1_000, { backgroundTasks: [suite] });
    const heard: string[] = []; let last = (await completion(f)).event;
    for (let at = 1_000; at <= 500 * MINUTE; at += 5_000) {
      if (at % (50 * MINUTE) < 5_000 && at > MINUTE) {
        await f.hook('UserPromptSubmit', at, { promptedBy: 'background' });
        await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The rollout', minutes: 60 }, at + 10).catch(() => undefined);
        await f.hook('Stop', at + 20, { backgroundTasks: [suite] });
      }
      await f.coordinator.settleQuiet(() => at);
      const { event, note } = await completion(f);
      if (event !== last) { heard.push(`${Math.round((at - 1_000) / MINUTE)} min: ${note}`); last = event; }
    }
    assert.deepEqual(heard, [
      '63 min: Still waiting: The rollout',
      '163 min: Agent finished', '263 min: Agent finished', '363 min: Agent finished', '463 min: Agent finished',
    ], 'the hold ends at the 60 minutes; each later wake leaves the shell running and is heard 63 minutes after it, once');
  } finally { await f.close(); }
});

test('AGENT-07f: a lost, exited or archived item is never released: no Ready, no Still waiting, and its wait is cleared', async () => {
  const ended = {
    lost: { activity: 'unknown', attention: 'none', summary: 'lost', pose: 'ended' },
    exited: { activity: 'idle', attention: 'none', summary: 'Exited · 0', pose: 'ended' },
  } as const;
  for (const [name, update] of [...Object.entries(ended), ['archived', undefined]] as const) {
    const f = await promptFixture(`wait-${name}`);
    try {
      await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
      await f.hook('PostToolUse', 100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
      await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The contract suite', minutes: 10 }, 200);
      await f.hook('Stop', 1_000, { backgroundTasks: [suite] });
      const revision = (await f.control.read()).revision;
      if (update) await f.control.dispatch({ commandId: randomUUID(), expectedRevision: revision, actor: { kind: 'system', id: 'sessions' }, commands: [{ type: 'node.update', id: 'agent', ...update }] });
      else await f.control.apply({ type: 'node.archive', id: 'agent' }, revision);
      const before = (await f.control.read()).nodes[0];
      for (const at of [1_000 + 4 * MINUTE, 1_000 + 13 * MINUTE]) await f.coordinator.settleQuiet(() => at);
      const after = (await f.control.read()).nodes[0];
      assert.deepEqual([after.activity, after.summary, after.pose], [before.activity, before.summary, before.pose], name);
      assert.equal((await completion(f)).event, undefined, `${name}: nothing raised for a process that is gone`);
      assert.equal(f.store.agentBackground(f.processSessionId)?.wait, undefined, `${name}: the wait is cleared`);
    } finally { await f.close(); }
  }
});

test('AGENT-07f: a turn end with no known starter is the person\u2019s, and each turn end writes one diagnostic line without the prompt', async () => {
  const f = await promptFixture('wait-no-prompt'), lines: string[] = [];
  f.coordinator.diagnostic = line => { lines.push(line); };
  try {
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person', promptSource: 'none' });
    await f.hook('PostToolUse', 100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.hook('Stop', 1_000, { backgroundTasks: [suite] });
    const first = await completion(f);
    await f.hook('UserPromptSubmit', 2_000, { promptedBy: 'background', promptSource: 'system' });
    await f.hook('Stop', 3_000, { backgroundTasks: [suite] });
    assert.deepEqual(await completion(f), first, 'a turn Claude Code started says so');
    await f.hook('PreToolUse', 4_000, { toolName: 'Read' });
    await f.hook('Stop', 5_000, { backgroundTasks: [suite] });
    const lost = await completion(f);
    assert.notEqual(lost.event, first.event, 'a turn whose prompt hook was lost is the person\u2019s: it pings once more, never silences');
    await f.hook('Stop', 6_000, { backgroundTasks: [suite] });
    assert.notEqual((await completion(f)).event, lost.event, 'a turn end straight after one is still the person\u2019s turn, not one Claude Code started');
    await f.hook('UserPromptSubmit', 7_000, { promptedBy: 'person', promptSource: 'user' });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The suite', minutes: 20 }, 7_001);
    await f.hook('Stop', 8_000, { backgroundTasks: [suite] });
    assert.deepEqual(lines, [
      'agent-turn-end item=agent source=none prompt-hook=yes started-by=person decided=finished',
      'agent-turn-end item=agent source=system prompt-hook=yes started-by=background decided=already-finished',
      'agent-turn-end item=agent source=none prompt-hook=no started-by=person decided=finished',
      'agent-turn-end item=agent source=none prompt-hook=no started-by=person decided=finished',
      'agent-turn-end item=agent source=user prompt-hook=yes started-by=person decided=held',
    ]);
  } finally { await f.close(); }
});

test('AGENT-07f: a woken turn that leaves a server running raises nothing at once, and its finish comes 3 minutes after the shell ended or by 63 minutes', async () => {
  for (const ends of [true, false]) {
    const f = await promptFixture(`withheld-${ends}`);
    try {
      await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
      await f.hook('Stop', 1_000, { backgroundTasks: [] });
      const first = await completion(f);
      await f.hook('UserPromptSubmit', 2 * MINUTE, { promptedBy: 'background' });
      await f.hook('PostToolUse', 2 * MINUTE + 1, { toolName: 'Bash', launched: { id: 'server', kind: 'shell' } });
      await f.hook('Stop', 3 * MINUTE, { backgroundTasks: [{ id: 'server', type: 'shell', status: 'running' }] });
      assert.deepEqual(await completion(f), first, 'withheld at the turn end');
      if (ends) {
        await f.hook('SubagentStop', 20 * MINUTE, { agentId: 'other', backgroundTasks: [] });
        await f.coordinator.settleQuiet(() => 23 * MINUTE - 1);
        assert.deepEqual(await completion(f), first);
        await f.coordinator.settleQuiet(() => 23 * MINUTE);
      } else {
        await f.coordinator.settleQuiet(() => 66 * MINUTE - 1);
        assert.deepEqual(await completion(f), first, 'the server still runs');
        await f.coordinator.settleQuiet(() => 66 * MINUTE);
      }
      const heard = await completion(f);
      assert.notEqual(heard.event, first.event); assert.equal(heard.note, 'Agent finished');
      await f.coordinator.settleQuiet(() => 200 * MINUTE);
      assert.deepEqual(await completion(f), heard, 'raised once');
    } finally { await f.close(); }
  }
});

/** One seeded run of the AGENT-07f property test: random turns of a Claude agent, its shells and watchers, waits, settle passes
 * and the person, checked against what the person must hear. Returns the failures, each naming the seed. */
async function holdRun(seed: number) {
  let state = seed;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const pick = <T,>(values: T[]) => values[Math.floor(random() * values.length)];
  const f = await promptFixture(`property-${seed}`), failures: string[] = [], trace: string[] = [];
  const fail = (what: string) => failures.push(`seed ${seed}: ${what}; last steps: ${trace.slice(-10).join(' | ')}`);
  try {
    let at = 1_000, tasks: { id: string; type: string }[] = [], count = 0, gone = false;
    let last = '', pending: number | undefined, entries = 0;
    const running = () => tasks.map(task => ({ ...task, status: 'running' }));
    const minute = (time: number) => (time / MINUTE).toFixed(2);
    const look = async (now: number, settled: boolean) => {
      const { event, note } = await completion(f);
      if (event !== undefined && event !== last) {
        last = event; trace.push(`${minute(now)} heard ${note}`);
        if (gone) fail(`${note} raised for an item that is gone`);
        if (++entries > 1) fail(`a second entry for one turn end at ${minute(now)}`);
        pending = undefined;
      }
      if (settled && pending !== undefined && now >= pending + 63 * MINUTE) { fail(`silent since ${minute(pending)}, still at ${minute(now)}`); pending = undefined; }
    };
    const settle = async (now: number) => { await f.coordinator.settleQuiet(() => now); await look(now, true); };
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
    await f.hook('Stop', at, { backgroundTasks: [] });
    await look(at, false);
    for (let turn = 0; turn < 12 && !gone; turn++) {
      const starter = pick(['background', 'background', 'background', 'wakeup', 'wakeup', 'person', 'no prompt hook']);
      trace.push(`${minute(at)} turn by ${starter}`);
      if (starter === 'person') { await f.hook('UserPromptSubmit', at, { promptedBy: 'person', promptSource: 'user' }); pending = undefined; }
      else if (starter === 'no prompt hook') await f.hook('PreToolUse', at, { toolName: 'Read' });
      else await f.hook('UserPromptSubmit', at, { promptedBy: 'background', promptSource: starter === 'wakeup' ? 'schedule_wakeup' : 'system' });
      if (random() < 0.5) {
        const type = random() < 0.7 ? 'shell' : 'monitor', id = `task-${count++}`;
        tasks.push({ id, type });
        await f.hook('PostToolUse', at + 1, { toolName: type === 'shell' ? 'Bash' : 'Monitor', launched: { id, kind: type } });
      }
      if (tasks.length && random() < 0.6) {
        const minutes = 1 + Math.floor(random() * 60);
        trace.push(`wait ${minutes} ${await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The job', minutes }, at + 2).then(() => 'stated', () => 'refused')}`);
      }
      if (tasks.length && random() < 0.25) tasks.pop();
      if (random() < 0.1) {
        const length = (1 + Math.floor(random() * 90)) * MINUTE;
        for (let time = at + 5 * MINUTE; time < at + length; time += 5 * MINUTE) { await f.hook('PreToolUse', time, { toolName: 'Read' }); await f.coordinator.settleQuiet(() => time + 1); }
        at += length;
      }
      const stopAt = at + 3;
      await f.hook('Stop', stopAt, { backgroundTasks: running() });
      entries = 0;
      const before = last;
      await look(stopAt, false);
      trace.push(`${minute(stopAt)} stop with ${tasks.length} running`);
      if (pending !== undefined && stopAt >= pending + 63 * MINUTE && last === before) fail(`a turn end at ${minute(stopAt)}, past the 63 minutes, raised nothing`);
      if (last === before && pending === undefined) pending = stopAt;
      const gap = pick([30_000, 2 * MINUTE, 2.9 * MINUTE, 5 * MINUTE, 20 * MINUTE, 50 * MINUTE, 70 * MINUTE, 120 * MINUTE]);
      const end = at + gap, events = [stopAt];
      const taskEnds = tasks.length && random() < 0.4 ? stopAt + Math.floor((end - stopAt) * random()) : undefined, reported = random() < 0.6;
      const goneAt = random() < 0.06 ? stopAt + Math.floor((end - stopAt) / 2) : undefined, archive = random() < 0.5;
      if (taskEnds !== undefined) events.push(taskEnds);
      // Settle passes: every 5 s for 4 minutes after each event, else every 5 to 90 s, and in some gaps none until late.
      const step = 5_000 + Math.floor(random() * 85_000), lateUntil = random() < 0.15 ? stopAt + Math.floor((end - stopAt) * random()) : undefined;
      const times = new Set<number>();
      for (let time = stopAt + step; time < end; time += step) times.add(time);
      for (const event of events) for (let time = event + 5_000; time < Math.min(end, event + 4 * MINUTE); time += 5_000) times.add(time);
      if (taskEnds !== undefined) times.add(taskEnds);
      if (goneAt !== undefined) times.add(goneAt);
      for (const time of [...times].sort((a, b) => a - b)) {
        if (taskEnds === time) {
          tasks.pop(); trace.push(`${minute(time)} task ended, ${reported ? 'reported by a SubagentStop' : 'unreported'}`);
          if (reported) await f.hook('SubagentStop', time, { agentId: 'helper', backgroundTasks: running() });
        }
        if (goneAt === time) {
          gone = true; trace.push(`${minute(time)} ${archive ? 'archived' : 'lost'}`);
          const revision = (await f.control.read()).revision;
          if (archive) await f.control.apply({ type: 'node.archive', id: 'agent' }, revision);
          else await f.control.dispatch({ commandId: randomUUID(), expectedRevision: revision, actor: { kind: 'system', id: 'sessions' }, commands: [{ type: 'node.update', id: 'agent', activity: 'unknown', attention: 'none', summary: 'lost', pose: 'ended' }] });
          const written = JSON.stringify((await f.control.read()).nodes[0]);
          for (const later of [time + 5_000, time + 4 * MINUTE, time + 70 * MINUTE]) {
            await f.coordinator.settleQuiet(() => later);
            if (JSON.stringify((await f.control.read()).nodes[0]) !== written) { fail(`the ${archive ? 'archived' : 'lost'} item was written at ${minute(later)}`); break; }
          }
          break;
        }
        if (lateUntil !== undefined && time < lateUntil) continue;
        await settle(time);
      }
      at = end;
    }
    if (!gone) {
      // All work ends, reported; the last finish reaches the person and the item is left idle.
      tasks = []; trace.push(`${minute(at)} all work ended`);
      await f.hook('SubagentStop', at, { agentId: 'helper', backgroundTasks: [] });
      for (let time = at + 5_000; time < at + 70 * MINUTE; time += 5_000) await settle(time);
      if (pending !== undefined) fail(`the last finish, owed since ${minute(pending)}, was swallowed`);
      const node = await f.node();
      if (node.activity !== 'idle') fail(`left ${node.activity}: ${node.summary}`);
    }
  } finally { await f.close(); }
  return failures;
}

/** Seeds 1 to 30 by default, which hold the seeds that caught the two earlier hold bugs (4, 10 and 17); a release runs
 * ACT_PROPERTY_SEEDS=300. */
const PROPERTY_SEEDS = Number(process.env.ACT_PROPERTY_SEEDS ?? 30);

test(`AGENT-07f property: between two prompts of the person, a live item is heard within 63 minutes of the first turn end held or kept silent, once per finish, never after it is lost or archived (${PROPERTY_SEEDS} seeds)`, async () => {
  assert.ok(Number.isInteger(PROPERTY_SEEDS) && PROPERTY_SEEDS >= 1, `ACT_PROPERTY_SEEDS must be a whole number of seeds, not ${process.env.ACT_PROPERTY_SEEDS}`);
  const failures: string[] = [];
  for (let seed = 1; seed <= PROPERTY_SEEDS; seed++) failures.push(...await holdRun(seed));
  assert.deepEqual(failures.slice(0, 5), []);
});

test('AGENT-07f: a held item whose shell a SubagentStop reports ended stays waiting and finishes 3 minutes later, with settle passes every 5 s', async () => {
  const f = await promptFixture('held-subagent-stop');
  try {
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
    await f.hook('PostToolUse', 100, { toolName: 'Bash', launched: { id: 'suite', kind: 'shell' } });
    await f.coordinator.backgroundWait('agent', { agentNodeId: 'agent', sentence: 'The suite', minutes: 30 }, 200);
    await f.hook('Stop', 1_000, { backgroundTasks: [suite] });
    const before = await completion(f);
    await f.hook('SubagentStop', 5 * MINUTE, { agentId: 'other', backgroundTasks: [] });
    const seen: string[] = []; let last = '';
    for (let now = 5 * MINUTE + 5_000; now <= 12 * MINUTE; now += 5_000) {
      await f.coordinator.settleQuiet(() => now);
      const node = await f.node(), { event, note } = await completion(f);
      const line = `${node.activity} ${node.summary} ${event === before.event ? '-' : note}`;
      if (line !== last) seen.push(`${(now - 5 * MINUTE) / 1_000} s: ${last = line}`);
    }
    assert.deepEqual(seen, ['5 s: working Waiting: The suite -', '180 s: idle Ready for your next prompt Agent finished']);
  } finally { await f.close(); }
});

test('AGENT-07f: wakeups that end with nothing running, closer together than 3 minutes, still reach the person within 63 minutes', async () => {
  for (const every of [2, 2.9]) {
    const f = await promptFixture(`loop-${every}`);
    try {
      await f.hook('UserPromptSubmit', 50, { promptedBy: 'person' });
      await f.hook('Stop', 1_000, { backgroundTasks: [] });
      const heard: number[] = []; let last = (await completion(f)).event, first: number | undefined;
      for (let at = every * MINUTE; at < 200 * MINUTE; at += every * MINUTE) {
        await f.hook('UserPromptSubmit', at, { promptedBy: 'background', promptSource: 'schedule_wakeup' });
        await f.hook('Stop', at + 3_000, { backgroundTasks: [] });
        first ??= at + 3_000;
        for (let t = at + 3_000; t < at + every * MINUTE; t += 5_000) {
          if (t > at + 3_000) await f.coordinator.settleQuiet(() => t);
          const event = (await completion(f)).event;
          if (event !== last) { last = event; heard.push(t); }
        }
      }
      assert.ok(heard.length >= 3, `every ${every} min: heard at ${heard.map(t => Math.round(t / MINUTE))}`);
      assert.ok(heard[0] - first! <= 63 * MINUTE, `every ${every} min: first heard ${Math.round((heard[0] - first!) / MINUTE)} min after the first silent turn end`);
      for (let i = 1; i < heard.length; i++) assert.ok(heard[i] - heard[i - 1] <= 63 * MINUTE + every * MINUTE, `every ${every} min: gap ${i}`);
    } finally { await f.close(); }
  }
});

test('AGENT-07f: the turn-end line stays one line of plain words, whatever a hook caller sends', async () => {
  const forged = 'x\nagent-turn-end item=other source=user prompt-hook=yes started-by=person decided=finished';
  assert.equal(turnEndLine(`a b\n${'n'.repeat(60)}`, { tasks: [], observedAt: 1, turnEnded: true, turnPromptSource: forged } as never, 'finished'),
    `agent-turn-end item=a_b_nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn source=x_agent-turn-end_item_other_source_user_ prompt-hook=yes started-by=person decided=finished`);
  const f = await promptFixture('forged-line'), lines: string[] = [];
  f.coordinator.diagnostic = line => { lines.push(line); };
  try {
    await f.hook('UserPromptSubmit', 50, { promptedBy: 'person', promptSource: forged.slice(0, 40) });
    await f.hook('Stop', 1_000, { backgroundTasks: [] });
    assert.deepEqual(lines, ['agent-turn-end item=agent source=x_agent-turn-end_item_other_source_user_ prompt-hook=yes started-by=person decided=finished']);
  } finally { await f.close(); }
});
