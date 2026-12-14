import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { markUpdateRunning } from '../packages/desktop-update/running.ts';
import { afterUpdate, backupFolderName, backupStillStopping, backupsToRemove, failureReason } from './update-restart-check.mjs';
import { bundleInfo, installedBundle, isRunningFrom, openBundle, stagedBundle } from './local-bundle.mjs';

// Sent first: the app quits only once the helper is running.
process.send?.('ready'); process.disconnect?.();

/** Update and restart (UPDATE-01): started by the app after it quit. Waits for it to exit, runs `npm run update`, then reopens it.
 * With `--backup <folder> --profile <app data>` it first saves and verifies a workspace backup there, keeping the newest three, and does not update if that fails.
 * A failure is written to `--failure` for Settings to show; `--dry-run` only prints the plan. */
const { values } = parseArgs({ options: { failure: { type: 'string' }, tag: { type: 'string' }, backup: { type: 'string' }, profile: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } } });
if (!values.failure || Boolean(values.backup) !== Boolean(values.profile)) throw new Error('Usage: node scripts/update-restart.mjs --failure <file> [--tag vX.Y.Z] [--backup <folder> --profile <app data>] [--dry-run]');
const KEEP_BACKUPS = 3;
const app = installedBundle, installed = [stagedBundle, app];
const running = () => isRunningFrom(installed);
const version = () => { try { return bundleInfo(app).version; } catch { return undefined; } };
const tagsAtHead = () => execFileSync('git', ['tag', '--points-at', 'HEAD'], { encoding: 'utf8' }).split('\n');
const plan = [`wait until nothing runs from ${installed.join(' or ')} (every 500 ms, at most 2 minutes)`,
  ...(values.backup ? [`back up ${values.profile} into ${join(values.backup, backupFolderName(new Date()))} and verify it (retried while its services finish stopping, at most 1 minute); on failure stop without updating`, `keep the newest ${KEEP_BACKUPS} before-update-* folders in ${values.backup}`] : []),
  'node scripts/update-local.mjs',
  ...(values.tag ? [`installed ${version() ?? 'nothing'}; if still older than ${values.tag} with the checkout on it: npm ci, npm run package, npm run install:local`] : []), `open ${app}`, `on failure: write { at, tag, message } to ${values.failure}`];

console.log(`${new Date().toISOString()} Update and restart${values.tag ? ` to ${values.tag}` : ''}${values['dry-run'] ? ' (dry run, nothing runs)' : ''}\n  ${plan.join('\n  ')}`);
if (values['dry-run']) process.exit(0);
let release = () => {};
try {
  release = markUpdateRunning(process.cwd(), values.tag);
  const deadline = Date.now() + 2 * 60_000;
  while (running()) {
    if (Date.now() > deadline) throw new Error('Agentic Crafting Table did not finish quitting within 2 minutes; nothing was changed.');
    await sleep(500);
  }
  if (values.backup) await backUp(values.profile, values.backup);
  const update = spawnSync(process.execPath, ['scripts/update-local.mjs'], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  process.stderr.write(update.stderr ?? '');
  if (update.status !== 0) throw new Error(failureReason(update.stderr ?? '') || `npm run update exited with ${update.status ?? update.signal}`);
  if (values.tag) {
    // An earlier run may have checked the tag out but failed to build or install it.
    if (afterUpdate({ tag: values.tag, installed: version(), tagsAtHead: tagsAtHead() }) === 'rebuild') for (const args of [['ci'], ['run', 'package'], ['run', 'install:local']]) {
      const step = spawnSync('npm', args, { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, shell: process.platform === 'win32' });
      process.stderr.write(step.stderr ?? '');
      if (step.status !== 0) throw new Error(failureReason(step.stderr ?? '') || `npm ${args.join(' ')} exited with ${step.status ?? step.signal}`);
    }
    if (afterUpdate({ tag: values.tag, installed: version(), tagsAtHead: tagsAtHead() }) !== 'installed') throw new Error(`The installed app is ${version() ?? 'missing'}, not ${values.tag}. Details in logs/update-restart.log.`);
  }
} catch (error) {
  console.error(error.message);
  writeFileSync(values.failure, JSON.stringify({ at: Date.now(), ...(values.tag && { tag: values.tag }), message: error.message.slice(0, 2000) }));
} finally {
  release(); // Before reopening, or the app would step aside from its own updater.
  openBundle(app);
}

/** Saves and verifies a backup before the update; throws, so nothing is updated, when it cannot. Removing old backups never fails the update. */
async function backUp(profile, folder) {
  const run = (...args) => spawnSync(process.execPath, ['scripts/workspace-backup.mjs', ...args], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
  const reason = result => (result.stderr ?? '').trim().split('\n').at(-1) || `exited with ${result.status ?? result.signal}`;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + 60_000;
  for (;;) {
    const destination = join(folder, backupFolderName(new Date()));
    const created = run('create', profile, destination);
    process.stderr.write(created.stderr ?? '');
    if (created.status === 0) {
      const verified = run('verify', destination);
      process.stderr.write(verified.stderr ?? '');
      if (verified.status !== 0) throw new Error(`The backup could not be verified, so nothing was updated: ${reason(verified)}`);
      break;
    }
    if (!backupStillStopping(created.stderr ?? '') || Date.now() > deadline) throw new Error(`The backup failed, so nothing was updated: ${reason(created)}`);
    await sleep(1000);
  }
  for (const name of backupsToRemove(readdirSync(folder), KEEP_BACKUPS)) {
    try { rmSync(join(folder, name), { recursive: true, force: true }); console.log(`Removed the older backup ${name}`); }
    catch (error) { console.error(`Could not remove the older backup ${name}: ${error.message}`); }
  }
}
