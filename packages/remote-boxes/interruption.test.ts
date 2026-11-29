import test from 'node:test';
import assert from 'node:assert/strict';
import { INSTANCE_ACTION_PATH, interruptionNotice, watchOnce } from './interruption.ts';
import type { MetadataReader } from './interruption.ts';

test('BOX-SPOT-02: the instance-action answer is a notice only when it names an action and a time', () => {
  assert.deepEqual(interruptionNotice({ status: 200, body: '{"action": "stop", "time": "2026-11-25T08:22:00Z"}' }), { action: 'stop', stopsAt: '2026-11-25T08:22:00.000Z' });
  assert.equal(interruptionNotice({ status: 404, body: 'Not Found' }), undefined);
  for (const body of ['', 'stop', '{"action":"stop"}', '{"action":"stop; reboot","time":"2026-11-25T08:22:00Z"}', '{"action":"stop","time":"later"}'])
    assert.equal(interruptionNotice({ status: 200, body }), undefined, body);
});

test('BOX-SPOT-02: the watcher reports a notice once, with a session token, and asks for a new token when it is refused', async () => {
  const reads: string[] = [];
  let answer = { status: 404, body: '' }, tokens = 0, refuseOnce = false;
  const reader: MetadataReader = {
    token: async () => `token-${++tokens}`,
    read: async (path, token) => { reads.push(`${path} ${token}`); if (refuseOnce) { refuseOnce = false; return { status: 401, body: '' }; } return answer; },
  };
  const reported: string[] = [], state = {};
  const report = async (notice: { stopsAt: string }) => { reported.push(notice.stopsAt); };
  assert.equal(await watchOnce(reader, state, report, 0), undefined);
  answer = { status: 200, body: '{"action":"stop","time":"2026-11-25T08:22:00Z"}' };
  await watchOnce(reader, state, report, 1000); await watchOnce(reader, state, report, 2000);
  assert.deepEqual(reported, ['2026-11-25T08:22:00.000Z'], 'one notice is reported once');
  assert.deepEqual(reads.slice(0, 2), [`${INSTANCE_ACTION_PATH} token-1`, `${INSTANCE_ACTION_PATH} token-1`]);
  refuseOnce = true; await watchOnce(reader, state, report, 3000);
  assert.equal(reads.at(-1), `${INSTANCE_ACTION_PATH} token-2`);
  const failing = { ...state, reported: undefined };
  await assert.rejects(watchOnce(reader, failing, async () => { throw new Error('supervisor down'); }, 4000));
  assert.equal(failing.reported, undefined, 'a notice the supervisor did not take is reported again on the next read');
});
