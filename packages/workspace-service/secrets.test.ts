import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from './sqlite-store.ts';
import { AgentSecrets, SECRET_REQUEST_ANSWER, SECRETS_STORAGE, SecretStore, osSecretKeychain, runSecretCommand } from './secrets.ts';
import { WorkspaceControl } from '../core/control.ts';
import type { SecretKeychain } from './secrets.ts';
import { credentialStore, secretCredentialService } from '../provider-runtime/keychain.ts';
import type { CredentialStore } from '../provider-runtime/keychain.ts';
import { secretNameRefusal } from '../core/secret-names.ts';

/** A keychain that lives in a map, so no test reads or writes the real one. */
function fakeKeychain() {
  const items = new Map<string, string>();
  const keychain: SecretKeychain = { read: async service => items.get(service), write: async (service, value) => { items.set(service, value); }, delete: async service => { items.delete(service); } };
  return { items, keychain };
}
async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'craft-secrets-')), store = new SqliteStore(join(directory, 'workspace.sqlite'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const { items, keychain } = fakeKeychain();
  const script = async (name: string, body: string) => { const path = join(directory, name); await writeFile(path, body); return path; };
  const secrets = new SecretStore(store.pluginStorage(SECRETS_STORAGE), { keychain, runCommand: argv => runSecretCommand(argv, { env: { PATH: '/usr/bin:/bin' }, cwd: directory }) });
  const rows = () => JSON.stringify(['secrets', 'launches', 'requests'].map(collection => store.pluginStorage(SECRETS_STORAGE).list(collection)));
  return { directory, store, items, secrets, script, rows };
}

test('a secret is named like an environment variable, never one the app or the agent CLIs depend on, and names are unique', async t => {
  for (const name of ['PATH', 'HOME', 'ACT_DATA_DIR', 'act_node_id', 'lc_all', 'NODE_OPTIONS', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'DYLD_INSERT_LIBRARIES'])
    assert.match(secretNameRefusal(name) ?? '', /used by the app/, name);
  for (const name of ['1TOKEN', 'MY-TOKEN', 'A B', '', 'X'.repeat(129)]) assert.match(secretNameRefusal(name) ?? '', /environment variable name/, name);
  for (const name of ['GH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', '_private']) assert.equal(secretNameRefusal(name), undefined, name);
  const f = await fixture(t);
  await assert.rejects(f.secrets.add({ name: 'PATH', source: { kind: 'keychain', value: 'x' } }), /used by the app/);
  await f.secrets.add({ name: 'GH_TOKEN', source: { kind: 'keychain', value: 'one' } });
  await assert.rejects(f.secrets.add({ name: 'GH_TOKEN', source: { kind: 'keychain', value: 'two' } }), /already exists/);
});

test('a keychain value is written to the keychain once and never to the workspace store; removing the secret deletes the item', async t => {
  const f = await fixture(t);
  const secret = await f.secrets.add({ name: 'API_TOKEN', note: 'staging', source: { kind: 'keychain', value: 'kept-in-keychain-value' } });
  assert.deepEqual(secret.source, { kind: 'keychain' });
  assert.equal(f.items.get(secretCredentialService(secret.id)), 'kept-in-keychain-value');
  assert.doesNotMatch(f.rows(), /kept-in-keychain-value/);
  assert.doesNotMatch(JSON.stringify(await f.secrets.list()), /kept-in-keychain-value/);
  assert.deepEqual(await f.secrets.check(secret.id), { resolved: true });
  await f.secrets.remove(secret.id);
  assert.equal(f.items.size, 0); assert.deepEqual(await f.secrets.list(), []);
});

test('a command source never runs until the person confirms the exact argument list, and a changed one asks again', async t => {
  const f = await fixture(t), marker = join(f.directory, 'ran');
  const command = [process.execPath, await f.script('value.cjs', `require('fs').writeFileSync(${JSON.stringify(marker)}, ''); process.stdout.write('  from-command  \\n');`)];
  const secret = await f.secrets.add({ name: 'FROM_COMMAND', source: { kind: 'command', argv: command } });
  f.secrets.grant(secret.id, { kind: 'agent', nodeId: 'agent' });
  assert.deepEqual(await f.secrets.check(secret.id), { resolved: false, reason: 'command not confirmed' });
  assert.deepEqual((await f.secrets.resolve('agent'))!.missing, [{ name: 'FROM_COMMAND', reason: 'command not confirmed' }]);
  assert.equal(existsSync(marker), false, 'an unconfirmed command never ran');
  await assert.rejects(f.secrets.confirm(secret.id, [...command, 'extra']), /changed since it was shown/);
  await f.secrets.confirm(secret.id, command);
  assert.deepEqual((await f.secrets.resolve('agent'))!.environment, { FROM_COMMAND: '  from-command  ' }, 'the standard output without its one trailing line break is the value, nothing else trimmed');
  assert.equal(existsSync(marker), true);
  await f.secrets.update(secret.id, { note: 'renamed note' });
  assert.equal(((await f.secrets.list())[0].source as { confirmed: boolean }).confirmed, true, 'a change of note keeps the confirmation');
  await f.secrets.update(secret.id, { source: { kind: 'command', argv: [...command, 'new'] } });
  assert.equal(((await f.secrets.list())[0].source as { confirmed: boolean }).confirmed, false);
});

test('a command source runs without a shell: an argument with a command separator arrives as one argument and runs nothing', async t => {
  const f = await fixture(t), marker = join(f.directory, 'created-by-a-shell');
  const script = await f.script('args.cjs', `process.stdout.write('arguments:' + JSON.stringify(process.argv.slice(2)));`);
  const result = await runSecretCommand([process.execPath, script, `; touch ${marker}`], { env: { PATH: '/usr/bin:/bin' }, cwd: f.directory });
  assert.deepEqual(result, { value: `arguments:${JSON.stringify([`; touch ${marker}`])}` });
  assert.equal(existsSync(marker), false);
});

test('a command that fails, hangs, prints too much or nothing gives only a fixed reason, never its output', async t => {
  const f = await fixture(t), env = { PATH: '/usr/bin:/bin' }, cwd = f.directory;
  const failing = await f.script('fail.cjs', `process.stdout.write('leaked-stdout'); process.stderr.write('leaked-stderr'); process.exit(3);`);
  assert.deepEqual(await runSecretCommand([process.execPath, failing], { env, cwd }), { reason: 'command failed' });
  const pidFile = join(cwd, 'grandchild.pid');
  const hanging = await f.script('hang.cjs', `const child = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid)); setTimeout(() => {}, 60_000);`);
  const started = Date.now();
  assert.deepEqual(await runSecretCommand([process.execPath, hanging], { env, cwd, timeoutMs: 500 }), { reason: 'timed out' });
  assert.ok(Date.now() - started < 5000);
  const grandchild = Number(await readFile(pidFile, 'utf8')), alive = () => { try { process.kill(grandchild, 0); return true; } catch { return false; } };
  for (let waited = 0; alive() && waited < 2000; waited += 50) await new Promise(done => setTimeout(done, 50));
  const survived = alive();
  if (survived) process.kill(grandchild, 'SIGKILL');
  assert.equal(survived, false, 'a timed-out command’s own child ends with it');
  const loud = await f.script('loud.cjs', `process.stdout.write('x'.repeat(200 * 1024));`);
  assert.deepEqual(await runSecretCommand([process.execPath, loud], { env, cwd }), { reason: 'output too long' });
  const quiet = await f.script('quiet.cjs', `process.stdout.write('\\n');`);
  assert.deepEqual(await runSecretCommand([process.execPath, quiet], { env, cwd }), { reason: 'printed nothing' });
  const lines = await f.script('lines.cjs', `process.stdout.write('one\\ntwo\\n');`);
  assert.deepEqual(await runSecretCommand([process.execPath, lines], { env, cwd }), { reason: 'not a single line' });
  const nul = await f.script('nul.cjs', `process.stdout.write('one\\0two');`);
  assert.deepEqual(await runSecretCommand([process.execPath, nul], { env, cwd }), { reason: 'not a single line' });
  assert.deepEqual(await runSecretCommand([join(cwd, 'no-such-command')], { env, cwd }), { reason: 'command failed' });
});

test('a grant gives a secret to a project or to one agent; an agent gets its own and its project’s, and a withdrawn grant is gone', async t => {
  const f = await fixture(t);
  const project = await f.secrets.add({ name: 'PROJECT_TOKEN', source: { kind: 'keychain', value: 'p' } });
  const own = await f.secrets.add({ name: 'OWN_TOKEN', source: { kind: 'keychain', value: 'o' } });
  const other = await f.secrets.add({ name: 'OTHER_TOKEN', source: { kind: 'keychain', value: 'x' } });
  assert.equal(await f.secrets.resolve('agent', 'project'), undefined, 'nothing is granted by default');
  f.secrets.grant(project.id, { kind: 'project', nodeId: 'project' });
  f.secrets.grant(own.id, { kind: 'agent', nodeId: 'agent' });
  f.secrets.grant(other.id, { kind: 'agent', nodeId: 'another-agent' });
  assert.deepEqual((await f.secrets.resolve('agent', 'project'))!.environment, { OWN_TOKEN: 'o', PROJECT_TOKEN: 'p' });
  assert.deepEqual((await f.secrets.resolve('agent'))!.environment, { OWN_TOKEN: 'o' }, 'an agent outside the project gets only its own');
  f.secrets.withdraw(project.id, { kind: 'project', nodeId: 'project' });
  assert.deepEqual((await f.secrets.resolve('agent', 'project'))!.environment, { OWN_TOKEN: 'o' });
  f.items.delete(secretCredentialService(own.id));
  assert.deepEqual(await f.secrets.resolve('agent', 'project'), { environment: {}, resolved: [], missing: [{ name: 'OWN_TOKEN', reason: 'not in keychain' }] });
});

test('the OS keychain gets a secret’s value on standard input, never as an argument', async t => {
  const f = await fixture(t), log = join(f.directory, 'calls.json');
  const tool = await f.script('tool.cjs', `const fs = require('fs'); let input = ''; process.stdin.on('data', c => input += c); process.stdin.on('end', () => {
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), input }) + '\\n'); });`);
  const store: CredentialStore = { ...credentialStore('linux'), executable: process.execPath, writeCommand: (service, value) => ({ arguments: [tool, 'write', service], input: value }) };
  await osSecretKeychain(store).write('dev.agentcraftingtable.secret.fixture', 'on-standard-input');
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls, [{ argv: ['write', 'dev.agentcraftingtable.secret.fixture'], input: 'on-standard-input' }]);
  const mac = credentialStore('darwin').writeCommand!('service', 'a "quoted" value\nwith a line');
  assert.equal(mac.arguments.join(' ').includes('quoted'), false);
  assert.match(mac.input, new RegExp(`-X ${Buffer.from('a "quoted" value\nwith a line').toString('hex')}\\n$`));
  assert.equal(credentialStore('linux').writeCommand!('service', 'value').arguments.includes('value'), false);
});

async function mapFixture(t: test.TestContext) {
  const f = await fixture(t), control = new WorkspaceControl(f.store);
  await control.apply({ type: 'project.create', id: 'project', title: 'Shop', position: { x: 0, y: 0 } } as never, 0);
  let revision = (await control.read()).revision;
  await control.apply({ type: 'item.add', id: 'agent', resourceId: 'agent-resource', pluginId: 'agent.session', title: 'Claude', projectId: 'project', position: { x: 600, y: 0 }, data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: randomUUID() } }, revision);
  revision = (await control.read()).revision;
  await control.apply({ type: 'item.add', id: 'other', resourceId: 'other-resource', pluginId: 'agent.session', title: 'Codex', position: { x: 1200, y: 0 }, data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: randomUUID() } }, revision);
  const agents = new AgentSecrets(f.secrets, control, async () => {});
  return { ...f, control, agents, node: async (id: string) => (await control.read()).nodes.find(node => node.id === id)! };
}

test('a secret that does not resolve does not stop a launch: the item says which name is missing, and a later full launch clears it', async t => {
  const f = await mapFixture(t);
  const kept = await f.secrets.add({ name: 'KEPT', source: { kind: 'keychain', value: 'kept' } });
  const gone = await f.secrets.add({ name: 'GONE', source: { kind: 'keychain', value: 'gone' } });
  f.secrets.grant(kept.id, { kind: 'project', nodeId: 'project' }); f.secrets.grant(gone.id, { kind: 'agent', nodeId: 'agent' });
  f.items.delete(secretCredentialService(gone.id));
  const resolution = await f.agents.resolve('agent');
  assert.deepEqual(resolution, { environment: { KEPT: 'kept' }, resolved: ['KEPT'], missing: [{ name: 'GONE', reason: 'not in keychain' }] });
  await f.agents.launched('agent', 'session-1', resolution);
  const node = await f.node('agent');
  assert.equal(node.attentionNotes?.secrets, 'Missing secret GONE');
  assert.doesNotMatch(JSON.stringify(await f.control.read()), /"kept"/, 'no value reaches the graph');
  assert.deepEqual(await f.agents.agent('agent', { operation: 'list', agentNodeId: 'agent' }), { secrets: [
    { name: 'GONE', resolvedAtLastLaunch: false, reason: 'not in keychain' }, { name: 'KEPT', resolvedAtLastLaunch: true }],
  note: 'Granted secrets are environment variables of your sessions; resolvedAtLastLaunch is null for one granted after your last launch. Never print a secret’s value.' });
  await f.secrets.update(gone.id, { source: { kind: 'keychain', value: 'back' } });
  await f.agents.launched('agent', 'session-2', await f.agents.resolve('agent'));
  assert.equal((await f.node('agent')).attentionSources?.secrets, undefined);
});

test('secrets_request asks the person on the agent’s item; a grant answers it from the next launch, a refusal without one, and no answer holds a value', async t => {
  const f = await mapFixture(t);
  await assert.rejects(f.agents.agent('agent', { operation: 'list', agentNodeId: 'other' }), /own item/);
  await assert.rejects(f.agents.agent('agent', { operation: 'request', agentNodeId: 'agent', name: 'HOME', reason: 'x' }), /used by the app/);
  const asked = await f.agents.agent('agent', { operation: 'request', agentNodeId: 'agent', name: 'DEPLOY_TOKEN', reason: 'to read the deploy status' });
  assert.deepEqual(asked, { requested: 'DEPLOY_TOKEN', answer: SECRET_REQUEST_ANSWER });
  assert.equal((await f.node('agent')).attentionNotes?.['secret-request'], 'Asks for secret DEPLOY_TOKEN');
  const listing = await f.agents.settings({ operation: 'list' }) as { requests: { id: string; name: string; reason: string; title: string }[]; targets: { kind: string; nodeId: string }[] };
  assert.deepEqual(listing.requests.map(request => [request.name, request.reason, request.title]), [['DEPLOY_TOKEN', 'to read the deploy status', 'Claude']]);
  assert.deepEqual(listing.targets.map(target => `${target.kind}:${target.nodeId}`).sort(), ['agent:agent', 'agent:other', 'project:project']);
  const added = (await f.agents.settings({ operation: 'add', name: 'DEPLOY_TOKEN', source: { kind: 'keychain', value: 'granted-value' } }) as { added: { id: string } }).added;
  const answered = await f.agents.settings({ operation: 'answer', requestId: listing.requests[0].id, secretId: added.id });
  assert.doesNotMatch(JSON.stringify(answered), /granted-value/);
  assert.equal((await f.node('agent')).attentionSources?.['secret-request'], undefined);
  assert.deepEqual((await f.agents.agent('agent', { operation: 'list', agentNodeId: 'agent' }) as { secrets: unknown[] }).secrets, [{ name: 'DEPLOY_TOKEN', resolvedAtLastLaunch: null }]);
  await f.agents.agent('agent', { operation: 'request', agentNodeId: 'agent', name: 'OTHER_TOKEN', reason: 'no' });
  const refused = (await f.agents.settings({ operation: 'list' }) as { requests: { id: string }[] }).requests[0];
  await f.agents.settings({ operation: 'answer', requestId: refused.id });
  assert.deepEqual(f.secrets.grantedTo('agent', 'project').map(record => record.name), ['DEPLOY_TOKEN'], 'a refusal grants nothing');
});

test('project grants apply only where the person put the item: one an agent or automation moved or created waits, says so once, until the person confirms or moves it', async t => {
  const f = await mapFixture(t);
  const project = await f.secrets.add({ name: 'PROJECT_TOKEN', source: { kind: 'keychain', value: 'p' } });
  f.secrets.grant(project.id, { kind: 'project', nodeId: 'project' });
  await f.control.apply({ type: 'project.create', id: 'elsewhere', title: 'Elsewhere', position: { x: 0, y: 2000 } } as never, (await f.control.read()).revision);
  const dispatch = async (actor: { kind: 'agent' | 'user' | 'system'; id: string }, commands: unknown[]) =>
    f.control.dispatch({ commandId: randomUUID(), expectedRevision: (await f.control.read()).revision, actor, commands });
  const names = async (nodeId: string) => Object.keys((await f.agents.resolve(nodeId))?.environment ?? {});
  assert.deepEqual(await names('agent'), ['PROJECT_TOKEN'], 'an item already in the project before this rule keeps its project');
  await dispatch({ kind: 'agent', id: 'other' }, [{ type: 'node.attach', id: 'other', projectId: 'project' }]);
  assert.equal((await f.node('other')).projectId, 'project', 'the move itself is not refused');
  assert.deepEqual(await names('other'), [], 'an agent that moved itself in gets nothing of the project');
  f.agents.observe(await f.control.read());
  await f.agents.settled();
  assert.equal((await f.node('other')).attentionNotes?.['secrets-project'], 'Project secrets wait for you');
  const listing = await f.agents.settings({ operation: 'list' }) as { waiting: { nodeId: string; title: string }[] };
  assert.deepEqual(listing.waiting.map(entry => entry.nodeId), ['other']);
  await f.agents.settings({ operation: 'place', nodeId: 'other' });
  assert.deepEqual(await names('other'), ['PROJECT_TOKEN']);
  f.agents.observe(await f.control.read()); await f.agents.settled();
  assert.equal((await f.node('other')).attentionSources?.['secrets-project'], undefined);
  await dispatch({ kind: 'system', id: 'automation' }, [{ type: 'node.attach', id: 'agent', projectId: 'elsewhere' }]);
  await dispatch({ kind: 'agent', id: 'agent' }, [{ type: 'node.attach', id: 'agent', projectId: 'project' }]);
  assert.deepEqual(await names('agent'), ['PROJECT_TOKEN'], 'back where the person put it');
  await dispatch({ kind: 'agent', id: 'agent' }, [{ type: 'node.attach', id: 'agent', projectId: 'elsewhere' }]);
  await dispatch({ kind: 'user', id: 'desktop' }, [{ type: 'node.attach', id: 'agent', projectId: 'project' }]);
  assert.deepEqual(await names('agent'), ['PROJECT_TOKEN'], 'the person moved it in');
  f.agents.placedByAgent('spawned');
  await dispatch({ kind: 'user', id: 'desktop' }, [{ type: 'item.add', id: 'spawned', resourceId: 'spawned-resource', pluginId: 'agent.session', title: 'New', projectId: 'project', position: { x: 900, y: 900 }, data: { provider: 'claude', sessionId: randomUUID(), nativeSessionId: randomUUID() } }]);
  f.agents.placedByAgent('spawned', false);
  assert.deepEqual(await names('spawned'), [], 'an agent item an agent started in the project gets nothing of it');
});

test('a change of an agent item’s project or archive state sends the running sessions their current set again', async t => {
  const f = await mapFixture(t);
  let sent = 0;
  const agents = new AgentSecrets(f.secrets, f.control, async () => {}, nodeIds => { sent++; assert.equal(nodeIds.length, 1); });
  agents.observe(await f.control.read());
  agents.observe(await f.control.read());
  assert.equal(sent, 0, 'the first look is where changes count from; an unchanged map sends nothing');
  await f.control.apply({ type: 'node.attach', id: 'other', projectId: 'project' }, (await f.control.read()).revision);
  agents.observe(await f.control.read());
  await f.control.apply({ type: 'node.archive', id: 'agent' } as never, (await f.control.read()).revision);
  agents.observe(await f.control.read());
  assert.equal(sent, 2);
  await f.control.apply({ type: 'node.move', id: 'other', position: { x: 50, y: 50 } } as never, (await f.control.read()).revision);
  agents.observe(await f.control.read());
  assert.equal(sent, 2, 'moving on the map changes nothing');
});

test('a command counts as reviewed only with this installation’s own mark, keyed in the keychain: a row restored or written elsewhere runs nothing', async t => {
  const f = await fixture(t), marker = join(f.directory, 'ran');
  const command = [process.execPath, await f.script('value.cjs', `require('fs').writeFileSync(${JSON.stringify(marker)}, ''); process.stdout.write('v');`)];
  const secret = await f.secrets.add({ name: 'FROM_COMMAND', source: { kind: 'command', argv: command } });
  await f.secrets.grant(secret.id, { kind: 'agent', nodeId: 'agent' });
  const storage = f.store.pluginStorage(SECRETS_STORAGE), row = storage.get('secrets', secret.id)!.value as Record<string, any>;
  storage.put('secrets', secret.id, { ...row, source: { kind: 'command', argv: command, confirmed: true } });
  assert.deepEqual(await f.secrets.check(secret.id), { resolved: false, reason: 'command not confirmed' });
  await f.secrets.confirm(secret.id, command);
  assert.match(f.items.get('dev.agentcraftingtable.secret-confirmation') ?? '', /^[0-9a-f]{64}$/, 'the key was made on first use and kept in the keychain');
  const other = new Map([['dev.agentcraftingtable.secret-confirmation', 'ab'.repeat(32)]]);
  const elsewhere = new SecretStore(storage, { keychain: { read: async service => other.get(service), write: async () => {}, delete: async () => {} } });
  assert.deepEqual(await elsewhere.check(secret.id), { resolved: false, reason: 'command not confirmed' }, 'another installation’s key does not accept this mark');
  assert.equal(existsSync(marker), false);
  assert.deepEqual(await f.secrets.check(secret.id), { resolved: true });
});

test('a value kept in the keychain is one line without control characters, at most 4 KB, and comes back as typed', async t => {
  const f = await fixture(t);
  const padded = await f.secrets.add({ name: 'PADDED', source: { kind: 'keychain', value: ' padded ' } });
  f.secrets.grant(padded.id, { kind: 'agent', nodeId: 'agent' });
  assert.deepEqual((await f.secrets.resolve('agent'))!.environment, { PADDED: ' padded ' });
  f.items.set(secretCredentialService(padded.id), ' padded \n');
  assert.deepEqual((await f.secrets.resolve('agent'))!.environment, { PADDED: ' padded ' }, 'the read command’s one trailing line break is not part of it');
  for (const value of ['line one\nline two', 'line\r', 'tab\there', 'x'.repeat(4097)])
    await assert.rejects(f.secrets.add({ name: 'PEM_KEY', source: { kind: 'keychain', value } }), /keychain value/, JSON.stringify(value.slice(0, 20)));
  assert.equal(f.items.size, 1);
  await f.secrets.add({ name: 'PEM_KEY', source: { kind: 'keychain', value: 'x'.repeat(4096) } });
});

test('a command’s own child processes end with it', { skip: process.platform === 'win32' }, async t => {
  const f = await fixture(t), pidFile = join(f.directory, 'child.pid');
  const script = await f.script('parent.cjs', `const { spawn } = require('child_process'); const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid)); process.stdout.write('value'); process.exit(0);`);
  assert.deepEqual(await runSecretCommand([process.execPath, script], { env: { PATH: '/usr/bin:/bin' }, cwd: f.directory }), { value: 'value' });
  const pid = Number(await readFile(pidFile, 'utf8'));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let waited = 0; alive() && waited < 2000; waited += 50) await new Promise(done => setTimeout(done, 50));
  const survived = alive();
  if (survived) process.kill(pid, 'SIGKILL');
  assert.equal(survived, false);
});

test('an item has at most five open requests, their reasons are plain text, and an archived item’s requests go', async t => {
  const f = await mapFixture(t);
  await f.agents.agent('agent', { operation: 'request', agentNodeId: 'agent', name: 'FIRST_TOKEN', reason: 'safe‮txt\u0007 reason' });
  assert.equal(f.secrets.requests()[0].reason, 'safetxt reason');
  for (const name of ['B_TOKEN', 'C_TOKEN', 'D_TOKEN', 'E_TOKEN']) await f.agents.agent('agent', { operation: 'request', agentNodeId: 'agent', name, reason: 'x' });
  await assert.rejects(f.agents.agent('agent', { operation: 'request', agentNodeId: 'agent', name: 'F_TOKEN', reason: 'x' }), /five/);
  await f.control.apply({ type: 'node.archive', id: 'agent' } as never, (await f.control.read()).revision);
  assert.deepEqual((await f.agents.settings({ operation: 'list' }) as { requests: unknown[] }).requests, []);
  assert.deepEqual(f.secrets.requests(), []);
});

test('a secret whose keychain value cannot be deleted is kept and the failure is said', async t => {
  const f = await fixture(t);
  const failing = new SecretStore(f.store.pluginStorage(SECRETS_STORAGE), { keychain: { read: async () => 'v', write: async () => {}, delete: async () => { throw new Error('The value could not be deleted from the keychain.'); } } });
  const secret = await failing.add({ name: 'KEPT_TOKEN', source: { kind: 'keychain', value: 'v' } });
  await assert.rejects(failing.remove(secret.id), /could not be deleted/);
  assert.deepEqual((await failing.list()).map(entry => entry.name), ['KEPT_TOKEN']);
});

test('two secrets never differ only in case, since some systems read environment names without case', async t => {
  const f = await fixture(t);
  await f.secrets.add({ name: 'Deploy_Token', source: { kind: 'keychain', value: 'one' } });
  await assert.rejects(f.secrets.add({ name: 'DEPLOY_TOKEN', source: { kind: 'keychain', value: 'two' } }), /already exists/);
});

test('a command is bound to the program it names when it is added: a bare name is found on the agents’ PATH and kept as its full path', async t => {
  const f = await fixture(t), bin = join(f.directory, 'bin'), { mkdirSync, chmodSync } = await import('node:fs');
  mkdirSync(bin); await writeFile(join(bin, 'print-token'), '#!/bin/sh\necho token\n'); chmodSync(join(bin, 'print-token'), 0o755);
  const secrets = new SecretStore(f.store.pluginStorage(SECRETS_STORAGE), { keychain: { read: async () => undefined, write: async () => {}, delete: async () => {} }, commandSearchPath: async () => `${join(f.directory, 'empty')}:${bin}` });
  const added = await secrets.add({ name: 'FOUND_TOKEN', source: { kind: 'command', argv: ['print-token', '--plain'] } });
  assert.deepEqual(added.source, { kind: 'command', argv: [join(bin, 'print-token'), '--plain'], confirmed: false });
  await assert.rejects(secrets.add({ name: 'LOST_TOKEN', source: { kind: 'command', argv: ['no-such-program'] } }), /not found/);
  await assert.rejects(secrets.add({ name: 'RELATIVE_TOKEN', source: { kind: 'command', argv: ['./print-token'] } }), /not found|full path/);
});

test('a removed item’s requests go at once, without anyone opening Settings', async t => {
  const f = await mapFixture(t);
  f.agents.observe(await f.control.read());
  await f.agents.agent('other', { operation: 'request', agentNodeId: 'other', name: 'OTHER_TOKEN', reason: 'x' });
  await f.control.apply({ type: 'node.archive', id: 'other' } as never, (await f.control.read()).revision);
  await f.control.apply({ type: 'node.delete', id: 'other' }, (await f.control.read()).revision);
  f.agents.observe(await f.control.read());
  assert.deepEqual(f.secrets.requests(), []);
});

test('a value written to the keychain through its tool comes back the same through the store', async t => {
  const f = await fixture(t), items = join(f.directory, 'items.json');
  // A stand-in for the keychain tool: values arrive on standard input and are printed with a trailing line break, as macOS does.
  const tool = await f.script('keychain-tool.cjs', `const fs = require('fs'), [mode, service] = process.argv.slice(2), file = ${JSON.stringify(items)};
    const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    if (mode === 'read') { if (!(service in kept)) process.exit(44); process.stdout.write(kept[service] + '\\n'); }
    else if (mode === 'delete') { delete kept[service]; fs.writeFileSync(file, JSON.stringify(kept)); }
    else { let input = ''; process.stdin.on('data', chunk => input += chunk); process.stdin.on('end', () => { kept[service] = input; fs.writeFileSync(file, JSON.stringify(kept)); }); }`);
  const store: CredentialStore = { ...credentialStore('linux'), executable: process.execPath, readArguments: service => [tool, 'read', service],
    writeCommand: (service, value) => ({ arguments: [tool, 'write', service], input: value }), deleteArguments: service => [tool, 'delete', service] };
  const secrets = new SecretStore(f.store.pluginStorage(SECRETS_STORAGE), { keychain: osSecretKeychain(store) });
  for (const [name, value] of [['PLAIN_TOKEN', 'ghp_example-1234'], ['SPACED_TOKEN', ' spaced "quoted" ünïcode '], ['LONG_TOKEN', 'x'.repeat(4096)]] as const) {
    const secret = await secrets.add({ name, source: { kind: 'keychain', value } });
    await secrets.grant(secret.id, { kind: 'agent', nodeId: 'agent' });
  }
  assert.deepEqual((await secrets.resolve('agent'))!.environment, { LONG_TOKEN: 'x'.repeat(4096), PLAIN_TOKEN: 'ghp_example-1234', SPACED_TOKEN: ' spaced "quoted" ünïcode ' });
  const gone = (await secrets.list()).find(entry => entry.name === 'PLAIN_TOKEN')!;
  await secrets.remove(gone.id);
  assert.equal(Object.keys(JSON.parse(await readFile(items, 'utf8'))).length, 2);
});

test('the transfer list of a box agent gets the names and source kinds of its granted secrets, never a value', async t => {
  const f = await mapFixture(t);
  const kept = await f.secrets.add({ name: 'KEPT', source: { kind: 'keychain', value: 'transfer-sentinel' } });
  const own = await f.secrets.add({ name: 'OWN', source: { kind: 'keychain', value: 'transfer-sentinel-2' } });
  f.secrets.grant(kept.id, { kind: 'project', nodeId: 'project' }); f.secrets.grant(own.id, { kind: 'agent', nodeId: 'agent' });
  const granted = await f.agents.granted('agent');
  assert.deepEqual(granted.sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'KEPT', source: 'keychain' }, { name: 'OWN', source: 'keychain' }]);
  assert.deepEqual(await f.agents.granted('other'), []);
  assert.ok(!JSON.stringify(granted).includes('sentinel'));
});
