import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { gutterTipAfter, gutterTipLeft } from './gutter-tip-place.ts';

/** The tooltip of a button in an agent view's bottom gutter: shown at once on hover and on keyboard focus, hidden on leave,
 * on press, on Escape and while the button's popover is open; one shown by hover alone also goes at any key pressed in the
 * window, which still reaches whatever has the focus. It sits above the button, kept inside the view, and the pointer may
 * move onto it without it going. */
export function GutterTip({ text, open, children }: { text: string; open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState<'hover' | 'focus'>(), id = useId(), slot = useRef<HTMLSpanElement>(null), tip = useRef<HTMLSpanElement>(null);
  const step = (event: Parameters<typeof gutterTipAfter>[1]) => setShown(current => gutterTipAfter(current, event));
  const visible = Boolean(shown) && !open;
  useLayoutEffect(() => {
    const element = tip.current, view = slot.current?.closest('.native-terminal');
    if (!visible || !element || !slot.current || !view) return;
    const bounds = view.getBoundingClientRect();
    element.style.left = `${gutterTipLeft({ buttonLeft: slot.current.getBoundingClientRect().left, tipWidth: element.offsetWidth, viewLeft: bounds.left, viewRight: bounds.right })}px`;
  }, [visible, text]);
  useEffect(() => {
    if (shown !== 'hover') return;
    const key = () => step('key');
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [shown]);
  return <span ref={slot} className="gutter-tip-slot" data-owns-escape={visible || undefined} onPointerEnter={() => step('enter')} onPointerDown={() => step('press')}
    onPointerLeave={event => step(event.relatedTarget instanceof Node && tip.current?.contains(event.relatedTarget) ? 'leave-onto-tip' : 'leave')}
    onFocus={event => { if (event.target.matches(':focus-visible')) step('focus-visible'); }} onBlur={() => step('blur')}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') step('press');
      // While it shows, Escape takes the tooltip away and nothing else.
      if (event.key === 'Escape' && visible) { event.preventDefault(); event.stopPropagation(); step('escape'); }
    }}>
    {children}
    {visible && <span ref={tip} className="gutter-tip" role="tooltip" id={id}>{text}</span>}
  </span>;
}
