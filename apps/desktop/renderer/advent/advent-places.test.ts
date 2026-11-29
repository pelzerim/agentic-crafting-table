import test from 'node:test';
import assert from 'node:assert/strict';
import { sledPlace, snowmanPlace, treePlace } from './advent-places.ts';

const view = { x: -100, y: 50, width: 1200, height: 800 };

test('a new tree stands beside the middle of the view, a snowman beside the tree, a sled at the lower left', () => {
  assert.deepEqual(treePlace(view), { x: 660, y: 450 });
  assert.deepEqual(snowmanPlace(view, [{ x: 300, y: 200 }], { tree: 116, snowman: 98 }), { x: 384, y: 209 });
  assert.deepEqual(snowmanPlace(view, [], { tree: 116, snowman: 98 }), { x: 744, y: 459 }, 'without a tree it stands beside where a door’s tree would');
  assert.deepEqual(sledPlace(view, { width: 64, height: 22 }), { x: -28, y: 759 });
});
