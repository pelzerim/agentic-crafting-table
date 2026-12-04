import test from 'node:test';
import assert from 'node:assert/strict';
import { localInstallTarget } from './bundle-layout.ts';

test('install:local installs into the checkout by default and keeps the installer files beside it', () => {
  assert.deepEqual(localInstallTarget('darwin', 'arm64', false), { destination: 'release/mac-arm64/Agentic Crafting Table.app', installerDirectory: 'release/mac-arm64' });
  assert.deepEqual(localInstallTarget('linux', 'x64', false), { destination: 'release/linux-x64/Agentic Crafting Table', installerDirectory: 'release/linux-x64' });
  assert.deepEqual(localInstallTarget('win32', 'x64', false), { destination: 'release/win-x64/Agentic Crafting Table', installerDirectory: 'release/win-x64' });
});

test('--applications installs where the Homebrew cask puts the app, with the journal and backups still in the checkout', () => {
  assert.deepEqual(localInstallTarget('darwin', 'arm64', true), { destination: '/Applications/Agentic Crafting Table.app', installerDirectory: 'release/mac-arm64' });
});

test('--applications is refused on Linux and Windows', () => {
  for (const platform of ['linux', 'win32']) {
    const target = localInstallTarget(platform, 'x64', true);
    assert.ok('refusal' in target, platform);
    assert.match(target.refusal, /--applications installs into \/Applications and is for macOS only/);
  }
});
