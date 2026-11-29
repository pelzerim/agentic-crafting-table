import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServiceMcpServer } from './service-server.ts';
import { buildAgentToolContext } from '../../src/agents/tool-context.ts';
import { createPluginPackageRegistry } from '../../src/resource-plugins/builtins.ts';

async function connect(binding: { agentNodeId?: string }) {
  const calls: { method: string; input: any }[] = [];
  const server = createServiceMcpServer({ async call(method: string, input?: unknown) {
    if (method === 'settings.read') return { revision: 1, value: { agentsActForPerson: true } } as any;
    calls.push({ method, input }); return { ok: true } as any;
  } }, binding);
  const client = new Client({ name: 'box-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const text = (result: any) => (result.content as { text: string }[])[0].text;
  return { calls, client, text };
}

test('BOX-MCP-01: the box tools act on the box the calling agent runs on and take no box id', async () => {
  const { client, calls } = await connect({ agentNodeId: 'agent' });
  try {
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('box_') && !tool.name.startsWith('box_setup_'));
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['box_disk_grow', 'box_idle_set', 'box_resize', 'box_status']);
    for (const tool of tools) for (const name of Object.keys(tool.inputSchema.properties ?? {})) assert.doesNotMatch(name, /box|node|item/i, `${tool.name} names no box or item`);
    const asked = [
      ['box_status', {}, { operation: 'own-status' }], ['box_resize', { size: 'small' }, { operation: 'own-resize', size: 'small' }],
      ['box_disk_grow', { diskGb: 200 }, { operation: 'own-grow', diskGb: 200 }], ['box_idle_set', { minutes: 30 }, { operation: 'own-idle', minutes: 30 }],
    ] as const;
    for (const [name, input, expected] of asked) {
      await client.callTool({ name, arguments: input });
      assert.deepEqual(calls.at(-1), { method: 'runtime.run', input: { action: 'box.boxes', nodeId: 'agent', arguments: { ...expected, agentNodeId: 'agent' } } }, name);
    }
  } finally { await client.close(); }
  const unbound = await connect({});
  try {
    const refused = await unbound.client.callTool({ name: 'box_status', arguments: {} });
    assert.equal(refused.isError, true); assert.match(unbound.text(refused), /launched from the table/);
    assert.equal(unbound.calls.length, 0);
  } finally { await unbound.client.close(); }
});

test('through workspace_run an agent reaches no box operation of its own box: it is sent to the box tools', async () => {
  const { client, calls, text } = await connect({ agentNodeId: 'agent' });
  try {
    for (const operation of ['own-status', 'own-resize', 'own-grow', 'own-idle']) {
      const result = await client.callTool({ name: 'workspace_run', arguments: { action: 'box.boxes', nodeId: 'agent', arguments: { operation, agentNodeId: 'other' } } });
      assert.equal(result.isError, true, operation); assert.match(text(result), /box_/, operation);
    }
    assert.equal(calls.length, 0);
  } finally { await client.close(); }
});

test('the agent guide names the box tools in one short line', () => {
  const snippet = createPluginPackageRegistry().agentGuide().find(entry => entry.id === 'box.guide');
  assert.ok(snippet, 'the box package adds its guide text');
  assert.ok(snippet.text.length <= 640, `${snippet.text.length} characters`);
  for (const name of ['box_status', 'box_resize', 'box_disk_grow', 'box_idle_set']) assert.match(snippet.text, new RegExp(name));
  assert.match(snippet.text, /docker image prune/);
  // BOX-MCP-04: the one way a box agent changes the map beyond its status, in the shape the box allowlist takes.
  for (const part of ['workspace_apply item.add', 'data:{url}', 'links:[{agent:true,kind:"reference"}]', 'workspace_create_item']) assert.ok(snippet.text.includes(part), part);
  // The type ids it names are the ones the box allowlist takes, so the first call works.
  for (const part of ['pluginId github.pull-request for a pull request URL', 'github.issue for an issue URL', 'web.link for any other page']) assert.ok(snippet.text.includes(part), part);
  assert.ok(buildAgentToolContext({ agentNodeId: 'agent' }).prompt.includes(snippet.text));
});

test('H1: the bridge of a box agent registers only the tools the box allowlist allows', async () => {
  const { BOX_CALLER_TOOLS } = await import('../core/box-callers.ts');
  const server = createServiceMcpServer({ async call() { return {} as never; } }, { agentNodeId: 'agent' }, { tools: BOX_CALLER_TOOLS.allowed });
  const client = new Client({ name: 'box-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try { assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), [...BOX_CALLER_TOOLS.allowed].sort()); } finally { await client.close(); }
});

test('BOX-SETUP-AGENT-04: the box setup tools act on the box the calling setup agent sets up and take no box id', async () => {
  const { client, calls } = await connect({ agentNodeId: 'setup-agent' });
  try {
    const tools = (await client.listTools()).tools.filter(tool => tool.name.startsWith('box_setup_'));
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['box_setup_retry', 'box_setup_status', 'box_setup_use_subnets']);
    for (const tool of tools) for (const name of Object.keys(tool.inputSchema.properties ?? {})) assert.doesNotMatch(name, /box|node|item/i, `${tool.name} names no box or item`);
    const asked = [['box_setup_status', {}, { operation: 'setup-status' }], ['box_setup_retry', {}, { operation: 'setup-retry' }],
      ['box_setup_use_subnets', { subnetIds: ['subnet-0000000a'] }, { operation: 'setup-use-subnets', subnetIds: ['subnet-0000000a'] }]] as const;
    for (const [name, input, expected] of asked) {
      await client.callTool({ name, arguments: input });
      assert.deepEqual(calls.at(-1), { method: 'runtime.run', input: { action: 'box.boxes', nodeId: 'setup-agent', arguments: { ...expected, agentNodeId: 'setup-agent' } } }, name);
    }
    for (const operation of ['setup-status', 'setup-retry', 'setup-use-subnets']) {
      const before = calls.length, result = await client.callTool({ name: 'workspace_run', arguments: { action: 'box.boxes', nodeId: 'setup-agent', arguments: { operation, agentNodeId: 'setup-agent' } } });
      assert.equal(result.isError, true, operation); assert.equal(calls.length, before, operation);
    }
  } finally { await client.close(); }
});

test('BOX-SETUP-AGENT-04: a box setup agent\'s bridge registers its own tools and nothing else', async () => {
  const { SETUP_AGENT_TOOLS } = await import('../../src/resource-plugins/items/remote-box/boxes.ts');
  const server = createServiceMcpServer({ async call() { return {} as never; } }, { agentNodeId: 'setup-agent' }, { tools: SETUP_AGENT_TOOLS });
  const client = new Client({ name: 'box-setup-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try { assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), [...SETUP_AGENT_TOOLS].sort()); } finally { await client.close(); }
});
