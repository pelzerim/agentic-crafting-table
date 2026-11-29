import test from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod/v4';
import { plainIssues, serializeError } from './protocol.ts';

const refusal = (schema: z.ZodType, input: unknown) => serializeError(schema.safeParse(input).error).message;

test('a refusal keeps the allowed values, so an agent can correct its request', () => {
  const schema = z.object({ size: z.enum(['small', 'medium', 'large']), kind: z.literal('box') }).strict();
  assert.equal(refusal(schema, { size: 'huge', kind: 'item', extra: 1 }),
    'The request was refused: size must be one of small, medium, large; kind must be box; the request holds fields it does not take: extra.');
  const operations = z.discriminatedUnion('operation', [z.object({ operation: z.literal('list') }), z.object({ operation: z.literal('set') })]);
  assert.equal(refusal(operations, { operation: 'lsit' }), 'The request was refused: operation must be one of list, set.');
});

test('a long list of allowed values is bounded, and so is the number of issues told', () => {
  const values = Array.from({ length: 30 }, (_, index) => `v${index}`) as [string, ...string[]];
  assert.equal(refusal(z.object({ pick: z.enum(values) }), { pick: 'nope' }), `The request was refused: pick must be one of ${values.slice(0, 20).join(', ')} and 10 more.`);
  const many = z.object(Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`f${index}`, z.number()])));
  const said = refusal(many, {});
  assert.equal(said.split('; ').length, 8); assert.match(said, /\(and 2 more\)\.$/);
});

test('people still get one plain sentence: sizes, kinds and the app\'s own messages', () => {
  assert.equal(plainIssues([{ code: 'too_small', path: ['rows'], minimum: 2 }]), 'The request was refused: rows must be at least 2.');
  assert.equal(plainIssues([{ code: 'invalid_type', path: ['name'] }]), 'The request was refused: name is missing or of the wrong kind.');
  assert.equal(plainIssues([{ code: 'custom', path: [], message: 'The check command is longer than 8192 characters' }]), 'The request was refused: The check command is longer than 8192 characters.');
});
