import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { findClaudeArtifactUrls, parseClaudeArtifactUrl } from '../../src/resource-plugins/items/claude-artifact/url.ts';
import { extractPageTitle } from '../../src/resource-plugins/items/web-link/metadata.ts';
import { redactSecrets } from './redact.ts';
import { EFFORT, OWN_BACKGROUND_WORK } from './protocol.ts';
import { isPermissionMode } from '../core/claude-settings.ts';
import type { PermissionMode } from '../core/claude-settings.ts';
import type { ConversationSwitch } from './protocol.ts';

type Input = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value : undefined;
const URL_KEYS = new Set(['url', 'artifact_url', 'artifactUrl', 'link', 'href']);
/** A directory inside one of Claude Code's own worktrees. */
const WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]/;
const BACKGROUND_LABEL_CHARACTERS = 80;
/** A teammate's name as the lead gave it: one token, unlike a task description in prose. */
const TEAMMATE_NAME = /^[\w.@-]{1,64}$/;

/** Every validated artifact URL in a structured tool response, noting those held by a URL-named field. */
function responseUrls(value: unknown) {
  const all = new Set<string>(), named = new Set<string>();
  let budget = 200;
  const visit = (node: unknown, key: string, depth: number) => {
    if (budget-- <= 0 || depth > 5) return;
    if (typeof node === 'string') {
      const whole = parseClaudeArtifactUrl(node);
      for (const found of whole ? [whole] : findClaudeArtifactUrls(node)) { all.add(found.url); if (URL_KEYS.has(key)) named.add(found.url); }
    } else if (Array.isArray(node)) for (const item of node.slice(0, 50)) visit(item, key, depth + 1);
    else if (node && typeof node === 'object') for (const [child, item] of Object.entries(node).slice(0, 50)) visit(item, child, depth + 1);
  };
  visit(value, '', 0);
  return { all, named };
}

/** The artifact a successful Artifact tool publish produced. The response shape is not
 * documented, so only a single unambiguous claude.ai artifact URL is accepted, preferring
 * the one the call itself named when it republished. Other actions are not publishes. */
function publishedArtifact(event: Input) {
  if (event.hook_event_name !== 'PostToolUse' || event.tool_name !== 'Artifact') return undefined;
  const input = event.tool_input && typeof event.tool_input === 'object' ? event.tool_input as Input : {};
  if ((input.action !== undefined && input.action !== 'publish') || input.asset === true) return undefined;
  const requested = parseClaudeArtifactUrl(input.url)?.url, { all, named } = responseUrls(event.tool_response);
  const url = requested && (all.has(requested) || !all.size) ? requested : all.size === 1 ? [...all][0] : named.size === 1 ? [...named][0] : undefined;
  if (!url) return undefined;
  const label = [input.title, input.description].map(value => text(value)?.split('\n')[0].replace(/\s+/g, ' ').trim()).find(Boolean)?.slice(0, 200);
  const file = text(input.file_path), cwd = text(event.cwd);
  const filePath = file && (isAbsolute(file) ? file : cwd && isAbsolute(cwd) ? resolve(cwd, file) : undefined);
  return { url, ...(label ? { title: label } : {}), ...(filePath ? { filePath } : {}) };
}

const TITLE_FILE_BYTES = 2 * 1024 * 1024, TITLE_READ_BYTES = 128 * 1024;
/** The <title> of the local page an agent published: read-only, HTML only, size-capped. */
export function localArtifactTitle(path: string): string | undefined {
  if (!isAbsolute(path) || !/\.html?$/i.test(path)) return undefined;
  let descriptor: number | undefined;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > TITLE_FILE_BYTES) return undefined;
    descriptor = openSync(path, 'r');
    const buffer = Buffer.alloc(Math.min(stat.size, TITLE_READ_BYTES)), read = readSync(descriptor, buffer, 0, buffer.length, 0);
    return extractPageTitle(buffer.subarray(0, read).toString('utf8'))?.slice(0, 200);
  } catch { return undefined; } finally { if (descriptor !== undefined) closeSync(descriptor); }
}

/** The folder of one launch's own files on the machine whose data folder `directory` is. */
export const launchFolder = (directory: string, processSessionId: string) => join(directory, 'agent-launches', processSessionId);
const followedPath = (directory: string, processSessionId: string) => join(launchFolder(directory, processSessionId), 'conversation');
/** Hooks are bound to the conversation their process launched on; this names the one it moved to in place (AGENT-04a). */
export function followConversation(directory: string, processSessionId: string, nativeSessionId: string) {
  mkdirSync(dirname(followedPath(directory, processSessionId)), { recursive: true, mode: 0o700 });
  writeFileSync(followedPath(directory, processSessionId), nativeSessionId, { mode: 0o600 });
}
export function followedConversation(directory: string, processSessionId: string) {
  try { return readFileSync(followedPath(directory, processSessionId), 'utf8') || undefined; } catch { return undefined; }
}

/** How Claude Code names the start of a conversation it moved to while running. Compaction keeps its session id. */
const SWITCH_SOURCES: Partial<Record<string, ConversationSwitch['kind']>> = { clear: 'new', fork: 'fork', resume: 'resume' };

/** The UserPromptSubmit `source` values Claude Code's code sends for a turn it starts itself (background work, a teammate's
 * message, a scheduled wakeup); observed in Claude Code, not in its hook reference. */
const BACKGROUND_SOURCES = new Set(['system', 'loop_wakeup', 'schedule_wakeup', 'poll_event']);
const OPENING = /^\s*<(task-notification|teammate-message)(?:\s[^>]*)?>/;
/** Whether a prompt is made wholly of these blocks, opened and closed, as Claude Code delivers them when it sends no `source`.
 * Read block by block, in time linear in the prompt. */
function delivered(prompt: string) {
  let rest = prompt;
  do {
    const opening = OPENING.exec(rest);
    if (!opening) return false;
    const closing = `</${opening[1]}>`, end = rest.indexOf(closing, opening[0].length);
    if (end < 0) return false;
    rest = rest.slice(end + closing.length);
  } while (rest.trim());
  return true;
}
/** Who started a turn (AGENT-07f): the person, typing in the terminal or through the table's queue, or Claude Code itself. Only
 * the values above count as background; any other value, or, without one, a prompt that is not wholly delivered task
 * notifications or teammate messages, is the person's: a wrong guess pings once more, never silences. Nothing else of the
 * prompt leaves the session. */
function promptedBy(event: Input): 'person' | 'background' {
  if (event.source !== undefined && event.source !== null) return BACKGROUND_SOURCES.has(String(event.source)) ? 'background' : 'person';
  return delivered(text(event.prompt) ?? '') ? 'background' : 'person';
}

/** The prompt's `source` as received, one bounded word for the service log, `none` when absent: the live values settle what
 * Claude Code sends (AGENT-07f). */
const promptSource = (event: Input) => event.source === undefined || event.source === null ? 'none' : String(event.source).replace(/[^\w.-]/g, '_').slice(0, 40);
type HookFields = { event: string | undefined; promptedBy?: 'person' | 'background'; promptSource?: string; permissionMode?: PermissionMode; switched?: ConversationSwitch; endReason?: string; lastMessage?: string; notificationType?: string; toolName?: string; recipient?: string; agentId?: string; teammate?: string; taskId?: string; model?: string; previousModel?: string; effort?: string; interrupt?: true; worktree?: true;
  backgroundTasks?: { id: string; type: string; status?: string; name?: string; label?: string }[]; launched?: { id: string; kind: 'subagent' | 'shell' | 'monitor' }; artifact?: ReturnType<typeof publishedArtifact> };

/** Fields of a Claude Code hook payload that the table uses. Turns inside a
 * subagent carry `agent_id` and are not the item's own state. Two of them still
 * say something about the item: SubagentStop ends background work the main thread
 * may be waiting on, and a subagent's finished tool shows it is running rather
 * than held at a prompt. A teammate is reported as running whether it works or
 * waits, so its tool starting and TeammateIdle are what tell the two apart. These
 * are forwarded without any of their content. So are the signals the item's sheep reads (AGENT-07e): a subagent starting,
 * compaction, a failed or denied tool, a task, a model switch. Only the tool's name, a task or model id, an effort level, the teammate a
 * message goes to and two flags leave the session: no other input, error text, reason, subject or path. The one
 * text that does is the assistant's last message on Stop, bounded, for the line its Needs me row shows. */
export function hookFields(event: Input, nativeSessionId: string): HookFields | undefined {
  const name = text(event.hook_event_name), agentId = text(event.agent_id);
  if (event.session_id !== nativeSessionId) {
    const kind = name === 'SessionStart' && !agentId ? SWITCH_SOURCES[text(event.source) ?? ''] : undefined, target = text(event.session_id);
    return kind && target ? { event: name, switched: { kind, nativeSessionId: target } } : undefined;
  }
  if (name === 'TeammateIdle') { const teammate = text(event.teammate_name)?.slice(0, 200); return { event: name, ...(teammate ? { teammate } : {}), ...(agentId ? { agentId } : {}) }; }
  if (agentId && name === 'SubagentStart') return { event: name, agentId };
  if (agentId && name === 'PreToolUse') return { event: 'SubagentToolStart', agentId };
  if (agentId && name === 'PostToolUse') return { event: 'SubagentToolUse', agentId };
  if (agentId && name !== 'SubagentStop') return;
  const response = event.tool_response as Input | undefined;
  const subagent = name === 'PostToolUse' && ['Agent', 'Task'].includes(String(event.tool_name)) && response?.status === 'async_launched' && text(response.agentId);
  const shell = name === 'PostToolUse' && event.tool_name === 'Bash' && text(response?.backgroundTaskId), watcher = name === 'PostToolUse' && event.tool_name === 'Monitor' && text(response?.taskId);
  const launched = subagent ? { id: subagent, kind: 'subagent' as const } : shell ? { id: shell, kind: 'shell' as const } : watcher ? { id: watcher, kind: 'monitor' as const } : undefined;
  const backgroundTasks = Array.isArray(event.background_tasks) ? event.background_tasks.slice(0, 100).flatMap(task => {
    const entry = task as Input | undefined, id = text(entry?.id), type = text(entry?.type), status = text(entry?.status);
    const teammate = type === 'teammate' && TEAMMATE_NAME.test(text(entry?.description) ?? '') ? text(entry?.description) : undefined;
    // What a goal waits for: only the agent's own running work keeps a label, on one line, redacted and short.
    const own = type && OWN_BACKGROUND_WORK.includes(type) && (status === 'running' || status === 'pending');
    const said = own ? text(entry?.description) ?? text(entry?.command) : undefined;
    const label = said && redactSecrets(said).replace(/\s+/g, ' ').trim().slice(0, BACKGROUND_LABEL_CHARACTERS);
    return id && type ? [{ id, type, ...(status ? { status } : {}), ...(teammate ? { name: teammate } : {}), ...(label ? { label } : {}) }] : [];
  }) : undefined;
  const artifact = publishedArtifact(event), limited = (value: unknown) => text(value)?.slice(0, 200);
  const to = name === 'PreToolUse' || name === 'PostToolUse' ? text(event.tool_name) === 'SendMessage' && text((event.tool_input as Input | undefined)?.to) : undefined;
  const recipient = to && TEAMMATE_NAME.test(to) ? to : undefined;
  const taskId = name === 'TaskCreated' || name === 'TaskCompleted' ? limited(event.task_id) : undefined;
  const model = name === 'SessionStart' ? limited(event.model) : name === 'PostModelSwitch' ? limited(event.to_model) : undefined, previousModel = name === 'PostModelSwitch' ? limited(event.from_model) : undefined;
  const lastMessage = name === 'Stop' ? text(event.last_assistant_message)?.slice(0, 2000) : undefined;
  // Claude Code reports the effort level on Stop (2.1.329): no hook follows `/effort` itself (AGENT-04b).
  const level = event.effort && typeof event.effort === 'object' ? text((event.effort as Input).level) : undefined, effort = !agentId && level && EFFORT.test(level) ? level : undefined;
  // The main thread's permission mode as the session runs now; a subagent's is its own (AGENT-HANDOFF-01).
  const permissionMode = !agentId && isPermissionMode(event.permission_mode) ? event.permission_mode : undefined;
  return {
    event: name, ...(permissionMode ? { permissionMode } : {}), ...(name === 'SessionEnd' && limited(event.reason) ? { endReason: limited(event.reason) } : {}), ...(lastMessage ? { lastMessage } : {}), ...(text(event.notification_type) ? { notificationType: text(event.notification_type)!.slice(0, 100) } : {}), ...(text(event.tool_name) ? { toolName: text(event.tool_name)!.slice(0, 500) } : {}), ...(recipient ? { recipient } : {}),
    ...(name === 'SubagentStop' && agentId ? { agentId } : {}), ...(backgroundTasks ? { backgroundTasks } : {}), ...(launched ? { launched } : {}), ...(name === 'UserPromptSubmit' ? { promptedBy: promptedBy(event), promptSource: promptSource(event) } : {}),
    ...(artifact ? { artifact } : {}), ...(taskId ? { taskId } : {}), ...(model ? { model } : {}), ...(previousModel ? { previousModel } : {}), ...(effort ? { effort } : {}),
    ...(name === 'PostToolUseFailure' && event.is_interrupt === true ? { interrupt: true as const } : {}), ...(WORKTREE.test(text(event.cwd) ?? '') ? { worktree: true as const } : {}),
  };
}
