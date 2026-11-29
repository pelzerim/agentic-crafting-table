/** Day 2, Snow: slow flakes behind the cards. The pixels and the motion live here; `snowfall.tsx` draws them. */
export const SNOW = {
  /** One flake per this many square pixels of map view, up to `maxFlakes`. */
  pixelsPerFlake: 9_000, maxFlakes: 200,
  /** Fall speeds in px per second, and the sideways sway in px per second. */
  slowest: 10, fastest: 22, drift: 6,
  /** The longest step a frame takes, in seconds, so a window shown again does not throw the flakes. */
  longestStep: .1,
} as const;
export type Flake = { x: number; y: number; speed: number; size: 2 | 4; phase: number };

const flakeAt = (x: number, y: number, random: () => number): Flake => ({
  x, y, speed: SNOW.slowest + random() * (SNOW.fastest - SNOW.slowest), size: random() < .7 ? 2 : 4, phase: random() * Math.PI * 2,
});
export function createSnow(width: number, height: number, random: () => number): Flake[] {
  const count = Math.min(SNOW.maxFlakes, Math.round(width * height / SNOW.pixelsPerFlake));
  return Array.from({ length: count }, () => flakeAt(random() * width, random() * height, random));
}
/** The flakes `seconds` later: down by their speed, swaying sideways; one that left the bottom starts again above the top. */
export function stepSnow(flakes: readonly Flake[], seconds: number, width: number, height: number, random: () => number): Flake[] {
  const step = Math.min(seconds, SNOW.longestStep);
  return flakes.map(flake => {
    const y = flake.y + flake.speed * step;
    if (y > height) return { ...flake, x: random() * width, y: -flake.size };
    const phase = flake.phase + step;
    return { ...flake, y, phase, x: flake.x + Math.sin(phase) * SNOW.drift * step };
  });
}
/** What lies still under reduced motion: the big flakes where they are. */
export function stillSnow(flakes: readonly Flake[]): Flake[] { return flakes.filter(flake => flake.size === 4); }
