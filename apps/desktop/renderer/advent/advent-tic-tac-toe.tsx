import { useEffect, useState } from 'react';
import { baubleMove, emptyBoard, placeMark, roundResult, scoreRound, starterAfter } from '../../../../packages/core/advent/advent-tic-tac-toe.ts';
import type { Board, Mark, RoundResult } from '../../../../packages/core/advent/advent-tic-tac-toe.ts';
import { Button } from '../ui/button.tsx';
import { GiftFooter, GiftSprite, GiftStatus } from './advent-play.tsx';
import { BAUBLE_PIECE, STAR_PIECE } from './advent-play-sprites.ts';
import type { GiftWindowSpec } from './advent-rules.ts';

const THINKING_MS = 520;
type Round = { board: Board; starter: Mark; turn: Mark; result?: RoundResult };
/** The round on the board and how every finished round ended, which is the score. */
type Game = { round: Round; ended: readonly RoundResult[] };
const newRound = (starter: Mark): Round => ({ board: emptyBoard(), starter, turn: starter });
function move(game: Game, cell: number): Game {
  const board = placeMark(game.round.board, cell, game.round.turn), result = roundResult(board);
  return { round: { ...game.round, board, result, turn: starterAfter(game.round.turn) }, ended: result ? [...game.ended, result] : game.ended };
}
const cellName = (cell: number) => `Row ${Math.floor(cell / 3) + 1}, column ${cell % 3 + 1}`;
function statusLine(round: Round) {
  if (round.result?.kind === 'win') return round.result.winner === 'star' ? <><b>Three stars.</b> You win this one.</> : <><b>Three baubles.</b> Bauble wins this one.</>;
  if (round.result) return <><b>Full board.</b> A draw, which is fair.</>;
  return round.turn === 'star' ? <><b>Your move.</b> You are the star.</> : 'Bauble is thinking…';
}

/** Star against Bauble on sunken 72 px tiles (Day 15). Who starts alternates; the score lasts while the window is open. */
function TicTacToe() {
  const [game, setGame] = useState<Game>(() => ({ round: newRound('star'), ended: [] })), round = game.round;
  const score = game.ended.reduce(scoreRound, { star: 0, bauble: 0, draws: 0 });
  useEffect(() => {
    if (round.result || round.turn !== 'bauble') return;
    const timer = setTimeout(() => setGame(old => old.round.turn === 'bauble' && !old.round.result ? move(old, baubleMove(old.round.board, Math.random)) : old), THINKING_MS);
    return () => clearTimeout(timer);
  }, [round]);
  const line = round.result?.kind === 'win' ? round.result.line : [];
  return <div className="advent-tic-tac-toe">
    <p className="advent-game-score"><span>Star <b>{score.star}</b></span><span>Bauble <b>{score.bauble}</b></span><span>Draws <b>{score.draws}</b></span></p>
    <div className="advent-ttt-board" role="group" aria-label="Board">
      {round.board.map((mark, cell) => <button key={cell} type="button" className="advent-ttt-tile" data-win={line.includes(cell) || undefined}
        aria-label={`${cellName(cell)}, ${mark ?? 'empty'}`} aria-disabled={Boolean(mark) || Boolean(round.result) || round.turn !== 'star' || undefined}
        onClick={() => setGame(old => old.round.board[cell] || old.round.result || old.round.turn !== 'star' ? old : move(old, cell))}>
        {mark && <GiftSprite className="advent-ttt-piece" {...(mark === 'star' ? STAR_PIECE : BAUBLE_PIECE)} scale={4} />}
      </button>)}
    </div>
    <GiftStatus>{statusLine(round)}</GiftStatus>
    <GiftFooter note="Star against Bauble"><Button variant="primary" size="sm" onClick={() => setGame(old => ({ ...old, round: newRound(starterAfter(old.round.starter)) }))}>New round</Button></GiftFooter>
  </div>;
}
export const TIC_TAC_TOE_WINDOW: GiftWindowSpec = { glyph: 'tic-tac-toe', Body: TicTacToe };
