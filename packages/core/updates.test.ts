import test from 'node:test';
import assert from 'node:assert/strict';
import { appUpdateDescription, appUpdateRow, appReleaseUrl, checkoutOfExecutable, compareVersions, installedByHomebrew, newestTag, parseVersionTag, updateOffers } from './updates.ts';
import { bundleLayout } from './bundle-layout.ts';

test('release tags are v-prefixed dotted numbers; anything else is not a release', () => {
  assert.deepEqual(parseVersionTag('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseVersionTag('v0.10.0'), [0, 10, 0]);
  assert.deepEqual(parseVersionTag('1.2.3'), [1, 2, 3]);
  for (const tag of ['v1.2', 'v1.2.3-rc.1', 'latest', 'v1.2.3^{}', 'va.b.c', '', 'v01.2.3']) assert.equal(parseVersionTag(tag), undefined, tag);
});

test('versions compare numerically per part, so v1.10.0 is newer than v1.9.9', () => {
  assert.ok(compareVersions([1, 10, 0], [1, 9, 9]) > 0);
  assert.ok(compareVersions([0, 2, 0], [0, 2, 1]) < 0);
  assert.equal(compareVersions([2, 0, 0], [2, 0, 0]), 0);
});

test('the newest tag ignores non-release names and dereferenced annotated tags', () => {
  assert.equal(newestTag(['v0.1.0', 'v0.2.0', 'v0.2.0^{}', 'v0.10.0', 'nightly', 'v0.9.1']), 'v0.10.0');
  assert.equal(newestTag(['main', 'latest']), undefined);
  assert.equal(newestTag([]), undefined);
});

test('an offer is made only for a newer release the person has not dismissed', () => {
  const tags = ['v0.1.0', 'v0.2.0'];
  assert.deepEqual(updateOffers({ current: '0.1.0', tags }), { latest: 'v0.2.0', available: true });
  assert.deepEqual(updateOffers({ current: '0.2.0', tags }), { latest: 'v0.2.0', available: false });
  assert.deepEqual(updateOffers({ current: '0.3.0', tags }), { latest: 'v0.2.0', available: false });
  assert.deepEqual(updateOffers({ current: '0.1.0', tags, dismissed: 'v0.2.0' }), { latest: 'v0.2.0', available: false });
  assert.deepEqual(updateOffers({ current: '0.1.0', tags: ['v0.3.0'], dismissed: 'v0.2.0' }), { latest: 'v0.3.0', available: true }, 'a dismissal covers one version only');
  assert.deepEqual(updateOffers({ current: '0.1.0', tags: [] }), { latest: undefined, available: false });
  assert.deepEqual(updateOffers({ current: 'dev', tags }), { latest: 'v0.2.0', available: false }, 'an unversioned build is never offered an update');
});

test('Update and restart is offered only for an app installed in its own checkout with a newer release; a failed run shows until a later check succeeds', () => {
  const mac = bundleLayout('darwin', 'arm64'), linux = bundleLayout('linux', 'x64');
  assert.equal(checkoutOfExecutable('/Users/me/act/release/mac-arm64/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table', mac), '/Users/me/act');
  for (const path of ['/Applications/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table', '/Users/me/act/release/staged/mac-arm64/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table',
    '/Users/me/act/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', '/release/mac-arm64/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table']) assert.equal(checkoutOfExecutable(path, mac), undefined, path);
  assert.equal(checkoutOfExecutable('/home/me/act/release/linux-x64/Agentic Crafting Table/Contents/agentic-crafting-table', linux), '/home/me/act');
  assert.equal(checkoutOfExecutable('C:\\Users\\me\\act\\release\\win-x64\\Agentic Crafting Table\\Contents\\agentic-crafting-table.exe', bundleLayout('win32', 'x64')), 'C:/Users/me/act');
  for (const path of ['/home/me/act/release/staged/linux-x64/Agentic Crafting Table/Contents/agentic-crafting-table', '/home/me/act/release/linux-x64/Agentic Crafting Table/Contents/chrome-sandbox',
    '/home/me/act/node_modules/electron/dist/electron']) assert.equal(checkoutOfExecutable(path, linux), undefined, path);
  const newer = { current: '0.6.0', latest: 'v0.7.0', available: true, checkedAt: 100 };
  assert.equal(appUpdateRow({ app: newer, checkout: true }).action, 'restart');
  assert.equal(appUpdateRow({ app: newer, checkout: false, packaged: true }).action, 'download', 'a packaged app from no checkout was downloaded: it offers the newer release to download');
  assert.equal(appUpdateRow({ app: newer, checkout: false }).action, 'check', 'a development run from a checkout keeps npm run update');
  assert.equal(appUpdateRow({ app: { ...newer, available: false }, checkout: false }).action, 'check');
  assert.equal(appUpdateRow({ app: { ...newer, available: false }, checkout: true }).action, 'check');
  const failure = { at: 200, tag: 'v0.7.0', message: 'The checkout has local changes' };
  assert.deepEqual(appUpdateRow({ app: newer, checkout: true, failure }).failure, failure, 'a check from before the failure does not clear it');
  assert.deepEqual(appUpdateRow({ app: { ...newer, checkedAt: 300, error: 'offline' }, checkout: true, failure }).failure, failure, 'nor does a failed check');
  assert.equal(appUpdateRow({ app: { ...newer, checkedAt: 300 }, checkout: true, failure }).failure, undefined);
});

test('a release downloads from its GitHub release page', () => {
  assert.equal(appReleaseUrl('v0.17.0'), 'https://github.com/pelzerim/agentic-crafting-table/releases/tag/v0.17.0');
});

const applicationsExecutable = '/Applications/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table';
test('a Homebrew install is the app in Applications on macOS with a Caskroom entry for its cask', () => {
  const caskroom = (path: string) => (existing: string) => existing === path;
  assert.equal(installedByHomebrew(applicationsExecutable, 'darwin', caskroom('/opt/homebrew/Caskroom/agentic-crafting-table')), true);
  assert.equal(installedByHomebrew(applicationsExecutable, 'darwin', caskroom('/usr/local/Caskroom/agentic-crafting-table')), true, 'Homebrew on Intel Macs');
  assert.equal(installedByHomebrew(applicationsExecutable, 'darwin', () => false), false, 'copied into Applications by hand');
  assert.equal(installedByHomebrew(applicationsExecutable, 'darwin', caskroom('/opt/homebrew/Caskroom/another-app')), false);
  for (const path of ['/Users/me/act/release/mac-arm64/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table', '/Users/me/Applications/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table',
    '/Applications/Agentic Crafting Table.app/Contents/MacOS/Agentic Crafting Table Helper']) assert.equal(installedByHomebrew(path, 'darwin', () => true), false, path);
  assert.equal(installedByHomebrew(applicationsExecutable, 'linux', () => true), false);
});

test('a Homebrew install is told to upgrade with brew; a checkout keeps npm run update; a downloaded build points at the releases page', () => {
  const newer = { current: '0.28.0', latest: 'v0.29.0', available: true, checkedAt: 100 }, current = { ...newer, available: false };
  assert.equal(appUpdateRow({ app: newer, checkout: false, packaged: true, homebrew: true }).action, 'homebrew');
  assert.equal(appUpdateRow({ app: newer, checkout: true, packaged: true, homebrew: true }).action, 'restart', 'a checkout install still updates from its checkout');
  assert.equal(appUpdateDescription({ app: newer, checkout: false, packaged: true, homebrew: true }), 'v0.29.0 is available. Quit the app and run brew upgrade --cask agentic-crafting-table: Homebrew replaces the app in Applications with the new release.');
  assert.equal(appUpdateDescription({ app: current, checkout: false, packaged: true, homebrew: true }), 'Releases are tags of the public repository. To update, quit the app and run brew upgrade --cask agentic-crafting-table.');
  assert.equal(appUpdateDescription({ app: newer, checkout: true, packaged: true }), 'v0.29.0 is available. Update and restart quits the app, checks out the newest release in your checkout, builds and installs it, then reopens the app. Sessions come back as after any quit. Before it updates, it saves and verifies a backup of the table; if that fails, nothing is updated.');
  assert.equal(appUpdateDescription({ app: current, checkout: true, packaged: true }), 'Releases are tags of the public repository. To update, quit the app and run npm run update in your checkout.');
  assert.equal(appUpdateDescription({ app: newer, checkout: false }), 'v0.29.0 is available. In your checkout, quit the app and run npm run update: it checks out the newest release, builds it and installs it in place.');
  assert.equal(appUpdateDescription({ app: undefined, checkout: false }), 'Releases are tags of the public repository. To update, quit the app and run npm run update in your checkout.');
  assert.equal(appUpdateDescription({ app: newer, checkout: false, packaged: true }), 'v0.29.0 is available. Download opens its release page: quit the app and replace it with the new build.');
  assert.equal(appUpdateDescription({ app: current, checkout: false, packaged: true }), 'Releases are tags of the public repository. Newer builds are on https://github.com/pelzerim/agentic-crafting-table/releases.');
});
