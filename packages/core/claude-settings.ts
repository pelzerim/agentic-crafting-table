/** Retain explicit legacy modes while producing exactly one native permission
 * flag. UI and launch use the same interpretation of split/inline arguments. */
export function claudePermissionSettings(settings: { autoMode: boolean; arguments: string[] }) {
  const args: string[] = [];
  let override: string | undefined;
  for (let i = 0; i < settings.arguments.length; i++) {
    const arg = settings.arguments[i];
    if (arg.startsWith('--permission-mode=')) override = arg.slice('--permission-mode='.length);
    else if (arg === '--permission-mode') {
      if (settings.arguments[i + 1] && !settings.arguments[i + 1].startsWith('-')) override = settings.arguments[++i];
    } else args.push(arg);
  }
  return { mode: override || (settings.autoMode ? 'auto' : 'default'), override, arguments: args };
}

/** Claude Code's permission modes, strictest first: plan does nothing, dontAsk refuses what is not allowed already,
 * default asks, acceptEdits takes edits, auto lets a classifier decide, bypassPermissions asks nothing. */
export const PERMISSION_MODES = ['plan', 'dontAsk', 'default', 'acceptEdits', 'auto', 'bypassPermissions'] as const;
export type PermissionMode = typeof PERMISSION_MODES[number];
export const isPermissionMode = (value: unknown): value is PermissionMode => (PERMISSION_MODES as readonly unknown[]).includes(value);
/** The stricter of two modes; an unknown second one changes nothing. */
export function stricterPermissionMode(mode: string, other: string | undefined) {
  if (!isPermissionMode(other)) return mode;
  return isPermissionMode(mode) && PERMISSION_MODES.indexOf(mode) <= PERMISSION_MODES.indexOf(other) ? mode : other;
}
