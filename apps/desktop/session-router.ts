import { setTimeout as delay } from 'node:timers/promises';
import { SupervisorConnection } from '../../packages/session-runtime/client.ts';
import type { SupervisorAddress } from '../../packages/session-runtime/client.ts';
import { LOCAL_SUPERVISOR, SupervisorRouter } from '../../packages/session-runtime/supervisors.ts';

/** Which supervisor a session runs on, and where this computer reaches it when it is not the local one. */
export interface SessionSupervisor { supervisorId: string; address?: SupervisorAddress }

/** How long a terminal call waits for the workspace service to say where its session runs. */
const LOOKUP_MS = 2000;
/** After the workspace service did not answer, how long calls go on without asking it again. */
const LOOKUP_FAILURE_HOLD_MS = 15_000;

/** Routes the window's terminal calls. A session the local supervisor holds is local, known without the workspace
 * service; for any other session the service, which launched it, says once which supervisor it runs on. While the service
 * cannot answer, the call goes to the local supervisor only if no other supervisor is known, and fails otherwise; for a
 * short hold after that no call asks the service again, so no call waits on it twice in a row. A session on a supervisor
 * this window has no address for fails as not connected and is asked about again. */
export function windowSessionRouter(local: SupervisorConnection, lookup: (sessionId: string) => Promise<SessionSupervisor>,
  connect: (address: SupervisorAddress) => SupervisorConnection = address => new SupervisorConnection(address),
  options: { lookupMs?: number; failureHoldMs?: number; now?: () => number } = {}) {
  const now = options.now ?? Date.now, lookupMs = options.lookupMs ?? LOOKUP_MS, holdMs = options.failureHoldMs ?? LOOKUP_FAILURE_HOLD_MS;
  let failedUntil = 0;
  const unanswered = () => {
    if (router.supervisorIds().length === 1) return undefined;
    throw Object.assign(new Error('Could not find out which machine this session runs on'), { code: 'SUPERVISOR_LOOKUP_FAILED' });
  };
  const router: SupervisorRouter = new SupervisorRouter(local, async sessionId => {
    const held = await local.call<{ id: string }[]>('sessions.list').catch(() => undefined);
    if (Array.isArray(held) && held.some(session => session.id === sessionId)) return LOCAL_SUPERVISOR;
    if (now() < failedUntil) return unanswered();
    const found = await Promise.race([lookup(sessionId), delay(lookupMs, undefined, { ref: false })]).catch(() => undefined);
    if (!found) { failedUntil = now() + holdMs; return unanswered(); }
    if (found.supervisorId === LOCAL_SUPERVISOR) return LOCAL_SUPERVISOR;
    if (!router.connection(found.supervisorId)) {
      if (!found.address) throw Object.assign(new Error(`The machine this session runs on is not connected (${found.supervisorId})`), { code: 'SUPERVISOR_NOT_CONNECTED' });
      router.add(found.supervisorId, connect(found.address));
    }
    return found.supervisorId;
  });
  return router;
}
