import test from 'node:test';
import assert from 'node:assert/strict';
import { githubPullRequest } from './items/github-pull-request/definition.ts';
import { githubRollout } from './items/github-rollout/definition.ts';
import { createResourcePluginRegistry } from './builtins.ts';
import { ALERT_TYPE } from './items/checkly-oncall/definition.ts';

test('context-menu Merge and production Approve confirm in two steps like their view buttons', () => {
  const choices = (plugin: typeof githubPullRequest, id: string) => plugin.contextMenu?.find(group => group.id === id)?.choices;
  assert.equal(choices(githubPullRequest, 'merge')?.irreversible, true);
  assert.equal(choices(githubRollout, 'approve')?.irreversible, true);
  assert.notEqual(choices(githubPullRequest, 'showShip')?.irreversible, true);
});

test('a merge is confirmed once, by picking the method under its question; an approval keeps its second step', () => {
  const choices = (plugin: typeof githubPullRequest, id: string) => plugin.contextMenu?.find(group => group.id === id)?.choices;
  assert.equal(choices(githubPullRequest, 'merge')?.pickConfirms, true);
  assert.notEqual(choices(githubRollout, 'approve')?.pickConfirms, true);
});

test('cancelling a rollout is confirmed once under its question, and the way out does not read as the action', () => {
  const cancel = githubRollout.contextMenu?.find(group => group.id === 'cancel');
  assert.equal(cancel?.label, 'Cancel rollout');
  assert.deepEqual(cancel?.choices, { load: 'rollout.cancel.options', apply: 'rollout.cancel', loadingLabel: 'Checking the rollout…', irreversible: true, pickConfirms: true, dismissLabel: 'Keep running' });
});

test('every irreversible menu names its way out by what stays, never Cancel (ACTION-BEST-EFFORT)', () => {
  const ways = createResourcePluginRegistry().describe().flatMap(plugin => (plugin.contextMenu ?? []).flatMap(group => group.choices?.irreversible ? [[`${plugin.id}/${group.id}`, group.choices.dismissLabel]] : []));
  assert.deepEqual(Object.fromEntries(ways), { 'github.pull-request/merge': 'Don’t merge', 'github.rollout/approve': 'Don’t approve', 'github.rollout/cancel': 'Keep running',
    [`${ALERT_TYPE}/close`]: 'Leave the alert as it is' });
  const close = createResourcePluginRegistry().get(ALERT_TYPE)?.contextMenu?.find(group => group.id === 'close');
  assert.equal(close?.label, 'Escalate or resolve…');
});
