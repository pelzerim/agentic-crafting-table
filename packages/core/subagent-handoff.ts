/** Moving a Claude agent's subagent to the map as an agent of its own (AGENT-HANDOFF-01): who offers it, what a row says,
 * what the main agent is told and the first prompt the new agent gets, built from the subagent's transcript without a
 * model call. Pure: the service reads the files and passes their contents in. */
import * as z from 'zod/v4';
import type { GraphNode } from '../../src/graph/graph.ts';
import { findById } from '../../src/graph/lookup.ts';
import { isOffMap } from '../../src/graph/archive.ts';
import { clockTime, localDate } from './reminders.ts';
import { AGENT_ITEM_TYPE } from './agent-item-type.ts';
import { claudePermissionSettings, stricterPermissionMode } from './claude-settings.ts';

export const SUBAGENT_ROWS = 12;
export const SUBAGENT_LABEL_CHARACTERS = 60;
export const HANDOFF_PROMPT_LIMIT = 24_000;
/** How much of a transcript is read at most; a longer one is read from its end, apart from its first message. */
export const TRANSCRIPT_READ_BYTES = 20 * 1024 * 1024;
const TASK_CHARACTERS = 8_000, STOOD_CHARACTERS = 2_000, STOOD_TEXTS = 3, TOUCHED_FILES = 60, PATH_CHARACTERS = 1_000, NOTE_DESCRIPTION_CHARACTERS = 200;
/** Claude Code's agent ids: letters, digits, dashes and underscores. Nothing that can leave the subagents folder. */
export const SUBAGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const WRITING_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export const subagentMetaSchema = z.object({
  agentType: z.string().max(200).optional(), description: z.string().max(4_000).optional(), model: z.string().max(200).optional(), toolUseId: z.string().max(200).optional(),
  requestShape: z.string().max(100).optional(), worktreePath: z.string().max(4_096).optional(), worktreeBranch: z.string().max(1_000).optional(),
  /** A named one (an in-process teammate): its name, the type it was spawned as, and its own permission mode. */
  name: z.string().max(200).optional(), spawnedAgentType: z.string().max(200).optional(), permissionMode: z.string().max(100).optional(), taskKind: z.string().max(100).optional(),
});
/** The type a subagent runs as: the one it was spawned as when the meta file names it, otherwise its agent type, unless that
 * is only its name (a teammate's agent type is its name). */
export const subagentType = (meta: SubagentMeta) => meta.spawnedAgentType ?? (meta.name && meta.agentType === meta.name ? undefined : meta.agentType);
export type SubagentMeta = z.infer<typeof subagentMetaSchema>;
export function parseSubagentMeta(text: string): SubagentMeta | undefined {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  const parsed = subagentMetaSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

// CSI, OSC (ended by BEL or ST), DCS/SOS/PM/APC strings, and two-character escapes.
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|[ -/]*[0-~])/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
/** Bidirectional overrides and isolates, and zero-width characters: text that reads differently than it is. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const REMINDERS = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
/** Transcript text without terminal escapes, control characters, invisible marks and then system reminders, so a tag split by
 * one of those is still found; line breaks and tabs stay. */
export const cleanTranscriptText = (text: string) => text.replace(/\r\n?/g, '\n').replace(ESCAPES, '').replace(CONTROLS, '').replace(INVISIBLE, '').replace(REMINDERS, '');
const oneLine = (text: string) => cleanTranscriptText(text).replace(/\s+/g, ' ').trim();
/** At most `limit` characters, the last one an ellipsis when cut. */
function cut(text: string, limit: number) {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit - 1), last = head.charCodeAt(head.length - 1);
  return `${last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head}…`;
}

export interface SubagentTranscript { task?: string; stood: string[]; touched: string[]; commands: number }
type Block = Record<string, unknown>;
const blocks = (content: unknown): Block[] => typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content.filter((block): block is Block => Boolean(block) && typeof block === 'object') : [];
const texts = (content: unknown) => blocks(content).flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n');

/** The subagent's first user message, its last three assistant texts, the files its Write, Edit and NotebookEdit calls
 * named (the most recently touched last) and how many Bash commands it ran. Lines that are not JSON are skipped. */
export function summarizeSubagentTranscript(lines: Iterable<string>): SubagentTranscript {
  let task: string | undefined, commands = 0;
  const stood: string[] = [], touched = new Map<string, true>();
  for (const line of lines) {
    let entry: { type?: unknown; message?: { content?: unknown } };
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type === 'user' && task === undefined) { const text = texts(entry.message?.content); if (text.trim()) task = text; }
    if (entry.type !== 'assistant') continue;
    const text = texts(entry.message?.content);
    if (text.trim()) { stood.push(text); if (stood.length > STOOD_TEXTS) stood.shift(); }
    for (const block of blocks(entry.message?.content)) {
      if (block.type !== 'tool_use' || typeof block.name !== 'string') continue;
      const input = block.input && typeof block.input === 'object' ? block.input as Record<string, unknown> : {};
      if (block.name === 'Bash') commands++;
      const path = WRITING_TOOLS.has(block.name) ? [input.file_path, input.notebook_path].find(value => typeof value === 'string' && value) as string | undefined : undefined;
      if (path) { touched.delete(path); touched.set(path, true); if (touched.size > 1_000) touched.delete(touched.keys().next().value!); }
    }
  }
  return { ...(task === undefined ? {} : { task }), stood, touched: [...touched.keys()], commands };
}

export interface HandoffPromptInput {
  agentId: string; meta: SubagentMeta; transcript: SubagentTranscript; transcriptPath: string;
  /** The subagent was still running when it was moved. */
  running: boolean;
  /** Only the end of a longer transcript was read. */
  partial: boolean;
  /** Its role is stated in the prompt, as it was not launched with `--agent`. */
  role: boolean;
  /** A random word that marks the fences around quoted transcript text. */
  boundary: string;
}
/** Quoted text in a fence longer than any run of backticks inside it, so no line in it closes the fence or reads as a heading. */
function fenced(text: string, boundary: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(run => run[0].length)), fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}text act-quote-${boundary}\n${text}\n${fence}`;
}
/** The new agent's first prompt, at most HANDOFF_PROMPT_LIMIT characters: the files listed shrink first, then the task. */
export function handoffPrompt(input: HandoffPromptInput) {
  const fitted = (files: number, taskLimit: number) => promptText(input, files, taskLimit);
  let files = Math.min(TOUCHED_FILES, input.transcript.touched.length), taskLimit = TASK_CHARACTERS, text = fitted(files, taskLimit);
  while (text.length > HANDOFF_PROMPT_LIMIT && files > 0) text = fitted(--files, taskLimit);
  if (text.length > HANDOFF_PROMPT_LIMIT) { taskLimit = Math.max(200, taskLimit - (text.length - HANDOFF_PROMPT_LIMIT)); text = fitted(files, taskLimit); }
  return text.length > HANDOFF_PROMPT_LIMIT ? cut(text, HANDOFF_PROMPT_LIMIT) : text;
}
function promptText({ meta, transcript, transcriptPath, running, partial, role, boundary }: HandoffPromptInput, files: number, taskLimit: number) {
  const declared = subagentType(meta), type = declared && oneLine(declared);
  const touched = transcript.touched.slice(transcript.touched.length - files).map(path => `- ${cut(oneLine(path), PATH_CHARACTERS)}`);
  const unlisted = transcript.touched.length - files;
  const worktree = meta.worktreePath ? `Worktree: ${oneLine(meta.worktreePath)}${meta.worktreeBranch ? ` (branch ${oneLine(meta.worktreeBranch)})` : ''}` : undefined;
  return [
    'This session continues work that began as a subagent of another Claude Code session. It is now its own session: the person talks to you here directly. Do not start over; carry on from where the subagent stood.'
      + (role && type ? `\nIt ran as the "${type}" agent; keep to that role.` : ''),
    '## The task it was given',
    transcript.task === undefined ? 'The first message of the subagent is not in the part of its transcript that was read.' : fenced(cut(cleanTranscriptText(transcript.task), taskLimit), boundary),
    '## Where it stood',
    transcript.stood.length ? ['Its last messages, newest last:', ...transcript.stood.map(text => fenced(cut(cleanTranscriptText(text), STOOD_CHARACTERS), boundary))].join('\n\n') : 'It wrote no text yet.',
    '## What it touched',
    [...(transcript.touched.length ? ['Files it wrote or edited:', ...touched, ...(unlisted ? [`- … and ${unlisted} more`] : [])] : ['It wrote or edited no files.']),
      `Commands it ran: ${transcript.commands}`, ...(worktree ? [worktree] : []),
      ...(partial ? ['This covers only the last part of its transcript, which is longer than what was read.'] : [])].join('\n'),
    '## Its full transcript',
    `${transcriptPath}\nRead it when you need detail: one JSON message per line.`,
    running ? 'An earlier run of this work may still be finishing. Check the state of the files before changing them. Then continue with the next step.' : 'Say in three lines where the work stands, then wait.',
  ].join('\n\n');
}

/** What the main agent is told, exactly. */
export function handoffNote(description: string, agentId: string, name?: string) {
  return `The subagent "${cut(oneLine(description), NOTE_DESCRIPTION_CHARACTERS)}" (${name ? `${oneLine(name).slice(0, 100)}, ` : ''}${agentId}) was moved to its own agent on the map. Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.`;
}
/** A subagent's name in a menu and as the new agent's title. */
export const subagentTitle = (meta: SubagentMeta, agentId: string) => oneLine(meta.description ?? '') || `Subagent ${agentId}`;

/** `running` is true for every one not known to have finished; `state` says which of those may only still be running. */
export interface SubagentRow { agentId: string; description: string; running: boolean; at: number; detail: string; state?: 'running' | 'unknown' | 'finished' }
/** A submenu's rows: the running subagents and those that may still be running (not known to have finished), then the
 * finished ones, each newest first, at most SUBAGENT_ROWS. `states` holds every one not finished; `at` is when its
 * transcript was last written. */
export function subagentRows(found: readonly { agentId: string; description: string; at: number }[], states: ReadonlyMap<string, 'running' | 'unknown'>, now: number): SubagentRow[] {
  const finished = (at: number) => `finished ${localDate(at) === localDate(now) ? clockTime(at) : `${localDate(at)} ${clockTime(at)}`}`;
  const detail = (entry: { agentId: string; at: number }) => states.get(entry.agentId) === 'running' ? 'running' : states.get(entry.agentId) === 'unknown' ? 'may still be running' : finished(entry.at);
  return found.map(entry => ({ agentId: entry.agentId, description: cut(oneLine(entry.description), SUBAGENT_LABEL_CHARACTERS), running: states.has(entry.agentId), at: entry.at, detail: detail(entry), state: states.get(entry.agentId) ?? 'finished' as const }))
    .sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at).slice(0, SUBAGENT_ROWS);
}

export interface HandoffParent { nodeId: string; sessionId: string; nativeSessionId: string; cwd: string; model?: string; position: { x: number; y: number }; projectId?: string }
type ParentState = { nodes: readonly GraphNode[]; resources: readonly { id: string; pluginId: string; data: Record<string, unknown> }[] };
/** The agent whose subagents can be moved: a Claude agent item on the map that runs on this computer, since a box
 * agent's transcripts are on its box. */
export function handoffParent(state: ParentState, nodeId: string): HandoffParent | undefined {
  const node = findById(state.nodes, nodeId), resource = findById(state.resources, node?.resourceId), data = resource?.data;
  if (!node || resource?.pluginId !== AGENT_ITEM_TYPE || !data || data.provider !== 'claude' || (typeof data.runsOn === 'string' && data.runsOn)) return undefined;
  if (isOffMap(node, state.nodes) || typeof data.sessionId !== 'string' || typeof data.nativeSessionId !== 'string' || typeof data.cwd !== 'string') return undefined;
  return { nodeId, sessionId: data.sessionId, nativeSessionId: data.nativeSessionId, cwd: data.cwd, ...(typeof data.model === 'string' ? { model: data.model } : {}), position: node.position, ...(node.projectId ? { projectId: node.projectId } : {}) };
}

/** Built-in types the Claude Code docs do not name as taken by `--agent`; `general-purpose` is the default session itself. */
const NOT_LAUNCHED_AS_AGENT = new Set(['general-purpose', 'Plan', 'statusline-setup', 'claude-code-guide', 'fork']);
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}(?::[A-Za-z0-9][A-Za-z0-9_.-]{0,99}){0,3}$/;
/** The type a new session is started as with `--agent`: a custom or plugin agent (`plugin:name`, `plugin:folder:name`)
 * or Explore, as the docs list them; undefined for any other. */
export const launchableAgentType = (type: string | undefined) => type && AGENT_NAME.test(type) && !NOT_LAUNCHED_AS_AGENT.has(type) ? type : undefined;

/** The button in an agent view's gutter: how many subagents are known to run, and its accessible name. One that may still be
 * running is not counted; the tooltip names it. */
export function subagentsButton(rows: readonly SubagentRow[]) {
  const running = rows.filter(row => row.running && row.state !== 'unknown').length;
  return { running, label: `Subagents: ${running} running` };
}

/** What an agent that moved its own subagent is told in the tool's result: the note's substance, with the new item. */
export function handoffAnswer(description: string, agentId: string, title: string, nodeId: string) {
  return `The subagent "${cut(oneLine(description), NOTE_DESCRIPTION_CHARACTERS)}" (${agentId}) now continues as its own agent on the map: "${title}" (node ${nodeId}). Do not wait for it, do not redo or continue its work, and stop it if it is still running. Its results will come from that agent.`;
}

/** Subagent types whose tools are those of the session that started them. */
const UNLIMITED_TYPES = new Set(['general-purpose', 'fork']);
/** Whether a subagent's own tool limits may be lost: the new agent is not started as its type with `--agent`, and its type
 * limits tools (any but general-purpose or a fork, as a custom type's definition is not read) or is unknown (a named one
 * whose meta file names no spawned type). */
export function toolLimitsLost(meta: SubagentMeta, launchedAs: string | undefined) {
  if (launchedAs) return false;
  const type = subagentType(meta);
  return type ? !UNLIMITED_TYPES.has(type) : Boolean(meta.agentType || meta.name);
}
/** The permission mode a parent agent runs on as far as its item says: its launch settings, kept no looser than the mode it was
 * started with when it was itself a moved agent. A hook's report of its current mode takes precedence where there is one. */
export function parentPermissionMode(data: Record<string, unknown>) {
  const settings = data.launchSettings as { autoMode?: unknown; arguments?: unknown } | undefined, started = typeof data.startedPermissionMode === 'string' ? data.startedPermissionMode : undefined;
  if (!settings || typeof settings !== 'object') return started;
  return stricterPermissionMode(claudePermissionSettings({ autoMode: settings.autoMode === true, arguments: Array.isArray(settings.arguments) ? settings.arguments.filter((argument): argument is string => typeof argument === 'string') : [] }).mode, started);
}

/** A list's subagents known to run, as they are, then the groups that have entries, each under one closed row: those that
 * may still be running (“May still be running · N”) and the finished ones (“Finished · N”). */
export type SubagentGroup = { key: 'unknown' | 'finished'; label: string; rows: SubagentRow[] };
export function groupSubagentRows(rows: readonly SubagentRow[]): { running: SubagentRow[]; groups: SubagentGroup[] } {
  const running = rows.filter(row => row.running && row.state !== 'unknown'), unknown = rows.filter(row => row.state === 'unknown'), finished = rows.filter(row => !row.running);
  return { running, groups: [
    ...(unknown.length ? [{ key: 'unknown' as const, label: `May still be running · ${unknown.length}`, rows: unknown }] : []),
    ...(finished.length ? [{ key: 'finished' as const, label: `Finished · ${finished.length}`, rows: finished }] : []),
  ] };
}
