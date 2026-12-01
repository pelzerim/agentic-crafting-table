import { useContext } from 'react';
import { boxStrip } from '../../../src/resource-plugins/items/remote-box/card.ts';
import type { BoxStrip, BoxView } from '../../../src/resource-plugins/items/remote-box/card.ts';
import { BoxWaitScene, WorkingAnimalContext, boxWaitStyle } from './working-mark.tsx';

/** The strip a box's wait draws in its agent's view, or undefined while Settings → Map → Working leaves a box's waits off. */
export function useBoxStrip(box: BoxView | undefined) {
  const { boxWaits } = useContext(WorkingAnimalContext);
  return boxWaits && box ? boxStrip(box) : undefined;
}

/** The opened agent's strip above the box's text (BOX-MAP-08): the wait drawn larger and, for a create or a move, a post per
 * step with its name under it: finished ones in ink, the current one in the accent, later ones dim. */
export function BoxWaitStrip({ strip }: { strip: BoxStrip }) {
  const posts = strip.posts ?? [], done = strip.done ?? 0;
  return <div className="box-wait-strip" style={boxWaitStyle}>
    <div className="box-wait-field" aria-hidden="true">
      <BoxWaitScene key={`${strip.pose} ${done}`} pose={strip.pose} done={done} total={posts.length || 1} rain={strip.pose === 'creating'} />
      {posts.slice(1).map((post, index) => <span key={post} className="box-wait-post" data-done={index + 1 <= done || undefined} style={{ left: `${(index + 1) / posts.length * 100}%` }} />)}
    </div>
    {posts.length > 0 && <ol className="box-wait-steps" aria-label="Steps" style={{ gridTemplateColumns: `repeat(${posts.length}, minmax(0, 1fr))` }}>
      {posts.map((post, index) => <li key={post} data-done={index < done || undefined} aria-current={index === done ? 'step' : undefined}>{post}</li>)}</ol>}
  </div>;
}
