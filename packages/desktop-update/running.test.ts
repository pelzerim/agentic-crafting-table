import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markUpdateRunning, runningUpdate, updateMarkerPath } from './running.ts';

const checkout = async (context: test.TestContext) => {
  const root = await mkdtemp(join(tmpdir(), 'act-update-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
};

test('a running update is visible until its owner releases it', async context => {
  const root = await checkout(context);
  assert.equal(runningUpdate(root), undefined);
  const release = markUpdateRunning(root, 'v1.2.3');
  assert.equal(runningUpdate(root)?.tag, 'v1.2.3');
  release();
  assert.equal(runningUpdate(root), undefined);
});

test('a step inside a running update neither replaces nor releases its marker', async context => {
  const root = await checkout(context);
  const release = markUpdateRunning(root, 'v1.2.3');
  markUpdateRunning(root)();
  assert.equal(runningUpdate(root)?.tag, 'v1.2.3');
  release();
});

test('a marker left by a dead or long-gone updater, or one that cannot be read, never blocks the app', async context => {
  const root = await checkout(context);
  markUpdateRunning(root);
  assert.equal(runningUpdate(root, Date.now() + 31 * 60_000), undefined, 'a reused process id does not hold the app shut');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  await writeFile(updateMarkerPath(root), JSON.stringify({ pid: dead, at: Date.now() }));
  assert.equal(runningUpdate(root), undefined);
  await writeFile(updateMarkerPath(root), '{');
  assert.equal(runningUpdate(root), undefined);
});
