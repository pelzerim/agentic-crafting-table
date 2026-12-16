/** The pieces the three open views and the investigation panel are built from (ONCALL-VIEW-03). Text is only ever set as plain text. */
import { pixelGlyphElement } from '../../pixel-glyphs.ts';
import type { ResourceViewServices } from '../../types.ts';
import { SHOW_OPERATION } from './definition.ts';
import { isSnoozed } from './labels.ts';

export const el = <K extends keyof HTMLElementTagNameMap>(document: Document, tag: K, className = '', text?: string) => {
  const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element;
};
export const quiet = (document: Document, text: string) => el(document, 'p', 'oncall-quiet', text);
type GlyphName = Parameters<typeof pixelGlyphElement>[1];
export const glyph = (document: Document, name: GlyphName) => pixelGlyphElement(document, name, 'oncall-glyph');

/** A section under a small capital heading with a rule, and how many entries it lists. */
export function section(document: Document, title: string, ...children: Node[]) {
  const block = el(document, 'section', 'oncall-section');
  block.setAttribute('aria-label', title);
  fill(block, title, undefined, ...children);
  return block;
}
export function fill(block: HTMLElement, title: string, count: number | undefined, ...children: Node[]) {
  const document = block.ownerDocument, head = el(document, 'div', 'oncall-section-head');
  head.append(el(document, 'h2', 'oncall-heading', title));
  if (count) head.append(el(document, 'span', 'oncall-count', String(count)));
  block.replaceChildren(head, ...children);
}
/** The main column and, beside it when the view is wide enough, the narrower one. */
export function columns(document: Document, main: Node[], aside: Node[]) {
  const grid = el(document, 'div', 'oncall-columns'), left = el(document, 'div', 'oncall-column'), right = el(document, 'div', 'oncall-column');
  left.append(...main); right.append(...aside); grid.append(left, right);
  return grid;
}

/** A small action button in the app's pixel shape. */
export function action(document: Document, className: string, label: string) {
  const button = el(document, 'button', `btn ${className}`, label); button.type = 'button'; button.dataset.size = 'sm';
  return button;
}
/** The button of a list row, which the whole row presses: it opens the item's card, or places it on the map when it has none there. */
export function rowAction(document: Document, services: ResourceViewServices, target: { kind: 'alert' | 'incident'; id: string; card?: string; title: string }, report: (message: string) => void) {
  const button = action(document, 'oncall-row-action', target.card ? '' : 'Show on map'), { card } = target;
  button.dataset.variant = 'quiet';
  if (card) button.append(glyph(document, 'chevron-right'));
  button.setAttribute('aria-label', `${card ? 'Open' : 'Show on map'}: ${target.title}`);
  button.onclick = () => {
    if (card) { services.openResource(card); return; }
    button.disabled = true;
    void services.runAction(SHOW_OPERATION, { kind: target.kind, id: target.id }).then(result => {
      const nodeId = (result as { nodeId?: unknown } | undefined)?.nodeId;
      if (typeof nodeId === 'string') services.showOnMap?.(nodeId);
    }, error => report((error as Error).message)).finally(() => { button.disabled = false; });
  };
  return button;
}
/** A link that the app opens in the browser. */
export function webLink(document: Document, services: Pick<ResourceViewServices, 'openUrl'>, label: string, url: string) {
  const link = el(document, 'a', 'oncall-link', label) as HTMLAnchorElement; link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
  link.onclick = event => { if (services.openUrl) { event.preventDefault(); services.openUrl(url); } };
  return link;
}

/** What a person without a name is called (ONCALL-VIEW-02). */
export const UNNAMED = 'someone';
const AVATAR_TONES = ['teal', 'indigo', 'violet', 'rose'] as const;
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean), letters = parts.length > 1 ? [parts[0], parts.at(-1)!] : parts;
  return letters.map(part => [...part][0]).join('').toUpperCase() || '?';
}
/** A person's initials on a tile, in a colour that stays with the name; a plain tile without a name. Their name stands beside it. */
export function avatar(document: Document, name: string) {
  const tile = el(document, 'span', 'oncall-avatar', name === UNNAMED ? '' : initials(name)); tile.setAttribute('aria-hidden', 'true');
  if (name === UNNAMED) return tile;
  tile.dataset.tone = AVATAR_TONES[[...name].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % AVATAR_TONES.length];
  return tile;
}

export type Tone = 'error' | 'info' | 'ok' | 'neutral';
/** What an entry of a timeline means for the alert, by the words of its kind. */
export function kindTone(kind: string): Tone {
  if (/UNACKNOWLEDG|UNSNOOZ|SNOOZE_(ENDED|EXPIRED)/.test(kind)) return 'error';
  if (/RESOLVED|RECOVER/.test(kind)) return 'ok';
  if (/ACKNOWLEDG|SNOOZ/.test(kind)) return 'info';
  if (/OPENED|FIR(ED|ING)|PAGED|ESCALATED|REOPEN/.test(kind)) return 'error';
  return 'neutral';
}
export const stateTone = (state: string): Tone => state === 'RESOLVED' ? 'ok' : state === 'FIRING' ? 'error' : state === 'ACKNOWLEDGED' ? 'info' : 'neutral';

/** An alert group's, where a snooze that has not ended counts as taken. */
export const groupTone = (group: Parameters<typeof isSnoozed>[0], now: number): Tone => isSnoozed(group, now) ? 'info' : stateTone(group.state);

/** `20 min`, `3 h`, `2 d`: how long ago, beside an absolute time. */
export function since(iso: string | null | undefined, now: number) {
  const minutes = Math.floor((now - Date.parse(String(iso))) / 60_000);
  if (!iso || !Number.isFinite(minutes) || minutes < 0) return '';
  return minutes < 1 ? 'now' : minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`;
}
/** One entry of a timeline: its time, a mark on the rail, what happened, and who. */
export function moment(document: Document, entry: { time: string; what: string; who?: string; tone: Tone; message?: string | null }) {
  const row = el(document, 'li', 'oncall-moment'), text = el(document, 'div', 'oncall-moment-text');
  row.dataset.tone = entry.tone;
  text.append(el(document, 'b', 'oncall-moment-what', entry.what));
  if (entry.who) text.append(el(document, 'span', 'oncall-moment-who', ` · ${entry.who}`));
  if (entry.message) text.append(el(document, 'p', 'oncall-text', entry.message));
  row.append(el(document, 'time', 'oncall-moment-time', entry.time), text);
  return row;
}
