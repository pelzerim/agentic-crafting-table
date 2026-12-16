import test from 'node:test';
import assert from 'node:assert/strict';
import { readAfterWrite } from './write-result.ts';

test('a failed read after a confirmed write records only a code or a class name, never text', async () => {
  const recorded = async (error: unknown) => (await readAfterWrite(async () => { throw error; }, AbortSignal.timeout(1_000), 'unconfirmed', 'GitHub') as { refreshFailed: string }).refreshFailed;
  assert.equal(await recorded(Object.assign(new Error('x'), { code: 'GITHUB_CHANGED' })), 'GITHUB_CHANGED');
  assert.equal(await recorded(new TypeError('socket closed')), 'TypeError');
  assert.equal(await recorded(Object.assign(new Error('x'), { code: 'not a code' })), 'Error');
  assert.equal(await recorded(Object.assign(new Error('x'), { name: 'Token acme-secret expired for person@example.com' })), 'Error');
  assert.equal(await recorded('plain text'), 'Error');
});
