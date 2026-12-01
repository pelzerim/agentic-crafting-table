import test from 'node:test';
import assert from 'node:assert/strict';
import { inPlaceStep } from './canvas-menu-place.ts';

test('AGENT-HANDOFF-01: in a submenu, Right or a pick on an entry with entries in place shows them; Left or Back goes back to the list', () => {
  assert.equal(inPlaceStep(undefined, { key: 'ArrowRight', focused: { id: 'subagents-finished', inPlace: true } }), 'subagents-finished');
  assert.equal(inPlaceStep(undefined, { key: 'ArrowRight', focused: { id: 'subagent:a', inPlace: false } }), undefined);
  assert.equal(inPlaceStep(undefined, { pick: { id: 'subagents-finished', inPlace: true } }), 'subagents-finished');
  assert.equal(inPlaceStep('subagents-finished', { key: 'ArrowLeft' }), null, 'back to the list');
  assert.equal(inPlaceStep('subagents-finished', { pick: { id: 'menu-back', inPlace: false } }), null);
  assert.equal(inPlaceStep(undefined, { key: 'ArrowLeft' }), undefined, 'not shown: Left leaves the submenu as before');
});
