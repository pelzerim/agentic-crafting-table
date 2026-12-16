import { mountProviderRead } from '../../read-view.ts';
import { openResourceChoices } from '../../choices.ts';
import { emptyState } from '../../view-header.ts';
import type { ChipTone } from '../../view-header.ts';
import type { ChoiceSource, MountedResourceView, RelatedResourceItem, ResourcePluginViews, ResourceRecord, ResourceSnapshot, ResourceViewServices } from '../../types.ts';
import type { OncallAlert, OncallAlertGroup, OncallIncident, OncallIncidentDetail, OncallIncidentGroup, OncallIncidentTimelineEntry, OncallIncidentUpdate, OncallResponder, OncallTimelineEntry } from '../../../../packages/provider-runtime/checkly-oncall.ts';
import { ONCALL_PROVIDER_NAME } from '../../../../packages/provider-runtime/checkly-oncall-name.ts';
import { ACTIONS, ALERT_TYPE, INCIDENT_TYPE, oncallAlert, oncallIncident, oncallShift } from './definition.ts';
import { webLinkUrl } from '../../define.ts';
import type { ResourcePluginDefinition } from '../../types.ts';
import { priorityRank } from './alert-sets.ts';
import { alertLabel, clock, isSnoozed, sourceName, words } from './labels.ts';
import { offeredActions } from './connector.ts';
import type { OncallLists } from './reads.ts';
import { mountInvestigation } from './investigation-view.ts';
import { avatar, columns, el, fill, glyph, kindTone, moment, quiet, rowAction, section, since, groupTone, stateTone, UNNAMED, webLink } from './view-parts.ts';

const snapshotLists = (snapshot: ResourceSnapshot) => snapshot.detail?.lists as unknown as OncallLists | undefined;
type Related = Map<string, string>;
/** ONCALL-VIEW-02: a person by name, or "someone"; never an id. */
const person = (members: Record<string, string>, id: string | null | undefined, name?: string | null) => name?.trim() || (id && members[id.toLowerCase()]) || UNNAMED;

/** Map items linked to this one, by alert group or incident id, so a row can open its card. `changed` runs only when that
 * set differs; other changes on the map do not reach the view. */
export function watchRelated(services: ResourceViewServices, changed: () => void): { related: Related; stop: () => void } {
  const related: Related = new Map();
  const stop = services.observeRelated?.((items: RelatedResourceItem[]) => {
    const next: Related = new Map();
    for (const item of items) {
      const resource = item.resource;
      if (resource?.pluginId === ALERT_TYPE) next.set(`alert:${String(resource.data.groupId).toLowerCase()}`, resource.id);
      if (resource?.pluginId === INCIDENT_TYPE) next.set(`incident:${String(resource.data.incidentId).toLowerCase()}`, resource.id);
    }
    if (next.size === related.size && [...next].every(([key, id]) => related.get(key) === id)) return;
    related.clear();
    for (const [key, id] of next) related.set(key, id);
    changed();
  }) ?? (() => {});
  return { related, stop };
}
/** A list row: pressing it anywhere opens the item's card, or places it on the map when it has none there. */
function itemRow(document: Document, services: ResourceViewServices, related: Related, kind: 'alert' | 'incident', id: string, parts: { lead?: string; urgent?: boolean; title: string; state?: string; line?: string; age?: string; tone?: string }, report: (message: string) => void) {
  const row = el(document, 'li', 'oncall-row oncall-item-row'), text = el(document, 'span', 'oncall-row-text'), card = related.get(`${kind}:${id}`);
  if (parts.tone) row.dataset.tone = parts.tone;
  if (parts.lead) { const lead = el(document, 'b', 'oncall-lead', parts.lead); if (parts.urgent) lead.dataset.urgent = ''; row.append(lead); }
  text.append(el(document, 'span', 'oncall-row-title', parts.title));
  if (parts.line !== undefined) {
    const line = el(document, 'small', 'oncall-row-line'), state = parts.state && parts.line.startsWith(parts.state) ? parts.state : '';
    if (state) line.append(el(document, 'b', 'oncall-state', state), el(document, 'span', '', parts.line.slice(state.length))); else line.textContent = parts.line;
    text.append(line);
  }
  row.append(text);
  if (parts.age) row.append(el(document, 'span', 'oncall-age', parts.age));
  row.append(rowAction(document, services, { kind, id, card, title: parts.title }, report));
  return row;
}
/** Reads a detail action once per render: when the view opens and on its refresh (ONCALL-READ-02). A redraw for the
 * cards beside the view reuses the read. */
function detail<T>(services: ResourceViewServices, actionId: string): Promise<{ value?: T; error?: string }> {
  return services.runAction('resource.action', { actionId, input: {} }).then(value => ({ value: value as unknown as T }), (error: Error) => ({ error: error.message }));
}
const failed = (into: HTMLElement, error: string) => into.replaceChildren(el(into.ownerDocument, 'p', 'oncall-failed', error));
const reporter = (root: HTMLElement) => (message: string) => {
  let line = root.querySelector<HTMLElement>('.oncall-notice');
  if (!line) { line = el(root.ownerDocument, 'p', 'oncall-notice'); line.setAttribute('role', 'status'); root.prepend(line); }
  line.textContent = message; line.hidden = !message;
};
function withRelated(container: HTMLElement, services: ResourceViewServices, mount: (related: Related, rerender: (redraw: () => void) => void) => MountedResourceView): MountedResourceView {
  let redraw = () => {};
  const watch = watchRelated(services, () => redraw()), view = mount(watch.related, next => { redraw = next; });
  return { ...view, dispose() { watch.stop(); view.dispose(); } };
}

/** What the On-call item's snapshot says of each set it asks for (ONCALL-GROUP-08). */
export interface SetLineDetail { setId: string; ring: string; asking: string[]; priority: string | null; count: number; lead?: string; incident?: { number: number; name: string }; label?: string }
/** ONCALL-GROUP-08: a set in one line, with the state or verdict of its investigation and a button to the alert that carries it. */
export function setRow(document: Document, services: ResourceViewServices, related: Related, set: SetLineDetail, report: (message: string) => void) {
  const title = `${set.label ? `Investigated together: ${set.count} alerts` : `${set.count} alerts together`}${set.incident ? ` · INC-${set.incident.number} ${set.incident.name}` : ''}`;
  const row = itemRow(document, services, related, 'alert', set.lead ?? set.asking[0], { title, line: set.label ?? 'Not investigated' }, report);
  row.className += ' oncall-set-row'; row.prepend(glyph(document, 'search'));
  return row;
}
/** The alerts the On-call item asks for first, by priority, then the others; newest first within each. */
export function askingFirst(groups: readonly OncallAlertGroup[], sets: readonly Pick<SetLineDetail, 'asking'>[]) {
  const asking = new Set(sets.flatMap(set => set.asking));
  return [...groups].sort((a, b) => Number(asking.has(b.id)) - Number(asking.has(a.id)) || (asking.has(a.id) ? priorityRank(a.priority) - priorityRank(b.priority) : 0)
    || Date.parse(b.lastFiredAt) - Date.parse(a.lastFiredAt));
}

/** The open view's way out to the item's page on the web, the same one its menu opens (ONCALL-LINK-01). */
function webPageOf(plugin: Pick<ResourcePluginDefinition, 'webLink'>, resource: ResourceRecord) {
  const url = webLinkUrl(plugin.webLink!.template!, resource.data);
  return url ? { link: { url, provider: ONCALL_PROVIDER_NAME } } : {};
}

/** My shift at a glance: whether I am on call and until when, and how much is open. */
export function shiftPanel(document: Document, lists: OncallLists, now: number) {
  const panel = el(document, 'div', 'oncall-shift-panel'), text = el(document, 'div', 'oncall-shift-text'), assignments = lists.me?.currentAssignments ?? [];
  panel.toggleAttribute('data-on-call', assignments.length > 0);
  if (!lists.me) text.append(quiet(document, lists.meError ?? 'Your shift could not be read.'));
  else if (!assignments.length) text.append(el(document, 'p', 'oncall-shift-state', 'You are not on call.'));
  for (const entry of assignments) {
    const left = since(new Date(now).toISOString(), Date.parse(entry.endsAt ?? ''));
    text.append(el(document, 'p', 'oncall-shift-state', entry.schedule.name),
      el(document, 'p', 'oncall-shift-line', [entry.endsAt ? `until ${clock(entry.endsAt, now)}` : 'no end set', left && left !== 'now' && `${left} left`, entry.schedule.team?.name, entry.rotation.name, entry.override && 'override'].filter(Boolean).join(' · ')));
  }
  const firing = lists.groups.filter(group => group.state === 'FIRING' && !isSnoozed(group, now)).length, rest = lists.groups.length - firing, counts = el(document, 'dl', 'oncall-tally');
  for (const [label, count, tone] of [['Firing', firing, 'error'], ['Acknowledged or snoozed', rest, 'info'], ['Incidents', lists.incidents.length, 'incident']] as const) {
    const cell = el(document, 'div', 'oncall-tally-cell'); cell.dataset.tone = count ? tone : 'none';
    cell.append(el(document, 'dt', '', label), el(document, 'dd', '', String(count))); counts.append(cell);
  }
  panel.append(text, counts);
  return panel;
}

export const shiftViews: ResourcePluginViews = {
  identity: resource => JSON.stringify([resource.connectionId, resource.data.connection]),
  mountDetail(container, resource, services) {
    const document = container.ownerDocument;
    return withRelated(container, services, (related, rerender) => mountProviderRead(container, services, {
      className: 'oncall-detail oncall-shift', provider: ONCALL_PROVIDER_NAME,
      header: snapshot => ({ ...webPageOf(oncallShift, resource), status: snapshot ? { label: snapshot.label.split(' · ')[0], tone: (snapshot.cardFill ? 'blue' : 'neutral') as ChipTone } : undefined, meta: [snapshot?.title?.replace(/^On-call · /, '')] }),
      actions: (slot, snapshot, reload) => declareAction(slot, snapshot, services, reload, reporter(container)),
      render(body, snapshot: ResourceSnapshot) {
        let reading: ReturnType<typeof detail<{ known: boolean; shifts: { startsAt: string; endsAt: string; schedule: string; rotation: string; override: boolean }[] }>> | undefined;
        const draw = () => {
          const lists = snapshot.detail?.lists as unknown as OncallLists | undefined, report = reporter(body), now = Date.now();
          if (!lists || lists.featureOff) { body.replaceChildren(emptyState(document, String(snapshot.detail?.featureOff ?? snapshot.label))); return; }
          const sets = (snapshot.detail?.askingSets ?? []) as unknown as SetLineDetail[], groups = askingFirst(lists.groups, sets);
          const youSection = section(document, 'You', shiftPanel(document, lists, now)), alertSection = section(document, 'Open alerts'), incidentSection = section(document, 'Open incidents'), nowSection = section(document, 'On call now');
          const alertRow = (group: OncallAlertGroup) => { const tone = groupTone(group, now); return itemRow(document, services, related, 'alert', group.id, { lead: group.priority ?? undefined, urgent: tone === 'error' && (group.priority === 'P1' || group.priority === 'P2'), title: group.title,
            line: alertLabel(group, now), state: alertLabel(group, now).split(' · ')[0], age: since(group.firedAt, now), tone }, report); };
          const alerts = el(document, 'ul', 'oncall-list oncall-items'), inSets = new Set(sets.flatMap(set => set.asking));
          for (const set of sets) {
            alerts.append(setRow(document, services, related, set, report));
            for (const group of groups) if (set.asking.includes(group.id)) { const row = alertRow(group); row.dataset.member = ''; alerts.append(row); }
          }
          for (const group of groups) if (!inSets.has(group.id)) alerts.append(alertRow(group));
          const missing = groups.filter(group => !related.has(`alert:${group.id}`)).length;
          fill(alertSection, 'Open alerts', groups.length, ...(alerts.childElementCount ? [alerts, ...(missing ? [quiet(document, `${missing} not on the map.`)] : [])] : [quiet(document, 'No open alerts.')]));
          const incidents = el(document, 'ul', 'oncall-list oncall-items');
          for (const incident of lists.incidents) incidents.append(itemRow(document, services, related, 'incident', incident.id, { lead: `INC-${incident.number}`, title: incident.name, line: [words(incident.status), words(incident.severity), incident.lead?.name && `lead ${incident.lead.name}`].filter(Boolean).join(' · '),
            state: words(incident.status), age: since(incident.startedAt, now), tone: 'info' }, report));
          fill(incidentSection, 'Open incidents', lists.incidents.length, lists.incidents.length ? incidents : quiet(document, 'No open incidents.'));
          const schedules = el(document, 'ul', 'oncall-list oncall-people');
          for (const entry of lists.onCalls) {
            const row = el(document, 'li', 'oncall-row oncall-person'), who = entry.onCall.map(item => item.user.name ?? UNNAMED), text = el(document, 'span', 'oncall-row-text');
            const nobody = entry.state === 'GAP' ? 'Nobody on call' : entry.state === 'UNRESOLVED' ? 'Not known right now' : words(entry.state);
            const tiles = (who.length ? who.slice(0, 3) : [UNNAMED]).map(name => avatar(document, name));
            if (entry.state === 'GAP') tiles[0].dataset.tone = 'gap';
            text.append(el(document, 'span', entry.state === 'GAP' ? 'oncall-row-title oncall-gap' : who.length ? 'oncall-row-title' : 'oncall-row-title oncall-unknown', who.join(', ') || nobody),
              el(document, 'small', 'oncall-row-line', [entry.schedule.name, entry.nextChangeAt && `changes ${clock(entry.nextChangeAt, now)}`].filter(Boolean).join(' · ')));
            row.append(...tiles, text); schedules.append(row);
          }
          fill(nowSection, 'On call now', undefined, lists.onCalls.length ? schedules : quiet(document, 'No schedules.'));
          const next = section(document, 'Your next shifts', quiet(document, 'Reading…'));
          const paused = (section: HTMLElement, ...lists: string[]) => {
            const part = snapshotLists(snapshot)?.paused?.find(entry => lists.includes(entry.list));
            if (part) section.append(el(document, 'p', 'oncall-quiet oncall-paused', `Updates paused: ${part.error} Shown as read at ${clock(new Date(part.readAt).toISOString(), now)}.`));
          };
          paused(youSection, 'me'); paused(alertSection, 'groups'); paused(incidentSection, 'incidents', 'incidentGroups'); paused(nowSection, 'onCalls');
          body.replaceChildren(youSection, columns(document, [alertSection, incidentSection], [nowSection, next]));
          reading ??= detail(services, ACTIONS.shiftNext);
          void reading.then(({ value: result, error }) => {
            if (!result) { failed(next, error ?? ''); return; }
            const list = el(document, 'ul', 'oncall-list oncall-shifts'), at = Date.now();
            for (const shift of result.shifts) {
              const row = el(document, 'li', 'oncall-row'), text = el(document, 'span', 'oncall-row-text');
              text.append(el(document, 'span', 'oncall-row-title', `${clock(shift.startsAt, at)} – ${clock(shift.endsAt, at)}`), el(document, 'small', 'oncall-row-line', `${shift.schedule} · ${shift.rotation}${shift.override ? ' · override' : ''}`));
              row.append(glyph(document, 'clock'), text); list.append(row);
            }
            fill(next, 'Your next shifts', undefined, !result.known ? quiet(document, 'Not known yet: the app learns who you are while you are on call.') : result.shifts.length ? list : quiet(document, 'No shifts in the next 30 days.'));
          });
        };
        rerender(draw); draw();
      },
    }));
  },
};

const STATE_TONE: Record<string, ChipTone> = { error: 'red', info: 'blue' };
function alertActions(slot: HTMLElement, snapshot: ResourceSnapshot, services: ResourceViewServices, reload: () => Promise<void>, report: (message: string) => void) {
  const document = slot.ownerDocument, group = snapshot.detail?.group as unknown as OncallAlertGroup | undefined;
  slot.replaceChildren();
  if (!group || snapshot.pending) return;
  const offered = offeredActions(group, Date.now());
  const buttons: [keyof typeof offered, string, boolean][] = [['acknowledge', 'Acknowledge', false], ['snooze', 'Snooze…', false], ['end-snooze', 'End snooze', false], ['escalate', 'Escalate now…', true], ['resolve', 'Resolve…', true]];
  for (const [value, label, irreversible] of buttons) {
    if (!offered[value]) continue;
    const button = el(document, 'button', 'oncall-action', label); button.type = 'button';
    if (value === 'acknowledge') button.dataset.primary = '';
    if (irreversible) button.dataset.irreversible = '';
    const source: ChoiceSource = irreversible ? { load: ACTIONS.closeOptions, apply: ACTIONS.close, irreversible: true, dismissLabel: value === 'escalate' ? 'Don’t page' : 'Keep open' } : { load: ACTIONS.respondOptions, apply: ACTIONS.respond };
    button.onclick = () => openResourceChoices(button, services, source, reload, report,
      { menu: label, loading: 'Loading…', pending: `${label.replace('…', '')}…`, only: value, first: value === 'acknowledge' || value === 'end-snooze', reportLoad: true });
    slot.append(button);
  }
}
/** ONCALL-WRITE-06: Declare incident in the On-call item's header, the same choices as its menu. */
function declareAction(slot: HTMLElement, snapshot: ResourceSnapshot, services: ResourceViewServices, reload: () => Promise<void>, report: (message: string) => void) {
  slot.replaceChildren();
  if (!snapshot.detail?.lists) return;
  const button = el(slot.ownerDocument, 'button', 'oncall-action', 'Declare incident'); button.type = 'button';
  button.onclick = () => openResourceChoices(button, services, { load: ACTIONS.declareOptions, apply: ACTIONS.declare }, reload, report,
    { menu: 'Declare incident', loading: 'Loading…', pending: 'Declaring the incident…', reportLoad: true });
  slot.append(button);
}
const escalation = (group: OncallAlertGroup, now: number) => {
  if (group.state === 'RESOLVED') return 'The escalation ended when the alert was resolved.';
  if (isSnoozed(group, now)) return 'The escalation is paused while the alert is snoozed.';
  if (group.state === 'ACKNOWLEDGED') return 'The escalation stopped when the alert was acknowledged.';
  const ran = group.escalationStepRunCount;
  return typeof ran === 'number' ? ran === 1 ? '1 escalation step ran.' : `${ran} escalation steps ran.` : 'The escalation has not been read.';
};

export const alertViews: ResourcePluginViews = {
  identity: resource => JSON.stringify([resource.connectionId, resource.data.groupId]),
  mountDetail(container, resource, services) {
    const document = container.ownerDocument;
    return withRelated(container, services, (related, rerender) => mountProviderRead(container, services, {
      className: 'oncall-detail oncall-alert', provider: ONCALL_PROVIDER_NAME,
      header(snapshot) {
        const group = snapshot?.detail?.group as unknown as OncallAlertGroup | undefined, now = Date.now();
        const state = group ? group.state === 'RESOLVED' ? 'Resolved' : isSnoozed(group, now) ? 'Snoozed' : words(group.state) : undefined;
        return {
          ...webPageOf(oncallAlert, resource),
          status: state ? { label: state, tone: STATE_TONE[snapshot?.cardFill ?? ''] ?? 'neutral', ...(snapshot?.pending ? { pending: true } : {}) } : undefined,
          meta: group ? [group.priority, sourceName(group), `since ${clock(group.firedAt, now)}`, `fired ${group.firingCount} ${group.firingCount === 1 ? 'time' : 'times'}`] : [],
        };
      },
      actions: (slot, snapshot, reload) => alertActions(slot, snapshot, services, reload, reporter(container)),
      render(body, snapshot) {
        let reading: ReturnType<typeof detail<{ group: OncallAlertGroup; alerts: OncallAlert[]; timeline: OncallTimelineEntry[]; members: Record<string, string> }>> | undefined;
        const investigation = el(document, 'section', 'oncall-section oncall-investigation');
        investigation.setAttribute('aria-label', 'Investigation');
        void mountInvestigation(investigation, services).load();
        const draw = () => {
          const group = snapshot.detail?.group as unknown as OncallAlertGroup | undefined, incident = snapshot.detail?.incident as { id: string; number: number; name: string } | undefined, now = Date.now(), report = reporter(body);
          if (snapshot.reverted || snapshot.unconfirmed) report(snapshot.unconfirmed ?? snapshot.reverted!.message);
          const alertsSection = section(document, 'Alerts in this group', quiet(document, 'Reading…')), escalationSection = section(document, 'Escalation', quiet(document, group ? escalation(group, now) : 'Reading…'));
          const timelineSection = section(document, 'Timeline', quiet(document, 'Reading…')), aside: Node[] = [escalationSection];
          if (incident) { const list = el(document, 'ul', 'oncall-list oncall-items'); list.append(itemRow(document, services, related, 'incident', incident.id, { lead: `INC-${incident.number}`, title: incident.name, line: 'Linked incident', tone: 'info' }, report)); aside.push(section(document, 'Incident', list)); }
          aside.push(timelineSection);
          body.replaceChildren(columns(document, [investigation, alertsSection], aside));
          reading ??= detail(services, ACTIONS.alertDetail);
          void reading.then(({ value: read, error }) => {
            if (!read) { failed(alertsSection, error ?? ''); return; }
            const list = el(document, 'ul', 'oncall-list');
            for (const alert of read.alerts) {
              const row = el(document, 'li', 'oncall-alert-row'), top = el(document, 'div', 'oncall-alert-top'), state = el(document, 'b', 'oncall-lead', words(alert.state));
              row.dataset.tone = state.dataset.tone = stateTone(alert.state);
              top.append(state, el(document, 'span', 'oncall-row-title', alert.title));
              if (alert.url && /^https:\/\//.test(alert.url)) top.append(webLink(document, services, `Open in ${sourceName(group ?? read.group)}`, alert.url));
              row.append(top);
              if (alert.description) row.append(el(document, 'p', 'oncall-text', alert.description));
              const labels = Object.entries(alert.labels ?? {});
              if (labels.length) {
                const tags = el(document, 'ul', 'oncall-tags');
                for (const [key, value] of labels) tags.append(el(document, 'li', 'oncall-tag', `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`));
                row.append(tags);
              }
              list.append(row);
            }
            list.className += ' oncall-alerts';
            fill(alertsSection, 'Alerts in this group', read.alerts.length, read.alerts.length ? list : quiet(document, 'No alerts in this group.'));
            fill(escalationSection, 'Escalation', undefined, quiet(document, escalation(read.group, Date.now())));
            const entries = el(document, 'ol', 'oncall-list oncall-timeline');
            for (const entry of [...read.timeline].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)))
              entries.append(moment(document, { time: clock(entry.occurredAt, Date.now()), what: words(entry.kind), who: entry.actorUserId ? person(read.members, entry.actorUserId) : undefined, tone: kindTone(entry.kind) }));
            fill(timelineSection, 'Timeline', undefined, read.timeline.length ? entries : quiet(document, 'Nothing happened yet.'));
          });
        };
        rerender(draw); draw();
      },
    }));
  },
};

export const incidentViews: ResourcePluginViews = {
  identity: resource => JSON.stringify([resource.connectionId, resource.data.incidentId]),
  mountDetail(container, resource, services) {
    const document = container.ownerDocument;
    return withRelated(container, services, (related, rerender) => mountProviderRead(container, services, {
      className: 'oncall-detail oncall-incident', provider: ONCALL_PROVIDER_NAME,
      header(snapshot) {
        const incident = snapshot?.detail?.incident as unknown as OncallIncident | undefined, now = Date.now();
        return incident ? { ...webPageOf(oncallIncident, resource), status: { label: words(incident.status), tone: incident.status === 'RESOLVED' ? 'neutral' : 'blue' },
          meta: [words(incident.severity), incident.lead?.name ? `lead ${incident.lead.name}` : undefined, `declared by ${incident.declaredBy?.name ?? UNNAMED} ${clock(incident.startedAt, now)}`] } : webPageOf(oncallIncident, resource);
      },
      render(body) {
        // ONCALL-GROUP-08: the investigation of the incident's alerts, above everything else, its actions going to the alert that carries it.
        const investigation = el(document, 'section', 'oncall-section oncall-investigation');
        investigation.setAttribute('aria-label', 'Investigation'); investigation.hidden = true;
        void mountInvestigation(investigation, services, true).load();
        let reading: ReturnType<typeof detail<{ detail: OncallIncidentDetail; updates: OncallIncidentUpdate[]; responders: OncallResponder[]; timeline: OncallIncidentTimelineEntry[]; groups: OncallIncidentGroup[]; members: Record<string, string> }>> | undefined;
        const draw = () => {
          const report = reporter(body), updates = section(document, 'Updates', quiet(document, 'Reading…'));
          body.replaceChildren(investigation, updates);
          reading ??= detail(services, ACTIONS.incidentDetail);
          void reading.then(({ value: read, error }) => {
            if (!read) { failed(updates, error ?? ''); return; }
            const now = Date.now(), list = el(document, 'ol', 'oncall-list oncall-timeline');
            for (const update of [...read.updates].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)))
              list.append(moment(document, { time: clock(update.createdAt, now), what: words(update.status), who: person(read.members, update.createdBy?.id, update.createdBy?.name), tone: update.status === 'RESOLVED' ? 'ok' : 'info', message: update.message }));
            const responders = el(document, 'ul', 'oncall-list oncall-people');
            for (const responder of read.responders) {
              const row = el(document, 'li', 'oncall-row oncall-person'), text = el(document, 'span', 'oncall-row-text'), name = person(read.members, responder.user.id, responder.user.name);
              text.append(el(document, 'span', 'oncall-row-title', name), el(document, 'small', 'oncall-row-line', responder.roles.map(words).join(', ') || 'Responder'));
              row.append(avatar(document, name), text); responders.append(row);
            }
            const groups = el(document, 'ul', 'oncall-list oncall-items');
            for (const group of read.groups) { const tone = groupTone(group, now), state = isSnoozed(group, now) ? `Snoozed until ${clock(group.snoozedUntil, now)}` : words(group.state); groups.append(itemRow(document, services, related, 'alert', group.alertGroupId, { lead: group.priority ?? undefined, urgent: tone === 'error' && (group.priority === 'P1' || group.priority === 'P2'), title: group.title, line: state, state, tone }, report)); }
            const updatesPart = section(document, 'Updates'), respondersPart = section(document, 'Responders', read.responders.length ? responders : quiet(document, 'No responders.')), groupsPart = section(document, 'Alert groups');
            fill(updatesPart, 'Updates', undefined, read.updates.length ? list : quiet(document, 'No updates yet.'));
            fill(groupsPart, 'Alert groups', read.groups.length, read.groups.length ? groups : quiet(document, 'No alert groups.'));
            const main: Node[] = [investigation, updatesPart, groupsPart], aside: Node[] = [respondersPart];
            if (read.detail.summary?.trim()) main.unshift(el(document, 'p', 'oncall-intro', read.detail.summary));
            const links: Node[] = [];
            if (read.detail.slackChannel && /^https:\/\//.test(read.detail.slackChannel.url)) {
              links.push(webLink(document, services, `Slack #${read.detail.slackChannel.channelName}`, read.detail.slackChannel.url));
            }
            if (read.detail.statusPageIncident) links.push(quiet(document, `Status page incident: ${read.detail.statusPageIncident.name} · ${words(read.detail.statusPageIncident.status)}${read.detail.statusPageIncident.statusPage ? ` on ${read.detail.statusPageIncident.statusPage.name}` : ''}`));
            if (links.length) aside.push(section(document, 'Elsewhere', ...links));
            body.replaceChildren(columns(document, main, aside));
          });
        };
        rerender(draw); draw();
      },
    }));
  },
};
