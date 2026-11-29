import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareClaude } from './claude.ts';
import { launchSchema } from './protocol.ts';
import { WorkspaceControl, MemoryStore } from '../core/control.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';
import { BOX_AGENT_EXECUTABLES, BOX_DIRECTORY } from '../remote-boxes/install.ts';
import { BOX_SUPERVISOR_DIRECTORY } from '../remote-boxes/link.ts';

const BOX = '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6';
async function fixture(t: { after(fn: () => unknown): void }) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-box-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const control = new WorkspaceControl(new MemoryStore());
  await control.apply({ type: 'project.create', id: 'project', title: 'Billing', summary: 'Facts', position: { x: 0, y: 0 } }, 0);
  const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
  const request = (data: Record<string, unknown>): ResourceCreate => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 1, pluginId: 'agent.session', title: 'Box task', projectId: 'project', position: { x: 0, y: 0 }, data: { provider: 'claude', model: 'opus', task: 'Fix the build', ...data } as never });
  return { directory, control, runtime, request };
}

test('BOX-RUNTIME-02: a Claude launch for a box runs on that box: its folder, executable, hooks and files are the box\'s, nothing of this computer', async t => {
  const f = await fixture(t);
  const request = f.request({ runsOn: BOX, cwd: '/home/ubuntu/work/billing' });
  const plan = prepareClaude({ request, state: await f.control.read(), directory: f.directory, runtime: f.runtime, capability: BOX_AGENT_EXECUTABLES.claude });
  assert.equal(plan.supervisorId, BOX);
  assert.equal(plan.launch.executable, '/usr/local/bin/claude');
  assert.equal(plan.launch.cwd, '/home/ubuntu/work/billing');
  assert.match(plan.launch.workspaceId, /^box:/);
  launchSchema.parse(plan.launch);
  const launchFolder = `${BOX_SUPERVISOR_DIRECTORY}/agent-launches/${request.requestId}`, args = plan.launch.args;
  assert.equal(args[args.indexOf('--plugin-dir') + 1], `${launchFolder}/plugin`);
  const hooks = JSON.parse(plan.launch.files!['plugin/hooks/hooks.json']);
  assert.deepEqual(hooks.hooks.Stop[0].hooks[0].args, ['/usr/local/bin/node', `${BOX_DIRECTORY}/bundle/agent-hook.cjs`, '--supervisor', BOX_SUPERVISOR_DIRECTORY, request.nodeId, request.requestId, request.requestId], 'hooks report through the box supervisor\'s journal');
  assert.ok(plan.launch.files!['plugin/.claude-plugin/plugin.json']);
  // BOX-GOAL-08: on a box the agent runs without permission prompts.
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions');
  assert.equal(plan.launch.withoutPermissionPrompts, true); assert.equal(plan.launch.watchActivity, true, 'its output counts towards the box\'s idle stop');
  // The agent's own `act-box doctor` answers for its session's secrets, as its goal's check does.
  assert.equal(plan.launch.bindings?.ACT_SESSION_ID, request.requestId);
  // BOX-MCP-03: the table tools reach the box through the link: a pipe on the box, bound to this item.
  assert.equal(args[args.indexOf('--mcp-config') + 1], `${launchFolder}/mcp.json`);
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'mcp__crafting_table');
  assert.deepEqual(JSON.parse(plan.launch.files!['mcp.json']), { mcpServers: { crafting_table: { type: 'stdio', command: '/usr/local/bin/node', args: [`${BOX_DIRECTORY}/bundle/box-mcp-pipe.cjs`, request.nodeId] } } });
  assert.ok(!args.includes('--remote-control'));
  // The confirmation for running without permission prompts is answered by the launch itself; nobody is there to answer it.
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { showThinkingSummaries: true, verbose: false, disableRemoteControl: true, skipDangerousModePermissionPrompt: true });
  const everything = JSON.stringify(plan.launch);
  for (const local of [f.directory, f.runtime.executable, f.runtime.entrypoint, f.runtime.directory]) assert.ok(!everything.includes(local), `nothing of this computer: ${local}`);
  assert.deepEqual(plan.launch.continueArgs?.slice(0, 2), ['--resume', request.requestId]);
  const item = plan.commands.find(command => command.type === 'item.add') as { data: Record<string, unknown> };
  assert.equal(item.data.runsOn, BOX);
});

test('a box launch without a folder starts in the box user\'s home; a folder that is not a plain absolute box path is refused', async t => {
  const f = await fixture(t);
  const plan = prepareClaude({ request: f.request({ runsOn: BOX }), state: await f.control.read(), directory: f.directory, runtime: f.runtime, capability: BOX_AGENT_EXECUTABLES.claude });
  assert.equal(plan.launch.cwd, '/home/ubuntu');
  const state = await f.control.read();
  for (const cwd of ['work/billing', '/home/ubuntu/../root', '/home/ubuntu/my work', '/etc']) {
    assert.throws(() => prepareClaude({ request: f.request({ runsOn: BOX, cwd }), state, directory: f.directory, runtime: f.runtime, capability: BOX_AGENT_EXECUTABLES.claude }), /folder on the box/, cwd);
  }
});

test('a box agent resumed later launches on its box again, without being told', async t => {
  const f = await fixture(t);
  const first = prepareClaude({ request: f.request({ runsOn: BOX, cwd: '/home/ubuntu/work/billing' }), state: await f.control.read(), directory: f.directory, runtime: f.runtime, capability: BOX_AGENT_EXECUTABLES.claude });
  await f.control.dispatch({ commandId: randomUUID(), expectedRevision: (await f.control.read()).revision, actor: { kind: 'user', id: 'test' }, commands: first.commands });
  const resumed = prepareClaude({ request: { ...f.request({}), data: {} }, resumeNodeId: first.nodeId, state: await f.control.read(), directory: f.directory, runtime: f.runtime, capability: BOX_AGENT_EXECUTABLES.claude });
  assert.equal(resumed.supervisorId, BOX);
  assert.equal(resumed.launch.cwd, '/home/ubuntu/work/billing');
  assert.equal(resumed.launch.args[resumed.launch.args.indexOf('--resume') + 1], first.launch.args[first.launch.args.indexOf('--session-id') + 1]);
});
