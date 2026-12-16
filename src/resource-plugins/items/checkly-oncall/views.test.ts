import test from 'node:test';
import assert from 'node:assert/strict';
import type { RelatedResourceItem, ResourceViewServices } from '../../types.ts';
import { ALERT_TYPE, INCIDENT_TYPE, oncallAlert, oncallIncident, oncallShift } from './definition.ts';
import { askingFirst, setRow, shiftPanel, watchRelated } from './views.ts';

const item = (nodeId: string, pluginId: string, data: Record<string, string>, title = 'Card'): RelatedResourceItem =>
  ({ nodeId, title, summary: '', activity: 'idle', attention: 'none', typeName: 'Card', resource: { id: `r-${nodeId}`, pluginId, data } as never });

test('an open view redraws its rows only when the alert and incident cards beside it change, not on every change on the map', () => {
  let push!: (items: RelatedResourceItem[]) => void;
  const services = { observeRelated: (listener: (items: RelatedResourceItem[]) => void) => { push = listener; return () => {}; } } as unknown as ResourceViewServices;
  let redraws = 0;
  const watch = watchRelated(services, () => { redraws++; });
  const alert = item('a', ALERT_TYPE, { groupId: '30000000-0000-4000-8000-000000000001' }), note = item('n', 'note', {});
  push([alert, note]);
  assert.equal(redraws, 1);
  push([{ ...alert, title: 'Card renamed', summary: 'Firing since 14:12' }, { ...note, summary: 'An agent wrote a status line' }]);
  push([alert]);
  assert.equal(redraws, 1, 'the same cards: nothing to redraw');
  push([alert, item('i', INCIDENT_TYPE, { incidentId: '40000000-0000-4000-8000-000000000001' })]);
  assert.equal(redraws, 2);
  assert.deepEqual([...watch.related.keys()], ['alert:30000000-0000-4000-8000-000000000001', 'incident:40000000-0000-4000-8000-000000000001']);
});

test('the three types have the plain face; only a live card is tinted, by its status fill', () => {
  for (const definition of [oncallShift, oncallAlert, oncallIncident]) assert.equal(definition.appearance?.tone, 'neutral', definition.id);
});

class Element {
  textContent = ''; className = ''; type = ''; disabled = false; dataset: Record<string, string> = {}; children: Element[] = []; attributes = new Map<string, string>();
  onclick?: () => unknown;
  readonly tag: string;
  constructor(tag: string) { this.tag = tag; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  append(...children: Element[]) { this.children.push(...children); }
  toggleAttribute(name: string, on: boolean) { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); }
  prepend(...children: Element[]) { this.children.unshift(...children); }
  get text(): string { return [this.textContent, ...this.children.map(child => child.text)].filter(Boolean).join(' | '); }
  all(tag: string): Element[] { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.all(tag)]); }
}
const fakeDocument = { createElement: (tag: string) => new Element(tag), createElementNS: (_namespace: string, tag: string) => new Element(tag) } as unknown as Document;

test('the On-call item\'s view: one line per set above its open alerts, with the state or verdict, opening the alert that carries it; the alerts it asks for first', () => {
  const opened: string[] = [], services = { openResource: (id: string) => opened.push(id) } as unknown as ResourceViewServices;
  const related = new Map([['alert:g2', 'card-2']]);
  const row = setRow(fakeDocument, services, related, { setId: 'incident:i', ring: 'r', asking: ['g1', 'g2'], priority: 'P1', count: 14, lead: 'g2', incident: { number: 13, name: 'Shop outage' }, label: 'Cause found' }, () => {}) as unknown as Element;
  assert.equal(row.text, 'Investigated together: 14 alerts · INC-13 Shop outage | Cause found');
  assert.equal(row.all('button')[0].attributes.get('aria-label'), 'Open: Investigated together: 14 alerts · INC-13 Shop outage');
  row.all('button')[0].onclick!();
  assert.deepEqual(opened, ['card-2']);
  const waiting = setRow(fakeDocument, services, related, { setId: 'burst:b', ring: 'r', asking: ['g3'], priority: null, count: 6, lead: 'g3' }, () => {}) as unknown as Element;
  assert.equal(waiting.text, '6 alerts together | Not investigated | Show on map');
  const group = (id: string, lastFiredAt: string) => ({ id, lastFiredAt }) as never;
  assert.deepEqual(askingFirst([group('g9', '2026-12-16T10:09:00Z'), group('g1', '2026-12-16T10:01:00Z'), group('g8', '2026-12-16T10:08:00Z')], [{ asking: ['g1'] }]).map(entry => (entry as { id: string }).id), ['g1', 'g9', 'g8']);
});

test('among the alerts the On-call item asks for, the highest priority comes first, then the newest; the others stay newest first', () => {
  const group = (id: string, priority: string | null, minute: string) => ({ id, priority, lastFiredAt: `2026-12-16T10:${minute}:00Z` }) as never;
  const groups = [group('other-p1', 'P1', '30'), group('p3-new', 'P3', '20'), group('none', null, '25'), group('p1', 'P1', '01'), group('p3-old', 'P3', '10'), group('other-p4', 'P4', '40')];
  assert.deepEqual(askingFirst(groups, [{ asking: ['p3-old', 'none'] }, { asking: ['p1', 'p3-new'] }]).map(entry => entry.id), ['p1', 'p3-new', 'p3-old', 'none', 'other-p4', 'other-p1']);
});

test('the shift panel keeps its three counts when my shift cannot be read; a snoozed alert does not count as firing', () => {
  const now = Date.parse('2026-12-16T12:00:00Z'), groups = [{ state: 'FIRING' }, { state: 'FIRING', snoozedUntil: '2026-12-16T13:00:00Z' }, { state: 'ACKNOWLEDGED' }];
  const panel = shiftPanel(fakeDocument, { meError: 'The API key may not read shifts.', groups, incidents: [{}], onCalls: [] } as never, now) as unknown as Element;
  assert.equal(panel.text, 'The API key may not read shifts. | Firing | 1 | Acknowledged or snoozed | 2 | Incidents | 1');
});
