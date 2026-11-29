import type { ResourcePluginConnector } from '../../types.ts';

/** Local items: nothing is fetched, nothing runs; the context says what the item is. */
export const adventConnector = (label: string): ResourcePluginConnector => ({
  async load(resource) {
    return { title: resource.title, activity: 'idle', attention: 'none', connection: 'connected', label, observedAt: new Date().toISOString() };
  },
  async getContext(resource) {
    return { resourceId: resource.id, title: resource.title, content: `${resource.title} (${label.toLowerCase()} from the Advent calendar)` };
  },
});
