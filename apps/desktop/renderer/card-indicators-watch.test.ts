import test from 'node:test';
import assert from 'node:assert/strict';
import { cachedTextWidth, fitCueRow, TEXT_WIDTHS_KEPT, watchCueRow } from './card-indicators.ts';

/** One observer for every row, as the browser would give it: rows it watches, and how many were ever created. */
class FakeResizeObserver {
  static created: FakeResizeObserver[] = [];
  observed = new Set<unknown>();
  readonly report: (entries: { target: unknown; contentRect: { width: number } }[]) => void;
  constructor(report: FakeResizeObserver['report']) { this.report = report; FakeResizeObserver.created.push(this); }
  observe(target: unknown) { this.observed.add(target); }
  unobserve(target: unknown) { this.observed.delete(target); }
}
/** An intersection observer per root, as the browser would give it: the targets it watches and its callback. */
class FakeIntersectionObserver {
  static created: FakeIntersectionObserver[] = [];
  observed = new Set<unknown>();
  readonly report: () => void;
  constructor(report: () => void) { this.report = report; FakeIntersectionObserver.created.push(this); }
  observe(target: unknown) { this.observed.add(target); }
  disconnect() { this.observed.clear(); }
}
/** Just enough of an element for a cue row to be read and fitted: its style, box, children and the parts a cue is read from. */
class FakeElement {
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  style: Record<string, string>;
  card?: FakeElement;
  constructor(style: Record<string, string> = {}, children: FakeElement[] = []) {
    this.style = { display: 'flex', flexWrap: 'nowrap', flexBasis: 'auto', width: '0px', columnGap: '0px', paddingLeft: '0px', paddingRight: '0px', borderLeftWidth: '0px', borderRightWidth: '0px', borderBottomWidth: '0px', boxSizing: 'border-box', letterSpacing: 'normal', fontStyle: 'normal', fontWeight: '400', fontSize: '11px', fontFamily: 'a', ...style };
    this.children = children;
  }
  get offsetWidth() { return parseFloat(this.style.width); }
  get offsetHeight() { return 100; }
  get scrollWidth() { return 0; }
  getBoundingClientRect() { return { left: 0, right: this.offsetWidth, top: 0, bottom: 100, width: this.offsetWidth, height: 100 }; }
  closest() { return this.card ?? null; }
  querySelector(selector: string) { return selector === 'svg' ? new FakeElement({ width: '12px' }) : null; }
  querySelectorAll() { return this.children.filter(child => child.dataset.indicator !== undefined); }
}
const fonts = new EventTarget();
Object.assign(globalThis, { ResizeObserver: FakeResizeObserver, IntersectionObserver: FakeIntersectionObserver, HTMLElement: FakeElement,
  getComputedStyle: (element: FakeElement) => element.style,
  document: { fonts, createElement: () => ({ getContext: () => ({ font: '', letterSpacing: '', measureText: (text: string) => ({ width: text.length * 5 }) }) }) } });
const row = () => ({}) as HTMLElement;

test('every row shares one observer and one font listener, and a row that unmounts is no longer observed or fitted', () => {
  const first = row(), second = row(), fitted: string[] = [];
  const stopFirst = watchCueRow(first, () => fitted.push('first')), stopSecond = watchCueRow(second, () => fitted.push('second'));
  assert.equal(FakeResizeObserver.created.length, 1);
  const [observer] = FakeResizeObserver.created;
  assert.deepEqual([...observer.observed], [first, second]);
  fonts.dispatchEvent(new Event('loadingdone'));
  assert.deepEqual(fitted, ['first', 'second'], 'a font load fits every watched row');
  stopFirst();
  assert.deepEqual([...observer.observed], [second]);
  fitted.length = 0;
  fonts.dispatchEvent(new Event('loadingdone'));
  observer.report([{ target: first, contentRect: { width: 120 } }]);
  assert.deepEqual(fitted, ['second'], 'the unmounted row is fitted by neither the font listener nor the observer');
  observer.report([{ target: second, contentRect: { width: 120 } }]);
  assert.deepEqual(fitted, ['second', 'second'], 'a row never fitted has no widths to skip');
  stopSecond();
});

test('a row with a room check but no cue on a line of its own leaves its card unobserved', () => {
  const card = {}, watchedRow = { closest: () => card } as unknown as HTMLElement, checked: string[] = [];
  const stop = watchCueRow(watchedRow, () => {}, () => checked.push('room'));
  const [observer] = FakeResizeObserver.created;
  assert.deepEqual([...observer.observed], [watchedRow], 'only the row: its card changing size costs nothing');
  observer.report([{ target: card, contentRect: { width: 100 } }]);
  assert.deepEqual(checked, []);
  stop();
});

test('a row with a cue on a line of its own has its card watched, and the first crossing report already checks its room', () => {
  const card = new FakeElement(), cue = (id: string, basis: string) => Object.assign(new FakeElement({ flexBasis: basis, width: '12px' }), { dataset: { indicator: id } });
  const verdict = cue('verdict', '100%'), wrapping = new FakeElement({ flexWrap: 'wrap', width: '200px' }, [cue('state', 'auto'), verdict]);
  wrapping.card = card;
  const checked: string[] = [], stop = watchCueRow(wrapping as unknown as HTMLElement, () => {}, () => checked.push('room'));
  fitCueRow(wrapping as unknown as HTMLElement, ['Queued', 'Validated']);
  assert.ok(FakeResizeObserver.created[0].observed.has(card), 'its card changing size checks the room');
  const crossing = FakeIntersectionObserver.created.at(-1)!;
  assert.deepEqual([...crossing.observed], [verdict], 'only the cue on its own line is watched against the card edge');
  crossing.report();
  assert.deepEqual(checked, ['room'], 'the row may have moved between the check after the fit and this first report');
  stop();
  assert.ok(!FakeResizeObserver.created[0].observed.has(card));
  assert.equal(crossing.observed.size, 0);
});

test('text widths are measured once per font and text, start over when a font loads, and stay bounded', () => {
  let measured = 0;
  const width = (font: string, text: string) => cachedTextWidth(font, text, () => { measured++; return text.length; });
  width('12px a', 'Queued'); width('12px a', 'Queued'); width('13px a', 'Queued');
  assert.equal(measured, 2, 'the same text in another font is measured again');
  fonts.dispatchEvent(new Event('loadingdone'));
  width('12px a', 'Queued');
  assert.equal(measured, 3, 'a font load forgets every width');
  for (let index = 0; index < TEXT_WIDTHS_KEPT * 2; index++) width('12px a', `${index}m ago`);
  measured = 0;
  width('12px a', '0m ago');
  assert.equal(measured, 1, 'old entries were let go instead of growing without end');
  width('12px a', `${TEXT_WIDTHS_KEPT * 2 - 1}m ago`);
  assert.equal(measured, 1, 'recent entries are kept');
});
