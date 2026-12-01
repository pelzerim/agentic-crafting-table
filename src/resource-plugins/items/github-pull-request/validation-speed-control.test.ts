import test from 'node:test';
import assert from 'node:assert/strict';
import { mountValidationSpeed } from './validation-speed-control.ts';
import type { JsonObject } from '../../types.ts';

// Just enough of the DOM for the dropdown and its menu entry.
class Element {
  textContent = ''; className = ''; type = ''; title = ''; value = ''; hidden = false; disabled = false;
  dataset: Record<string, string> = {}; children: Element[] = []; attributes = new Map<string, string>();
  onclick?: () => unknown; onchange?: () => unknown;
  readonly tag: string;
  constructor(tag: string) { this.tag = tag; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  toggleAttribute(name: string, on: boolean) { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); }
  append(...children: Element[]) { this.children.push(...children); }
}
const document = { createElement: (tag: string) => new Element(tag) } as unknown as Document;
const settle = () => new Promise(resolve => setImmediate(resolve));

function mount(data: JsonObject, failure?: Error) {
  let observe!: (data: JsonObject) => void;
  const calls: JsonObject[] = [], notices: string[] = [];
  const control = mountValidationSpeed(document, {
    runAction: async (_action: string, input: JsonObject) => { calls.push(input); if (failure) throw failure; return {}; },
    observeData: (listener: (data: JsonObject) => void) => { observe = listener; return () => {}; },
  } as never, { id: 'pr-r', data } as never, message => notices.push(message));
  const select = control.select as unknown as Element, entry = control.entry as unknown as Element;
  return { control, select, entry, calls, notices, observe: (next: JsonObject) => observe(next) };
}

test('the dropdown follows the item\'s data whenever it changes, value and tooltip, wherever the change came from', () => {
  const view = mount({ number: 42 });
  assert.equal(view.select.value, 'normal');
  view.observe({ number: 42, validationSpeed: 'critical' });
  assert.equal(view.select.value, 'critical');
  assert.equal(view.select.title, 'Takes the time it needs and uses every available skill to make sure the rollout is safe.');
  view.control.setOthers('critical');
  view.observe({ number: 42, validationSpeed: 'quick' });
  assert.equal(view.select.value, 'quick');
  assert.match(view.select.title, /\nAnother pull request of this rollout asks for Slow and critical; its validations use that\.$/);
  assert.equal(view.entry.title, view.select.title);
});

test('a speed picked in the dropdown is saved through the window-only operation, and a failed save shows the speed before', async () => {
  const saved = mount({ number: 42 });
  saved.select.value = 'critical'; saved.select.onchange!(); await settle();
  assert.deepEqual(saved.calls.map(call => [call.operation, call.speed, call.sourceResourceId]), [['speed', 'critical', 'pr-r']]);
  const failed = mount({ number: 42, validationSpeed: 'quick' }, new Error('Reopen the menu.'));
  failed.select.value = 'critical'; failed.select.onchange!(); await settle();
  assert.equal(failed.select.value, 'quick'); assert.deepEqual(failed.notices, ['Reopen the menu.']);
});

test('compact shows the short labels at a fixed width; folded hides the dropdown and shows Validation speed for the Actions menu', () => {
  const view = mount({ number: 42 }), labels = () => view.select.children.map(option => option.textContent);
  assert.deepEqual(labels(), ['Quick', 'Normal', 'Slow and critical']);
  view.control.compact(true);
  assert.deepEqual(labels(), ['Quick', 'Normal', 'Critical']); assert.ok(view.select.hasAttribute('data-compact'));
  view.control.compact(false);
  assert.deepEqual(labels(), ['Quick', 'Normal', 'Slow and critical']); assert.ok(!view.select.hasAttribute('data-compact'));
  assert.deepEqual([view.select.hidden, view.entry.hidden], [false, true]);
  view.control.fold(true);
  assert.deepEqual([view.select.hidden, view.entry.hidden, view.entry.textContent, view.entry.getAttribute('aria-haspopup')], [true, false, 'Validation speed', 'menu']);
  view.control.fold(false);
  assert.deepEqual([view.select.hidden, view.entry.hidden], [false, true]);
});
