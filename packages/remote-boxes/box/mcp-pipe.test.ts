import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pipe = new URL('./mcp-pipe.ts', import.meta.url).pathname;
function run(directory: string, nodeId: string, input: string) {
  return new Promise<string>(resolve => {
    const child = spawn(process.execPath, [pipe, nodeId], { env: { ...process.env, ACT_BOX_MCP_DIRECTORY: directory, ACT_BOX_MCP_RETRY_MS: '50', ACT_BOX_MCP_HOLD_MS: '200' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let said = ''; child.stdout.on('data', chunk => { said += chunk.toString(); });
    child.on('exit', () => resolve(said));
    child.stdin.end(input);
  });
}

test('BOX-MCP-03: the pipe on the box says the token and its item, then carries MCP both ways; without the app every request answers not connected', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'act-pipe-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'token'), `${'d'.repeat(64)}\n`, { mode: 0o600 });
  const missing = await run(directory, 'agent-1', '{"jsonrpc":"2.0","id":7,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.deepEqual(missing.trim().split('\n').map(line => JSON.parse(line)), [{ jsonrpc: '2.0', id: 7, error: { code: -32000, message: 'not connected: the app on the person\'s computer is not connected to this box' } }]);
  const heard: string[] = [];
  const server = createServer(connection => { connection.on('data', chunk => { heard.push(chunk.toString()); if (heard.join('').includes('ping')) connection.end('{"jsonrpc":"2.0","id":1,"result":{}}\n'); }); });
  await new Promise<void>(done => server.listen(join(directory, 'app.sock'), done));
  t.after(() => server.close());
  const answered = await run(directory, 'agent-1', '{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
  assert.equal(answered, '{"jsonrpc":"2.0","id":1,"result":{}}\n');
  assert.ok(heard.join('').startsWith(`${'d'.repeat(64)} agent-1\n`));
});

test('the pipe holds the first request while the app\'s endpoint is not there yet, connects when it appears, and connects again after a drop, re-reading the token', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'act-pipe-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'token'), `${'d'.repeat(64)}\n`, { mode: 0o600 });
  const child = spawn(process.execPath, [pipe, 'agent-1'], { env: { ...process.env, ACT_BOX_MCP_DIRECTORY: directory, ACT_BOX_MCP_RETRY_MS: '50', ACT_BOX_MCP_HOLD_MS: '5000' }, stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => child.kill());
  let said = ''; child.stdout.on('data', chunk => { said += chunk.toString(); });
  child.stdin.write('{"jsonrpc":"2.0","id":0,"method":"initialize","params":{}}\n');
  await new Promise(done => setTimeout(done, 300));
  const greetings: string[] = [], received: string[] = [];
  let connections = 0;
  const server = createServer(connection => {
    connections++;
    let buffer = '';
    connection.on('data', chunk => {
      buffer += chunk.toString();
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.startsWith('{')) { greetings.push(line); continue; }
        received.push(line);
        const request = JSON.parse(line);
        // The app starts again with a fresh token, as each connect writes one.
        if (connections === 1) writeFileSync(join(directory, 'token'), `${'e'.repeat(64)}\n`, { mode: 0o600 });
        if (request.id !== undefined) connection.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { from: connections } })}\n`);
        // The first connection drops after its first answer, as when the app restarts.
        if (connections === 1) connection.end();
      }
    });
  });
  await new Promise<void>(done => server.listen(join(directory, 'app.sock'), done));
  t.after(() => server.close());
  const until = async (check: () => boolean) => { const deadline = Date.now() + 3000; while (!check()) { if (Date.now() > deadline) throw new Error(`timed out: ${said}`); await new Promise(done => setTimeout(done, 20)); } };
  await until(() => said.includes('"id":0'));
  assert.deepEqual(JSON.parse(said.trim()), { jsonrpc: '2.0', id: 0, result: { from: 1 } }, 'the held initialize reached the app once it appeared');
  await until(() => connections === 2);
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  await until(() => said.includes('"id":1'));
  assert.equal(greetings.at(-1), `${'e'.repeat(64)} agent-1`, 'the token is read again for a new connection');
  assert.ok(received.filter(line => line.includes('"initialize"')).length === 2, 'the handshake is repeated to the new bridge');
  assert.equal(said.trim().split('\n').length, 2, 'the repeated handshake\'s answer is not passed to the agent');
});
