/** Day 18, Rock paper scissors: the person's red mitten against the Kit's blue one, first to three. */
export const HANDS = ['rock', 'paper', 'scissors'] as const;
export type Hand = typeof HANDS[number];
export type ThrowResult = 'you' | 'kit' | 'tie';
export type RockPaperScissorsScore = { you: number; kit: number };
export const FIRST_TO = 3;
const BEATS: Readonly<Record<Hand, Hand>> = { rock: 'scissors', paper: 'rock', scissors: 'paper' };

export const throwResult = (mine: Hand, theirs: Hand): ThrowResult => mine === theirs ? 'tie' : BEATS[mine] === theirs ? 'you' : 'kit';
export const kitPick = (random: () => number): Hand => HANDS[Math.min(HANDS.length - 1, Math.floor(random() * HANDS.length))];

/** One throw: a point to its winner, `match` once someone reaches three. A throw after a finished match starts at nought all. */
export function playThrow(score: RockPaperScissorsScore, mine: Hand, theirs: Hand): { score: RockPaperScissorsScore; result: ThrowResult; match: 'you' | 'kit' | undefined } {
  const start = score.you >= FIRST_TO || score.kit >= FIRST_TO ? { you: 0, kit: 0 } : score, result = throwResult(mine, theirs);
  const next = result === 'tie' ? start : { ...start, [result]: start[result] + 1 };
  return { score: next, result, match: next.you >= FIRST_TO ? 'you' : next.kit >= FIRST_TO ? 'kit' : undefined };
}
