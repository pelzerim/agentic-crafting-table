import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The note an updater keeps in the checkout while it runs, so an app opened meanwhile can step aside.
 * Node built-ins only, so the updater helper still starts after an interrupted `npm ci`. */
export type RunningUpdate = { pid: number; at: number; tag?: string };
/** Far longer than an update takes: a process id reused after a crash or restart must not keep the app shut. */
const STALE_AFTER = 30 * 60_000;
export const updateMarkerPath = (checkout: string) => join(checkout, 'release', 'update-running.json');

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
};
export function runningUpdate(checkout: string, now = Date.now()): RunningUpdate | undefined {
  try {
    const update = JSON.parse(readFileSync(updateMarkerPath(checkout), 'utf8')) as RunningUpdate;
    return Number.isInteger(update.pid) && update.pid > 0 && now - update.at < STALE_AFTER && alive(update.pid) ? update : undefined;
  } catch { return undefined; }
}

/** Marks this process as updating `checkout` and returns what removes the mark. Does nothing inside an update already marked. */
export function markUpdateRunning(checkout: string, tag?: string): () => void {
  if (runningUpdate(checkout)) return () => {};
  const file = updateMarkerPath(checkout);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now(), ...(tag && { tag }) }));
  return () => rmSync(file, { force: true });
}
