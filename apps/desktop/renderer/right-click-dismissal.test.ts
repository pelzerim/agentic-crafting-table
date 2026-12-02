import assert from 'node:assert/strict';
import test from 'node:test';
import { closeOnRightClick, closeTopmostOnRightClick } from './right-click-dismissal.ts';

test('a right click closes the popover opened last and reports it, and nothing when none is open', () => {
  assert.equal(closeTopmostOnRightClick(), false);
  const closed: string[] = [];
  const first = closeOnRightClick(() => closed.push('first')), second = closeOnRightClick(() => closed.push('second'));
  assert.equal(closeTopmostOnRightClick(), true);
  assert.deepEqual(closed, ['second']);
  second();
  assert.equal(closeTopmostOnRightClick(), true);
  assert.deepEqual(closed, ['second', 'first']);
  first();
  assert.equal(closeTopmostOnRightClick(), false);
});
