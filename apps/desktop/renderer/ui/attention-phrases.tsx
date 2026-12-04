import { Fragment } from 'react';
import type { AttentionOutcome } from '../../../../src/graph/attention.ts';

/** Needs me reasons in words, each in the colour of its own outcome, joined by a spaced dot. A neutral
 * reason keeps the ink of the place it is shown in. */
export function AttentionPhrases({ details, outcomes }: { details: readonly string[]; outcomes: readonly (AttentionOutcome | undefined)[] }) {
  return <>{details.map((detail, index) => <Fragment key={detail}>{index > 0 && <span className="attention-phrase-gap"> · </span>}<span className="attention-phrase" data-outcome={outcomes[index]}>{detail}</span></Fragment>)}</>;
}
