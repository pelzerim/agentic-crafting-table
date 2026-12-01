import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServiceMcpServer } from './service-server.ts';

async function connect(binding: { agentNodeId?: string }, options: { subagentTools?: boolean } = { subagentTools: true }, reply: (input: any) => unknown = () => ({ subagents: [] })) {
  const calls: { method: string; input: any }[] = [];
  const server = createServiceMcpServer({ async call(method: string, input?: unknown) {
    if (method === 'settings.read') return { revision: 1, value: { agentsActForPerson: true } } as any;
    if (method === 'read') return { state: { nodes: [], resources: [] } } as any;
    calls.push({ method, input }); return reply(input) as any;
  } }, binding, options);
  const client = new Client({ name: 'subagents-agent', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const text = (result: any) => (result.content as { text: string }[])[0].text;
  return { calls, client, text };
}

test('AGENT-HANDOFF-01: workspace_subagents and workspace_move_subagent_to_map act on the calling agent’s own item only, named by its binding', async () => {
  const answer = 'The subagent "Fix" (a1) now continues as its own agent on the map: "Fix" (node n2). Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.';
  const { client, calls, text } = await connect({ agentNodeId: 'agent' }, { subagentTools: true }, input => input.arguments.operation === 'move' ? { moved: true, nodeId: 'n2', title: 'Fix', answer } : { subagents: [{ id: 'a1', description: 'Fix', state: 'running', at: '2026-11-30T10:00:00.000Z', background: false }] });
  try {
    const tools = (await client.listTools()).tools.filter(tool => tool.name.includes('subagent'));
    assert.deepEqual(tools.map(tool => [tool.name, tool.title ?? tool.annotations?.title, tool.annotations?.readOnlyHint]), [['workspace_subagents', 'Subagents on the map', true], ['workspace_move_subagent_to_map', 'Move subagent to the map', false]]);
    for (const tool of tools) assert.match(tool.description ?? '', /grown beyond a side task/);
    assert.deepEqual(Object.keys(tools[0].inputSchema.properties ?? {}), [], 'no node id: always the caller’s own');
    assert.deepEqual(Object.keys(tools[1].inputSchema.properties ?? {}), ['subagentId']);
    const listed = await client.callTool({ name: 'workspace_subagents', arguments: {} });
    assert.notEqual(listed.isError, true, text(listed));
    assert.deepEqual(calls.at(-1), { method: 'runtime.run', input: { action: 'agent.subagents.own', nodeId: 'agent', arguments: { operation: 'list', agentNodeId: 'agent' } } });
    assert.match(text(listed), /"id":"a1"/);
    const moved = await client.callTool({ name: 'workspace_move_subagent_to_map', arguments: { subagentId: 'a1' } });
    assert.deepEqual(calls.at(-1)!.input, { action: 'agent.subagents.own', nodeId: 'agent', arguments: { operation: 'move', agentId: 'a1', agentNodeId: 'agent' } });
    assert.equal(text(moved), `${answer}\nNew item: n2 "Fix".`);
  } finally { await client.close(); }
  const refusedMove = await connect({ agentNodeId: 'agent' }, { subagentTools: true }, () => ({ moved: false, notice: 'This subagent is not one of this agent’s. Nothing was moved.' }));
  try {
    const result = await refusedMove.client.callTool({ name: 'workspace_move_subagent_to_map', arguments: { subagentId: 'other' } });
    assert.equal(result.isError, true); assert.match(refusedMove.text(result), /not one of this agent’s/);
  } finally { await refusedMove.client.close(); }
  const unbound = await connect({});
  try {
    const refused = await unbound.client.callTool({ name: 'workspace_subagents', arguments: {} });
    assert.equal(refused.isError, true); assert.match(unbound.text(refused), /no item of its own/);
    assert.equal(unbound.calls.length, 0);
  } finally { await unbound.client.close(); }
});

test('AGENT-HANDOFF-01: an agent that is not Claude has no subagent tools, and workspace_run does not reach the operation', async () => {
  const codex = await connect({ agentNodeId: 'agent' }, {});
  try {
    assert.deepEqual((await codex.client.listTools()).tools.filter(tool => tool.name.includes('subagent')), []);
    const run = await codex.client.callTool({ name: 'workspace_run', arguments: { action: 'agent.subagents.own', nodeId: 'agent', arguments: { operation: 'list', agentNodeId: 'agent' } } });
    assert.equal(run.isError, true); assert.match(codex.text(run), /workspace_subagents/);
    assert.equal(codex.calls.length, 0);
  } finally { await codex.client.close(); }
});
