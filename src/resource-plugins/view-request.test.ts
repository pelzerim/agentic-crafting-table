import test from 'node:test';
import assert from 'node:assert/strict';
import { followViewRequest } from './view-request.ts';

/** A view's saved state as the host keeps it, telling its listeners of each save. */
function host(initial: Record<string, string> = {}) {
  let state: Record<string, string | number | boolean> = { ...initial };
  const listeners = new Set<(value: typeof state) => void>();
  const save = (patch: Record<string, string | number | boolean | null>) => {
    const next = { ...state }; for (const [key, value] of Object.entries(patch)) if (value === null) delete next[key]; else next[key] = value;
    state = next; for (const listener of [...listeners]) listener(state);
  };
  return { save, state: () => state, services: { viewState: () => state, saveViewState: save, observeViewState: (listener: (value: typeof state) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } } };
}

test('a request made while the view is active opens at once, one made while it is not opens when it next becomes active, and each opens once', () => {
  const map = host(), opened: string[] = [];
  const follow = followViewRequest(map.services, 'auto-deploy-settings', () => opened.push('window'));
  follow.setActive(true);
  map.save({ request: 'auto-deploy-settings' });
  assert.deepEqual(opened, ['window']); assert.equal(map.state().request, undefined, 'the request is used');
  map.save({ folded: true });
  assert.deepEqual(opened, ['window']);
  follow.setActive(false);
  map.save({ request: 'auto-deploy-settings' });
  assert.deepEqual(opened, ['window'], 'an inactive view waits');
  follow.setActive(true);
  assert.deepEqual(opened, ['window', 'window']); assert.equal(map.state().request, undefined);
  follow.setActive(true); follow.setActive(false); follow.setActive(true);
  assert.deepEqual(opened, ['window', 'window']);
  map.save({ request: 'something-else' });
  assert.deepEqual(opened, ['window', 'window'], 'another request is not this view\'s to use');
  follow.dispose();
  map.save({ request: 'auto-deploy-settings' });
  assert.deepEqual(opened, ['window', 'window']);
});

test('a request waiting from before the view was mounted opens on its first activation', () => {
  const map = host({ request: 'auto-deploy-settings' }), opened: string[] = [];
  const follow = followViewRequest(map.services, 'auto-deploy-settings', () => opened.push('window'));
  assert.deepEqual(opened, []);
  follow.setActive(true);
  assert.deepEqual(opened, ['window']);
});
