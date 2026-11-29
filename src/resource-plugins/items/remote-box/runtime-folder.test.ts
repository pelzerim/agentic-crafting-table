import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { prepareEndpointDirectory } from '../../../../packages/platform/local-endpoint.ts';
import { boxRuntimeFolder, removeBoxRuntimeFolder } from './runtime-folder.ts';

test('each data folder has its own short socket folder under the system temp folder, 0700, removed at the end when empty', () => {
  const one = boxRuntimeFolder('/Users/someone/Library/Application Support/One', 501), other = boxRuntimeFolder('/Users/someone/Library/Application Support/Other', 501);
  assert.notEqual(one, other);
  assert.match(one, /^\/tmp\/act-box-501-[0-9a-f]{8}$/); assert.ok(one.length < 32, 'short enough for socket paths inside it');
  assert.equal(boxRuntimeFolder('/Users/someone/Library/Application Support/One', 501), one, 'the same folder each time');
  const folder = boxRuntimeFolder(`/tmp/runtime-folder-test-${process.pid}-${Date.now()}`, process.getuid?.() ?? 0);
  prepareEndpointDirectory(folder);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  writeFileSync(`${folder}/left.sock`, '');
  removeBoxRuntimeFolder(folder);
  assert.ok(existsSync(folder), 'a folder that still holds something is kept');
  rmSync(`${folder}/left.sock`);
  removeBoxRuntimeFolder(folder);
  assert.equal(existsSync(folder), false);
});
