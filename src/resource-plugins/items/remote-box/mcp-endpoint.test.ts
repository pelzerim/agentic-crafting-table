import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BoxMcpEndpoints } from './mcp-endpoint.ts';

const TOKEN = 'b'.repeat(64);
/** A client on the box's side of the forward: says its token and item, then speaks MCP over the same connection. */
function client(socket: string, first: string) {
  return new Promise<{ said: string; closed: boolean }>(resolve => {
    const connection = connect(socket); let said = '';
    connection.on('connect', () => { connection.write(first); connection.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n'); });
    connection.on('data', chunk => { said += chunk.toString(); if (said.includes('\n')) connection.end(); });
    connection.on('close', () => resolve({ said, closed: true }));
    connection.on('error', () => resolve({ said, closed: true }));
  });
}

test('BOX-MCP-03: the box reaches the app\'s tools only with its own token and as an item placed on that box; the tools are a bridge bound to that item', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'act-mcp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bridges: string[] = [];
  const endpoints = new BoxMcpEndpoints({
    authorize: async (boxId, nodeId) => boxId === 'box-1' && nodeId === 'agent-1',
    // A stand-in for the MCP bridge: echoes each line back, prefixed with the item it was started for.
    bridge: (_boxId, nodeId) => { bridges.push(nodeId); return spawn(process.execPath, ['-e', `process.stdin.on('data', d => process.stdout.write('${nodeId} ' + d))`], { stdio: ['pipe', 'pipe', 'ignore'] }); },
  });
  t.after(() => endpoints.closeAll());
  const socket = join(directory, 'box-1.mcp');
  await endpoints.open('box-1', socket, TOKEN);
  assert.deepEqual(await client(socket, `${'c'.repeat(64)} agent-1\n`), { said: '', closed: true }, 'another token is refused');
  assert.deepEqual(await client(socket, `${TOKEN} other-item\n`), { said: '', closed: true }, 'an item not placed on the box is refused');
  assert.deepEqual(bridges, []);
  const answered = await client(socket, `${TOKEN} agent-1\n`);
  assert.equal(answered.said, 'agent-1 {"jsonrpc":"2.0","id":1,"method":"ping"}\n');
  assert.deepEqual(bridges, ['agent-1']);
  await endpoints.close('box-1');
  assert.deepEqual(await client(socket, `${TOKEN} agent-1\n`), { said: '', closed: true }, 'a closed endpoint answers nothing');
});

test('M1: a box gets at most a few bridges; a connection that says nothing is closed; a bridge that ends while data flows takes nothing down', async t => {
  const { MAX_BRIDGES_PER_BOX } = await import('./mcp-endpoint.ts');
  const directory = mkdtempSync(join(tmpdir(), 'act-mcp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let started = 0, endAtOnce = false;
  const endpoints = new BoxMcpEndpoints({ greetingTimeoutMs: 100, authorize: async () => true,
    bridge: () => { started++; return spawn(process.execPath, ['-e', endAtOnce ? 'process.exit(0)' : 'setInterval(() => {}, 1000)'], { stdio: ['pipe', 'pipe', 'ignore'] }); } });
  t.after(() => endpoints.closeAll());
  const socket = join(directory, 'box.mcp');
  await endpoints.open('box-1', socket, TOKEN);
  const open = (greeting?: string) => new Promise<{ closed: Promise<void>; end(): void }>(resolve => {
    const connection = connect(socket);
    const closed = new Promise<void>(done => connection.on('close', () => done()));
    connection.on('error', () => {});
    connection.on('connect', () => { if (greeting) connection.write(greeting); resolve({ closed, end: () => connection.destroy() }); });
  });
  const held = await Promise.all(Array.from({ length: 10 }, () => open(`${TOKEN} agent-1\n`)));
  await new Promise(done => setTimeout(done, 300));
  assert.equal(started, MAX_BRIDGES_PER_BOX, 'bridges beyond the cap are refused');
  for (const connection of held) connection.end();
  const silent = await open();
  await silent.closed;
  endAtOnce = true;
  const ending = connect(socket); ending.on('error', () => {});
  await new Promise(done => ending.on('connect', done));
  ending.write(`${TOKEN} agent-1\n`);
  for (let index = 0; index < 50; index++) { ending.write('{"jsonrpc":"2.0","method":"x"}\n'); await new Promise(done => setTimeout(done, 5)); }
  ending.destroy();
});

test('L3: the endpoint socket is readable and writable by its owner only', async t => {
  const { statSync } = await import('node:fs');
  const directory = mkdtempSync(join(tmpdir(), 'act-mcp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const endpoints = new BoxMcpEndpoints({ authorize: async () => false, bridge: () => { throw new Error('none'); } });
  t.after(() => endpoints.closeAll());
  await endpoints.open('box-1', join(directory, 'box.mcp'), TOKEN);
  assert.equal(statSync(join(directory, 'box.mcp')).mode & 0o777, 0o600);
});

test('the endpoint logs each bridge it starts and ends with its reason, each refusal with its reason, and what the bridge itself says', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'act-mcp-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const said: string[] = [];
  const endpoints = new BoxMcpEndpoints({ log: line => said.push(line), authorize: async (_boxId, nodeId) => nodeId === 'agent-1',
    bridge: () => spawn(process.execPath, ['-e', `process.stderr.write('the bridge lost its connection to the app: closed\\n'); process.stdin.on('data', d => process.stdout.write(d))`], { stdio: ['pipe', 'pipe', 'pipe'] }) });
  t.after(() => endpoints.closeAll());
  const socket = join(directory, 'box-1.mcp');
  await endpoints.open('box-1abcdef', socket, TOKEN);
  await client(socket, `${TOKEN} other-item\n`);
  await client(socket, `${TOKEN} agent-1\n`);
  await new Promise(done => setTimeout(done, 300));
  assert.ok(said.some(line => line === 'box box-1abc tools connection refused: other-item is not placed on this box'), said.join('\n'));
  assert.ok(said.some(line => /^box box-1abc bridge started for agent-1/.test(line)), said.join('\n'));
  assert.ok(said.some(line => line === 'box box-1abc bridge for agent-1 says: the bridge lost its connection to the app: closed'), said.join('\n'));
  assert.ok(said.some(line => /^box box-1abc bridge for agent-1 ended/.test(line)), said.join('\n'));
});
