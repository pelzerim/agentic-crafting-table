import type { Market } from './machines.ts';

export type BoxSize = 'small' | 'medium' | 'large' | 'xlarge' | 'xxlarge';
/** A box's size, a named step (BOX-CONFIG-01): its processors, memory and the machine types tried in order. */
export const BOX_SIZES: Readonly<Record<BoxSize, { cpus: number; memoryGb: number; types: readonly string[] }>> = {
  small: { cpus: 2, memoryGb: 8, types: ['m7g.large', 'm6g.large', 'm8g.large', 't4g.large'] },
  medium: { cpus: 4, memoryGb: 16, types: ['m7g.xlarge', 'm6g.xlarge', 'm8g.xlarge', 't4g.xlarge'] },
  large: { cpus: 8, memoryGb: 32, types: ['m7g.2xlarge', 'm6g.2xlarge', 'm8g.2xlarge', 't4g.2xlarge'] },
  xlarge: { cpus: 16, memoryGb: 64, types: ['m7g.4xlarge', 'm6g.4xlarge', 'm8g.4xlarge'] },
  xxlarge: { cpus: 32, memoryGb: 128, types: ['m7g.8xlarge', 'm6g.8xlarge', 'm8g.8xlarge'] },
};
export const BOX_SIZE_NAMES = Object.keys(BOX_SIZES) as BoxSize[];
export const isBoxSize = (value: unknown): value is BoxSize => typeof value === 'string' && value in BOX_SIZES;

/** What a new box gets unless the person chose otherwise. */
export const BOX_DEFAULTS: { size: BoxSize; diskGb: number; idleHours: number; market: Market; interruptionWaitMinutes: number } =
  { size: 'medium', diskGb: 150, idleHours: 1, market: 'spot', interruptionWaitMinutes: 15 };
export const MAXIMUM_DISK_GB = 16_384;
