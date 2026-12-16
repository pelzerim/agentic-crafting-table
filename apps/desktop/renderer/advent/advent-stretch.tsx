import { useEffect, useState } from 'react';
import { STRETCH, STRETCHES, pressStretch, startStretch, stretchButton, stretchPose, stretchSegments, tickStretch } from '../../../../packages/core/advent/advent-stretch.ts';
import { Button } from '../ui/button.tsx';
import { GiftFooter, GiftSprite } from './advent-play.tsx';
import { RACCOON_LYING, RACCOON_PALETTE, STRETCH_POSES } from './advent-play-sprites.ts';
import { useReducedMotion } from './advent-rules.ts';
import type { GiftWindowSpec } from './advent-rules.ts';

const TICK_MS = 100;

/** Five stretches of 20 s led by the raccoon on a mat (Day 16): two poses alternating every 0.7 s, a name, a cue and a
 * ten-segment bar; the next starts on its own. Reduced motion: both poses side by side, still. */
function MorningStretch() {
  const [state, setState] = useState(startStretch), still = useReducedMotion(), stretch = STRETCHES[state.step], poses = STRETCH_POSES[state.step];
  useEffect(() => {
    if (!state.running) return;
    let last = performance.now();
    const timer = setInterval(() => { const now = performance.now(), seconds = (now - last) / 1000; last = now; setState(old => tickStretch(old, seconds)); }, TICK_MS);
    return () => clearInterval(timer);
  }, [state.running]);
  const fresh = !state.running && state.step === 0 && state.elapsed === 0, segments = stretchSegments(state);
  return <div className="advent-stretch">
    <div className="advent-stretch-mat advent-well">
      {state.done ? <GiftSprite rows={RACCOON_LYING} palette={RACCOON_PALETTE} scale={8} />
        : still ? <span className="advent-stretch-pair">{poses.map((rows, index) => <GiftSprite key={index} rows={rows} palette={RACCOON_PALETTE} scale={4} />)}</span>
          : <GiftSprite rows={poses[state.running ? stretchPose(state.elapsed) : 0]} palette={RACCOON_PALETTE} scale={8} />}
    </div>
    <p className="advent-stretch-name">{state.done ? 'All five. Well stretched.' : stretch.name}</p>
    <p className="advent-stretch-cue" aria-live="polite">{state.done ? 'The raccoon is having a lie-down. You could have some cocoa.' : fresh ? 'Five short stretches with the raccoon. About two minutes.' : stretch.cue}</p>
    <div className="advent-stretch-bar" aria-hidden="true">{Array.from({ length: STRETCH.segments }, (_, index) => <i key={index} data-on={index < segments || undefined} />)}</div>
    <GiftFooter note={state.done ? 'Done' : `Step ${state.step + 1} of ${STRETCHES.length}`}>
      <Button variant="quiet" size="sm" disabled={state.done} onClick={() => setState(old => pressStretch(old, 'skip'))}>Skip</Button>
      <Button variant="primary" size="sm" onClick={() => setState(old => pressStretch(old, 'main'))}>{stretchButton(state)}</Button>
    </GiftFooter>
  </div>;
}
export const STRETCH_WINDOW: GiftWindowSpec = { glyph: 'raccoon', Body: MorningStretch };
