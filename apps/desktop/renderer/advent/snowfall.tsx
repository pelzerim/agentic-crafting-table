import { useEffect, useRef } from 'react';
import { useStore, useViewport } from '@xyflow/react';
import { createSnow, stepSnow, stillSnow } from './snowfall.ts';
import type { Flake } from './snowfall.ts';
import { useReducedMotion } from './advent-rules.ts';
import { useColorScheme } from '../color-scheme.ts';

const FRAME_MS = 1000 / 30;

/** Day 2, Snow: one canvas in the map's viewport under the cards, kept over the visible map and drawn in screen pixels, so
 * flakes fall over the ground behind the cards. No layout and no pointer; at most 30 frames a second; under reduced motion a
 * few flakes lie still. The map draws it only while the gift may draw (ADVENT-G3). */
export function SnowLayer() {
  const canvas = useRef<HTMLCanvasElement>(null), { x, y, zoom } = useViewport();
  const width = useStore(state => state.width), height = useStore(state => state.height), still = useReducedMotion(), scheme = useColorScheme();
  useEffect(() => {
    const element = canvas.current, context = element?.getContext('2d');
    if (!element || !context || !width || !height) return;
    const scale = devicePixelRatio || 1;
    element.width = Math.round(width * scale); element.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    // The flake colour is read once, and again when the colour scheme changes, never on every frame.
    const colour = getComputedStyle(element).color;
    let flakes: Flake[] = createSnow(width, height, Math.random), frame = 0, last = 0;
    const draw = (shown: readonly Flake[]) => {
      context.clearRect(0, 0, width, height);
      context.fillStyle = colour;
      for (const flake of shown) context.fillRect(Math.round(flake.x / 2) * 2, Math.round(flake.y / 2) * 2, flake.size, flake.size);
    };
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      if (time - last < FRAME_MS) return;
      flakes = stepSnow(flakes, last ? (time - last) / 1000 : 0, width, height, Math.random);
      last = time;
      draw(flakes);
    };
    if (still) draw(stillSnow(flakes));
    else frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [width, height, still, scheme]);
  return <canvas ref={canvas} className="advent-snow" aria-hidden="true" style={{ left: -x / zoom, top: -y / zoom, width: width / zoom, height: height / zoom }} />;
}
