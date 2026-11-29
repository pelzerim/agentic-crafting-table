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

test('QUEUE-04 … -12: the service keeps an item’s queue for the window only, sends an armed message on a turn end the supervisor records, and agents read nothing of it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-agent-messages-')), paths = prepareWorkspace(join(directory, 'runtime'));
  const nodeId = randomUUID(), sessionId = randomUUID();
  let turn: SessionTurn = { signal: 'working', sequence: 1, at: new Date().toISOString() };
  const inputs: { sessionId: string; data: string }[] = [];
  const record = () => ({ id: sessionId, requestId: sessionId, nodeId, workspaceId: 'w', cwd: directory, state: 'running', cols: 80, rows: 24, createdAt: '', updatedAt: '', turn }) as SessionRecord;
  // A stand-in local supervisor with one running session: nothing starts anywhere.
  const runtime = await serveLocal(paths.socket, paths.secret, (method, input) => {
    if (method === 'hello') return { protocol: SUPERVISOR_PROTOCOL, service: 'sessions' };
    if (method === 'sessions.list') return [record()];
    if (method === 'sessions.read') return { session: record(), chunks: [], firstSequence: 1, lastSequence: 0, truncated: false };
    if (method === 'sessions.input') { inputs.push(input as never); return {}; }
    return method.endsWith('.list') || method === 'sessions.managed' ? [] : {};
  });
  const service = await startWorkspaceService(directory, undefined, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, { assignments: [], reviews: {}, workflows: {} });
  const client = await connectWorkspace(directory);
  try {
    await client.call('apply', { commandId: randomUUID(), actor: { kind: 'user', id: 'desktop' }, commands: [{ type: 'item.add', id: nodeId, resourceId: randomUUID(), pluginId: 'agent.session', title: 'Agent', position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId, cwd: directory } }] });
    const run = (args: Record<string, unknown>, window = true) => client.call<{ messages: { id: string; text: string }[]; condition: string }>('runtime.run', { action: 'agent.messages', nodeId, arguments: args, ...(window ? { caller: 'window' } : {}) });
    await assert.rejects(run({ operation: 'list' }, false), /only for the window/);
    await run({ operation: 'add', text: 'Also run the e2e suite.', armed: true });
    const listed = await run({ operation: 'list' });
    assert.equal(listed.condition, 'working');
    assert.deepEqual(listed.messages.map(message => message.text), ['Also run the e2e suite.']);
    const snapshot = await client.call<{ agentMessages?: Record<string, { count: number; armed: number }> }>('read');
    assert.deepEqual(snapshot.agentMessages, { [nodeId]: { count: 1, armed: 1 } }, 'the window’s snapshot carries counts for the card mark');

    const server = createServiceMcpServer({ call: (method: string, input?: unknown) => client.call(method, input) } as never, { agentNodeId: nodeId });
    const mcp = new Client({ name: 'agent', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), mcp.connect(a)]);
    const read = await mcp.callTool({ name: 'workspace_read', arguments: {} }) as { content: { text: string }[] };
    assert.equal(read.content[0].text.includes('Also run the e2e suite'), false);
    assert.equal(read.content[0].text.includes('agentMessages'), false);
    const refused = await mcp.callTool({ name: 'workspace_run', arguments: { action: 'agent.messages', nodeId, arguments: { operation: 'list' } } }) as { isError?: boolean; content: { text: string }[] };
    assert.equal(refused.isError, true, refused.content[0].text);
    await mcp.close();

    await new Promise(resolve => setTimeout(resolve, 1200));
    turn = { signal: 'turn-ended', sequence: 2, at: new Date().toISOString() };
    const deadline = Date.now() + 8000;
    while (!inputs.some(entry => entry.data === '\r') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(inputs, [{ sessionId, data: 'Also run the e2e suite.' }, { sessionId, data: '\r' }]);
    assert.deepEqual((await run({ operation: 'list' })).messages, [], 'sent and gone');
  } finally { client.close(); await service.close(); await runtime.close(); await rm(directory, { recursive: true, force: true }); }
});

test('QUEUE-13: a change of queued-message counts reaches the window although the map itself did not change', async () => {
  const { Duplex } = await import('node:stream');
  const { WorkspaceClient } = await import('./client.ts');
  const socket = new Duplex({ read() {}, write(_chunk, _encoding, done) { done(); } });
  const client = new WorkspaceClient(socket as never, 'x'.repeat(64)), seen: unknown[] = [];
  client.on('snapshot', snapshot => seen.push(snapshot.agentMessages));
  const state = { revision: 3, nodes: [], resources: [], links: [] };
  for (const agentMessages of [undefined, { a: { count: 1, armed: 0 } }, { a: { count: 1, armed: 0 } }, { a: { count: 1, armed: 1 } }])
    client.emit('notification', { event: 'snapshot', snapshot: { state, cursor: 5, ...(agentMessages ? { agentMessages } : {}) } });
  assert.deepEqual(seen, [undefined, { a: { count: 1, armed: 0 } }, { a: { count: 1, armed: 1 } }], 'news only when the counts changed');
  client.close();
});
