import { useEffect, useState } from 'react';
import type { BoxView } from '../../../src/resource-plugins/items/remote-box/card.ts';

/** How often the window reads the boxes while something shows them. */
const BOX_REFRESH_MS = 4000;
export const runBoxes = (input: Record<string, unknown>) => window.craftingTable.runtimeRun({ action: 'box.boxes', nodeId: 'boxes', arguments: input as never });

/** The box records, read through the window's box operation while `enabled`; empty otherwise. */
export function useBoxes(enabled: boolean): { boxes: BoxView[]; refresh(): void } {
  const [boxes, setBoxes] = useState<BoxView[]>([]), [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) { setBoxes([]); return; }
    let cancelled = false;
    const read = () => { void runBoxes({ operation: 'list' }).then(list => { if (!cancelled) setBoxes(list as BoxView[]); }, () => {}); };
    read();
    const timer = setInterval(read, BOX_REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [enabled, tick]);
  return { boxes, refresh: () => setTick(value => value + 1) };
}
