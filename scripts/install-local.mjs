import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { installBundle, recoverBundle } from '../packages/desktop-update/install.ts';
import { localInstallTarget } from '../packages/core/bundle-layout.ts';
import { bundleInfo, executableIn, installedBundle, isRunningFrom, registerDesktopEntry, stagedBundle } from './local-bundle.mjs';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--recover-only' && arg !== '--applications')) throw new Error('Usage: npm run install:local [-- [--applications] [--recover-only]]');
const target = localInstallTarget(process.platform, process.arch, args.includes('--applications'));
if ('refusal' in target) { console.error(target.refusal); process.exit(1); }
const source = stagedBundle, destination = resolve(target.destination), installerDirectory = resolve(target.installerDirectory);
const assertStopped = async () => {
  // An app opened during an update says so and closes by itself within seconds; wait for it, and for one still quitting.
  const deadline = Date.now() + 15_000;
  while (isRunningFrom([...new Set([source, installedBundle, destination])])) {
    if (Date.now() > deadline) throw new Error('Quit Agentic Crafting Table before installing. The app or its background services are still running; no files were replaced.');
    await sleep(500);
  }
};
if (args.includes('--recover-only')) {
  const result = await recoverBundle(destination, assertStopped, { installerDirectory });
  console.log(`Installer recovery: ${result.recovery ?? 'nothing pending'}\nWorkspace data was not changed.`);
} else {
  const result = await installBundle(source, destination, assertStopped, {
    installerDirectory,
    async verify(staged, installed) {
      // Recovery runs first: an interrupted swap can temporarily omit the bundle info.
      const identifier = bundleInfo(staged).identifier;
      if (identifier !== 'dev.agentcraftingtable.desktop' || (installed && bundleInfo(installed).identifier !== identifier)) throw new Error('App bundle identity does not match');
      // Hold the installer lease while verifying this exact staged bundle.
      execFileSync(process.execPath, ['scripts/smoke-packaged.mjs'], { stdio: 'inherit', env: { ...process.env, ACT_PACKAGED_EXECUTABLE: executableIn(staged) } });
    },
  });
  if (process.platform === 'linux') console.log(`Desktop entry: ${registerDesktopEntry(result.destination)}`);
  console.log(`${result.unchanged ? 'Already up to date: ' : 'Installed '}${result.destination}\n${result.unchanged ? 'No new app copy or backup was created.' : `Previous contents: ${result.backup ?? '(first installation)'}`}\nRecovery: ${result.recovery ?? 'not needed'}\nWorkspace data was not changed.`);
}
