import { useMemo } from 'react';
import { SNOW_CAP, snowCap, snowCapPaths } from './snow-caps.ts';

/** Day 20, Snow on cards: the cap on a card's top edge, drawn beside the card's face (whose clip would cut it) and lifted
 * above it, scaled with the card. No pointer, no layout. The card mounts it only while the gift may draw, and leaves it out at icon zoom and on an open item's view. */
export function SnowCap({ id, width, scale }: { id: string; width: number; scale: number }) {
  const paths = useMemo(() => snowCapPaths(snowCap(id, width)), [id, width]);
  const height = SNOW_CAP.highest * SNOW_CAP.pixel;
  return <svg className="advent-snow-cap" aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} shapeRendering="crispEdges"
    style={{ transform: `scale(${scale}) translateY(-100%)` }}>
    <path d={paths.body} style={{ fill: `var(${SNOW_CAP.body})` }} />
    <path d={paths.edge} style={{ fill: `var(${SNOW_CAP.edge})` }} />
  </svg>;
}
