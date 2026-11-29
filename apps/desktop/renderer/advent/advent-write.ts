import type { AppSettings, SettingsSnapshot } from '../../../../packages/core/settings.ts';

type SettingsBridge = { settingsRead(): Promise<SettingsSnapshot>; settingsWrite(input: { expectedRevision: number; value: AppSettings }): Promise<SettingsSnapshot> };
/** Writes a change to the calendar's settings through the settings write path, onto the newest revision, and tries once
 * more if another write won in between. */
export async function updateAdvent(bridge: SettingsBridge, change: (advent: AppSettings['advent']) => AppSettings['advent'], attempts = 2): Promise<SettingsSnapshot> {
  const saved = await bridge.settingsRead();
  try { return await bridge.settingsWrite({ expectedRevision: saved.revision, value: { ...saved.value, advent: change(saved.value.advent) } }); }
  catch (error) { if (attempts > 1) return updateAdvent(bridge, change, attempts - 1); throw error; }
}
/** A gift's further choices (`advent.giftOptions[id]`, ADVENT-05) changed by `change`; every other gift's stay as they are. */
export function changeGiftOptions(advent: AppSettings['advent'], id: string, change: (options: Record<string, unknown>) => Record<string, unknown>): AppSettings['advent'] {
  return { ...advent, giftOptions: { ...advent.giftOptions, [id]: change(advent.giftOptions?.[id] ?? {}) as AppSettings['advent']['giftOptions'][string] } };
}
