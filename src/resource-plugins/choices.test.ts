import test from 'node:test';
import assert from 'node:assert/strict';
import { choiceInput, loadResourceChoices } from './choices.ts';
import type { JsonValue, ResourceChoices } from './types.ts';

const closing = { prompt: 'Close #42?', note: 'You can reopen it later.', action: 'Close pull request', text: { field: 'comment', label: 'Comment (optional)', maxLength: 20 } };
const choices: ResourceChoices = { current: '', context: { sourceResourceId: 'pr' }, options: [{ id: 'draft', label: 'Convert to draft' }, { id: 'close', label: 'Close pull request…', confirm: closing }] };
const services = (value: unknown) => ({ runAction: async () => value as JsonValue });

test('a confirmed option carries its optional text in its declared field, and only when non-empty', () => {
  assert.deepEqual({ ...choiceInput(choices, 'close', 'Superseded by #43'), requestId: '' }, { sourceResourceId: 'pr', value: 'close', comment: 'Superseded by #43', requestId: '' });
  for (const text of [undefined, '', '  \n']) assert.equal('comment' in choiceInput(choices, 'close', text), false);
  assert.equal('comment' in choiceInput(choices, 'draft', 'ignored'), false, 'options without a text field never send one');
  assert.throws(() => choiceInput(choices, 'close', 'x'.repeat(21)), /at most 20 characters/);
});

const takeover = { prompt: 'Auto deploy run #7 from here?', action: 'Start auto deploy', pick: { field: 'catchUp', label: 'Phases that already ran', options: [
  { id: 'validate', label: 'Validate what shipped first', note: 'Validated before the next gate.', plan: [{ name: 'staging', text: 'deployed 14:12 · validate now', tone: 'do' as const }], foot: 'One validation (staging) before production.' },
  { id: 'accept', label: 'Start from the next phase', plan: [{ name: 'staging', text: 'counts as accepted, not validated', tone: 'risk' as const }] }] } };
const picking: ResourceChoices = { current: '', context: { sourceResourceId: 'rollout', from: 'here' }, options: [{ id: 'arm', label: 'Start auto deploy', confirm: takeover }] };

test('a confirmation with a pick sends the picked option in its declared field, the first one unless another was picked', async () => {
  assert.deepEqual({ ...choiceInput(picking, 'arm'), requestId: '' }, { sourceResourceId: 'rollout', from: 'here', value: 'arm', catchUp: 'validate', requestId: '' });
  assert.equal(choiceInput(picking, 'arm', undefined, 'accept').catchUp, 'accept');
  assert.throws(() => choiceInput(picking, 'arm', undefined, 'other'), /unavailable/);
  assert.equal((await loadResourceChoices(services(picking), 'options', 'github.rollout.autoDeploy')).options[0].confirm?.pick?.options.length, 2);
  for (const pick of [{ ...takeover.pick, field: 'value' }, { ...takeover.pick, field: 'from' }, { ...takeover.pick, options: [] }, { ...takeover.pick, options: [{ id: '', label: 'x' }] }, { ...takeover.pick, options: [{ id: 'a', label: 'x', plan: [{ name: 'p', text: 'y'.repeat(301) }] }] }])
    await assert.rejects(loadResourceChoices(services({ ...picking, options: [{ id: 'arm', label: 'Start auto deploy', confirm: { ...takeover, pick } }] }), 'options', 'github.rollout.autoDeploy'), /inconsistent/, JSON.stringify(pick));
});

/** Answers each ask in turn with the given value, or throws when it is an Error; records the inputs. */
function asked(...answers: unknown[]) {
  const inputs: unknown[] = [];
  return { inputs, runAction: async (_operation: string, input: unknown) => { inputs.push((input as { input: unknown }).input); const answer = answers.shift(); if (answer instanceof Error) throw answer; return answer as JsonValue; } };
}

test('a person\'s ask is one request, flagged so the item answers from its saved read', async () => {
  const service = asked(choices);
  assert.deepEqual(await loadResourceChoices(service, 'pr.state.options'), choices);
  assert.deepEqual(service.inputs, [{ cached: true }]);
});

test('choices with a malformed confirmation are refused before anything is shown', async () => {
  assert.deepEqual(await loadResourceChoices(services(choices), 'pr.state.options'), choices);
  const bad = (confirm: unknown) => loadResourceChoices(services({ ...choices, options: [{ id: 'close', label: 'Close', confirm }] }), 'pr.state.options');
  for (const confirm of [{ action: 'Close' }, { prompt: 'Close?' }, { ...closing, text: { ...closing.text, field: 'value' } }, { ...closing, text: { ...closing.text, field: 'sourceResourceId' } },
    { ...closing, text: { ...closing.text, field: 'requestId' } }, { ...closing, text: { ...closing.text, maxLength: 0 } }, { ...closing, text: { ...closing.text, label: '' } }, { ...closing, prompt: 'x'.repeat(501) }, { ...closing, back: '' }, { ...closing, back: 'x'.repeat(41) }])
    await assert.rejects(bad(confirm), /unavailable|inconsistent/, JSON.stringify(confirm));
  assert.equal((await bad({ ...closing, back: 'Keep open' })).options[0].confirm?.back, 'Keep open', 'the way back names what stays');
});

test('an option may open a view of the item instead of applying, named by a short request', async () => {
  const opening: ResourceChoices = { current: '', context: { sourceResourceId: 'pr' }, options: [{ id: 'arm', label: 'Start auto deploy', view: 'auto-deploy-settings' }] };
  assert.equal((await loadResourceChoices(services(opening), 'options', 'github.rollout.autoDeploy')).options[0].view, 'auto-deploy-settings');
  for (const view of ['', 'x'.repeat(81), 7]) await assert.rejects(loadResourceChoices(services({ ...opening, options: [{ id: 'arm', label: 'Start auto deploy', view }] }), 'options', 'github.rollout.autoDeploy'), /inconsistent/, String(view));
});

test('a required text field refuses a blank answer before anything is sent', async () => {
  const naming = { prompt: 'Declare a major incident?', action: 'Declare incident', text: { field: 'name', label: 'Name', maxLength: 255, required: true } };
  const declaring: ResourceChoices = { current: '', context: { sourceResourceId: 'shift' }, options: [{ id: 'MAJOR', label: 'Major', confirm: naming }] };
  for (const text of ['', '  \n']) assert.throws(() => choiceInput(declaring, 'MAJOR', text), /Name is required/);
  const built = choiceInput(declaring, 'MAJOR');
  assert.deepEqual(built, { sourceResourceId: 'shift', value: 'MAJOR', requestId: built.requestId }, 'a menu built before the name is typed still has its mutation');
  assert.equal(choiceInput(declaring, 'MAJOR', 'Checkout down').name, 'Checkout down');
  assert.equal((await loadResourceChoices(services(declaring), 'declare')).options[0].confirm?.text?.required, true);
  await assert.rejects(loadResourceChoices(services({ ...declaring, options: [{ id: 'MAJOR', label: 'Major', confirm: { ...naming, text: { ...naming.text, required: 'yes' } } }] }), 'declare'), /inconsistent/);
});
