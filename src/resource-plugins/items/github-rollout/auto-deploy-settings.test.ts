import test from 'node:test';
import assert from 'node:assert/strict';
import { openAutoDeploySettings } from './auto-deploy-settings.ts';
import { speedChoices } from './validation-speed.ts';
import type { JsonObject } from '../../types.ts';

// Just enough of the DOM for the window: the selectors it and the speed's radio buttons use.
class Element {
  textContent = ''; className = ''; id = ''; type = ''; name = ''; value = ''; hidden = false; disabled = false; checked = false; tabIndex = 0;
  dataset: Record<string, string> = {}; style: Record<string, string> = {}; children: Element[] = []; parent?: Element; attributes = new Map<string, string>();
  onclick?: () => unknown; onchange?: () => unknown; onpointerdown?: () => unknown;
  readonly tag: string; readonly ownerDocument: FakeDocument;
  constructor(tag: string, owner: FakeDocument) { this.tag = tag; this.ownerDocument = owner; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  append(...children: Element[]) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren(...children: Element[]) { for (const child of this.children) child.parent = undefined; this.children = []; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = undefined; }
  get isConnected(): boolean { return this === this.ownerDocument.body || Boolean(this.parent?.isConnected); }
  contains(node: Element) { for (let at: Element | undefined = node; at; at = at.parent) if (at === this) return true; return false; }
  focus() { this.ownerDocument.activeElement = this; }
  matches(selector: string) {
    return selector.split(',').map(part => part.trim()).some(part => part === 'input:checked' ? this.tag === 'input' && this.checked
      : part === 'button:not(:disabled)' ? this.tag === 'button' && !this.disabled : part === 'input:not(:disabled)' ? this.tag === 'input' && !this.disabled
      : part === '[data-expanded-item-id]' ? 'expandedItemId' in this.dataset : part.startsWith('.') ? this.className.split(' ').includes(part.slice(1)) : false);
  }
  descendants(): Element[] { return this.children.flatMap(child => [child, ...child.descendants()]); }
  querySelectorAll(selector: string) { return this.descendants().filter(node => node.matches(selector)); }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector: string) { for (let at: Element | undefined = this; at; at = at.parent) if (at.matches(selector)) return at; return null; }
}
class FakeDocument {
  body: Element; activeElement?: Element;
  constructor() { this.body = new Element('body', this); }
  createElement(tag: string) { return new Element(tag, this); }
  addEventListener() {} removeEventListener() {}
}
const settle = () => new Promise(resolve => setImmediate(resolve));

/** A pull request's view with its header and an opener in it, and the window opened from that opener. */
async function open(settings: JsonObject, failures: Record<string, Error> = {}) {
  const document = new FakeDocument(), view = document.createElement('div'), header = document.createElement('div'), opener = document.createElement('button');
  view.dataset.expandedItemId = 'pr'; header.className = 'card-heading'; header.append(opener); view.append(header); document.body.append(view);
  const calls: JsonObject[] = [], saved: unknown[] = [];
  const services = { runAction: async (_action: string, input: JsonObject) => {
    calls.push(input);
    if (input.operation === 'settings') return settings;
    const failure = failures[`${input.operation}:${input.speed ?? input.value}`]; if (failure) throw failure;
    return {};
  } };
  openAutoDeploySettings(opener as never, services as never, value => { saved.push(value); });
  await settle();
  const dialog = document.body.querySelector('.auto-deploy-settings')!;
  const button = (label: string) => dialog.querySelectorAll('button:not(:disabled)').find(node => node.textContent === label)!;
  const pick = (value: string) => { const radio = dialog.descendants().find(node => node.tag === 'input' && node.value === value)!; for (const other of dialog.querySelectorAll('input:checked')) other.checked = false; radio.checked = true; radio.onchange!(); };
  return { document, view, header, opener, dialog, calls, saved, button, pick };
}
const offer = (speed = 'normal') => ({ title: 'Auto deploy', armed: false, prompt: 'Auto deploy #42 “Batch exports”?', context: { sourceResourceId: 'pr-r' }, action: 'Start auto deploy', speed: { current: speed, options: speedChoices() } });

test('Cancel closes the window with nothing changed and focus back on what opened it', async () => {
  const window = await open(offer());
  window.pick('critical');
  window.button('Cancel').onclick!();
  assert.deepEqual(window.calls.map(call => call.operation), ['settings']);
  assert.equal(window.dialog.isConnected, false); assert.equal(window.document.activeElement, window.opener); assert.deepEqual(window.saved, []);
});

test('when arming fails after the speed was saved, the speed before is put back and the window stays open with the failure', async () => {
  const window = await open(offer('quick'), { 'set:arm': new Error('GitHub is unreachable.') });
  window.pick('critical');
  await window.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(window.calls.map(call => [call.operation, call.speed ?? call.value]), [['settings', undefined], ['speed', 'critical'], ['set', 'arm'], ['speed', 'quick']]);
  assert.equal(window.dialog.isConnected, true);
  const alert = window.dialog.descendants().find(node => node.getAttribute('role') === 'alert')!;
  assert.deepEqual([alert.hidden, alert.textContent], [false, 'GitHub is unreachable.']);
  assert.equal(window.button('Start auto deploy').disabled, false, 'the person can try again');
  assert.deepEqual(window.saved, []);
});

test('a speed that cannot be put back says so beside the failure', async () => {
  const window = await open(offer('quick'), { 'set:arm': new Error('GitHub is unreachable.'), 'speed:quick': new Error('offline') });
  window.pick('critical');
  await window.button('Start auto deploy').onclick!(); await settle();
  const alert = window.dialog.descendants().find(node => node.getAttribute('role') === 'alert')!;
  assert.equal(alert.textContent, 'GitHub is unreachable. The speed is still Slow and critical: it could not be put back to Quick.');
});

test('closing returns focus to the view\'s header when what opened the window is gone or disabled', async () => {
  const disabled = await open(offer());
  disabled.opener.disabled = true;
  disabled.button('Cancel').onclick!();
  assert.equal(disabled.document.activeElement, disabled.header);
  const gone = await open(offer());
  gone.opener.remove();
  gone.button('Cancel').onclick!();
  assert.equal(gone.document.activeElement, gone.header);
});
