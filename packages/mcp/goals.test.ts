import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServiceMcpServer } from './service-server.ts';

async function connect(binding: { agentNodeId?: string }, agentsActForPerson = false) {
  const calls: { method: string; input: any }[] = [];
  const server = createServiceMcpServer({ async call(method: string, input?: unknown) {
    if (method === 'settings.read') return { revision: 1, value: { agentsActForPerson } } as any;
    if (method === 'read') return { state: { nodes: [], resources: [] } } as any;
    calls.push({ method, input }); return { state: 'running' } as any;
  } }, binding);
  const client = new Client({ name: 'goal-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const text = (result: any) => (result.content as { text: string }[])[0].text;
  return { calls, client, text };
}

test('goal_set, goal_status and goal_stop act on the calling agent\'s own item unless they name another, and say who calls', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' });
  try {
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('goal_'));
    assert.deepEqual(tools.map(tool => [tool.name, tool.annotations?.readOnlyHint]), [['goal_set', false], ['goal_status', true], ['goal_stop', false]]);
    const set = await client.callTool({ name: 'goal_set', arguments: { text: 'Make the tests pass', check: ['npm', 'test'], limits: { iterations: 10 } } });
    assert.notEqual(set.isError, true, text(set));
    assert.deepEqual(calls.at(-1), { method: 'runtime.run', input: { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'set', text: 'Make the tests pass', check: ['npm', 'test'], limits: { iterations: 10 }, agentNodeId: 'agent' } } });
    await client.callTool({ name: 'goal_status', arguments: { nodeId: 'other' } });
    assert.deepEqual(calls.at(-1)!.input, { action: 'agent.goal', nodeId: 'other', arguments: { operation: 'status', agentNodeId: 'agent' } });
    await client.callTool({ name: 'goal_stop', arguments: {} });
    assert.deepEqual(calls.at(-1)!.input.arguments, { operation: 'stop', agentNodeId: 'agent' });
  } finally { await client.close(); }
  const unbound = await connect({});
  try {
    const refused = await unbound.client.callTool({ name: 'goal_stop', arguments: {} });
    assert.equal(refused.isError, true); assert.match(unbound.text(refused), /nodeId/);
    await unbound.client.callTool({ name: 'goal_stop', arguments: { nodeId: 'agent' } });
    assert.notEqual(unbound.calls.at(-1)!.input.arguments.agentNodeId, 'agent', 'a client the table did not launch never counts as the item itself');
  } finally { await unbound.client.close(); }
});

test('through workspace_run, setting or stopping a goal acts for the person; reading it does not', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' }, false);
  try {
    const refused = await client.callTool({ name: 'workspace_run', arguments: { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'stop' } } });
    assert.equal(refused.isError, true); assert.match(text(refused), /Agents may act for you/);
    const read = await client.callTool({ name: 'workspace_run', arguments: { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'status' } } });
    assert.notEqual(read.isError, true, text(read));
    assert.equal(calls.length, 1);
  } finally { await client.close(); }
});

test('through workspace_run an agent never sets or confirms a goal: goal_set proposes one, and only the person confirms it', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' }, true);
  try {
    const set = await client.callTool({ name: 'workspace_run', arguments: { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'set', text: 'x', check: ['true'] } } });
    assert.equal(set.isError, true); assert.match(text(set), /goal_set/);
    const confirm = await client.callTool({ name: 'workspace_run', arguments: { action: 'agent.goal', nodeId: 'agent', arguments: { operation: 'confirm' } } });
    assert.equal(confirm.isError, true); assert.match(text(confirm), /person/);
    assert.equal(calls.length, 0);
  } finally { await client.close(); }
});
