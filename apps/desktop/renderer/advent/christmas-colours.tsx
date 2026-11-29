import { memo, useContext, useMemo } from 'react';
import type { CSSProperties } from 'react';
import { christmasColoured, setChristmasColoured } from '../../../../packages/core/advent/advent.ts';
import { AdventContext, useAdventGift } from './advent-gifts.tsx';
import { spritePaths } from './advent-sprites.ts';
import { SMALL_PRESENTS, christmasEdge } from './christmas-colours.ts';

const PLOT_GIFT = 'christmas-plot-colour', PROJECT_GIFT = 'christmas-project-colour', NONE: ReadonlySet<string> = new Set();
type Point = { x: number; y: number };
/** A Christmas plot's patch and sign: the Advent red in place of its colour. */
export const CHRISTMAS_PLOT_STYLE = { '--act-plot-hue': 'var(--act-advent-red)', '--act-plot-tone': 'var(--act-advent-red)' } as CSSProperties;
export const CHRISTMAS_FIELD = 'var(--act-advent-green)', CHRISTMAS_TITLE = 'var(--act-advent-red)';

/** Days 5 and 7: the plots and projects shown in Christmas colours (in effect and on the map, also while an item is open,
 * since it is a colour choice), whether Christmas is offered among the colours (in effect), and how to choose it. */
export function useChristmasColours() {
  const scene = useContext(AdventContext), plot = useAdventGift(PLOT_GIFT, { whileItemOpen: true }), project = useAdventGift(PROJECT_GIFT, { whileItemOpen: true });
  const plotIds = plot.mayDraw && scene.advent ? [...christmasColoured(scene.advent, PLOT_GIFT)].sort().join('\n') : '';
  const projectIds = project.mayDraw && scene.advent ? [...christmasColoured(scene.advent, PROJECT_GIFT)].sort().join('\n') : '';
  const plots = useMemo(() => plotIds ? new Set(plotIds.split('\n')) : NONE, [plotIds]);
  const projects = useMemo(() => projectIds ? new Set(projectIds.split('\n')) : NONE, [projectIds]);
  const savedProjects = scene.advent ? christmasColoured(scene.advent, PROJECT_GIFT) : NONE;
  return {
    plots, projects, offerPlot: plot.inEffect, offerProject: project.inEffect,
    /** Whether a project was painted Christmas, shown or not: what the project form starts from. */
    projectChosen: (id: string) => savedProjects.has(id),
    setPlot: (id: string, on: boolean) => scene.changeAdvent(advent => setChristmasColoured(advent, PLOT_GIFT, id, on)),
    setProject: (id: string, on: boolean) => scene.changeAdvent(advent => setChristmasColoured(advent, PROJECT_GIFT, id, on)),
  };
}

function ChristmasEdge({ outline, seed, cell, count }: { outline: readonly Point[]; seed: string; cell: number; count: number }) {
  const { parts, presents } = christmasEdge(outline, seed, cell, count);
  return <>{parts.map(part => <path key={part.token} d={part.d} style={{ fill: `var(${part.token})` }} />)}
    {presents.map(placed => <g key={`${placed.corner.x},${placed.corner.y}`} transform={`translate(${placed.x} ${placed.y}) scale(2)`}>
      {spritePaths(SMALL_PRESENTS[placed.present].rows, SMALL_PRESENTS[placed.present].palette).map(path => <path key={path.token} d={path.d} style={{ fill: `var(${path.token})` }} />)}</g>)}</>;
}

/** The garlands and presents of Christmas plots (two presents) and projects (three), on the map's ground after the fields,
 * under the links and cards. World px; no pointer. */
export const ChristmasEdges = memo(function ChristmasEdges({ plots, projects, cell }: { plots: readonly { id: string; outline: readonly Point[] }[]; projects: readonly { id: string; outline: readonly Point[] }[]; cell: number }) {
  if (!plots.length && !projects.length) return null;
  return <svg className="advent-christmas-edges" aria-hidden="true" shapeRendering="crispEdges">
    {projects.map(project => <g key={project.id} data-christmas-project={project.id}><ChristmasEdge outline={project.outline} seed={project.id} cell={cell} count={3} /></g>)}
    {plots.map(plot => <g key={plot.id} data-christmas-plot={plot.id}><ChristmasEdge outline={plot.outline} seed={plot.id} cell={cell} count={2} /></g>)}
  </svg>;
});
