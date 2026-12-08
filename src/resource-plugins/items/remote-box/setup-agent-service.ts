import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { screenLines } from '../../../../packages/session-runtime/claude-screens.ts';
import type { WorkspaceServices } from '../../../../packages/plugin-sdk/host.ts';
import { applyAtHead } from '../../../../packages/workspace-service/apply-at-head.ts';
import { promptAgent } from '../../../../packages/workspace-service/agent-prompt.ts';
import type { SessionSnapshot } from '../../../../packages/session-runtime/protocol.ts';
import type { WorkspaceCommand } from '../../../../packages/core/control.ts';
import { BOX_SETUP_AGENT_LABEL } from './boxes.ts';
import type { BoxDependencies } from './boxes.ts';

type Workspace = Pick<WorkspaceServices, 'control' | 'broadcast'> & { agents: NonNullable<WorkspaceServices['agents']>; terminals: Pick<NonNullable<WorkspaceServices['terminals']>, 'runtime'> };

/** Stops a session and leaves its item idle with the summary, without Needs me. */
export function endSession(workspace: Pick<Workspace, 'control' | 'broadcast' | 'terminals'>) {
  return async (sessionId: string, nodeId: string, summary: string) => {
    await workspace.terminals.runtime.call('sessions.stop', { sessionId });
    await applyAtHead(workspace.control, { commandId: randomUUID(), actor: { kind: 'system', id: 'box' }, commands: [
      { type: 'node.update', id: nodeId, activity: 'idle', attention: 'none', summary },
      { type: 'attention.set', id: nodeId, source: 'completion', reason: null },
    ] });
    await workspace.broadcast();
  };
}

/**
 * The box setup agent's side in the service (BOX-SETUP-AGENT-02, -08): it runs here, off the map, without permission prompts,
 * never resumed at startup, holding the box profile's variables and only its own tools; its goal's status file is private
 * under the data folder and goes with its item.
 */
export function boxSetupAgentService(workspace: Workspace, dataDirectory: string): NonNullable<BoxDependencies['boxSetupAgent']> {
  const statusFile = (boxId: string) => join(dataDirectory, 'boxes', `setup-${boxId}.status`);
  // Its own empty folder per box: it needs no repository, and stays away from the person's code.
  const folder = (boxId: string) => join(realpathSync(dataDirectory), 'boxes', `setup-${boxId}`);
  const home = (path: string) => { const own = homedir(); return path === own || path.startsWith(`${own}/`) ? [`~${path.slice(own.length)}`] : []; };
  const nodeOf = async (nodeId: string) => (await workspace.control.read()).nodes.find(node => node.id === nodeId);
  const projectOf = async (nodeId: string | undefined) => { const projectId = nodeId ? (await nodeOf(nodeId))?.projectId : undefined; return projectId ? { projectId } : {}; };
  const apply = async (actor: 'system' | 'user', commands: WorkspaceCommand[]) => {
    await applyAtHead(workspace.control, { commandId: randomUUID(), actor: { kind: actor, id: 'box' }, commands });
    await workspace.broadcast();
  };
  return {
    // It joins the project of the agent it sets the box up for, so Show places it beside that agent (MAP-14).
    start: async (request, launch) => {
      rmSync(folder(launch.boxId), { recursive: true, force: true });
      mkdirSync(folder(launch.boxId), { recursive: true, mode: 0o700 });
      return { sessionId: (await workspace.agents.launch({ ...request, ...await projectOf(request.placedBy), pluginId: 'agent.session', hidden: { label: BOX_SETUP_AGENT_LABEL, ...(request.placedBy ? { for: request.placedBy } : {}) },
      data: { provider: 'claude', cwd: folder(launch.boxId) } }, { prompt: launch.prompt, data: { resumeAtStartup: false }, withoutPermissionPrompts: true, environment: launch.environment, tools: launch.tools }) as SessionSnapshot).session.id };
    },
    folders: boxId => [...new Set([folder(boxId), join(dataDirectory, 'boxes', `setup-${boxId}`)].flatMap(path => [path, ...home(path)]))],
    screen: async sessionId => screenLines((await workspace.terminals.runtime.call<SessionSnapshot>('sessions.read', { sessionId })).chunks.map(chunk => chunk.data).join(''), 40, false),
    input: async (sessionId, data) => { await workspace.terminals.runtime.call('sessions.input', { sessionId, data }); },
    goal: async goal => { await workspace.terminals.runtime.call('goals.set', goal); },
    message: (sessionId, text) => promptAgent(workspace.terminals as never, sessionId, 'From the app: the box failed again.', text),
    end: endSession(workspace),
    remove: async (nodeId, sessionId, boxId) => {
      await workspace.terminals.runtime.call('sessions.stop', { sessionId }).catch(() => {});
      rmSync(statusFile(boxId), { force: true });
      rmSync(folder(boxId), { recursive: true, force: true });
      if (await nodeOf(nodeId)) await apply('system', [{ type: 'node.archive', id: nodeId }, { type: 'node.delete', id: nodeId }]);
      else await workspace.broadcast();
    },
    show: (nodeId, near) => apply('user', [{ type: 'node.show', id: nodeId, ...(near ? { near: [near] } : {}) }]),
    hide: nodeId => apply('user', [{ type: 'node.hide', id: nodeId }]),
    hidden: async nodeId => { const node = await nodeOf(nodeId); return node ? Boolean(node.hiddenAt) : undefined; },
    lastLine: async nodeId => (await nodeOf(nodeId))?.lastLine,
    writeStatus: (boxId, text) => {
      mkdirSync(join(dataDirectory, 'boxes'), { recursive: true, mode: 0o700 });
      writeFileSync(statusFile(boxId), text, { mode: 0o600 });
      return statusFile(boxId);
    },
  };
}
