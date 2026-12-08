import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServiceMcpServer } from './service-server.ts';
import { agentRequestSource } from '../../src/graph/attention.ts';

const SOURCE = agentRequestSource('agent');

async function connect(binding: { agentNodeId?: string }, nodes: any[] = [{ id: 'agent', title: 'Agent', position: { x: 0, y: 0 } }]) {
  const calls: { method: string; input: any }[] = [];
  const server = createServiceMcpServer({ async call(method: string, input?: unknown) {
    if (method === 'read') return { state: { revision: 3, nodes, resources: [] } } as any;
    calls.push({ method, input }); return { state: { revision: 4 }, replayed: false } as any;
  } }, binding);
  const client = new Client({ name: 'needs-me-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const text = (result: any) => (result.content as { text: string }[])[0].text;
  return { calls, client, text };
}

test('NEEDS-ME-AGENT-REQUEST: needs_me_raise and needs_me_withdraw act for the calling agent, on its own item while it is shown', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' });
  try {
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('needs_me_'));
    assert.deepEqual(tools.map(tool => tool.name), ['needs_me_raise', 'needs_me_withdraw']);
    assert.deepEqual(Object.keys(tools[0].inputSchema.properties ?? {}), ['sentence', 'level', 'sound'], 'no item is named: it is always the caller’s own');
    assert.match(tools[0].description ?? '', /sparingly/);
    const raised = await client.callTool({ name: 'needs_me_raise', arguments: { sentence: 'Rollout failed in eu-west.', level: 'error', sound: true } });
    assert.notEqual(raised.isError, true, text(raised));
    const [call] = calls;
    assert.equal(call.method, 'apply');
    assert.deepEqual(call.input.actor, { kind: 'agent', id: 'agent' });
    assert.equal(call.input.expectedRevision, undefined);
    const { eventId, ...command } = call.input.commands[0];
    assert.deepEqual(command, { type: 'attention.set', id: 'agent', source: SOURCE, reason: 'error', note: 'Rollout failed in eu-west', sound: true });
    assert.match(eventId, /^[0-9a-f-]{36}$/);
    const nothing = await client.callTool({ name: 'needs_me_withdraw', arguments: {} });
    assert.match(text(nothing), /no request/);
    assert.equal(calls.length, 1, 'nothing to withdraw sends nothing');
    const refused = await client.callTool({ name: 'needs_me_raise', arguments: { sentence: 'Done', level: 'review', sound: true } });
    assert.equal(refused.isError, true); assert.match(text(refused), /urgent/);
    assert.equal(calls.length, 1);
  } finally { await client.close(); }
  const unbound = await connect({});
  try {
    const refused = await unbound.client.callTool({ name: 'needs_me_raise', arguments: { sentence: 'Done', level: 'review' } });
    assert.equal(refused.isError, true); assert.match(unbound.text(refused), /no item of its own/);
    assert.equal(unbound.calls.length, 0);
  } finally { await unbound.client.close(); }
});

test('NEEDS-ME-AGENT-REQUEST: a hidden validation agent’s request goes on the rollout it was hidden for, and is withdrawn from there', async () => {
  const rollout = { id: 'rollout', title: 'Rollout', position: { x: 0, y: 0 }, attentionSources: { [SOURCE]: 'error' } };
  const agent = { id: 'agent', title: 'Validate', position: { x: 0, y: 0 }, hiddenAt: '2026-12-07T10:00:00.000Z', hideLabel: 'validation agent', hiddenFor: 'rollout' };
  const { client, calls, text } = await connect({ agentNodeId: 'agent' }, [rollout, agent]);
  try {
    const raised = await client.callTool({ name: 'needs_me_raise', arguments: { sentence: 'Error rate up after deploy', level: 'error' } });
    assert.notEqual(raised.isError, true, text(raised));
    assert.deepEqual(JSON.parse(text(raised)).nodeIds, ['rollout']);
    assert.equal(calls[0].input.commands[0].id, 'rollout');
    assert.deepEqual(calls[0].input.actor, { kind: 'agent', id: 'agent' });
    await client.callTool({ name: 'needs_me_withdraw', arguments: {} });
    assert.deepEqual(calls[1].input.commands, [{ type: 'attention.set', id: 'rollout', source: SOURCE, reason: null }]);
  } finally { await client.close(); }
  const alone = await connect({ agentNodeId: 'agent' }, [{ ...agent, hiddenFor: undefined }]);
  try {
    const refused = await alone.client.callTool({ name: 'needs_me_raise', arguments: { sentence: 'Done', level: 'review' } });
    assert.equal(refused.isError, true); assert.match(alone.text(refused), /nobody would see/);
    assert.equal(alone.calls.length, 0);
  } finally { await alone.client.close(); }
});

test('AGENT-07f: background_wait states the calling agent’s wait through the service, for its own item only', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' });
  try {
    const tool = (await client.listTools()).tools.find(candidate => candidate.name === 'background_wait');
    assert.ok(tool, 'registered beside needs_me_raise');
    assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}), ['sentence', 'minutes']);
    assert.match(tool.description ?? '', /background shell or watcher/);
    assert.match(tool.description ?? '', /result you will act on/);
    assert.match(tool.description ?? '', /Never for a server or watcher you merely left running/);
    assert.doesNotMatch(tool.description ?? '', /each turn end/);
    const stated = await client.callTool({ name: 'background_wait', arguments: { sentence: 'The contract suite', minutes: 15 } });
    assert.notEqual(stated.isError, true, text(stated));
    assert.deepEqual(calls, [{ method: 'runtime.run', input: { action: 'agent.wait', nodeId: 'agent', arguments: { agentNodeId: 'agent', sentence: 'The contract suite', minutes: 15 } } }]);
  } finally { await client.close(); }
  const unbound = await connect({});
  try {
    const refused = await unbound.client.callTool({ name: 'background_wait', arguments: { sentence: 'Suite', minutes: 5 } });
    assert.equal(refused.isError, true); assert.match(unbound.text(refused), /not launched from the table/);
    assert.equal(unbound.calls.length, 0);
  } finally { await unbound.client.close(); }
});
