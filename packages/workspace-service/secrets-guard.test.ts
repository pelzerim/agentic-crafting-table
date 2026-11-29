import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store.ts';
import { WorkspaceControl } from '../core/control.ts';
import { SessionCoordinator } from './sessions.ts';
import type { PreparedSession } from './sessions.ts';
import { AgentSecrets, SECRETS_STORAGE, SecretStore } from './secrets.ts';
import type { SecretKeychain } from './secrets.ts';
import { startSupervisor } from '../session-runtime/supervisor.ts';
import type { SessionRecord } from '../session-runtime/protocol.ts';
import { supportReport } from '../diagnostics/support-report.ts';
import { createServiceMcpServer } from '../mcp/service-server.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

/** Every file under `directory` that holds `text`. */
async function filesHolding(directory: string, text: string) {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if ((await readFile(path)).includes(text)) found.push(path);
  }
  return found;
}

// SECRET-07: one launch with a sentinel value through the workspace service's own launch path, a real supervisor and a
// scripted agent; the value may reach the process's environment and nothing else.
test('a resolved secret reaches only the launched process’s environment: not the graph, the store, launch jobs, diagnostics, tool answers or what the window reads', { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secret-guard-')), sentinel = `sentinel-${randomUUID()}`;
  // Everything the service writes to its log goes through stderr.
  let logged = '';
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: never[]) => { logged += String(chunk); return write(chunk, ...rest); }) as typeof process.stderr.write;
  t.after(() => { process.stderr.write = write; });
  const store = new SqliteStore(join(directory, 'workspace.sqlite')), control = new WorkspaceControl(store);
  const supervisor = await startSupervisor(join(directory, 'runtime'));
  const keychainItems = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => keychainItems.get(service), write: async (service, value) => { keychainItems.set(service, value); }, delete: async service => { keychainItems.delete(service); } };
  const sessions = new SessionCoordinator(store, control, { directory: join(directory, 'runtime'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {});
  const secrets = new AgentSecrets(new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain }), control, async () => {}, () => { void sessions.resendSecrets(); });
  sessions.secrets = { resolve: nodeId => secrets.resolve(nodeId), launched: (nodeId, sessionId, resolution) => secrets.launched(nodeId, sessionId, resolution) };
  t.after(async () => { await sessions.close(); await supervisor.close(); store.close(); await rm(directory, { recursive: true, force: true }); });

  await control.apply({ type: 'project.create', id: 'project', title: 'Shop', position: { x: 0, y: 0 } } as never, 0);
  const refused = await secrets.settings({ operation: 'add', name: 'REFUSED_TOKEN', source: { kind: 'keychain', value: `${sentinel}\nsecond line` } }).then(() => 'accepted', (error: Error) => error.message);
  assert.equal(refused.includes(sentinel), false, 'a value the window sends and the service refuses is not in the answer');
  const added = await secrets.settings({ operation: 'add', name: 'DEPLOY_TOKEN', source: { kind: 'keychain', value: sentinel } }) as { added: { id: string } };
  await secrets.settings({ operation: 'grant', secretId: added.added.id, kind: 'project', nodeId: 'project' });
  const unconfirmed = await secrets.settings({ operation: 'add', name: 'UNCONFIRMED_TOKEN', source: { kind: 'command', argv: [process.execPath, '-e', 'process.stdout.write("x")'] } }) as { added: { id: string } };
  await secrets.settings({ operation: 'grant', secretId: unconfirmed.added.id, kind: 'project', nodeId: 'project' });

  const script = join(directory, 'agent.mjs');
  await writeFile(script, `import { createHash } from 'node:crypto';
const shown = name => process.env[name] === undefined ? 'none' : createHash('sha256').update(process.env[name]).digest('hex');
console.log('DEPLOY_TOKEN=' + shown('DEPLOY_TOKEN') + ' UNCONFIRMED_TOKEN=' + shown('UNCONFIRMED_TOKEN') + ' NOT_GRANTED=' + shown('NOT_GRANTED'));
setTimeout(() => {}, 60_000);\n`);
  const sessionId = randomUUID();
  const plan: PreparedSession = { requestId: sessionId, nodeId: 'agent', action: 'agent.create',
    launch: { sessionId, requestId: sessionId, nodeId: 'agent', workspaceId: 'local:fixture', executable: process.execPath, args: [script], cwd: directory, cols: 100, rows: 30 },
    commands: [{ type: 'item.add', id: 'agent', resourceId: 'agent-resource', pluginId: 'agent.session', title: 'Claude', projectId: 'project', position: { x: 600, y: 0 }, data: { provider: 'claude', sessionId, nativeSessionId: randomUUID() } }] };
  await sessions.launchPrepared(plan);
  const read = async () => sessions.runtime.call<{ session: SessionRecord; chunks: { data: string }[] }>('sessions.read', { sessionId, history: true });
  const deadline = Date.now() + 20_000;
  while (!(await read()).chunks.some(chunk => chunk.data.includes('NOT_GRANTED=')) && Date.now() < deadline) await new Promise(done => setTimeout(done, 50));
  const output = (await read()).chunks.map(chunk => chunk.data).join('');
  assert.match(output, new RegExp(`DEPLOY_TOKEN=${createHash('sha256').update(sentinel).digest('hex')} UNCONFIRMED_TOKEN=none NOT_GRANTED=none`), 'the granted value is in the process’s environment, a missing one and an ungranted one are not');

  const state = await control.read(), node = state.nodes.find(entry => entry.id === 'agent')!;
  assert.equal(node.attentionNotes?.secrets, 'Missing secret UNCONFIRMED_TOKEN', 'the launch went ahead and the item names what it missed');
  const mcp = createServiceMcpServer({ call: async (method: string, input?: unknown) => {
    if (method === 'read') return { state: await control.read() } as never;
    if (method === 'runtime.run') { const request = input as { nodeId: string; arguments: unknown }; return secrets.agent(request.nodeId, request.arguments) as never; }
    throw new Error(`unexpected ${method}`);
  } }, { agentNodeId: 'agent' });
  const client = new Client({ name: 'guard', version: '1' }), [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(serverSide), client.connect(clientSide)]);
  const toolAnswer = JSON.stringify([await client.callTool({ name: 'secrets_list', arguments: {} }), await client.callTool({ name: 'secrets_request', arguments: { name: 'DEPLOY_TOKEN', reason: 'to deploy' } })]);
  await client.close();
  const surfaces = {
    graph: JSON.stringify(await control.read()),
    'launch jobs': JSON.stringify(store.listJobs()),
    diagnostics: JSON.stringify(supportReport(await control.read(), store.readSettings().value, store.listJobs(), await sessions.runtime.call<SessionRecord[]>('sessions.list'))),
    'MCP answers': toolAnswer,
    'what the window reads': JSON.stringify(await secrets.settings({ operation: 'list' })),
    'session records': JSON.stringify(await sessions.runtime.call('sessions.list')),
    'the service log': logged,
  };
  assert.match(toolAnswer, /DEPLOY_TOKEN/);
  for (const [surface, text] of Object.entries(surfaces)) assert.equal(text.includes(sentinel), false, `the value reached ${surface}`);
  await sessions.runtime.call('sessions.stop', { sessionId });
  assert.deepEqual(await filesHolding(directory, sentinel), [], 'no file of the workspace or the supervisor holds the value: the event log, the store, the journal, the recording and launch files included');
});
