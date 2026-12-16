import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourcePluginRegistry } from '../../src/resource-plugins/builtins.ts';
import { WorkspaceControl } from './control.ts';

const add = async (pluginId: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const state = await new WorkspaceControl().apply({ type: 'item.add', id: 'item', resourceId: 'item-r', pluginId, data, position: { x: 0, y: 0 }, ...extra }, 0);
  return state.resources[0];
};

test('item.add takes { url } for every type created from a URL and stores that type\'s own data', async () => {
  assert.deepEqual((await add('github.pull-request', { url: 'https://github.com/acme/shop/pull/8471' })).data, { owner: 'acme', repo: 'shop', number: 8471 });
  assert.deepEqual((await add('github.pull-request', { url: ' https://github.com/acme/shop/pull/8471/files ' })).data, { owner: 'acme', repo: 'shop', number: 8471 });
  assert.deepEqual((await add('github.issue', { url: 'https://github.com/acme/shop/issues/12' })).data, { owner: 'acme', repo: 'shop', number: 12 });
  assert.equal((await add('linear.ticket', { url: 'https://linear.app/acme/issue/BIL-128/plan-switcher' })).data.issueId, 'BIL-128');
  assert.deepEqual((await add('web.link', { url: 'https://example.com/design' })).data, { url: 'https://example.com/design' });
});

test('a web link keeps a URL that a more specific type would also take', async () => {
  const saved = await add('web.link', { url: 'https://github.com/acme/shop/pull/8471' });
  assert.equal(saved.pluginId, 'web.link'); assert.equal(saved.data.url, 'https://github.com/acme/shop/pull/8471');
});

test('a title left out comes from the item\'s URL or fields; a given title stays', async () => {
  const url = 'https://github.com/acme/shop/pull/8471';
  assert.equal((await add('github.pull-request', { url })).title, 'acme/shop #8471');
  assert.equal((await add('github.pull-request', { owner: 'acme', repo: 'shop', number: 8471 })).title, 'acme/shop #8471');
  assert.equal((await add('github.pull-request', { url }, { title: 'Faster checkout' })).title, 'Faster checkout');
  for (const [given, title] of [['https://example.com/design', 'example.com'], ['http://intranet.local/page', 'intranet.local']]) assert.equal((await add('web.link', { url: given })).title, title);
  assert.equal((await add('workspace.video', { url: 'http://www.youtube.com/watch?v=dQw4w9WgXcQ' })).title, 'YouTube video');
});

test('the same pull request added by URL and by its fields is one resource', async () => {
  const control = new WorkspaceControl(), command = (id: string, data: unknown) => ({ type: 'item.add', id, resourceId: `${id}-r`, pluginId: 'github.pull-request', data, position: { x: 0, y: 0 } });
  await control.apply(command('one', { owner: 'acme', repo: 'shop', number: 8471 }), 0);
  const state = await control.apply(command('two', { url: 'https://github.com/Acme/shop/pull/8471' }), 1);
  assert.equal(state.resources.length, 1);
});

test('a type without a title of its own says that the title is missing, and only that', async () => {
  await assert.rejects(add('workspace.todo', {}), (error: Error) => {
    assert.match(error.message, /^workspace\.todo: title is required\.$/); return true;
  });
});

test('data that does not fit names the type, each wrong field and the expected shape', async () => {
  await assert.rejects(add('github.pull-request', { link: 'https://github.com/acme/shop/pull/8471' }, { title: 'PR' }), (error: Error) => {
    assert.equal(error.message, 'github.pull-request data is invalid: missing "owner", "repo", "number"; unknown field "link". Expected owner (text, required), repo (text, required), number (integer, required), or { url } such as https://github.com/owner/repository/pull/123. workspace_plugins with the URL as input returns the data.');
    return true;
  });
  await assert.rejects(add('github.issue', { owner: 'acme', repo: 'shop', number: '12' }, { title: 'Issue' }), /^Error: github\.issue data is invalid: "number" must be an integer of at least 1\. Expected /);
  await assert.rejects(add('workspace.note', { body: 'Hello' }), /^Error: workspace\.note data is invalid: missing "text"; unknown field "body"\. Expected text \(text, required\)(?!.*\{ url \})/);
});

test('a URL the type does not take is refused as such, never saved under another type', async () => {
  for (const url of ['https://github.com/acme/shop/issues/12', 'https://github.com/acme/shop', 'javascript:alert(1)', 'not a url'])
    await assert.rejects(add('github.pull-request', { url }, { title: 'PR' }), /^Error: github\.pull-request data is invalid: "url" is not a URL this type takes\. Expected /, url);
});

test('what { url } saves is the attachment candidate of that URL', async () => {
  const registry = createResourcePluginRegistry();
  for (const [pluginId, url] of [['web.link', 'https://Example.com'], ['web.link', ' https://example.com/a b '], ['github.pull-request', 'https://github.com/acme/shop/pull/1/files'], ['github.rollout', 'https://github.com/acme/shop/actions/runs/9'], ['workspace.video', 'https://youtu.be/dQw4w9WgXcQ']]) {
    const candidate = registry.matchInput(url).find(entry => entry.pluginId === pluginId)!, saved = await add(pluginId, { url });
    assert.deepEqual([saved.title, saved.data], [candidate.title, candidate.data], url);
  }
});

test('an error names at most ten unknown fields, each cut short', async () => {
  const many = Object.fromEntries(Array.from({ length: 2000 }, (_, index) => [`${'x'.repeat(200)}${index}`, 1]));
  await assert.rejects(add('github.issue', many, { title: 'Issue' }), (error: Error) => { assert.ok(error.message.length < 1500, `${error.message.length}`); assert.match(error.message, /and 1990 more/); return true; });
});

test('a URL beside fields that say something else is refused instead of one of them winning; fields that agree are fine', async () => {
  const url = 'https://github.com/acme/shop/pull/8471';
  assert.deepEqual((await add('github.pull-request', { url, owner: 'acme', repo: 'shop', number: 8471 })).data, { owner: 'acme', repo: 'shop', number: 8471 });
  await assert.rejects(add('github.pull-request', { url, owner: 'acme', repo: 'shop', number: 1 }, { title: 'PR' }), /"url" already gives "number"/);
  await assert.rejects(add('github.pull-request', { url: 'https://github.com/acme/shop/pull/8471', owner: 'other' }, { title: 'PR' }), /^Error: github\.pull-request data is invalid: "url" already gives "owner" with another value; leave one of them out\. Expected /);
});
