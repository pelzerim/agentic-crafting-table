import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui/button.tsx';
import { PixelGlyph } from '../ui/pixel-glyph.tsx';
import { GiftFooter } from './advent-play.tsx';
import { POEM_SOURCE, VERSES, verseLabel, verseLines } from './advent-poem.ts';
import type { GiftWindowSpec } from './advent-rules.ts';

/** The poem on sand note paper with a strip of tape, one verse at a time; the pager and the arrow keys step between them. */
function Poem() {
  const [shown, setShown] = useState(0), body = useRef<HTMLDivElement>(null), verse = VERSES[shown];
  const step = (by: number) => setShown(old => Math.max(0, Math.min(VERSES.length - 1, old + by)));
  useEffect(() => {
    const panel = body.current?.closest<HTMLElement>('.advent-gift-window');
    const key = (event: KeyboardEvent) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); step(event.key === 'ArrowLeft' ? -1 : 1); } };
    panel?.addEventListener('keydown', key);
    return () => panel?.removeEventListener('keydown', key);
  }, []);
  // A pager button that turns disabled drops the focus out of the window, and Escape with it; the other one takes it.
  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.disabled && body.current?.contains(active)) body.current.querySelector<HTMLButtonElement>('.advent-gift-footer button:not(:disabled)')?.focus();
  }, [shown]);
  return <div ref={body} className="advent-poem">
    <div className="advent-note-paper">
      <p className="advent-poem-verse" aria-live="polite">{verseLines(verse.text).map((line, index) => <span key={index} data-indented={line.indented || undefined}>{line.text}</span>)}</p>
      <p className="advent-poem-source">{POEM_SOURCE}</p>
    </div>
    <GiftFooter note={<><span className="advent-pager" aria-hidden="true">{VERSES.map((_, index) => <i key={index} aria-current={index === shown || undefined} />)}</span>{verseLabel(shown)}</>}>
      <Button variant="icon" aria-label="Previous verse" disabled={shown === 0} onClick={() => step(-1)}><PixelGlyph name="chevron-left" /></Button>
      <Button variant="icon" aria-label="Next verse" disabled={shown === VERSES.length - 1} onClick={() => step(1)}><PixelGlyph name="chevron-right" /></Button>
    </GiftFooter>
  </div>;
}
export const POEM_WINDOW: GiftWindowSpec = { glyph: 'poem', width: 340, Body: Poem };
