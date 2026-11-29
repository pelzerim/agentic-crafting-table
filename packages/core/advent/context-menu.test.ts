import test from 'node:test';
import assert from 'node:assert/strict';
import { plotMenuActions } from '../context-menu.ts';

test(`with the Christmas plot colour in effect the sign's colour row ends in Christmas, which checks no other choice`, () => {
  const offered = plotMenuActions(true, { color: 'sky', chosenColor: 'clay' }, undefined, undefined, undefined, { checked: false });
  assert.deepEqual(offered[3].row!.at(-1), { value: 'christmas', label: 'Christmas', swatch: 'var(--act-advent-red)', checked: false });
  assert.deepEqual(offered[3].row!.filter(choice => choice.checked).map(choice => choice.value), ['clay']);
  const festive = plotMenuActions(true, { color: 'sky', chosenColor: '#3366cc' }, undefined, undefined, undefined, { checked: true });
  assert.deepEqual(festive[3].row!.filter(choice => choice.checked).map(choice => choice.value), ['christmas']);
  assert.deepEqual(festive[3].customColor, { shown: undefined });
  assert.equal(festive[4].checked, false, 'not Automatic either');
  assert.equal(plotMenuActions(true, { color: 'sky' })[3].row!.some(choice => choice.value === 'christmas'), false, 'not offered out of effect');
});
