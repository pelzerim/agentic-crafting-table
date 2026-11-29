import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectSupervisor } from '../../packages/session-runtime/client.ts';
import { claudeWaitsFor, screenLines } from '../../packages/session-runtime/claude-screens.ts';

const standalone = resolve('dist/supervisor-node');
async function until(fn, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await new Promise(done => setTimeout(done, 25)); }
  throw new Error('Timed out');
}

// A stand-in for a Claude Code that stops at a first-run screen, drawn the way the real one draws it: words placed with
// cursor moves, not spaces, and a menu with a pointer. It reads no prompt and sends no hook.
const SCREENS = {
  theme: String.raw`printf '\033[2J\033[1;1HWelcome\033[1Cto\033[1CClaude\033[1CCode\r\n\033[1CLet'"'"'s\033[1Cget\033[1Cstarted.\r\nChoose\033[1Cthe\033[1Ctext\033[1Cstyle\033[1Cthat\033[1Clooks\033[1Cbest\r\n\342\235\257\033[1CDark\033[1Cmode\r\n'; sleep 30`,
  login: String.raw`printf '\033[2J\033[1;1H\033[38;5;174mNot\033[1Clogged\033[1Cin\033[0m\033[1C\302\267\033[1Crun\033[1C/login\r\n'; sleep 30`,
};

test('a Claude that waits at a first-run screen or for a sign-in is recognised from its terminal, read through a real supervisor', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-screens-'));
  const child = spawn(process.execPath, [join(standalone, 'session-supervisor.cjs')], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: directory, SHELL: '/bin/sh', ACT_DATA_DIR: directory, TERM: 'dumb' } });
  const client = await until(() => connectSupervisor(directory).catch(() => undefined));
  try {
    for (const [name, script] of Object.entries(SCREENS)) {
      await writeFile(join(directory, `${name}.sh`), script);
      await client.call('sessions.launch', { sessionId: name, requestId: `launch-${name}`, nodeId: `node-${name}`, workspaceId: 'w', executable: '/bin/sh', args: [join(directory, `${name}.sh`)], cwd: directory, cols: 100, rows: 30 });
    }
    const read = async name => screenLines((await client.call('sessions.read', { sessionId: name })).chunks.map(chunk => chunk.data).join(''));
    const theme = await until(async () => { const lines = await read('theme'); return lines.some(line => line.includes('text style')) ? lines : undefined; });
    assert.ok(theme.some(line => line.includes('Choose the text style that looks best')), theme.join('\n'));
    assert.match(claudeWaitsFor(theme), /first-run screen/);
    const login = await until(async () => { const lines = await read('login'); return lines.some(line => line.includes('logged')) ? lines : undefined; });
    assert.match(claudeWaitsFor(login), /sign-in/);
    assert.equal(claudeWaitsFor(['Claude Code v2', '❯ Say hello', '· Thinking…']), undefined);
  } finally { client.close(); const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; await rm(directory, { recursive: true, force: true }); }
});
