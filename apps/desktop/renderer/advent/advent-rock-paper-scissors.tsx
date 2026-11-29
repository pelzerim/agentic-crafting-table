import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { HANDS, kitPick, playThrow, throwResult } from '../../../../packages/core/advent/advent-rock-paper-scissors.ts';
import type { Hand, RockPaperScissorsScore } from '../../../../packages/core/advent/advent-rock-paper-scissors.ts';
import { Button } from '../ui/button.tsx';
import { GiftFooter, GiftSprite, GiftStatus } from './advent-play.tsx';
import { MITTENS, MITTEN_PALETTES } from './advent-play-sprites.ts';
import { useReducedMotion } from './advent-rules.ts';
import type { GiftWindowSpec } from './advent-rules.ts';

const NAMES: Readonly<Record<Hand, string>> = { rock: 'Rock', paper: 'Paper', scissors: 'Scissors' };
const COUNT = ['Rock…', 'Rock, paper…', 'Rock, paper, scissors!'], WORD_MS = 360, SHOW_MS = 1100;

function throwLine(mine: Hand, theirs: Hand, score: RockPaperScissorsScore, match: 'you' | 'kit' | undefined): ReactNode {
  if (match === 'you') return <><b>You win, {score.you} to {score.kit}.</b> The Kit wants a rematch.</>;
  if (match === 'kit') return <><b>The Kit wins, {score.kit} to {score.you}.</b> It is very pleased with itself.</>;
  if (mine === theirs) return <><b>{NAMES[mine]} and {theirs}.</b> Mittens match, go again.</>;
  return throwResult(mine, theirs) === 'you' ? <><b>{NAMES[mine]} beats {theirs}.</b> Point to you.</> : <><b>{NAMES[theirs]} beats {mine}.</b> Point to the Kit.</>;
}

/** Two knitted mittens face each other (Day 18): a pick bobs both three times while the count is said, then both show; the
 * Kit picks at random; first to three, and the next pick starts over. Reduced motion: the result at once. */
function RockPaperScissors() {
  const still = useReducedMotion(), timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [score, setScore] = useState<RockPaperScissorsScore>({ you: 0, kit: 0 }), [shown, setShown] = useState<{ mine: Hand; theirs: Hand }>();
  const [status, setStatus] = useState<ReactNode>('Pick a mitten.'), [shaking, setShaking] = useState(false);
  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  useEffect(() => clear, []);
  const pick = (mine: Hand) => {
    if (shaking) return;
    const theirs = kitPick(Math.random), played = playThrow(score, mine, theirs);
    const reveal = () => { setShaking(false); setShown({ mine, theirs }); setScore(played.score); setStatus(throwLine(mine, theirs, played.score, played.match)); };
    setShown(undefined);
    if (still) { reveal(); return; }
    setShaking(true);
    timers.current = [...COUNT.map((word, index) => setTimeout(() => setStatus(word), index * WORD_MS)), setTimeout(reveal, SHOW_MS)];
  };
  const startOver = () => { clear(); setShaking(false); setShown(undefined); setScore({ you: 0, kit: 0 }); setStatus('Pick a mitten.'); };
  return <div className="advent-rps">
    <div className="advent-rps-arena advent-well">
      <div className="advent-rps-hand" data-shaking={shaking || undefined}><span className="advent-rps-who">You <b>{score.you}</b></span>
        <span className="advent-rps-pic"><GiftSprite rows={MITTENS[shown?.mine ?? 'rock']} palette={MITTEN_PALETTES.you} scale={6} /></span></div>
      <span className="advent-rps-versus">vs</span>
      <div className="advent-rps-hand" data-shaking={shaking || undefined}><span className="advent-rps-who">Kit <b>{score.kit}</b></span>
        <span className="advent-rps-pic"><GiftSprite rows={MITTENS[shown?.theirs ?? 'rock']} palette={MITTEN_PALETTES.kit} scale={6} mirrored /></span></div>
    </div>
    <GiftStatus>{status}</GiftStatus>
    <div className="advent-rps-picks">{HANDS.map(hand => <Button key={hand} className="advent-rps-pick" aria-disabled={shaking || undefined} onClick={() => pick(hand)}>
      <GiftSprite rows={MITTENS[hand]} palette={MITTEN_PALETTES.you} scale={2} /><span>{NAMES[hand]}</span></Button>)}</div>
    <GiftFooter note="First to three"><Button variant="quiet" size="sm" onClick={startOver}>Start over</Button></GiftFooter>
  </div>;
}
export const ROCK_PAPER_SCISSORS_WINDOW: GiftWindowSpec = { glyph: 'mitten', Body: RockPaperScissors };
