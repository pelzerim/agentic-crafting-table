#!/usr/bin/env node
/** node scripts/test-processes.mjs            stops the services that test runs left behind
 *  node scripts/test-processes.mjs run <args> runs `node <args>`, then stops them, and exits as the run did
 *
 * A test starts the app's services with a data folder under the temporary folder. A service is left behind when its
 * test removed that folder, or when it is older than any test run. Nothing outside the temporary folders is touched. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const LEFTOVER_AGE_SECONDS = 6 * 60 * 60;
/** A runner sets this in the environment of what it starts; the services inherit it. */
export const TEST_RUN_VARIABLE = 'ACT_TEST_RUN';

const under = (path, root) => path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);

/** The pids to stop among `processes` ({ pid, ageSeconds, dataDirectory, testRun }): the services of `finishedRun`, and
 * those in a temporary folder that is gone or that outlived every run. */
export function leftoverTestProcesses(processes, { temporaryRoots, exists, maximumAgeSeconds, finishedRun }) {
  const temporary = process => process.dataDirectory && temporaryRoots.some(root => under(process.dataDirectory, root));
  return processes
    .filter(process => (finishedRun && process.testRun === finishedRun) || (temporary(process) && (!exists(process.dataDirectory) || process.ageSeconds > maximumAgeSeconds)))
    .map(process => process.pid);
}

function elapsedSeconds(elapsed) {
  const [clock, days] = elapsed.split('-').reverse();
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0) + Number(days ?? 0) * 86400;
}

/** One line of `ps eww -axo pid=,etime=,command=`: the environment follows the command. */
export function parseProcessLine(line) {
  const match = /^\s*(\d+)\s+((?:\d+-)?(?:\d+:)?\d+:\d+)\s+(.*)$/.exec(line);
  if (!match) return undefined;
  return { pid: Number(match[1]), ageSeconds: elapsedSeconds(match[2]), dataDirectory: /(?:^|\s)ACT_DATA_DIR=(\S+)/.exec(match[3])?.[1], testRun: /(?:^|\s)ACT_TEST_RUN=(\S+)/.exec(match[3])?.[1] };
}

function runningProcesses() {
  if (process.platform === 'win32') return [];
  const listed = execFileSync('ps', ['eww', '-axo', 'pid=,etime=,command='], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return listed.split('\n').map(parseProcessLine).filter(Boolean);
}

function temporaryRoots() {
  const roots = [tmpdir(), '/tmp'];
  return [...new Set(roots.flatMap(root => { try { return [root, realpathSync(root)]; } catch { return [root]; } }))];
}

/** Stops the leftover services, and with `finishedRun` every service that run started; returns how many it stopped. */
export function stopLeftoverTestProcesses(finishedRun) {
  let processes;
  try { processes = runningProcesses(); } catch { return 0; }
  const pids = leftoverTestProcesses(processes.filter(entry => entry.pid !== process.pid), { temporaryRoots: temporaryRoots(), exists: existsSync, maximumAgeSeconds: LEFTOVER_AGE_SECONDS, finishedRun });
  let stopped = 0;
  for (const pid of pids) { try { process.kill(pid); stopped++; } catch { /* it ended by itself */ } }
  return stopped;
}

/** A name for one run of a runner. */
export const newTestRun = () => `${process.pid}-${Date.now()}`;

function report(stopped) { if (stopped) console.log(`test-processes: stopped ${stopped} service${stopped === 1 ? '' : 's'} a test run left behind.`); }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'run') {
    const run = newTestRun(), child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, [TEST_RUN_VARIABLE]: run } });
    child.on('error', error => { console.error(error); report(stopLeftoverTestProcesses(run)); process.exitCode = 1; });
    child.on('exit', code => { report(stopLeftoverTestProcesses(run)); process.exitCode = code ?? 1; });
  } else report(stopLeftoverTestProcesses());
}
