import test from 'node:test';
import assert from 'node:assert/strict';
import { gutterTipLeft } from './gutter-tip-place.ts';

test('QUEUE-02: a gutter tooltip starts at its button and is shifted left as far as needed to stay inside the view', () => {
  assert.equal(gutterTipLeft({ buttonLeft: 10, tipWidth: 120, viewLeft: 0, viewRight: 600 }), 0);
  assert.equal(gutterTipLeft({ buttonLeft: 500, tipWidth: 200, viewLeft: 0, viewRight: 600 }), -108, 'shifted so its right edge is 8 px inside the view');
  assert.equal(gutterTipLeft({ buttonLeft: 40, tipWidth: 400, viewLeft: 0, viewRight: 300 }), -32, 'wider than the view: kept at the view’s left edge');
});

test('QUEUE-02: a gutter tooltip shows on hover and keyboard focus; moving onto it keeps it; leave, press and Escape hide it; any key hides one shown by hover alone', async () => {
  const { gutterTipAfter } = await import('./gutter-tip-place.ts');
  const hover = gutterTipAfter(undefined, 'enter');
  assert.equal(hover, 'hover');
  assert.equal(gutterTipAfter(hover, 'leave-onto-tip'), 'hover', 'the pointer moved onto the tooltip');
  assert.equal(gutterTipAfter(hover, 'leave'), undefined);
  assert.equal(gutterTipAfter(hover, 'press'), undefined);
  assert.equal(gutterTipAfter(hover, 'key'), undefined, 'a key anywhere');
  const focus = gutterTipAfter(undefined, 'focus-visible');
  assert.equal(focus, 'focus');
  assert.equal(gutterTipAfter(focus, 'key'), 'focus', 'keys move on from a focused button');
  assert.equal(gutterTipAfter(focus, 'escape'), undefined);
  assert.equal(gutterTipAfter(focus, 'blur'), undefined);
});
