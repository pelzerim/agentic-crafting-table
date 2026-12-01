/** What a key or a pick does to a submenu that can show an entry's entries in its place: the entry to show, `null` to go back
 * to the list, or undefined when it is not this rule's to handle. */
export function inPlaceStep(placed: string | undefined, event: { key?: string; focused?: { id: string; inPlace: boolean }; pick?: { id: string; inPlace: boolean } }): string | null | undefined {
  if (placed) return event.key === 'ArrowLeft' || event.pick?.id === 'menu-back' ? null : undefined;
  if (event.key === 'ArrowRight' && event.focused?.inPlace) return event.focused.id;
  if (event.pick?.inPlace) return event.pick.id;
  return undefined;
}
