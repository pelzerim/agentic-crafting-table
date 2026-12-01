import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { open, readFile, readdir, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { redactSecrets } from './activity-summary.ts';
import { clockTime, localDate } from '../core/reminders.ts';
import { SUBAGENT_ID, TRANSCRIPT_READ_BYTES, parseSubagentMeta, summarizeSubagentTranscript } from '../core/subagent-handoff.ts';
import type { SubagentMeta, SubagentTranscript } from '../core/subagent-handoff.ts';

/** Characters of one day's conversation sent for a digest, after redaction. */
export const TRANSCRIPT_LIMIT = 24_000;
const HEAD = 3000, REPLY = 1200, PROMPT = 2000, TOOL_ERROR = 160;
export interface DaySlice { prompts: number; replies: number; tools: Record<string, number>; lines: string[] }

/** Only the host reads native transcripts. A slice and its evidence stay in the service; only the digest written from them is stored or shown. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const claudeConfigDirectory = (env: NodeJS.ProcessEnv = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export function claudeTranscript(sessionId: string, directory = claudeConfigDirectory()): string | undefined {
  if (!SESSION_ID.test(sessionId)) return undefined;
  let names: string[]; try { names = readdirSync(join(directory, 'projects')); } catch { return undefined; }
  for (const name of names) { const file = join(directory, 'projects', name, `${sessionId}.jsonl`); if (existsSync(file)) return file; }
  return undefined;
}
/** `claudeTranscript` without blocking: the folder listing and the lookups are asynchronous. */
export async function findClaudeTranscript(sessionId: string, directory = claudeConfigDirectory()): Promise<string | undefined> {
  if (!SESSION_ID.test(sessionId)) return undefined;
  let names: string[]; try { names = await readdir(join(directory, 'projects')); } catch { return undefined; }
  for (const name of names) {
    const file = join(directory, 'projects', name, `${sessionId}.jsonl`);
    try { if ((await stat(file)).isFile()) return file; } catch { /* Not in this project folder. */ }
  }
  return undefined;
}

/** The folder of a session's subagent transcripts, `projects/<project>/<sessionId>/subagents` (AGENT-HANDOFF-01). */
export async function findSubagentFolder(sessionId: string, directory = claudeConfigDirectory()): Promise<string | undefined> {
  if (!SESSION_ID.test(sessionId)) return undefined;
  let names: string[]; try { names = await readdir(join(directory, 'projects')); } catch { return undefined; }
  for (const name of names) {
    const folder = join(directory, 'projects', name, sessionId, 'subagents');
    try { if ((await stat(folder)).isDirectory()) return folder; } catch { /* Not in this project folder. */ }
  }
  return undefined;
}
/** Each subagent transcript in the folder and when it was last written. */
export async function listSubagentTranscripts(folder: string) {
  let names: string[]; try { names = await readdir(folder); } catch { return []; }
  const ids = names.flatMap(name => { const id = /^agent-(.+)\.jsonl$/.exec(name)?.[1]; return id && SUBAGENT_ID.test(id) ? [id] : []; });
  return (await Promise.all(ids.map(async agentId => { try { return [{ agentId, at: (await stat(join(folder, `agent-${agentId}.jsonl`))).mtimeMs }]; } catch { return []; } }))).flat();
}
const META_BYTES = 1024 * 1024;
export async function readSubagentMeta(folder: string, agentId: string): Promise<SubagentMeta | undefined> {
  if (!SUBAGENT_ID.test(agentId)) return undefined;
  try {
    const path = join(folder, `agent-${agentId}.meta.json`);
    return (await stat(path)).size > META_BYTES ? undefined : parseSubagentMeta(await readFile(path, 'utf8'));
  } catch { return undefined; }
}
/** Bytes `start` to `end` of a file as text. */
async function readRange(path: string, start: number, end: number) {
  const file = await open(path, 'r');
  try { const buffer = Buffer.alloc(end - start), { bytesRead } = await file.read(buffer, 0, buffer.length, start); return buffer.subarray(0, bytesRead).toString('utf8'); }
  finally { await file.close(); }
}
const HEAD_CHUNK_BYTES = 256 * 1024;
/** The complete lines at the start of a file, read in chunks until one holds a user message or `budget` bytes are read. */
async function readFirstLines(path: string, budget: number) {
  let text = '', bytes = 0;
  while (bytes < budget) {
    const chunk = await readRange(path, bytes, Math.min(budget, bytes + HEAD_CHUNK_BYTES));
    if (!chunk) break;
    text += chunk; bytes += Buffer.byteLength(chunk);
    const lines = text.split('\n').slice(0, -1);
    if (summarizeSubagentTranscript(lines).task !== undefined) return { lines, bytes };
  }
  return { lines: text.split('\n').slice(0, -1), bytes };
}
/** A subagent's meta file and transcript, reading at most `limit` bytes: a longer transcript is read from its end, with its
 * first lines (up to half the limit) read for its task. `missing` when neither file is there, `unreadable` when either cannot be read. */
export async function readSubagent(folder: string, agentId: string, limit = TRANSCRIPT_READ_BYTES): Promise<{ meta: SubagentMeta; transcript: SubagentTranscript; transcriptPath: string; partial: boolean } | 'missing' | 'unreadable'> {
  if (!SUBAGENT_ID.test(agentId)) return 'missing';
  const transcriptPath = join(folder, `agent-${agentId}.jsonl`), metaPath = join(folder, `agent-${agentId}.meta.json`);
  const size = await stat(transcriptPath).then(found => found.isFile() ? found.size : undefined, () => undefined);
  const hasMeta = await stat(metaPath).then(() => true, () => false);
  if (size === undefined && !hasMeta) return 'missing';
  const meta = await readSubagentMeta(folder, agentId);
  if (size === undefined || !meta) return 'unreadable';
  try {
    if (size <= limit) return { meta, transcript: summarizeSubagentTranscript((await readRange(transcriptPath, 0, size)).split('\n')), transcriptPath, partial: false };
    const head = await readFirstLines(transcriptPath, Math.floor(limit / 2));
    const tail = (await readRange(transcriptPath, size - (limit - head.bytes), size)).split('\n').slice(1);
    // The task comes only from the first lines: a later user message never stands in for it.
    const { task } = summarizeSubagentTranscript(head.lines), { stood, touched, commands } = summarizeSubagentTranscript(tail);
    return { meta, transcript: { ...(task === undefined ? {} : { task }), stood, touched, commands }, transcriptPath, partial: true };
  } catch { return 'unreadable'; }
}

const flat = (text: string, limit: number) => { const value = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<(?:command-[a-z]+|local-command-[a-z]+)>[\s\S]*?<\/[^>]+>/g, '').replace(/\s+/g, ' ').trim(); return value.length > limit ? value.slice(0, limit) + '…' : value; };
const blocks = (content: unknown): Record<string, unknown>[] => typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content.filter((block): block is Record<string, unknown> => Boolean(block) && typeof block === 'object') : [];
const resultText = (content: unknown) => typeof content === 'string' ? content : blocks(content).map(block => typeof block.text === 'string' ? block.text : '').join(' ');

/** The asked local days of a Claude transcript: my prompts, Claude's text replies, tool names and short tool errors.
 * Thinking, raw tool output, meta and subagent entries are left out. */
export function sliceTranscript(lines: Iterable<string>, days: ReadonlySet<string>) {
  const slices = new Map<string, DaySlice>();
  for (const line of lines) {
    let entry: { type?: unknown; timestamp?: unknown; isMeta?: unknown; isSidechain?: unknown; message?: { content?: unknown } };
    try { entry = JSON.parse(line); } catch { continue; }
    if ((entry.type !== 'user' && entry.type !== 'assistant') || entry.isMeta || entry.isSidechain || typeof entry.timestamp !== 'string') continue;
    const at = Date.parse(entry.timestamp); if (!Number.isFinite(at)) continue;
    const day = localDate(at); if (!days.has(day)) continue;
    const slice = slices.get(day) ?? { prompts: 0, replies: 0, tools: {}, lines: [] }; slices.set(day, slice);
    const stamp = `[${clockTime(at)}]`;
    for (const block of blocks(entry.message?.content)) {
      if (entry.type === 'user' && block.type === 'text' && typeof block.text === 'string') {
        const text = flat(block.text, PROMPT); if (text) { slice.prompts++; slice.lines.push(`${stamp} Me: ${text}`); }
      } else if (entry.type === 'user' && block.type === 'tool_result' && block.is_error === true) {
        const text = flat(resultText(block.content), TOOL_ERROR); if (text) slice.lines.push(`${stamp} Tool error: ${text}`);
      } else if (entry.type === 'assistant' && block.type === 'text' && typeof block.text === 'string') {
        const text = flat(block.text, REPLY); if (text) { slice.replies++; slice.lines.push(`${stamp} Claude: ${text}`); }
      } else if (entry.type === 'assistant' && block.type === 'tool_use' && typeof block.name === 'string') slice.tools[block.name.slice(0, 80)] = (slice.tools[block.name.slice(0, 80)] ?? 0) + 1;
    }
  }
  return slices;
}
export async function readTranscriptDays(file: string, days: ReadonlySet<string>) {
  const lines: string[] = [];
  for await (const line of createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })) if (line.length < 2_000_000 && line.includes('"timestamp"')) lines.push(line);
  return sliceTranscript(lines, days);
}

/** Redacted and capped at TRANSCRIPT_LIMIT: the day's first lines (the ask), then its latest, then the tools used. */
export function transcriptEvidence(slice: DaySlice) {
  const lines = slice.lines.map(line => redactSecrets(line)), tools = Object.entries(slice.tools).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => `${name} ×${count}`).join(', ');
  const footer = tools ? `\nTools used: ${tools}` : '', budget = TRANSCRIPT_LIMIT - footer.length - 60;
  let text = lines.join('\n');
  if (text.length > budget) {
    const head: string[] = [], tail: string[] = []; let used = 0;
    for (const line of lines) { if (used + line.length + 1 > HEAD) break; head.push(line); used += line.length + 1; }
    for (let index = lines.length - 1; index >= head.length; index--) { if (used + lines[index].length + 1 > budget) break; tail.unshift(lines[index]); used += lines[index].length + 1; }
    text = [...head, `[… ${lines.length - head.length - tail.length} earlier lines left out …]`, ...tail].join('\n');
  }
  return (text + footer).trim();
}
