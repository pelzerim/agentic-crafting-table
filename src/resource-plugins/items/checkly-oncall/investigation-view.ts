/** The investigation panel at the top of the alert's view (ONCALL-INV-16). It reads the package's own record once when the
 * view opens and on its refresh, and again after the person's own start, stop or show; it never polls. Every text from
 * the agent is set as plain text. */
import { statusChip } from '../../view-header.ts';
import type { ResourceViewServices } from '../../types.ts';
import type { ResourceIndicator } from '../../indicators.ts';
import { INVESTIGATION_OPERATION } from './definition.ts';
import { clock } from './labels.ts';
import { HISTORY_DAYS, historyWords, runWords } from './investigation.ts';
import type { InvestigationRun } from './investigation.ts';
import { action, el, glyph, rowAction, webLink } from './view-parts.ts';

type ShownRun = InvestigationRun & { agent: string; agentOnTable: boolean };
type TogetherRow = { groupId: string; number?: string; title: string; priority: string | null; resourceId?: string };
export interface InvestigationView {
  run?: ShownRun; findings?: ShownRun; reason?: string; pullRequest?: { kind: string; url: string; resourceId?: string }; available: boolean;
  /** ONCALL-GROUP-08: the alerts its run investigates together. */
  together?: { count: number; incident?: { number: number; name: string }; explained?: number; notExplained: TogetherRow[]; joinedLater: TogetherRow[] };
  /** ONCALL-GROUP-08: another alert carries this one's investigation. */
  carriedBy?: { title: string; resourceId?: string; label: string; tone: ResourceIndicator['tone'] };
}

const minutes = (from?: number, to?: number) => {
  if (from === undefined || to === undefined) return undefined;
  const count = Math.max(1, Math.round((to - from) / 60_000));
  return count < 60 ? `${count} min` : `${Math.floor(count / 60)} h ${count % 60} min`;
};
const when = (at: number | undefined, now: number) => at === undefined ? undefined : clock(new Date(at).toISOString(), now);
const STATE_LINES: Partial<Record<InvestigationRun['state'], string>> = {
  'no-report': 'It gave no report: 45 minutes of work went by, or it sat idle at its prompt. Its session was stopped; its conversation is kept, so open it to see how far it got.',
  interrupted: 'It was cut off when the app quit. Nothing was started again.',
  stopped: 'You stopped it.',
};
function asked(run: ShownRun) {
  const skill = run.told?.skill ?? 'alert-investigation';
  return `Asked to run ${skill}: find what fails and why, judge the alert from its 30 days of history, and ${run.told?.draftPullRequests === false ? 'say what it would change; pull requests are off' : 'open a draft pull request if the fix is small and clear'}. Then report once.`;
}

function head(document: Document, run: ShownRun, now: number) {
  const row = el(document, 'div', 'oncall-investigation-head'), { label, tone } = runWords(run);
  const chip = statusChip(document, { label, tone }); chip.classList.add('oncall-verdict');
  const live = run.state === 'waiting' || run.state === 'running';
  const meta = live
    ? [run.state === 'running' ? run.agent : undefined, run.by === 'alert' ? 'started by the alert' : 'started by you', run.state === 'running' ? `since ${when(run.startedAt, now)}` : `queued ${when(run.queuedAt, now)}`]
    : [run.report ? `${run.report.confidence} confidence` : undefined, run.startedAt !== undefined ? run.agent : undefined, minutes(run.startedAt, run.finishedAt), run.finishedAt !== undefined ? `${run.report ? 'finished' : 'ended'} ${when(run.finishedAt, now)}` : undefined];
  row.append(chip, el(document, 'span', 'oncall-row-line', meta.filter(Boolean).join(' · ')));
  return row;
}
function bars(document: Document, days: readonly number[]) {
  const block = el(document, 'div', 'oncall-history'), chart = el(document, 'div', 'oncall-history-bars'), top = Math.max(1, ...days);
  chart.setAttribute('role', 'img'); chart.setAttribute('aria-label', `Alert groups of this title per day, the last ${HISTORY_DAYS} days: ${historyWords(days)}`);
  days.forEach((count, index) => {
    const bar = el(document, 'span', 'oncall-history-bar'); bar.style.height = `${count ? Math.max(12, Math.round(count / top * 100)) : 0}%`;
    if (index === days.length - 1) bar.dataset.today = '';
    bar.title = String(count); chart.append(bar);
  });
  const caption = el(document, 'div', 'oncall-history-caption');
  caption.append(el(document, 'span', '', `${HISTORY_DAYS} days ago`), el(document, 'span', '', historyWords(days)), el(document, 'span', '', 'today'));
  block.append(chart, caption);
  return block;
}
const part = (document: Document, title: string, ...children: Node[]) => { const block = el(document, 'div', 'oncall-investigation-part'); block.append(el(document, 'h3', 'oncall-subheading', title), ...children); return block; };

function findings(document: Document, services: ResourceViewServices, run: ShownRun, view: InvestigationView) {
  const report = run.report!, parts: Node[] = [el(document, 'p', 'oncall-text oncall-summary', report.summary)];
  const evidence = el(document, 'dl', 'oncall-evidence');
  for (const entry of report.evidence) evidence.append(el(document, 'dt', '', entry.source), el(document, 'dd', '', entry.text));
  parts.push(part(document, 'Evidence', evidence));
  const fix = el(document, 'div', 'oncall-fix');
  if ('none' in report.fix) fix.append(el(document, 'p', 'oncall-text', report.fix.none));
  else {
    const url = report.fix.pullRequestUrl, [, owner, repo, number] = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/.exec(url) ?? [];
    const row = el(document, 'div', 'oncall-fix-row'), text = el(document, 'span', 'oncall-row-text');
    text.append(el(document, 'b', 'oncall-lead', report.fix.kind === 'settings' ? 'Settings PR' : 'Fix PR'), webLink(document, services, `${owner}/${repo}#${number}`, url), el(document, 'small', 'oncall-row-line', 'Opened by the agent as a draft. It merges and deploys nothing.'));
    row.append(glyph(document, 'pr'), text);
    const card = view.pullRequest?.url === url ? view.pullRequest.resourceId : undefined;
    if (card) { const open = action(document, 'oncall-fix-open', 'Open'); open.setAttribute('aria-label', `Open the pull request ${owner}/${repo}#${number}`); open.onclick = () => services.openResource(card); row.append(open); }
    fix.append(row);
  }
  parts.push(part(document, 'Fix', fix));
  const pair = el(document, 'div', 'oncall-pair');
  if (report.settings.length) {
    const table = el(document, 'table', 'oncall-settings'), header = el(document, 'tr');
    for (const name of ['Setting', 'Now', 'Proposed', 'Why']) header.append(el(document, 'th', '', name));
    table.append(header);
    for (const entry of report.settings) { const row = el(document, 'tr'); for (const value of [entry.name, entry.now, entry.proposed, entry.why]) row.append(el(document, 'td', '', value)); table.append(row); }
    pair.append(part(document, 'Alert settings', table));
  } else pair.append(part(document, 'Alert settings', el(document, 'p', 'oncall-text', report.settingsNote ?? '')));
  if (run.history) pair.append(part(document, 'This alert, last 30 days', bars(document, run.history)));
  parts.push(pair);
  const how = el(document, 'div', 'oncall-how');
  if (report.skills.length) { const tags = el(document, 'ul', 'oncall-tags'); for (const name of report.skills) tags.append(el(document, 'li', 'oncall-tag', name)); how.append(tags); }
  how.append(el(document, 'p', 'oncall-quiet', `It could not acknowledge, snooze, escalate or resolve anything: the app refuses those to agents.${report.verdict === 'flaky' ? ' A flaky verdict does not quiet the alert.' : ''} What else it may do was told, not enforced: the app does not watch an agent's shell.`));
  parts.push(part(document, 'How it worked', how));
  return parts;
}

/** An alert of a set: its card opens, or "Show on map" places it. */
function togetherRow(document: Document, services: ResourceViewServices, row: TogetherRow, report: (message: string) => void) {
  const item = el(document, 'li', 'oncall-row oncall-item-row'), text = el(document, 'span', 'oncall-row-text');
  if (row.number || row.priority) item.append(el(document, 'b', 'oncall-lead', [row.number, row.priority].filter(Boolean).join(' · ')));
  text.append(el(document, 'span', 'oncall-row-title', row.title));
  item.append(text, rowAction(document, services, { kind: 'alert', id: row.groupId, card: row.resourceId, title: row.title }, report));
  return item;
}
function togetherParts(document: Document, services: ResourceViewServices, together: NonNullable<InvestigationView['together']>, report: (message: string) => void) {
  const parts: Node[] = [];
  if (together.explained !== undefined) {
    const list = el(document, 'ul', 'oncall-list oncall-items');
    for (const row of together.notExplained) list.append(togetherRow(document, services, row, report));
    parts.push(part(document, `Explains ${together.explained} of ${together.count}`, ...(together.notExplained.length ? [el(document, 'p', 'oncall-quiet', 'Not explained by it:'), list] : [el(document, 'p', 'oncall-quiet', 'It explains all of them.')])));
  }
  if (together.joinedLater.length) {
    const list = el(document, 'ul', 'oncall-list oncall-items');
    for (const row of together.joinedLater) list.append(togetherRow(document, services, row, report));
    parts.push(part(document, 'Joined later, not looked at', list));
  }
  return parts;
}

/** The panel; `reload` reads it again after the person's own action. `quietWhenNone`: an incident's view shows it only while
 * an alert of the incident carries an investigation. */
export function mountInvestigation(section: HTMLElement, services: ResourceViewServices, quietWhenNone = false) {
  const document = section.ownerDocument;
  const draw = (view: InvestigationView | undefined, error?: string) => {
    const now = Date.now(), top = el(document, 'div', 'oncall-panel-top'), parts: Node[] = [top], actions = el(document, 'div', 'oncall-investigation-actions');
    top.append(el(document, 'h2', 'oncall-heading', 'Investigation')); delete section.dataset.state;
    const notice = el(document, 'p', 'oncall-notice'); notice.setAttribute('role', 'status'); notice.hidden = true;
    const act = (label: string, operation: string, primary = false) => {
      const button = action(document, 'oncall-panel-action', label); if (primary) button.dataset.variant = 'primary';
      button.onclick = () => {
        button.disabled = true;
        void services.runAction(INVESTIGATION_OPERATION, { operation }).then(result => {
          if (operation === 'show') { const id = (result as { agentNodeId?: unknown } | undefined)?.agentNodeId; if (typeof id === 'string') services.showOnMap?.(id); }
          return load();
        }, failure => { notice.textContent = (failure as Error).message; notice.hidden = false; button.disabled = false; });
      };
      actions.append(button);
    };
    if (!view) { section.hidden = quietWhenNone && Boolean(error); parts.push(el(document, 'p', error ? 'oncall-failed' : 'oncall-quiet', error ?? 'Reading…')); section.replaceChildren(...parts); return; }
    section.hidden = false;
    if (view.run) section.dataset.state = view.run.state;
    const report = (message: string) => { notice.textContent = message; notice.hidden = false; };
    const run = view.run, shown = run?.report ? run : view.findings;
    if (view.together) parts.push(el(document, 'p', 'oncall-text oncall-together', `Investigated together: ${view.together.count} alerts${view.together.incident ? ` · INC-${view.together.incident.number} ${view.together.incident.name}` : ''}`));
    if (view.carriedBy) {
      const row = el(document, 'div', 'oncall-investigation-head'), chip = statusChip(document, { label: view.carriedBy.label, tone: view.carriedBy.tone }); chip.classList.add('oncall-verdict');
      row.append(chip, el(document, 'span', 'oncall-row-line', `Investigated together with other alerts, from ${view.carriedBy.title}`));
      top.append(row);
      if (view.carriedBy.resourceId) { const resourceId = view.carriedBy.resourceId, open = action(document, 'oncall-panel-action', 'Open that alert'); open.onclick = () => services.openResource(resourceId); actions.append(open); }
      if (view.available) act('Investigate with an agent', 'start');
    } else if (!run) {
      parts.push(el(document, 'p', 'oncall-quiet', view.reason ?? ''));
      if (view.available) act('Investigate with an agent', 'start', true);
    } else {
      top.append(head(document, run, now));
      const live = run.state === 'waiting' || run.state === 'running';
      if (live) parts.push(el(document, 'p', 'oncall-text', asked(run)));
      if (run.state === 'running' && run.waitingSince) parts.push(el(document, 'p', 'oncall-text oncall-waiting', 'The agent waits for your answer to a question or a permission. Show the agent to answer it.'));
      else if (run.state === 'failed') parts.push(el(document, 'p', 'oncall-failed', `It could not start: ${run.error ?? 'no reason was given.'}`));
      else if (run.state === 'skipped') parts.push(el(document, 'p', 'oncall-quiet', run.reason ?? ''));
      else if (STATE_LINES[run.state]) parts.push(el(document, 'p', 'oncall-quiet', STATE_LINES[run.state]!));
      if (run.agentNodeId && !run.agentOnTable && run.state !== 'failed') parts.push(el(document, 'p', 'oncall-quiet', 'The agent\'s conversation is gone: it was removed after the run ended. The findings stay.'));
      if (run.agentOnTable) act('Show the agent', 'show');
      if (live) act('Stop', 'stop'); else if (view.available) act(run.state === 'skipped' && !view.findings ? 'Investigate with an agent' : 'Investigate again', 'start', run.state === 'skipped');
    }
    top.append(actions); parts.push(notice);
    const together = view.together ? togetherParts(document, services, view.together, report) : [];
    if (shown?.report) {
      if (shown !== run) { parts.push(el(document, 'h3', 'oncall-subheading', 'Earlier findings'), head(document, shown, now)); }
      const [summary, ...rest] = findings(document, services, shown, view);
      parts.push(summary, ...together, ...rest);
    } else parts.push(...together);
    section.replaceChildren(...parts);
  };
  const load = () => services.runAction(INVESTIGATION_OPERATION, { operation: 'read' }).then(value => draw(value as unknown as InvestigationView), (failure: Error) => draw(undefined, failure.message));
  draw(undefined);
  return { load };
}
