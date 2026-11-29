import test from 'node:test';
import assert from 'node:assert/strict';
import { MEMORY_PAIRS, dealMemory, memoryDone, memoryNeighbour, turnBack, turnCard } from './advent-memory.ts';

const inOrder = () => 0.999999;

test('sixteen cards, two of each of the eight Christmas glyphs, shuffled by the injected source', () => {
  assert.deepEqual(MEMORY_PAIRS.map(pair => pair.glyph), ['star', 'bauble', 'tree', 'snowflake', 'gift', 'candle', 'mitten', 'bell']);
  const deal = dealMemory(Math.random);
  assert.equal(deal.deck.length, 16);
  for (const { glyph } of MEMORY_PAIRS) assert.equal(deal.deck.filter(card => card === glyph).length, 2, glyph);
  assert.deepEqual(dealMemory(inOrder).deck, [...MEMORY_PAIRS, ...MEMORY_PAIRS].map(pair => pair.glyph), 'a source near 1 leaves every card in place');
  const values = [0, .5, .25]; let index = 0;
  assert.notDeepEqual(dealMemory(() => values[index++ % values.length]).deck, dealMemory(inOrder).deck);
  assert.deepEqual({ ...deal, deck: [] }, { deck: [], up: [], matched: [], moves: 0 });
});

test('two turned cards are a move: a pair stays up, a miss stays shown until it is turned back', () => {
  let game = dealMemory(inOrder);
  game = turnCard(game, 0);
  assert.deepEqual([game.up, game.moves], [[0], 0]);
  game = turnCard(game, 8);
  assert.deepEqual([game.up, game.matched, game.moves], [[], [0, 8], 1], 'star with star is a pair');
  game = turnCard(game, 1);
  game = turnCard(game, 2);
  assert.deepEqual([game.up, game.moves], [[1, 2], 2], 'bauble and tree: a miss');
  assert.equal(turnCard(game, 3), game, 'no third card while a miss shows');
  game = turnBack(game);
  assert.deepEqual(game.up, []);
  assert.equal(turnCard(game, 0), game, 'a matched card does not turn');
  const one = turnCard(game, 5);
  assert.equal(turnCard(one, 5), one, 'the same card twice is not a move');
});

test('the game is done when all eight pairs are up', () => {
  let game = dealMemory(inOrder);
  for (let card = 0; card < 8; card++) game = turnCard(turnCard(game, card), card + 8);
  assert.equal(memoryDone(game), true);
  assert.equal(game.moves, 8);
  assert.equal(memoryDone(dealMemory(inOrder)), false);
});

test('the arrow keys move between the cards, four to a row, and stop at the edges', () => {
  assert.equal(memoryNeighbour(0, 'ArrowRight'), 1);
  assert.equal(memoryNeighbour(0, 'ArrowDown'), 4);
  assert.equal(memoryNeighbour(5, 'ArrowUp'), 1);
  assert.equal(memoryNeighbour(5, 'ArrowLeft'), 4);
  assert.equal(memoryNeighbour(3, 'ArrowRight'), 3, 'the end of a row');
  assert.equal(memoryNeighbour(4, 'ArrowLeft'), 4);
  assert.equal(memoryNeighbour(13, 'ArrowDown'), 13);
  assert.equal(memoryNeighbour(2, 'ArrowUp'), 2);
  assert.equal(memoryNeighbour(2, 'Enter'), undefined);
});
