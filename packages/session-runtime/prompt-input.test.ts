import test from 'node:test';
import assert from 'node:assert/strict';
import { FROM_TABLE, messageInput } from './prompt-input.ts';

test('QUEUE-09: a one-line message is typed as it is, without the table’s opening line and without a paste', () => {
  assert.deepEqual(messageInput('Also run the e2e login suite.'), ['Also run the e2e login suite.']);
  assert.ok(!messageInput('hello').join('').includes(FROM_TABLE));
});

test('QUEUE-09: the first line of a longer message is typed and the rest follows as one bracketed paste, so no newline submits early', () => {
  const input = messageInput('Take a look at signup.test.ts,\nbut do not change it yet.\r\nJust tell me what you find.').join('');
  assert.equal(input, 'Take a look at signup.test.ts,\x1b[200~\nbut do not change it yet.\nJust tell me what you find.\x1b[201~');
});

test('QUEUE-09: control characters cannot end the paste, submit or send keys; the typed line keeps no tab or newline', () => {
  const input = messageInput('first\tline\x1b[201~\nsecond \x1b[201~\x03line\r').join('');
  assert.equal(input, 'firstline[201~\x1b[200~\nsecond [201~line\x1b[201~');
  assert.equal(input.split('\x1b[201~').length, 2, 'the paste ends once, where the table ends it');
});

test('QUEUE-09: a long message is split into inputs the supervisor accepts, in order', () => {
  const text = `start\n${'x'.repeat(70_000)}`;
  const chunks = messageInput(text);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), `start\x1b[200~\n${'x'.repeat(70_000)}\x1b[201~`);
});
