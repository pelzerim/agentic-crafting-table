/** The coffee pointer over the map (AGENT-COFFEE-01): when the gesture is held, which cup it shows, and the cursor image. */
import { PIXEL_GLYPHS } from '../../../src/resource-plugins/pixel-glyphs.ts';
import { COFFEE_GAP_MS } from '../../../packages/core/agent-coffee.ts';

/** How long the cup shows tipped after a coffee was served. */
export const COFFEE_TIP_MS = 300;
/** What has the focus while the cup may not show: a text field, a terminal, an item view, a dialog or a menu. */
const BLOCKERS = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),.terminal-host,.xterm,.item-view,[role=dialog],[role=menu],.canvas-menu';

type Modifiers = { ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean; getModifierState?(key: string): boolean };
/** Ctrl and Alt held without Cmd or Shift. AltGr reports Ctrl and Alt on Windows and Linux, so it is not the gesture. */
export const coffeeGesture = (event: Modifiers) => event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && !event.getModifierState?.('AltGraph');

/** Whether the cup stays away: an item view is open, or a dialog, a menu or a text field has the focus (`overlay`: a
 * dialog or menu is open anywhere). */
export const coffeeBlocked = ({ itemOpen, focused, overlay }: { itemOpen: boolean; focused: { closest(selectors: string): unknown } | null; overlay: boolean }) =>
  itemOpen || overlay || Boolean(focused?.closest(BLOCKERS));
/** A dialog or menu open in the window, which keeps the cup away wherever the focus is. */
export const OVERLAYS = '[role=dialog],[role=menu],.canvas-menu';

export type CupState = 'steaming' | 'tipped' | 'empty';
/** The cup a coffee served at `servedAt` leaves: tipped for a moment, then empty until the next one may go. */
export function cupState(servedAt: number | undefined, now: number): CupState {
  if (servedAt === undefined || now - servedAt >= COFFEE_GAP_MS) return 'steaming';
  return now - servedAt < COFFEE_TIP_MS ? 'tipped' : 'empty';
}

const lit = (rows: readonly string[]) => rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === 'X' ? [{ x, y }] : []));
const square = (x: number, y: number, size: number) => `M${x} ${y}h${size}v${size}h-${size}z`;
/** The cup's lip on the steaming cup, in cursor pixels: where the coffee leaves it. */
const HOTSPOT = '3 11';
/** The cup as a CSS cursor: its glyph at 2 px a pixel inside a 1 px outline, the coffee in the full cup in its own
 * tone. Cursor images cannot read CSS variables, so the tones are the token values the caller read. */
export function cupCursor(state: CupState, tones: { cup: string; coffee: string; outline: string }) {
  const rows = PIXEL_GLYPHS[12][`coffee-${state}`], empty = PIXEL_GLYPHS[12]['coffee-empty'], rim = empty.findIndex(row => row.includes('X'));
  const pixels = lit(rows), coffee = (x: number, y: number) => state === 'steaming' && y >= rim && empty[y][x] !== 'X';
  const path = (cells: { x: number; y: number }[]) => cells.map(({ x, y }) => square(1 + 2 * x, 1 + 2 * y, 2)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26" shape-rendering="crispEdges">`
    + `<path fill="${tones.outline}" d="${pixels.map(({ x, y }) => square(2 * x, 2 * y, 4)).join('')}"/>`
    + `<path fill="${tones.cup}" d="${path(pixels.filter(({ x, y }) => !coffee(x, y)))}"/>`
    + (state === 'steaming' ? `<path fill="${tones.coffee}" d="${path(pixels.filter(({ x, y }) => coffee(x, y)))}"/>` : '') + '</svg>';
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${HOTSPOT}, auto`;
}

/** Where across a card a point is, from its left edge (0) to its right (1). */
export const alongCard = (clientX: number, rect: { left: number; width: number }) => Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
