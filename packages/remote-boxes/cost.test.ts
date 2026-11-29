import test from 'node:test';
import assert from 'node:assert/strict';
import { costDetail, costEstimate, costLine, dollars, nextCost } from './cost.ts';
import type { BoxCost, CostState } from './cost.ts';
import { SPOT_SHARE } from './prices.ts';
import type { MachinePrice } from './prices.ts';

const at = (hour: number) => new Date(Date.parse('2026-11-01T00:00:00Z') + hour * 3_600_000).toISOString();
const onDemand: MachinePrice = { hourly: 0.2, kind: 'on demand' }, spot: MachinePrice = { hourly: 0.08, kind: 'spot now' };
const disk = { perGbMonth: 0.08, estimated: false };

test('BOX-COST-05: machine stretches open and close with start, stop, interruption, resize, a move to on demand and terminate; the disk steps with its grows', () => {
  const steps: [number, CostState, MachinePrice][] = [
    [0, { running: true, type: 'm7g.xlarge', market: 'spot', diskGb: 100 }, spot],
    [10, { running: false, type: 'm7g.xlarge', market: 'spot', diskGb: 100 }, spot],             // stopped
    [20, { running: true, type: 'm7g.xlarge', market: 'spot', diskGb: 100 }, spot],              // started
    [25, { running: false, type: 'm7g.xlarge', market: 'spot', diskGb: 100 }, spot],             // interrupted
    [30, { running: true, type: 'm7g.2xlarge', market: 'spot', diskGb: 100 }, { hourly: 0.16, kind: 'spot now' }], // resized
    [40, { running: true, type: 'm7g.2xlarge', market: 'on-demand', diskGb: 200 }, { hourly: 0.4, kind: 'on demand' }], // moved to on demand, disk grown
    [50, { running: false, type: 'm7g.2xlarge', market: 'on-demand', diskGb: 0, terminated: true }, onDemand], // terminated
  ];
  let cost: BoxCost | undefined;
  for (const [hour, state, price] of steps) cost = nextCost(cost, state, at(hour), () => price);
  assert.deepEqual(cost!.stretches.map(stretch => [stretch.start, stretch.end, stretch.type, stretch.kind, stretch.hourly]), [
    [at(0), at(10), 'm7g.xlarge', 'spot now', 0.08], [at(20), at(25), 'm7g.xlarge', 'spot now', 0.08], [at(30), at(40), 'm7g.2xlarge', 'spot now', 0.16], [at(40), at(50), 'm7g.2xlarge', 'on demand', 0.4]]);
  assert.deepEqual(cost!.disk, [{ at: at(0), gb: 100 }, { at: at(40), gb: 200 }, { at: at(50), gb: 0 }]);
  // Read a week after the terminate: nothing more is counted.
  const estimate = costEstimate(cost!, steps.at(-1)![1], undefined, disk, Date.parse(at(50 + 7 * 24)));
  const machine = 10 * 0.08 + 5 * 0.08 + 10 * 0.16 + 10 * 0.4, gbMonths = (100 * 40 + 200 * 10) / 730;
  assert.ok(Math.abs(estimate.soFarUsd - (machine + gbMonths * 0.08)) < 1e-9, String(estimate.soFarUsd));
  assert.equal(estimate.running, false); assert.equal(estimate.monthlyUsd, 0, 'a terminated box costs nothing from its terminate on');
  assert.equal(estimate.terminated, true);
  assert.equal(costLine(estimate), `${dollars(estimate.soFarUsd)} in total`);
  assert.match(costDetail(estimate), /^terminated: nothing more is counted/);
  const stopped = costEstimate(cost!, { running: false, type: 'm7g.2xlarge', market: 'on-demand', diskGb: 200 }, undefined, disk, Date.parse(at(50)));
  assert.equal(stopped.monthlyUsd, 200 * 0.08, 'a stopped box costs its disk'); assert.equal(stopped.terminated, false);
});

test('BOX-COST-05: a month at the current price is the machine all month plus the disk; the line and its parts', () => {
  const cost = nextCost(undefined, { running: true, type: 'm7g.xlarge', market: 'on-demand', diskGb: 150 }, at(0), () => onDemand);
  const estimate = costEstimate(cost, { running: true, type: 'm7g.xlarge', market: 'on-demand', diskGb: 150 }, onDemand, disk, Date.parse(at(9.2)));
  assert.equal(estimate.monthlyUsd, 0.2 * 730 + 150 * 0.08);
  assert.equal(costLine(estimate), '≈ $158/mo · $1.84 so far'.replace('$1.84', dollars(estimate.soFarUsd)));
  assert.equal(costLine({ monthlyUsd: 14, soFarUsd: 1.84, running: false }), '≈ $14/mo stopped · $1.84 so far');
  assert.equal(dollars(9.994), '$9.99'); assert.equal(dollars(1234.4), '$1,234');
  const detail = costDetail(estimate);
  for (const part of ['m7g.xlarge at $0.20/hour (on demand)', 'disk 150 GB at $12/month', 'counted since 1 Nov 2026', 'data transfer and taxes are left out']) assert.ok(detail.includes(part), `${part}\n${detail}`);
});

test('BOX-COST-05: a box recorded before costs were counted starts counting at its first change after the upgrade', () => {
  const cost = nextCost(undefined, { running: false, market: 'spot', diskGb: 40 }, at(5), () => spot);
  assert.deepEqual(cost, { since: at(5), foldedUsd: 0, stretches: [], disk: [{ at: at(5), gb: 40 }] });
});

test('BOX-COST-05: old closed stretches are folded into a running total, the estimate unchanged', () => {
  let cost: BoxCost | undefined;
  for (let hour = 0; hour < 100; hour += 2) {
    cost = nextCost(cost, { running: true, type: 'm7g.xlarge', market: 'spot', diskGb: 40 }, at(hour), () => spot);
    cost = nextCost(cost, { running: false, type: 'm7g.xlarge', market: 'spot', diskGb: 40 }, at(hour + 1), () => spot);
  }
  assert.ok(cost!.stretches.length <= 40 && cost!.foldedUsd > 0);
  assert.ok(Math.abs(costEstimate(cost!, { running: false, market: 'spot', diskGb: 40 }, undefined, { perGbMonth: 0, estimated: false }, Date.parse(at(100))).soFarUsd - 50 * 0.08) < 1e-9);
});

test('BOX-COST-05: an open stretch begun at an estimate takes the read price from when it arrives; a newer read price of the same kind does not split it', () => {
  const state: CostState = { running: true, type: 'm7g.xlarge', market: 'on-demand', diskGb: 100 };
  let cost = nextCost(undefined, state, at(0), () => ({ hourly: 0.19, kind: 'list estimate' }));
  cost = nextCost(cost, state, at(5), () => onDemand);
  assert.deepEqual(cost.stretches.map(stretch => [stretch.start, stretch.end, stretch.kind, stretch.hourly]), [[at(0), at(5), 'list estimate', 0.19], [at(5), undefined, 'on demand', 0.2]]);
  cost = nextCost(cost, state, at(8), () => ({ hourly: 0.21, kind: 'on demand' }));
  assert.equal(cost.stretches.length, 2);
  const spotState: CostState = { ...state, market: 'spot' };
  let spotCost = nextCost(undefined, spotState, at(0), () => ({ hourly: 0.07, kind: 'spot estimate' }));
  spotCost = nextCost(spotCost, spotState, at(2), () => spot);
  assert.deepEqual(spotCost.stretches.map(stretch => stretch.kind), ['spot estimate', 'spot now']);
});

test('BOX-COST-05: a spot price not read yet is a rough 70 % of on demand, and the title says it is rough', () => {
  assert.equal(SPOT_SHARE, 0.7);
  const state: CostState = { running: true, type: 'm7g.xlarge', market: 'spot', diskGb: 100 }, guess: MachinePrice = { hourly: 0.1, kind: 'spot estimate' };
  const detail = costDetail(costEstimate(nextCost(undefined, state, at(0), () => guess), state, guess, disk, Date.parse(at(1))));
  assert.ok(detail.includes('m7g.xlarge at $0.10/hour (spot estimate: a rough 70 % of on demand)'), detail);
});
