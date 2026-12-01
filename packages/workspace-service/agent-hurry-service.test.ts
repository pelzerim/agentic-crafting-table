import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startWorkspaceService } from './server.ts';
import { connectWorkspace } from './client.ts';
import { prepareWorkspace } from './paths.ts';
import { serveLocal } from './local-rpc.ts';
import { SUPERVISOR_PROTOCOL } from '../session-runtime/protocol.ts';
import type { SessionRecord, SessionTurn } from '../session-runtime/protocol.ts';
import { createServiceMcpServer } from '../mcp/service-server.ts';
import { agentRuntimeRefusal } from '../core/runtime.ts';
import { BOX_CALLER_ACTIONS } from '../core/box-callers.ts';
import { HURRY_READY_MS } from './agent-hurry.ts';

const PROMPT = 'This is taking too long. Please speed this up.';
const until = async (done: () => boolean, ms: number) => { const deadline = Date.now() + ms; while (!done() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50)); };

test('AGENT-COFFEE-01: agent.hurry is the person’s, from the window only: agents, MCP and box callers are refused', () => {
  assert.match(agentRuntimeRefusal({ action: 'agent.hurry', arguments: {} }) ?? '', /./);
  assert.ok((BOX_CALLER_ACTIONS.denied as readonly string[]).includes('agent.hurry'));
});

test('AGENT-COFFEE-01: a coffee interrupts a working agent with Escape, then types the prompt and Enter once it is back at its prompt (or after a bounded wait), at most once every 5 seconds', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-agent-hurry-')), paths = prepareWorkspace(join(directory, 'runtime'));
  // Two working agents: the quick one returns to its prompt on Escape, the slow one never says so.
  const agent = () => ({ nodeId: randomUUID(), sessionId: randomUUID() }), quick = agent(), slow = agent(), idle = agent(), asker = agent(), background = agent(), typing = agent(), prompted = agent(), unreachable = agent();
  const turns = new Map<string, SessionTurn>([[quick.sessionId, { signal: 'working', sequence: 1, at: new Date().toISOString() }], [slow.sessionId, { signal: 'working', sequence: 1, at: new Date().toISOString() }],
    [idle.sessionId, { signal: 'turn-ended', sequence: 1, at: new Date().toISOString() }], [background.sessionId, { signal: 'turn-ended', sequence: 1, at: new Date().toISOString(), background: 1 }],
    ...[asker, prompted, unreachable].map(({ sessionId }) => [sessionId, { signal: 'working', sequence: 1, at: new Date().toISOString() }] as [string, SessionTurn]),
    [typing.sessionId, { signal: 'working', sequence: 1, at: new Date(Date.now() - 60_000).toISOString() }]]);
  const inputs: { sessionId: string; data: string; at: number }[] = [];
  const record = (id: string) => ({ id, requestId: id, nodeId: id, workspaceId: 'w', cwd: directory, state: 'running', cols: 80, rows: 24, createdAt: '', updatedAt: '', turn: turns.get(id), ...(id === typing.sessionId ? { personInputAt: Date.now() } : id === prompted.sessionId ? { personInputAt: Date.parse(turns.get(id)!.at) - 200 } : {}) }) as SessionRecord;
  // A stand-in local supervisor: nothing starts anywhere.
  const runtime = await serveLocal(paths.socket, paths.secret, (method, input) => {
    const { sessionId, data } = (input ?? {}) as { sessionId?: string; data?: string };
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method === 'sessions.list') return [...turns.keys()].map(record);
    if (method === 'sessions.read') return { session: record(sessionId!), chunks: [], firstSequence: 1, lastSequence: 0, truncated: false };
    if (method === 'sessions.input') {
      if (sessionId === unreachable.sessionId) throw new Error('The box is not connected.');
      inputs.push({ sessionId: sessionId!, data: data!, at: Date.now() });
      if (sessionId === asker.sessionId && data === '\x1b') turns.set(asker.sessionId, { signal: 'asking', sequence: 2, at: new Date().toISOString() });
      if (sessionId === quick.sessionId && data === '\x1b') turns.set(quick.sessionId, { signal: 'ready', sequence: 2, at: new Date().toISOString() });
      return {};
    }
    return method.endsWith('.list') || method === 'sessions.managed' ? [] : {};
  });
  const service = await startWorkspaceService(directory, undefined, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, { assignments: [], reviews: {}, workflows: {} });
  const client = await connectWorkspace(directory);
  try {
    await client.call('apply', { commandId: randomUUID(), actor: { kind: 'user', id: 'desktop' }, commands: [quick, slow, idle, asker, background, typing, prompted, unreachable].map((agent, index) =>
      ({ type: 'item.add', id: agent.nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: `Agent ${index}`, position: { x: index * 400, y: 0 }, data: { provider: 'claude', sessionId: agent.sessionId, cwd: directory } })) });
    const hurry = (nodeId: string, args: Record<string, unknown> = {}, window = true) => client.call<{ served: boolean; notice?: string }>('runtime.run', { action: 'agent.hurry', nodeId, arguments: args, ...(window ? { caller: 'window' } : {}) });
    await assert.rejects(hurry(quick.nodeId, {}, false), /only for the window/);

    const server = createServiceMcpServer({ call: (method: string, input?: unknown) => client.call(method, input) } as never, { agentNodeId: quick.nodeId });
    const mcp = new Client({ name: 'agent', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), mcp.connect(a)]);
    const refused = await mcp.callTool({ name: 'workspace_run', arguments: { action: 'agent.hurry', nodeId: quick.nodeId, arguments: {} } }) as { isError?: boolean; content: { text: string }[] };
    assert.equal(refused.isError, true, refused.content[0].text);
    await mcp.close();
    assert.equal(inputs.length, 0, 'nothing typed for a refused caller');

    assert.deepEqual(await hurry(idle.nodeId), { served: false, notice: 'Claude is not working; it needs no coffee.' });
    assert.deepEqual(await hurry(quick.nodeId, { along: .3 }), { served: true });
    const moment = (await client.call<{ state: { nodes: { id: string; moment?: unknown }[] } }>('read')).state.nodes.find(node => node.id === quick.nodeId)?.moment as { kind: string; along: number };
    assert.equal(moment.kind, 'coffee'); assert.equal(moment.along, .3);
    assert.deepEqual(await hurry(quick.nodeId), { served: false }, 'a second coffee inside 5 seconds is ignored');
    await until(() => inputs.some(entry => entry.sessionId === quick.sessionId && entry.data === '\r'), 3000);
    assert.deepEqual(inputs.filter(entry => entry.sessionId === quick.sessionId).map(entry => entry.data), ['\x1b', PROMPT, '\r']);
    assert.ok(inputs.at(-1)!.at - inputs[0].at < HURRY_READY_MS, 'typed as soon as the agent was back at its prompt');

    const started = Date.now();
    assert.deepEqual(await hurry(slow.nodeId), { served: true });
    await until(() => inputs.some(entry => entry.sessionId === slow.sessionId && entry.data === '\r'), HURRY_READY_MS + 3000);
    assert.deepEqual(inputs.filter(entry => entry.sessionId === slow.sessionId).map(entry => entry.data), ['\x1b', PROMPT, '\r'], 'typed once although the agent never said it was ready');
    assert.ok(Date.now() - started >= HURRY_READY_MS);
    assert.deepEqual(await hurry(background.nodeId), { served: false, notice: 'Claude is not working; it needs no coffee.' }, 'its turn ended; only its background work runs');
    assert.deepEqual(await hurry(typing.nodeId), { served: false, notice: 'You typed to Claude a moment ago; send or clear that first.' });
    assert.deepEqual(await hurry(prompted.nodeId), { served: true }, 'the prompt that started the turn is not a draft');
    assert.deepEqual(await hurry(unreachable.nodeId), { served: false, notice: 'Claude cannot be reached; it got no coffee.' });
    const nodes = (await client.call<{ state: { nodes: { id: string; moment?: { kind: string } }[] } }>('read')).state.nodes;
    assert.equal(nodes.find(node => node.id === unreachable.nodeId)?.moment, undefined, 'no coffee is shown for an agent that was not reached');
    assert.deepEqual(await hurry(asker.nodeId), { served: true });
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.deepEqual(inputs.filter(entry => entry.sessionId === asker.sessionId).map(entry => entry.data), ['\x1b'], 'an agent that asks something after its Escape is typed nothing: Enter would answer its question');
    const queued = await client.call<{ messages: unknown[] }>('runtime.run', { action: 'agent.messages', nodeId: quick.nodeId, arguments: { operation: 'list' }, caller: 'window' });
    assert.deepEqual(queued.messages, [], 'the queue is untouched');
  } finally { client.close(); await service.close(); await runtime.close(); await rm(directory, { recursive: true, force: true }); }
});
