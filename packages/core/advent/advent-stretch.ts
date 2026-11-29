/** Day 16, Morning stretch: five stretches led by the raccoon, each 20 s, one after another. */
export const STRETCHES = [
  { name: 'Reach for the star', cue: 'Arms up, rise onto your toes, and slowly come down. Again.' },
  { name: 'Side lean', cue: 'One arm over your head, lean the other way. Then switch sides.' },
  { name: 'Shoulder rolls', cue: 'Lift your shoulders to your ears, roll them back and let them drop.' },
  { name: 'Look around', cue: 'Turn your head slowly left, then right. No hurry at all.' },
  { name: 'March in place', cue: 'Knees up, arms swinging. Ten steps on each side.' },
] as const;
export const STRETCH = { seconds: 20, poseSeconds: .7, segments: 10 } as const;
/** `elapsed` is the seconds spent in the current stretch. */
export type StretchState = { step: number; elapsed: number; running: boolean; done: boolean };

export const startStretch = (): StretchState => ({ step: 0, elapsed: 0, running: false, done: false });
const last = STRETCHES.length - 1;
const nextStep = (state: StretchState): StretchState => state.step < last ? { ...state, step: state.step + 1, elapsed: 0 } : { ...state, elapsed: STRETCH.seconds, running: false, done: true };

/** Time passing: only while running; at the end of a stretch the next one starts on its own, after the fifth it is done. */
export function tickStretch(state: StretchState, seconds: number): StretchState {
  if (!state.running) return state;
  const elapsed = state.elapsed + seconds;
  return elapsed >= STRETCH.seconds ? nextStep(state) : { ...state, elapsed };
}
/** The footer's buttons: `main` is Start / Pause / Resume / Again, `skip` moves to the next stretch. */
export function pressStretch(state: StretchState, button: 'main' | 'skip'): StretchState {
  if (button === 'skip') return state.done ? state : nextStep(state);
  return state.done ? { ...startStretch(), running: true } : { ...state, running: !state.running };
}
export const stretchButton = (state: StretchState) => state.done ? 'Again' : state.running ? 'Pause' : state.elapsed > 0 || state.step > 0 ? 'Resume' : 'Start';
export const stretchSegments = (state: StretchState) => state.done ? STRETCH.segments : Math.floor(state.elapsed / STRETCH.seconds * STRETCH.segments);
/** Which of a stretch's two poses shows `elapsed` seconds into it. */
export const stretchPose = (elapsed: number): 0 | 1 => Math.floor(elapsed / STRETCH.poseSeconds) % 2 ? 1 : 0;
