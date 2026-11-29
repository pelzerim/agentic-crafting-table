/**
 * What a box costs, as an estimate (BOX-COST-05): the provider's prices read through its command line in the background and
 * kept for a while, with list prices to fall back on. Data transfer and taxes are left out.
 */

/** Hours of an average month: a year's 8,760 over twelve. */
export const HOURS_PER_MONTH = 730;
/** On-demand list prices per hour in US dollars of the machine types boxes use, in the provider's first region (us-east-1). */
export const LIST_HOURLY: Readonly<Record<string, number>> = {
  'm7g.large': 0.0816, 'm7g.xlarge': 0.1632, 'm7g.2xlarge': 0.3264, 'm7g.4xlarge': 0.6528, 'm7g.8xlarge': 1.3056,
  'm6g.large': 0.077, 'm6g.xlarge': 0.154, 'm6g.2xlarge': 0.308, 'm6g.4xlarge': 0.616, 'm6g.8xlarge': 1.232,
  'm8g.large': 0.0898, 'm8g.xlarge': 0.1795, 'm8g.2xlarge': 0.3590, 'm8g.4xlarge': 0.7181, 'm8g.8xlarge': 1.4362,
  't4g.large': 0.0672, 't4g.xlarge': 0.1344, 't4g.2xlarge': 0.2688,
};
/** The list price of a gp3 disk per GB and month in us-east-1. */
export const LIST_DISK_PER_GB_MONTH = 0.08;
/** The region the list prices above are for. */
export const LIST_PRICE_REGION = 'us-east-1';
/** What a region costs against us-east-1, roughly; a region not named here is taken as 15 % dearer. */
const REGION_FACTORS: Readonly<Record<string, number>> = {
  'us-east-1': 1, 'us-east-2': 1, 'us-west-2': 1, 'us-west-1': 1.17, 'ca-central-1': 1.1, 'eu-west-2': 1.16, 'eu-west-3': 1.17,
  'eu-central-1': 1.16, 'eu-north-1': 1.06, 'eu-south-1': 1.17, 'ap-northeast-1': 1.29, 'ap-northeast-2': 1.24, 'ap-southeast-1': 1.24, 'ap-southeast-2': 1.25,
  'ap-south-1': 1.06, 'sa-east-1': 1.55,
};
export const regionFactor = (region: string) => REGION_FACTORS[region] ?? 1.15;
/** What a spot hour is taken to cost against on demand when the spot price could not be read: a rough share (spot prices
 * of the small size ran between 64 and 83 % of on demand). */
export const SPOT_SHARE = 0.7;

/** How an hourly price was arrived at: read from the provider (spot now, on demand) or estimated from the list. */
export type PriceKind = 'spot now' | 'on demand' | 'spot estimate' | 'list estimate';
export interface MachinePrice { hourly: number; kind: PriceKind }
export interface DiskPrice { perGbMonth: number; estimated: boolean }

type Json = Record<string, unknown>;
const list = (value: unknown) => Array.isArray(value) ? value : [];
/** The first US dollar price of a product in a price list answer (`PriceList`, each entry a JSON document), or undefined. */
export function parseListPrice(output: Json): number | undefined {
  for (const entry of list(output.PriceList)) {
    let product: Json;
    try { product = typeof entry === 'string' ? JSON.parse(entry) as Json : entry as Json; } catch { continue; }
    const terms = (product.terms as Json | undefined)?.OnDemand as Json | undefined;
    for (const term of Object.values(terms ?? {})) for (const dimension of Object.values(((term as Json).priceDimensions as Json | undefined) ?? {})) {
      const usd = Number(((dimension as Json).pricePerUnit as Json | undefined)?.USD);
      if (Number.isFinite(usd) && usd > 0) return usd;
    }
  }
  return undefined;
}
/** The latest spot price in a spot price history answer, or undefined. */
export function parseSpotPrice(output: Json): number | undefined {
  const latest = list(output.SpotPriceHistory).map(entry => entry as Json).sort((a, b) => String(b.Timestamp ?? '').localeCompare(String(a.Timestamp ?? '')))[0];
  const price = Number(latest?.SpotPrice);
  return Number.isFinite(price) && price > 0 ? price : undefined;
}

/** What the provider answers about prices; each read may fail, and none is needed for a box to work. */
export interface PriceReader {
  onDemandHourly(type: string, region: string): Promise<number | undefined>;
  spotHourly(type: string, zone: string): Promise<number | undefined>;
  diskPerGbMonth(region: string): Promise<number | undefined>;
}
/** A read price as it is kept for the next start. */
export interface KeptPrice { key: string; value: number; at: number }
/** Where the last read prices are kept across starts. */
export interface PriceStore { kept: readonly KeptPrice[]; keep(entries: KeptPrice[]): void }
/** How long a read price is kept: on demand and disk a day, spot an hour; a failed read is tried again after an hour. */
const KEEP_MS = { onDemand: 24 * 60 * 60_000, spot: 60 * 60_000, disk: 24 * 60 * 60_000, failed: 60 * 60_000 } as const;

/**
 * Prices as far as they are known now, never waiting: a price not read yet (or no longer fresh) is read in the background
 * and the list estimate stands in, marked as such.
 */
export class BoxPrices {
  private known = new Map<string, { value?: number; at: number }>();
  private reading = new Map<string, Promise<void>>();
  private now: () => number;
  private store?: PriceStore;
  constructor(now: () => number = Date.now, store?: PriceStore) {
    this.now = now; this.store = store;
    for (const entry of store?.kept ?? []) if (Number.isFinite(entry.value) && entry.value > 0 && Number.isFinite(entry.at)) this.known.set(entry.key, { value: entry.value, at: entry.at });
  }

  machine(reader: () => PriceReader, region: string, type: string, market: 'spot' | 'on-demand', zone?: string): MachinePrice {
    const onDemand = this.lookup(`on-demand ${region} ${type}`, KEEP_MS.onDemand, () => reader().onDemandHourly(type, region));
    const listed = (LIST_HOURLY[type] ?? 0.16) * regionFactor(region);
    if (market === 'on-demand') return onDemand === undefined ? { hourly: listed, kind: 'list estimate' } : { hourly: onDemand, kind: 'on demand' };
    const spot = zone ? this.lookup(`spot ${zone} ${type}`, KEEP_MS.spot, () => reader().spotHourly(type, zone)) : undefined;
    return spot === undefined ? { hourly: (onDemand ?? listed) * SPOT_SHARE, kind: 'spot estimate' } : { hourly: spot, kind: 'spot now' };
  }
  disk(reader: () => PriceReader, region: string): DiskPrice {
    const read = this.lookup(`disk ${region}`, KEEP_MS.disk, () => reader().diskPerGbMonth(region));
    return read === undefined ? { perGbMonth: LIST_DISK_PER_GB_MONTH * regionFactor(region), estimated: true } : { perGbMonth: read, estimated: false };
  }
  /** Waits for the reads under way, for tests. */
  async settled() { while (this.reading.size) await Promise.allSettled([...this.reading.values()]); }

  private lookup(key: string, keepMs: number, read: () => Promise<number | undefined>) {
    const entry = this.known.get(key), fresh = entry && this.now() - entry.at < (entry.value === undefined ? KEEP_MS.failed : keepMs);
    if (!fresh && !this.reading.has(key)) {
      const pending = Promise.resolve().then(read).then(value => value, () => undefined)
        .then(value => {
          this.known.set(key, value === undefined && entry?.value !== undefined ? { value: entry.value, at: this.now() - keepMs + KEEP_MS.failed } : { value, at: this.now() });
          if (value !== undefined) this.store?.keep([...this.known].flatMap(([known, { value: price, at }]) => price === undefined ? [] : [{ key: known, value: price, at }]));
        })
        .finally(() => { this.reading.delete(key); });
      this.reading.set(key, pending);
    }
    return entry?.value;
  }
}
