import test from 'node:test';
import assert from 'node:assert/strict';
import { leftoverTestProcesses, parseProcessLine, LEFTOVER_AGE_SECONDS } from './test-processes.mjs';

const roots = ['/tmp', '/var/folders'];
const leftover = (processes: unknown[], existing: string[] = []) => leftoverTestProcesses(processes, { temporaryRoots: roots, exists: (path: string) => existing.includes(path), maximumAgeSeconds: LEFTOVER_AGE_SECONDS });

test('a service whose temporary data folder is gone is a leftover; one whose folder is still there is not', () => {
  const gone = { pid: 11, ageSeconds: 5, dataDirectory: '/var/folders/ab/T/craft-map-Ab12Cd/runtime' };
  const used = { pid: 12, ageSeconds: 5, dataDirectory: '/var/folders/ab/T/craft-notes-Ef34Gh/runtime' };
  assert.deepEqual(leftover([gone, used], [used.dataDirectory]), [11]);
});

test('a service in a temporary folder that outlived every test run is a leftover though its folder is still there', () => {
  const old = { pid: 21, ageSeconds: LEFTOVER_AGE_SECONDS + 1, dataDirectory: '/tmp/craft-live-Ab12Cd' };
  const young = { pid: 22, ageSeconds: LEFTOVER_AGE_SECONDS - 1, dataDirectory: '/tmp/craft-live-Ef34Gh' };
  assert.deepEqual(leftover([old, young], [old.dataDirectory, young.dataDirectory]), [21]);
});

test('a process outside the temporary folders, or without a data folder, is never a leftover, however old', () => {
  const real = { pid: 31, ageSeconds: 9_000_000, dataDirectory: '/Users/example/Library/Application' };
  const beside = { pid: 32, ageSeconds: 9_000_000, dataDirectory: '/tmpfiles/craft-x' };
  const none = { pid: 33, ageSeconds: 9_000_000 };
  assert.deepEqual(leftover([real, beside, none]), []);
});

test('a process line gives the pid, the age and the data folder of its environment', () => {
  assert.deepEqual(parseProcessLine('  412 02-03:04:05 /x/Electron /x/dist/session-supervisor.cjs HOME=/Users/example ACT_DATA_DIR=/tmp/craft-a-Ab12Cd/runtime LANG=C'),
    { pid: 412, ageSeconds: 2 * 86400 + 3 * 3600 + 4 * 60 + 5, dataDirectory: '/tmp/craft-a-Ab12Cd/runtime', testRun: undefined });
  assert.deepEqual(parseProcessLine('77 04:05 node server.js PATH=/usr/bin'), { pid: 77, ageSeconds: 245, dataDirectory: undefined, testRun: undefined });
  assert.equal(parseProcessLine('PID ELAPSED COMMAND'), undefined);
});

test('after a run, every service that run started is a leftover, wherever its data folder is and however young', () => {
  const mine = { pid: 41, ageSeconds: 1, dataDirectory: '/tmp/craft-kept-Ab12Cd', testRun: 'run-1' };
  const other = { pid: 42, ageSeconds: 1, dataDirectory: '/tmp/craft-kept-Ef34Gh', testRun: 'run-2' };
  const unmarked = { pid: 43, ageSeconds: 1, dataDirectory: '/tmp/craft-kept-Ij56Kl' };
  const existing = [mine, other, unmarked].map(entry => entry.dataDirectory);
  assert.deepEqual(leftoverTestProcesses([mine, other, unmarked], { temporaryRoots: roots, exists: (path: string) => existing.includes(path), maximumAgeSeconds: LEFTOVER_AGE_SECONDS, finishedRun: 'run-1' }), [41]);
  assert.equal(parseProcessLine('9 00:01 node x ACT_TEST_RUN=run-1 ACT_DATA_DIR=/tmp/a')?.testRun, 'run-1');
});
