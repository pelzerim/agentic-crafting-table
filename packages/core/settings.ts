import { itemMapSizesSchema } from './item-map-sizes.ts';
import { REVIEW_AGENT_IDS } from '../../src/pull-requests/review-agents.ts';
import * as z from 'zod/v4';
import { itemViewsSchema } from './item-views.ts';
import { LARGE_ITEM_WIDTH } from '../../src/graph/footprints.ts';
import { MAP_COLLISIONS } from '../../src/graph/spatial.ts';
import { providerConnectionsSchema } from './connections.ts';
import { DEFAULT_QUICK_ITEMS, MAX_QUICK_ITEMS } from './item-picker.ts';
import { DEFAULT_LOG_POLICY, logPolicySchema } from './log-policy.ts';
import { DEFAULT_NEIGHBORHOOD_APPEARANCE, NEIGHBORHOOD_STYLES, NEIGHBORHOOD_TEXTURES } from '../../src/graph/neighborhood-fill.ts';
import { HEX_COLOR_PATTERN, RECENT_COLORS_MAX } from '../../src/graph/colors.ts';
import { DASHBOARD_SECTION_KEYS, DASHBOARD_ZOOM_RANGE, DEFAULT_DASHBOARD_SECTIONS, DEFAULT_MAP_DASHBOARDS } from '../../src/graph/project-dashboard.ts';

export const neighborhoodAppearanceSchema = z.object({
  pixelSize: z.number().int().min(8).max(96).default(DEFAULT_NEIGHBORHOOD_APPEARANCE.pixelSize),
  fade: z.number().finite().min(0).max(480).default(DEFAULT_NEIGHBORHOOD_APPEARANCE.fade),
  scatter: z.number().finite().min(0).max(100).default(DEFAULT_NEIGHBORHOOD_APPEARANCE.scatter),
  /** Biome ground and growth for preset colours (BIOME-01), or one plain colour. Settings saved before biomes read the defaults. */
  style: z.enum(NEIGHBORHOOD_STYLES).default(DEFAULT_NEIGHBORHOOD_APPEARANCE.style),
  texture: z.enum(NEIGHBORHOOD_TEXTURES).default(DEFAULT_NEIGHBORHOOD_APPEARANCE.texture),
  brightness: z.number().int().min(10).max(100).default(DEFAULT_NEIGHBORHOOD_APPEARANCE.brightness),
}).default(() => ({ ...DEFAULT_NEIGHBORHOOD_APPEARANCE }));

// Native identity, transport and synchronization flags remain owned by the host.
const managed = new Set(['--model', '--worktree', '--resume', '--continue', '--session-id', '--fork-session', '--mcp-config', '--strict-mcp-config', '--plugin-dir', '--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file', '--system-prompt-snapshot', '--settings', '--setting-sources', '--bare', '--print', '--output-format', '--input-format', '--remote-control', '--rc', '--no-remote-control', '--no-session-persistence', '--help', '--version']);
const configurable: Record<string, 'value' | 'optional' | 'switch'> = {
  '--effort': 'value', '--verbose': 'switch', '--debug': 'optional', '--add-dir': 'value',
  '--allowedTools': 'value', '--allowed-tools': 'value', '--disallowedTools': 'value',
  '--disallowed-tools': 'value', '--tools': 'value', '--permission-mode': 'value',
};
export const agentArgumentsSchema = z.array(z.string().min(1).max(4096).refine(value => !/[\0\r\n]/.test(value), 'Arguments cannot contain line breaks')).max(64).superRefine((args, context) => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i], flag = arg.split('=')[0], mode = configurable[flag], inline = arg.includes('=');
    const fail = (message: string) => context.addIssue({ code: 'custom', path: [i], message });
    if (managed.has(flag)) { fail(`${flag} is managed by the app`); continue; }
    if (!mode) { fail(`Unsupported launch flag ${flag}. Use effort, verbose, debug, add-dir, tools, allowedTools, disallowedTools or permission-mode.`); continue; }
    if (mode === 'switch') { if (inline) fail(`${flag} takes no value`); continue; }
    if (inline) { if (!arg.slice(flag.length + 1)) fail(`${flag} needs a value`); continue; }
    if (args[i + 1] && !args[i + 1].startsWith('-')) i++;
    else if (mode === 'value') fail(`${flag} needs a value on the next line`);
  }
});
export const pullRequestConversationSchema = z.object({
  comments: z.boolean().default(true), threads: z.boolean().default(true),
  reviewBodies: z.boolean().default(true), bots: z.boolean().default(false),
  activity: z.boolean().default(false),
}).default({ comments: true, threads: true, reviewBodies: true, bots: false, activity: false });
export const notificationSettingsSchema = z.object({
  mode: z.enum(['off', 'background', 'always']).default('background'),
  needsMe: z.boolean().default(true), announcements: z.boolean().default(true),
  sound: z.boolean().default(true), dockBadge: z.boolean().default(true),
  /** Finished work (finished turns, approvals) is listed in Needs me but stays out of its number,
   * the Dock badge and macOS banners unless this is on. */
  countFinished: z.boolean().default(false),
  /** Item type ids whose Needs me entry is marked seen when a person opens the item.
   * Ids of types that are not installed are kept and match nothing. */
  seenOnOpen: z.array(z.string().min(1).max(200)).max(500).default([]),
  /** Reminders notify regardless of `mode`; `app` shows only the in-app notice. */
  reminders: z.enum(['sound', 'silent', 'app']).default('sound'),
  /** Off: a session startup recovery resumed raises no banner until it next starts a turn; Needs me still lists it. */
  startupResumes: z.boolean().default(true),
  /** On: an agent's urgent Needs me request that asks for a sound plays it, whatever `sound` says (NEEDS-ME-AGENT-REQUEST). */
  agentRequestSound: z.boolean().default(false),
}).default({ mode: 'background', needsMe: true, announcements: true, sound: true, dockBadge: true, countFinished: false, seenOnOpen: [], reminders: 'sound', startupResumes: true, agentRequestSound: false });
/** How an item came to be opened: by a person's gesture, or by the app on its own. */
export interface OpenContext { origin: 'user' | 'program'; windowFocused: boolean; documentVisible: boolean }
/** Whether opening an item of this type marks its Needs me entry seen. */
export function seenOnOpen(type: string | undefined, settings: { seenOnOpen: readonly string[] }, context: OpenContext) {
  return type !== undefined && context.origin === 'user' && context.windowFocused && context.documentVisible && settings.seenOnOpen.includes(type);
}
export const DEFAULT_BELOW_ANIMATION = { enabled: true, durationMs: 260 } as const;
/** Sending items below the map and travelling between layers. */
export const belowAnimationSchema = z.object({
  enabled: z.boolean().default(true), durationMs: z.number().int().min(80).max(1500).default(260),
}).default({ ...DEFAULT_BELOW_ANIMATION });
/** How the Undermap is laid out (MAP-18). `mirror` computes every position below from the map; `classic` shows
 * the positions stored when items were sent, which are still written in both modes. */
export const UNDERMAP_LAYOUTS = ['mirror', 'classic'] as const;
export const undermapLayoutSchema = z.enum(UNDERMAP_LAYOUTS).default('mirror');
/** The animal of a card's Working mark (VIS-03), whether a raccoon's helpers are kits or as big as it, and whether a box's
 * waits show on the card's edge and in its agent's view (BOX-MAP-08). `boxWaits` is saved only once it is switched off, so
 * settings saved before it existed keep the default the app presets compare against. */
export const WORKING_ANIMALS = ['sheep', 'raccoon'] as const;
export const WORKING_HELPERS = ['kits', 'same'] as const;
export const workingMarkSchema = z.object({
  animal: z.enum(WORKING_ANIMALS).default('sheep'), helpers: z.enum(WORKING_HELPERS).default('kits'), boxWaits: z.boolean().optional(),
}).default({ animal: 'sheep', helpers: 'kits' });
export type WorkingMarkSettings = z.infer<typeof workingMarkSchema>;
export const boxWaitsShown = (workingMark: WorkingMarkSettings | undefined) => workingMark?.boxWaits !== false;
/** App settings a plugin package may preset, as the target package `app`: appearance only, never behaviour, connections or paths. */
export const APP_PRESET_TARGET = 'app';
export const APP_PRESET_SETTINGS: Record<string, z.ZodType> = { workingMark: workingMarkSchema };
/** Throws when a preset for the app sets a setting outside APP_PRESET_SETTINGS or a value its schema refuses. */
export function checkAppSettingsPreset(preset: { id: string; values: Record<string, unknown> }) {
  const refused = Object.keys(preset.values).filter(key => !(key in APP_PRESET_SETTINGS));
  if (refused.length) throw new Error(`Preset ${preset.id} sets app settings it may not: ${refused.join(', ')}`);
  for (const [key, value] of Object.entries(preset.values)) if (!APP_PRESET_SETTINGS[key].safeParse(value).success) throw new Error(`Preset ${preset.id} sets an invalid ${key}`);
}
/** Project dashboards replace a neighbourhood's items below this zoom (MAP-23). */
export const mapDashboardsSchema = z.object({
  enabled: z.boolean().default(DEFAULT_MAP_DASHBOARDS.enabled),
  belowZoom: z.number().finite().min(DASHBOARD_ZOOM_RANGE.min).max(DASHBOARD_ZOOM_RANGE.max).default(DEFAULT_MAP_DASHBOARDS.belowZoom),
  placement: z.enum(['center', 'top']).default(DEFAULT_MAP_DASHBOARDS.placement),
  /** Settings saved before sections existed read the defaults, so PR and ticket lines turn off. */
  sections: z.object(Object.fromEntries(DASHBOARD_SECTION_KEYS.map(key => [key, z.boolean().default(DEFAULT_DASHBOARD_SECTIONS[key])])) as Record<typeof DASHBOARD_SECTION_KEYS[number], z.ZodDefault<z.ZodBoolean>>)
    .default(() => ({ ...DEFAULT_DASHBOARD_SECTIONS })),
}).default(() => ({ ...DEFAULT_MAP_DASHBOARDS, sections: { ...DEFAULT_DASHBOARD_SECTIONS } }));
export const MAP_CORNERS = ['projects', 'atlas'] as const;
export type MapCorner = typeof MAP_CORNERS[number];
/** How the app is coloured: following macOS, or always light or dark. */
export const APPEARANCES = ['system', 'light', 'dark'] as const;
export type Appearance = typeof APPEARANCES[number];
export const TERMINAL_SCROLLBACK_CHOICES = [2000, 5000, 10000, 25000] as const;
export const DEFAULT_TERMINAL_SCROLLBACK = 5000;
/** Terminal views. Screen reader support also turns on while macOS reports assistive technology. */
export const RIGHT_CLICK_CLOSES = ['anywhere', 'outside'] as const;
export const terminalSettingsSchema = z.object({
  screenReader: z.boolean().default(false),
  /** Lines of history each terminal view keeps; the full recording is unaffected. */
  scrollback: z.union(TERMINAL_SCROLLBACK_CHOICES.map(lines => z.literal(lines))).default(DEFAULT_TERMINAL_SCROLLBACK),
  /** What a right click closes in an open agent or terminal view: `anywhere`, or `outside` the view only. */
  rightClickCloses: z.enum(RIGHT_CLICK_CLOSES).default('anywhere'),
}).default({ screenReader: false, scrollback: DEFAULT_TERMINAL_SCROLLBACK, rightClickCloses: 'anywhere' });
/** Settings of item packages, keyed by package id; each package declares and validates its own fields. */
export const pluginSettingsSchema = z.record(z.string().max(100).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/), z.record(z.string().max(100), z.json())).default({});
const menuLists = (max: number) => z.record(z.string().min(1).max(200), z.array(z.string().min(1).max(200)).max(max)).default({});
/** Each item type's context menu as the user arranged it, by item type id (MAP-27). `layout` lists entry ids and
 * `---` separators in order; `hidden` lists the entry ids the menu leaves out. `order` is the shape saved before
 * separators could be placed (entry ids only); it is still read and is replaced by a layout when that type's menu is
 * next changed. An absent type uses the default menu; ids the menu does not have are kept and ignored. */
export const menuSettingsSchema = z.object({ order: menuLists(200), layout: menuLists(400), hidden: menuLists(200) }).default({ order: {}, layout: {}, hidden: {} });
const adventGiftIds = z.array(z.string().min(1).max(100)).max(100);
/** The Advent calendar (ADVENT-05): on by default, because the person asked for it to appear by itself; the doors opened in
 * each season, keyed by the year of its December; and the gifts switched off. Ids this build does not know are kept. */
export const adventSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  opened: z.record(z.string().regex(/^\d{4}$/), adventGiftIds).default({}),
  switchedOff: adventGiftIds.default([]),
  /** Further choices a gift keeps for itself, by gift id, such as whether the tree's lights twinkle. */
  giftOptions: z.record(z.string().min(1).max(100), z.record(z.string().min(1).max(100), z.json())).default({}),
}).default({ enabled: true, opened: {}, switchedOff: [], giftOptions: {} });
/** Agent CLIs the start form offers (AGENT-01b). Claude and Codex are on by default; the others are off until turned on in Settings. */
export const AGENT_PROVIDER_IDS = ['claude', 'codex', 'opencode', 'pi', 'gemini', 'grok'] as const;
export type AgentProviderId = typeof AGENT_PROVIDER_IDS[number];
export const DEFAULT_AGENT_PROVIDERS: Readonly<Record<AgentProviderId, boolean>> = { claude: true, codex: true, opencode: false, pi: false, gemini: false, grok: false };
export const agentProvidersSchema = z.object({
  claude: z.boolean().default(true), codex: z.boolean().default(true), opencode: z.boolean().default(false),
  pi: z.boolean().default(false), gemini: z.boolean().default(false), grok: z.boolean().default(false),
}).default(() => ({ ...DEFAULT_AGENT_PROVIDERS }));
/** The enabled providers in start-form order. */
export function enabledAgentProviders(settings: Pick<AppSettings, 'agentProviders'>): AgentProviderId[] { return AGENT_PROVIDER_IDS.filter(id => settings.agentProviders[id]); }
export const settingsSchema = z.object({
  notifications: notificationSettingsSchema,
  connections: providerConnectionsSchema,
  itemViews: itemViewsSchema,
  pullRequestConversation: pullRequestConversationSchema,
  plugins: pluginSettingsSchema,
  itemMapSizes: itemMapSizesSchema,
  menus: menuSettingsSchema,
  /** Light or dark colours; System follows macOS and switches with it. */
  appearance: z.enum(APPEARANCES).default('system'),
  keepAwake: z.boolean().default(false),
  /** Holds off idle system sleep while any board item is working. */
  keepAwakeWhileWorking: z.boolean().default(false),
  warnBeforeClosing: z.boolean().default(false),
  diagnostics: logPolicySchema.default(() => ({ ...DEFAULT_LOG_POLICY })),
  neighborhoodPadding: z.number().finite().nonnegative().default(LARGE_ITEM_WIDTH),
  neighborhoodAppearance: neighborhoodAppearanceSchema,
  belowAnimation: belowAnimationSchema,
  undermapLayout: undermapLayoutSchema,
  terminal: terminalSettingsSchema,
  mapDashboards: mapDashboardsSchema,
  /** What the bottom-right corner shows (MAP-22): the project column or the Atlas minimap. */
  mapCorner: z.enum(MAP_CORNERS).default('projects'),
  /** Plots in neighbourhoods (MAP-24). */
  mapPlots: z.boolean().default(true),
  /** Draw a link a path of other links of its kind already joins only while revealed (LINK-06). */
  hideImpliedLinks: z.boolean().default(true),
  workingMark: workingMarkSchema,
  doubleClickOpensWeb: z.boolean().default(false),
  /** Item centres land on an invisible 48 px grid when moved or placed (MAP-30). */
  snapToGrid: z.boolean().default(false),
  /** A right click on the empty map opens the radial menu, holding that menu's entries, instead of the context menu (MAP-31). */
  groundRightClickRing: z.boolean().default(false),
  offscreenAttention: z.boolean().default(false),
  reviewOpenCounts: z.boolean().default(false),
  sessionCracks: z.boolean().default(false),
  /** The queue mark and count on an agent's card while it has queued messages (QUEUE-13); off by default. */
  agentMessagesOnCards: z.boolean().default(false),
  /** What an agent's view offers (Settings → Agents → In the agent's view): the message queue (QUEUE-02), moving a subagent
   * to the map (AGENT-HANDOFF-01) and agents doing that themselves. Each is saved only once switched off; absent is on. */
  agentView: z.object({ messageQueue: z.boolean().optional(), subagents: z.boolean().optional(), agentsMoveSubagents: z.boolean().optional() }).strict().optional(),
  /** Three clouds at an agent that runs on a box (BOX-MAP-06); on by default, the person asked for this look. */
  boxClouds: z.boolean().default(true),
  /** GitHub labels as chips on pull request cards on the map; the open view always lists them. */
  pullRequestCardLabels: z.boolean().default(false),
  /** Agents may run, through MCP, the operations and item actions declared `actsForPerson`: merging, approving a
   * deployment, starting an auto deploy and the like. Off refuses them and names this setting. */
  agentsActForPerson: z.boolean().default(true),
  /** A moved item pushes the items in its way aside, or stops at them (MAP-13). */
  mapCollisions: z.enum(MAP_COLLISIONS).default('shove'),
  /** Item menus end in Delete…, which removes the item for good after a confirmation. */
  itemDelete: z.boolean().default(false),
  /** Pull requests that land on the map while this is on get one direct review from each chosen agent. */
  autoReview: z.object({
    enabled: z.boolean().default(false),
    agents: z.array(z.enum(REVIEW_AGENT_IDS)).max(REVIEW_AGENT_IDS.length).refine(agents => new Set(agents).size === agents.length, 'Each review agent once').default(['claude']),
    /** Reviews started automatically (these, and reports a review workflow posts on its own) raise no Needs me entry; they go to Earlier. */
    outOfNeedsMe: z.boolean().default(false),
  }).default({ enabled: false, agents: ['claude'], outOfNeedsMe: false }),
  /** Absolute folder used for new launches when their project has none; empty means unset. */
  defaultWorkingDirectory: z.string().max(4096).default(''),
  quickItemTypes: z.array(z.string().min(1).max(200)).max(MAX_QUICK_ITEMS).refine(ids => new Set(ids).size === ids.length, 'Choose each type only once').default(DEFAULT_QUICK_ITEMS),
  agentProviders: agentProvidersSchema,
  agentThinking: z.enum(['collapsed', 'expanded']).default('collapsed'),
  claude: z.object({ remoteControl: z.boolean().default(true), autoMode: z.boolean().default(true), arguments: agentArgumentsSchema.default([]) }).default({ remoteControl: true, autoMode: true, arguments: [] }),
  summaries: z.object({
    enabled: z.boolean().default(false), model: z.string().trim().min(1).max(100).default('haiku'),
    intervalSeconds: z.number().int().min(30).max(600).default(60),
    requestsPerHour: z.number().int().min(1).max(120).default(12),
    requestsPerDay: z.number().int().min(1).max(1000).default(500),
    agentTitles: z.boolean().default(true),
    /** Plot names from the title helper (MAP-24); off means local names only. */
    plotNames: z.boolean().default(true),
    /** One title for a newly attached Slack message or thread; never regenerated. */
    attachTitles: z.boolean().default(true),
    /** Daily digests of agent conversations and PRs, and the standup report written from them (STANDUP-01). */
    standupDigests: z.boolean().default(true),
    standupRequestsPerReport: z.number().int().min(1).max(500).default(150),
    /** One or two sentences per project for the project column (MAP-22); off means the counts line. */
    projectSummaries: z.boolean().default(true),
  }).default({ enabled: false, model: 'haiku', intervalSeconds: 60, requestsPerHour: 12, requestsPerDay: 500, agentTitles: true, plotNames: true, attachTitles: true, standupDigests: true, standupRequestsPerReport: 150, projectSummaries: true }),
  /** Your colours: the custom colours a person chose last in any colour picker, newest first. */
  recentColors: z.array(z.string().regex(HEX_COLOR_PATTERN)).max(64)
    .transform(colors => [...new Set(colors.map(color => color.toLowerCase()))].slice(0, RECENT_COLORS_MAX)).default([]),
  advent: adventSettingsSchema,
  /** A daily look at the app's and installed packs' release tags (UPDATE-01). Nothing is downloaded or installed by it.
   * backupDirectory: where Update and restart saves its backup first; empty is the folder beside the app data. */
  updates: z.object({ check: z.boolean().default(true), backupDirectory: z.string().max(4096).default('') }).default({ check: true, backupDirectory: '' }),
});
export const settingsWriteSchema = z.object({ expectedRevision: z.number().int().nonnegative(), value: settingsSchema });
export type AppSettings = z.infer<typeof settingsSchema>;
export interface SettingsSnapshot { revision: number; value: AppSettings }

/** The agent view's features as they apply: each on unless switched off; agents move no subagents while that is off. */
export function agentViewFeatures(settings: Pick<AppSettings, 'agentView'> | undefined) {
  const view = settings?.agentView, subagents = view?.subagents !== false;
  return { messageQueue: view?.messageQueue !== false, subagents, agentsMoveSubagents: subagents && view?.agentsMoveSubagents !== false };
}
