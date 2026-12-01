import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { applyAtHead } from '../../../../packages/workspace-service/apply-at-head.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ServiceModule } from '../../../../packages/plugin-sdk/host.ts';
import { LocalRpcClient, connectSocket } from '../../../../packages/workspace-service/local-rpc.ts';
import type { SupervisorAddress } from '../../../../packages/session-runtime/client.ts';
import { prepareEndpointDirectory } from '../../../../packages/platform/local-endpoint.ts';
import { sessionPath } from '../../../../packages/platform/shell.ts';
import { accountDefaults } from '../../../../packages/remote-boxes/account-defaults.ts';
import { CliMachines, cliEnvironment, runCliIn } from '../../../../packages/remote-boxes/cli-machines.ts';
import { BoxCloud } from '../../../../packages/remote-boxes/lifecycle.ts';
import { BoxLink, measureRoundTrip } from '../../../../packages/remote-boxes/link.ts';
import { readSupervisorBundle } from '../../../../packages/remote-boxes/install.ts';
import { BOXES_OPERATION } from './plugin.ts';
import { Boxes, OWN_BOX_OPERATIONS, PERSON_ONLY_OPERATIONS, SETUP_AGENT_OPERATIONS } from './boxes.ts';
import { boxSetupAgentService, endSession } from './setup-agent-service.ts';
import type { MachineActivity } from '../../../../packages/session-runtime/protocol.ts';
import { localTransferSources } from './local-transfer.ts';
import { BoxMcpEndpoints } from './mcp-endpoint.ts';
import { liveTestTag } from './live-tag.ts';
import { boxRuntimeFolder, removeBoxRuntimeFolder } from './runtime-folder.ts';
import { screenLines } from '../../../../packages/session-runtime/claude-screens.ts';
import type { SessionSnapshot } from '../../../../packages/session-runtime/protocol.ts';

/** This module's folder: the bundle's in the built service (a CommonJS bundle, where `import.meta` is empty), the source
 * folder when running from source. */
const moduleFolder = () => typeof __dirname === 'string' ? __dirname : import.meta.dirname;
/** The standalone supervisor build beside the bundled service, or in `dist` when running from source. */
function bundleFolder() {
  const beside = join(moduleFolder(), 'supervisor-node');
  return existsSync(beside) ? beside : resolve(moduleFolder(), '../../../../dist/supervisor-node');
}
/** The app's MCP bridge beside the bundled service, or in `dist` when running from source. */
function bridgeFile() {
  const beside = join(moduleFolder(), 'mcp-bridge.cjs');
  return existsSync(beside) ? beside : resolve(moduleFolder(), '../../../../dist/mcp-bridge.cjs');
}
/** The installation's key pair (BOX-LINK-01): ed25519, made once with ssh-keygen, the private half owner-only. */
async function installationKey(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const keyFile = join(folder, 'installation-key');
  if (!existsSync(keyFile)) await new Promise<void>((done, fail) => execFile('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'act-box', '-f', keyFile], error => error ? fail(error) : done()));
  return { keyFile, publicKey: readFileSync(`${keyFile}.pub`, 'utf8').trim() };
}
async function withSupervisor<T>(address: SupervisorAddress, work: (client: LocalRpcClient) => Promise<T>) {
  const client = new LocalRpcClient(await connectSocket(address.socket, AbortSignal.timeout(15_000)), address.token);
  try { return await work(client); } finally { client.close(); }
}

const service: ServiceModule = {
  activate(host) {
    let boxes: Boxes | undefined;
    host.runtimeOperation(BOXES_OPERATION, context => {
      if (!boxes) throw new Error('The workspace is still starting. Try again.');
      // An agent's own box is the one its own item runs on, or sets up: the item is the caller's binding, never an id in its input.
      if ([...OWN_BOX_OPERATIONS, ...SETUP_AGENT_OPERATIONS].includes(String(context.arguments.operation) as never) && context.arguments.agentNodeId !== context.nodeId)
        throw new Error('The box tools act only on the box the calling agent runs on or sets up.');
      return boxes.run(context.arguments);
    }, { requiresNode: false, windowOnly: { operations: PERSON_ONLY_OPERATIONS } });
    host.onWorkspace(workspace => {
      const dataDirectory = host.paths.dataDirectory ?? workspace.directory, runtimeFolder = boxRuntimeFolder(workspace.directory, process.getuid?.() ?? 'user');
      // A box agent's tools are the app's own MCP bridge, started here for the item the person placed on that box.
      const endpoints = new BoxMcpEndpoints({
        log: line => { process.stderr.write(`${new Date().toISOString()} ${line}\n`); },
        authorize: async (boxId, nodeId) => (await workspace.placements?.boxOf(nodeId)) === boxId,
        bridge: async (boxId, nodeId) => {
          // The bridge gets the item's own binding, as a local launch would, a credential the service holds to the box
          // allowlist, and only the environment it needs.
          const state = await workspace.control.read(), node = state.nodes.find(entry => entry.id === nodeId), data = state.resources.find(entry => entry.id === node?.resourceId)?.data;
          if (!workspace.boxCallers) throw new Error('This service gives box agents no tools.');
          const token = workspace.boxCallers.issue(boxId, nodeId);
          const environment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].flatMap(name => process.env[name] ? [[name, process.env[name]!]] : []));
          const child = spawn(process.execPath, [bridgeFile()], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...environment, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
            ACT_DATA_DIR: workspace.directory, ACT_NODE_ID: nodeId, ACT_BOX_CALLER_TOKEN: token,
            ...(typeof data?.workspaceId === 'string' ? { ACT_WORKSPACE_ID: data.workspaceId } : {}), ...(node?.projectId ? { ACT_PROJECT_ID: node.projectId } : {}) } });
          child.once('exit', () => workspace.boxCallers!.revoke(token));
          return child;
        },
      });
      // An app started from the dock has no shell path; the provider's command, its session plugin and ssh's proxy are found on the person's.
      let shellPath: string | undefined;
      const withShellPath = async () => ({ ...process.env, PATH: shellPath ??= await sessionPath() });
      void withShellPath();
      const runWithShellPath = runCliIn(withShellPath);
      boxes = new Boxes({
        // Closing a box's endpoint ends its bridges and the service credentials they held.
        itemExists: async nodeId => (await workspace.control.read()).nodes.some(node => node.id === nodeId),
        turnEndedAt: async nodeId => (await workspace.control.read()).nodes.find(node => node.id === nodeId)?.turnEndedAt,
        sessionHeard: async nodeId => {
          const state = await workspace.control.read();
          return (state.nodes.find(node => node.id === nodeId)?.activity ?? 'unknown') !== 'unknown';
        },
        ...(workspace.terminals ? { sessionLines: async (sessionId: string) => screenLines((await workspace.terminals!.runtime.call<SessionSnapshot>('sessions.read', { sessionId })).chunks.map(chunk => chunk.data).join(''), 20) } : {}),
        log: line => { process.stderr.write(`${new Date().toISOString()} ${line}\n`); },
        mcp: { open: (boxId, path, token) => endpoints.open(boxId, path, token), close: async boxId => { await endpoints.close(boxId); workspace.boxCallers?.revokeBox(boxId); } },
        storage: workspace.storage,
        cloud: configuration => new BoxCloud(new CliMachines({ profile: configuration.profile, region: configuration.region }, runWithShellPath), { test: liveTestTag(process.env), onDemandWhenNoSpot: configuration.onDemandWhenNoSpot }),
        accountDefaults: () => accountDefaults(process.env, runWithShellPath),
        link: (paths, target) => new BoxLink(paths, target, { spawn: (command, args) => spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: cliEnvironment({ ...process.env, PATH: shellPath ?? process.env.PATH }) }) }),
        ...(workspace.terminals ? { supervisors: workspace.terminals } : {}),
        keys: () => installationKey(join(dataDirectory, 'boxes')),
        runtimeDirectory: () => { prepareEndpointDirectory(runtimeFolder); return runtimeFolder; },
        writeKnownHosts: (path, text) => { writeFileSync(path, text, { mode: 0o600 }); },
        bundle: () => readSupervisorBundle(bundleFolder()),
        workspaceHash: createHash('sha256').update(resolve(workspace.directory)).digest('hex').slice(0, 16),
        hello: address => withSupervisor(address, async client => (await client.call<{ protocol: number }>('hello')).protocol),
        liveSessions: address => withSupervisor(address, async client => (await client.call<{ state: string }[]>('sessions.list')).filter(session => session.state === 'running' || session.state === 'starting').length),
        roundTrip: address => withSupervisor(address, client => measureRoundTrip(() => client.call('hello'), 5)),
        transferSources: localTransferSources(homedir()),
        ...(workspace.placements ? { placeAgent: (nodeId: string, boxId: string, setupFor?: string) => workspace.placements!.place(nodeId, boxId, setupFor), ownBox: (nodeId: string) => workspace.placements!.boxOf(nodeId) } : {}),
        ...(workspace.agents?.place && workspace.agents.launchPlaced ? { agents: { place: async request => { await workspace.agents!.place!(request as never); }, launchPlaced: request => workspace.agents!.launchPlaced!(request as never), ...(workspace.agents.resume ? { resume: (nodeId: string) => workspace.agents!.resume!(nodeId) } : {}) } } : {}),
        ...(workspace.terminals ? (() => {
          const goalState = async (sessionId: string) => { const goal = await workspace.terminals!.runtime.call<{ state: string; stopReason?: string } | null>('goals.status', { sessionId }).catch(() => null); return goal ? { state: goal.state, ...(goal.stopReason ? { reason: goal.stopReason } : {}) } : undefined; };
          return { goalState, itemGoal: async (nodeId: string) => {
            const state = await workspace.control.read(), sessionId = state.resources.find(resource => resource.id === state.nodes.find(node => node.id === nodeId)?.resourceId)?.data.sessionId;
            return typeof sessionId === 'string' ? goalState(sessionId) : undefined;
          } };
        })() : {}),
        attention: async (nodeId, note) => {
          await applyAtHead(workspace.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'box' }, commands: [{ type: 'attention.set', id: nodeId, source: 'box', reason: note ? 'input' : null, ...(note ? { note } : {}) }] });
          await workspace.broadcast();
        },
        activity: address => withSupervisor(address, client => client.call<MachineActivity>('machine.activity')),
        ...(workspace.agents && workspace.terminals ? { setup: {
          start: async (request, prompt) => ({ sessionId: (await workspace.agents!.launch(request, { prompt, data: {} }) as SessionSnapshot).session.id }),
          goal: async goal => { await workspace.terminals!.runtime.call('goals.set', goal); },
          end: (sessionId, nodeId) => endSession(workspace as never)(sessionId, nodeId, 'Box set up'),
        } } : {}),
        ...(workspace.agents && workspace.terminals ? { boxSetupAgent: boxSetupAgentService(workspace as never, dataDirectory) } : {}),
      });
      return { start: () => { boxes?.start(); }, close: async () => { await boxes?.close(); await endpoints.closeAll(); removeBoxRuntimeFolder(runtimeFolder); } };
    });
  },
};
export default service;
