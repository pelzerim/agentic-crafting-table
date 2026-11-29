import { hiddenXtermGuard } from '../apps/desktop/xterm-render-guard.ts';
import { build } from 'esbuild';
import { mkdir, copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { SUPERVISOR_PROTOCOL } from '../packages/session-runtime/protocol.ts';

await rm('dist', { recursive: true, force: true });
await mkdir('dist/renderer', { recursive: true });
await mkdir('dist/supervisor-node', { recursive: true });
// The supervisor for a machine without the app: plain Node with node-pty installed beside these files. The manifest
// names the protocol, so a client can tell an installed copy that no longer matches.
const appPackage = JSON.parse(await readFile('package.json', 'utf8')), nodePty = appPackage.dependencies['node-pty'];
// node-pty and what it needs at run time, pinned to the lockfile's versions and integrity; the box checks each tarball.
const lock = JSON.parse(await readFile('package-lock.json', 'utf8')).packages;
const pinned = ['node-addon-api', 'node-pty'].map(name => ({ name, version: lock[`node_modules/${name}`].version, integrity: lock[`node_modules/${name}`].integrity }));
// The agent CLIs a box installs, pinned with each app release.
const agentClis = JSON.parse(await readFile('packages/remote-boxes/agent-clis.json', 'utf8'));
await Promise.all([
  build({ entryPoints: ['apps/desktop/main.ts'], outfile: 'dist/main.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron', 'node-pty'], sourcemap: true }),
  build({ entryPoints: ['apps/desktop/preload.ts'], outfile: 'dist/preload.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron'], sourcemap: true }),
  build({ entryPoints: ['packages/session-runtime/probe.ts'], outfile: 'dist/pty-probe.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['node-pty'], sourcemap: true }),
  build({ entryPoints: ['packages/workspace-service/entry.ts'], outfile: 'dist/workspace-service.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['node-pty', '@anthropic-ai/claude-agent-sdk'], sourcemap: true }),
  build({ entryPoints: ['packages/diagnostics/log-entry.ts'], outfile: 'dist/service-log.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/session-runtime/native-process-owner.ts'], outfile: 'dist/native-process-owner.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/session-runtime/entry.ts'], outfile: 'dist/session-supervisor.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['node-pty'], sourcemap: true }),
  build({ entryPoints: ['packages/mcp/entry.ts'], outfile: 'dist/mcp-bridge.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/session-runtime/agent-hook.ts'], outfile: 'dist/agent-hook.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: [{ in: 'apps/desktop/renderer/app.tsx', out: 'app' }], outdir: 'dist/renderer', splitting: true, chunkNames: 'chunks/[name]-[hash]', plugins: [hiddenXtermGuard], bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', sourcemap: true, define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production') } }),
  build({ entryPoints: ['packages/session-runtime/entry.ts'], outfile: 'dist/supervisor-node/session-supervisor.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['node-pty'], sourcemap: true }),
  build({ entryPoints: ['packages/session-runtime/native-process-owner.ts'], outfile: 'dist/supervisor-node/native-process-owner.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/session-runtime/agent-hook.ts'], outfile: 'dist/supervisor-node/agent-hook.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  // The programs a box runs beside its supervisor: the idle check of its timer and the stop-notice watcher.
  build({ entryPoints: ['packages/remote-boxes/box/idle-check.ts'], outfile: 'dist/supervisor-node/box-idle-check.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/remote-boxes/box/interruption-watch.ts'], outfile: 'dist/supervisor-node/box-interruption-watch.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/remote-boxes/box/doctor-main.ts'], outfile: 'dist/supervisor-node/box-doctor.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  build({ entryPoints: ['packages/remote-boxes/box/mcp-pipe.ts'], outfile: 'dist/supervisor-node/box-mcp-pipe.cjs', bundle: true, platform: 'node', format: 'cjs', sourcemap: true }),
  writeFile('dist/supervisor-node/manifest.json', JSON.stringify({ protocol: SUPERVISOR_PROTOCOL, node: appPackage.engines.node, dependencies: { 'node-pty': nodePty }, packages: pinned, agentClis }, null, 2) + '\n'),
  copyFile('apps/desktop/renderer/index.html', 'dist/renderer/index.html'),
  copyFile('apps/desktop/assets/app-icon.png', 'dist/app-icon.png'),
]);
console.log('Built desktop main, isolated preload, and renderer.');
