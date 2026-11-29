import { Fragment, useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { useOnViewportChange, useStore, useStoreApi } from '@xyflow/react';
import type { InternalNode } from '@xyflow/react';
import { fairyBulbs, fairyLinks, fairyPhases } from './fairy-lights.ts';

type Point = { x: number; y: number };
let lit: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const light = (links: ReadonlySet<string>) => { lit = links; listeners.forEach(listener => listener()); };
const centre = (node: InternalNode) => ({ x: node.internals.positionAbsolute.x + (node.measured.width ?? 0) / 2, y: node.internals.positionAbsolute.y + (node.measured.height ?? 0) / 2 });

/** Day 12, Fairy lights: which links carry lights (`fairyLinks`), worked out again when the map stops moving or its links
 * change, never during a pan. Mounted only while the gift may draw. */
export function FairyLightsInView() {
  const store = useStoreApi(), edges = useStore(state => state.edges);
  const allot = useCallback(() => {
    const { nodeLookup, transform: [x, y, zoom], width, height } = store.getState();
    const links = edges.flatMap(edge => { const from = nodeLookup.get(edge.source), to = nodeLookup.get(edge.target); return from && to ? [{ id: edge.id, from: centre(from), to: centre(to) }] : []; });
    light(fairyLinks(links, { x: -x / zoom, y: -y / zoom, width: width / zoom, height: height / zoom }));
  }, [edges, store]);
  useEffect(() => { allot(); return () => light(new Set()); }, [allot]);
  useOnViewportChange({ onEnd: allot });
  return null;
}

/** Day 12, Fairy lights on one link: a 2 px cap on the wire and a 4 px bulb under it every 18 px, in four groups that each
 * dim at their own pace. Inside the edge's group, so a concealed or muted link hides its lights with it; nothing on a link the
 * map gave no lights. */
export function FairyLights({ id, from, to }: { id: string; from: Point; to: Point }) {
  const shown = useSyncExternalStore(subscribe, () => lit.has(id));
  const bulbs = useMemo(() => shown ? fairyBulbs(from, to) : [], [shown, from.x, from.y, to.x, to.y]), phases = useMemo(() => fairyPhases(id), [id]);
  if (!bulbs.length) return null;
  return <g className="advent-fairy-lights" aria-hidden="true" shapeRendering="crispEdges">{phases.map((phase, group) =>
    <g key={group} style={{ '--bulb-period': `${phase.period.toFixed(2)}s`, '--bulb-delay': `${phase.delay.toFixed(2)}s` } as CSSProperties}>
      {bulbs.filter(bulb => bulb.group === group).map(bulb => <Fragment key={`${bulb.x},${bulb.y}`}>
        <rect x={bulb.x - 1} y={bulb.y} width={2} height={2} style={{ fill: 'var(--act-advent-bulb-cap)' }} />
        <rect x={bulb.x - 2} y={bulb.y + 2} width={4} height={4} style={{ fill: `var(${bulb.token})` }} />
      </Fragment>)}
    </g>)}</g>;
}
