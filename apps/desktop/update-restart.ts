import { app, dialog } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { closeSync, constants, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { access, readFile, realpath, unlink } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { LAUNCHER_SCRIPT, parseLauncher } from '../../packages/desktop-update/release.ts';
import { runningUpdate } from '../../packages/desktop-update/running.ts';
import type { RunningUpdate } from '../../packages/desktop-update/running.ts';
import { defaultShell, findExecutable, profileScriptArgs, sessionPath } from '../../packages/platform/shell.ts';
import { bundleLayout } from '../../packages/core/bundle-layout.ts';
import { CHECKOUT_PACKAGE_NAME, UPDATE_COMMAND, appUpdateRow, checkoutOfExecutable, updateFailureSchema } from '../../packages/core/updates.ts';
import type { UpdateFailure, UpdateStatus } from '../../packages/core/updates.ts';

/** Update and restart (UPDATE-01): the checkout this app was installed from, if it is one. */
export async function updateCheckout(executable: string, packaged: boolean): Promise<string | undefined> {
  const root = packaged ? checkoutOfExecutable(executable, bundleLayout(process.platform, process.arch)) : undefined;
  if (!root) return undefined;
  try {
    await access(join(root, '.git'));
    return JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).name === CHECKOUT_PACKAGE_NAME ? root : undefined;
  } catch { return undefined; }
}

/** The update replacing this app right now, if one is. Synchronous: startup must not wait before Electron is ready. */
export function updateInProgress(executable: string, packaged: boolean): RunningUpdate | undefined {
  const root = packaged ? checkoutOfExecutable(executable, bundleLayout(process.platform, process.arch)) : undefined;
  return root ? runningUpdate(root) : undefined;
}
/** Says so and quits, without waiting for an answer: the installer cannot replace an app that is running. */
export async function leaveForUpdate({ tag }: RunningUpdate) {
  await app.whenReady();
  await Promise.race([sleep(6000), dialog.showMessageBox({ type: 'info', title: 'Agentic Crafting Table', buttons: ['OK'], noLink: true,
    message: `Agentic Crafting Table is updating${tag ? ` to ${tag}` : ''}.`,
    detail: 'It opens by itself when the update is done. This window closes in a few seconds.' })]);
  app.exit(0);
}

export const updateFailurePath = (userData: string) => join(userData, 'update-failure.json');
/** Where Update and restart saves its backup unless Settings names another folder: beside the app data folder, since a backup may not sit inside the profile it copies. */
export const updateBackupsPath = (userData: string) => join(dirname(userData), `${basename(userData)}-backups`);
export async function readUpdateFailure(userData: string): Promise<UpdateFailure | undefined> {
  try { return updateFailureSchema.parse(JSON.parse(await readFile(updateFailurePath(userData), 'utf8'))); } catch { return undefined; }
}
/** Deletes a failed run's note once a check after it has succeeded. */
export async function clearUpdateFailure(userData: string, status: UpdateStatus) {
  const failure = await readUpdateFailure(userData);
  if (failure && !appUpdateRow({ app: status.app, checkout: true, failure }).failure) await unlink(updateFailurePath(userData)).catch(() => {});
}

/** The node and PATH the person's login shell resolves, found before quitting so a shell without node never leaves the app closed. */
export async function resolveLauncher(): Promise<{ node: string; path: string }> {
  if (process.platform === 'win32') {
    const path = await sessionPath(), node = findExecutable('node', path);
    if (!node) throw new Error(`Node was not found on your PATH. Update from a terminal with ${UPDATE_COMMAND}.`);
    return { node, path };
  }
  const shell = defaultShell(userInfo().shell);
  const output = await new Promise<string>(resolve => execFile(shell, profileScriptArgs(LAUNCHER_SCRIPT), { encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024 }, (_error, stdout) => resolve(stdout ?? '')));
  const found = parseLauncher(output);
  if (!found) throw new Error(`Node was not found in your login shell (${shell}). Update from a terminal with ${UPDATE_COMMAND}.`);
  const node = await realpath(found.node);
  await access(node, constants.X_OK);
  return { node, path: found.path };
}

/** Starts `scripts/update-restart.mjs` from the checkout once the app has drained; if it cannot start, notes why and relaunches the app. */
export async function startUpdateRestart(checkout: string, userData: string, tag: string | undefined, launcher: { node: string; path: string }, backups: string) {
  const logs = join(userData, 'logs'), failure = updateFailurePath(userData);
  const failed = (error: Error) => {
    try { writeFileSync(failure, JSON.stringify({ at: Date.now(), ...(tag && { tag }), message: `The updater could not start: ${error.message}` })); } catch {}
    app.relaunch();
  };
  try {
    mkdirSync(logs, { recursive: true });
    const log = openSync(join(logs, 'update-restart.log'), 'a');
    const child = spawn(launcher.node, ['scripts/update-restart.mjs', '--failure', failure, ...(tag ? ['--tag', tag] : []), '--backup', backups, '--profile', userData],
      { cwd: checkout, detached: true, stdio: ['ignore', log, log, 'ipc'], env: { ...process.env, PATH: launcher.path } });
    closeSync(log);
    // `spawn` only proves node started; the helper says ready once its own modules have loaded.
    const outcome = await new Promise<Error | undefined>(resolve => {
      const timer = setTimeout(() => resolve(new Error('it did not report ready within 5 seconds')), 5000);
      child.once('message', message => { clearTimeout(timer); resolve(message === 'ready' ? undefined : new Error('it sent an unexpected message')); });
      child.once('error', error => { clearTimeout(timer); resolve(error); });
      child.once('exit', code => { clearTimeout(timer); resolve(new Error(`it exited with ${code ?? 'a signal'}; see logs/update-restart.log`)); });
    });
    if (outcome) { child.kill(); failed(outcome); return; }
    child.removeAllListeners(); if (child.connected) child.disconnect(); child.unref();
  } catch (error) { failed(error as Error); }
}
