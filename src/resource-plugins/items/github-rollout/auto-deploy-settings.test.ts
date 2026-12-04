import test from 'node:test';
import assert from 'node:assert/strict';
import { openAutoDeploySettings } from './auto-deploy-settings.ts';
import { speedChoices } from './validation-speed.ts';
import type { JsonObject } from '../../types.ts';

// Just enough of the DOM for the window: the selectors it and the speed's radio buttons use.
class Element {
  textContent = ''; className = ''; id = ''; type = ''; name = ''; value = ''; hidden = false; disabled = false; checked = false; tabIndex = 0;
  dataset: Record<string, string> = {}; style: Record<string, string> = {}; children: Element[] = []; parent?: Element; attributes = new Map<string, string>();
  onclick?: () => unknown; onchange?: () => unknown; oninput?: () => unknown; onpointerdown?: () => unknown; maxLength = -1; rows = 0;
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
  body: Element; activeElement?: Element; keydown?: (event: object) => void;
  constructor() { this.body = new Element('body', this); }
  createElement(tag: string) { return new Element(tag, this); }
  addEventListener(type: string, listener: (event: object) => void) { if (type === 'keydown') this.keydown = listener; }
  removeEventListener(type: string, listener: (event: object) => void) { if (type === 'keydown' && this.keydown === listener) this.keydown = undefined; }
  press(key: string) { this.keydown?.({ key, shiftKey: false, preventDefault() {}, stopPropagation() {} }); }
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
    const failure = failures[`${input.operation}:${input.speed ?? input.value ?? input.instructions}`]; if (failure) throw failure;
    return {};
  } };
  openAutoDeploySettings(opener as never, services as never, value => { saved.push(value); });
  await settle();
  const dialog = document.body.querySelector('.auto-deploy-settings')!;
  const button = (label: string) => dialog.querySelectorAll('button:not(:disabled)').find(node => node.textContent === label)!;
  const pick = (value: string) => { const radio = dialog.descendants().find(node => node.tag === 'input' && node.value === value)!; for (const other of dialog.querySelectorAll('input:checked')) other.checked = false; radio.checked = true; radio.onchange!(); };
  return { document, view, header, opener, dialog, calls, saved, button, pick };
}
const offer = (speed = 'normal', instructions = '') => ({ title: 'Auto deploy', armed: false, prompt: 'Auto deploy #42 “Batch exports”?', context: { sourceResourceId: 'pr-r' }, action: 'Start auto deploy',
  speed: { current: speed, options: speedChoices() }, instructions: { current: instructions, max: 2000 } });
const field = (window: Awaited<ReturnType<typeof open>>) => window.dialog.descendants().find(node => node.tag === 'textarea')!;
const type = (window: Awaited<ReturnType<typeof open>>, text: string) => { const box = field(window); box.value = text; box.oninput!(); };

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

test('Tell every validation sits under Speed with its hint, holds the pull request\'s text and is saved after the speed, before arming', async () => {
  const window = await open(offer('quick', 'Watch the queue depth.'));
  const box = field(window), heading = window.dialog.descendants().find(node => node.tag === 'h3' && node.textContent === 'Tell every validation')!;
  assert.equal(box.value, 'Watch the queue depth.'); assert.equal(box.maxLength, 2000);
  assert.equal(box.getAttribute('aria-labelledby'), heading.id);
  const hint = window.dialog.descendants().find(node => node.id === box.getAttribute('aria-describedby'))!;
  assert.equal(hint.textContent, 'Added to every validation of this pull request\'s rollouts as information from you. It never changes what counts as a pass.');
  const parts = window.dialog.children.map(node => node.children[0]?.textContent);
  assert.ok(parts.indexOf('Speed') < parts.indexOf('Tell every validation'), 'under Speed');
  window.pick('critical'); type(window, 'EU first.');
  await window.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(window.calls.map(call => [call.operation, call.speed ?? call.instructions ?? call.value]), [['settings', undefined], ['speed', 'critical'], ['instructions', 'EU first.'], ['set', 'arm']]);
  assert.equal(window.dialog.isConnected, false);
});

test('an unchanged text is not saved, and the count shows only near the limit', async () => {
  const window = await open(offer('normal', 'Watch it.'));
  const count = window.dialog.descendants().find(node => node.className === 'auto-deploy-settings-count')!;
  assert.equal(count.hidden, true);
  type(window, 'x'.repeat(1850));
  assert.deepEqual([count.hidden, count.textContent], [false, '1,850 / 2,000']);
  type(window, ' Watch it. ');
  await window.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(window.calls.map(call => call.operation), ['settings', 'set'], 'the same text, trimmed, is not saved again');
});

test('when arming fails, the text before is put back with the speed, or the window says which could not be', async () => {
  const back = await open(offer('quick', 'Before.'), { 'set:arm': new Error('GitHub is unreachable.') });
  back.pick('critical'); type(back, 'After.');
  await back.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(back.calls.map(call => [call.operation, call.speed ?? call.instructions ?? call.value]), [['settings', undefined], ['speed', 'critical'], ['instructions', 'After.'], ['set', 'arm'], ['speed', 'quick'], ['instructions', 'Before.']]);
  const alert = (window: Awaited<ReturnType<typeof open>>) => window.dialog.descendants().find(node => node.getAttribute('role') === 'alert')!.textContent;
  assert.equal(alert(back), 'GitHub is unreachable.');
  const stuck = await open(offer('quick', 'Before.'), { 'set:arm': new Error('GitHub is unreachable.'), 'instructions:Before.': new Error('offline') });
  type(stuck, 'After.');
  await stuck.button('Start auto deploy').onclick!(); await settle();
  assert.equal(alert(stuck), 'GitHub is unreachable. What every validation is told is still the new text: it could not be put back.');
});

test('while armed, Save saves a changed text without arming; a rollout with no pull request has no field', async () => {
  const armed = await open({ ...offer('normal', 'Before.'), title: 'Auto deploy settings', armed: true, action: 'Save' });
  type(armed, '');
  await armed.button('Save').onclick!(); await settle();
  assert.deepEqual(armed.calls.map(call => [call.operation, call.instructions]), [['settings', undefined], ['instructions', '']]);
  const alone = await open({ title: 'Auto deploy', armed: false, prompt: 'Auto deploy run #1842 from here?', context: { sourceResourceId: 'rollout-r' }, action: 'Start auto deploy', speedless: 'This rollout belongs to no pull request on the map, so its validations are Normal and are told nothing more.' });
  assert.equal(alone.dialog.descendants().some(node => node.tag === 'textarea'), false);
});

test('speed and text are saved as one: when the text cannot be saved, the speed saved before it is put back, in both forms', async () => {
  const alert = (window: Awaited<ReturnType<typeof open>>) => window.dialog.descendants().find(node => node.getAttribute('role') === 'alert')!;
  const steps = (window: Awaited<ReturnType<typeof open>>) => window.calls.map(call => [call.operation, call.speed ?? call.instructions ?? call.value]);
  for (const [form, settings, action] of [['Start', offer('quick', 'Before.'), 'Start auto deploy'], ['Save', { ...offer('quick', 'Before.'), title: 'Auto deploy settings', armed: true, action: 'Save' }, 'Save']] as const) {
    const window = await open(settings, { 'instructions:After.': new Error('The pull request is no longer on the map.') });
    window.pick('critical'); type(window, 'After.');
    await window.button(action).onclick!(); await settle();
    assert.deepEqual(steps(window), [['settings', undefined], ['speed', 'critical'], ['instructions', 'After.'], ['speed', 'quick']], form);
    assert.deepEqual([alert(window).hidden, alert(window).textContent], [false, 'The pull request is no longer on the map.'], form);
    assert.equal(window.dialog.isConnected, true, form); assert.deepEqual(window.saved, [], form);
    window.button('Cancel').onclick!();
    assert.equal(window.calls.length, 4, `${form}: Cancel then changes nothing more`);
  }
});

test('a speed that cannot be put back after the text failed says so beside the failure', async () => {
  const window = await open(offer('quick', 'Before.'), { 'instructions:After.': new Error('The pull request is no longer on the map.'), 'speed:quick': new Error('offline') });
  window.pick('critical'); type(window, 'After.');
  await window.button('Start auto deploy').onclick!(); await settle();
  const alert = window.dialog.descendants().find(node => node.getAttribute('role') === 'alert')!;
  assert.equal(alert.textContent, 'The pull request is no longer on the map. The speed is still Slow and critical: it could not be put back to Quick.');
});

test('when the speed cannot be saved, neither the text nor arming is tried', async () => {
  const window = await open(offer('quick', 'Before.'), { 'speed:critical': new Error('offline') });
  window.pick('critical'); type(window, 'After.');
  await window.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(window.calls.map(call => call.operation), ['settings', 'speed']);
  assert.equal(window.dialog.descendants().find(node => node.getAttribute('role') === 'alert')!.textContent, 'offline');
});

test('under the field, a note names the other pull requests that tell this rollout\'s validations something; none without them', async () => {
  const note = (window: Awaited<ReturnType<typeof open>>) => field(window).parent!.children.find(node => node.className === 'auto-deploy-settings-note');
  const one = await open({ ...offer('normal', 'Watch it.'), instructions: { current: 'Watch it.', max: 2000, others: ['#43'] } });
  assert.equal(note(one)?.textContent, 'Pull request #43 of these rollouts also tells their validations something; they are told that too.');
  const two = await open({ ...offer(), instructions: { current: '', max: 2000, others: ['#43', '#44'] } });
  assert.equal(note(two)?.textContent, 'Pull requests #43 and #44 of these rollouts also tell their validations something; they are told that too.');
  assert.equal(note(await open(offer())), undefined);
});

test('Cancel and Escape after typing a text close the window without saving it', async () => {
  for (const close of ['Cancel', 'Escape'] as const) {
    const window = await open(offer('normal', 'Before.'));
    type(window, 'After.'); window.pick('critical');
    if (close === 'Cancel') window.button('Cancel').onclick!(); else window.document.press('Escape');
    await settle();
    assert.deepEqual(window.calls.map(call => call.operation), ['settings'], close);
    assert.equal(window.dialog.isConnected, false, close); assert.deepEqual(window.saved, [], close);
  }
});

test('after a put-back fails, what is stored is the window\'s baseline: going back to the old value is sent, keeping the stuck one is not', async () => {
  const steps = (window: Awaited<ReturnType<typeof open>>) => window.calls.slice(1).map(call => [call.operation, call.speed ?? call.instructions ?? call.value]);
  const stuck = (failures: Record<string, Error>) => Object.assign(failures, { 'set:arm': new Error('GitHub is unreachable.'), 'speed:quick': new Error('offline'), 'instructions:Before.': new Error('offline') });
  const kept: Record<string, Error> = {}, window = await open(offer('quick', 'Before.'), stuck(kept));
  window.pick('critical'); type(window, 'After.');
  await window.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(steps(window), [['speed', 'critical'], ['instructions', 'After.'], ['set', 'arm'], ['speed', 'quick'], ['instructions', 'Before.']]);
  for (const key of Object.keys(kept)) delete kept[key];
  window.calls.length = 1;
  await window.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(steps(window), [['set', 'arm']], 'the stuck speed and text are what is stored: nothing to save again');

  const reverted: Record<string, Error> = {}, back = await open(offer('quick', 'Before.'), stuck(reverted));
  back.pick('critical'); type(back, 'After.');
  await back.button('Start auto deploy').onclick!(); await settle();
  for (const key of Object.keys(reverted)) delete reverted[key];
  back.pick('quick'); type(back, 'Before.');
  back.calls.length = 1;
  await back.button('Start auto deploy').onclick!(); await settle();
  assert.deepEqual(steps(back), [['speed', 'quick'], ['instructions', 'Before.'], ['set', 'arm']], 'going back to the old values is a change from what is stored');
});
