import test from 'node:test';
import assert from 'node:assert/strict';
import { AttentionHistoryPages } from './attention-history-pages.ts';
import type { AttentionHistoryPage, AttentionHistoryView } from './attention-history-pages.ts';
import type { AttentionHistoryEntry } from '../../../packages/workspace-service/sqlite-store.ts';

const entry = (key: string): AttentionHistoryEntry => ({ key, nodeId: key, title: key, reasons: ['finished'], project: 'Billing', seenAt: 1, outcome: 'seen' });
/** A store of history in order, and requests the test answers one at a time, in any order. */
function store(keys: string[]) {
  const held: { offset: number; limit: number; answer(): void }[] = [];
  const read = (offset: number, limit: number) => new Promise<AttentionHistoryPage>(resolve => {
    held.push({ offset, limit, answer: () => resolve({ entries: keys.slice(offset, offset + limit).map(entry), more: offset + limit < keys.length }) });
  });
  return { keys, held, read, answer: async (index: number) => { held[index].answer(); await new Promise(resolve => setImmediate(resolve)); } };
}
const keysOf = (view: AttentionHistoryView) => view.entries.map(item => item.key);
const history = (count: number) => Array.from({ length: count }, (_, i) => `e${i + 1}`);

test('a reload answered after a later next-page load still leaves one list in one order', async () => {
  const data = store(history(30));
  let published: AttentionHistoryView | undefined;
  const pages = new AttentionHistoryPages(data.read, view => { published = view; });
  void pages.reload(); await data.answer(0);
  assert.deepEqual(keysOf(pages.view), history(10));
  // An item leaves the list of what needs me, so its earlier entry joins history at the top.
  data.keys.unshift('x');
  void pages.reload(); void pages.next();
  await data.answer(2); await data.answer(1);
  const keys = keysOf(pages.view);
  assert.equal(new Set(keys).size, keys.length, 'no entry twice');
  assert.deepEqual(keys, data.keys.slice(0, keys.length), 'the list is a prefix of the store order');
  assert.ok(keys.includes('x'));
  assert.equal(published, pages.view);
});

test('an entry that leaves history while the next page loads does not make the list skip one', async () => {
  const data = store(history(30));
  const pages = new AttentionHistoryPages(data.read, () => {});
  void pages.reload(); await data.answer(0);
  data.keys.splice(2, 1);
  void pages.reload(); void pages.next();
  await data.answer(2); await data.answer(1);
  assert.deepEqual(keysOf(pages.view), data.keys.slice(0, pages.view.entries.length));
  assert.ok(!keysOf(pages.view).includes('e3'));
});

test('a next-page load overtaken by a reload is not lost: the reload brings that page too', async () => {
  const data = store(history(30));
  const pages = new AttentionHistoryPages(data.read, () => {});
  void pages.reload(); await data.answer(0);
  void pages.next(); void pages.reload();
  await data.answer(2); await data.answer(1);
  assert.deepEqual(keysOf(pages.view), history(20));
  assert.equal(pages.view.more, true);
});

test('a failed load is retried with the same request, and a retry after success does nothing', async () => {
  let fail = true;
  const data = store(history(30));
  const pages = new AttentionHistoryPages((offset, limit) => fail ? Promise.reject(new Error('offline')) : data.read(offset, limit), () => {});
  await pages.reload();
  assert.equal(pages.view.failed, true);
  fail = false;
  void pages.retry(); await data.answer(0);
  assert.deepEqual(keysOf(pages.view), history(10)); assert.equal(pages.view.failed, false);
  assert.equal(pages.retry(), undefined);
});
