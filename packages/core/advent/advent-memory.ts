/** Day 22, Memory: sixteen cards, eight pairs of Christmas glyphs, four to a row. */
export const MEMORY_PAIRS = [
  { glyph: 'star', name: 'Star' }, { glyph: 'bauble', name: 'Bauble' }, { glyph: 'tree', name: 'Tree' }, { glyph: 'snowflake', name: 'Snowflake' },
  { glyph: 'gift', name: 'Present' }, { glyph: 'candle', name: 'Candle' }, { glyph: 'mitten', name: 'Mitten' }, { glyph: 'bell', name: 'Bell' },
] as const;
export type MemoryGlyph = typeof MEMORY_PAIRS[number]['glyph'];
/** `up` holds the cards turned and not yet matched, at most two; a miss stays up until `turnBack`. */
export type MemoryGame = { deck: readonly MemoryGlyph[]; up: readonly number[]; matched: readonly number[]; moves: number };
export const MEMORY_COLUMNS = 4;
/** How long a miss stays shown before it turns back. */
export const MISS_SHOWN_MS = 900;

/** A new game: the sixteen cards shuffled by `random` (Fisher–Yates). */
export function dealMemory(random: () => number): MemoryGame {
  const deck: MemoryGlyph[] = [...MEMORY_PAIRS, ...MEMORY_PAIRS].map(pair => pair.glyph);
  for (let index = deck.length - 1; index > 0; index--) {
    const other = Math.min(index, Math.floor(random() * (index + 1)));
    [deck[index], deck[other]] = [deck[other], deck[index]];
  }
  return { deck, up: [], matched: [], moves: 0 };
}
/** Turns a card. The second card of a turn is a move: a pair joins `matched`, a miss stays in `up`. A matched card, the
 * card already up, or a third card while a miss shows changes nothing. */
export function turnCard(game: MemoryGame, card: number): MemoryGame {
  if (card < 0 || card >= game.deck.length || game.up.length >= 2 || game.up.includes(card) || game.matched.includes(card)) return game;
  const up = [...game.up, card];
  if (up.length < 2) return { ...game, up };
  const [first, second] = up, moves = game.moves + 1;
  return game.deck[first] === game.deck[second] ? { ...game, up: [], matched: [...game.matched, first, second], moves } : { ...game, up, moves };
}
export const turnBack = (game: MemoryGame): MemoryGame => game.up.length === 2 ? { ...game, up: [] } : game;
export const memoryDone = (game: MemoryGame) => game.matched.length === game.deck.length;

/** The card an arrow key moves to from `card`, staying put at an edge; undefined for any other key. */
export function memoryNeighbour(card: number, key: string, count = 16): number | undefined {
  const column = card % MEMORY_COLUMNS;
  switch (key) {
    case 'ArrowRight': return column < MEMORY_COLUMNS - 1 && card + 1 < count ? card + 1 : card;
    case 'ArrowLeft': return column > 0 ? card - 1 : card;
    case 'ArrowDown': return card + MEMORY_COLUMNS < count ? card + MEMORY_COLUMNS : card;
    case 'ArrowUp': return card - MEMORY_COLUMNS >= 0 ? card - MEMORY_COLUMNS : card;
    default: return undefined;
  }
}
