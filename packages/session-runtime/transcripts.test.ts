import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRANSCRIPT_LIMIT, claudeTranscript, findSubagentFolder, listSubagentTranscripts, readSubagent, readTranscriptDays, sliceTranscript, transcriptEvidence } from './transcripts.ts';
import { redactSecrets } from './activity-summary.ts';

const inUtc = async <T>(run: () => T | Promise<T>) => {
  const previous = process.env.TZ; process.env.TZ = 'UTC';
  try { return await run(); } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
};
const user = (timestamp: string, content: unknown, extra: object = {}) => JSON.stringify({ type: 'user', timestamp, message: { role: 'user', content }, ...extra });
const assistant = (timestamp: string, content: unknown[]) => JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content } });
const lines = [
  user('2026-10-12T23:50:00.000Z', 'Look at the flaky retry test'),
  assistant('2026-10-12T23:55:00.000Z', [{ type: 'text', text: 'The retry test races the clock.' }]),
  user('2026-10-13T08:00:00.000Z', 'Why are cart totals off by a cent?'),
  assistant('2026-10-13T08:01:00.000Z', [{ type: 'thinking', thinking: 'private reasoning' }, { type: 'tool_use', name: 'Bash', input: { command: 'rg timeout' } }]),
  user('2026-10-13T08:01:30.000Z', [{ type: 'tool_result', tool_use_id: 't1', content: 'FULL RAW TOOL OUTPUT '.repeat(50) }]),
  assistant('2026-10-13T08:02:00.000Z', [{ type: 'tool_use', name: 'Bash', input: {} }, { type: 'tool_use', name: 'Edit', input: {} }]),
  user('2026-10-13T08:02:30.000Z', [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'Error: cart has no rounding field' }]),
  assistant('2026-10-13T08:03:00.000Z', [{ type: 'text', text: 'Found it: the cart rounds each line before it adds them up. export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwx' }]),
  user('2026-10-13T08:04:00.000Z', '<system-reminder>injected</system-reminder>Fix it and add a test', {}),
  user('2026-10-13T08:04:10.000Z', 'Caveat: meta', { isMeta: true }),
  user('2026-10-13T08:05:00.000Z', 'subagent prompt', { isSidechain: true }),
  JSON.stringify({ type: 'summary', summary: 'Cart totals' }),
  'not json',
  user('2026-10-14T09:00:00.000Z', 'Ship it'),
];

test('a day slice holds that local day only: prompts, final replies and tool names, not thinking or raw tool output', () => inUtc(() => {
  const slices = sliceTranscript(lines, new Set(['2026-10-13']));
  assert.deepEqual([...slices.keys()], ['2026-10-13']);
  const day = slices.get('2026-10-13')!;
  assert.equal(day.prompts, 2); assert.equal(day.replies, 1); assert.deepEqual(day.tools, { Bash: 2, Edit: 1 });
  const text = transcriptEvidence(day);
  assert.match(text, /^\[08:00\] Me: Why are cart totals off by a cent\?/);
  assert.match(text, /\[08:02\] Tool error: Error: cart has no rounding field/);
  assert.match(text, /\[08:04\] Me: Fix it and add a test/);
  assert.match(text, /Tools used: Bash ×2, Edit ×1$/);
  for (const absent of ['flaky retry', 'private reasoning', 'FULL RAW TOOL OUTPUT', 'injected', 'Caveat', 'subagent prompt', 'Ship it', 'ghp_abcdefghijklmnopqrstuvwx']) assert.ok(!text.includes(absent), absent);
}));

test('local days follow the machine time zone', async () => {
  const previous = process.env.TZ; process.env.TZ = 'Pacific/Auckland';
  try { assert.deepEqual([...sliceTranscript(lines, new Set(['2026-10-13', '2026-10-12'])).keys()], ['2026-10-13']); }
  finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});

test('evidence is redacted and capped, keeping the first ask and the latest work', () => inUtc(() => {
  const long = [user('2026-10-13T07:00:00.000Z', 'The original ask'), ...Array.from({ length: 400 }, (_, index) => assistant(`2026-10-13T08:${String(index % 60).padStart(2, '0')}:00.000Z`, [{ type: 'text', text: `Step ${index} ${'detail '.repeat(20)}` }])), user('2026-10-13T10:00:00.000Z', 'The last word')];
  const text = transcriptEvidence(sliceTranscript(long, new Set(['2026-10-13'])).get('2026-10-13')!);
  assert.ok(text.length <= TRANSCRIPT_LIMIT, String(text.length));
  assert.match(text, /The original ask/); assert.match(text, /The last word/); assert.match(text, /earlier lines left out/);
}));

test('redaction covers environment-style and provider tokens', () => {
  const text = redactSecrets('export STRIPE_SECRET_KEY=sk_live_value\nMY_API_TOKEN: abc123\nkey AIzaSyA1234567890abcdefghijklmnopqrstuv glpat-abcdefghijklmnopqrstu\npassword=hunter2 kept words');
  for (const secret of ['sk_live_value', 'abc123', 'AIzaSy', 'glpat-', 'hunter2']) assert.ok(!text.includes(secret), secret);
  assert.match(text, /export \[redacted credential\]/);
});

test('the transcript is found by session id in any project folder and read for the asked days', () => inUtc(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-transcripts-'));
  try {
    const id = '00000000-0000-4000-8000-000000000013';
    await mkdir(join(directory, 'projects', '-tmp-elsewhere'), { recursive: true }); await mkdir(join(directory, 'projects', '-tmp-work'));
    await writeFile(join(directory, 'projects', '-tmp-work', `${id}.jsonl`), lines.join('\n') + '\n');
    const file = claudeTranscript(id, directory)!;
    assert.match(file, /-tmp-work/);
    assert.equal(claudeTranscript('../../etc/passwd', directory), undefined); assert.equal(claudeTranscript('00000000-0000-4000-8000-000000000099', directory), undefined);
    const days = await readTranscriptDays(file, new Set(['2026-10-13', '2026-10-14']));
    assert.deepEqual([...days.keys()].sort(), ['2026-10-13', '2026-10-14']); assert.equal(days.get('2026-10-14')!.prompts, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
}));

test('AGENT-HANDOFF-01: a session’s subagents folder is found in its project; a subagent is read from its meta file and transcript, and a missing or unreadable one says so', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-subagents-')), session = '6f0c2a4e-6d0b-4b71-9a3c-1b2c3d4e5f60';
  try {
    assert.equal(await findSubagentFolder(session, directory), undefined);
    const folder = join(directory, 'projects', '-repo', session, 'subagents');
    await mkdir(folder, { recursive: true }); await mkdir(join(directory, 'projects', '-other'));
    assert.equal(await findSubagentFolder(session, directory), folder);
    assert.equal(await findSubagentFolder('../x', directory), undefined);
    const line = (type: string, content: unknown) => JSON.stringify({ type, message: { content }, timestamp: '2026-11-30T10:00:00.000Z', agentId: 'a1', isSidechain: true });
    await writeFile(join(folder, 'agent-a1.jsonl'), [line('user', 'Fix it'), line('assistant', [{ type: 'text', text: 'Done.' }])].join('\n') + '\n');
    await writeFile(join(folder, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Fix it', model: 'haiku' }));
    await writeFile(join(folder, 'agent-a2.jsonl'), line('user', 'Other') + '\n');
    await writeFile(join(folder, 'agent-a2.meta.json'), '{ not json');
    await writeFile(join(folder, 'agent-a3.meta.json'), JSON.stringify({ description: 'No transcript' }));
    await writeFile(join(folder, 'notes.txt'), 'x');
    assert.deepEqual((await listSubagentTranscripts(folder)).map(entry => entry.agentId).sort(), ['a1', 'a2']);
    assert.deepEqual(await readSubagent(folder, 'a1'), { meta: { agentType: 'Explore', description: 'Fix it', model: 'haiku' }, transcript: { task: 'Fix it', stood: ['Done.'], touched: [], commands: 0 }, transcriptPath: join(folder, 'agent-a1.jsonl'), partial: false });
    assert.equal(await readSubagent(folder, 'a2'), 'unreadable');
    assert.equal(await readSubagent(folder, 'a3'), 'unreadable');
    assert.equal(await readSubagent(folder, 'a9'), 'missing');
    assert.equal(await readSubagent(folder, '../a1'), 'missing');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AGENT-HANDOFF-01: a transcript longer than the read limit is read from its end, keeping its first message', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-subagents-long-'));
  try {
    const line = (type: string, content: unknown) => JSON.stringify({ type, message: { content }, isSidechain: true });
    const filler = line('assistant', [{ type: 'text', text: 'f'.repeat(1_000) }]);
    await writeFile(join(directory, 'agent-big.meta.json'), JSON.stringify({ description: 'Big' }));
    await writeFile(join(directory, 'agent-big.jsonl'), [line('user', 'The first ask'), line('assistant', [{ type: 'tool_use', name: 'Write', input: { file_path: '/early.ts' } }]), ...Array.from({ length: 60 }, () => filler), line('assistant', [{ type: 'text', text: 'The end' }])].join('\n') + '\n');
    const read = await readSubagent(directory, 'big', 20_000);
    assert.ok(typeof read === 'object');
    assert.equal(read.partial, true);
    assert.equal(read.transcript.task, 'The first ask');
    assert.equal(read.transcript.stood.at(-1), 'The end');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AGENT-HANDOFF-01: the task is the first user message read in full when it is longer than the first lines read, and never a later message', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'act-subagents-task-'));
  try {
    const line = (type: string, content: unknown) => JSON.stringify({ type, message: { content }, isSidechain: true });
    const filler = line('assistant', [{ type: 'text', text: 'f'.repeat(1_000) }]);
    await writeFile(join(directory, 'agent-long.meta.json'), JSON.stringify({ description: 'Long' }));
    await writeFile(join(directory, 'agent-long.jsonl'), [line('user', `Ask ${'a'.repeat(5_000)} end`), ...Array.from({ length: 60 }, () => filler), line('user', 'A later message')].join('\n') + '\n');
    const read = await readSubagent(directory, 'long', 20_000);
    assert.ok(typeof read === 'object');
    assert.equal(read.transcript.task, `Ask ${'a'.repeat(5_000)} end`);
    await writeFile(join(directory, 'agent-huge.meta.json'), JSON.stringify({ description: 'Huge' }));
    await writeFile(join(directory, 'agent-huge.jsonl'), [line('user', 'h'.repeat(15_000)), ...Array.from({ length: 60 }, () => filler), line('user', 'A later message')].join('\n') + '\n');
    const huge = await readSubagent(directory, 'huge', 20_000);
    assert.ok(typeof huge === 'object');
    assert.equal(huge.transcript.task, undefined, 'a first message past half the bound is not read, and no later one stands in for it');
    assert.equal(huge.partial, true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
