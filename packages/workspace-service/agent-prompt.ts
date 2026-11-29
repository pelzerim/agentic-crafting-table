import { promptInput } from '../session-runtime/prompt-input.ts';
import type { SessionCoordinator } from './sessions.ts';

export { FROM_TABLE } from '../session-runtime/prompt-input.ts';

/** Sends a prompt to an agent's terminal: the request typed, its details pasted behind it, then Enter. */
export const promptAgent = async (sessions: SessionCoordinator, sessionId: string, request: string, details: string) => {
  for (const data of promptInput(request, details)) await sessions.runtime.call('sessions.input', { sessionId, data });
  await sessions.runtime.call('sessions.input', { sessionId, data: '\r' });
};
