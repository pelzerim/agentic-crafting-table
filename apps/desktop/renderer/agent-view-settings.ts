import { useSyncExternalStore } from 'react';
import { agentViewFeatures } from '../../../packages/core/settings.ts';
import type { SettingsSnapshot } from '../../../packages/core/settings.ts';

type Features = ReturnType<typeof agentViewFeatures>;
let current: Features = agentViewFeatures(undefined), revision = -1, started = false;
const listeners = new Set<() => void>();
/** One subscription per window, shared by every agent view: a switch in Settings reaches open views at once. */
function start() {
  if (started || typeof window === 'undefined' || !window.craftingTable) return;
  started = true;
  const receive = (snapshot: SettingsSnapshot) => {
    if (snapshot.revision < revision) return;
    revision = snapshot.revision;
    const next = agentViewFeatures(snapshot.value);
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    for (const listener of listeners) listener();
  };
  window.craftingTable.onSettings(receive);
  void window.craftingTable.settingsRead().then(receive, () => {});
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Settings → Agents → In the agent's view, as they apply now. */
export function useAgentViewFeatures() { start(); return useSyncExternalStore(subscribe, () => current); }
