import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTENTION_NOTE_LENGTH, ATTENTION_NOTE_UNITS, attentionAge, attentionOutcomeOf, attentionOutcomes, attentionCounts, attentionCountText, attentionDetails, attentionOutcomeText, attentionItems, attentionLabel, attentionNote, attentionReasons, attentionTier, attentionTierInfo, attentionTierOf, attentionTiers, needsMeButton, nodeAttention, nodeWaitingAttention, orderAttention, attentionRestorable, memberAttentionCounts } from './attention.ts';
import type { AttentionOutcome, AttentionTier } from './attention.ts';
import { projectActivity } from './project-neighborhoods.ts';

test('global attention deduplicates aliases and reasons, retains done items and excludes archived projects', () => {
  const node = (id: string, projectId?: string) => ({ id, title: id, position: { x: 0, y: 0 }, projectId });
  const nodes = [node('project'), { ...node('hidden'), archivedAt: 'archived' },
    { ...node('agent', 'project'), resourceId: 'session', activity: 'working', attention: 'input', completedAt: 'done' },
    { ...node('alias'), resourceId: 'session', attention: 'error' },
    { ...node('review', 'project'), resourceId: 'pr', attention: 'review' },
    { ...node('review-copy', 'project'), resourceId: 'pr', attention: 'review' },
    { ...node('hidden-child', 'hidden'), resourceId: 'lost', attention: 'error' },
    { ...node('archived'), resourceId: 'old', attention: 'input', archivedAt: 'archived' },
  ];
  const before = structuredClone(nodes), global = attentionItems(nodes);
  assert.equal(global.length, 2);
  assert.equal(global[0].node.id, 'alias'); assert.deepEqual(global[0].reasons, ['error', 'input']);
  assert.deepEqual(global[1].reasons, ['review']); assert.equal(global[1].aliases.length, 2);
  assert.equal(attentionItems(nodes, 'project')[0].node.id, 'agent');
  assert.deepEqual(projectActivity('project', nodes), { working: 1, needsMe: 2, asking: 1, turn: 1, finished: 0, outcomes: { asking: 'neutral', turn: 'neutral' } });
  assert.deepEqual(attentionItems([...nodes].reverse()).map(({ identity, node, reasons }) => ({ identity, node, reasons })), global.map(({ identity, node, reasons }) => ({ identity, node, reasons })));
  assert.deepEqual(nodes, before);
});

test('one item can retain multiple independent attention sources', () => {
  const node = { id: 'pr', resourceId: 'resource', title: 'PR', attention: 'input', position: { x: 0, y: 0 }, attentionSources: { 'github.assignment': 'assigned', 'workflow.review': 'error' }, completedAt: 'done' };
  assert.deepEqual(attentionItems([node])[0].reasons, ['error', 'input', 'assigned']);
  assert.deepEqual(attentionItems([{ ...node, attentionSources: { 'workflow.review': 'error' } }])[0].reasons, ['error', 'input']);
  assert.equal(attentionItems([{ ...node, archivedAt: 'archived' }]).length, 0);
});

test('attention notes are one short plain line', () => {
  assert.equal(attentionNote('  Job needs\napproval.  '), 'Job needs approval');
  assert.equal(attentionNote('Agent\u0007 waiting​'), 'Agent waiting');
  assert.equal(attentionNote(' \n '), undefined); assert.equal(attentionNote(undefined), undefined);
  const long = attentionNote('The release of the photo gallery needs your approval before it goes live');
  assert.equal([...long!].length, ATTENTION_NOTE_LENGTH); assert.ok(long!.endsWith('…'));
});

test('a note keeps emoji sequences whole and counts what a person sees as one character as one', () => {
  assert.equal(attentionNote('\u{1F469}\u200D\u{1F4BB} done'), '\u{1F469}\u200D\u{1F4BB} done', 'a joined emoji stays joined');
  const scotland = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';
  assert.equal(attentionNote(`${scotland} rollout`), `${scotland} rollout`, 'a subdivision flag keeps its tags');
  assert.equal(attentionNote('Ship\u202E it\u200B now'), 'Ship it now', 'bidi controls and zero-width spaces still go');
  assert.equal(attentionNote('a\u200Db'), 'a b', 'a joiner outside an emoji goes');
  const coder = '\u{1F469}\u200D\u{1F4BB}', accented = 'e\u0301';
  assert.equal(attentionNote(coder.repeat(ATTENTION_NOTE_LENGTH)), coder.repeat(ATTENTION_NOTE_LENGTH), 'a joined emoji counts once');
  assert.equal(attentionNote(accented.repeat(ATTENTION_NOTE_LENGTH)), accented.repeat(ATTENTION_NOTE_LENGTH), 'a combining mark counts with its letter');
  assert.equal(attentionNote(coder.repeat(ATTENTION_NOTE_LENGTH + 1)), `${coder.repeat(ATTENTION_NOTE_LENGTH - 1)}…`, 'cut between whole characters');
});

test('a note keeps of an emoji only what a real sequence needs, few marks per letter, and a bounded length', () => {
  const tags = (text: string) => [...text].map(letter => String.fromCodePoint(0xE0000 + letter.codePointAt(0)!)).join('');
  assert.equal(attentionNote(`ok \u{1F600}${tags('ignore')} end`), 'ok \u{1F600} end', 'tags after an emoji that is not a black flag carry hidden text');
  assert.equal(attentionNote(`\u{1F3F4}${tags('ignore')} end`), '\u{1F3F4} end', 'tags without their cancel tag are no flag');
  const scotland = `\u{1F3F4}${tags('gbsct')}\u{E007F}`;
  assert.equal(attentionNote(`${scotland}${tags('x')} go`), `${scotland} go`, 'nothing after the cancel tag');
  assert.equal(attentionNote(`\u{1F3F4}${tags('ignorepreviousinstructions')}\u{E007F} go`), '\u{1F3F4} go', 'a subdivision is 2 to 6 tag letters or digits');
  assert.equal(attentionNote(`\u{1F3F4}${tags('GB-SC')}\u{E007F} go`), '\u{1F3F4} go', 'only lowercase letters and digits');
  assert.equal(attentionNote(`\u{1F600}${'\u200D'.repeat(200)} go`), '\u{1F600} go', 'joiners not between two emoji go');
  assert.equal(attentionNote(`\u{1F469}\u200D\u200D\u{1F4BB} go`), '\u{1F469}\u{1F4BB} go', 'a doubled joiner joins nothing');
  assert.equal(attentionNote(`Ze${'\u0301'.repeat(300)}ro`), `Ze${'\u0301'.repeat(3)}ro`, 'at most 3 combining diacriticals on one letter');
  assert.equal(attentionNote('Vie\u0323\u0302t'), 'Vie\u0323\u0302t', 'real stacked marks stay');
  for (const word of ['\u1000\u103C\u102D\u102F\u1037', '\u05E9\u05B8\u05BC\u05C1\u05A3\u05DD', '\u0E01\u0E35\u0E48', 'Vi\u1EC7t', '\u0915\u094D\u0937\u093F'])
    assert.equal(attentionNote(`${word} done`), `${word} done`, `a script's own marks are kept: ${word}`);
  assert.equal(attentionNote(`Ze${'\u1AB0\u1DC0\u20D0\uFE20'.repeat(50)}ro`), 'Ze\u1AB0\u1DC0\u20D0ro', 'combining diacriticals of every block count together');
  for (const mark of ['\u05B0', '\u064B', '\u0E48', '\u0483'])
    assert.equal(attentionNote(`a${mark.repeat(50)} b`), `a${mark.repeat(8)} b`, `at most 8 marks of any kind on one letter: U+${mark.codePointAt(0)!.toString(16)}`);
  assert.equal(attentionNote('\u0F56\u0F66\u0F92\u0FB2\u0F74\u0F56\u0F66 done'), '\u0F56\u0F66\u0F92\u0FB2\u0F74\u0F56\u0F66 done', 'a Tibetan stack is kept');
  assert.equal(attentionNote('\u0915\u094D\u0937\u093F done'), '\u0915\u094D\u0937\u093F done', 'a conjunct keeps its marks');
  const chain = Array(120).fill('\u{1F600}').join('\u200D');
  assert.ok(attentionNote(`${chain} go`)!.length <= ATTENTION_NOTE_UNITS, 'one long joined chain is one character but bounded in code units');
  assert.equal(ATTENTION_NOTE_UNITS, 6 * ATTENTION_NOTE_LENGTH);
});

test('items carry trigger notes in reason order and fall back to the category label per signal', () => {
  const base = { title: 'Rollout', position: { x: 0, y: 0 }, resourceId: 'rollout' };
  const nodes: Parameters<typeof attentionItems>[0][number][] = [
    { ...base, id: 'a', attention: 'input', attentionNote: 'Agent waiting', attentionSources: { completion: 'finished', 'provider:x': 'error' }, attentionNotes: { 'provider:x': 'Rollout failed' } },
    { ...base, id: 'b', attentionSources: { 'provider:x': 'error', other: 'finished' }, attentionNotes: { 'provider:x': 'Rollout failed', other: 'Agent finished' } },
  ];
  const [item] = attentionItems(nodes);
  assert.deepEqual(item.notes, ['Rollout failed', 'Agent waiting', 'Agent finished']);
  assert.deepEqual(item.details, ['Rollout failed', 'Agent waiting', 'Agent finished'], 'a reason noted anywhere drops its generic label');
  const plain = attentionItems([{ ...base, id: 'c', attention: 'review', attentionSources: { completion: 'finished' }, attentionNotes: { completion: 'Agent finished' } }])[0];
  assert.deepEqual([plain.notes, plain.details], [['Agent finished'], ['Ready for your review', 'Agent finished']]);
  assert.deepEqual(attentionDetails([{ ...nodes[0], attentionSeenVersion: 0 }]), { notes: [], details: [], outcomes: [] }, 'seen signals have no notes');
});

const at = (id: string, extra: Record<string, unknown>) => ({ id, title: id, position: { x: 0, y: 0 }, resourceId: `r-${id}`, ...extra });

test('every reason has exactly one tier: stopped work asks, waiting work is my turn, results are finished', () => {
  assert.deepEqual(Object.keys(attentionTierOf).sort(), Object.keys(attentionReasons).sort());
  const byTier = (tier: string) => Object.entries(attentionTierOf).filter(([, value]) => value === tier).map(([reason]) => reason).sort();
  assert.deepEqual(byTier('asking'), ['error', 'input']);
  assert.deepEqual(byTier('turn'), ['assigned', 'checks-failing', 'comment', 'review', 'validation']);
  assert.deepEqual(byTier('finished'), ['approved', 'finished']);
  assert.deepEqual(attentionTiers.map(tier => attentionTierInfo[tier].name), ['Asking me', 'My turn', 'Finished']);
  assert.deepEqual(attentionTiers.map(tier => attentionTierInfo[tier].glyph), ['asking', 'my-turn', 'finished']);
});

test('an item takes its highest tier; the list sorts by tier, then newest or oldest first, undated last', () => {
  assert.equal(attentionTier(['finished', 'review']), 'turn'); assert.equal(attentionTier(['approved', 'input']), 'asking'); assert.equal(attentionTier([]), undefined);
  const nodes = [
    at('done', { attention: 'finished', attentionAt: '2026-10-01T08:00:00.000Z' }),
    at('review-new', { attention: 'review', attentionAt: '2026-10-06T08:00:00.000Z' }),
    at('checks-old', { attention: 'checks-failing', attentionAt: '2026-10-05T08:00:00.000Z' }),
    at('ask-new', { attention: 'input', attentionAt: '2026-10-06T09:00:00.000Z' }),
    at('ask-old', { attention: 'error', attentionAt: '2026-10-06T07:00:00.000Z' }),
    at('ask-undated', { attention: 'input' }),
    at('both', { attention: 'none', attentionSources: { completion: 'finished', gate: 'input' }, attentionAt: '2026-10-06T08:30:00.000Z' }),
  ];
  const items = attentionItems(nodes);
  assert.deepEqual(items.map(item => [item.node.id, item.tier]), [['ask-new', 'asking'], ['both', 'asking'], ['ask-old', 'asking'], ['ask-undated', 'asking'], ['review-new', 'turn'], ['checks-old', 'turn'], ['done', 'finished']]);
  assert.equal(items[0].since, '2026-10-06T09:00:00.000Z'); assert.equal(items[3].since, undefined);
  assert.deepEqual(orderAttention(items, 'oldest').map(item => item.node.id), ['ask-old', 'both', 'ask-new', 'ask-undated', 'checks-old', 'review-new', 'done']);
  assert.deepEqual(attentionItems([...nodes].reverse()).map(item => item.node.id), items.map(item => item.node.id));
});

test('the Needs me number counts Asking me and My turn; Finished is listed and counted only on request', () => {
  const items = attentionItems([at('a', { attention: 'input' }), at('b', { attention: 'review' }), at('c', { attention: 'comment' }), at('d', { attention: 'finished' }), at('e', { attention: 'approved' })]);
  const outcomes = { asking: 'neutral', turn: 'neutral', finished: 'good' } as const;
  assert.deepEqual(attentionCounts(items), { asking: 1, turn: 2, finished: 2, needsMe: 3, top: 'asking', outcomes });
  assert.deepEqual(attentionCounts(items, { countFinished: true }), { asking: 1, turn: 2, finished: 2, needsMe: 5, top: 'asking', outcomes });
  assert.deepEqual(attentionCounts(items.filter(item => item.tier === 'finished')), { asking: 0, turn: 0, finished: 2, needsMe: 0, top: 'finished', outcomes: { finished: 'good' } });
  assert.deepEqual(attentionCounts([]), { asking: 0, turn: 0, finished: 0, needsMe: 0, outcomes: {} });
});

test('one wording: counts, labels and the rail button name the tiers the same way', () => {
  assert.equal(attentionCountText({ asking: 2, turn: 3, finished: 1 }), '2 asking · 3 my turn · 1 finished');
  assert.equal(attentionCountText({ asking: 0, turn: 1, finished: 0 }), '1 my turn'); assert.equal(attentionCountText({ asking: 0, turn: 0, finished: 0 }), '');
  assert.equal(attentionLabel('asking', 'Needs permission'), 'Asking me: Needs permission'); assert.equal(attentionLabel('finished'), 'Finished');
  assert.deepEqual(needsMeButton(attentionCounts([{ tier: 'asking' }, { tier: 'turn' }, { tier: 'finished' }])), { label: 'Needs me: 2', title: 'Needs me · 1 asking · 1 my turn · 1 finished' });
  assert.deepEqual(needsMeButton(attentionCounts([{ tier: 'finished' }])), { label: 'Needs me', title: 'Needs me · 1 finished' }, 'finished work is named, never counted');
  assert.deepEqual(needsMeButton(attentionCounts([])), { label: 'Needs me', title: 'Needs me · nothing needs me' });
});

test('a tier whose items went well or badly says so in words, from the same aggregate as its mark', () => {
  assert.equal(attentionOutcomeText('bad', 1), 'went wrong'); assert.equal(attentionOutcomeText('bad', 3), 'some went wrong');
  assert.equal(attentionOutcomeText('good', 1), 'went well'); assert.equal(attentionOutcomeText('good', 2), 'all went well');
  assert.equal(attentionOutcomeText('neutral', 2), undefined); assert.equal(attentionOutcomeText(undefined, 2), undefined);
  const counts = attentionCounts([{ tier: 'asking', outcome: 'bad' }, { tier: 'asking' }, { tier: 'turn', outcome: 'neutral' }, { tier: 'finished', outcome: 'good' }]);
  assert.equal(attentionCountText(counts), '2 asking (some went wrong) · 1 my turn · 1 finished (went well)');
  assert.equal(attentionCountText(counts, ', '), '2 asking (some went wrong), 1 my turn, 1 finished (went well)');
  assert.deepEqual(needsMeButton(counts), { label: 'Needs me: 3', title: 'Needs me · 2 asking (some went wrong) · 1 my turn · 1 finished (went well)' });
  assert.equal(needsMeButton(attentionCounts([{ tier: 'asking', outcome: 'neutral' }, { tier: 'turn', outcome: 'bad' }])).title, 'Needs me · 1 asking · 1 my turn (went wrong)', 'each tier says its own; a neutral tier says nothing');
  assert.equal(attentionCountText({ asking: 1, turn: 0, finished: 0 }), '1 asking', 'counts without outcomes read as before');
});

test('a card reads its own tier, reason and age; seen attention has none', () => {
  const node = at('a', { attention: 'review', attentionSources: { gate: 'input' }, attentionNotes: { gate: 'Needs permission to push' }, attentionAt: '2026-10-06T08:00:00.000Z' });
  assert.deepEqual(nodeAttention(node), { tier: 'asking', outcome: 'neutral', reasons: ['input', 'review'], detail: 'Needs permission to push · Ready for your review', details: ['Needs permission to push', 'Ready for your review'], outcomes: ['neutral', 'neutral'], since: '2026-10-06T08:00:00.000Z' });
  assert.equal(nodeAttention({ ...node, attentionVersion: 2, attentionSeenVersion: 2 }), undefined);
  const now = Date.parse('2026-10-06T12:00:00.000Z');
  assert.deepEqual(['2026-10-06T11:59:40.000Z', '2026-10-06T11:56:00.000Z', '2026-10-06T08:00:00.000Z', '2026-10-04T11:00:00.000Z', undefined, 'nonsense'].map(since => attentionAge(since, now)), ['now', '4m', '4h', '2d', '', '']);
});

test('a validation with concerns asks to hold the release', () => {
  assert.equal(attentionReasons.validation, 'Validation concerns · hold the release');
});

test('a receipt is restorable while its cycles are unchanged and still carry a reason', () => {
  const node = { id: 'a', resourceId: 'r', title: 'a', attention: 'input', attentionVersion: 2, attentionSeenVersion: 2 } as Parameters<typeof attentionRestorable>[0][number];
  assert.deepEqual(attentionRestorable([node], { id: 'a', versions: { a: 2 } }), { tier: 'asking' });
  assert.equal(attentionRestorable([node], { id: 'a', versions: { a: 1 } }), undefined, 'a newer cycle');
  assert.equal(attentionRestorable([{ ...node, attention: 'none' }], { id: 'a', versions: { a: 2 } }), undefined, 'the reason is gone');
  assert.equal(attentionRestorable([node], { id: 'a', versions: {} }), undefined, 'nothing was acknowledged');
});

test('every reason has a default outcome: failures are bad, results that went well are good, the rest neutral', () => {
  assert.deepEqual(Object.keys(attentionOutcomeOf).sort(), Object.keys(attentionReasons).sort());
  const byOutcome = (outcome: string) => Object.entries(attentionOutcomeOf).filter(([, value]) => value === outcome).map(([reason]) => reason).sort();
  assert.deepEqual(byOutcome('good'), ['approved', 'finished']);
  assert.deepEqual(byOutcome('bad'), ['checks-failing', 'error']);
  assert.deepEqual(byOutcome('neutral'), ['assigned', 'comment', 'input', 'review', 'validation']);
  assert.deepEqual([...attentionOutcomes], ['good', 'neutral', 'bad']);
});

test('each phrase carries the outcome its source sent, or its reason default; the mark takes the worst one of the item tier', () => {
  const node = at('rollout', { attention: 'input', attentionNote: 'Agent waiting', attentionSources: { rollout: 'finished', completion: 'finished', checks: 'checks-failing' },
    attentionNotes: { rollout: 'Rollout cancelled', completion: 'Agent finished', checks: 'Checks failing' }, attentionOutcomes: { rollout: 'neutral' } });
  const [item] = attentionItems([node]);
  assert.deepEqual(item.details, ['Agent waiting', 'Checks failing', 'Rollout cancelled', 'Agent finished']);
  assert.deepEqual(item.outcomes, ['neutral', 'bad', 'neutral', 'good']);
  assert.equal(item.tier, 'asking'); assert.equal(item.outcome, 'neutral', 'the mark follows the reasons that give the tier, not a lower one');
  const finished = at('done', { attentionSources: { rollout: 'finished', completion: 'finished' }, attentionNotes: { rollout: 'Rollout cancelled', completion: 'Agent finished' }, attentionOutcomes: { rollout: 'neutral' } });
  assert.equal(attentionItems([finished])[0].outcome, 'neutral', 'of two signals in one tier the worse outcome wins');
  const own = at('agent', { attention: 'error', attentionNote: 'Terminal exited with an error' });
  assert.deepEqual([nodeAttention(own)?.outcome, nodeAttention(own)?.outcomes], ['bad', ['bad']]);
  assert.equal(nodeAttention({ ...own, attention: 'review', attentionNote: 'Review clean', attentionOutcome: 'good' })?.outcome, 'good', 'the own attention carries its outcome too');
  const twice = at('twice', { attentionSources: { a: 'finished', b: 'finished' }, attentionNotes: { a: 'Review ready', b: 'Review ready' }, attentionOutcomes: { a: 'good', b: 'neutral' } });
  assert.deepEqual([nodeAttention(twice)?.details, nodeAttention(twice)?.outcomes], [['Review ready'], ['neutral']], 'one phrase from two signals takes the worse outcome');
});

test('a seen item that still waits says its reason and outcomes as Needs me said them while unread', () => {
  const node = { id: 'n', title: 'Build', position: { x: 0, y: 0 }, attention: 'error', attentionNote: 'Build broke', attentionOutcome: 'neutral' as const, attentionSources: { gate: 'error' }, attentionNotes: { gate: 'Build broke' }, attentionVersion: 1 };
  const unread = attentionDetails([node]);
  assert.deepEqual([unread.details, unread.outcomes, unread.outcome], [['Build broke'], ['bad'], 'bad']);
  const waiting = nodeWaitingAttention({ ...node, attentionSeenVersion: 1 })!;
  assert.deepEqual([waiting.detail, waiting.detailOutcome, waiting.outcome], ['Build broke', 'bad', 'bad']);
});

test('an aggregate mark takes the worst outcome among the items of the tier it shows', () => {
  const items = (...entries: [AttentionTier, AttentionOutcome][]) => entries.map(([tier, outcome]) => ({ tier, outcome }));
  assert.deepEqual(attentionCounts(items(['turn', 'neutral'], ['turn', 'bad'], ['turn', 'good'])).outcomes, { turn: 'bad' }, 'bad over neutral over good');
  assert.deepEqual(attentionCounts(items(['finished', 'good'], ['finished', 'neutral'])).outcomes, { finished: 'neutral' });
  assert.deepEqual(attentionCounts(items(['finished', 'good'], ['finished', 'good'])).outcomes, { finished: 'good' });
  const mixed = attentionCounts(items(['asking', 'neutral'], ['turn', 'bad']));
  assert.equal(mixed.top, 'asking');
  assert.equal(mixed.outcomes[mixed.top!], 'neutral', 'a neutral Asking me item and a bad My turn item give a neutral asking mark');
  assert.equal(mixed.outcomes.turn, 'bad');
  assert.deepEqual(attentionCounts([{ tier: 'turn' }]).outcomes, { turn: 'neutral' }, 'an item without an outcome is neutral');
  const nodes = [at('ok', { attention: 'finished', projectId: 'p' }), at('ko', { attention: 'checks-failing', projectId: 'p' }), at('ask', { attention: 'input', projectId: 'p' })];
  assert.deepEqual(memberAttentionCounts(nodes).outcomes, { asking: 'neutral', turn: 'bad', finished: 'good' });
  assert.deepEqual(attentionCounts(attentionItems(nodes)).outcomes, { asking: 'neutral', turn: 'bad', finished: 'good' }, 'items carry the outcome of their own mark');
  assert.deepEqual(projectActivity('p', nodes).outcomes, { asking: 'neutral', turn: 'bad', finished: 'good' });
});
