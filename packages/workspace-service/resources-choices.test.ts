import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWorkspaceService } from './server.ts';
import { enableShowShip, githubFixture, pullFixture } from '../../tests/fixtures/github.ts';

type Choices = { prompt: string; current: string; context: Record<string, string>; options: { id: string; label: string }[] };

async function start(prefix: string, providers = githubFixture()) {
  const directory = await mkdtemp(join(tmpdir(), prefix)), service = await startWorkspaceService(directory, undefined, undefined, providers);
  enableShowShip(service.store);
  const apply = async (commands: unknown[]) => service.control.dispatch({ commandId: crypto.randomUUID(), expectedRevision: (await service.control.read()).revision, actor: { kind: 'user', id: 'test' }, commands: commands as never });
  await apply([{ type: 'item.add', id: 'pr', resourceId: 'pr-resource', pluginId: 'github.pull-request', title: 'PR', position: { x: 0, y: 0 }, data: { owner: 'fixture', repo: 'billing', number: 42 } }]);
  const choices = (actionId: string, input: Record<string, boolean> = {}) => service.resources.execute('pr', actionId, input, AbortSignal.timeout(10_000)) as Promise<Choices>;
  return { providers, service, apply, choices, close: async () => { await service.close(); await rm(directory, { recursive: true, force: true }); } };
}
const methods = (choices: Choices) => choices.options.map(option => option.id);

test('with a saved read, every menu of a pull request opens without asking GitHub', async () => {
  const { providers, service, choices, close } = await start('craft-choices-saved-');
  try {
    await service.resources.poll();
    const requests = providers.requests;
    const merge = await choices('pr.merge.options', { cached: true }), state = await choices('pr.state.options', { cached: true }), tag = await choices('pr.showShip.options', { cached: true });
    assert.equal(providers.requests, requests);
    assert.deepEqual(methods(merge), ['SQUASH', 'MERGE', 'REBASE']);
    assert.deepEqual(merge.context, { sourceResourceId: 'pr-resource', pullRequestId: 'PR_kwDOfixture42', expectedHeadOid: 'a'.repeat(40) });
    assert.deepEqual(methods(state), ['draft', 'close']);
    assert.deepEqual(state.context, { sourceResourceId: 'pr-resource', pullRequestId: 'PR_kwDOfixture42', expectedState: 'open' });
    assert.deepEqual(methods(tag), ['show', 'ship']);
    assert.equal(tag.context.expectedTitle, pullFixture.title);
  } finally { await close(); }
});

test('picking a saved choice makes the write the first request', async () => {
  for (const [actionId, apply, value, written] of [['pr.merge.options', 'pr.merge', 'SQUASH', 'merges'], ['pr.state.options', 'pr.state', 'draft', 'drafts'], ['pr.showShip.options', 'pr.showShip', 'ship', 'titles']] as const) {
    const { providers, service, choices, close } = await start('craft-choices-first-');
    try {
      await service.resources.poll();
      const requests = providers.requests, menu = await choices(actionId, { cached: true });
      let before = -1; providers.holdWrites(async () => { before = providers.requests; });
      await service.resources.execute('pr', apply, { ...menu.context, value, requestId: crypto.randomUUID() }, AbortSignal.timeout(10_000));
      await service.resources.writing();
      assert.equal(before, requests, actionId);
      assert.equal(providers[written].length, 1, actionId);
    } finally { await close(); }
  }
});

test('a closed pull request reopens from its saved read', async () => {
  const providers = githubFixture();
  providers.pull = { ...providers.pull, state: 'closed' };
  const { service, choices, close } = await start('craft-choices-closed-', providers);
  try {
    await service.resources.poll();
    const requests = providers.requests, state = await choices('pr.state.options', { cached: true });
    assert.equal(providers.requests, requests);
    assert.deepEqual(methods(state), ['reopen']);
    assert.equal(state.context.pullRequestId, 'PR_kwDOfixture42');
  } finally { await close(); }
});

test('an item never read asks GitHub once, and an ask without the flag always reads', async () => {
  const { providers, choices, close } = await start('craft-choices-unread-');
  try {
    const requests = providers.requests, first = await choices('pr.merge.options', { cached: true });
    assert.ok(providers.requests > requests);
    assert.deepEqual(methods(first), ['SQUASH', 'MERGE', 'REBASE']);
    const again = providers.requests;
    await choices('pr.merge.options');
    assert.ok(providers.requests > again);
  } finally { await close(); }
});

test('a saved merge menu names the blockers added since the read', async () => {
  const blocker = { ...structuredClone(pullFixture), id: 64, number: 64, title: 'Thumbnail refresh loop' };
  const { providers, service, apply, choices, close } = await start('craft-choices-blockers-', githubFixture([blocker]));
  try {
    await service.resources.poll();
    await apply([
      { type: 'item.add', id: 'blocker', resourceId: 'blocker-resource', pluginId: 'github.pull-request', title: 'Thumbnail refresh loop', position: { x: 400, y: 0 }, data: { owner: 'fixture', repo: 'billing', number: 64 } },
      { type: 'link.save', link: { id: 'blocks', sourceId: 'blocker', targetId: 'pr', kind: 'blocks', label: '' } },
    ]);
    const requests = providers.requests, saved = await choices('pr.merge.options', { cached: true });
    assert.equal(providers.requests, requests);
    assert.match(saved.prompt, /^Blocked by #64 Thumbnail refresh loop/);
    assert.equal(saved.options[0].label, 'Squash and merge anyway');
    assert.equal(saved.context.overrideBlockers, 'blocker');
  } finally { await close(); }
});

test('a merged pull request is refused from its saved read', async () => {
  const providers = githubFixture();
  providers.pull = { ...providers.pull, state: 'closed', merged: true };
  const { service, choices, close } = await start('craft-choices-merged-', providers);
  try {
    await service.resources.poll();
    const requests = providers.requests;
    await assert.rejects(choices('pr.merge.options', { cached: true }), /already merged/);
    assert.equal(providers.requests, requests);
  } finally { await close(); }
});

test('a background poll of an open pull request makes as many requests as before', async () => {
  const { providers, service, close } = await start('craft-choices-poll-');
  try {
    const requests = providers.requests;
    await service.resources.read('pr', true);
    assert.equal(providers.requests - requests, 5);
  } finally { await close(); }
});
