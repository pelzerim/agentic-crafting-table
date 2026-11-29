import test from 'node:test';
import assert from 'node:assert/strict';
import { BAUBLE_SLIP, baubleMove, emptyBoard, placeMark, roundResult, scoreRound, starterAfter } from './advent-tic-tac-toe.ts';
import type { Board } from './advent-tic-tac-toe.ts';

const board = (rows: string): Board => [...rows.replaceAll(' ', '')].map(cell => cell === 'S' ? 'star' : cell === 'B' ? 'bauble' : null);
const always = (value: number) => () => value;

test('Bauble takes a winning cell whenever it has one, even when it would otherwise slip', () => {
  assert.equal(baubleMove(board('BB. SS. ...'), always(0)), 2);
  assert.equal(baubleMove(board('B.S .BS ...'), always(.99)), 8);
  assert.equal(baubleMove(board('S.B SB. ...'), always(0)), 6, 'the diagonal');
});

test('Bauble blocks the star when it must and cannot win itself', () => {
  assert.equal(baubleMove(board('SS. .B. ...'), always(0)), 2);
  assert.equal(baubleMove(board('S.. .B. S..'), always(.99)), 3);
  assert.equal(baubleMove(board('..S .S. B..'), always(.5)), 8, 'a line the bauble already broke needs no block: a corner instead');
});

test('otherwise Bauble plays well, centre then corners, except about one time in five', () => {
  assert.equal(BAUBLE_SLIP, .2);
  assert.equal(baubleMove(emptyBoard(), always(.5)), 4, 'a good move takes the centre');
  assert.equal(baubleMove(board('... .S. ...'), always(.5)), 6, 'with the centre taken, a corner chosen by the random source');
  const values = [.1, .7]; let index = 0;
  assert.equal(baubleMove(emptyBoard(), () => values[index++]), 6, 'a slip picks any free cell by the random source');
});

test('a move only goes on a free cell, and a round ends with a line or a full board', () => {
  assert.throws(() => placeMark(board('S........'), 0, 'bauble'));
  const won = roundResult(board('SSS BB. ...'));
  assert.deepEqual(won, { kind: 'win', winner: 'star', line: [0, 1, 2] });
  assert.deepEqual(roundResult(board('SBS SBB BSS')), { kind: 'draw' });
  assert.equal(roundResult(board('SB. ... ...')), undefined);
});

test('who starts alternates, and the score counts stars, baubles and draws', () => {
  assert.equal(starterAfter('star'), 'bauble');
  assert.equal(starterAfter('bauble'), 'star');
  let score = { star: 0, bauble: 0, draws: 0 };
  score = scoreRound(score, { kind: 'win', winner: 'star', line: [0, 1, 2] });
  score = scoreRound(score, { kind: 'draw' });
  score = scoreRound(score, { kind: 'win', winner: 'bauble', line: [2, 4, 6] });
  assert.deepEqual(score, { star: 1, bauble: 1, draws: 1 });
});
