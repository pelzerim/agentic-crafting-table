import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore, WorkspaceControl } from '../core/control.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';
import type { HostedLaunch } from '../session-runtime/agent-plan.ts';
import type { SessionRecord, SessionTurn } from '../session-runtime/protocol.ts';
import { applyAtHead } from './apply-at-head.ts';
import { applyBackground } from './agent-background.ts';
import type { BackgroundState } from './agent-background.ts';
import { OWED_NOTES_COLLECTION, SubagentHandoff } from './subagent-handoff.ts';
import { AgentInterrupts, BEING_TOLD_NOTICE } from './agent-interrupts.ts';
import { AgentHurry } from './agent-hurry.ts';
import type { PluginStorage } from '../plugin-sdk/host.ts';
import { agentRuntimeRefusal } from '../core/runtime.ts';
import { BOX_CALLER_ACTIONS } from '../core/box-callers.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startWorkspaceService } from './server.ts';
import { connectWorkspace } from './client.ts';
import { prepareWorkspace } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';
import { createServiceMcpServer } from '../mcp/service-server.ts';

const note = (description: string, id: string) => `The subagent "${description}" (${id}) was moved to its own agent on the map. Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.`;
/** Host storage in memory, as the queue's storage behaves for one collection at a time. */
function memoryStorage(): PluginStorage {
  const rows = new Map<string, Map<string, unknown>>(), of = (collection: string) => rows.get(collection) ?? rows.set(collection, new Map()).get(collection)!;
  return { get: (collection, key) => of(collection).has(key) ? { key, value: of(collection).get(key) } as never : undefined,
    put: (collection, key, value) => { of(collection).set(key, value); return { key, value } as never; }, delete: (collection, key) => of(collection).delete(key),
    list: collection => [...of(collection)].map(([key, value]) => ({ key, value })) as never, transaction: work => work() };
}
const line = (type: string, content: unknown) => JSON.stringify({ type, message: { content }, timestamp: '2026-11-30T10:00:00.000Z', isSidechain: true });

/** A Claude agent on the map with three subagents in its folder: one in the foreground and one in the background still
 * running, one finished; and a stand-in session runtime, launcher and queue that log what happens in order. */
type FixtureOptions = { turn?: SessionTurn | 'none'; attention?: 'input'; provider?: string; launchFails?: boolean; launchLeavesItem?: boolean; newSession?: 'exited'; afterEscape?: SessionTurn; takesAgentType?: boolean;
  features?: { subagents: boolean; agentsMoveSubagents: boolean }; sending?: boolean; personInputAt?: number; runsOn?: string; siblings?: boolean; teammate?: boolean; queueFails?: boolean; hangInput?: 'escape' | 'typing'; hangNewSession?: boolean; launchSettings?: Record<string, unknown>; handoffOrigin?: Record<string, unknown>; now?: () => number; duringLaunch?: (setup: { setTurn(turn: SessionTurn): void; setPersonInput(at: number): void; endSubagent(id: string): void }) => void | Promise<void> };
async function fixture(options: FixtureOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'act-handoff-')), claude = join(directory, 'claude'), repo = join(directory, 'repo'), worktree = join(repo, '.claude', 'worktrees', 'fix');
  const native = randomUUID(), sessionId = randomUUID(), nodeId = randomUUID(), folder = join(claude, 'projects', '-repo', native, 'subagents');
  await mkdir(folder, { recursive: true }); await mkdir(worktree, { recursive: true });
  const subagent = async (id: string, meta: Record<string, unknown>, lines: string[]) => {
    await writeFile(join(folder, `agent-${id}.meta.json`), JSON.stringify(meta));
    await writeFile(join(folder, `agent-${id}.jsonl`), lines.join('\n') + '\n');
  };
  await subagent('fg', { agentType: 'my-plugin:fixer', description: 'Fix the cache', model: 'haiku', toolUseId: 't1', worktreePath: worktree, worktreeBranch: 'fix' }, [line('user', 'Fix the cache in a.ts'), line('assistant', [{ type: 'text', text: 'Looking.' }])]);
  await subagent('bg', { agentType: 'general-purpose', description: 'Survey the logs', model: 'inherit', requestShape: 'background', worktreePath: join(directory, 'gone') }, [line('user', 'Survey the logs')]);
  await subagent('done', { agentType: 'Explore', description: 'Find the callers' }, [line('user', 'Find the callers'), line('assistant', [{ type: 'text', text: 'Found two.' }])]);
  await writeFile(join(folder, 'agent-broken.meta.json'), '{');
  await writeFile(join(folder, 'agent-broken.jsonl'), line('user', 'x'));
  await subagent('areviewer-0123456789abcdef', { agentType: 'reviewer', name: 'reviewer', description: 'Review the cache change', isBuiltIn: false, spawnDepth: 0, requestShape: 'background', requestNonInteractive: true,
    model: 'claude-opus-5-5', taskKind: 'in_process_teammate', teamName: 'session-0a1b2c', spawnedAgentType: 'general-purpose', permissionMode: 'auto' }, [line('user', 'Review the cache change in a.ts')]);
  const control = new WorkspaceControl(new MemoryStore());
  await applyAtHead(control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Claude', position: { x: 100, y: 50 },
    data: { provider: options.provider ?? 'claude', sessionId, nativeSessionId: native, cwd: repo, model: 'opus', ...(options.runsOn ? { runsOn: options.runsOn } : {}), ...(options.launchSettings ? { launchSettings: options.launchSettings } : {}), ...(options.handoffOrigin ? { handoff: options.handoffOrigin } : {}) } }, ...(options.attention ? [{ type: 'node.update' as const, id: nodeId, attention: 'input' as const }] : [])] });
  let background: BackgroundState = applyBackground(undefined, { observedAt: Date.now(), launched: { id: 'bg', kind: 'subagent' } });
  background = applyBackground(background, { observedAt: Date.now(), helper: { id: 'fg', state: 'tool' } });
  background = applyBackground(background, { observedAt: Date.now(), helper: { id: 'done', state: 'quiet' } });
  background = applyBackground(background, { observedAt: Date.now(), ended: 'done' });
  if (options.siblings) background = applyBackground(background, { observedAt: Date.now(), helper: { id: 'fg2', state: 'tool' } });
  background = applyBackground(background, { observedAt: Date.now(), snapshot: [{ id: 'bg', type: 'subagent', status: 'running' }, { id: 'team-1', type: 'teammate', status: 'running', name: 'reviewer' }] });
  const log: string[] = [], launches: { request: ResourceCreate; hosted: HostedLaunch }[] = [];
  let turn: SessionTurn | undefined = options.turn === 'none' ? undefined : options.turn ?? { signal: 'working', sequence: 1, at: new Date(Date.now() - 60_000).toISOString() };
  let personInputAt: number | undefined = options.personInputAt;
  const live = { setTurn: (next: SessionTurn) => { turn = next; }, setPersonInput: (at: number) => { personInputAt = at; }, endSubagent: (id: string) => { background = applyBackground(background, { observedAt: Date.now(), ended: id }); } };
  const launched = new Set<string>();
  const runtime = { async call<T>(method: string, input?: unknown): Promise<T> {
    const { sessionId: id, data } = input as { sessionId: string; data?: string };
    const never = new Promise<T>(() => {});
    if (method === 'sessions.read') {
      if (launched.has(id) && options.hangNewSession) return never;
      if (launched.has(id)) return { session: { id, state: options.newSession ?? 'running' } } as T;
      if (id !== sessionId || options.turn === 'none') throw new Error('SESSION_NOT_FOUND');
      return { session: { id, state: 'running', turn, ...(personInputAt === undefined ? {} : { personInputAt }) } as Partial<SessionRecord> } as T;
    }
    if (method === 'sessions.input') {
      if (options.hangInput === 'escape' && data === '\x1b') return never;
      if (options.hangInput === 'typing' && data !== '\x1b') return never;
      log.push(`input:${data}`);
      if (data === '\x1b') turn = options.afterEscape ?? { signal: 'ready', sequence: 2, at: new Date().toISOString() };
      return {} as T;
    }
    throw new Error(`unexpected ${method}`);
  } };
  const storage = memoryStorage(), interrupts = new AgentInterrupts(), owedWhileTelling: unknown[] = [];
  const handoff = new SubagentHandoff(control, runtime, {
    claudeDirectory: () => claude, background: id => id === sessionId ? background : undefined, takesAgentType: async () => options.takesAgentType ?? true, readyMs: 500, startMs: 500, submitDelayMs: 0, callMs: 200, storage, interrupts, ...(options.now ? { now: options.now } : {}), ...(options.features ? { features: () => options.features! } : {}), sending: () => options.sending === true,
    queue: async (id, text) => {
      owedWhileTelling.push(...storage.list(OWED_NOTES_COLLECTION).map(record => record.value));
      if (options.queueFails) throw new Error('the queue is full');
      log.push(`queue:${id === nodeId ? 'parent' : id}:${text}`);
    },
    launch: async (request, hosted) => {
      log.push('launch'); launches.push({ request, hosted });
      if (options.launchFails && !options.launchLeavesItem) throw new Error('Claude Code is not installed');
      launched.add(request.requestId);
      await applyAtHead(control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: request.nodeId, resourceId: request.resourceId, pluginId: 'agent.session', title: request.title, position: request.position!,
        data: { ...request.data, sessionId: request.requestId, nativeSessionId: request.requestId, ...(options.newSession || options.hangNewSession ? {} : { nativeStartedAt: new Date().toISOString() }) } },
        { type: 'link.save', link: { id: request.connection!.id, sourceId: nodeId, targetId: request.nodeId, kind: 'context', label: '' } }] });
      await options.duringLaunch?.(live);
      if (options.launchFails) throw new Error('Claude Code is not installed');
      return {};
    },
  });
  const move = (agentId: string) => handoff.run(nodeId, { operation: 'move', agentId });
  const setBackground = (next: BackgroundState) => { background = next; };
  return { setBackground, background: () => background, directory, claude, native, folder, nodeId, sessionId, control, handoff, log, launches, move, storage, interrupts, runtime, owedWhileTelling, done: () => rm(directory, { recursive: true, force: true }) };
}

test('AGENT-HANDOFF-01: the subagents listed for a Claude agent: running first, then finished, newest first; none for an agent that offers none', async () => {
  const setup = await fixture();
  try {
    const { subagents } = await setup.handoff.run(setup.nodeId, { operation: 'list' }) as { subagents: { agentId: string; description: string; running: boolean; detail: string }[] };
    assert.deepEqual(subagents.map(row => [row.agentId, row.running, row.description]).sort(), [['areviewer-0123456789abcdef', true, 'Review the cache change'], ['bg', true, 'Survey the logs'], ['done', false, 'Find the callers'], ['fg', true, 'Fix the cache']]);
    assert.deepEqual(subagents.slice(0, 3).map(row => row.detail), ['running', 'running', 'running']);
    assert.match(subagents[3].detail, /^finished \d\d:\d\d$/);
  } finally { await setup.done(); }
  const codex = await fixture({ provider: 'codex' });
  try { assert.deepEqual(await codex.handoff.run(codex.nodeId, { operation: 'list' }), { subagents: [] }); } finally { await codex.done(); }
});

test('AGENT-HANDOFF-01: a foreground subagent: the new agent starts first, then the main agent gets Escape and, back at its prompt, the note and Enter', async () => {
  const setup = await fixture();
  try {
    const reply = await setup.move('fg') as { moved: boolean; nodeId: string };
    assert.equal(reply.moved, true);
    const text = note('Fix the cache', 'fg');
    assert.deepEqual(setup.log, ['launch', 'input:\x1b', `input:${text}`, 'input:\r']);
    const [{ request, hosted }] = setup.launches;
    assert.equal(request.nodeId, reply.nodeId);
    assert.equal(request.title, 'Fix the cache');
    assert.deepEqual(request.data, { provider: 'claude', cwd: join(setup.directory, 'repo', '.claude', 'worktrees', 'fix'), model: 'haiku' });
    assert.deepEqual(request.position, { x: 360, y: 50 });
    assert.deepEqual({ ...request.connection, id: undefined }, { id: undefined, otherId: setup.nodeId, kind: 'context', sourceIsNew: false });
    assert.equal(hosted.agentType, 'my-plugin:fixer');
    assert.deepEqual(hosted.data, { handoff: { fromNodeId: setup.nodeId, agentId: 'fg' } });
    assert.match(hosted.prompt, /## The task it was given\n\n```text act-quote-[0-9a-f]{12}\nFix the cache in a\.ts\n```/);
    assert.match(hosted.prompt, /An earlier run of this work may still be finishing\./);
    assert.doesNotMatch(hosted.prompt, /keep to that role/, 'its type is the session’s own');
    assert.ok(hosted.prompt.includes(join(setup.folder, 'agent-fg.jsonl')));
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a background subagent and a finished one: the new agent starts, then the note is queued armed, with no Escape', async () => {
  const setup = await fixture({ takesAgentType: false });
  try {
    assert.equal((await setup.move('bg') as { moved: boolean }).moved, true);
    assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Survey the logs', 'bg')}`]);
    const [bg] = setup.launches;
    assert.deepEqual(bg.request.data, { provider: 'claude', cwd: join(setup.directory, 'repo'), model: 'opus' }, 'a worktree that is gone and an inherited model fall back to the parent’s');
    assert.equal(bg.hosted.agentType, undefined);
    assert.match(bg.hosted.prompt, /It ran as the "general-purpose" agent; keep to that role\./);
    setup.log.length = 0;
    assert.equal((await setup.move('done') as { moved: boolean }).moved, true);
    assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Find the callers', 'done')}`]);
    assert.ok(setup.launches[1].hosted.prompt.endsWith('Say in three lines where the work stands, then wait.'));
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a foreground subagent whose main agent asks something after its Escape gets the note queued, never typed into the question', async () => {
  const setup = await fixture({ afterEscape: { signal: 'asking', sequence: 2, at: new Date().toISOString() } });
  try {
    await setup.move('fg');
    assert.deepEqual(setup.log, ['launch', 'input:\x1b', `queue:parent:${note('Fix the cache', 'fg')}`]);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: nothing is started or typed for a main agent that asks or cannot be reached, a subagent that is not its own or cannot be read, or a Codex agent', async () => {
  const cases: [Parameters<typeof fixture>[0], string, RegExp][] = [
    [{ turn: { signal: 'asking', sequence: 1, at: new Date().toISOString() } }, 'done', /^Claude is asking you something; answer it first\. Nothing was moved\.$/],
    [{ attention: 'input' }, 'bg', /^Claude is asking you something/],
    [{ turn: 'none' }, 'done', /^Claude cannot be reached\. Nothing was moved\.$/],
    [{}, 'other', /^This subagent is not one of this agent’s\. Nothing was moved\.$/],
    [{}, '../fg', /^This subagent is not one of this agent’s/],
    [{}, 'broken', /^This subagent’s files could not be read\. Nothing was moved\.$/],
    [{ provider: 'codex' }, 'fg', /^Only a Claude agent on the map/],
  ];
  for (const [options, agentId, notice] of cases) {
    const setup = await fixture(options);
    try {
      const reply = await setup.move(agentId) as { moved: boolean; notice: string };
      assert.equal(reply.moved, false); assert.match(reply.notice, notice);
      assert.deepEqual(setup.log, [], `${agentId}: nothing started or typed`);
    } finally { await setup.done(); }
  }
});

test('AGENT-HANDOFF-01: a new agent that fails to start leaves the note untyped', async () => {
  const failing = await fixture({ launchFails: true });
  try {
    const reply = await failing.move('fg') as { moved: boolean; notice: string };
    assert.equal(reply.moved, false); assert.match(reply.notice, /^The new agent did not start: Claude Code is not installed\. It was removed from the map, and Claude was told nothing\.$/);
    assert.deepEqual(failing.log, ['launch']);
  } finally { await failing.done(); }
  const exited = await fixture({ newSession: 'exited' });
  try {
    await exited.move('done');
    assert.deepEqual(exited.log, ['launch'], 'a session that ended before it started gets no note to its parent');
  } finally { await exited.done(); }
});

test('AGENT-HANDOFF-01: agent.subagents is the person’s, from the window only: agents and box callers are refused', () => {
  assert.match(agentRuntimeRefusal({ action: 'agent.subagents', arguments: {} }) ?? '', /./);
  assert.ok((BOX_CALLER_ACTIONS.denied as readonly string[]).includes('agent.subagents'));
});

test('AGENT-HANDOFF-01: the service answers agent.subagents for the window only; another caller and an agent’s MCP are refused', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-handoff-service-')), paths = prepareWorkspace(join(directory, 'runtime')), previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(directory, 'claude');
  const runtime = await serveLocal(paths.socket, paths.secret, method => method === 'hello' ? { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' } : method.endsWith('.list') || method === 'sessions.managed' ? [] : {});
  const service = await startWorkspaceService(directory, undefined, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, { assignments: [], reviews: {}, workflows: {} });
  const client = await connectWorkspace(directory), nodeId = randomUUID();
  try {
    await client.call('apply', { commandId: randomUUID(), actor: { kind: 'user', id: 'desktop' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Claude', position: { x: 0, y: 0 },
      data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: randomUUID(), cwd: directory } }] });
    const list = (window: boolean) => client.call('runtime.run', { action: 'agent.subagents', nodeId, arguments: { operation: 'list' }, ...(window ? { caller: 'window' } : {}) });
    await assert.rejects(list(false), /only for the window/);
    assert.deepEqual(await list(true), { subagents: [] });
    const server = createServiceMcpServer({ call: (method: string, input?: unknown) => client.call(method, input) } as never, { agentNodeId: nodeId });
    const mcp = new Client({ name: 'agent', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), mcp.connect(a)]);
    const refused = await mcp.callTool({ name: 'workspace_run', arguments: { action: 'agent.subagents', nodeId, arguments: { operation: 'move', agentId: 'a1' } } }) as { isError?: boolean };
    assert.equal(refused.isError, true);
    await mcp.close();
  } finally {
    client.close(); await service.close(); await runtime.close(); await rm(directory, { recursive: true, force: true });
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = previous;
  }
});

const nodeIds = async (setup: { control: WorkspaceControl }) => (await setup.control.read()).nodes.map(node => node.id);

test('AGENT-HANDOFF-01: checked again right before the Escape: a subagent that ended, a turn that asks, or a draft typed during the launch gets no Escape and the note queued', async () => {
  const changes: [string, FixtureOptions['duringLaunch']][] = [
    ['the subagent ended', live => live.endSubagent('fg')],
    ['the turn asks', live => live.setTurn({ signal: 'asking', sequence: 2, at: new Date().toISOString() })],
    ['a draft was typed', live => live.setPersonInput(Date.now())],
  ];
  for (const [name, duringLaunch] of changes) {
    const setup = await fixture({ duringLaunch });
    try {
      const reply = await setup.move('fg') as { moved: boolean };
      assert.equal(reply.moved, true, name);
      assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Fix the cache', 'fg')}`], name);
    } finally { await setup.done(); }
  }
});

test('AGENT-HANDOFF-01: with more than one foreground subagent no Escape is sent; the note is queued and the answer says the subagent keeps running', async () => {
  const setup = await fixture({ siblings: true });
  try {
    const reply = await setup.move('fg') as { moved: boolean; notice: string };
    assert.equal(reply.moved, true);
    assert.match(reply.notice, /keeps running until Claude’s turn ends/);
    assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Fix the cache', 'fg')}`]);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: one agent is told one thing at a time: a coffee and a hand-off refuse each other, in both orders', async () => {
  const setup = await fixture();
  try {
    const hurry = new AgentHurry(setup.control, setup.runtime, { interrupts: setup.interrupts, readyMs: 300, submitDelayMs: 0 });
    assert.deepEqual(await hurry.run(setup.nodeId, {}), { served: true });
    assert.deepEqual(await setup.move('fg'), { moved: false, notice: BEING_TOLD_NOTICE });
    assert.deepEqual(setup.log.filter(entry => entry === 'launch'), [], 'nothing started while the coffee is typed');
    await hurry.settled();
  } finally { await setup.done(); }
  let coffee: unknown;
  const second = await fixture({ duringLaunch: async () => { coffee = await hurry.run(second.nodeId, {}); } });
  const hurry = new AgentHurry(second.control, second.runtime, { interrupts: second.interrupts, readyMs: 300, submitDelayMs: 0 });
  try {
    assert.equal((await second.move('fg') as { moved: boolean }).moved, true);
    assert.deepEqual(coffee, { served: false, notice: BEING_TOLD_NOTICE });
    assert.equal(second.log.filter(entry => entry === 'input:\x1b').length, 1, 'only the hand-off’s Escape');
  } finally { await second.done(); }
});

test('AGENT-HANDOFF-01: a launch that fails or ends before it started is taken off the map with its link, and the main agent is told nothing', async () => {
  for (const options of [{ launchFails: true, launchLeavesItem: true }, { newSession: 'exited' as const }]) {
    const setup = await fixture(options);
    try {
      const before = await nodeIds(setup), reply = await setup.move('done') as { moved: boolean; notice: string };
      assert.equal(reply.moved, false);
      assert.match(reply.notice, /^The new agent did not start: .+\. It was removed from the map, and Claude was told nothing\.$/);
      assert.deepEqual(await nodeIds(setup), before.filter(id => id === setup.nodeId), 'no new item is left');
      assert.deepEqual((await setup.control.read()).links, []);
      assert.deepEqual(setup.log, ['launch']);
      assert.deepEqual(setup.storage.list(OWED_NOTES_COLLECTION), []);
    } finally { await setup.done(); }
  }
});

test('AGENT-HANDOFF-01: a started agent whose note could not be queued is answered with a notice that the main agent was not told', async () => {
  const setup = await fixture({ queueFails: true });
  try {
    const reply = await setup.move('done') as { moved: boolean; notice: string };
    assert.equal(reply.moved, true);
    assert.equal(reply.notice, 'The new agent started, but Claude was not told the work moved: the queue is full.');
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: the note is owed in host storage until it is given; a restarted service queues each owed note once', async () => {
  const setup = await fixture();
  try {
    const reply = await setup.move('done') as { nodeId: string };
    assert.deepEqual(setup.owedWhileTelling, [{ parentNodeId: setup.nodeId, agentId: 'done', description: 'Find the callers', nodeId: reply.nodeId }]);
    assert.deepEqual(setup.storage.list(OWED_NOTES_COLLECTION), [], 'given, so no longer owed');
    setup.storage.put(OWED_NOTES_COLLECTION, reply.nodeId, { parentNodeId: setup.nodeId, agentId: 'done', description: 'Find the callers', nodeId: reply.nodeId });
    setup.log.length = 0;
    await setup.handoff.recover(); await setup.handoff.recover();
    assert.deepEqual(setup.log, [`queue:parent:${note('Find the callers', 'done')}`]);
    assert.deepEqual(setup.storage.list(OWED_NOTES_COLLECTION), []);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a teammate is listed as running while its task is open and as finished after; it moves without an Escape, as a normal session with its role stated, on the stricter mode', async () => {
  const setup = await fixture();
  try {
    const rows = async () => (await setup.handoff.run(setup.nodeId, { operation: 'list' }) as { subagents: { agentId: string; running: boolean; description: string }[] }).subagents;
    assert.deepEqual((await rows()).find(row => row.agentId === 'areviewer-0123456789abcdef'), { ...(await rows()).find(row => row.agentId === 'areviewer-0123456789abcdef'), running: true, description: 'Review the cache change' });
    const reply = await setup.move('areviewer-0123456789abcdef') as { moved: boolean };
    assert.equal(reply.moved, true);
    assert.deepEqual(setup.log, ['launch', 'queue:parent:The subagent "Review the cache change" (reviewer, areviewer-0123456789abcdef) was moved to its own agent on the map. Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.']);
    const [{ hosted }] = setup.launches;
    assert.equal(hosted.agentType, undefined, 'a teammate’s name never goes to --agent');
    assert.match(hosted.prompt, /It ran as the "general-purpose" agent; keep to that role\./);
    assert.equal(hosted.permissionMode, 'auto', 'its own mode, the parent’s being unknown');
    setup.setBackground(applyBackground(setup.background(), { observedAt: Date.now(), permissionMode: 'plan' }));
    await setup.move('areviewer-0123456789abcdef');
    assert.equal(setup.launches[1].hosted.permissionMode, 'plan', 'the parent’s when it is stricter');
    setup.setBackground(applyBackground(setup.background(), { observedAt: Date.now(), snapshot: [{ id: 'bg', type: 'subagent', status: 'running' }] }));
    assert.equal((await rows()).find(row => row.agentId === 'areviewer-0123456789abcdef')?.running, false, 'finished once its task is gone');
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: once the session’s transcript is found, only its own project’s subagents folder is read', async () => {
  const setup = await fixture();
  try {
    await writeFile(join(setup.claude, 'projects', '-repo', `${setup.native}.jsonl`), '');
    await setup.handoff.run(setup.nodeId, { operation: 'list' });
    const other = join(setup.claude, 'projects', '-aaa', setup.native, 'subagents');
    await mkdir(other, { recursive: true });
    await writeFile(join(other, 'agent-elsewhere.meta.json'), JSON.stringify({ description: 'Elsewhere' }));
    await writeFile(join(other, 'agent-elsewhere.jsonl'), line('user', 'x'));
    const { subagents } = await setup.handoff.run(setup.nodeId, { operation: 'list' }) as { subagents: { agentId: string }[] };
    assert.deepEqual(subagents.map(row => row.agentId).sort(), ['areviewer-0123456789abcdef', 'bg', 'done', 'fg']);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: an agent lists and moves only its own subagents; it is answered in the result and nothing is typed or queued into it', async () => {
  const setup = await fixture();
  try {
    const own = (input: Record<string, unknown>, nodeId = setup.nodeId) => setup.handoff.runOwn(nodeId, { agentNodeId: setup.nodeId, ...input });
    const listed = await own({ operation: 'list' }) as { subagents: { id: string; description: string; type?: string; state: string; at: string; background: boolean }[] };
    assert.deepEqual(listed.subagents.map(entry => [entry.id, entry.state, entry.background, entry.type]).sort(), [['areviewer-0123456789abcdef', 'running', true, 'general-purpose'], ['bg', 'running', true, 'general-purpose'], ['done', 'finished', false, 'Explore'], ['fg', 'running', false, 'my-plugin:fixer']]);
    await assert.rejects(own({ operation: 'list' }, randomUUID()), /only its own subagents/);
    const moved = await own({ operation: 'move', agentId: 'fg' }) as { moved: boolean; nodeId: string; title: string; answer: string };
    assert.equal(moved.moved, true); assert.equal(moved.title, 'Fix the cache');
    assert.equal(moved.answer, `The subagent "Fix the cache" (fg) now continues as its own agent on the map: "Fix the cache" (node ${moved.nodeId}). Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.`);
    assert.deepEqual(setup.log, ['launch'], 'no Escape, nothing typed or queued');
    assert.equal(setup.launches[0].request.placedBy, setup.nodeId, 'the item records that an agent placed it');
    assert.deepEqual(setup.storage.list(OWED_NOTES_COLLECTION), []);
    assert.deepEqual(await own({ operation: 'move', agentId: 'other' }), { moved: false, notice: 'This subagent is not one of this agent’s. Nothing was moved.' });
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: an agent moves at most 3 subagents an hour; then it is told when the next may go', async () => {
  let now = Date.parse('2026-11-30T10:00:00');
  const setup = await fixture();
  try {
    const handoff = new SubagentHandoff(setup.control, setup.runtime, { claudeDirectory: () => setup.claude, background: () => undefined, takesAgentType: async () => true, startMs: 300, storage: setup.storage, now: () => now,
      queue: async () => {}, launch: async request => { await applyAtHead(setup.control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: request.nodeId, resourceId: request.resourceId, pluginId: 'agent.session', title: request.title, position: request.position!, data: { ...request.data, sessionId: request.requestId, nativeSessionId: request.requestId, nativeStartedAt: 'x' } }] }); } });
    for (const agentId of ['fg', 'bg', 'done']) { assert.equal((await handoff.runOwn(setup.nodeId, { operation: 'move', agentNodeId: setup.nodeId, agentId }) as { moved: boolean }).moved, true); now += 60_000; }
    await assert.rejects(handoff.runOwn(setup.nodeId, { operation: 'move', agentNodeId: setup.nodeId, agentId: 'fg' }), /At most 3 subagents an hour can be moved by an agent; the next one can be moved at 11:00\./);
    now += 58 * 60_000;
    assert.equal((await handoff.runOwn(setup.nodeId, { operation: 'move', agentNodeId: setup.nodeId, agentId: 'fg' }) as { moved: boolean }).moved, true);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: an agent on a box and a Codex agent are refused in plain words', async () => {
  const box = await fixture({ runsOn: randomUUID() });
  try { await assert.rejects(box.handoff.runOwn(box.nodeId, { operation: 'list', agentNodeId: box.nodeId }), /^Error: An agent on a box cannot move its subagents to the map: their transcripts are on the box\.$/); } finally { await box.done(); }
  const codex = await fixture({ provider: 'codex' });
  try { await assert.rejects(codex.handoff.runOwn(codex.nodeId, { operation: 'list', agentNodeId: codex.nodeId }), /Only a Claude agent on the map/); } finally { await codex.done(); }
});

test('AGENT-COFFEE-01, AGENT-HANDOFF-01: a coffee whose moment cannot be written releases the agent: a second coffee and a hand-off both go through', async () => {
  const setup = await fixture();
  try {
    const original = setup.control.dispatch.bind(setup.control);
    let failing = true;
    setup.control.dispatch = (async (envelope: Parameters<typeof original>[0]) => {
      if (failing && (envelope as { commands?: { moment?: unknown }[] }).commands?.some(command => command.moment)) { failing = false; throw new Error('disk full'); }
      return original(envelope);
    }) as typeof setup.control.dispatch;
    const hurry = new AgentHurry(setup.control, setup.runtime, { interrupts: setup.interrupts, readyMs: 300, submitDelayMs: 0 });
    await assert.rejects(hurry.run(setup.nodeId, {}), /disk full/);
    setup.log.length = 0;
    assert.equal((await setup.move('done') as { moved: boolean }).moved, true, 'the hand-off is not held back');
    assert.notEqual((await hurry.run(setup.nodeId, {}) as { notice?: string }).notice, BEING_TOLD_NOTICE);
    await hurry.settled();
  } finally { await setup.done(); }
});

const ownMove = (setup: { handoff: SubagentHandoff; nodeId: string }, agentId: string, handoff = setup.handoff, nodeId = setup.nodeId) => handoff.runOwn(nodeId, { operation: 'move', agentNodeId: nodeId, agentId });

test('AGENT-HANDOFF-01: an agent’s moves are counted in host storage, failed launches included, so a new service instance still counts them', async () => {
  const setup = await fixture({ launchFails: true });
  try {
    for (const agentId of ['done', 'done']) await ownMove(setup, agentId).catch(() => undefined);
    const restarted = new SubagentHandoff(setup.control, setup.runtime, { claudeDirectory: () => setup.claude, background: () => setup.background(), takesAgentType: async () => true, storage: setup.storage, startMs: 200, callMs: 200,
      queue: async () => {}, launch: async () => { throw new Error('Claude Code is not installed'); } });
    await ownMove(setup, 'done', restarted).catch(() => undefined);
    await assert.rejects(ownMove(setup, 'done', restarted), /At most 3 subagents an hour/);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: at most 6 agent moves an hour in the whole workspace', async () => {
  const setup = await fixture();
  try {
    const others = Array.from({ length: 3 }, () => randomUUID());
    for (const nodeId of others.slice(0, 2)) setup.storage.put('agent-moves', nodeId, [Date.now(), Date.now(), Date.now()]);
    await assert.rejects(ownMove(setup, 'done'), /At most 6 subagents an hour can be moved by agents in this workspace/);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: an agent another agent moved to the map does not move subagents itself; the person still may', async () => {
  const setup = await fixture({ handoffOrigin: { fromNodeId: randomUUID(), agentId: 'x', byAgent: true } });
  try {
    await assert.rejects(ownMove(setup, 'done'), /Ask the person to move it/);
    assert.equal((await setup.move('done') as { moved: boolean }).moved, true);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: the new agent starts on the parent’s permission mode as it runs now, or as it was launched, when that is stricter', async () => {
  const setup = await fixture({ launchSettings: { remoteControl: false, autoMode: false, arguments: ['--permission-mode', 'acceptEdits'] } });
  try {
    await setup.move('done');
    assert.equal(setup.launches[0].hosted.permissionMode, 'acceptEdits', 'its launch mode while no hook said otherwise');
    setup.setBackground(applyBackground(setup.background(), { observedAt: Date.now(), permissionMode: 'plan' }));
    await setup.move('done');
    assert.equal(setup.launches[1].hosted.permissionMode, 'plan');
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: tool limits that --agent cannot carry: the person’s move says so, an agent’s move is refused', async () => {
  const setup = await fixture({ takesAgentType: false });
  try {
    const limited = await setup.move('done') as { moved: boolean; notice: string };
    assert.equal(limited.moved, true);
    assert.equal(limited.notice, 'It starts with the main agent’s permissions; the subagent’s own tool limits do not carry over.');
    assert.equal((await setup.move('bg') as { notice?: string }).notice, undefined, 'general-purpose has no tool limits');
    await assert.rejects(ownMove(setup, 'done'), /^Error: Ask the person to move this one: its tool limits cannot be carried over\.$/);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: every wait is bounded: a hung start removes the item; a hung Escape queues the note; hung typing answers that the main agent was not told', async () => {
  const hungStart = await fixture({ hangNewSession: true });
  try {
    const reply = await hungStart.move('done') as { moved: boolean; notice: string };
    assert.equal(reply.moved, false); assert.match(reply.notice, /^The new agent did not start/);
    assert.deepEqual(await nodeIds(hungStart), [hungStart.nodeId]);
  } finally { await hungStart.done(); }
  const hungEscape = await fixture({ hangInput: 'escape' });
  try {
    assert.equal((await hungEscape.move('fg') as { moved: boolean }).moved, true);
    assert.deepEqual(hungEscape.log, ['launch', `queue:parent:${note('Fix the cache', 'fg')}`]);
  } finally { await hungEscape.done(); }
  const hungTyping = await fixture({ hangInput: 'typing' });
  try {
    const reply = await hungTyping.move('fg') as { moved: boolean; notice: string };
    assert.equal(reply.moved, true); assert.match(reply.notice, /^The new agent started, but Claude was not told the work moved: /);
  } finally { await hungTyping.done(); }
});

test('AGENT-HANDOFF-01: a move whose request is aborted stops waiting and queues the note', async () => {
  const controller = new AbortController();
  const setup = await fixture({ hangNewSession: true, duringLaunch: () => { setTimeout(() => controller.abort(), 20); } });
  try {
    const started = Date.now(), reply = await setup.handoff.run(setup.nodeId, { operation: 'move', agentId: 'done' }, controller.signal) as { moved: boolean; notice: string };
    assert.ok(Date.now() - started < 400, 'it did not wait out the start');
    assert.equal(reply.moved, true); assert.match(reply.notice, /stopped while waiting/);
    assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Find the callers', 'done')}`]);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: after a restart, an owed note whose new agent never started removes that item and is not delivered', async () => {
  const setup = await fixture({ newSession: 'exited' });
  try {
    const nodeId = randomUUID();
    await applyAtHead(setup.control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Never started', position: { x: 900, y: 0 }, data: { provider: 'claude', cwd: '/tmp', sessionId: randomUUID() } }] });
    setup.storage.put(OWED_NOTES_COLLECTION, nodeId, { parentNodeId: setup.nodeId, agentId: 'done', description: 'Find the callers', nodeId });
    await setup.handoff.recover();
    assert.deepEqual(setup.log, []);
    assert.ok(!(await nodeIds(setup)).includes(nodeId));
    assert.deepEqual(setup.storage.list(OWED_NOTES_COLLECTION), []);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: the whole move has one bound: past it the waiting ends and the note is queued', async () => {
  const setup = await fixture({ hangNewSession: true });
  try {
    const bounded = new SubagentHandoff(setup.control, setup.runtime, { claudeDirectory: () => setup.claude, background: () => setup.background(), takesAgentType: async () => true, storage: setup.storage,
      startMs: 5_000, callMs: 5_000, moveMs: 100, queue: async (_id, text) => { setup.log.push(`queue:${text}`); }, launch: async request => {
        await applyAtHead(setup.control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: request.nodeId, resourceId: request.resourceId, pluginId: 'agent.session', title: request.title, position: request.position!, data: { ...request.data, sessionId: request.requestId } }] });
      } });
    const started = Date.now(), reply = await bounded.run(setup.nodeId, { operation: 'move', agentId: 'done' }) as { moved: boolean; notice: string };
    assert.ok(Date.now() - started < 1_000);
    assert.match(reply.notice, /stopped while waiting/);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: switched off in Settings, the person gets no list and an agent’s tools answer that it is off', async () => {
  const off = await fixture({ features: { subagents: false, agentsMoveSubagents: false } });
  try {
    assert.deepEqual(await off.handoff.run(off.nodeId, { operation: 'list' }), { subagents: [] });
    assert.deepEqual(await off.move('done'), { moved: false, notice: 'Moving a subagent to the map is switched off in Settings → Agents.' });
    await assert.rejects(off.handoff.runOwn(off.nodeId, { operation: 'list', agentNodeId: off.nodeId }), /^Error: Moving subagents to the map is switched off in Settings → Agents → In the agent’s view\.$/);
  } finally { await off.done(); }
  const agentsOff = await fixture({ features: { subagents: true, agentsMoveSubagents: false } });
  try {
    assert.equal((await agentsOff.handoff.run(agentsOff.nodeId, { operation: 'list' }) as { subagents: unknown[] }).subagents.length, 4);
    await assert.rejects(ownMove(agentsOff, 'done'), /switched off in Settings/);
    assert.deepEqual(agentsOff.log, []);
  } finally { await agentsOff.done(); }
});

test('AGENT-HANDOFF-01: seven agents asking at once: six go on, one is refused by the workspace limit', async () => {
  const setup = await fixture();
  try {
    const agents = Array.from({ length: 7 }, () => randomUUID());
    await applyAtHead(setup.control, { commandId: randomUUID(), actor: { kind: 'user', id: 'test' }, commands: agents.map((id, index) => ({ type: 'item.add' as const, id, resourceId: randomUUID(), pluginId: 'agent.session', title: `Claude ${index}`, position: { x: 0, y: 200 + index * 100 },
      data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: setup.native, cwd: join(setup.directory, 'repo'), model: 'opus' } })) });
    const results = await Promise.allSettled(agents.map(id => ownMove(setup, 'bg', setup.handoff, id)));
    const refused = results.filter(result => result.status === 'rejected');
    assert.equal(refused.length, 1, JSON.stringify(results.map(result => result.status === 'rejected' ? String(result.reason) : 'ok')));
    assert.match(String((refused[0] as PromiseRejectedResult).reason), /At most 6 subagents an hour can be moved by agents in this workspace/);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a subagent not known to have finished and showing no sign is listed as “may still be running” and moved as a running one, without an Escape', async () => {
  const setup = await fixture();
  try {
    const { utimes } = await import('node:fs/promises');
    await writeFile(join(setup.folder, 'agent-quiet.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Quiet work' }));
    await writeFile(join(setup.folder, 'agent-quiet.jsonl'), line('user', 'Do the quiet work') + '\n');
    const old = new Date(Date.now() - 60 * 60_000);
    await utimes(join(setup.folder, 'agent-quiet.jsonl'), old, old);
    const { subagents } = await setup.handoff.run(setup.nodeId, { operation: 'list' }) as { subagents: { agentId: string; running: boolean; detail: string }[] };
    assert.deepEqual(subagents.find(row => row.agentId === 'quiet'), { ...subagents.find(row => row.agentId === 'quiet'), running: true, detail: 'may still be running' });
    await setup.move('quiet');
    assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Quiet work', 'quiet')}`]);
    assert.ok(setup.launches[0].hosted.prompt.endsWith('An earlier run of this work may still be finishing. Check the state of the files before changing them. Then continue with the next step.'));
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a named subagent whose meta names no spawned type: the person’s move says its limits may not carry over, an agent’s move is refused', async () => {
  const setup = await fixture();
  try {
    await writeFile(join(setup.folder, 'agent-atester-0123456789abcdef.meta.json'), JSON.stringify({ agentType: 'tester', name: 'tester', description: 'Run the tests', requestShape: 'background' }));
    await writeFile(join(setup.folder, 'agent-atester-0123456789abcdef.jsonl'), line('user', 'Run the tests') + '\n');
    assert.equal((await setup.move('atester-0123456789abcdef') as { notice?: string }).notice, 'It starts with the main agent’s permissions; the subagent’s own tool limits do not carry over.');
    await assert.rejects(ownMove(setup, 'atester-0123456789abcdef'), /Ask the person to move this one: its tool limits cannot be carried over\./);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a move keeps the new conversation’s marks in the service’s own storage, by its native session id', async () => {
  const { movedMarks, MOVED_AGENTS_COLLECTION } = await import('./subagent-handoff.ts');
  const setup = await fixture();
  try {
    await ownMove(setup, 'bg');
    const native = setup.launches[0].request.requestId;
    assert.deepEqual(movedMarks(setup.storage, native), { handoff: { fromNodeId: setup.nodeId, agentId: 'bg', byAgent: true } });
    setup.storage.put(MOVED_AGENTS_COLLECTION, 'other', { handoff: 'not an object' });
    assert.equal(movedMarks(setup.storage, 'other'), undefined);
    assert.equal(movedMarks(setup.storage, randomUUID()), undefined);
  } finally { await setup.done(); }
});

test('AGENT-HANDOFF-01: a main agent idle when the subagent is moved is typed the note at once, also with background work running; nothing is queued', async () => {
  for (const turn of [{ signal: 'ready', sequence: 3 }, { signal: 'turn-failed', sequence: 3 }, { signal: 'turn-ended', sequence: 3 }, { signal: 'turn-ended', sequence: 3, background: 3 }] as const) {
    const setup = await fixture({ turn: { ...turn, at: new Date(Date.now() - 60_000).toISOString() } });
    try {
      assert.equal((await setup.move('done') as { moved: boolean }).moved, true);
      assert.deepEqual(setup.log, ['launch', `input:${note('Find the callers', 'done')}`, 'input:\r'], JSON.stringify(turn));
      assert.deepEqual(setup.storage.list(OWED_NOTES_COLLECTION), [], 'owed until typed');
    } finally { await setup.done(); }
  }
});

test('AGENT-HANDOFF-01: an idle main agent the person typed to a moment ago, or into which a queued message is being typed, gets the note queued instead', async () => {
  const idle = { signal: 'turn-ended' as const, sequence: 3, at: new Date(Date.now() - 60_000).toISOString() };
  for (const options of [{ personInputAt: Date.now() - 1_000 }, { sending: true }]) {
    const setup = await fixture({ turn: idle, ...options });
    try {
      assert.equal((await setup.move('done') as { moved: boolean }).moved, true);
      assert.deepEqual(setup.log, ['launch', `queue:parent:${note('Find the callers', 'done')}`], JSON.stringify(options));
    } finally { await setup.done(); }
  }
});
