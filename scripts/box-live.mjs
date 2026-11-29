#!/usr/bin/env node
/**
 * The supervised live run of remote boxes against a real cloud account. Never run by tests or CI.
 *
 *   ACT_BOX_LIVE=1 node scripts/box-live.mjs <command> --profile <aws profile> --region <region> --state <folder> [options]
 *
 * Commands, in the order of a full pass:
 *   preflight                               identity, default network, instance profile, image id (read-only); printed
 *                                           only, never written to the state folder or a log
 *   create [--spot|--on-demand] [--size medium] [--disk 150] --instance-profile <name>
 *   status
 *   connect [--tools]                       link, hello, protocol check, round trip over 50 pings; with --tools also the
 *                                           agents' tools as the app opens them (endpoint, forward, token) and whether a
 *                                           connection on the box reaches the endpoint, naming the sub-step that failed
 *   shell-session                           /bin/sh -c 'echo ok' on the box supervisor through the session coordinator
 *   idle-set <minutes>
 *   stop | start
 *   resize <small|medium|large|xlarge>
 *   grow <GB>
 *   move-disk                               moves the disk to a new machine of the next type
 *   doctor                                  runs act-box doctor on the box and prints its lines
 *   secret-provide                          a throwaway value to a stand-in session on the box: checks the box file is
 *                                           0600 and holds it, a rotation arrives without a relaunch, a withdrawal
 *                                           removes it; the value is generated here and never printed
 *   agent-session                           a stand-in agent launched with launch files and the box hook command:
 *                                           the files arrive and its hook is journaled by the box supervisor
 *   setup --project <folder> [--setup-command "<argv>"]   copies what goes to a box (the repository and the git
 *                                           identity; no skills or instructions in a live run) and starts Claude on the
 *                                           box as the setup agent with the doctor as its goal (uses the box's own
 *                                           sign-in: a real model run)
 *   terminate <box id>                      only a box of this state folder whose resources all carry act:test=1
 *   sweep [--terminate]                     machines, disks, spot requests and security groups tagged act:test=1;
 *                                           with --terminate removes exactly those and lists what is left
 *
 * ACT_BOX_LIVE_KEEP_ON_FAILURE=1 skips the cleanup of a failed run so its box can be inspected. The box then stays (a failed
 * create's machine is stopped, its disk and request kept) and costs money until it is removed with sweep --terminate.
 *
 * Everything it makes is tagged act:test=1. It uses the state folder for its records, key and sockets, never the app's
 * data folder, prints each command it runs (arguments only, no secrets) and exits non-zero on any failure.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CliMachines } from '../packages/remote-boxes/cli-machines.ts';
import { BoxCloud } from '../packages/remote-boxes/lifecycle.ts';
import { LIVE_SECRET_NAME, listTestResources, removeTestResources, requireTestOnly, secretsFileScript, secretsFileState, somethingLeft, toolsReach, toolsReachScript, valueAbsenceScript } from '../packages/remote-boxes/live-run.ts';
import { BoxLink, measureRoundTrip } from '../packages/remote-boxes/link.ts';
import { readSupervisorBundle } from '../packages/remote-boxes/install.ts';
import { BOX_SIZES } from '../packages/remote-boxes/sizes.ts';
import { LocalRpcClient, connectSocket } from '../packages/workspace-service/local-rpc.ts';
import { SqliteStore } from '../packages/workspace-service/sqlite-store.ts';
import { WorkspaceControl } from '../packages/core/control.ts';
import { SessionCoordinator } from '../packages/workspace-service/sessions.ts';
import { prepareEndpointDirectory } from '../packages/platform/local-endpoint.ts';
import { Boxes } from '../src/resource-plugins/items/remote-box/boxes.ts';
import { BoxPlacements } from '../packages/workspace-service/box-placements.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { prepareClaude } from '../packages/session-runtime/claude.ts';
import { BOX_AGENT_EXECUTABLES, BOX_DIRECTORY } from '../packages/remote-boxes/install.ts';
import { BOX_MCP_SOCKET, BOX_SUPERVISOR_DIRECTORY } from '../packages/remote-boxes/link.ts';
import { BoxMcpEndpoints } from '../src/resource-plugins/items/remote-box/mcp-endpoint.ts';

/** Before anything is opened a refusal exits at once; after that a failure is thrown, so the run cleans up first. */
let opened = false;
const fail = message => { if (!opened) { console.error(`box-live: ${message}`); process.exit(1); } throw new Error(message); };
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  profile: { type: 'string' }, region: { type: 'string' }, state: { type: 'string' }, 'instance-profile': { type: 'string' },
  spot: { type: 'boolean' }, 'on-demand': { type: 'boolean' }, size: { type: 'string' }, disk: { type: 'string' }, terminate: { type: 'boolean' },
  project: { type: 'string' }, tools: { type: 'boolean' }, 'setup-command': { type: 'string' },
} });
const [command, argument] = positionals;
if (process.env.ACT_BOX_LIVE !== '1') fail('refusing to run without ACT_BOX_LIVE=1: this makes real machines in a real account.');
if (!values.profile || !values.region) fail('--profile and --region are required.');
if (!values.state) fail('--state <folder> is required: a folder of its own for this run.');
const stateFolder = resolve(values.state);
mkdirSync(stateFolder, { recursive: true, mode: 0o700 });
const appData = [join(homedir(), 'Library', 'Application Support', 'agent-crafting-table'), join(homedir(), '.config', 'agent-crafting-table')];
if (appData.some(folder => existsSync(folder) && realpathSync(stateFolder).startsWith(realpathSync(folder)))) fail('the state folder is inside the app\'s data folder; use a folder of its own.');

const machinesFor = configuration => { const machines = new CliMachines(configuration); machines.onCall = call => { console.log(`$ ${call.argv.join(' ')}`); }; return machines; };
const cloudFor = configuration => new BoxCloud(machinesFor(configuration), { test: true });
const cloud = cloudFor({ profile: values.profile, region: values.region });
const store = new SqliteStore(join(stateFolder, 'workspace.sqlite')), control = new WorkspaceControl(store);
const runtimeFolder = `/tmp/act-box-live-${process.getuid?.() ?? 'user'}`;
let coordinator;
const withSupervisor = async (address, work) => { const client = new LocalRpcClient(await connectSocket(address.socket, AbortSignal.timeout(15_000)), address.token); try { return await work(client); } finally { client.close(); } };
const lastAddress = {};
const livePlacements = new BoxPlacements(store.pluginStorage('host.box-placements'));
const startCoordinator = () => { coordinator ??= Object.assign(new SessionCoordinator(store, control, { directory: join(stateFolder, 'local-supervisor-unused'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false }, async () => {}), { boxSecrets: livePlacements }); return coordinator; };
const git = (folder, args) => new Promise(done => execFile('git', folder ? ['-C', folder, ...args] : args, { timeout: 10_000 }, (error, stdout) => done(error ? undefined : stdout.split('\n')[0].trim() || undefined)));
// With --tools the run opens the agents' tool endpoint as the app does; it answers no one, which is enough to reach it.
const toolEndpoints = values.tools ? new BoxMcpEndpoints({ authorize: async () => false, bridge: () => { throw new Error('no bridge in a live run'); } }) : undefined;
const boxes = new Boxes({
  storage: store.pluginStorage('box'),
  ...(toolEndpoints ? { mcp: toolEndpoints, log: line => console.error(`box-live: ${line}`) } : {}),
  cloud: cloudFor,
  link: (paths, target) => new BoxLink(paths, target),
  supervisors: { addSupervisor: (id, address) => { lastAddress[id] = address; coordinator?.addSupervisor(id, address); }, removeSupervisor: id => { delete lastAddress[id]; coordinator?.removeSupervisor(id); } },
  keys: async () => {
    const folder = join(stateFolder, 'boxes'), keyFile = join(folder, 'installation-key');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (!existsSync(keyFile)) await new Promise((done, failed) => execFile('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'act-box-live', '-f', keyFile], error => error ? failed(error) : done()));
    return { keyFile, publicKey: readFileSync(`${keyFile}.pub`, 'utf8').trim() };
  },
  runtimeDirectory: () => { prepareEndpointDirectory(runtimeFolder); return runtimeFolder; },
  writeKnownHosts: (path, text) => writeFileSync(path, text, { mode: 0o600 }),
  bundle: () => readSupervisorBundle(resolve('dist/supervisor-node')),
  workspaceHash: createHash('sha256').update(stateFolder).digest('hex').slice(0, 16),
  hello: address => withSupervisor(address, async client => (await client.call('hello')).protocol),
  liveSessions: address => withSupervisor(address, async client => (await client.call('sessions.list')).filter(session => session.state === 'running' || session.state === 'starting').length),
  roundTrip: address => withSupervisor(address, client => measureRoundTrip(() => client.call('hello'), 5)),
  // A live run reads no skills or standing instructions: nothing personal is copied to a test box.
  transferSources: { git, skills: () => [], instructions: () => undefined, read: () => Buffer.alloc(0) },
  placeAgent: async (nodeId, boxId, setupFor) => { livePlacements.place(await control.read(), nodeId, boxId, setupFor); },
  setup: {
    start: async (request, prompt) => {
      const plan = prepareClaude({ request, state: await control.read(), directory: join(stateFolder, 'agents'), runtime: { directory: join(stateFolder, 'local-supervisor-unused'), executable: process.execPath, entrypoint: 'unused', electronRuntime: false },
        capability: BOX_AGENT_EXECUTABLES.claude, hosted: { prompt, data: {} } });
      return { sessionId: (await startCoordinator().launchPrepared(plan)).session.id };
    },
    goal: async goal => { await startCoordinator().runtime.call('goals.set', goal); },
  },
});
const print = value => console.log(JSON.stringify(value, null, 2));
const only = () => {
  const live = boxes.list().filter(box => box.state !== 'gone');
  if (live.length !== 1) fail(`expected one box in the state folder, found ${live.length}.`);
  return live[0];
};
/** Runs a box operation and waits for it; a recorded error fails the run. */
const operate = async ({ onCreated, ...input }) => {
  const started = await boxes.run(input);
  onCreated?.(started.id);
  await boxes.settled();
  const box = boxes.get(input.boxId ?? started.id);
  print({ id: box.id, state: box.state, error: box.error, placement: box.placement, size: box.size, diskGb: box.diskGb, market: box.market, installLines: box.installLines?.slice(-5), roundTrip: box.roundTrip });
  if (box.error) fail(box.error);
  return box;
};
const connected = async () => { const box = only(); return box.state === 'connected' && lastAddress[box.id] ? box : operate({ operation: 'connect', boxId: box.id }); };

opened = true;
/** Boxes this run created; a failed or interrupted run terminates them, as far as their resources carry the test tag. */
const created = [];
const interrupted = new Promise((_, reject) => { for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => reject(new Error(`stopped by ${signal}`))); });
interrupted.catch(() => {});
const main = async () => {
  await boxes.run({ operation: 'configure', profile: values.profile, region: values.region, ...(values['instance-profile'] ? { instanceProfile: values['instance-profile'] } : {}) });
  switch (command) {
    case 'preflight': {
      const machines = machinesFor({ profile: values.profile, region: values.region });
      await machines.sessionPluginReady();
      print({ identity: await machines.identity(), defaultSubnets: await machines.defaultSubnets(), imageId: await machines.imageId(),
        ...(values['instance-profile'] ? { instanceProfile: values['instance-profile'], instanceProfileExists: await machines.instanceProfileExists(values['instance-profile']) } : {}) });
      break;
    }
    case 'create': {
      if (!values['instance-profile']) fail('--instance-profile is required to create a box.');
      if (values.size && !BOX_SIZES[values.size]) fail(`--size is one of ${Object.keys(BOX_SIZES).join(', ')}.`);
      await operate({ operation: 'create', itemId: 'live-test', onCreated: id => created.push(id), ...(values.size ? { size: values.size } : {}), ...(values.disk ? { diskGb: Number(values.disk) } : {}),
        ...(values['on-demand'] ? { market: 'on-demand' } : values.spot ? { market: 'spot' } : {}) });
      break;
    }
    case 'status': {
      // The status operation compares each record with the account first, so a box that stopped itself reads stopped.
      for (const listed of boxes.list()) {
        const box = listed.state === 'gone' ? listed : await boxes.run({ operation: 'status', boxId: listed.id });
        print({ record: { id: box.id, state: box.state, error: box.error, placement: box.placement, roundTrip: box.roundTrip }, account: box.state === 'gone' ? undefined : await cloud.find(box.id) });
      }
      break;
    }
    case 'connect': {
      const box = await connected(), address = lastAddress[box.id];
      const hello = await withSupervisor(address, client => client.call('hello'));
      const bundle = readSupervisorBundle(resolve('dist/supervisor-node'));
      print({ hello, protocolMatches: hello.protocol === bundle.protocol, roundTripMs: await withSupervisor(address, client => measureRoundTrip(() => client.call('hello'), 50)) });
      if (hello.protocol !== bundle.protocol) fail('protocol mismatch');
      if (values.tools) {
        const tools = boxes.get(box.id).tools;
        if (tools) print({ tools: `failed at ${tools.step}`, error: tools.error });
        else {
          const reach = toolsReach(await boxes.command(box.id, toolsReachScript(BOX_MCP_SOCKET)));
          print({ tools: 'endpoint, forward and token ok', boxSocket: reach.socket, reachesTheApp: reach.reached });
          if (!reach.reached) fail('the forwarded tools socket does not reach the app\'s endpoint');
        }
      }
      break;
    }
    case 'shell-session': {
      startCoordinator();
      const box = await connected();
      if (!coordinator.runtime.supervisorIds().includes(box.id)) coordinator.addSupervisor(box.id, lastAddress[box.id]);
      const id = `live-${Date.now()}`;
      await coordinator.launchPrepared({ requestId: id, nodeId: `node-${id}`, action: 'terminal.create', supervisorId: box.id,
        launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'box-live', executable: '/bin/sh', args: ['-c', 'echo ok'], cwd: '/home/ubuntu', cols: 80, rows: 24 },
        commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'terminal.session', title: id, position: { x: 0, y: 0 }, data: { sessionId: id, workspaceId: 'box-live', shell: '/bin/sh', cwd: '/home/ubuntu' } }] });
      const deadline = Date.now() + 30_000;
      let read;
      do { read = await coordinator.runtime.call('sessions.read', { sessionId: id }); if (read.session.state === 'exited') break; await new Promise(done => setTimeout(done, 200)); } while (Date.now() < deadline);
      const output = read.chunks.map(chunk => chunk.data).join('');
      print({ sessionId: id, state: read.session.state, exitCode: read.session.exitCode, output });
      if (!/ok/.test(output)) fail('the session did not print ok');
      break;
    }
    case 'doctor': {
      only();
      const box = await connected();
      const answer = await boxes.command(box.id, `/usr/local/bin/act-box doctor; echo "exit $?"\n`);
      console.log(answer);
      if (!/^exit 0$/m.test(answer)) console.log('box-live: the doctor reported a failing fact (expected on a box not yet set up).');
      break;
    }
    case 'secret-provide': {
      only();
      startCoordinator();
      const box = await connected();
      if (!coordinator.runtime.supervisorIds().includes(box.id)) coordinator.addSupervisor(box.id, lastAddress[box.id]);
      // A throwaway value, made here and never printed; the box is asked only whether its file holds it.
      const first = randomBytes(18).toString('hex'), second = randomBytes(18).toString('hex'), named = value => ({ environment: { [LIVE_SECRET_NAME]: value }, resolved: [LIVE_SECRET_NAME], missing: [] });
      let current = named(first);
      coordinator.secrets = { resolve: async () => current, launched: async () => {} };
      coordinator.boxSecrets = livePlacements;
      const id = `live-secret-${Date.now()}`;
      livePlacements.place(await control.read(), `node-${id}`, box.id);
      await coordinator.launchPrepared({ requestId: id, nodeId: `node-${id}`, action: 'agent.create', supervisorId: box.id,
        launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'box-live', executable: '/bin/sh', args: ['-c', 'sleep 60'], cwd: '/home/ubuntu', cols: 80, rows: 24 },
        commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'agent.session', title: id, position: { x: 0, y: 0 }, data: { provider: 'claude', sessionId: id, runsOn: box.id, cwd: '/home/ubuntu' } }] });
      // The box answers each field on its own: the file's mode or "no file", the folder's mode, and a hash of the value held.
      const hash = value => createHash('sha256').update(value).digest('hex');
      const read = async () => secretsFileState(await boxes.command(box.id, secretsFileScript(BOX_SUPERVISOR_DIRECTORY)));
      const before = (await coordinator.runtime.call('sessions.read', { sessionId: id })).session;
      const atLaunch = await read();
      if (atLaunch.file === 'no file') fail('the box supervisor has no secrets file after the launch: the set did not arrive; see the line above for the supervisor\'s reason.');
      current = named(second);
      await coordinator.resendSecrets(box.id);
      const rotated = await read();
      const after = (await coordinator.runtime.call('sessions.read', { sessionId: id })).session;
      current = { environment: {}, resolved: [], missing: [] };
      await coordinator.resendSecrets(box.id);
      const withdrawn = await read();
      const fileMode = atLaunch.file, folderMode = atLaunch.folder;
      const firstCount = atLaunch.sha256 === hash(first) ? '1' : '0', rotatedCount = rotated.sha256 === hash(second) ? '1' : '0', oldCount = rotated.sha256 === hash(first) ? '1' : '0', withdrawnCount = withdrawn.sha256 ? '1' : '0';
      // Neither value is anywhere else on the box: the supervisor's log, its journal, the launch folders. Counts only.
      const absent = [];
      for (const value of [first, second]) absent.push(await boxes.command(box.id, valueAbsenceScript(value, { boxDirectory: BOX_DIRECTORY, units: ['act-supervisor', 'act-interruption', 'act-idle'] })));
      await coordinator.runtime.call('sessions.stop', { sessionId: id });
      const elsewhere = absent.map(answer => answer.trim().replace(/\n/g, ', '));
      const result = { fileMode, folderMode, heldAtLaunch: firstCount === '1', rotatedArrived: rotatedCount === '1' && oldCount === '0', samePid: before.pid === after.pid && after.state === 'running', withdrawnRemoved: withdrawnCount === '0', elsewhere };
      print(result);
      if (fileMode !== '600' || folderMode !== '700' || !result.heldAtLaunch || !result.rotatedArrived || !result.samePid || !result.withdrawnRemoved || elsewhere.some(line => line !== 'files 0, log 0')) fail('the secret did not behave as SECRET-05 says; see above.');
      break;
    }
    case 'agent-session': {
      only();
      startCoordinator();
      const box = await connected();
      if (!coordinator.runtime.supervisorIds().includes(box.id)) coordinator.addSupervisor(box.id, lastAddress[box.id]);
      const id = randomUUID(), native = randomUUID(), folder = `${BOX_SUPERVISOR_DIRECTORY}/agent-launches/${id}`;
      const hook = `/usr/local/bin/node ${BOX_DIRECTORY}/bundle/agent-hook.cjs --supervisor ${BOX_SUPERVISOR_DIRECTORY} node-${id} ${id} ${native}`;
      const script = `test -f ${folder}/plugin/hooks/hooks.json && echo files-ok; echo '{"hook_event_name":"SessionStart","session_id":"${native}","source":"startup"}' | ${hook} && echo hook-sent`;
      await coordinator.launchPrepared({ requestId: id, nodeId: `node-${id}`, action: 'terminal.create', supervisorId: box.id,
        launch: { sessionId: id, requestId: id, nodeId: `node-${id}`, workspaceId: 'box-live', executable: '/bin/sh', args: ['-c', script], cwd: '/home/ubuntu', cols: 80, rows: 24, withoutPermissionPrompts: true, files: { 'plugin/hooks/hooks.json': '{"hooks":{}}' } },
        commands: [{ type: 'item.add', id: `node-${id}`, resourceId: `resource-${id}`, pluginId: 'terminal.session', title: id, position: { x: 0, y: 0 }, data: { sessionId: id, workspaceId: 'box-live', shell: '/bin/sh', cwd: '/home/ubuntu' } }] });
      const deadline = Date.now() + 30_000;
      let read;
      do { read = await coordinator.runtime.call('sessions.read', { sessionId: id }); if (read.session.state === 'exited') break; await new Promise(done => setTimeout(done, 200)); } while (Date.now() < deadline);
      const output = read.chunks.map(chunk => chunk.data).join('');
      const journaled = await withSupervisor(lastAddress[box.id], client => client.call('hooks.read', {}));
      const seen = journaled.events.some(entry => entry.event.processSessionId === id && entry.event.event === 'SessionStart');
      print({ sessionId: id, state: read.session.state, filesArrived: /files-ok/.test(output), hookSent: /hook-sent/.test(output), hookJournaled: seen });
      if (!/files-ok/.test(output) || !seen) fail('the launch files or the hook did not arrive on the box supervisor');
      break;
    }
    case 'setup': {
      const box = only();
      if (!values.project) fail('--project <folder> is required.');
      const projectSetup = values['setup-command'] ? values['setup-command'].split(' ').filter(Boolean) : undefined;
      startCoordinator();
      const linked = await connected();
      if (!coordinator.runtime.supervisorIds().includes(linked.id)) coordinator.addSupervisor(linked.id, lastAddress[linked.id]);
      await operate({ operation: 'setup', boxId: box.id, projectFolder: resolve(values.project), ...(projectSetup ? { projectSetup } : {}) });
      print({ setup: boxes.get(box.id).setup, goal: await coordinator.runtime.call('goals.status', { sessionId: boxes.get(box.id).setup.sessionId }) });
      break;
    }
    case 'idle-set': { const box = await connected(); await operate({ operation: 'idle', boxId: box.id, minutes: Number(argument) }); break; }
    case 'stop': await operate({ operation: 'stop', boxId: only().id }); break;
    case 'start': await operate({ operation: 'start', boxId: only().id }); break;
    case 'resize': await operate({ operation: 'resize', boxId: only().id, size: argument }); break;
    case 'grow': await connected(); await operate({ operation: 'grow', boxId: only().id, diskGb: Number(argument) }); break;
    case 'move-disk': await operate({ operation: 'move', boxId: only().id }); break;
    case 'terminate': {
      if (!argument) fail('terminate <box id>');
      // Only a box this run's state folder made, and only while everything of it carries the test tag.
      if (!boxes.get(argument)) fail(`${argument} is not one of this run's boxes (not in the state folder).`);
      requireTestOnly((await cloud.inventory()).find(box => box.boxId === argument), argument);
      await operate({ operation: 'terminate', boxId: argument });
      break;
    }
    case 'sweep': {
      print(await listTestResources(cloud.machines));
      if (values.terminate) {
        const left = await removeTestResources(cloud.machines, { log: line => console.error(line) });
        print(left);
        if (somethingLeft(left)) fail('something tagged act:test=1 is left; see above.');
      }
      break;
    }
    default: fail(`unknown command ${command ?? '(none)'}; see the header of this script.`);
  }
};
/** After a failure: removes what this run created, then says what carrying the test tag is left and how to remove it. */
async function cleanUp() {
  for (const boxId of created) {
    try { requireTestOnly((await cloud.inventory()).find(box => box.boxId === boxId), boxId); console.error(`box-live: terminating box ${boxId}, which this run created`); await cloud.terminate(boxId); }
    catch (error) { console.error(`box-live: box ${boxId} was not removed: ${error.message}`); }
  }
  try {
    const left = await listTestResources(cloud.machines);
    console.error(`box-live: ${somethingLeft(left) ? 'left, tagged act:test=1:' : 'nothing tagged act:test=1 is left.'}`);
    if (somethingLeft(left)) console.error(JSON.stringify(left, null, 2));
  } catch (error) { console.error(`box-live: what is left could not be listed (${error.message}); check by hand.`); }
  console.error(`box-live: to remove everything tagged act:test=1 run: ACT_BOX_LIVE=1 node scripts/box-live.mjs sweep --terminate --profile ${values.profile} --region ${values.region} --state ${stateFolder}`);
}
let failed = false;
try { await Promise.race([main(), interrupted]); }
catch (error) {
  failed = true;
  console.error(`box-live: ${error.stack ?? error.message}`);
}
await boxes.close(); await coordinator?.close();
if (failed && process.env.ACT_BOX_LIVE_KEEP_ON_FAILURE === '1') console.error(`box-live: kept for inspection (ACT_BOX_LIVE_KEEP_ON_FAILURE=1); a failed create's machine is stopped, everything else stays. Remove it with: ACT_BOX_LIVE=1 node scripts/box-live.mjs sweep --terminate --profile ${values.profile} --region ${values.region} --state ${stateFolder}`);
else if (failed) await cleanUp();
store.close();
process.exit(failed ? 1 : 0);
