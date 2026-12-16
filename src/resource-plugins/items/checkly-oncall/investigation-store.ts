import type { PluginStorage } from '../../../../packages/plugin-sdk/host.ts';
import { recordKey } from './investigation.ts';
import type { InvestigationRecord } from './investigation.ts';
import type { SetsMemory } from './alert-sets.ts';

export const INVESTIGATIONS = 'investigations';
/** The storage of the workspace the service runs. The connectors read an alert's investigation from it: they are made once,
 * before any workspace starts, and get no storage of their own. */
let open: PluginStorage | undefined;
export const openInvestigations = (storage: PluginStorage) => { open = storage; };
export const closeInvestigations = (storage: PluginStorage) => { if (open === storage) open = undefined; };
export const investigationOf = (connectionId: string, groupId: string) => open?.get(INVESTIGATIONS, recordKey(connectionId, groupId))?.value as unknown as InvestigationRecord | undefined;
/** The alert sets of each connection (ONCALL-GROUP-01), by connection id. */
export const ALERT_SETS = 'alert-sets';
/** The open workspace's storage, which keeps the alert sets; undefined while no workspace runs. */
export const openStorage = () => open;
