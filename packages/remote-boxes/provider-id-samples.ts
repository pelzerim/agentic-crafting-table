/** Made-up identifiers in the provider's formats, for tests outside this package that check those are masked; the
 * formats themselves stay in this package. */
export const PROVIDER_ID_SAMPLES = { machine: 'i-0abc1234def567890', account: '123456789012' } as const;
/** Matches either sample, to assert that neither is left. */
export const PROVIDER_ID_SAMPLE_PATTERN = new RegExp(`${PROVIDER_ID_SAMPLES.machine.slice(2)}|${PROVIDER_ID_SAMPLES.account}`);
