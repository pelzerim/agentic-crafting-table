import type { AttentionHistoryEntry } from '../../../packages/workspace-service/sqlite-store.ts';

export const ATTENTION_HISTORY_PAGE = 10;
export interface AttentionHistoryPage { entries: AttentionHistoryEntry[]; more: boolean }
export interface AttentionHistoryView extends AttentionHistoryPage { failed: boolean; loads: number }

/** Earlier's loaded entries, newest first. Every load reads from the start, as many entries as are wanted, so the
 * latest answer is one list in one order; an answer to an older request is dropped. */
export class AttentionHistoryPages {
  view: AttentionHistoryView = { entries: [], more: false, failed: false, loads: 0 };
  private request = 0;
  private wanted = ATTENTION_HISTORY_PAGE;
  private readonly fetchPage: (offset: number, limit: number) => Promise<AttentionHistoryPage>;
  private readonly publish: (view: AttentionHistoryView) => void;
  constructor(fetchPage: (offset: number, limit: number) => Promise<AttentionHistoryPage>, publish: (view: AttentionHistoryView) => void) {
    this.fetchPage = fetchPage; this.publish = publish;
  }
  /** The items that need me changed: read again everything wanted so far. */
  reload() { return this.load(); }
  /** The list was scrolled to its end: want one page more than is loaded. */
  next() { if (!this.view.more || this.view.failed) return; this.wanted = this.view.entries.length + ATTENTION_HISTORY_PAGE; return this.load(); }
  retry() { if (this.view.failed) return this.load(); }
  private async load() {
    const token = ++this.request;
    this.set({ failed: false });
    const page = await this.fetchPage(0, this.wanted).catch(() => undefined);
    if (token !== this.request) return;
    this.set(page ? { entries: page.entries, more: page.more, loads: this.view.loads + 1 } : { failed: true });
  }
  private set(change: Partial<AttentionHistoryView>) { this.view = { ...this.view, ...change }; this.publish(this.view); }
}
