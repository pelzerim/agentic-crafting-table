import type { ReactNode } from 'react';
import { spritePaths } from './advent-sprites.ts';
import type { Palette } from './advent-sprites.ts';

/** A pixel sprite of the play gifts: letter rows in a token palette, `scale` screen pixels a sprite pixel (ADVENT-G6). */
export function GiftSprite({ rows, palette, scale, className, mirrored }: { rows: readonly string[]; palette: Palette; scale: number; className?: string; mirrored?: boolean }) {
  const width = Math.max(...rows.map(row => row.length)), padded = rows.map(row => row.padEnd(width, '.'));
  return <svg className={className ? `advent-sprite ${className}` : 'advent-sprite'} viewBox={`0 0 ${width} ${rows.length}`} width={width * scale} height={rows.length * scale}
    shapeRendering="crispEdges" aria-hidden="true" data-mirrored={mirrored || undefined}>
    {spritePaths(padded, palette).map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}
  </svg>;
}

/** The gift window's one status line under the game (ADVENT-G7), read out when it changes. */
export function GiftStatus({ children }: { children: ReactNode }) {
  return <p className="advent-gift-status" aria-live="polite">{children}</p>;
}
/** The gift window's optional footer (ADVENT-G7): a quiet note on the left, 26 px buttons on the right. */
export function GiftFooter({ note, children }: { note?: ReactNode; children?: ReactNode }) {
  return <div className="advent-gift-footer">{note !== undefined && <span className="advent-gift-footer-note">{note}</span>}<span className="advent-gift-footer-space" />{children}</div>;
}
