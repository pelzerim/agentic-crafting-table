import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServiceMcpServer } from './service-server.ts';

async function connect(binding: { agentNodeId?: string }) {
  const calls: { method: string; input: any }[] = [];
  const server = createServiceMcpServer({ async call(method: string, input?: unknown) {
    if (method === 'settings.read') return { revision: 1, value: { agentsActForPerson: true } } as any;
    if (method === 'read') return { state: { nodes: [], resources: [] } } as any;
    calls.push({ method, input }); return { ok: true } as any;
  } }, binding);
  const client = new Client({ name: 'secrets-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const text = (result: any) => (result.content as { text: string }[])[0].text;
  return { calls, client, text };
}

test('secrets_list and secrets_request act only on the calling agent’s own item and say who calls', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' });
  try {
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('secrets_'));
    assert.deepEqual(tools.map(tool => [tool.name, tool.annotations?.readOnlyHint]), [['secrets_list', true], ['secrets_request', false]]);
    assert.deepEqual(Object.keys(tools[0].inputSchema.properties ?? {}), [], 'secrets_list takes no item: it is always the caller’s own');
    const listed = await client.callTool({ name: 'secrets_list', arguments: {} });
    assert.notEqual(listed.isError, true, text(listed));
    assert.deepEqual(calls.at(-1), { method: 'runtime.run', input: { action: 'agent.secrets', nodeId: 'agent', arguments: { operation: 'list', agentNodeId: 'agent' } } });
    await client.callTool({ name: 'secrets_request', arguments: { name: 'DEPLOY_TOKEN', reason: 'to read the deploy status' } });
    assert.deepEqual(calls.at(-1)!.input, { action: 'agent.secrets', nodeId: 'agent', arguments: { operation: 'request', name: 'DEPLOY_TOKEN', reason: 'to read the deploy status', agentNodeId: 'agent' } });
  } finally { await client.close(); }
  const unbound = await connect({});
  try {
    const refused = await unbound.client.callTool({ name: 'secrets_list', arguments: {} });
    assert.equal(refused.isError, true); assert.match(unbound.text(refused), /no item of its own/);
    assert.equal(unbound.calls.length, 0);
  } finally { await unbound.client.close(); }
});

test('through workspace_run an agent reaches neither its secrets nor the Settings secrets operation', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' });
  try {
    const own = await client.callTool({ name: 'workspace_run', arguments: { action: 'agent.secrets', nodeId: 'agent', arguments: { operation: 'list' } } });
    assert.equal(own.isError, true); assert.match(text(own), /secrets_list/);
    const settings = await client.callTool({ name: 'workspace_run', arguments: { action: 'secrets', nodeId: 'secrets', arguments: { operation: 'list' } } });
    assert.equal(settings.isError, true); assert.match(text(settings), /person/);
    assert.equal(calls.length, 0);
  } finally { await client.close(); }
});
