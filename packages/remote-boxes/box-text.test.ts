import test from 'node:test';
import assert from 'node:assert/strict';
import { boxLine, boxLines, boxValues } from './box-text.ts';

test('M3: text from a box enters this computer cut to a fixed size and without control characters or terminal escapes', () => {
  const hostile = `\u001b[2J\u001b]0;title\u0007ok supervisor\u0000\r\u0008 ${'x'.repeat(5000)}`;
  const [line] = boxLines(hostile, 40);
  assert.ok(line.length <= 300, String(line.length));
  assert.doesNotMatch(line, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  assert.ok(line.startsWith('ok supervisor'), line.slice(0, 40));
  assert.equal(boxLines(Array.from({ length: 5000 }, (_, index) => `line ${index}`).join('\n'), 40).length, 40);
  assert.deepEqual(boxLines('a\n\n\u001b[31m\u001b[0m\nb', 40), ['a', 'b'], 'lines left empty by the stripping are dropped');
  assert.equal(boxLine('one\ntwo\u001b[1m', 500), 'one two');
  assert.ok(boxLine('y'.repeat(9000), 500).length <= 500);
  assert.deepEqual(boxValues({ note: 'hi\u001b[31m!', nested: { list: ['\u0007x'] }, count: 3 }), { note: 'hi!', nested: { list: ['x'] }, count: 3 });
});

test('L5: account ids and resource ids in a provider\'s error text are masked before it is kept', async () => {
  const { maskAccountText } = await import('./box-text.ts');
  const masked = maskAccountText('User arn:partition:iam::123456789012:user/someone is not authorized on i-0abc1234def567890 (vol-0123456789abcdef0, sir-ab12cd34, sg-0a1b2c3d)');
  assert.doesNotMatch(masked, /123456789012|0abc1234def567890|0123456789abcdef0|ab12cd34|0a1b2c3d|arn:/);
  assert.match(masked, /is not authorized on/);
});
