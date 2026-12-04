import { formatWhen } from '../../format-when.ts';
import type { ViewChip } from '../../view-header.ts';
import type { JsonObject, ResourceRecord } from '../../types.ts';
import { cardTags } from '../../indicators.ts';
import { mergeWhenReadyCue } from '../../../../packages/provider-runtime/github-status.ts';
import type { MergeWhenReady } from '../../../../packages/provider-runtime/github.ts';
import { othersSpeedLine, speedOf, VALIDATION_SPEEDS } from '../github-rollout/validation-speed.ts';
import type { ValidationSpeed } from '../github-rollout/validation-speed.ts';

/** Auto validate is the default; a pull request opts out by storing `autoValidate: false`. */
export const autoValidates = (resource: Pick<ResourceRecord, 'data'>) => resource.data.autoValidate !== false;
/** Auto validate and the validation speed beside it (VALIDATION-SPEED), with the sentence saying what the speed does and, when `others`, the
 * speed another pull request of its rollouts asks for, is more thorough, the line saying its validations use that. */
export function validationHeader(resource: Pick<ResourceRecord, 'data'>, others?: ValidationSpeed) {
  const speed = speedOf(resource.data), raised = othersSpeedLine(speed, others);
  return { autoValidate: autoValidates(resource), speed, speedTitle: raised ? `${VALIDATION_SPEEDS[speed].note}\n${raised}` : VALIDATION_SPEEDS[speed].note };
}
/** What remounts the open view. Auto validate, the validation speed and what every validation is told are settings of the view itself, so changing them does not. */
export function pullViewIdentity(resource: Pick<ResourceRecord, 'connectionId' | 'data'>) {
  const data = { ...resource.data }; delete data.autoValidate; delete data.validationSpeed; delete data.validationInstructions; delete data.labels;
  return JSON.stringify([resource.connectionId, data]);
}
/** The pull request's GitHub labels as `{ name, color }` for the item data; null removes them when it has none. */
export function labelPatch(pull: { labels?: unknown }): JsonObject {
  const labels = cardTags(pull.labels);
  return { labels: labels.length ? labels.map(label => ({ ...label })) : null };
}

interface PullFacts { number: number; state: string; merged?: boolean; draft?: boolean; changed_files: number; additions: number; deletions: number; updated_at: string }
const REVIEW: Record<string, string> = { approved: '✓ Approved', 'changes-requested': '△ Changes requested', 'checks-failing': '✕ Checks failing', queued: 'In merge queue', open: 'Review required' };

/** Lifecycle chip, one meta line and the one primary action a pull request's state calls for;
 * `mergeWhenReadyMethod` is how GitHub will merge it when ready. */
export function pullHeader(pull: PullFacts | undefined, status: string | undefined, repository: string, now = Date.now(), mergeWhenReadyMethod: MergeWhenReady['method'] = null) {
  const chip: ViewChip | undefined = !pull ? undefined : pull.merged ? { label: 'Merged', tone: 'violet' } : pull.state === 'closed' ? { label: 'Closed', tone: 'red' } : pull.draft ? { label: 'Draft', tone: 'neutral' } : { label: 'Open', tone: 'green' };
  const open = Boolean(pull && !pull.merged && pull.state === 'open');
  const meta = pull ? [`#${pull.number}`, repository, open && !pull.draft ? status === 'merge-when-ready' ? mergeWhenReadyCue(mergeWhenReadyMethod).label : REVIEW[status ?? ''] : undefined,
    `${pull.changed_files} ${pull.changed_files === 1 ? 'file' : 'files'} +${pull.additions} −${pull.deletions}`, `updated ${formatWhen(pull.updated_at, 'relative', now)}`] : [repository];
  const primary = !open || status === 'queued' || status === 'merge-when-ready' ? undefined : status === 'approved' ? 'merge' as const : 'review' as const;
  return { chip, meta, primary };
}
