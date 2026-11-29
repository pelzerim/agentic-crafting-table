import test from 'node:test';
import assert from 'node:assert/strict';
import { BOX_SIZES, BOX_SIZE_NAMES } from './sizes.ts';

test('xxlarge is the largest size: 32 vCPU and 128 GB', () => {
  assert.deepEqual(BOX_SIZE_NAMES, ['small', 'medium', 'large', 'xlarge', 'xxlarge']);
  assert.deepEqual(BOX_SIZES.xxlarge, { cpus: 32, memoryGb: 128, types: ['m7g.8xlarge', 'm6g.8xlarge', 'm8g.8xlarge'] });
});
