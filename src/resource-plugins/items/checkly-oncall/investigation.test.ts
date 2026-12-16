import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indicatorsSchema } from '../../indicators.ts';
import { acceptReport, afterRestart, byItself, byPerson, currentRun, findingsOf, forSet, historyDays, historyWords, investigationCues, launchFailed, noReport, queueOrder, reviewAttention, runWords, setLine, started, stopRun, toStart, together } from './investigation.ts';
import type { AlertFacts, InvestigationRecord } from './investigation.ts';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const alert = (groupId: string, extra: Partial<AlertFacts> = {}): AlertFacts => ({ connectionId: 'acme', groupId, title: `Alert ${groupId}`, priority: 'P2', firedAt: '2026-12-15T11:00:00Z', state: 'FIRING', ...extra });
const waiting = (groupId: string, extra: Partial<AlertFacts> = {}) => byItself(undefined, alert(groupId, extra), true, NOW, `run-${groupId}`)!;
const running = (groupId: string, agentNodeId = `agent-${groupId}`, extra: Partial<AlertFacts> = {}, repositories = ['acme/shop']) => started(waiting(groupId, extra), { agentNodeId, provider: 'claude', told: { skill: 'alert-investigation', draftPullRequests: true, repositories } }, NOW);
const REPORT = { verdict: 'cause-found', confidence: 'high', summary: 'The payment gateway answered slowly after the 11:40 deploy.', evidence: [{ source: 'deploys', text: 'acme/shop deployed v812 at 11:40.' }],
  fix: { kind: 'code', pullRequestUrl: 'https://github.com/acme/shop/pull/812' }, settings: [], settingsNote: 'Threshold and hold time fit: the alert fired twice in 30 days.', skills: ['alert-investigation'] };
const report = (record: InvestigationRecord | undefined, input: unknown = REPORT, agentNodeId = currentRun(record)?.agentNodeId ?? '', draftPullRequests = true) => acceptReport(record, agentNodeId, input, { draftPullRequests, now: NOW + 60_000 });

test('an alert that first asks queues one run; acknowledged or resolved on first sight starts none, ever; a second ask starts nothing', () => {
  const record = waiting('a');
  assert.equal(currentRun(record)?.state, 'waiting'); assert.equal(currentRun(record)?.by, 'alert');
  assert.equal(byItself(record, alert('a'), true, NOW + 1, 'again'), undefined, 'firing again or being read again starts none');
  assert.equal(byItself(undefined, alert('b'), false, NOW, 'x'), undefined, 'not asking yet: nothing is decided');
  const acknowledged = byItself(undefined, alert('c', { state: 'ACKNOWLEDGED' }), false, NOW, 'x')!;
  assert.equal(acknowledged.notStarted, 'acknowledged'); assert.deepEqual(acknowledged.runs, []);
  assert.equal(byItself(acknowledged, alert('c'), true, NOW, 'x'), undefined, 'it fires later: still nothing by itself');
  assert.equal(byItself(undefined, alert('d', { state: 'RESOLVED' }), false, NOW, 'x')!.notStarted, 'resolved');
  assert.equal(currentRun(byPerson(acknowledged, alert('c'), NOW, 'p'))?.by, 'person', 'the person may start one');
});

test('a pull request is taken only in a GitHub repository of the working directory, owner and name in any case; without a remote none is', () => {
  assert.ok('record' in report(running('a', 'agent-a', {}, ['Acme/Shop'])), 'owner and repository compared without regard to case');
  assert.deepEqual(report(running('b', 'agent-b', {}, ['acme/shop', 'acme/infra']), { ...REPORT, fix: { kind: 'code', pullRequestUrl: 'https://github.com/evil/shop/pull/1' } }),
    { refusal: 'Correct fix.pullRequestUrl: the pull request must be in a repository of the working directory: acme/shop, acme/infra.' });
  assert.deepEqual(report(running('c', 'agent-c', {}, [])), { refusal: 'This working directory has no GitHub remote, so no pull request is taken. Send fix as { none: reason } and say in the reason what you would change.' });
  assert.ok('record' in report(running('d', 'agent-d', {}, []), { ...REPORT, fix: { none: 'No remote to open one in; I would raise the gateway timeout.' } }));
});

test('at most two run per connection, the higher priority first, then the older; a card off the map keeps waiting', () => {
  const records = [running('r1'), waiting('p3-old', { priority: 'P3', firedAt: '2026-12-15T09:00:00Z' }), waiting('p1-new', { priority: 'P1', firedAt: '2026-12-15T11:50:00Z' }),
    waiting('p1-old', { priority: 'P1', firedAt: '2026-12-15T10:00:00Z' }), waiting('none', { priority: null, firedAt: '2026-12-15T08:00:00Z' }), waiting('other', { connectionId: 'beta' })];
  assert.deepEqual(toStart(records).map(record => record.groupId), ['p1-old', 'other']);
  assert.deepEqual(toStart(records, record => record.groupId !== 'p1-old').map(record => record.groupId), ['p1-new', 'other']);
  assert.deepEqual(toStart([running('r1'), running('r2'), waiting('w')]), []);
});

test('a restart interrupts a running run and leaves a waiting one; a running run can end as "Gave no report"; a failed launch stays failed', () => {
  assert.equal(currentRun(afterRestart(running('a'), NOW + 5))!.state, 'interrupted');
  assert.equal(afterRestart(waiting('b'), NOW), undefined);
  assert.equal(noReport(waiting('c'), NOW), undefined);
  assert.equal(currentRun(noReport(running('c'), NOW))!.state, 'no-report');
  const failed = launchFailed(waiting('d'), 'Claude is not installed.', NOW);
  assert.equal(currentRun(failed)?.state, 'failed'); assert.equal(currentRun(failed)?.error, 'Claude is not installed.');
  assert.deepEqual(toStart([failed]), [], 'not retried by itself');
});

test('a report is taken once, from the run\'s own agent; late after "Gave no report" or "Interrupted", never after Stop', () => {
  const record = running('a');
  assert.deepEqual(report(record, REPORT, 'agent-other'), { refusal: 'This investigation was started for another agent.' });
  const taken = report(record);
  assert.ok('record' in taken); assert.equal(currentRun(taken.record)?.state, 'reported'); assert.equal(currentRun(taken.record)?.finishedAt, NOW + 60_000);
  assert.deepEqual(report(taken.record), { refusal: 'This investigation already has its report. It takes one report.' });
  for (const late of [noReport(record, NOW)!, afterRestart(record, NOW)!]) {
    const outcome = report(late);
    assert.ok('record' in outcome, currentRun(late)!.state); assert.equal(currentRun(outcome.record)?.finishedAt, currentRun(late)!.finishedAt, 'the time it ended stays');
  }
  assert.deepEqual(report(stopRun(record, NOW)!), { refusal: 'The person stopped this investigation, so no report is taken. Stop working on it.' });
  const again = started(byPerson(taken.record, alert('a'), NOW, 'run-2')!, { agentNodeId: 'agent-2', provider: 'claude' }, NOW);
  assert.match((report(again, REPORT, 'agent-a') as { refusal: string }).refusal, /started again with another agent/);
  assert.equal(findingsOf(again)?.report?.verdict, 'cause-found', 'a repeat keeps the old findings until the new report');
  assert.equal(byPerson(again, alert('a'), NOW, 'run-3'), undefined, 'one running is left as it is');
});

test('a report outside the shapes is refused with what to correct', () => {
  const record = running('a'), refused = (change: Record<string, unknown>) => (report(record, { ...REPORT, ...change }) as { refusal?: string }).refusal;
  assert.equal(refused({ summary: 'x'.repeat(601) }), 'Correct summary: it is longer than 600 characters.');
  assert.equal(refused({ evidence: [] }), 'Correct evidence: it needs at least one entry.');
  assert.equal(refused({ evidence: [{ source: 'a source name that is too long', text: 'x' }] }), 'Correct evidence[0].source: it is longer than 24 characters.');
  assert.equal(refused({ verdict: 'fine' }), 'Correct verdict: use one of cause-found, flaky, no-cause.');
  assert.equal(refused({ fix: { kind: 'code', pullRequestUrl: 'https://github.com/acme/shop/pull/812/files' } }), 'Correct fix.pullRequestUrl: it is not an https://github.com/<owner>/<repo>/pull/<number> address.');
  assert.equal(refused({ fix: { reason: 'none' } }), `Correct fix: send { kind: 'code' or 'settings', pullRequestUrl } or { none: reason }, the reason at most 300 characters.`);
  assert.equal(refused({ fix: { none: 'x'.repeat(301) } })?.startsWith('Correct fix'), true);
  assert.equal(refused({ settingsNote: undefined }), `Correct settingsNote: with no settings to propose, say in at most 300 characters why the alert's settings fit.`);
  assert.equal(refused({ skills: Array.from({ length: 13 }, (_, index) => `skill-${index}`) }), 'Correct skills: it has more than 12 entries.');
  assert.equal(refused({ extra: true }), 'Remove extra: the report has no such field.');
  assert.equal(refused({ summary: undefined }), 'Correct summary: it is missing or not a string.');
  for (const url of ['http://github.com/acme/shop/pull/1', 'https://github.com/acme/shop/pull/0', 'https://github.com.evil.example/acme/shop/pull/1', 'https://github.com/acme/shop/pull/1?x=1', 'https://github.com/acme/shop/issues/1', 'https://github.com/-acme/shop/pull/1', 'https://github.com/acme/../pull/1', 'https://github.com/acme/./pull/1'])
    assert.match(refused({ fix: { kind: 'code', pullRequestUrl: url } }) ?? '', /is not an https:\/\/github\.com\/<owner>\/<repo>\/pull\/<number> address/, url);
  const toldOff = started(waiting('off'), { agentNodeId: 'agent-off', provider: 'claude', told: { skill: 'alert-investigation', draftPullRequests: false, repositories: ['acme/shop'] } }, NOW);
  assert.ok('record' in report(record, REPORT, 'agent-a', false), 'told it may: the setting turned off since does not refuse it');
  assert.equal((report(toldOff, REPORT, 'agent-off', true) as { refusal: string }).refusal, 'Opening pull requests is off in Settings: send fix as { none: reason } and say in the reason what you would change.');
  const plain = report(record, { ...REPORT, summary: 'Line one\nline two\u0007 <b>bold</b>' });
  assert.ok('report' in plain); assert.equal(plain.report.summary, 'Line one\nline two  <b>bold</b>', 'text stays as written, control characters become spaces');
});

test('cues: priority, investigation, pull request, then the card\'s own, four at most, in the words and tones of ONCALL-INV-10, never amber', () => {
  const cues = [{ id: 'priority', label: 'P1', icon: 'alert-triangle', tone: 'red', showLabel: true }, { id: 'incident', label: 'INC-12', icon: 'auto', tone: 'violet', showLabel: true }, { id: 'alerts', label: '2 alerts', icon: 'auto', tone: 'neutral', showLabel: true }] as const;
  assert.deepEqual(investigationCues(cues, undefined).map(cue => cue.label), ['P1', 'INC-12', '2 alerts']);
  assert.deepEqual(investigationCues(cues, waiting('a')).map(cue => [cue.label, cue.tone, cue.icon]), [['P1', 'red', 'alert-triangle'], ['Waiting to investigate', 'neutral', 'search'], ['INC-12', 'violet', 'auto'], ['2 alerts', 'neutral', 'auto']]);
  assert.deepEqual(investigationCues(cues, running('a')).map(cue => [cue.label, cue.tone]).slice(1, 2), [['Investigating', 'blue']]);
  const reported = (report(running('a')) as { record: InvestigationRecord }).record;
  assert.deepEqual(investigationCues(cues, reported).map(cue => cue.label), ['P1', 'Cause found', 'Fix PR', 'INC-12']);
  indicatorsSchema.parse(investigationCues(cues, reported));
  const words = (verdict: string) => runWords({ ...currentRun(reported)!, report: { ...REPORT, verdict } as never });
  assert.deepEqual([words('cause-found'), words('flaky'), words('no-cause')], [{ label: 'Cause found', tone: 'blue' }, { label: 'Likely flaky', tone: 'violet' }, { label: 'No cause found', tone: 'neutral' }]);
  for (const state of ['waiting', 'running', 'no-report', 'interrupted', 'stopped', 'failed'] as const) assert.notEqual(runWords({ ...currentRun(reported)!, state }).tone, 'amber', state);
  const settings = (report(running('b'), { ...REPORT, fix: { kind: 'settings', pullRequestUrl: 'https://github.com/acme/shop/pull/9' } }) as { record: InvestigationRecord }).record;
  assert.equal(investigationCues(cues, settings)[2].label, 'Settings PR');
});

test('a pull request to review asks once per pull request, only while the alert does not ask and is not resolved', () => {
  const reported = (report(running('a')) as { record: InvestigationRecord }).record;
  assert.deepEqual(reviewAttention(reported, { asking: false, resolved: false }), { reason: 'review', note: 'Fix PR ready to review', eventId: 'pull-request:https://github.com/acme/shop/pull/812' });
  assert.equal(reviewAttention(reported, { asking: true, resolved: false }), undefined);
  assert.deepEqual(reviewAttention(reported, { asking: false, resolved: true }), { reason: null });
  const none = (report(running('b'), { ...REPORT, fix: { none: 'Nothing to change in code.' } }) as { record: InvestigationRecord }).record;
  assert.deepEqual(reviewAttention(none, { asking: false, resolved: false }), { reason: null }, 'findings without a pull request raise nothing');
});

test('history: 30 local days, the oldest first, today last, and its words', () => {
  const day = (days: number, hour = 10) => { const date = new Date(NOW); date.setDate(date.getDate() - days); date.setHours(hour, 0, 0, 0); return date.toISOString(); };
  const days = historyDays([{ firedAt: day(0), lastFiredAt: day(0) }, { firedAt: day(3), lastFiredAt: day(3) }, { firedAt: day(3, 23), lastFiredAt: day(3, 23) }, { firedAt: day(29), lastFiredAt: day(29) },
    { firedAt: day(40), lastFiredAt: day(20) }, { firedAt: day(40), lastFiredAt: day(35) }, { firedAt: 'bad', lastFiredAt: 'bad' }], NOW);
  assert.equal(days.length, 30);
  assert.equal(days[29], 1); assert.equal(days[26], 2); assert.equal(days[0], 2, 'fired 29 days ago, and one that began before and fired inside');
  assert.equal(historyWords(days), '4 firings before today · 1 today');
  assert.equal(historyWords([...new Array(29).fill(0), 0]), '0 firings before today · 0 today');
});

test('a set gets one run in its lead\'s record: the lead\'s waiting run becomes it, a running one is left to finish, and it is queued once by its highest priority', () => {
  const set = { id: 'burst:a', priority: 'P1' };
  const converted = forSet(waiting('lead'), alert('lead'), set, NOW, 'set-run')!;
  assert.equal(converted.runs.length, 1); assert.deepEqual(currentRun(converted)?.set, set, 'the waiting run is the set\'s');
  assert.equal(forSet(converted, alert('lead'), set, NOW, 'again'), undefined, 'never queued twice');
  assert.equal(forSet(running('lead'), alert('lead'), set, NOW, 'x'), undefined, 'the lead\'s own running run finishes first');
  const after = forSet(noReport(running('lead'), NOW)!, alert('lead'), set, NOW, 'set-run')!;
  assert.equal(after.runs.length, 2); assert.equal(currentRun(after)?.state, 'waiting');
  assert.ok(queueOrder(converted, waiting('other', { priority: 'P2', firedAt: '2026-12-15T10:00:00Z' })) < 0, 'the set takes its highest priority in the queue');
  const member = together(waiting('member'), alert('member'), { groupId: 'lead', setId: 'burst:a' }, NOW)!;
  assert.equal(currentRun(member)?.state, 'skipped'); assert.deepEqual(member.with, { groupId: 'lead', setId: 'burst:a' });
  assert.equal(currentRun(together(running('started'), alert('started'), { groupId: 'lead', setId: 'burst:a' }, NOW)!)?.state, 'running', 'one that started runs on');
  assert.equal(together(member, alert('member'), { groupId: 'lead', setId: 'burst:a' }, NOW), undefined);
});

test('the report of a set must say which alerts it does not explain, by the numbers given; a single alert\'s report may not', () => {
  const single = running('a');
  assert.deepEqual(report(single, { ...REPORT, notExplained: [] }), { refusal: 'Remove notExplained: this investigation is of a single alert.' });
  const record = started(forSet(undefined, alert('lead'), { id: 'burst:a', priority: 'P1' }, NOW, 'set-run')!, { agentNodeId: 'agent-set', provider: 'claude', told: { skill: 'alert-investigation', draftPullRequests: true, repositories: ['acme/shop'] },
    set: { id: 'burst:a', priority: 'P1', alerts: ['lead', 'b', 'c'], more: 0 } }, NOW);
  assert.match((report(record) as { refusal: string }).refusal, /^Correct notExplained: list the numbers/);
  assert.deepEqual(report(record, { ...REPORT, notExplained: ['A4'] }), { refusal: 'Correct notExplained: A4 is not one of the alerts you were given, A1 to A3.' });
  assert.match((report(record, { ...REPORT, notExplained: ['B1'] }) as { refusal: string }).refusal, /^Correct notExplained\[0\]: it is not an alert number such as A3/);
  const accepted = report(record, { ...REPORT, notExplained: ['A3'] }) as { record: InvestigationRecord };
  assert.deepEqual(currentRun(accepted.record)?.report?.notExplained, ['A3']);
});

test('the On-call item\'s line of a set: its open alerts, the alert that carries its investigation and the state or verdict', () => {
  const set = { id: 'burst:a', members: ['lead', 'b', 'c', 'gone'], resolved: ['gone'], lead: 'b' };
  assert.deepEqual(setLine(set, [undefined, undefined]), { count: 3, lead: 'b' }, 'before any investigation: the lead');
  const told = { skill: 'alert-investigation', draftPullRequests: true, repositories: ['acme/shop'] }, setTold = { id: 'burst:a', priority: 'P1', alerts: ['lead', 'b', 'c'], more: 0 };
  const carrying = started(forSet(undefined, alert('lead'), { id: 'burst:a', priority: 'P1' }, NOW, 'set-run')!, { agentNodeId: 'agent-set', provider: 'claude', told, set: setTold }, NOW);
  assert.deepEqual(setLine(set, [undefined, carrying]), { count: 3, lead: 'lead', label: 'Investigating', tone: 'blue' }, 'the alert that ran it carries it, also when the lead changed');
  const reported = (report(carrying, { ...REPORT, notExplained: [] }) as { record: InvestigationRecord }).record;
  assert.deepEqual(setLine(set, [reported]), { count: 3, lead: 'lead', label: 'Cause found', tone: 'blue' });
});
