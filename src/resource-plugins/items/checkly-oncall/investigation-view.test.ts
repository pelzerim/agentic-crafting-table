import test from 'node:test';
import assert from 'node:assert/strict';
import { mountInvestigation } from './investigation-view.ts';
import type { InvestigationView } from './investigation-view.ts';
import type { JsonObject } from '../../types.ts';

// Just enough of the DOM for the panel: text is only ever set as textContent.
class Element {
  textContent = ''; className = ''; type = ''; title = ''; href = ''; target = ''; rel = ''; hidden = false; disabled = false;
  dataset: Record<string, string> = {}; style: Record<string, string> = {}; children: Element[] = []; attributes = new Map<string, string>();
  classList = { add: (name: string) => { this.className = `${this.className} ${name}`.trim(); } };
  onclick?: (event?: unknown) => unknown;
  readonly tag: string; readonly ownerDocument: Document;
  constructor(tag: string, owner: Document) { this.tag = tag; this.ownerDocument = owner; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  toggleAttribute(name: string, on: boolean) { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); }
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  get text(): string { return [this.textContent, ...this.children.map(child => child.text)].filter(Boolean).join(' | '); }
  all(tag: string): Element[] { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.all(tag)]); }
}
const document = {} as Document;
Object.assign(document, { createElement: (tag: string) => new Element(tag, document), createElementNS: (_namespace: string, tag: string) => new Element(tag, document) });
const settle = () => new Promise(resolve => setImmediate(resolve));
const NOW = Date.now();
const REPORT = { verdict: 'flaky', confidence: 'medium', summary: '<b>Single slow probes</b> from one location.', evidence: [{ source: 'checks', text: 'Only the north location was slow.' }],
  fix: { kind: 'code', pullRequestUrl: 'https://github.com/acme/shop/pull/812' }, settings: [{ name: 'Hold time', now: '0 s', proposed: '120 s', why: 'Single probes fire it.' }], skills: ['alert-investigation', 'logs'] };
const run = (change: Record<string, unknown> = {}): never => ({ id: 'r1', state: 'reported', by: 'alert', queuedAt: NOW - 600_000, startedAt: NOW - 540_000, finishedAt: NOW - 300_000, agentNodeId: 'agent-1', provider: 'claude', agent: 'Claude', agentOnTable: true,
  told: { skill: 'alert-investigation', draftPullRequests: true }, history: [...new Array(29).fill(0), 2], report: REPORT, ...change }) as never;

function mount(views: InvestigationView[]) {
  const calls: JsonObject[] = [], opened: string[] = [], section = new Element('section', document);
  const panel = mountInvestigation(section as unknown as HTMLElement, { runAction: async (_id: string, input: JsonObject) => { calls.push(input); return input.operation === 'read' ? views.shift() ?? views.at(-1) : {}; }, openResource: (id: string) => opened.push(id), openUrl: (url: string) => opened.push(url) } as never);
  return { section, calls, opened, panel, buttons: () => section.all('button').map(button => button.textContent) };
}

test('without an investigation: the reason and "Investigate with an agent"', async () => {
  const view = mount([{ reason: 'Investigations are off in Settings.', available: true }]);
  await view.panel.load(); await settle();
  assert.match(view.section.text, /Investigation \| Investigate with an agent \| Investigations are off in Settings\./);
  assert.deepEqual(view.buttons(), ['Investigate with an agent']);
  const first = mount([{ reason: 'Not started by itself: it was first seen acknowledged.', available: true }]);
  await first.panel.load(); assert.match(first.section.text, /first seen acknowledged/);
});

test('while it runs: what it was asked, Show the agent and Stop; Stop reads the panel again, nothing polls', async () => {
  const view = mount([{ run: run({ state: 'running', finishedAt: undefined, report: undefined }), available: true }, { run: run({ state: 'stopped', report: undefined }), available: true }]);
  await view.panel.load(); await settle();
  assert.match(view.section.text, /Investigating \| Claude · started by the alert · since \d\d:\d\d/);
  assert.match(view.section.text, /Asked to run alert-investigation: find what fails and why, judge the alert from its 30 days of history, and open a draft pull request if the fix is small and clear\. Then report once\./);
  assert.deepEqual(view.buttons(), ['Show the agent', 'Stop']);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(view.calls, [{ operation: 'read' }], 'one read when the view opens');
  view.section.all('button').find(button => button.textContent === 'Stop')!.onclick!();
  await settle(); await settle();
  assert.deepEqual(view.calls, [{ operation: 'read' }, { operation: 'stop' }, { operation: 'read' }]);
  assert.match(view.section.text, /Stopped \| .*You stopped it\./);
  assert.deepEqual(view.buttons(), ['Show the agent', 'Investigate again']);
});

test('findings: verdict, confidence, agent, time; summary as plain text; evidence; the pull request; settings; history; how it worked', async () => {
  const view = mount([{ run: run(), pullRequest: { kind: 'code', url: 'https://github.com/acme/shop/pull/812', resourceId: 'pr-resource' }, available: true }]);
  await view.panel.load();
  const text = view.section.text;
  assert.match(text, /Likely flaky \| medium confidence · Claude · 4 min · finished \d\d:\d\d/);
  assert.ok(text.includes('<b>Single slow probes</b> from one location.'), 'shown as written, not as markup');
  assert.match(text, /Evidence \| .*checks \| Only the north location was slow\./);
  assert.match(text, /Fix \| .*Fix PR \| acme\/shop#812 \| Opened by the agent as a draft\. It merges and deploys nothing\. \| Open/);
  assert.match(text, /Alert settings \| .*Setting \| Now \| Proposed \| Why \| .*Hold time \| 0 s \| 120 s \| Single probes fire it\./);
  assert.match(text, /This alert, last 30 days \| .*30 days ago \| 0 firings before today · 2 today \| today/);
  assert.match(text, /How it worked \| .*alert-investigation \| logs \| It could not acknowledge, snooze, escalate or resolve anything: the app refuses those to agents\. A flaky verdict does not quiet the alert\./);
  assert.equal(view.section.all('span').filter(span => span.className === 'oncall-history-bar').length, 30);
  view.section.all('button').find(button => button.textContent === 'Open')!.onclick!();
  assert.deepEqual(view.opened, ['pr-resource']);
  assert.deepEqual(view.buttons(), ['Show the agent', 'Investigate again', 'Open']);
});

test('waiting, gave no report and interrupted each say so', async () => {
  const waiting = mount([{ run: run({ state: 'waiting', startedAt: undefined, finishedAt: undefined, report: undefined, agentOnTable: false }), available: true }]);
  await waiting.panel.load();
  assert.match(waiting.section.text, /Waiting to investigate \| started by the alert · queued \d\d:\d\d/);
  assert.deepEqual(waiting.buttons(), ['Stop']);
  for (const [state, line] of [['no-report', /Gave no report \| .*It gave no report: 45 minutes of work went by, or it sat idle at its prompt\./], ['interrupted', /Interrupted \| .*It was cut off when the app quit\. Nothing was started again\./]] as const) {
    const view = mount([{ run: run({ state, report: undefined }), available: true }]);
    await view.panel.load();
    assert.match(view.section.text, line);
    assert.deepEqual(view.buttons(), ['Show the agent', 'Investigate again']);
  }
});

test('a run that left the queue says why and offers to start one', async () => {
  const view = mount([{ run: run({ state: 'skipped', startedAt: undefined, report: undefined, agentOnTable: false, reason: 'Not started: investigations were turned off in Settings.' }), available: true }]);
  await view.panel.load();
  assert.match(view.section.text, /Not started \| .*Not started: investigations were turned off in Settings\./);
  assert.deepEqual(view.buttons(), ['Investigate with an agent']);
});

test('an agent that waits for the person: Waiting for you, and the way to it', async () => {
  const view = mount([{ run: run({ state: 'running', finishedAt: undefined, report: undefined, waitingSince: new Date(NOW).toISOString() }), available: true }]);
  await view.panel.load();
  assert.match(view.section.text, /Waiting for you \| Claude · started by the alert/);
  assert.match(view.section.text, /The agent waits for your answer to a question or a permission\. Show the agent to answer it\./);
  assert.deepEqual(view.buttons(), ['Show the agent', 'Stop']);
});

test('once the conversation is gone the panel says so and offers no Show the agent; the findings stay', async () => {
  const view = mount([{ run: run({ agentOnTable: false }), available: true }]);
  await view.panel.load();
  assert.match(view.section.text, /The agent's conversation is gone: it was removed after the run ended\. The findings stay\./);
  assert.match(view.section.text, /Evidence/);
  assert.deepEqual(view.buttons(), ['Investigate again']);
});

test('a repeat keeps the earlier findings under the running state; a failed start gives its reason', async () => {
  const view = mount([{ run: run({ id: 'r2', state: 'running', finishedAt: undefined, report: undefined, by: 'person' }), findings: run(), available: true }]);
  await view.panel.load();
  assert.match(view.section.text, /Investigating \| Claude · started by you.*Earlier findings \| Likely flaky/);
  const failed = mount([{ run: run({ state: 'failed', report: undefined, startedAt: undefined, agentOnTable: false, error: 'Claude is not installed here.' }), available: true }]);
  await failed.panel.load();
  assert.match(failed.section.text, /Could not start \| .*It could not start: Claude is not installed here\./);
  assert.deepEqual(failed.buttons(), ['Investigate again']);
});

test('the panel and its skill tags have the app\'s stepped pixel corners, no rounded ones', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8'), rule = (selector: string) => new RegExp(`${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  assert.doesNotMatch(css, /border-radius:\s*[1-9]/);
  assert.match(rule('.oncall-detail .oncall-investigation'), /border-image: var\(--pixel-panel-border\) 9 \/ 9px \/ 0 stretch;[^]*clip-path: var\(--act-shape-panel\)/);
  assert.match(rule('.oncall-detail .oncall-tag'), /border-image: var\(--pixel-control-border\) 5 \/ 5px \/ 0 stretch;[^]*clip-path: var\(--act-shape-control\)/);
});

test('alerts investigated together: the count and incident, then how many it explains and the rest, each opening its card or placing it', async () => {
  const together = { count: 14, incident: { number: 13, name: 'Shop outage' }, explained: 12, notExplained: [{ groupId: 'g3', number: 'A3', title: 'Search API errors', priority: 'P3', resourceId: 'card-3' }, { groupId: 'g9', number: 'A9', title: 'Payment webhook failing', priority: 'P3' }],
    joinedLater: [{ groupId: 'g15', title: 'Shop API p95 above 2 s', priority: 'P3' }] };
  const view = mount([{ run: run({ set: { id: 'burst:x', priority: 'P1', alerts: [], more: 0 } }), together, available: true }]);
  await view.panel.load(); await settle();
  assert.match(view.section.text, /Investigated together: 14 alerts · INC-13 Shop outage/);
  assert.match(view.section.text, /Explains 12 of 14 \| Not explained by it: \| A3 · P3 \| Search API errors \| A9 · P3 \| Payment webhook failing \| Show on map/);
  assert.match(view.section.text, /<b>Single slow probes<\/b> from one location\. \| Explains 12 of 14 .*Joined later, not looked at .*Evidence \|/, 'the summary comes first, then what it explains, then the rest of the findings');
  assert.match(view.section.text, /Joined later, not looked at \| P3 \| Shop API p95 above 2 s \| Show on map/);
  view.section.all('button').find(button => button.attributes.get('aria-label') === 'Open: Search API errors')!.onclick!();
  assert.deepEqual(view.opened, ['card-3']);
  view.section.all('button').find(button => button.textContent === 'Show on map')!.onclick!(); await settle();
  assert.deepEqual(view.calls.at(-1), { kind: 'alert', id: 'g9' });
  const running = mount([{ run: run({ state: 'running', report: undefined, finishedAt: undefined }), together: { count: 6, notExplained: [], joinedLater: [] }, available: true }]);
  await running.panel.load(); await settle();
  assert.match(running.section.text, /Investigated together: 6 alerts/); assert.doesNotMatch(running.section.text, /Explains/);
});

test('another alert of the set names the alert that carries it, opens it, and offers its own investigation', async () => {
  const view = mount([{ carriedBy: { title: 'Shop API p95 above 2 s', resourceId: 'card-lead', label: 'Not explained', tone: 'neutral' }, available: true }]);
  await view.panel.load(); await settle();
  assert.match(view.section.text, /Not explained \| Investigated together with other alerts, from Shop API p95 above 2 s/);
  assert.deepEqual(view.buttons(), ['Open that alert', 'Investigate with an agent']);
  view.section.all('button')[0].onclick!();
  assert.deepEqual(view.opened, ['card-lead']);
});

test('an incident without an alert that carries an investigation shows no panel', async () => {
  const calls: JsonObject[] = [], section = new Element('section', document);
  const panel = mountInvestigation(section as unknown as HTMLElement, { runAction: async (_id: string, input: JsonObject) => { calls.push(input); throw new Error('No alert of this incident carries an investigation.'); }, openResource: () => {} } as never, true);
  await panel.load(); await settle();
  assert.equal(section.hidden, true);
});
