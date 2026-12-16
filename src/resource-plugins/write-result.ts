import type { JsonValue, ResourceSnapshot } from './types.ts';

/** The result of an `updatesSnapshot` write `provider` already confirmed: the item read again after it, or, when that read fails,
 * `done: true` with a fixed note that says so to a person or an agent, and `refreshFailed` with the read's error code (a name,
 * never its text), so the host counts the write as done and reads the item on its next poll. A read cut off by `signal` (the
 * service closing, the deadline) stays outcome unknown with `unconfirmed`. */
export async function readAfterWrite(read: () => Promise<ResourceSnapshot>, signal: AbortSignal, unconfirmed: string, provider: string): Promise<JsonValue> {
  try { return { snapshot: await read() } as unknown as JsonValue; }
  catch (error) {
    if (signal.aborted) throw Object.assign(new Error(unconfirmed), { outcomeUnknown: true });
    const code = (error as { code?: unknown })?.code, name = (error as { name?: unknown })?.name;
    return { done: true, note: `Done on ${provider}. Reading the item after it failed; it reads again on its next poll. Do not send this again.`,
      refreshFailed: typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : 'Error' };
  }
}
