import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BoxPrices, LIST_DISK_PER_GB_MONTH, LIST_HOURLY, SPOT_SHARE, parseListPrice, parseSpotPrice, regionFactor } from './prices.ts';
import type { PriceReader } from './prices.ts';

const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8'));

test('BOX-COST-05: prices are read from the provider\'s price list and spot price history answers', () => {
  assert.equal(parseListPrice(fixture('pricing-get-products')), 0.1904);
  assert.equal(parseListPrice(fixture('pricing-get-products-disk')), 0.0952);
  assert.equal(parseSpotPrice(fixture('describe-spot-price-history')), 0.0712, 'the latest entry');
  assert.equal(parseListPrice({ PriceList: ['not json', '{}'] }), undefined);
  assert.equal(parseSpotPrice({ SpotPriceHistory: [] }), undefined);
});

test('BOX-COST-05: a price not read yet is the list estimate, marked; it is read in the background, kept, and a failed read is never fatal', async () => {
  let clock = Date.parse('2026-11-27T08:00:00Z'), reads = 0, fail = false;
  const reader: PriceReader = {
    onDemandHourly: async () => { reads++; if (fail) throw new Error('AccessDenied'); return 0.1904; },
    spotHourly: async () => { reads++; if (fail) throw new Error('AccessDenied'); return 0.0712; },
    diskPerGbMonth: async () => { reads++; return 0.0952; },
  };
  const prices = new BoxPrices(() => clock);
  assert.deepEqual(prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'on-demand'), { hourly: LIST_HOURLY['m7g.xlarge'] * regionFactor('eu-central-1'), kind: 'list estimate' });
  assert.deepEqual(prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'spot', 'eu-central-1a'), { hourly: LIST_HOURLY['m7g.xlarge'] * regionFactor('eu-central-1') * SPOT_SHARE, kind: 'spot estimate' });
  assert.deepEqual(prices.disk(() => reader, 'eu-central-1'), { perGbMonth: LIST_DISK_PER_GB_MONTH * regionFactor('eu-central-1'), estimated: true });
  await prices.settled();
  assert.deepEqual(prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'on-demand'), { hourly: 0.1904, kind: 'on demand' });
  assert.deepEqual(prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'spot', 'eu-central-1a'), { hourly: 0.0712, kind: 'spot now' });
  assert.deepEqual(prices.disk(() => reader, 'eu-central-1'), { perGbMonth: 0.0952, estimated: false });
  const after = reads;
  clock += 30 * 60_000; prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'spot', 'eu-central-1a'); await prices.settled();
  assert.equal(reads, after, 'spot is kept for an hour');
  clock += 2 * 60 * 60_000; fail = true;
  prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'spot', 'eu-central-1a'); await prices.settled();
  assert.deepEqual(prices.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'spot', 'eu-central-1a'), { hourly: 0.0712, kind: 'spot now' }, 'a failed read keeps the last price it had');
  const failing = new BoxPrices(() => clock);
  failing.machine(() => { throw new Error('no profile'); }, 'eu-central-1', 'm7g.xlarge', 'on-demand'); await failing.settled();
  assert.equal(failing.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'on-demand').kind, 'list estimate', 'a failed read is not tried again within the hour');
});

test('BOX-COST-05: the last read prices are kept for the next start: a new instance answers with them at once, and reads again in the background once they are old', async () => {
  let clock = Date.parse('2026-11-27T08:00:00Z'), reads = 0;
  const reader: PriceReader = { onDemandHourly: async () => { reads++; return 0.1904; }, spotHourly: async () => 0.0712, diskPerGbMonth: async () => 0.0952 };
  let kept: unknown;
  const first = new BoxPrices(() => clock, { kept: [], keep: entries => { kept = entries; } });
  first.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'on-demand'); first.disk(() => reader, 'eu-central-1'); await first.settled();
  const next = new BoxPrices(() => clock, { kept: JSON.parse(JSON.stringify(kept)), keep: () => {} });
  assert.deepEqual(next.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'on-demand'), { hourly: 0.1904, kind: 'on demand' });
  assert.deepEqual(next.disk(() => reader, 'eu-central-1'), { perGbMonth: 0.0952, estimated: false });
  await next.settled();
  assert.equal(reads, 1, 'a kept price still fresh is not read again');
  clock += 25 * 60 * 60_000;
  assert.equal(next.machine(() => reader, 'eu-central-1', 'm7g.xlarge', 'on-demand').kind, 'on demand', 'an old one still answers while it is read again');
  await next.settled();
  assert.equal(reads, 2);
});
