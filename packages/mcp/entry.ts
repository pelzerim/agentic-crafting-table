import { dirname, isAbsolute, join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WorkspaceConnection } from '../workspace-service/connection.ts';
import { createServiceMcpServer } from './service-server.ts';
import { loadBuilds } from '../workspace-service/plugin-loader.ts';
import type { PluginBuild } from '../workspace-service/plugin-loader.ts';
import { useInstalledPackages } from '../../src/resource-plugins/builtins.ts';
import { workspacePaths } from '../workspace-service/paths.ts';
import { BOX_CALLER_TOOLS } from '../core/box-callers.ts';
import { BoxServiceConnection, connectBoxService } from './box-connection.ts';

/** A box agent's bridge (BOX-MCP-04) speaks to the running service with the credential the service gave it for that box
 * and item, never the person's, and registers only the tools a box caller may use. */
function boxConnection(directory: string, token: string) {
  return new BoxServiceConnection(() => connectBoxService(workspacePaths(directory).socket, token), line => { process.stderr.write(`${line}\n`); });
}

async function main() {
  const directory = process.env.ACT_DATA_DIR;
  if (!directory || !isAbsolute(directory)) throw new Error('ACT_DATA_DIR must name the app workspace directory');
  const boxToken = process.env.ACT_BOX_CALLER_TOKEN;
  const connection = boxToken ? boxConnection(directory, boxToken)
    : new WorkspaceConnection(directory, process.execPath, join(dirname(process.argv[1]), 'workspace-service.cjs'), Boolean(process.versions.electron), { subscribe: false });
  if (connection instanceof WorkspaceConnection) await connection.connect();
  // The tools, guide and agent policies of installed packages come from the same verified builds the service runs.
  const { plugins } = await connection.call<{ plugins: PluginBuild[] }>('plugins.loaded');
  useInstalledPackages((await loadBuilds(plugins, { service: false })).loaded);
  // A launch that names its tools (`ACT_TOOLS`) gets only those; a box caller only the box allowlist.
  const named = process.env.ACT_TOOLS?.split(',').filter(Boolean);
  const server = createServiceMcpServer(connection, { projectId: process.env.ACT_PROJECT_ID, agentNodeId: process.env.ACT_NODE_ID, workspaceId: process.env.ACT_WORKSPACE_ID },
    boxToken ? { tools: BOX_CALLER_TOOLS.allowed } : { ...(named ? { tools: named } : {}), subagentTools: process.env.ACT_AGENT_PROVIDER === 'claude' });
  const close = () => { connection.close(); void server.close(); };
  process.stdin.once('end', close); process.once('SIGTERM', close); process.once('SIGINT', close);
  await server.connect(new StdioServerTransport());
}
main().catch(error => { console.error((error as Error).message); process.exitCode = 1; });
