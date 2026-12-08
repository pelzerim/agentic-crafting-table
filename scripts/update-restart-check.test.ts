import test from 'node:test';
import assert from 'node:assert/strict';
import { UPDATE_FAILED, UPDATE_REFUSED, afterUpdate, backupFolderName, backupStillStopping, backupsToRemove, failureReason } from './update-restart-check.mjs';

test('after the updater, success needs the installed version; a checkout left on the tag by a failed build is rebuilt', () => {
  assert.equal(afterUpdate({ tag: 'v0.7.0', installed: '0.7.0', tagsAtHead: ['v0.7.0'] }), 'installed');
  assert.equal(afterUpdate({ tag: 'v0.7.0', installed: '0.10.0', tagsAtHead: [] }), 'installed', 'versions compare by number');
  assert.equal(afterUpdate({ tag: 'v0.7.0', installed: '0.6.0', tagsAtHead: ['v0.7.0'] }), 'rebuild');
  assert.equal(afterUpdate({ tag: 'v0.7.0', installed: undefined, tagsAtHead: ['v0.7.0'] }), 'rebuild');
  assert.equal(afterUpdate({ tag: 'v0.7.0', installed: '0.6.0', tagsAtHead: ['v0.8.0'] }), 'rebuild', 'a release newer than the one offered counts');
  assert.equal(afterUpdate({ tag: 'v0.7.0', installed: '0.6.0', tagsAtHead: ['v0.6.0', ''] }), 'failed');
});

test('a refusal reaches Settings with its reason, however many files it lists', () => {
  const files = Array.from({ length: 17 }, (_, index) => `  src/file-${index}.ts`);
  const refusal = `The checkout has local changes; commit, stash or discard them first:\n${files.join('\n')}`;
  assert.equal(failureReason(`${UPDATE_REFUSED}${refusal}\n`), refusal);
  assert.equal(failureReason(`warning: redirecting to the remote\n${UPDATE_REFUSED}No release tag (vX.Y.Z) was found on the remote.\n`), 'No release tag (vX.Y.Z) was found on the remote.');
});

test('a thrown error reports its own line, and output without one reports its end', () => {
  assert.equal(failureReason('node:internal/errors:1\n\nError: Command failed: npm ci\n    at run (update-local.mjs:10:1)\n'), 'Command failed: npm ci');
  assert.equal(failureReason('TypeError: no\n    at main\n'), 'no');
  const log = Array.from({ length: 20 }, (_, index) => `line ${index}`);
  assert.equal(failureReason(log.join('\n')), log.slice(-12).join('\n'));
});

test('a failed step reaches Settings with what failed and what to do, not a stack', () => {
  const failure = 'npm ci exited with 1. Its output is in logs/update-restart.log.';
  assert.equal(failureReason(`npm ERR! code E401\n${UPDATE_FAILED}${failure}\n`), failure);
});

test('a backup before an update is named by the time it was taken, so names sort oldest first', () => {
  assert.equal(backupFolderName(new Date('2026-03-04T05:06:07.890Z')), 'before-update-20260304-050607');
  assert.ok(backupFolderName(new Date('2026-03-04T05:06:07Z')) < backupFolderName(new Date('2026-11-04T05:06:07Z')));
});

test('only the newest backups taken before an update are kept; other folders are never removed', () => {
  const names = ['before-update-20260101-000000', 'notes', 'before-update-20260301-000000', 'before-update-20260201-000000', 'before-update-20260401-000000', 'before-update-x'];
  assert.deepEqual(backupsToRemove(names, 3), ['before-update-20260101-000000']);
  assert.deepEqual(backupsToRemove(names.slice(0, 3), 3), []);
  assert.deepEqual(backupsToRemove(['my-backup', 'before-update-20260101-000000'], 1), []);
});

test('a backup refused because the services are still stopping is retried; any other refusal is not', () => {
  assert.equal(backupStillStopping('Quit the app and stop its services before creating a backup'), true);
  assert.equal(backupStillStopping('A recorded session process is still alive; stop it before creating a backup'), true);
  assert.equal(backupStillStopping('Workspace contains an external symbolic link; no backup was published'), false);
});
