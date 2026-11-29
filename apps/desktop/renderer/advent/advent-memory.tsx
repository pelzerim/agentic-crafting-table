import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { MEMORY_PAIRS, MISS_SHOWN_MS, dealMemory, memoryDone, memoryNeighbour, turnBack, turnCard } from '../../../../packages/core/advent/advent-memory.ts';
import type { MemoryGlyph } from '../../../../packages/core/advent/advent-memory.ts';
import { ItemIcon } from '../icons.tsx';
import { Button } from '../ui/button.tsx';
import { GiftFooter, GiftStatus } from './advent-play.tsx';
import { MEMORY_TONES } from './advent-play-sprites.ts';
import type { GiftWindowSpec } from './advent-rules.ts';

const NAMES = Object.fromEntries(MEMORY_PAIRS.map(pair => [pair.glyph, pair.name])) as Record<MemoryGlyph, string>;
const START = 'Turn two cards. Find the eight pairs.';
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** Sixteen 64 px cards, eight pairs of Christmas glyphs (Day 22): two turn, a pair stays up on the accent background, a miss
 * turns back after 0.9 s; the arrow keys move between the cards; cards flip in four steps, at once under reduced motion. */
function Memory() {
  const [game, setGame] = useState(() => dealMemory(Math.random)), [status, setStatus] = useState<ReactNode>(START), cards = useRef<(HTMLButtonElement | null)[]>([]);
  const missing = game.up.length === 2;
  useEffect(() => {
    if (!missing) return;
    const timer = setTimeout(() => setGame(turnBack), MISS_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [missing]);
  const turn = (card: number) => {
    const next = turnCard(game, card);
    if (next === game) return;
    setGame(next);
    if (next.moves === game.moves) return;
    const found = next.matched.length / 2;
    if (next.up.length === 2) setStatus('Not a pair.');
    else if (memoryDone(next)) setStatus(<><b>All eight pairs</b> in {plural(next.moves, 'move')}.</>);
    else setStatus(<><b>{NAMES[next.deck[card]]}s.</b> {plural(MEMORY_PAIRS.length - found, 'pair')} to go.</>);
  };
  const shuffle = () => { setGame(dealMemory(Math.random)); setStatus(START); };
  return <div className="advent-memory">
    <div className="advent-memory-cards" role="group" aria-label="Memory cards">
      {game.deck.map((glyph, card) => {
        const up = game.up.includes(card) || game.matched.includes(card);
        return <button key={card} ref={element => { cards.current[card] = element; }} type="button" className="advent-memory-card" data-up={up || undefined} data-matched={game.matched.includes(card) || undefined}
          aria-label={`Card ${card + 1}, ${up ? NAMES[glyph] : 'face down'}`} onClick={() => turn(card)}
          onKeyDown={event => { const to = memoryNeighbour(card, event.key, game.deck.length); if (to !== undefined) { event.preventDefault(); cards.current[to]?.focus(); } }}>
          <span className="advent-memory-face" data-side="back"><ItemIcon icon="star" /></span>
          <span className="advent-memory-face" data-side="front" style={{ color: `var(${MEMORY_TONES[glyph]})` }}><ItemIcon icon={glyph} /></span>
        </button>;
      })}
    </div>
    <GiftStatus>{status}</GiftStatus>
    <GiftFooter note={plural(game.moves, 'move')}><Button variant="primary" size="sm" onClick={shuffle}>Shuffle</Button></GiftFooter>
  </div>;
}
export const MEMORY_WINDOW: GiftWindowSpec = { glyph: 'memory-cards', Body: Memory };
