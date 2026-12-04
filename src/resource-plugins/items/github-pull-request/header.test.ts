import test from 'node:test';
import assert from 'node:assert/strict';
import { autoValidates, labelPatch, pullHeader, pullViewIdentity, validationHeader } from './header.ts';
import { githubPullRequest } from './definition.ts';
import { patchedData } from '../../views.ts';

const now = new Date(2026, 8, 30, 14, 0).getTime();
const pull = (extra: Record<string, unknown> = {}) => ({ number: 42, state: 'open', merged: false, draft: false, changed_files: 1, additions: 24, deletions: 6, updated_at: new Date(now - 2 * 60_000).toISOString(), ...extra });

test('the chip carries lifecycle only; review state moves to the meta line', () => {
  assert.deepEqual(pullHeader(pull(), 'approved', 'fixture/billing', now), { chip: { label: 'Open', tone: 'green' }, meta: ['#42', 'fixture/billing', '✓ Approved', '1 file +24 −6', 'updated 2 min ago'], primary: 'merge' });
  assert.deepEqual(pullHeader(pull({ merged: true, state: 'closed' }), 'merged', 'fixture/billing', now).chip, { label: 'Merged', tone: 'violet' });
  assert.deepEqual(pullHeader(pull({ state: 'closed' }), 'closed', 'fixture/billing', now).chip, { label: 'Closed', tone: 'red' });
  assert.deepEqual(pullHeader(pull({ draft: true }), 'draft', 'fixture/billing', now).chip, { label: 'Draft', tone: 'neutral' });
  assert.equal(pullHeader(pull({ merged: true, state: 'closed' }), 'merged', 'fixture/billing', now).meta[2], undefined);
});

test('one primary action follows the pull request state', () => {
  assert.equal(pullHeader(pull(), 'approved', 'r', now).primary, 'merge');
  for (const status of ['open', 'changes-requested', 'checks-failing', 'draft']) assert.equal(pullHeader(pull(), status, 'r', now).primary, 'review', status);
  assert.equal(pullHeader(pull(), 'open', 'r', now).meta[2], 'Review required');
  assert.equal(pullHeader(pull(), 'queued', 'r', now).primary, undefined);
  assert.equal(pullHeader(pull({ merged: true, state: 'closed' }), 'merged', 'r', now).primary, undefined);
  assert.deepEqual(pullHeader(undefined, undefined, 'fixture/billing', now), { chip: undefined, meta: ['fixture/billing'], primary: undefined });
});

test('merge when ready shows on the meta line with its method and takes the primary action away, like the merge queue', () => {
  const header = pullHeader(pull(), 'merge-when-ready', 'fixture/billing', now, 'SQUASH');
  assert.deepEqual(header.meta, ['#42', 'fixture/billing', 'Merge when ready (squash)', '1 file +24 −6', 'updated 2 min ago']); assert.equal(header.primary, undefined);
  assert.equal(pullHeader(pull(), 'merge-when-ready', 'r', now, 'QUEUE').meta[2], 'Merge when ready (merge queue)');
  assert.equal(pullHeader(pull(), 'merge-when-ready', 'r', now).meta[2], 'Merge when ready');
});

test('Auto validate is on unless the pull request stores autoValidate: false, and toggling it keeps the open view mounted', () => {
  const record = (data: Record<string, unknown> = {}) => ({ id: 'pr', pluginId: 'github.pull-request', schemaVersion: 1, title: 'PR', connectionId: 'github', data: { owner: 'acme', repo: 'app', number: 42, ...data } });
  assert.equal(autoValidates(record()), true);
  assert.equal(autoValidates(record({ autoValidate: true })), true);
  assert.equal(autoValidates(record({ autoValidate: false })), false);
  assert.equal(pullViewIdentity(record({ autoValidate: false })), pullViewIdentity(record()));
  assert.equal(pullViewIdentity(record({ validationInstructions: 'EU first.' })), pullViewIdentity(record()), 'what every validation is told is a setting of the view too');
  assert.ok(githubPullRequest.settingsData?.includes('validationInstructions'));
  assert.notEqual(pullViewIdentity(record({ number: 43 })), pullViewIdentity(record()));
  assert.notEqual(pullViewIdentity({ ...record(), connectionId: 'other' }), pullViewIdentity(record()));
});

test('GitHub labels land in the item data as name and colour, and a pull without labels keeps none', () => {
  const data = { owner: 'acme', repo: 'billing', number: 7 };
  const api = [{ id: 1, name: 'backend', color: 'D73A4A', description: null, default: false }, { id: 2, name: 'db-migration', color: '0e8a16' }, { name: 'broken', color: 'red' }];
  const labelled = patchedData(data, labelPatch({ labels: api }));
  assert.deepEqual(labelled, { ...data, labels: [{ name: 'backend', color: 'd73a4a' }, { name: 'db-migration', color: '0e8a16' }] });
  assert.deepEqual(patchedData(labelled, labelPatch({})), data, 'a saved pull read without labels clears them');
  assert.deepEqual(patchedData(data, labelPatch({ labels: [] })), data);
  assert.equal(pullViewIdentity({ connectionId: 'c', data: labelled }), pullViewIdentity({ connectionId: 'c', data }), 'a label change never remounts the open view');
});

test('the validation speed sits beside Auto validate in the item data: absent is Normal, and changing it never remounts the open view', () => {
  const record = (extra: Record<string, unknown> = {}) => ({ connectionId: 'c', data: { owner: 'acme', repo: 'billing', number: 7, ...extra } });
  assert.deepEqual(validationHeader(record()), { autoValidate: true, speed: 'normal', speedTitle: 'Validates as before: the agent checks what it judges useful and skips what needs hours.' });
  assert.deepEqual(validationHeader(record({ autoValidate: false, validationSpeed: 'quick' })), { autoValidate: false, speed: 'quick', speedTitle: 'A superficial check within 3 minutes: the deployment finished, the service answers, nothing is obviously broken.' });
  assert.equal(validationHeader(record({ validationSpeed: 'critical' })).speed, 'critical');
  assert.equal(validationHeader(record({ validationSpeed: 'quick' }), 'critical').speedTitle,
    'A superficial check within 3 minutes: the deployment finished, the service answers, nothing is obviously broken.\nAnother pull request of this rollout asks for Slow and critical; its validations use that.');
  assert.equal(validationHeader(record({ validationSpeed: 'critical' }), 'quick').speedTitle, 'Takes the time it needs and uses every available skill to make sure the rollout is safe.');
  assert.equal(pullViewIdentity(record({ validationSpeed: 'critical' })), pullViewIdentity(record()));
});
