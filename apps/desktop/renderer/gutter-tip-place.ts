/** How far a gutter tooltip sits left of its button so it stays 8 px inside the view; a tooltip wider than the view keeps
 * its left edge inside. */
export function gutterTipLeft(place: { buttonLeft: number; tipWidth: number; viewLeft: number; viewRight: number }) {
  const inset = 8, rightmost = place.viewRight - inset - place.tipWidth - place.buttonLeft, leftmost = place.viewLeft + inset - place.buttonLeft;
  return Math.max(Math.min(0, rightmost), leftmost);
}

/** Why a gutter tooltip shows (`hover` or keyboard `focus`), or undefined when it does not, after an event. The pointer
 * moving from the button onto the tooltip keeps it; a key pressed anywhere hides one shown by hover alone. */
export function gutterTipAfter(shown: 'hover' | 'focus' | undefined, event: 'enter' | 'leave' | 'leave-onto-tip' | 'press' | 'focus-visible' | 'blur' | 'escape' | 'key'): 'hover' | 'focus' | undefined {
  switch (event) {
    case 'enter': return shown ?? 'hover';
    case 'focus-visible': return 'focus';
    case 'leave-onto-tip': return shown;
    case 'key': return shown === 'hover' ? undefined : shown;
    default: return undefined;
  }
}
