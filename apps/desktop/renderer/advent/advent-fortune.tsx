import { useRef, useState } from 'react';
import { FORTUNES, crackCookie, fortuneOptions, todaysFortune } from '../../../../packages/core/advent/advent-fortune.ts';
import type { FortuneOptions } from '../../../../packages/core/advent/advent-fortune.ts';
import { localDate } from '../../../../packages/core/reminders.ts';
import { Button } from '../ui/button.tsx';
import { GiftFooter, GiftSprite } from './advent-play.tsx';
import { COOKIE } from './advent-play-sprites.ts';
import type { GiftWindowProps, GiftWindowSpec } from './advent-rules.ts';

/** A pixel fortune cookie (Day 21): hover wobbles it, a click or Enter cracks it in two and a slip slides out with the day's
 * fortune, which stays the same that day; Another cookie draws one not yet seen. */
function FortuneCookie({ now, options, saveOptions }: GiftWindowProps) {
  const today = localDate(now.getTime()), cookie = useRef<HTMLButtonElement>(null);
  const [written, setWritten] = useState<FortuneOptions>(), [whole, setWhole] = useState(false);
  const fortune = whole ? undefined : todaysFortune(written ?? options, today);
  const crack = () => {
    if (fortune !== undefined) return;
    const next = crackCookie(written ?? fortuneOptions(options), today, Math.random, { another: whole });
    setWritten(next); setWhole(false); saveOptions(() => next);
  };
  const another = () => { setWhole(true); cookie.current?.focus(); };
  return <div className="advent-fortune">
    <div className="advent-fortune-zone">
      <button ref={cookie} type="button" className="advent-cookie" data-cracked={fortune !== undefined || undefined} aria-label={fortune === undefined ? 'Crack the fortune cookie' : 'Cracked fortune cookie'} onClick={crack}>
        <span className="advent-cookie-half" data-half="left"><GiftSprite {...COOKIE} scale={6} /></span>
        <span className="advent-cookie-half" data-half="right"><GiftSprite {...COOKIE} scale={6} /></span>
      </button>
      <div className="advent-fortune-slip" role="status" aria-live="polite" data-shown={fortune !== undefined || undefined}>
        {fortune !== undefined && <>{FORTUNES[fortune]}<span className="advent-fortune-number">Fortune {fortune + 1} of {FORTUNES.length}</span></>}
      </div>
    </div>
    <p className="advent-fortune-hint" hidden={fortune !== undefined}>Click the cookie to crack it.</p>
    <GiftFooter note={fortune === undefined ? 'Twenty fortunes inside' : 'Today’s fortune'}>
      {fortune !== undefined && <Button size="sm" onClick={another}>Another cookie</Button>}
    </GiftFooter>
  </div>;
}
export const FORTUNE_WINDOW: GiftWindowSpec = { glyph: 'fortune-cookie', Body: FortuneCookie };
