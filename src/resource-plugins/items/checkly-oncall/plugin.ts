import * as z from 'zod/v4';
import type { PluginDefinitionsModule } from '../../../../packages/plugin-sdk/host.ts';
import { INVESTIGATION_OPERATION, SHOW_OPERATION, oncallAlert, oncallIncident, oncallShift } from './definition.ts';
import { REPORT_TOOL } from './prompt.ts';
import { SKILL_NAME } from './skill.ts';

/** The report's fields as the tool takes them; their limits are checked by the investigation, whose refusal says what to correct. */
const words = z.string().max(2000);
const reportInput = z.object({
  alertNodeId: z.string().min(1).max(200).describe('The alert item ID from your request.'),
  verdict: z.string().max(40).describe('cause-found, flaky or no-cause'),
  confidence: z.string().max(40).describe('high, medium or low'),
  summary: words.describe('Plain text, at most 600 characters: the verdict and why.'),
  evidence: z.array(z.object({ source: words, text: words })).max(20).describe('1 to 8 entries: source (at most 24 characters, such as logs or deploys) and text (one sentence, at most 300).'),
  fix: z.object({ kind: z.string().max(40).optional(), pullRequestUrl: z.string().max(500).optional(), none: words.optional() }).describe(`{ kind: 'code' or 'settings', pullRequestUrl: 'https://github.com/<owner>/<repo>/pull/<number>' } for the draft pull request you opened, or { none: reason } (at most 300 characters).`),
  settings: z.array(z.object({ name: words, now: words, proposed: words, why: words })).max(20).describe('0 to 8 alert settings to change: name, now, proposed, why.'),
  settingsNote: words.optional().describe('Required when settings is empty: why the alert\'s settings fit, at most 300 characters.'),
  skills: z.array(z.string().max(200)).max(40).describe('The names of the skills you used, at most 12.'),
  notExplained: z.array(z.string().max(10)).max(200).optional().describe('For alerts investigated together: the numbers (A1, A2, …) of those your cause does not explain, [] when it explains all. Leave it out for a single alert.'),
}).strict();

const plugin: PluginDefinitionsModule = {
  definitions: [oncallShift, oncallAlert, oncallIncident],
  runtimeOperations: [{ id: SHOW_OPERATION, description: 'Put an alert group or incident from a list in an open view on the map.', agentPolicy: 'humanOnly' },
    { id: INVESTIGATION_OPERATION, description: 'Read, start, repeat, stop or show the agent investigation of an alert. Only the person starts, repeats or stops one; its agent reports with workspace_report_investigation.',
      agentPolicy: { operations: { report: { redirect: `Report an alert investigation with ${REPORT_TOOL}.` }, read: 'allow' }, otherwise: 'humanOnly' } }],
  settings: { typeId: oncallShift.id, label: 'Checkly On-call', description: 'What appears beside an On-call item by itself. A card that was removed, archived or sent to Undermap is not placed again, and changing a setting removes nothing already on the map.',
    connectionHint: 'Connect Checkly in Settings → Connections, then add an On-call item.',
    fields: {
      alertsOnMap: { label: 'Alerts on the map', kind: 'select', options: ['paging', 'all', 'none'], optionLabels: { paging: 'That page me', all: 'Every open alert', none: 'None, list only' }, default: 'paging',
        description: 'An alert pages you while it is open and you are on call. At most 12 alert cards that are not done are placed by themselves; the rest stay in the On-call view.' },
      incidentsOnMap: { label: 'Incidents on the map', kind: 'select', options: ['open', 'none'], optionLabels: { open: 'Open incidents', none: 'None' }, default: 'open' },
      investigate: { label: 'Investigate alerts that page me', kind: 'boolean', default: true,
        description: 'When an alert card first asks you, an agent investigates it off the map and reports its findings on the alert. At most two run at a time per account; each is a paid model run. Turning this off starts nothing new and leaves a running one alone.' },
      investigationAgent: { label: 'Agent', kind: 'select', options: ['claude', 'codex'], optionLabels: { claude: 'Claude', codex: 'Codex' }, default: 'claude' },
      investigationDirectory: { label: 'Working directory', kind: 'text', default: '', placeholder: 'The project\'s working directory',
        description: 'Where the agent starts. Empty: the working directory of the project that holds the alert, else the default working directory.' },
      investigationSkill: { label: 'Skill', kind: 'text', default: SKILL_NAME, description: `When the working directory has a skill of this name, the agent runs it instead of the app's ${SKILL_NAME}.` },
      draftPullRequests: { label: 'May open draft pull requests', kind: 'boolean', default: true,
        description: 'The agent may open one draft pull request from a branch of its own when the fix is small and clear. It is told never to mark it ready, merge or deploy.' },
    },
    validate: values => {
      const directory = typeof values.investigationDirectory === 'string' ? values.investigationDirectory.trim() : '';
      if (directory && !directory.startsWith('/')) throw new Error('Give the working directory as a full path, or leave it empty.');
      const skill = typeof values.investigationSkill === 'string' ? values.investigationSkill.trim() : '';
      if (skill && !/^[A-Za-z0-9][\w.:-]{0,79}$/.test(skill)) throw new Error('A skill name has letters, digits, dots, dashes, colons and underscores only.');
    } },
  mcpTools: [{
    name: REPORT_TOOL,
    description: 'Report the findings of the alert investigation you were started for, once. Pass the alertNodeId from your request. A report outside the shapes is refused with what to correct; send it again corrected. Only the agent the investigation was started for can report it, and not after the person stopped it. Observes only: never acknowledge, snooze, escalate or resolve the alert.',
    inputSchema: reportInput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    requiresAgent: 'Only the agent an investigation was started for can report it.',
    request: ({ alertNodeId, ...report }, binding) => ({ action: INVESTIGATION_OPERATION, nodeId: String(alertNodeId), arguments: { operation: 'report', agentNodeId: binding.agentNodeId ?? '', ...report } }),
  }],
};
export default plugin;
