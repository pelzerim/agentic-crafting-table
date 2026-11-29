import { useEffect, useRef, useState } from 'react';
import { adventSeason } from '../../../../packages/core/advent/advent.ts';
import { COCOA_REMINDER_ID, cocoaKeeperWrite, cocoaOptions } from '../../../../packages/core/advent/advent-cocoa.ts';
import { ItemIcon } from '../icons.tsx';
import { GiftSprite } from './advent-play.tsx';
import { CUP_PALETTE, CUP_STEP_MS, cupFrame } from './advent-play-sprites.ts';
import { adventNow } from './advent-now.ts';
import { changeGiftOptions, updateAdvent } from './advent-write.ts';
import { useReducedMotion, useWindowHidden } from './advent-rules.ts';
import type { AdventGiftModule, GiftKeeperProps } from './advent-rules.ts';

const BLINK_EVERY = 10;
/** Steps on while `moving`, the window shows and motion is allowed; otherwise stays on its first step. */
function useStep(moving: boolean, ms: number) {
  const [step, setStep] = useState(0), still = useReducedMotion(), hidden = useWindowHidden(), on = moving && !still && !hidden;
  useEffect(() => {
    if (!on) { setStep(0); return; }
    const timer = setInterval(() => setStep(old => old + 1), ms);
    return () => clearInterval(timer);
  }, [on, ms]);
  return step;
}

/** Keeps the Cocoa break reminder in step with the gift (ADVENT-G4): added once a season while in effect, paused out of effect.
 * The gift's own note is written first, then the one reminder is changed at the newest list, never the whole list. */
function CocoaKeeper({ inEffect, mayWrite, advent, reminders }: GiftKeeperProps) {
  const writing = useRef(false), [failed, setFailed] = useState(false), now = adventNow();
  const season = now && adventSeason(now) ? String(adventSeason(now)!.year) : undefined, options = cocoaOptions(advent.giftOptions?.['cocoa-break']);
  useEffect(() => {
    if (!reminders || writing.current || failed) return;
    const plan = cocoaKeeperWrite({ list: reminders.list, options, inEffect, season, settingsOpen: !mayWrite });
    if (!plan) return;
    writing.current = true;
    void (async () => {
      if (plan.options) await updateAdvent(window.craftingTable, saved => changeGiftOptions(saved, 'cocoa-break', () => plan.options!));
      if (plan.reminder) await window.craftingTable.remindersChange(plan.reminder);
    })().catch(() => setFailed(true)).finally(() => { writing.current = false; });
  }, [inEffect, mayWrite, season, reminders, options.added, options.paused, failed]);
  return null;
}

/** The cup in the notice, 16×15 at 3 px a pixel: steam, a bobbing marshmallow and a blink every few seconds while it shows. */
function CocoaNotice() {
  const step = useStep(true, CUP_STEP_MS);
  return <GiftSprite className="advent-cocoa-cup" rows={cupFrame(step, step % BLINK_EVERY === BLINK_EVERY - 1)} palette={CUP_PALETTE} scale={3} />;
}
/** The `cup` glyph before the row's label; its steam moves while the reminder is due. */
function CocoaRow({ due }: { due: boolean }) {
  const step = useStep(due, CUP_STEP_MS * 2);
  return <span className="advent-cocoa-glyph"><ItemIcon icon={step % 2 ? 'cup-steam' : 'cup'} /></span>;
}

export const COCOA_MODULE: AdventGiftModule = { Keeper: CocoaKeeper, reminder: { id: COCOA_REMINDER_ID, Notice: CocoaNotice, Row: CocoaRow } };
