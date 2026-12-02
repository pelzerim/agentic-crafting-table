import { useEffect, useRef } from 'react';

const openPopovers: (() => void)[] = [];

/** Registers a popover of an opened view that a right click closes in place of the view; returns how to withdraw it. */
export function closeOnRightClick(close: () => void): () => void {
  openPopovers.push(close);
  return () => { const index = openPopovers.lastIndexOf(close); if (index >= 0) openPopovers.splice(index, 1); };
}
/** Closes the popover opened last. False when none is open, so the right click goes on to close the view. */
export function closeTopmostOnRightClick(): boolean {
  const close = openPopovers.at(-1);
  if (!close) return false;
  close();
  return true;
}
/** While mounted, a right click anywhere closes this popover and leaves the view open. */
export function useCloseOnRightClick(close: () => void) {
  const latest = useRef(close); latest.current = close;
  useEffect(() => closeOnRightClick(() => latest.current()), []);
}
