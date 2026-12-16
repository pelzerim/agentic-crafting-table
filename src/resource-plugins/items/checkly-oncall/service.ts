import type { PresentationHooks, ServiceModule } from '../../../../packages/plugin-sdk/host.ts';
import type { SqliteStore } from '../../../../packages/workspace-service/sqlite-store.ts';
import { OncallClient, oncallTransport } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { oncallConnection } from '../../../../packages/provider-runtime/checkly-oncall-connection.ts';
import { providerCredential } from '../../../../packages/provider-runtime/keychain.ts';
import { requestBudget } from '../../../../packages/provider-runtime/request-budget.ts';
import type { ResourceRecord } from '../../types.ts';
import { ALERT_TYPE, INCIDENT_TYPE, INVESTIGATION_OPERATION, ONCALL_PROVIDER, SHIFT_TYPE, SHOW_OPERATION } from './definition.ts';
import { oncallConnectors } from './connector.ts';
import { OncallCoordinator } from './coordinator.ts';
import { OncallInvestigations } from './investigations.ts';
import { INVESTIGATIONS } from './investigation-store.ts';
import { investigationCues, recordKey, reviewAttention } from './investigation.ts';
import type { InvestigationRecord } from './investigation.ts';

/** Needs me of a pull request to review (ONCALL-NEEDS-03), apart from the alert's own asking. */
export const REVIEW_SOURCE = 'checkly-oncall.pull-request';
const recordOf = (store: SqliteStore, resource: ResourceRecord) => resource.connectionId
  ? store.pluginStorage(ONCALL_PROVIDER).get(INVESTIGATIONS, recordKey(resource.connectionId, String(resource.data.groupId).toLowerCase()))?.value as unknown as InvestigationRecord | undefined : undefined;
/** The investigation's cues on the alert card and its pull request in Needs me, repainted from the saved snapshot without a read. */
const carrierOf = (store: SqliteStore, resource: ResourceRecord, record: InvestigationRecord | undefined) => record?.with && resource.connectionId
  ? store.pluginStorage(ONCALL_PROVIDER).get(INVESTIGATIONS, recordKey(resource.connectionId, record.with.groupId))?.value as unknown as InvestigationRecord | undefined : undefined;
export const alertPresentation: PresentationHooks = {
  indicators: (resource, snapshot, store) => { const record = recordOf(store, resource); return investigationCues(snapshot.indicators ?? [], record, carrierOf(store, resource, record)); },
  attention(resource, snapshot, store) {
    const attention = reviewAttention(recordOf(store, resource), { asking: snapshot.attentionReason === 'input', resolved: Boolean(snapshot.done) });
    return attention && { source: REVIEW_SOURCE, ...attention };
  },
};

const service: ServiceModule = {
  activate(host) {
    host.connectionProvider({ ...oncallConnection(), order: 60 });
    host.presentation(ALERT_TYPE, alertPresentation);
    const overLimit = new Map<string, readonly string[]>();
    let running: OncallCoordinator | undefined;
    host.onWorkspace(workspace => {
      const coordinator = new OncallCoordinator(workspace, () => host.settings(), overLimit);
      running = coordinator;
      const investigating = new OncallInvestigations(workspace, { settings: () => host.settings(), githubConnection: () => host.connections?.enabled('github')[0]?.id });
      host.runtimeOperation(SHOW_OPERATION, context => context.execute(() => {
        const kind = context.arguments.kind, id = String(context.arguments.id ?? '').toLowerCase();
        if ((kind !== 'alert' && kind !== 'incident') || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('Choose an alert or an incident to show on the map.');
        return coordinator.show(context.nodeId, { kind, id });
      }));
      host.runtimeOperation(INVESTIGATION_OPERATION, context => context.execute(async () => {
        const { operation, agentNodeId, ...report } = context.arguments;
        if (operation === 'read') return investigating.view(context.nodeId);
        if (operation === 'start') return investigating.startByPerson(context.nodeId);
        if (operation === 'stop') return investigating.stop(context.nodeId);
        if (operation === 'show') return investigating.show(context.nodeId);
        if (operation === 'report') return investigating.report(context.nodeId, String(agentNodeId ?? ''), report);
        throw new Error('Choose read, start, stop, show or report.');
      }), { windowOnly: { operations: ['start', 'stop', 'show'] } });
      return {
        observe: () => { coordinator.observe(); investigating.observe(); },
        start: () => { coordinator.start(); investigating.start(); },
        pause: async () => { await Promise.all([coordinator.close(), investigating.close()]); },
        close: async () => { if (running === coordinator) running = undefined; await Promise.all([coordinator.close(), investigating.dispose()]); },
      };
    });
    const connections = host.connections;
    if (!connections) return;
    const credential = providerCredential(ONCALL_PROVIDER);
    const connectors = oncallConnectors({
      async client(connectionId, signal) {
        const selected = connections.resolve(ONCALL_PROVIDER, connectionId);
        return new OncallClient(oncallTransport(await credential(signal), selected.account, fetch, requestBudget(ONCALL_PROVIDER, selected.account)));
      },
      connections: () => connections.enabled(ONCALL_PROVIDER),
      settings: () => host.settings(),
      overLimit: connectionId => overLimit.get(connectionId) ?? [],
      setsAdvanced: () => running?.observe(),
    });
    host.connector(SHIFT_TYPE, connectors.shift);
    host.connector(ALERT_TYPE, connectors.alert);
    host.connector(INCIDENT_TYPE, connectors.incident);
  },
};
export default service;
