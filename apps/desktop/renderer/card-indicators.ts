const TIME_UNIT = /^(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?|mo|months?|y|years?)$/i;

/** The number a cue keeps when its words do not fit: a leading count or fraction
 * followed only by words ("3 unseen comments" → "3", "1/3 done" → "1/3"). Other
 * labels, such as durations and status words, have none. */
export function cueCount(label: string): string | undefined {
  const match = label.match(/^(\d+(?:\/\d+)?)((?:\s+\p{L}+)*)$/u);
  if (!match || TIME_UNIT.test(match[2].trim().split(/\s+/)[0])) return undefined;
  return match[1];
}

/** How a cue shows its label: whole, as its count, as its leading whole words and an ellipsis, or not at all (its glyph alone). */
export type CueForm = { text: string; form: 'full' | 'count' | 'words' | 'glyph' };

/** Letters a shortened label keeps at least, so it reads as words and not as a stub like "A…" or "Auto…". */
const LEAST_LETTERS = 5;
/** Letters as a reader takes them in. Chinese, Japanese and Korean words are mostly two characters, so each such character
 * counts as half of `LEAST_LETTERS`: a two-character word is kept, a lone character is a stub. */
const letters = (text: string) => {
  const wide = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return (text.match(/\p{L}/gu)?.length ?? 0) - wide + wide * LEAST_LETTERS / 2;
};
/** The leading whole words of `label`, longest first, each ending in an ellipsis. Separators such as "·" and bare
 * numbers are dropped from the end ("1 of…" would read as a count), and a prefix with fewer than `LEAST_LETTERS`
 * letters is not offered. Words are split at any white space and keep the label's own spacing. */
function leadingWords(label: string) {
  const ends = [...label.matchAll(/\S+/gu)].map(word => ({ end: word.index + word[0].length, word: word[0] })), prefixes: string[] = [];
  for (let count = ends.length - 1; count > 0; count--) {
    let last = count;
    while (last > 0 && !/\p{L}/u.test(ends[last - 1].word)) last--;
    const kept = last ? label.slice(0, ends[last - 1].end) : '', text = `${kept}…`;
    if (letters(kept) >= LEAST_LETTERS && text !== prefixes.at(-1)) prefixes.push(text);
  }
  return prefixes;
}

/** Status cues in priority order, fitted into `room` layout pixels with `gap` between cues. Each starts at its
 * smallest form (a count cue as glyph and number, any other as its glyph alone); then, first cue first, each takes
 * the widest form the row still holds: its full label, else (a cue without a count) its leading whole words and an
 * ellipsis. A later shorter label takes width an earlier longer one could not use. A label is never cut inside a
 * word. `width` gives a cue's width showing `text` ('' for its glyph alone). */
export function fitIndicators(labels: readonly string[], room: number, width: (index: number, text: string) => number, gap: number): CueForm[] {
  return fitIndicatorsWithRoom(labels, room, width, gap).forms;
}
/** Forms fitted into some room, and the rooms over which the same fit gives the same forms: from `sameFormsFrom` up to,
 * not including, `sameFormsBelow`. Outside it at least one cue takes another form. */
export interface IndicatorFit { forms: CueForm[]; sameFormsFrom: number; sameFormsBelow: number }
/** `fitIndicators`, with the rooms over which its forms stay the same: below the most room a chosen form needed, that
 * form no longer fits; from the least room a form passed over needed, that wider form fits. */
export function fitIndicatorsWithRoom(labels: readonly string[], room: number, width: (index: number, text: string) => number, gap: number): IndicatorFit {
  const forms: CueForm[] = labels.map(label => { const count = cueCount(label); return count ? { text: count, form: 'count' } : { text: '', form: 'glyph' }; });
  let used = forms.reduce((sum, form, index) => sum + width(index, form.text) + (index ? gap : 0), 0), sameFormsFrom = -Infinity, sameFormsBelow = Infinity;
  labels.forEach((label, index) => {
    const smallest = forms[index], needs = (text: string) => used - width(index, smallest.text) + width(index, text);
    const wider: CueForm[] = [{ text: label, form: 'full' }, ...(smallest.form === 'glyph' ? leadingWords(label).map(text => ({ text, form: 'words' as const })) : [])];
    const next = wider.find(form => needs(form.text) <= room);
    for (const passed of wider.slice(0, next ? wider.indexOf(next) : wider.length)) sameFormsBelow = Math.min(sameFormsBelow, needs(passed.text));
    if (next) { sameFormsFrom = Math.max(sameFormsFrom, needs(next.text)); used = needs(next.text); forms[index] = next; }
  });
  return { forms, sameFormsFrom, sameFormsBelow };
}

/** A cue as its row draws it now, in layout pixels. */
export interface CueLayout {
  /** Not drawn (`display: none`): left out of the fit. */
  hidden: boolean;
  /** A wrapping row gives it a line of its own (`flex-basis: 100%`): fitted alone against the row's width. */
  ownLine: boolean;
  /** The cue showing its glyph alone. */
  glyphWidth: number;
  /** The cue's parts before its label (its glyph or a type's own mark), when it shows a label. */
  markWidth: number;
  /** The gap between those parts and the label. */
  labelGap: number;
}
/** A cue row as it is drawn now: its width, the gap between its parts, the widths of its other parts (reference, reason,
 * counts, queued mark) on the cues' line, and its cues in order. */
export interface CueRowLayout { width: number; gap: number; otherWidths: number[]; cues: CueLayout[] }

/** Layout pixels kept free at the row's end, so a fitted label never meets the edge by rounding. */
const ROW_MARGIN = 1;
/** A row's fitted forms, and the row widths over which the same fit gives the same forms: from `sameFormsFrom` up to, not
 * including, `sameFormsBelow`. */
export interface CueRowFit { forms: CueForm[]; sameFormsFrom: number; sameFormsBelow: number }
/** The forms of a row's labels (`labels`, one per cue in order): the cues sharing the line are fitted into what the row's other
 * parts leave of it; a cue on a line of its own is fitted alone into the whole width; a hidden cue keeps its full label. */
export function fitCueRowLayout(row: CueRowLayout, labels: readonly string[], measure: (text: string) => number): CueRowFit {
  const fit: CueRowFit = { forms: labels.map(text => ({ text, form: 'full' })), sameFormsFrom: -Infinity, sameFormsBelow: Infinity };
  const width = (cue: CueLayout) => (text: string) => text ? cue.markWidth + cue.labelGap + measure(text) : cue.glyphWidth;
  // Rooms are what a row width leaves past `taken`, never below 0; a room range becomes the row widths that leave it.
  const within = (taken: number, cues: number[], fitted: IndicatorFit) => {
    fitted.forms.forEach((form, at) => { fit.forms[cues[at]] = form; });
    if (fitted.sameFormsFrom > 0) fit.sameFormsFrom = Math.max(fit.sameFormsFrom, fitted.sameFormsFrom + taken);
    fit.sameFormsBelow = Math.min(fit.sameFormsBelow, fitted.sameFormsBelow + taken);
  };
  const shared = row.cues.flatMap((cue, index) => cue.hidden || cue.ownLine ? [] : [index]);
  const taken = ROW_MARGIN + row.otherWidths.reduce((sum, other) => sum + other + row.gap, 0);
  within(taken, shared, fitIndicatorsWithRoom(shared.map(index => labels[index]), Math.max(0, row.width - taken), (at, text) => width(row.cues[shared[at]])(text), row.gap));
  row.cues.forEach((cue, index) => {
    if (cue.ownLine && !cue.hidden) within(ROW_MARGIN, [index], fitIndicatorsWithRoom([labels[index]], Math.max(0, row.width - ROW_MARGIN), (_at, text) => width(cue)(text), row.gap));
  });
  return fit;
}

const px = (value: string) => parseFloat(value) || 0;
/** How `row` lays out its cues now. A cue that shows no label measures as its glyph; its mark is then taken to be that glyph. */
export function readCueRow(row: HTMLElement): CueRowLayout {
  const style = getComputedStyle(row), wraps = style.flexWrap !== 'nowrap', cues: CueLayout[] = [], otherWidths: number[] = [];
  for (const child of row.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.dataset.indicator === undefined) {
      const own = getComputedStyle(child);
      if (!cues.some(cue => cue.ownLine) && !(wraps && own.flexBasis === '100%')) otherWidths.push(Math.max(px(own.width), child.scrollWidth));
      continue;
    }
    const own = getComputedStyle(child), glyph = child.querySelector('svg'), label = child.querySelector<HTMLElement>(':scope > span');
    const glyphWidth = glyph ? px(getComputedStyle(glyph).width) : 0, labelGap = px(own.columnGap);
    // Where the label starts inside the cue, in layout pixels: a cue on its own line is stretched, so its width says nothing.
    const box = child.getBoundingClientRect(), scale = child.offsetWidth ? box.width / child.offsetWidth : 1;
    const labelStart = label && scale ? (label.getBoundingClientRect().left - box.left) / scale - px(own.paddingLeft) - px(own.borderLeftWidth) : 0;
    cues.push({ hidden: own.display === 'none', ownLine: wraps && own.flexBasis === '100%', glyphWidth, labelGap, markWidth: label ? labelStart - labelGap : glyphWidth });
  }
  // The content width, the one a ResizeObserver reports.
  const width = px(style.width) - (style.boxSizing === 'border-box' ? px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth) : 0);
  return { width, gap: px(style.columnGap), otherWidths, cues };
}

let textCanvas: CanvasRenderingContext2D | null | undefined;
/** Text widths by font and text. Layout pixels do not change with zoom, theme or screen, so the font names a width. */
const textWidths = new Map<string, number>();
/** Entries kept before the text widths start over, so labels with changing durations cannot grow it without end. */
export const TEXT_WIDTHS_KEPT = 4096;
/** The width of `text` in `font`, measured by `measure` the first time and remembered until a font loads. */
export function cachedTextWidth(font: string, text: string, measure: () => number) {
  const key = `${font}\u0000${text}`, known = textWidths.get(key);
  if (known !== undefined) return known;
  if (textWidths.size >= TEXT_WIDTHS_KEPT) textWidths.clear();
  const measured = measure();
  textWidths.set(key, measured);
  return measured;
}
/** The row widths over which each row's last fit gives the same forms, so a resize inside them fits nothing. */
const sameFormWidths = new WeakMap<HTMLElement, { from: number; below: number }>();
/** A reason on a line of its own fitted into `room`: whole, or its leading whole words and "…" (`words`) when it is longer,
 * and the rooms over which that stays so. When no leading words fit, the reason stays whole and its end is cut by the row. */
export function fitReasonLine(reason: string, room: number, measure: (text: string) => number): { words?: string; sameFrom: number; sameBelow: number } {
  const candidates = [reason, ...leadingWords(reason)], chosen = candidates.findIndex(text => measure(text) <= room);
  // Any form passed over could fit first, not only the next wider one: "…" can be wider than the short word it replaces.
  const passed = candidates.slice(0, chosen < 0 ? candidates.length : chosen);
  return { words: chosen > 0 ? candidates[chosen] : undefined, sameFrom: chosen < 0 ? -Infinity : measure(candidates[chosen]),
    sameBelow: Math.min(...passed.map(measure)) };
}

/** Measures text in `element`'s font. */
function measureIn(element: HTMLElement) {
  const style = getComputedStyle(element), context = textCanvas!;
  const letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing, font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return (text: string) => cachedTextWidth(`${font}\u0000${letterSpacing}`, text, () => {
    context.font = font; context.letterSpacing = letterSpacing;
    return context.measureText(text).width;
  });
}
/** The forms of a cue row's labels at the row's current layout width, measured in the row's font, and a Needs me `reason`
 * (its words) that has a line of its own: whole, or as its leading whole words (`reasonWords`) when it is longer. */
export function fitCueRow(row: HTMLElement, labels: readonly string[], reason = ''): { forms: CueForm[]; reasonWords?: string } {
  const layout = readCueRow(row);
  sameFormWidths.delete(row);
  textCanvas ??= document.createElement('canvas').getContext('2d');
  if (layout.cues.length !== labels.length || !textCanvas) return { forms: labels.map(text => ({ text, form: 'full' })) };
  const fit = fitCueRowLayout(layout, labels, measureIn(row)), same = { from: fit.sameFormsFrom, below: fit.sameFormsBelow };
  const reasonLine = row.querySelector<HTMLElement>(':scope > .card-reason'), wraps = getComputedStyle(row).flexWrap !== 'nowrap';
  let reasonWords: string | undefined;
  if (reason && reasonLine && wraps && getComputedStyle(reasonLine).flexBasis === '100%') {
    const line = fitReasonLine(reason, Math.max(0, layout.width - ROW_MARGIN), measureIn(reasonLine));
    reasonWords = line.words;
    if (line.sameFrom > 0) same.from = Math.max(same.from, line.sameFrom + ROW_MARGIN);
    same.below = Math.min(same.below, line.sameBelow + ROW_MARGIN);
  }
  sameFormWidths.set(row, same);
  const cueElements = [...row.querySelectorAll<HTMLElement>(':scope > [data-indicator]')], before = ownLineCues.get(row) ?? [];
  const ownLine = cueElements.filter((_element, index) => layout.cues[index].ownLine && !layout.cues[index].hidden);
  if (ownLine.length !== before.length || ownLine.some((element, index) => element !== before[index])) { ownLineCues.set(row, ownLine); watchRoom(row); }
  return { forms: fit.forms, reasonWords };
}

/** The cues of `row` that a wrapping row gives a line of their own and that would end below the card's content: they are left
 * out whole rather than cut through. Undefined for a row without such a cue, which has nothing to check. */
export function cuesBelowCard(row: HTMLElement): string[] | undefined {
  const card = row.closest<HTMLElement>('.map-card');
  if (!card || getComputedStyle(row).flexWrap === 'nowrap') return undefined;
  const ownLine = [...row.querySelectorAll<HTMLElement>(':scope > [data-indicator]')].filter(cue => { const own = getComputedStyle(cue); return own.display !== 'none' && own.flexBasis === '100%'; });
  if (!ownLine.length) return undefined;
  const box = card.getBoundingClientRect(), scale = card.offsetHeight ? box.height / card.offsetHeight : 1;
  const bottom = box.bottom - px(getComputedStyle(card).borderBottomWidth) * scale;
  return ownLine.flatMap(cue => cue.getBoundingClientRect().bottom > bottom + .5 ? [cue.dataset.indicator!] : []);
}

/** Rows to fit again when their width leaves the widths their forms hold for, or a font loads, each with the function that fits it. */
const watched = new Map<HTMLElement, () => void>();
let resizes: ResizeObserver | undefined;
/** Runs `fits` before the frame is painted: the observer and font callbacks run outside React's own render. */
let applyNow: (fits: () => void) => void = fits => fits();
/** Sets how fits found by the observer reach the screen before paint (the renderer passes React's `flushSync`). */
export function applyCueFitsWith(apply: (fits: () => void) => void) { applyNow = apply; }
/** Each watched row's function that checks which of its cues have room in its card. */
const checksByRow = new Map<HTMLElement, () => void>();
/** Cards whose size decides which cues of their row have room, each with its row's check: only rows with a cue on a line of
 * its own are here, so other cards cost nothing when they change size. */
const roomChecks = new Map<Element, () => void>();
const cardOf = new Map<HTMLElement, Element>();
/** Rows whose last fit found a cue on a line of its own, with those cues. */
const ownLineCues = new WeakMap<HTMLElement, HTMLElement[]>();
/** For each row with a cue on a line of its own, an observer of those cues against its card's edge: it tells when the row moves
 * inside a card of the same size (a row above it grows or appears) and a cue crosses the edge. */
const crossings = new Map<HTMLElement, IntersectionObserver>();
/** Starts or stops checking room for `row` while it is watched and has a cue on a line of its own: when its card changes size,
 * and when one of those cues crosses the card's edge. */
function watchRoom(row: HTMLElement) {
  const check = checksByRow.get(row), cues = ownLineCues.get(row), card = cues?.length && check ? row.closest('.map-card') : null, before = cardOf.get(row);
  crossings.get(row)?.disconnect(); crossings.delete(row);
  if (before !== (card ?? undefined)) {
    if (before) { roomChecks.delete(before); resizes?.unobserve(before); cardOf.delete(row); }
    if (card && check && resizes) { roomChecks.set(card, check); resizes.observe(card); cardOf.set(row, card); }
  }
  if (!card || !check || !cues || typeof IntersectionObserver === 'undefined') return;
  // The first report counts too: the row may have moved since the check after its fit.
  const crossing = new IntersectionObserver(() => applyNow(check), { root: card, threshold: [0, 1] });
  for (const cue of cues) crossing.observe(cue);
  crossings.set(row, crossing);
}
/** Fits `row` again through `fit` whenever its width leaves the widths its last fit holds for, or a font loads, and, while it
 * has a cue on a line of its own, checks through `check` which cues have room whenever its card changes size; one observer
 * and one font listener serve every row. Returns the function that stops watching it. */
export function watchCueRow(row: HTMLElement, fit: () => void, check?: () => void) {
  if (!resizes) {
    resizes = new ResizeObserver(entries => {
      const due = entries.flatMap(entry => {
        const target = entry.target as HTMLElement, again = watched.get(target), same = sameFormWidths.get(target), width = entry.contentRect.width;
        const check = roomChecks.get(target);
        return [...again && !(same && width >= same.from && width < same.below) ? [again] : [], ...check ? [check] : []];
      });
      if (due.length) applyNow(() => { for (const again of due) again(); });
    });
    document.fonts.addEventListener('loadingdone', () => { textWidths.clear(); applyNow(() => { for (const again of watched.values()) again(); }); });
  }
  watched.set(row, fit); resizes.observe(row);
  if (check) { checksByRow.set(row, check); watchRoom(row); }
  return () => { watched.delete(row); checksByRow.delete(row); watchRoom(row); resizes?.unobserve(row); };
}
