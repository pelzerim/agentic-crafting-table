import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startWorkspaceService } from '../workspace-service/server.ts';
import { rolloutFixture } from '../../tests/fixtures/rollout.ts';

test('over MCP an agent gets GitHub’s answer to a write, never the expected result, and cannot ask for it or for the saved menu', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-best-effort-mcp-')), providers = rolloutFixture();
  providers.run.status = 'waiting'; providers.gates = [{ environment: { id: 1, name: 'production' }, wait_timer: 0, current_user_can_approve: true, reviewers: [{ type: 'Team' }] }];
  const service = await startWorkspaceService(directory, undefined, undefined, providers);
  const client = new Client({ name: 'rollout-agent', version: '1' });
  try {
    await service.control.dispatch({ commandId: 'add', expectedRevision: 0, actor: { kind: 'user', id: 'test' }, commands: [{ type: 'item.add', id: 'rollout', resourceId: 'rollout-resource', pluginId: 'github.rollout', title: 'Rollout', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'web', runId: 101 } }] });
    await service.resources.poll();
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('packages/mcp/entry.ts')], env: { ACT_DATA_DIR: directory }, stderr: 'pipe' }));
    const run = (args: Record<string, unknown>) => client.callTool({ name: 'workspace_run', arguments: { action: 'resource.action', nodeId: 'rollout', arguments: args } });
    const text = (result: Awaited<ReturnType<typeof run>>) => (result.content as { text: string }[])[0].text;

    const reads = providers.paths.length;
    const options = await run({ actionId: 'rollout.approval.options', input: { cached: true } });
    assert.notEqual(options.isError, true, text(options));
    assert.ok(providers.paths.length > reads, 'an agent’s ask reads GitHub, though it passed cached');
    const context = JSON.parse(text(options)).context;

    providers.replyToApproval(() => ({ status: 422, body: { message: 'Not allowed' } }));
    const refused = await run({ actionId: 'rollout.approve', input: { ...context, value: 'approve', requestId: crypto.randomUUID(), answerAtOnce: true } });
    assert.equal(refused.isError, true, text(refused)); assert.match(text(refused), /declined the approval/);
    assert.doesNotMatch(text(refused), /confirming/);

    providers.replyToApproval(() => ({ status: 502, body: null }));
    const unknown = await run({ actionId: 'rollout.approve', input: { ...context, value: 'approve', requestId: crypto.randomUUID() } });
    assert.equal(unknown.isError, true, text(unknown)); assert.match(text(unknown), /could not be confirmed|not confirm|unknown/i);
    assert.equal(providers.approvals.length, 2);
  } finally { await client.close(); await service.close(); await rm(directory, { recursive: true, force: true }); }
});
