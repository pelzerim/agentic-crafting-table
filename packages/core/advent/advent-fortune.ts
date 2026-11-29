/** Day 21, Fortune cookie: twenty fixed fortunes. The day's fortune and the ones seen so far are kept in
 * `advent.giftOptions['fortune-cookie']` (ADVENT-05) as `{ date, fortune, seen }`: the local date, the fortune's index and
 * the indexes already drawn in this round. */
export const FORTUNES: readonly string[] = [
  'Someone is glad you exist. They may not say so until the second mug of punch.',
  'The last biscuit in the tin is yours. Nobody is counting. Everybody is counting.',
  'A warm sock will find you this week.',
  'You will hum a carol you claim not to know.',
  'The tangled lights come apart on the second try. Possibly the third.',
  'An old friend is about to write to you. Beat them to it.',
  'The snow does not mind how you walk in it.',
  'Your tea will still be warm when you remember it. Once.',
  'Someone will laugh at your joke a full minute later.',
  'A small kindness you have forgotten is still at work.',
  'The wrapping paper will be exactly long enough.',
  'A second helping of anything with cinnamon is allowed.',
  'A cat, somewhere, approves of you.',
  'Tonight you and the radiator are on the same side.',
  'Good news is on its way by the slowest possible route.',
  'You will find the sticky tape on the first try. Do not get used to it.',
  'The window is fogged for a reason. Draw on it.',
  'Someone saved you the corner piece.',
  'Rest is not a reward. It is just rest. Have some.',
  'A stranger will hold a door for you, and you will both say thank you.',
];
export type FortuneOptions = { date?: string; fortune?: number; seen: number[] };

const isFortune = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < FORTUNES.length;
/** The saved choices, with anything malformed left out. */
export function fortuneOptions(raw: unknown): FortuneOptions {
  const saved = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const date = typeof saved.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(saved.date) ? saved.date : undefined;
  const fortune = isFortune(saved.fortune) ? saved.fortune : undefined;
  const seen = Array.isArray(saved.seen) ? [...new Set(saved.seen.filter(isFortune))] : [];
  return { ...(date ? { date } : {}), ...(fortune !== undefined ? { fortune } : {}), seen };
}
export function todaysFortune(raw: unknown, today: string): number | undefined {
  const options = fortuneOptions(raw);
  return options.date === today ? options.fortune : undefined;
}
/** Cracking a cookie on `today`: the day's fortune once drawn; otherwise, or with `another`, a fortune not seen in this round,
 * chosen by `random`. When all twenty were seen a new round starts, never with the fortune just shown. */
export function crackCookie(raw: unknown, today: string, random: () => number, { another = false }: { another?: boolean } = {}): FortuneOptions {
  const options = fortuneOptions(raw);
  if (!another && options.date === today && options.fortune !== undefined) return raw as FortuneOptions;
  const unseen = FORTUNES.map((_, index) => index).filter(index => !options.seen.includes(index) && index !== options.fortune);
  const round = unseen.length ? options.seen : [], candidates = unseen.length ? unseen : FORTUNES.map((_, index) => index).filter(index => index !== options.fortune);
  const fortune = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
  return { date: today, fortune, seen: [...round, fortune] };
}
