import type { AgentPreparation, AgentCapability } from './agent-plan.ts';
import { readAgentPlan, RECOVERY_PROMPT } from './agent-plan.ts';
export { readAgentPlan as readClaudePlan } from './agent-plan.ts';
import { settingsSchema } from '../core/settings.ts';
import type { AppSettings } from '../core/settings.ts';
import { envCommand, findExecutable, sessionPath } from '../platform/shell.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { createHash } from 'node:crypto';
import * as z from 'zod/v4';
import { canonical } from '../core/control.ts';
import { launchableAgentType } from '../core/subagent-handoff.ts';
import { creationConnections, creationNear, requestConnections } from '../core/resource-creation.ts';
import type { PreparedSession } from '../workspace-service/sessions.ts';
import { buildAgentLaunch } from '../../src/agents/project-context.ts';
import { buildAgentToolContext } from '../../src/agents/tool-context.ts';
import { CLAUDE_ORIENTATION_PROMPT } from '../../src/agents/claude-orientation.ts';
import { claudePermissionSettings, stricterPermissionMode } from '../core/claude-settings.ts';
import { BOX_DIRECTORY, BOX_HOME, isBoxFolder } from '../remote-boxes/install.ts';
import { BOX_SUPERVISOR_DIRECTORY } from '../remote-boxes/link.ts';
import { launchFolder } from './agent-hook-event.ts';
import { openingPromptRefusal } from './protocol.ts';
import { SETUP_AGENT_VARIABLES } from '../remote-boxes/setup-agent-environment.ts';
import { agentSession } from '../../src/resource-plugins/items/agent-session/definition.ts';

export type ClaudeCapability = AgentCapability;
const requiredFlags = ['--append-system-prompt', '--session-id', '--resume', '--mcp-config', '--plugin-dir', '--system-prompt-snapshot'];
let capability: Promise<ClaudeCapability> | undefined;
export function supportsClaudeAutoMode(help: string) {
  const mode = help.match(/--permission-mode\b[^\n]*(?:\n(?!\s+--)[^\n]*)*/)?.[0];
  return Boolean(mode && /["']auto["']/.test(mode));
}
/** Whether this Claude takes `--effort`, from its help. */
export const supportsClaudeEffort = (help: string) => /(^|\s)--effort\b/m.test(help);
/** Whether this Claude takes `--agent`, from its help; `--agents` alone is another option. */
export const supportsClaudeAgent = (help: string) => /(^|\s)--agent(?![\w-])/m.test(help);
/** Whether this Claude takes a session name as the optional value of `--remote-control`, from its help. */
export const supportsClaudeRemoteControlName = (help: string) => /(^|\s)--remote-control \[name\]/m.test(help);
/** Characters of a Remote Control session name. */
export const REMOTE_CONTROL_NAME_LENGTH = 80;
/** An item title as a Remote Control session name, one line: format characters dropped, control characters and runs of whitespace one space. */
export const remoteControlName = (title: string) =>
  [...title.replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, REMOTE_CONTROL_NAME_LENGTH).join('').trim();
/** The Remote Control session name of a launch: its label if it has one, else the item title; a creation default names nothing (''). */
export function remoteSessionName(input: { title: string; label?: string; defaults: readonly string[] }) {
  if (input.label !== undefined) return remoteControlName(input.label);
  const title = remoteControlName(input.title);
  return input.defaults.includes(title) ? '' : title;
}
export function probeClaude(): Promise<ClaudeCapability> {
  if (!capability) capability = (async () => {
    const env = { ...process.env, PATH: await sessionPath() };
    const executable = findExecutable('claude', env.PATH, [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']);
    if (!executable) throw new Error('Claude Code is not installed. Install and sign in to the Claude CLI, then retry.');
    const exec = promisify(execFile);
    const [version, help] = await Promise.all([exec(executable, ['--version'], { timeout: 5000, env }), exec(executable, ['--help'], { timeout: 5000, env })]);
    if (requiredFlags.some(flag => !help.stdout.includes(flag))) throw new Error('This Claude Code version lacks required native launch/resume features. Update Claude Code and retry.');
    return { executable: realpathSync(executable), version: version.stdout.trim().slice(0, 100), remoteControl: help.stdout.includes('--remote-control'), autoMode: supportsClaudeAutoMode(help.stdout), effort: supportsClaudeEffort(help.stdout), agent: supportsClaudeAgent(help.stdout), remoteControlName: supportsClaudeRemoteControlName(help.stdout) };
  })().catch(error => { capability = undefined; throw error; });
  return capability;
}

/** Claude's `/fork` runs as a background session, and it refuses to resume one until it stops. The conversation is kept.
 * `claude stop` matches a background job by the short id Claude prints, and refuses the full session id. */
export async function stopClaudeBackground(id: string) {
  const installed = await probeClaude();
  await promisify(execFile)(installed.executable, ['stop', id.slice(0, 8)], { timeout: 10_000, env: { ...process.env, PATH: await sessionPath() } });
}

export const claudeCreateFields = z.object({ provider: z.literal('claude').default('claude'), cwd: z.string().min(1, 'Select a working directory for this session or its project').max(4096), model: z.string().trim().min(1).max(100).default('opus'), task: z.string().trim().max(32_000).default(''), summary: z.string().max(4000).optional() });
export interface ClaudePreparation extends AgentPreparation { settings?: AppSettings['claude']; thinking?: AppSettings['agentThinking'] }

/** Launch arguments without any `--effort` and its value. */
const withoutEffort = (args: readonly string[]) => args.filter((arg, index) => !arg.startsWith('--effort=') && arg !== '--effort' && !(args[index - 1] === '--effort' && !arg.startsWith('-')));
/** Only the host builds this plan. User text is never interpolated into a shell. */
export function prepareClaude(input: ClaudePreparation): PreparedSession {
  const { request, state, runtime, capability } = input;
  const source = JSON.parse(JSON.stringify(input.originRequest ? { request: input.originRequest } : { request, ...(input.resumeNodeId ? { resumeNodeId: input.resumeNodeId } : {}), ...(input.continueWork ? { continueWork: true } : {}), ...(input.hosted ? { hosted: input.hosted } : {}), ...(input.blank ? { blank: true } : {}) }));
  const launchDirectory = join(input.directory, 'agent-launches', request.requestId), planPath = join(launchDirectory, 'plan.json');
  const saved = readAgentPlan(input.directory, request.requestId);
  if (saved) {
    if (canonical(saved.source) !== canonical(source)) throw new Error('Agent launch ID was reused with different input');
    return saved;
  }
  const resumedNode = input.resumeNodeId ? state.nodes.find(node => node.id === input.resumeNodeId) : undefined;
  const resumed = state.resources.find(resource => resource.id === resumedNode?.resourceId);
  if (input.resumeNodeId && (!resumedNode || !resumed || resumed.data.provider !== 'claude' || typeof resumed.data.nativeSessionId !== 'string')) throw new Error('This item has no resumable Claude conversation');
  const projectDefault = state.nodes.find(node => node.id === request.projectId && !node.resourceId)?.workingDirectory;
  // A box item runs on its box for good (BOX-RUNTIME-02): its folder is the box's, never checked on this computer.
  const runsOn = typeof (resumed ?? request).data.runsOn === 'string' ? String((resumed ?? request).data.runsOn) : undefined;
  if (runsOn !== undefined && !z.string().uuid().safeParse(runsOn).success) throw new Error('An agent runs on this computer or on a box named by its id');
  const fields = input.native ? claudeCreateFields.parse({ cwd: input.native.cwd, model: 'native' }) : resumed ? claudeCreateFields.parse({ provider: 'claude', cwd: resumed.data.cwd, model: resumed.data.model }) : claudeCreateFields.parse({ ...request.data, cwd: request.data.cwd || (runsOn ? BOX_HOME : projectDefault || input.fallbackDirectory || '') });
  if (runsOn) { if (!isBoxFolder(fields.cwd)) throw new Error(`Choose a folder on the box, inside ${BOX_HOME}, named with letters, digits, dots, dashes and underscores`); }
  else if (!isAbsolute(fields.cwd) || !statSync(fields.cwd).isDirectory()) throw new Error('Choose an existing working directory');
  const cwd = runsOn ? fields.cwd : realpathSync(fields.cwd);
  const workspaceId = resumed ? String(resumed.data.workspaceId) : `${runsOn ? `box:${runsOn.slice(0, 8)}` : 'local'}:${createHash('sha256').update(cwd).digest('hex').slice(0, 24)}`;
  const nodeId = resumedNode?.id ?? request.nodeId, nativeSessionId = resumed ? String(resumed.data.nativeSessionId) : input.native?.nativeSessionId ?? request.requestId;
  const projectId = resumedNode?.projectId ?? request.projectId;
  const project = state.nodes.find(node => node.id === projectId && !node.resourceId);
  if (projectId && !project) throw new Error('Project is no longer available');
  const binding = { agentNodeId: nodeId, workspaceId };
  const context = project ? buildAgentLaunch({ id: project.id, name: project.title, goal: project.summary }, 'claude', fields.task, fields.summary, [], binding) : {
    projectSummary: fields.summary || 'A floating agent on your table.', toolContext: buildAgentToolContext(binding),
    systemPrompt: buildAgentToolContext(binding).prompt, initialPrompt: `Workspace context\nA floating agent with no project.\n\nYour task\n${fields.task}`,
  };
  const orientation = !resumed && !input.native && !input.skill && !input.hosted && !fields.task;
  const launchContext = orientation ? { ...context, initialPrompt: CLAUDE_ORIENTATION_PROMPT } : context;
  mkdirSync(launchDirectory, { recursive: true, mode: 0o700 });
  const save = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 });
  // A local launch writes its plugin here; a box launch sends the same files with the launch, written on the box.
  const pluginFiles: Record<string, string> = {};
  const runtimeDirectory = dirname(runtime.entrypoint);
  // On a box the tools are a pipe to the app's endpoint forwarded over the link, bound to this item (BOX-MCP-03).
  const mcpConfig = runsOn ? `${launchFolder(BOX_SUPERVISOR_DIRECTORY, request.requestId)}/mcp.json` : join(launchDirectory, 'mcp.json');
  if (runsOn) pluginFiles['mcp.json'] = JSON.stringify({ mcpServers: { crafting_table: { type: 'stdio', command: '/usr/local/bin/node', args: [`${BOX_DIRECTORY}/bundle/box-mcp-pipe.cjs`, nodeId] } } });
  if (!runsOn) save(mcpConfig, { mcpServers: { crafting_table: { type: 'stdio', command: runtime.executable, args: [join(runtimeDirectory, 'mcp-bridge.cjs')], env: {
    ...(runtime.electronRuntime ? { ELECTRON_RUN_AS_NODE: '1' } : {}), ACT_DATA_DIR: input.directory, ACT_NODE_ID: nodeId, ACT_WORKSPACE_ID: workspaceId, ...(projectId ? { ACT_PROJECT_ID: projectId } : {}),
    ACT_AGENT_PROVIDER: 'claude',
    ...(input.hosted?.tools ? { ACT_TOOLS: input.hosted.tools.join(',') } : {}),
  } } } });
  pluginFiles['plugin/.claude-plugin/plugin.json'] = JSON.stringify({ name: 'agent-crafting-table', version: '0.1.0', description: 'Keep this native Claude session in sync with its crafting table.' }, null, 2);
  // On a box, hooks report to the box supervisor, which journals them for the workspace service to read over the link.
  const hookCommand = runsOn ? envCommand([], ['/usr/local/bin/node', `${BOX_DIRECTORY}/bundle/agent-hook.cjs`, '--supervisor', BOX_SUPERVISOR_DIRECTORY, nodeId, request.requestId, nativeSessionId], 'linux')
    : envCommand(runtime.electronRuntime ? ['ELECTRON_RUN_AS_NODE=1'] : [], [runtime.executable, join(runtimeDirectory, 'agent-hook.cjs'), input.directory, nodeId, request.requestId, nativeSessionId, runtime.directory]);
  // WorktreeCreate is left out on purpose: Claude Code hands the creation of the worktree to whoever registers it.
  const events = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'SessionEnd', 'SubagentStop', 'TeammateIdle',
    'SubagentStart', 'PreCompact', 'PostCompact', 'PostToolUseFailure', 'PermissionDenied', 'TaskCreated', 'TaskCompleted', 'PostModelSwitch'];
  // A session-local plugin adds hooks without rewriting user/project settings.
  // Nothing reads a PostToolUse answer and a model turn separates it from the next hook, so Claude need not wait for it.
  // PreToolUse stays blocking: stamped late, it would clear the permission prompt that follows it.
  pluginFiles['plugin/hooks/hooks.json'] = JSON.stringify({ hooks: Object.fromEntries(events.map(event => [event, [{ hooks: [{ type: 'command', ...hookCommand, timeout: 5, ...(event === 'PostToolUse' ? { async: true } : {}) }] }]])) }, null, 2);
  if (!runsOn) for (const [name, content] of Object.entries(pluginFiles)) { mkdirSync(dirname(join(launchDirectory, name)), { recursive: true, mode: 0o700 }); writeFileSync(join(launchDirectory, name), content, { mode: 0o600 }); }
  const pluginDirectory = runsOn ? `${launchFolder(BOX_SUPERVISOR_DIRECTORY, request.requestId)}/plugin` : join(launchDirectory, 'plugin');
  const launchSettings = input.settings ?? settingsSchema.parse({}).claude;
  if (launchSettings.remoteControl && capability.remoteControl === false) throw new Error('This Claude Code version does not support Remote Control. Update Claude or turn it off in Settings.');
  // An effort the installed Claude is not known to take is left out, so the launch is the one Settings describe.
  // A floor: the mode a moved agent was started on stays its strictest on every resume (AGENT-HANDOFF-01).
  const floor = resumed ? (typeof resumed.data.startedPermissionMode === 'string' ? resumed.data.startedPermissionMode : undefined) : input.hosted?.permissionMode;
  // The service's own record of a moved conversation holds too, whoever added the item that starts or resumes it.
  const settled = claudePermissionSettings(launchSettings), configured = { ...settled, mode: stricterPermissionMode(stricterPermissionMode(settled.mode, floor), input.moved?.startedPermissionMode) }, effort = capability.effort === true ? input.hosted?.effort : undefined;
  const permission = effort ? { ...configured, arguments: [...withoutEffort(configured.arguments), '--effort', effort] } : configured;
  // A subagent moved to the map runs as its type (AGENT-HANDOFF-01), and so does every resume of it, on a Claude that takes the option.
  const requestedType = input.moved?.agentType ?? (resumed ? resumed.data.agentType : input.hosted?.agentType);
  const agentType = capability.agent === true && !runsOn ? launchableAgentType(typeof requestedType === 'string' ? requestedType : undefined) : undefined;
  if (permission.mode === 'auto' && capability.autoMode === false) throw new Error('This Claude Code version does not support Auto mode. Update Claude or turn off Auto mode in Settings → Agents → Claude.');
  // BOX-GOAL-08: on a box the agent runs without permission prompts and without Remote Control; so does a host's launch
  // that asks for it on this computer (BOX-SETUP-AGENT-02).
  const unprompted = Boolean(runsOn || input.hosted?.withoutPermissionPrompts);
  const environment = input.hosted?.environment ?? {}, unknownVariable = Object.keys(environment).find(name => !(SETUP_AGENT_VARIABLES as readonly string[]).includes(name));
  if (unknownVariable) throw new Error(`A launch may not set ${unknownVariable.slice(0, 60)}`);
  const expanded = input.thinking === 'expanded';
  const verbose = expanded && !permission.arguments.includes('--verbose') ? ['--verbose'] : [];
  const customSettings = permission.arguments.some(argument => argument === '--settings' || argument.startsWith('--settings='));
  const remoteControl = launchSettings.remoteControl && !unprompted;
  const skillLabel = input.skill ? `Running skill ${input.skill.name}` : undefined, label = resumed ? undefined : input.hosted?.remoteControlName ?? skillLabel;
  // The plugin registry is not part of a launch, so the creation defaults come from the agent session definition itself.
  const named = remoteSessionName({ title: resumedNode?.title ?? request.title, label, defaults: agentSession.activityTitle?.defaults ?? [] });
  // Bound to the flag in one argument, so Claude never reads the next argument or the prompt as the name.
  const sessionName = capability.remoteControlName === true ? named : '';
  const sessionSettings = { showThinkingSummaries: true, ...(!expanded && { verbose: false }), ...(!remoteControl && { disableRemoteControl: true }), ...(unprompted && { skipDangerousModePermissionPrompt: true }) };
  const settingsArgs = remoteControl && customSettings ? [] : ['--settings', JSON.stringify(sessionSettings)];
  const args = [resumed || input.native ? '--resume' : '--session-id', nativeSessionId, ...(fields.model === 'native' ? [] : ['--model', fields.model]), '--append-system-prompt', context.systemPrompt,
    '--system-prompt-snapshot', 'off', '--mcp-config', mcpConfig, '--plugin-dir', pluginDirectory, '--allowedTools', 'mcp__crafting_table', ...permission.arguments,
    '--permission-mode', unprompted ? 'bypassPermissions' : permission.mode, ...verbose, ...settingsArgs, ...(remoteControl ? [sessionName ? `--remote-control=${sessionName}` : '--remote-control'] : []), ...(agentType ? ['--agent', agentType] : [])];
  // The same conversation, bindings and options, without an opening prompt: how a goal starts this process again.
  const continueArgs = ['--resume', ...args.slice(1)];
  if (!resumed && !input.native && !input.blank) {
    const prompt = input.skill?.prompt ?? input.hosted?.prompt ?? launchContext.initialPrompt;
    const refusal = openingPromptRefusal(prompt, capability.executable, [...args, '--'], runsOn ? 'linux' : input.platform ?? process.platform);
    if (refusal) throw new Error(refusal);
    args.push('--', prompt);
  }
  if (resumed && input.continueWork) args.push('--', RECOVERY_PROMPT);
  // Host provenance never overrides the session identity fields that follow.
  const data = { ...(resumed?.data ?? {}), ...(!resumed ? input.hosted?.data ?? {} : {}), sessionId: request.requestId, nativeSessionId, provider: 'claude', workspaceId, cwd, model: fields.model, ...(runsOn ? { runsOn } : {}), ...(agentType ? { agentType } : {}),
    ...(!resumed && input.hosted?.permissionMode && !runsOn ? { startedPermissionMode: configured.mode } : {}),
    ...(input.moved?.handoff !== undefined ? { handoff: input.moved.handoff } : {}), ...(input.moved?.startedPermissionMode ? { startedPermissionMode: configured.mode } : {}),
    // A box's setup agent belongs to the box's own item: kept on the item, it is what its secrets and placement are checked by.
    ...(runsOn && !resumed && typeof request.data.boxSetupFor === 'string' ? { boxSetupFor: request.data.boxSetupFor } : {}),
    cliVersion: capability.version, launchSettings, guideVersion: context.toolContext.version, projectSummary: context.projectSummary, ...(fields.summary ? { briefOverride: fields.summary } : {}), launchDirectory,
    ...(input.skill ? { skill: { id: input.skill.id, name: input.skill.name } } : {}) };
  delete (data as Record<string, unknown>).nativeStartedAt;
  // Claude probes for synchronized output only in terminals it knows by name;
  // the table's emulator supports it, and torn frames while scrolling are worse
  // than any probe. Forcing it leaves the wheel profile the native one.
  const plan: PreparedSession = {
    requestId: request.requestId, expectedRevision: request.expectedRevision, nodeId, action: resumed ? 'agent.resume' : 'agent.create', source, ...(runsOn ? { supervisorId: runsOn } : {}),
    launch: { stopOnArchive: true, sessionId: request.requestId, requestId: request.requestId, nodeId, ...(resumed ? { predecessorId: String(resumed.data.sessionId) } : {}), workspaceId, executable: capability.executable, args, continueArgs, cwd, cols: 100, rows: 30, bindings: { CLAUDE_CODE_FORCE_SYNC_OUTPUT: '1', ...(runsOn ? { ACT_SESSION_ID: request.requestId } : {}), ...environment },
      ...(runsOn ? { files: pluginFiles, watchActivity: true } : {}), ...(unprompted ? { withoutPermissionPrompts: true } : {}),
      ...(Object.keys(environment).length ? { providerVariablesFromBindingsOnly: true } : {}) },
    commands: resumed ? [{ type: 'item.update', id: nodeId, data }, { type: 'node.update', id: nodeId, activity: 'unknown', attention: 'none', summary: 'Resuming Claude…' }]
      : [{ type: 'item.add', id: nodeId, resourceId: request.resourceId, pluginId: 'agent.session', title: request.title, data, projectId, position: request.position, ...creationNear(request), ...(request.hidden ? { hidden: request.hidden } : {}) },
        { type: 'node.update', id: nodeId, activity: 'unknown', attention: 'none', summary: 'Starting Claude…' }],
  };
  plan.commands.push(...creationConnections(requestConnections(requestConnections(input.originRequest).length ? input.originRequest : request), nodeId));
  save(join(launchDirectory, 'context.json'), launchContext); save(planPath, plan); return plan;
}
