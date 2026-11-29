/** The instance metadata service as a box reads it, version 2 only: a session token first, then the path with the token. */
export const METADATA_ADDRESS = 'http://169.254.169.254';
export const TOKEN_PATH = '/latest/api/token', TOKEN_TTL_HEADER = 'X-aws-ec2-metadata-token-ttl-seconds', TOKEN_HEADER = 'X-aws-ec2-metadata-token';
export const INSTANCE_ACTION_PATH = '/latest/meta-data/spot/instance-action';
export const TOKEN_TTL_SECONDS = 21_600;

export interface MetadataReader {
  /** A new session token. */
  token(): Promise<string>;
  /** The status and body of a metadata path read with the token. */
  read(path: string, token: string): Promise<{ status: number; body: string }>;
}
export interface InterruptionNotice { action: string; stopsAt: string }

/** What the spot instance-action answer says: a notice when the provider stops, terminates or hibernates the machine
 * soon; nothing when there is no action (404) or the answer is not one. */
export function interruptionNotice(answer: { status: number; body: string }): InterruptionNotice | undefined {
  if (answer.status !== 200) return undefined;
  try {
    const parsed = JSON.parse(answer.body) as { action?: unknown; time?: unknown };
    if (typeof parsed.action !== 'string' || !/^[a-z-]{1,20}$/.test(parsed.action) || typeof parsed.time !== 'string' || Number.isNaN(Date.parse(parsed.time))) return undefined;
    return { action: parsed.action, stopsAt: new Date(Date.parse(parsed.time)).toISOString() };
  } catch { return undefined; }
}

/** One read of the watcher: a notice not reported yet is reported, once. Answers the notice it last reported. */
export async function watchOnce(reader: MetadataReader, state: { token?: string; tokenAt?: number; reported?: string }, report: (notice: InterruptionNotice) => Promise<void>, now = Date.now()) {
  if (!state.token || now - (state.tokenAt ?? 0) > (TOKEN_TTL_SECONDS - 600) * 1000) { state.token = await reader.token(); state.tokenAt = now; }
  let answer = await reader.read(INSTANCE_ACTION_PATH, state.token);
  if (answer.status === 401) { state.token = await reader.token(); state.tokenAt = now; answer = await reader.read(INSTANCE_ACTION_PATH, state.token); }
  const notice = interruptionNotice(answer);
  if (notice && notice.stopsAt !== state.reported) { await report(notice); state.reported = notice.stopsAt; }
  return notice;
}

/** Reads the metadata service over HTTP with `fetch`. */
export function httpMetadataReader(base = METADATA_ADDRESS): MetadataReader {
  return {
    async token() {
      const response = await fetch(`${base}${TOKEN_PATH}`, { method: 'PUT', headers: { [TOKEN_TTL_HEADER]: String(TOKEN_TTL_SECONDS) }, signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error(`The metadata service gave no token (${response.status}).`);
      return response.text();
    },
    async read(path, token) {
      const response = await fetch(`${base}${path}`, { headers: { [TOKEN_HEADER]: token }, signal: AbortSignal.timeout(2000) });
      return { status: response.status, body: await response.text() };
    },
  };
}
