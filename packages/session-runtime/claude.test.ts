import { settingsSchema } from '../core/settings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareClaude, supportsClaudeAgent, supportsClaudeAutoMode, supportsClaudeEffort } from './claude.ts';
import { BOX_AGENT_EXECUTABLES, BOX_HOME } from '../remote-boxes/install.ts';
import { SETUP_AGENT_VARIABLES } from '../remote-boxes/setup-agent-environment.ts';
import { CLAUDE_ORIENTATION_PROMPT } from '../../src/agents/claude-orientation.ts';
import { WorkspaceControl, MemoryStore } from '../core/control.ts';
import type { ResourceCreate } from '../core/resource-creation.ts';
import { readAgentPlan } from './agent-plan.ts';

test('Claude plans keep native arguments, trusted guide and project brief separate and preserve resume identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), "craft-claude-'-$-"));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    await control.apply({ type: 'project.create', id: 'project', title: 'Billing', summary: 'Project facts should not become system instructions', position: { x: 0, y: 0 } }, 0);
    const request: ResourceCreate = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 1, pluginId: 'agent.session', title: 'Claude task', projectId: 'project', position: { x: 300, y: 0 }, data: { provider: 'claude', model: 'opus', cwd: directory, task: 'Keep $(printf untrusted) as literal task text', summary: 'My edited brief', systemPrompt: 'Caller must not replace the guide' } };
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: '2.1.281 (test capability)' };
    const plan = prepareClaude({ request, state: await control.read(), directory, runtime, capability });
    const linkedRequest: ResourceCreate = { ...request, requestId: randomUUID(), nodeId: randomUUID(), connection: { id: randomUUID(), otherId: 'project', kind: 'context', sourceIsNew: false } };
    const linkedPlan = prepareClaude({ request: linkedRequest, state: await control.read(), directory, runtime, capability });
    assert.deepEqual(linkedPlan.commands.at(-1), { type: 'link.save', link: { id: linkedRequest.connection!.id, sourceId: 'project', targetId: linkedRequest.nodeId, kind: 'context', label: '' } });
    const args = plan.launch.args;
    assert.ok(args.includes('--remote-control'));
    assert.throws(() => settingsSchema.parse({ claude: { arguments: ['--resume=other'] } }), /managed/);
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'auto');
    assert.equal(args[args.indexOf('--allowedTools') + 1], 'mcp__crafting_table', 'the table tools are pre-approved so auto mode never classifies them');
    const configured = prepareClaude({ request: { ...request, requestId: randomUUID() }, state: await control.read(), directory, runtime, capability, settings: { remoteControl: false, autoMode: false, arguments: ['--effort', 'high', '--verbose'] } });
    assert.equal(configured.launch.args[configured.launch.args.indexOf('--permission-mode') + 1], 'default');
    assert.ok(!configured.launch.args.includes('--remote-control'));
    assert.deepEqual(JSON.parse(configured.launch.args[configured.launch.args.indexOf('--settings') + 1]), { disableRemoteControl: true, showThinkingSummaries: true, verbose: false });
    assert.equal(configured.launch.args[configured.launch.args.indexOf('--effort') + 1], 'high');

    assert.equal(plan.launch.executable, capability.executable);
    // Claude only probes for synchronized output in terminals it knows; the table's frames must still be whole.
    assert.deepEqual(plan.launch.bindings, { CLAUDE_CODE_FORCE_SYNC_OUTPUT: '1' });
    assert.equal(args[args.indexOf('--session-id') + 1], request.requestId);
    const guide = args[args.indexOf('--append-system-prompt') + 1];
    assert.match(guide, /Keep the map in sync/); assert.ok(!guide.includes('My edited brief')); assert.ok(!guide.includes('Caller must not replace'));
    assert.ok(args.at(-1)!.includes('My edited brief')); assert.ok(args.at(-1)!.includes('$(printf untrusted)'));
    const config = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1], 'utf8'));
    assert.equal(config.mcpServers.crafting_table.env.ACT_NODE_ID, request.nodeId);
    assert.equal(config.mcpServers.crafting_table.env.ELECTRON_RUN_AS_NODE, '1');
    const plugin = args[args.indexOf('--plugin-dir') + 1];
    const hooks = JSON.parse(await readFile(join(plugin, 'hooks', 'hooks.json'), 'utf8'));
    assert.equal(hooks.hooks.SessionStart[0].hooks[0].command, '/usr/bin/env');
    assert.ok(hooks.hooks.SessionStart[0].hooks[0].args.includes(directory));
    assert.equal(hooks.hooks.Stop[0].hooks[0].args.at(-1), runtime.directory, 'a hook tells the supervisor of its machine how the turn goes');
    // A goal starts the process again on the same conversation, with the same bindings and no opening prompt.
    assert.deepEqual(plan.launch.continueArgs, ['--resume', request.requestId, ...args.slice(2, args.indexOf('--'))]);
    assert.deepEqual(hooks.hooks.SubagentStop[0].hooks[0].args, hooks.hooks.Stop[0].hooks[0].args, 'background subagent completions reach the table');
    assert.deepEqual(hooks.hooks.TeammateIdle[0].hooks[0].args, hooks.hooks.Stop[0].hooks[0].args, 'a teammate going idle reaches the table');
    for (const event of ['SubagentStart', 'PreCompact', 'PostCompact', 'PostToolUseFailure', 'PermissionDenied', 'TaskCreated', 'TaskCompleted', 'PostModelSwitch']) assert.deepEqual(hooks.hooks[event]?.[0].hooks[0].args, hooks.hooks.Stop[0].hooks[0].args, `${event} reaches the table`);
    assert.deepEqual(Object.keys(hooks.hooks).filter(event => hooks.hooks[event][0].hooks[0].async), ['PostToolUse'], 'a late PreToolUse could clear the permission prompt that follows it');
    assert.equal(hooks.hooks.WorktreeCreate, undefined, 'that hook would have to create the worktree itself'); assert.equal(hooks.hooks.WorktreeRemove, undefined);
    assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { showThinkingSummaries: true, verbose: false });
    assert.ok(!args.includes('--verbose')); assert.ok(!args.includes('--dangerously-skip-permissions'));
    const expanded = prepareClaude({ request: { ...request, requestId: randomUUID() }, state: await control.read(), directory, runtime, capability,
      thinking: 'expanded', settings: { ...settingsSchema.parse({}).claude, arguments: ['--effort', 'high'] } });
    assert.ok(expanded.launch.args.slice(0, expanded.launch.args.indexOf('--')).includes('--verbose'));
    assert.equal(expanded.launch.args[expanded.launch.args.indexOf('--effort') + 1], 'high');
    assert.deepEqual(prepareClaude({ request, state: await control.read(), directory, runtime, capability, settings: { remoteControl: false, autoMode: false, arguments: ['--verbose'] } }), plan, 'retry retains the original argv despite settings changes');
    const legacy = prepareClaude({ request: { ...request, requestId: randomUUID() }, state: await control.read(), directory, runtime, capability, settings: { remoteControl: true, autoMode: true, arguments: ['--permission-mode=plan', '--verbose'] } });
    assert.equal(legacy.launch.args[legacy.launch.args.indexOf('--permission-mode') + 1], 'plan');
    assert.equal(legacy.launch.args.filter(arg => arg.startsWith('--permission-mode')).length, 1);
    const unsupportedInput = { request: { ...request, requestId: randomUUID() }, state: await control.read(), directory, runtime, capability: { ...capability, autoMode: false } };
    assert.throws(() => prepareClaude(unsupportedInput), /turn off Auto mode/);
    const manual = prepareClaude({ ...unsupportedInput, settings: { remoteControl: true, autoMode: false, arguments: [] } });
    assert.equal(manual.launch.args[manual.launch.args.indexOf('--permission-mode') + 1], 'default');
    assert.throws(() => prepareClaude({ request: { ...request, title: 'Changed replay' }, state: {} as any, directory, runtime, capability }), /reused/);
    await control.dispatch({ commandId: 'create-agent', expectedRevision: 1, actor: { kind: 'system', id: 'test' }, commands: plan.commands });
    const state = await control.read();
    const resumed = prepareClaude({ request: { ...request, requestId: randomUUID(), expectedRevision: state.revision, data: {} }, state, directory, runtime, capability, resumeNodeId: request.nodeId });
    assert.equal(resumed.launch.args[resumed.launch.args.indexOf('--resume') + 1], request.requestId);
    assert.deepEqual(resumed.launch.continueArgs, resumed.launch.args.includes('--') ? resumed.launch.args.slice(0, resumed.launch.args.indexOf('--')) : resumed.launch.args);
    assert.equal(resumed.launch.args[resumed.launch.args.indexOf('--permission-mode') + 1], 'auto');
    assert.notEqual(resumed.launch.sessionId, plan.launch.sessionId);
    assert.equal(resumed.nodeId, plan.nodeId); assert.equal(resumed.launch.workspaceId, plan.launch.workspaceId);
    const pickerRequest = { ...request, requestId: randomUUID(), data: { resumeNativeSessionId: request.requestId } };
    const pickerInput = { request: { ...request, requestId: pickerRequest.requestId, expectedRevision: state.revision, data: {} }, state, directory, runtime, capability, resumeNodeId: request.nodeId, originRequest: pickerRequest };
    const pickerPlan = prepareClaude(pickerInput);
    assert.deepEqual(pickerPlan.source, { request: pickerRequest });
    assert.deepEqual(prepareClaude(pickerInput), pickerPlan);
    assert.throws(() => prepareClaude({ ...pickerInput, originRequest: { ...pickerRequest, title: 'Changed' } }), /reused/);

    assert.ok(!resumed.launch.args.includes('--session-id')); assert.ok(!resumed.launch.args.some(value => value.includes('Your task')));
    const recovery = prepareClaude({ request: { ...request, requestId: randomUUID(), expectedRevision: state.revision, data: {} }, state, directory, runtime, capability, resumeNodeId: request.nodeId, continueWork: true });
    assert.equal(recovery.launch.args[recovery.launch.args.indexOf('--resume') + 1], request.requestId);
    assert.match(recovery.launch.args.at(-1)!, /reopened.*unfinished user task/);
    assert.match(recovery.launch.args.at(-1)!, /do not repeat completed actions/);
    await control.apply({ type: 'node.update', id: 'project', workingDirectory: directory }, state.revision);
    const externalId = randomUUID(), importedRequest = { ...request, requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), data: { resumeNativeSessionId: externalId, cwd: '/wrong/untrusted/folder' } };
    const imported = prepareClaude({ request: importedRequest, state: await control.read(), directory, runtime, capability, native: { nativeSessionId: externalId, cwd: directory } });
    assert.equal(imported.launch.args[imported.launch.args.indexOf('--resume') + 1], externalId);
    assert.equal(imported.launch.cwd, plan.launch.cwd);
    assert.ok(!imported.launch.args.includes('--model'), 'external resume keeps Claude’s original model');
    assert.ok(!imported.launch.args.includes('--'), 'resume must not send a new task');
    assert.equal(imported.nodeId, importedRequest.nodeId);
    const idleRequest = { ...request, requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: (await control.read()).revision, data: { provider: 'claude', model: 'fable' } };
    const blank = prepareClaude({ request: { ...idleRequest, requestId: randomUUID() }, state: await control.read(), directory, runtime, capability, blank: true });
    assert.ok(!blank.launch.args.includes('--'), 'a blank session sends no first prompt');
    const idle = prepareClaude({ request: idleRequest, state: await control.read(), directory, runtime, capability });
    assert.equal(idle.launch.cwd, plan.launch.cwd);
    assert.equal(idle.launch.args[idle.launch.args.indexOf('--model') + 1], 'fable');
    assert.equal(idle.launch.args.at(-1), CLAUDE_ORIENTATION_PROMPT);
    assert.equal(idle.launch.args.at(-2), '--');
    assert.match(CLAUDE_ORIENTATION_PROMPT, /What next/);
    assert.match(CLAUDE_ORIENTATION_PROMPT, /wait for my choice/);
    assert.match(CLAUDE_ORIENTATION_PROMPT, /captured revision/);
    assert.ok(CLAUDE_ORIENTATION_PROMPT.length <= 900, 'the opening prompt stays short');
    assert.match(CLAUDE_ORIENTATION_PROMPT, /nothing is connected[^.]*one or two sentences/i);
    assert.doesNotMatch(CLAUDE_ORIENTATION_PROMPT, /for example/i);
    const savedContext = JSON.parse(await readFile(join(directory, 'agent-launches', idleRequest.requestId, 'context.json'), 'utf8'));
    assert.equal(savedContext.initialPrompt, CLAUDE_ORIENTATION_PROMPT);
    assert.ok(!savedContext.systemPrompt.includes('Project facts should not become system instructions'));
    const floating = prepareClaude({ request: { ...idleRequest, requestId: randomUUID(), projectId: undefined, data: { cwd: directory } }, state: await control.read(), directory, runtime, capability });
    assert.equal(floating.launch.args.at(-1), CLAUDE_ORIENTATION_PROMPT);
    assert.equal((idle.commands[0] as any).data.cwd, plan.launch.cwd);
    await control.apply({ type: 'node.update', id: 'project', workingDirectory: '/new/project/default' }, idleRequest.expectedRevision);
    assert.deepEqual(prepareClaude({ request: idleRequest, state: await control.read(), directory, runtime, capability }), idle, 'retry preserves copied working directory');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Claude capability detects the auto choice only in the permission-mode option', () => {
  assert.equal(supportsClaudeAutoMode('--permission-mode <mode> Permission mode\n  (choices: "acceptEdits", "auto", "default")\n  --remote-control [name]'), true);
  assert.equal(supportsClaudeAutoMode('--permission-mode <mode> (choices: "default", "plan")\n  --autocompact <auto|tokens> Default "auto"'), false);
  assert.equal(supportsClaudeAutoMode('--autocompact <auto|tokens> Default "auto"'), false);
});

test('a new Claude session without a folder uses the launch fallback only after the project folder', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-fallback-'));
  try {
    const project = join(directory, 'project'), fallback = join(directory, 'fallback');
    await mkdir(project); await mkdir(fallback);
    const control = new WorkspaceControl(new MemoryStore());
    await control.apply({ type: 'project.create', id: 'bare', title: 'Bare', position: { x: 0, y: 0 } }, 0);
    await control.apply({ type: 'project.create', id: 'owned', title: 'Owned', workingDirectory: project, position: { x: 2000, y: 0 } }, 1);
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: 'fixture' };
    const request = (projectId: string): ResourceCreate => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 2, pluginId: 'agent.session', title: 'Claude', projectId, position: { x: 300, y: 0 }, data: { provider: 'claude' } });
    const state = await control.read();
    assert.throws(() => prepareClaude({ request: request('bare'), state, directory, runtime, capability }), /working directory/);
    const bare = request('bare'), planned = prepareClaude({ request: bare, state, directory, runtime, capability, fallbackDirectory: fallback });
    assert.equal(planned.launch.cwd, await realpath(fallback));
    assert.deepEqual(prepareClaude({ request: bare, state, directory, runtime, capability, fallbackDirectory: project }), planned, 'a retry keeps the directory it froze');
    assert.equal(prepareClaude({ request: request('owned'), state, directory, runtime, capability, fallbackDirectory: fallback }).launch.cwd, await realpath(project));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a host-prepared launch replaces the opening prompt and keeps its provenance with the session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-hosted-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    await control.apply({ type: 'project.create', id: 'project', title: 'Billing', position: { x: 0, y: 0 } }, 0);
    const request: ResourceCreate = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 1, pluginId: 'agent.session', title: 'Architecture · #42', projectId: 'project', position: { x: 300, y: 0 },
      connection: { id: randomUUID(), otherId: 'pr', kind: 'context', sourceIsNew: false }, data: { provider: 'claude', model: 'opus', cwd: directory } };
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: '2.1.281 (test capability)' };
    const hosted = { prompt: 'Read the architecture request file.', data: { architecture: { key: 'pr-architecture:fixture', sourcePrId: 'pr', headSha: 'a'.repeat(40) } } };
    const plan = prepareClaude({ request, state: await control.read(), directory, runtime, capability, hosted });
    assert.equal(plan.launch.args.at(-1), hosted.prompt);
    assert.ok(!plan.launch.args.includes(CLAUDE_ORIENTATION_PROMPT));
    const added = plan.commands.find(command => command.type === 'item.add') as { data: Record<string, unknown> };
    assert.deepEqual(added.data.architecture, hosted.data.architecture);
    assert.equal(added.data.provider, 'claude');
    assert.deepEqual(plan.commands.at(-1), { type: 'link.save', link: { id: request.connection!.id, sourceId: 'pr', targetId: request.nodeId, kind: 'context', label: '' } });
    assert.deepEqual(prepareClaude({ request, state: await control.read(), directory, runtime, capability, hosted }), plan);
    const state = await control.read();
    assert.throws(() => prepareClaude({ request, state, directory, runtime, capability, hosted: { ...hosted, prompt: 'Something else' } }), /reused/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a Claude opening prompt is held to what the platform it starts on takes, a box counting as Linux, and refused before any plan', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-platform-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: '2.1.281 (test capability)' };
    const request = (data: Record<string, string> = {}): ResourceCreate => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate · App / Deploy', position: { x: 0, y: 0 }, data: { provider: 'claude', cwd: directory, ...data } });
    const state = await control.read();
    const prepare = (target: ResourceCreate, prompt: string, platform: NodeJS.Platform) => prepareClaude({ request: target, state, directory, runtime, capability, hosted: { prompt, data: {} }, platform });
    const accented = 'é'.repeat(70_000);
    assert.equal(prepare(request(), accented, 'darwin').launch.args.at(-1), accented);
    const windows = request();
    assert.throws(() => prepare(windows, 'x'.repeat(34_000), 'win32'), (error: Error) => /^The opening prompt makes the command line [\d,]+ characters long; on Windows an agent launch takes at most 32,767\.$/.test(error.message));
    assert.equal(readAgentPlan(directory, windows.requestId), undefined);
    const box = request({ runsOn: '5d0c6f1e-8a2b-4c3d-9e4f-a1b2c3d4e5f6', cwd: '/home/ubuntu' });
    assert.throws(() => prepare(box, accented, 'darwin'), (error: Error) => error.message === 'The opening prompt has 140,000 bytes; on Linux an agent launch takes at most 131,071 bytes.');
    assert.equal(readAgentPlan(directory, box.requestId), undefined);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a host-prepared launch placed by an item lands beside it with labelled connections, the default model and no fixed position', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-placed-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    await control.apply({ type: 'project.create', id: 'project', title: 'Web', position: { x: 0, y: 0 } }, 0);
    const link = (otherId: string, label?: string) => ({ id: randomUUID(), otherId, kind: 'context' as const, sourceIsNew: false, ...(label ? { label } : {}) });
    const request: ResourceCreate = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate · App / Deploy', projectId: 'project', placedBy: 'rollout',
      connections: [link('rollout', 'Validation'), link('pr')], data: { provider: 'claude', cwd: directory } };
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const plan = prepareClaude({ request, state: await control.read(), directory, runtime, capability: { executable: '/Users/example/.local/bin/claude', version: '2.1.281 (test capability)' }, hosted: { prompt: 'Check whether this rollout works as intended.', data: {} } });
    const added = plan.commands.find(command => command.type === 'item.add') as { near?: string[]; position?: unknown; data: Record<string, unknown> };
    assert.deepEqual(added.near, ['rollout', 'pr']); assert.equal(added.position, undefined); assert.equal(plan.expectedRevision, undefined);
    assert.equal(added.data.model, 'opus'); assert.equal(plan.launch.args[plan.launch.args.indexOf('--model') + 1], 'opus');
    assert.equal(plan.launch.args.at(-1), 'Check whether this rollout works as intended.'); assert.equal(plan.launch.readOnly, undefined);
    assert.deepEqual(plan.commands.filter(command => command.type === 'link.save').map(command => [command.link.sourceId, command.link.targetId, command.link.kind, command.link.label]),
      [['rollout', request.nodeId, 'context', 'Validation'], ['pr', request.nodeId, 'context', '']]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a host-prepared launch may run on this computer without permission prompts, with variables of the allowed list and only the tools it names', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-unprompted-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const request: ResourceCreate = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Box setup agent', hidden: { label: 'box setup agent' }, data: { provider: 'claude', cwd: directory } };
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: '2.1.281 (test capability)' };
    const [profileVariable, regionVariable] = SETUP_AGENT_VARIABLES;
    const hosted = { prompt: 'Find why the box did not come up.', data: {}, withoutPermissionPrompts: true as const, environment: { [profileVariable]: 'person', [regionVariable]: 'xx-test-1' }, tools: ['box_setup_status', 'goal_status'] };
    const settings = settingsSchema.parse({ claude: { remoteControl: true } }).claude;
    const plan = prepareClaude({ request, state: await control.read(), directory, runtime, capability, hosted, settings });
    const { args } = plan.launch;
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions');
    assert.ok(!args.includes('--remote-control'), 'no Remote Control for a session that acts without asking');
    assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { showThinkingSummaries: true, verbose: false, disableRemoteControl: true, skipDangerousModePermissionPrompt: true });
    assert.equal(plan.launch.withoutPermissionPrompts, true);
    assert.equal(plan.launch.providerVariablesFromBindingsOnly, true, 'the provider\'s variables come from the bindings alone');
    assert.equal(plan.launch.bindings?.[profileVariable], 'person'); assert.equal(plan.launch.bindings?.[regionVariable], 'xx-test-1');
    assert.equal(plan.launch.files, undefined, 'a local launch writes its own files');
    const mcp = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1], 'utf8'));
    assert.equal(mcp.mcpServers.crafting_table.env.ACT_TOOLS, 'box_setup_status,goal_status');
    const added = plan.commands.find(command => command.type === 'item.add') as { hidden?: unknown };
    assert.deepEqual(added.hidden, { label: 'box setup agent' });
    const state = await control.read();
    assert.throws(() => prepareClaude({ request: { ...request, requestId: randomUUID() }, state, directory, runtime, capability, hosted: { ...hosted, environment: { PATH: '/tmp' } as never } }), /PATH/);
    const ordinary = prepareClaude({ request: { ...request, requestId: randomUUID(), hidden: undefined }, state, directory, runtime, capability, hosted: { prompt: 'Hello', data: {} }, settings });
    assert.notEqual(ordinary.launch.args[ordinary.launch.args.indexOf('--permission-mode') + 1], 'bypassPermissions');
    assert.equal(ordinary.launch.withoutPermissionPrompts, undefined); assert.equal(ordinary.launch.providerVariablesFromBindingsOnly, undefined);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Claude capability knows the effort option only from its help', () => {
  assert.equal(supportsClaudeEffort('  --model <model>  Model for the session\n  --effort <level>  Effort level for the session (low, medium, high)'), true);
  assert.equal(supportsClaudeEffort('  --model <model>  Model for the session\n  --reasoning-effort <level>  Something else'), false);
  assert.equal(supportsClaudeEffort('  --model <model>  Model for the session'), false);
});

test('a host-prepared launch names its effort only to a Claude known to accept it, and otherwise launches as Settings say', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-effort-unknown-'));
  try {
    const control = new WorkspaceControl(new MemoryStore()), state = await control.read();
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const settings = { ...settingsSchema.parse({}).claude, arguments: ['--effort', 'medium'] };
    const efforts = (args: readonly string[]) => args.flatMap((arg, index) => arg === '--effort' ? [args[index + 1]] : []);
    const local = () => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate · App / Deploy', data: { provider: 'claude', cwd: directory } }) as ResourceCreate;
    for (const capability of [{ executable: '/Users/example/.local/bin/claude', version: 'old' }, { executable: '/Users/example/.local/bin/claude', version: 'old', effort: false }]) {
      const unknown = prepareClaude({ request: local(), state, directory, runtime, capability, hosted: { prompt: 'Check it.', data: {}, effort: 'high' }, settings });
      assert.deepEqual(efforts(unknown.launch.args), ['medium'], 'the effort in Settings stays');
      const plain = prepareClaude({ request: local(), state, directory, runtime, capability, hosted: { prompt: 'Check it.', data: {}, effort: 'low' } });
      assert.deepEqual(efforts(plain.launch.args), []);
    }
    const box = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate · App / Deploy', data: { provider: 'claude', cwd: BOX_HOME, runsOn: randomUUID() } } as ResourceCreate;
    const remote = prepareClaude({ request: box, state, directory, runtime, capability: BOX_AGENT_EXECUTABLES.claude, hosted: { prompt: 'Check it.', data: {}, effort: 'high' } });
    assert.equal(remote.supervisorId, box.data.runsOn);
    assert.deepEqual(efforts(remote.launch.args), [], 'a validation started on a box launches without an effort its CLI is not known to accept');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a host-prepared launch that names an effort runs on it in place of the effort in Settings; one that names none keeps the settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-effort-'));
  try {
    const control = new WorkspaceControl(new MemoryStore()), state = await control.read();
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: '2.1.281 (test capability)', effort: true };
    const settings = { ...settingsSchema.parse({}).claude, arguments: ['--effort', 'medium', '--verbose'] };
    const request = () => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Validate · App / Deploy', data: { provider: 'claude', cwd: directory } }) as ResourceCreate;
    const efforts = (args: readonly string[]) => args.flatMap((arg, index) => arg === '--effort' ? [args[index + 1]] : []);
    const kept = prepareClaude({ request: request(), state, directory, runtime, capability, hosted: { prompt: 'Check it.', data: {} }, settings });
    assert.deepEqual(efforts(kept.launch.args), ['medium']);
    const high = prepareClaude({ request: request(), state, directory, runtime, capability, hosted: { prompt: 'Check it.', data: {}, effort: 'high' }, settings });
    assert.deepEqual(efforts(high.launch.args), ['high']); assert.ok(high.launch.args.includes('--verbose'));
    const low = prepareClaude({ request: request(), state, directory, runtime, capability, hosted: { prompt: 'Check it.', data: {}, effort: 'low' } });
    assert.deepEqual(efforts(low.launch.args), ['low']);
    assert.deepEqual(efforts(low.launch.continueArgs ?? []), ['low'], 'starting the process again keeps the effort');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AGENT-HANDOFF-01: Claude takes --agent only when its help lists it, not --agents alone', () => {
  assert.equal(supportsClaudeAgent('  --agent <agent>   Agent for the current session.\n  --agents <json>  Custom agents'), true);
  assert.equal(supportsClaudeAgent('  --agents <json>  Custom agents'), false);
});

test('AGENT-HANDOFF-01: a host launch that names an agent type starts with --agent on a Claude that takes it, and its resume keeps it; otherwise none', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-agent-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const agents = (args: readonly string[]) => args.flatMap((arg, index) => arg === '--agent' ? [args[index + 1]] : []);
    const request = () => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 0, pluginId: 'agent.session', title: 'Fix the cache', position: { x: 0, y: 0 }, data: { provider: 'claude', cwd: directory } }) as ResourceCreate;
    const taking = { executable: '/Users/example/.local/bin/claude', version: 'new', agent: true };
    const first = request(), plan = prepareClaude({ request: first, state: await control.read(), directory, runtime, capability: taking, hosted: { prompt: 'Carry on.', data: {}, agentType: 'my-plugin:reviewer' } });
    assert.deepEqual(agents(plan.launch.args), ['my-plugin:reviewer']);
    assert.deepEqual(agents(plan.launch.continueArgs ?? []), ['my-plugin:reviewer']);
    assert.ok(plan.launch.args.indexOf('--agent') < plan.launch.args.indexOf('--'), 'an option, not part of the prompt');
    for (const command of plan.commands) await control.apply(command as never, (await control.read()).revision);
    const resumed = prepareClaude({ request: { ...first, requestId: randomUUID() }, resumeNodeId: first.nodeId, state: await control.read(), directory, runtime, capability: taking });
    assert.deepEqual(agents(resumed.launch.args), ['my-plugin:reviewer'], 'resuming keeps its type');
    for (const capability of [{ executable: '/Users/example/.local/bin/claude', version: 'old' }, { ...taking, agent: false }]) {
      const plain = prepareClaude({ request: request(), state: await control.read(), directory, runtime, capability, hosted: { prompt: 'Carry on.', data: {}, agentType: 'reviewer' } });
      assert.deepEqual(agents(plain.launch.args), []);
      assert.equal((plain.commands[0] as { data: Record<string, unknown> }).data.agentType, undefined);
    }
    for (const agentType of ['general-purpose', '--dangerous']) assert.deepEqual(agents(prepareClaude({ request: request(), state: await control.read(), directory, runtime, capability: taking, hosted: { prompt: 'Carry on.', data: {}, agentType } }).launch.args), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AGENT-HANDOFF-01: a host launch naming a permission mode starts on it only when it is stricter than the one Settings give', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-mode-'));
  try {
    const control = new WorkspaceControl(new MemoryStore()), state = await control.read();
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: 'new' };
    const request = () => ({ requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), pluginId: 'agent.session', title: 'Moved', data: { provider: 'claude', cwd: directory } }) as ResourceCreate;
    const mode = (args: readonly string[]) => args[args.indexOf('--permission-mode') + 1];
    const auto = { ...settingsSchema.parse({}).claude, autoMode: true };
    assert.equal(mode(prepareClaude({ request: request(), state, directory, runtime, capability, settings: auto, hosted: { prompt: 'Carry on.', data: {}, permissionMode: 'plan' } }).launch.args), 'plan');
    assert.equal(mode(prepareClaude({ request: request(), state, directory, runtime, capability, settings: { ...auto, autoMode: false }, hosted: { prompt: 'Carry on.', data: {}, permissionMode: 'bypassPermissions' } }).launch.args), 'default');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AGENT-HANDOFF-01: a moved agent started on a stricter mode keeps it on every resume, never looser than it started', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-mode-resume-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: 'new' };
    const mode = (args: readonly string[]) => args[args.indexOf('--permission-mode') + 1];
    const auto = { ...settingsSchema.parse({}).claude, autoMode: true };
    const request = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 0, pluginId: 'agent.session', title: 'Moved', position: { x: 0, y: 0 }, data: { provider: 'claude', cwd: directory } } as ResourceCreate;
    const first = prepareClaude({ request, state: await control.read(), directory, runtime, capability, settings: auto, hosted: { prompt: 'Carry on.', data: {}, permissionMode: 'plan' } });
    assert.equal(mode(first.launch.args), 'plan');
    for (const command of first.commands) await control.apply(command as never, (await control.read()).revision);
    const resumed = prepareClaude({ request: { ...request, requestId: randomUUID() }, resumeNodeId: request.nodeId, state: await control.read(), directory, runtime, capability, settings: auto });
    assert.equal(mode(resumed.launch.args), 'plan');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AGENT-HANDOFF-01: a moved conversation keeps its marks whoever adds an item for it: a re-added item or one created to resume it starts as its type, on its mode, with its origin', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-claude-moved-'));
  try {
    const control = new WorkspaceControl(new MemoryStore());
    const runtime = { directory: join(directory, 'runtime'), executable: '/Example App/Electron', entrypoint: '/Example App/dist/session-supervisor.cjs', electronRuntime: true };
    const capability = { executable: '/Users/example/.local/bin/claude', version: 'new', agent: true };
    const auto = { ...settingsSchema.parse({}).claude, autoMode: true }, native = randomUUID();
    const moved = { handoff: { fromNodeId: 'parent', agentId: 'a1', byAgent: true }, agentType: 'my-plugin:fixer', startedPermissionMode: 'plan' };
    const request = { requestId: randomUUID(), nodeId: randomUUID(), resourceId: randomUUID(), expectedRevision: 0, pluginId: 'agent.session', title: 'Re-added', position: { x: 0, y: 0 }, data: { provider: 'claude', cwd: directory, resumeNativeSessionId: native } } as ResourceCreate;
    const plan = prepareClaude({ request, state: await control.read(), directory, runtime, capability, settings: auto, native: { nativeSessionId: native, cwd: directory }, moved });
    const args = plan.launch.args, data = (plan.commands[0] as { data: Record<string, unknown> }).data;
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'plan');
    assert.equal(args[args.indexOf('--agent') + 1], 'my-plugin:fixer');
    assert.deepEqual({ handoff: data.handoff, agentType: data.agentType, startedPermissionMode: data.startedPermissionMode }, moved);
    for (const command of plan.commands) await control.apply(command as never, (await control.read()).revision);
    // An item whose data lost them (written before they were kept) gets them back on its resume.
    const resumed = prepareClaude({ request: { ...request, requestId: randomUUID() }, resumeNodeId: request.nodeId, state: await control.read(), directory, runtime, capability, settings: auto, moved });
    assert.equal(resumed.launch.args[resumed.launch.args.indexOf('--permission-mode') + 1], 'plan');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
