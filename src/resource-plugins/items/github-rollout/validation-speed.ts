/** How thorough a validation of a pull request's rollouts is (VALIDATION-SPEED). The pull request stores `validationSpeed: 'quick' | 'critical'`
 * beside `autoValidate`; absent means Normal, which asks exactly what a validation asked before speeds existed. */
export type ValidationSpeed = 'quick' | 'normal' | 'critical';
/** The speeds a validation record stores; Normal is stored as nothing. */
export type StoredSpeed = Exclude<ValidationSpeed, 'normal'>;

export interface SpeedRule {
  label: string;
  /** The label where room is short, as in a compact dropdown. */
  short: string;
  /** One line for the speed options: what this speed does. */
  note: string;
  /** How long the agent is told it has: null says there is no limit, undefined says nothing about time. */
  finishWithinMs?: number | null;
  /** How deep the agent is told to check; undefined says nothing about depth. */
  depth?: string;
  /** Replaces the prompt's "do not wait for things that need hours" sentence. */
  longWaits?: string;
  skills: 'none' | 'unmentioned' | 'all';
  /** A requested or running validation that hears nothing from its agent this long has not reported. */
  noReportDeadlineMs: number;
  /** Auto deploy halts when a validation it asked for has no verdict this long after it was requested. */
  verdictDeadlineMs: number;
  /** The reasoning effort a validation agent started for it runs on; undefined keeps the agent's own. */
  effort?: 'low' | 'high';
  /** How a listed validation of this speed is marked. */
  tag?: string;
}

export const VALIDATION_SPEEDS: Readonly<Record<ValidationSpeed, SpeedRule>> = {
  quick: { label: 'Quick', short: 'Quick', note: 'A superficial check within 3 minutes: the deployment finished, the service answers, nothing is obviously broken.',
    finishWithinMs: 3 * 60_000, depth: 'Make a superficial check: the deployment finished, the service answers and nothing is obviously broken. Do no deep log or metric analysis.',
    skills: 'none', noReportDeadlineMs: 6 * 60_000, verdictDeadlineMs: 10 * 60_000, effort: 'low', tag: 'quick check' },
  normal: { label: 'Normal', short: 'Normal', note: 'Validates as before: the agent checks what it judges useful and skips what needs hours.',
    skills: 'unmentioned', noReportDeadlineMs: 15 * 60_000, verdictDeadlineMs: 60 * 60_000 },
  critical: { label: 'Slow and critical', short: 'Critical', note: 'Takes the time it needs and uses every available skill to make sure the rollout is safe.',
    finishWithinMs: null, depth: 'Be thorough: make every check you can, including ones that need waiting, and say what you could not check.',
    longWaits: 'You may wait up to 30 minutes for a signal you need, looking again at least every 30 seconds.',
    skills: 'all', noReportDeadlineMs: 30 * 60_000, verdictDeadlineMs: 120 * 60_000, effort: 'high', tag: 'critical check' },
};
const ORDER: readonly ValidationSpeed[] = ['quick', 'normal', 'critical'];

/** The speed a pull request's data or a validation record holds. */
export const speedOf = (data: { validationSpeed?: unknown } | undefined): ValidationSpeed => data?.validationSpeed === 'quick' || data?.validationSpeed === 'critical' ? data.validationSpeed : 'normal';
/** The value stored for a speed: Normal removes it. */
export const storedSpeed = (speed: ValidationSpeed): StoredSpeed | null => speed === 'normal' ? null : speed;
/** The most thorough of several pull requests' speeds; none is Normal. */
export const thoroughest = (speeds: readonly ValidationSpeed[]): ValidationSpeed => speeds.reduce<ValidationSpeed>((best, speed) => ORDER.indexOf(speed) > ORDER.indexOf(best) ? speed : best, speeds[0] ?? 'normal');
/** “quick check”, “critical check”; nothing for Normal. */
export const speedTag = (speed: ValidationSpeed | undefined) => VALIDATION_SPEEDS[speed ?? 'normal'].tag;
/** The lines a speed adds to the prompt after what to check: its time limit and its depth; none for Normal. */
export function speedPromptLines(speed: ValidationSpeed) {
  const { finishWithinMs, depth } = VALIDATION_SPEEDS[speed];
  const time = finishWithinMs === null ? 'There is no time limit: take the time you need.' : finishWithinMs === undefined ? undefined : `Finish this validation within ${waitText(finishWithinMs)}.`;
  return [time, depth].filter((line): line is string => Boolean(line));
}
/** How many skill names a Slow and critical prompt lists at most. */
export const SKILLS_LISTED = 50;
/** The skills line of the prompt: none for Quick, nothing for Normal; for Slow and critical the first `SKILLS_LISTED` of `names` in code-point
 * order and how many more exist, or, when the skills could not be listed (`names` undefined), every skill that applies. */
export function skillsLine(speed: ValidationSpeed, names: readonly string[] | undefined) {
  const rule = VALIDATION_SPEEDS[speed].skills;
  if (rule === 'none') return 'Use no skills for this validation.';
  if (rule === 'unmentioned') return undefined;
  if (!names) return 'Use every skill you have that applies to verifying a rollout.';
  const sorted = [...new Set(names)].sort(), more = sorted.length - SKILLS_LISTED;
  return sorted.length ? `Skills available to you: ${sorted.slice(0, SKILLS_LISTED).join(', ')}${more > 0 ? `, and ${more} more not listed here` : ''}. Use each one that applies to verifying a rollout.` : 'No skills were found for you here; check without them.';
}
/** The line saying another pull request of the rollout asks for `others`, which its validations then use; nothing when `own` is as thorough. */
export const othersSpeedLine = (own: ValidationSpeed, others: ValidationSpeed | undefined) =>
  others && ORDER.indexOf(others) > ORDER.indexOf(own) ? `Another pull request of this rollout asks for ${VALIDATION_SPEEDS[others].label}; its validations use that.` : undefined;
/** “10 minutes”, “an hour”, “2 hours”. */
export function waitText(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes % 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  return minutes === 60 ? 'an hour' : `${minutes / 60} hours`;
}
/** The speed options, slowest last, each with what it does. */
export const speedChoices = () => ORDER.map(id => ({ id, label: VALIDATION_SPEEDS[id].label, note: VALIDATION_SPEEDS[id].note }));
