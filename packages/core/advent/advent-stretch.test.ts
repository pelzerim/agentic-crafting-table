import test from 'node:test';
import assert from 'node:assert/strict';
import { STRETCHES, STRETCH, pressStretch, startStretch, stretchButton, stretchPose, stretchSegments, tickStretch } from './advent-stretch.ts';

test('five stretches of 20 s each, two poses alternating every 0.7 s, a ten-segment bar', () => {
  assert.deepEqual(STRETCHES.map(stretch => stretch.name), ['Reach for the star', 'Side lean', 'Shoulder rolls', 'Look around', 'March in place']);
  assert.ok(STRETCHES.every(stretch => stretch.cue.length > 0));
  assert.deepEqual([STRETCH.seconds, STRETCH.poseSeconds, STRETCH.segments], [20, .7, 10]);
  assert.deepEqual([0, .69, .7, 1.4, 2.1].map(stretchPose), [0, 0, 1, 0, 1]);
});

test('Start runs the clock, Pause holds it, Resume goes on, and the next stretch starts on its own', () => {
  let state = startStretch();
  assert.equal(stretchButton(state), 'Start');
  assert.deepEqual(tickStretch(state, 5), state, 'nothing moves before Start');
  state = pressStretch(state, 'main');
  assert.equal(stretchButton(state), 'Pause');
  state = tickStretch(state, 10);
  assert.equal(stretchSegments(state), 5);
  state = pressStretch(state, 'main');
  assert.equal(stretchButton(state), 'Resume');
  assert.equal(tickStretch(state, 30), state);
  state = pressStretch(state, 'main');
  state = tickStretch(state, 10.5);
  assert.deepEqual([state.step, state.elapsed], [1, 0], 'the next stretch starts at its beginning');
  assert.equal(stretchButton(state), 'Pause', 'and keeps running');
});

test('Skip moves on early; after the fifth the raccoon lies down and the button says Again', () => {
  let state = pressStretch(startStretch(), 'main');
  for (let step = 0; step < 4; step++) state = pressStretch(state, 'skip');
  assert.equal(state.step, 4);
  state = tickStretch(state, 20);
  assert.equal(state.done, true);
  assert.equal(state.running, false);
  assert.equal(stretchSegments(state), 10);
  assert.equal(stretchButton(state), 'Again');
  assert.equal(pressStretch(state, 'skip'), state, 'nothing to skip at the end');
  const again = pressStretch(state, 'main');
  assert.deepEqual(again, { step: 0, elapsed: 0, running: true, done: false });
});
