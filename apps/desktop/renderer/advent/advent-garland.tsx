import { useId, useMemo } from 'react';
import { GARLAND, garlandTile } from './advent-garland.ts';
import type { GarlandPart } from './advent-garland.ts';

const parts = (tile: readonly GarlandPart[]) => tile.map(part => <path key={part.token} d={part.d} style={{ fill: `var(${part.token})` }} />);

/** One garland tile `width` px wide, for a short stretch such as the top of the tool rail. */
export function GarlandTile({ width, seed, className }: { width: number; seed: string; className?: string }) {
  const tile = useMemo(() => garlandTile(width, seed), [width, seed]);
  return <svg className={className} aria-hidden="true" width={width} height={GARLAND.height} viewBox={`0 0 ${width} ${GARLAND.height}`} shapeRendering="crispEdges">{parts(tile)}</svg>;
}

/** A garland as wide as its box, repeating one tile of `tile` px, each tile a swag. */
export function GarlandStrip({ tile: width, seed, className }: { tile: number; seed: string; className?: string }) {
  const tile = useMemo(() => garlandTile(width, seed), [width, seed]), id = useId();
  return <svg className={className} aria-hidden="true" height={GARLAND.height} shapeRendering="crispEdges">
    <defs><pattern id={id} width={width} height={GARLAND.height} patternUnits="userSpaceOnUse">{parts(tile)}</pattern></defs>
    <rect width="100%" height={GARLAND.height} style={{ fill: `url(#${CSS.escape(id)})` }} />
  </svg>;
}
