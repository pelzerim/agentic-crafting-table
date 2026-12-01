import test from 'node:test';
import assert from 'node:assert/strict';
import { othersSpeedLine, skillsLine, speedChoices, speedPromptLines, speedOf, speedTag, storedSpeed, thoroughest, VALIDATION_SPEEDS, waitText } from './validation-speed.ts';

test('each speed sets the time limit, the silence before no report, the verdict wait and the effort; Normal changes nothing', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(VALIDATION_SPEEDS).map(([id, speed]) => [id, [speed.label, speed.finishWithinMs, speed.noReportDeadlineMs / 60_000, speed.verdictDeadlineMs / 60_000, speed.effort, speed.skills]])), {
    quick: ['Quick', 3 * 60_000, 6, 10, 'low', 'none'],
    normal: ['Normal', undefined, 15, 60, undefined, 'unmentioned'],
    critical: ['Slow and critical', null, 30, 120, 'high', 'all'],
  });
  assert.deepEqual((['quick', 'normal', 'critical'] as const).map(speedPromptLines), [
    ['Finish this validation within 3 minutes.', 'Make a superficial check: the deployment finished, the service answers and nothing is obviously broken. Do no deep log or metric analysis.'],
    [],
    ['There is no time limit: take the time you need.', 'Be thorough: make every check you can, including ones that need waiting, and say what you could not check.'],
  ]);
  assert.equal(VALIDATION_SPEEDS.normal.longWaits, undefined);
  assert.equal(VALIDATION_SPEEDS.quick.longWaits, undefined);
  assert.equal(VALIDATION_SPEEDS.critical.longWaits, 'You may wait up to 30 minutes for a signal you need, looking again at least every 30 seconds.');
});

test('a pull request stores only Quick or Slow and critical; anything else reads Normal', () => {
  assert.equal(speedOf({}), 'normal');
  assert.equal(speedOf({ validationSpeed: 'quick' }), 'quick');
  assert.equal(speedOf({ validationSpeed: 'critical' }), 'critical');
  for (const value of ['normal', 'slow', 1, null, true]) assert.equal(speedOf({ validationSpeed: value }), 'normal', String(value));
  assert.equal(storedSpeed('normal'), null); assert.equal(storedSpeed('quick'), 'quick'); assert.equal(storedSpeed('critical'), 'critical');
});

test('the most thorough speed of several pull requests wins, and none is Normal', () => {
  assert.equal(thoroughest([]), 'normal');
  assert.equal(thoroughest(['quick', 'quick']), 'quick');
  assert.equal(thoroughest(['quick', 'normal']), 'normal');
  assert.equal(thoroughest(['quick', 'critical', 'normal']), 'critical');
});

test('a listed validation says quick check or critical check, and a Normal one says nothing', () => {
  assert.equal(speedTag('quick'), 'quick check');
  assert.equal(speedTag('critical'), 'critical check');
  assert.equal(speedTag('normal'), undefined);
  assert.equal(speedTag(undefined), undefined);
});

test('Quick tells the agent to use no skills, Slow and critical names every skill it has, and Normal does not mention skills', () => {
  assert.equal(skillsLine('quick', ['grafana']), 'Use no skills for this validation.');
  assert.equal(skillsLine('normal', ['grafana']), undefined);
  assert.equal(skillsLine('critical', ['grafana', 'kubectl-logs']), 'Skills available to you: grafana, kubectl-logs. Use each one that applies to verifying a rollout.');
  assert.equal(skillsLine('critical', []), 'No skills were found for you here; check without them.');
});

test('Slow and critical names at most 50 skills in a stable order, says how many more exist, and without a list asks for every skill that applies', () => {
  assert.equal(skillsLine('critical', ['kubectl-logs', 'grafana', 'grafana']), 'Skills available to you: grafana, kubectl-logs. Use each one that applies to verifying a rollout.');
  const many = Array.from({ length: 53 }, (_, index) => `skill-${String(index).padStart(2, '0')}`);
  const line = skillsLine('critical', [...many].reverse())!;
  assert.equal(line, `Skills available to you: ${many.slice(0, 50).join(', ')}, and 3 more not listed here. Use each one that applies to verifying a rollout.`);
  assert.equal(skillsLine('critical', undefined), 'Use every skill you have that applies to verifying a rollout.');
  assert.equal(skillsLine('quick', undefined), 'Use no skills for this validation.');
  assert.equal(skillsLine('normal', undefined), undefined);
});

test('the wait for a verdict reads as the halt says it', () => {
  assert.deepEqual(Object.values(VALIDATION_SPEEDS).map(speed => waitText(speed.verdictDeadlineMs)), ['10 minutes', 'an hour', '2 hours']);
});

test('the speed options list each speed with one line saying what it does, in order', () => {
  assert.deepEqual(speedChoices().map(option => [option.id, option.label]), [['quick', 'Quick'], ['normal', 'Normal'], ['critical', 'Slow and critical']]);
  for (const option of speedChoices()) assert.ok(option.note.length > 20 && option.note.length < 160 && !option.note.includes('\n'), option.id);
  assert.match(speedChoices()[1].note, /as before/i);
});

test('a pull request is told when another pull request of its rollout asks for a more thorough speed, which its validations use', () => {
  assert.equal(othersSpeedLine('quick', 'critical'), 'Another pull request of this rollout asks for Slow and critical; its validations use that.');
  assert.equal(othersSpeedLine('quick', 'normal'), 'Another pull request of this rollout asks for Normal; its validations use that.');
  assert.equal(othersSpeedLine('normal', 'normal'), undefined);
  assert.equal(othersSpeedLine('critical', 'quick'), undefined);
  assert.equal(othersSpeedLine('normal', undefined), undefined);
});
