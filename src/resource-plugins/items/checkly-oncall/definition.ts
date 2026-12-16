import { defineResourcePlugin } from '../../define.ts';
import { ONCALL_PROVIDER_NAME } from '../../../../packages/provider-runtime/checkly-oncall-name.ts';

export const ONCALL_PROVIDER = 'checkly-oncall';
export const SHIFT_TYPE = 'checkly-oncall.shift', ALERT_TYPE = 'checkly-oncall.alert', INCIDENT_TYPE = 'checkly-oncall.incident';
/** Puts an alert group or incident from a list in an open view on the map, whatever the settings say (ONCALL-MAP-06). */
export const SHOW_OPERATION = 'checkly-oncall.show';
/** Starts, repeats, stops and shows an alert's investigation, the person's only, and takes its agent's report (ONCALL-INV-05, -09). */
export const INVESTIGATION_OPERATION = 'checkly-oncall.investigation';
export const ACTIONS = {
  shiftNext: 'checkly-oncall.shift.next',
  alertDetail: 'checkly-oncall.alert.detail',
  alertHistory: 'checkly-oncall.alert.history',
  incidentDetail: 'checkly-oncall.incident.detail',
  respondOptions: 'checkly-oncall.alert.respond-options',
  respond: 'checkly-oncall.alert.respond',
  closeOptions: 'checkly-oncall.alert.close-options',
  close: 'checkly-oncall.alert.close',
  declareOptions: 'checkly-oncall.shift.declare-options',
  declare: 'checkly-oncall.shift.declare',
} as const;
/** Room for a title of two lines, the state line and the cues (ONCALL-LOOK-04). */
export const CARD_HEIGHT = 96;
/** The item's page in the provider's web app (ONCALL-LINK-01), in the connection's account once a read has noted it in `accountId`, else in the account the browser is in. */
const webPage = (...template: string[]) => ({ label: `Open on ${ONCALL_PROVIDER_NAME}`, template });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOf = (value: unknown) => typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : undefined;

export const oncallShift = defineResourcePlugin({
  settingsHelp: 'Your on call shift, the alerts that page you and the open incidents of one account. Alerts and incidents appear beside it by the settings below.',
  id: SHIFT_TYPE, apiVersion: 1, schemaVersion: 1,
  name: 'On-call', icon: 'raccoon-mask', preferredView: 'inspector',
  connectionProvider: ONCALL_PROVIDER,
  providerIdentity: (data, resource) => resource.connectionId && data.connection === resource.connectionId ? 'shift' : undefined,
  webLink: webPage('https://app.checklyhq.com/accounts/{accountId}/incident-response/alerts', 'https://app.checklyhq.com/incident-response/alerts'),
  providerData: ['accountId', 'userId', 'scheduleIds', 'nextShiftAt', 'askingPeriods', 'askingEvent', 'askingSets'],
  mapSizes: { defaultSize: 'medium', sizes: { medium: { width: 240, height: CARD_HEIGHT, minHeight: 64, summaryLines: 1, summaryWithCues: true, description: 'Account, shift state and counts.' } } },
  appearance: { tone: 'neutral', shape: 'rounded', size: 'medium', width: 240 },
  view: { width: 720 },
  fields: { connection: { label: 'Account', kind: 'select', required: true, optionsSource: 'resource.options' } },
  validateData: data => typeof data.connection === 'string' && data.connection.length > 0 && data.connection.length <= 200,
  creation: { label: 'Add On-call', shortLabel: 'On-call', action: 'resource.attach', mode: 'fields', connectionField: 'connection',
    fields: { connection: { label: 'Account', kind: 'select', required: true, optionsSource: 'resource.options' } } },
  contextMenu: [{ id: 'declare', label: 'Declare incident', children: [], choices: { load: ACTIONS.declareOptions, apply: ACTIONS.declare } }],
});

export const oncallAlert = defineResourcePlugin({
  settingsHelp: 'One alert group. Placed beside the On-call item by itself; acknowledge, snooze, escalate or resolve it from its view or its menu.',
  id: ALERT_TYPE, apiVersion: 1, schemaVersion: 1,
  name: 'Alert', icon: 'bell', preferredView: 'inspector',
  connectionProvider: ONCALL_PROVIDER,
  providerIdentity: (data, resource) => resource.connectionId ? uuidOf(data.groupId) : undefined,
  webLink: webPage('https://app.checklyhq.com/accounts/{accountId}/incident-response/alerts/{groupId}', 'https://app.checklyhq.com/incident-response/alerts/{groupId}'),
  providerData: ['accountId', 'askingPeriod', 'asking'],
  mapSizes: { defaultSize: 'medium', sizes: { medium: { width: 240, height: CARD_HEIGHT, minHeight: 64, summaryLines: 1, summaryWithCues: true, description: 'Alert title, state and cues.' } } },
  appearance: { tone: 'neutral', shape: 'rounded', size: 'medium', width: 240 },
  view: { width: 720 },
  contextMenu: [
    { id: 'respond', label: 'Respond', children: [], choices: { load: ACTIONS.respondOptions, apply: ACTIONS.respond, loadingLabel: 'Loading actions…' } },
    { id: 'close', label: 'Escalate or resolve…', children: [], choices: { load: ACTIONS.closeOptions, apply: ACTIONS.close, loadingLabel: 'Loading actions…', irreversible: true, dismissLabel: 'Leave the alert as it is' } },
  ],
  fields: { groupId: { label: 'Alert group id', kind: 'text', required: true, pattern: UUID.source } },
  validateData: data => Boolean(uuidOf(data.groupId)),
});

export const oncallIncident = defineResourcePlugin({
  settingsHelp: 'One response incident, read only.',
  id: INCIDENT_TYPE, apiVersion: 1, schemaVersion: 1,
  name: 'Incident', icon: 'alert-triangle', preferredView: 'inspector',
  connectionProvider: ONCALL_PROVIDER,
  providerIdentity: (data, resource) => resource.connectionId ? uuidOf(data.incidentId) : undefined,
  webLink: webPage('https://app.checklyhq.com/accounts/{accountId}/incident-response/incidents/{incidentId}', 'https://app.checklyhq.com/incident-response/incidents/{incidentId}'),
  providerData: ['accountId'],
  mapSizes: { defaultSize: 'medium', sizes: { medium: { width: 240, height: CARD_HEIGHT, minHeight: 64, summaryLines: 1, summaryWithCues: true, description: 'Incident name, status and cues.' } } },
  appearance: { tone: 'neutral', shape: 'rounded', size: 'medium', width: 240 },
  view: { width: 720 },
  fields: { incidentId: { label: 'Incident id', kind: 'text', required: true, pattern: UUID.source } },
  validateData: data => Boolean(uuidOf(data.incidentId)),
});
