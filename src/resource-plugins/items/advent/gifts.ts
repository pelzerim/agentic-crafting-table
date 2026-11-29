/** The Advent gifts in effect, as the window publishes them on its root element (`data-advent-gifts`, ids separated by
 * spaces), for item views that change with a gift (ADVENT-G4). Absent means none. */
export function giftInEffect(document: Document, id: string): boolean {
  return (document.documentElement.dataset.adventGifts ?? '').split(' ').includes(id);
}
/** Calls `changed` whenever the gifts in effect change; returns the unsubscribe. */
export function observeGifts(document: Document, changed: () => void): () => void {
  const Observer = document.defaultView?.MutationObserver;
  if (!Observer) return () => {};
  const observer = new Observer(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-advent-gifts'] });
  return () => observer.disconnect();
}
