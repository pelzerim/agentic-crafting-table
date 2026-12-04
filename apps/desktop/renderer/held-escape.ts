/** One press of Escape does one thing. The view or find bar that closes on it calls `holdEscape`, and the repeats of a key
 * held down then reach neither the terminal the focus is in (an agent would be interrupted) nor the map behind. */
let held = false;
export const holdEscape = () => { held = true; };

/** Whether this key event is a repeat to swallow. Releasing the key ends the hold, as does a new press when the release went to another window. */
export function heldEscape(event: Pick<KeyboardEvent, 'type' | 'key' | 'repeat'>) {
  if (!held || event.key !== 'Escape') return false;
  if (event.type === 'keydown' && event.repeat) return true;
  held = false;
  return false;
}

// Registered at load so it runs before the capture Escape handlers that views add later.
globalThis.window?.addEventListener('keydown', event => { if (heldEscape(event)) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
globalThis.window?.addEventListener('keyup', heldEscape, true);
