/** Day 15, Tic-tac-toe: the person plays the star against Bauble on a 3×3 board, cells 0 to 8 row by row. */
export type Mark = 'star' | 'bauble';
export type Board = readonly (Mark | null)[];
export type RoundResult = { kind: 'win'; winner: Mark; line: readonly number[] } | { kind: 'draw' };
export type TicTacToeScore = { star: number; bauble: number; draws: number };

export const LINES: readonly (readonly number[])[] = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const CORNERS = [0, 2, 6, 8], CENTRE = 4;
/** How often Bauble, with nothing to win or block, makes a weaker move: about one time in five. */
export const BAUBLE_SLIP = .2;

export const emptyBoard = (): Board => Array.from({ length: 9 }, () => null);
export function placeMark(board: Board, cell: number, mark: Mark): Board {
  if (board[cell] !== null) throw new Error(`Cell ${cell} is taken`);
  return board.map((old, index) => index === cell ? mark : old);
}
export function roundResult(board: Board): RoundResult | undefined {
  const line = LINES.find(([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c]);
  if (line) return { kind: 'win', winner: board[line[0]]!, line };
  return board.every(Boolean) ? { kind: 'draw' } : undefined;
}
const freeCells = (board: Board) => board.flatMap((cell, index) => cell ? [] : [index]);
const pick = (cells: readonly number[], random: () => number) => cells[Math.min(cells.length - 1, Math.floor(random() * cells.length))];
const completing = (board: Board, mark: Mark) => freeCells(board).find(cell => roundResult(placeMark(board, cell, mark))?.kind === 'win');

/** Bauble's cell: a win when it has one, a block when the star has one, otherwise the centre, then a corner, then any cell;
 * one time in five (by `random`) any free cell instead. */
export function baubleMove(board: Board, random: () => number): number {
  const must = completing(board, 'bauble') ?? completing(board, 'star');
  if (must !== undefined) return must;
  const free = freeCells(board);
  if (random() < BAUBLE_SLIP) return pick(free, random);
  if (board[CENTRE] === null) return CENTRE;
  const corners = CORNERS.filter(cell => board[cell] === null);
  return pick(corners.length ? corners : free, random);
}
export const starterAfter = (starter: Mark): Mark => starter === 'star' ? 'bauble' : 'star';
export function scoreRound(score: TicTacToeScore, result: RoundResult): TicTacToeScore {
  return result.kind === 'draw' ? { ...score, draws: score.draws + 1 } : { ...score, [result.winner]: score[result.winner] + 1 };
}
