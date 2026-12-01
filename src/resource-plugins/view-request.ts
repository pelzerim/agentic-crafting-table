import type { ResourceViewServices } from './types.ts';

/** Follows what the map asks of this item's view through its view state (`request`): while the view is active a request opens at once,
 * otherwise when the view next becomes active. Opening clears the request, so each opens once. */
export function followViewRequest(services: Pick<ResourceViewServices, 'viewState' | 'saveViewState' | 'observeViewState'>, request: string, open: () => void) {
  let stop: (() => void) | undefined;
  const take = (state: Readonly<Record<string, string | number | boolean>> | undefined) => {
    if (state?.request !== request) return;
    services.saveViewState?.({ request: null });
    open();
  };
  return {
    setActive(active: boolean) {
      stop?.(); stop = undefined;
      if (!active) return;
      take(services.viewState?.());
      stop = services.observeViewState?.(take);
    },
    dispose() { stop?.(); stop = undefined; },
  };
}
