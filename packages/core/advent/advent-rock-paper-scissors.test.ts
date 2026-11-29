import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_TO, HANDS, kitPick, playThrow, throwResult } from './advent-rock-paper-scissors.ts';

test('rock beats scissors, scissors beat paper, paper beats rock, and the same hands tie', () => {
  assert.equal(throwResult('rock', 'scissors'), 'you');
  assert.equal(throwResult('scissors', 'paper'), 'you');
  assert.equal(throwResult('paper', 'rock'), 'you');
  assert.equal(throwResult('scissors', 'rock'), 'kit');
  assert.equal(throwResult('paper', 'scissors'), 'kit');
  assert.equal(throwResult('rock', 'paper'), 'kit');
  for (const hand of HANDS) assert.equal(throwResult(hand, hand), 'tie');
});

test('the Kit picks at random from the injected source', () => {
  assert.deepEqual([0, .34, .67, .9999].map(value => kitPick(() => value)), ['rock', 'paper', 'scissors', 'scissors']);
  assert.equal(kitPick(() => 1), 'scissors', 'a source that reaches 1 stays in range');
});

test('a point to the winner of each throw; first to three wins, and the next pick starts over', () => {
  assert.equal(FIRST_TO, 3);
  let score = { you: 0, kit: 0 };
  score = playThrow(score, 'rock', 'rock').score;
  assert.deepEqual(score, { you: 0, kit: 0 });
  score = playThrow(score, 'rock', 'scissors').score;
  score = playThrow(score, 'paper', 'scissors').score;
  score = playThrow(score, 'paper', 'rock').score;
  const winning = playThrow(score, 'scissors', 'paper');
  assert.deepEqual(winning, { score: { you: 3, kit: 1 }, result: 'you', match: 'you' });
  assert.deepEqual(playThrow(winning.score, 'rock', 'paper'), { score: { you: 0, kit: 1 }, result: 'kit', match: undefined }, 'starts over at nought all');
});
