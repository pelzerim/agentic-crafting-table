/** One searchable place in Settings: a page, a section, a provider or a row (SETTINGS-SEARCH). */
export interface SettingsTarget {
  /** The tree entry that shows it. */
  page: string;
  /** What the result names: the row label, or the page title for a page. */
  label: string;
  /** Where it lives, e.g. “Map › Neighborhood”. */
  where: string;
  /** The row description or page purpose; searched, not shown. */
  text?: string;
  /** Which one of several equal names in one place, such as two agents with the same title; the first has none. */
  repeat?: number;
}

export interface IndexedSetting extends SettingsTarget { element?: HTMLElement }

const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Settings whose label, place or description hold every word of the query, best first:
 * a label that starts with the query, then a label word that does, then a label holding
 * every word, then the rest in Settings order.
 */
export function matchSettings<T extends SettingsTarget>(targets: readonly T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const phrase = words.join(' ');
  const rank = (target: T) => {
    const label = fold(target.label);
    if (label.startsWith(phrase)) return 0;
    if (label.split(/[^\p{L}\p{N}]+/u).some(word => word.startsWith(words[0])) && words.every(word => label.includes(word))) return 1;
    if (words.every(word => label.includes(word))) return 2;
    return 3;
  };
  return targets
    .map((target, order) => ({ target, order, haystack: fold([target.label, target.where, target.text ?? ''].join(' ')) }))
    .filter(entry => words.every(word => entry.haystack.includes(word)))
    .map(entry => ({ ...entry, rank: rank(entry.target) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(entry => entry.target);
}

const text = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** Sections that read live sessions and files, so they mount only while their page is open. */
const MOUNTED_WITH_PAGE: readonly SettingsTarget[] = [
  { page: 'Data & diagnostics', label: 'Sessions', where: 'Data & diagnostics', text: 'Local processes, running agents and terminals. Stop or archive a session.' },
  { page: 'Data & diagnostics', label: 'Terminal recordings', where: 'Data & diagnostics', text: 'Complete history, database size and disk space.' },
  { page: 'Data & diagnostics', label: 'Archived items, to-dos, sessions and recordings', where: 'Data & diagnostics › Archive', text: 'Open archive to restore or permanently delete them.' },
];
const same = (a: SettingsTarget, b: SettingsTarget) => a.page === b.page && a.label === b.label && a.where === b.where && a.repeat === b.repeat;

/** Numbers targets that share page, place and label, so each result finds its own row again. */
export function numberRepeats<T extends SettingsTarget>(targets: readonly T[]): T[] {
  const seen = new Map<string, number>();
  return targets.map(target => {
    const key = JSON.stringify([target.page, target.where, target.label]), repeat = seen.get(key) ?? 0;
    seen.set(key, repeat + 1);
    return repeat ? { ...target, repeat } : target;
  });
}

/** Every page, section, provider and row the Settings dialog holds, in tree order. Hidden pages are in the document too. */
export function indexSettings(root: ParentNode): IndexedSetting[] {
  const found = numberRepeats([...root.querySelectorAll<HTMLElement>('[data-settings-section]')].flatMap((page): IndexedSetting[] => {
    const id = page.dataset.settingsSection!, header = page.querySelector('.settings-page-header');
    const title = text(header?.querySelector('h3')) || id, crumb = text(header?.querySelector('small'));
    const place = crumb ? `${crumb} › ${title}` : title;
    const parts = [...page.querySelectorAll<HTMLElement>('.settings-section, .setting-row, [data-provider]')].flatMap((element): IndexedSetting[] => {
      const add = (label: string, where: string, about?: Element | null) => label ? [{ page: id, label, where, text: text(about), element }] : [];
      if (element.matches('.settings-section')) return add(text(element.querySelector(':scope > legend')), place, element.querySelector(':scope > .settings-section-description'));
      const section = text(element.closest('.settings-section')?.querySelector(':scope > legend')), where = section ? `${place} › ${section}` : place;
      if (element.matches('[data-provider]')) return add(text(element.querySelector('.settings-list-title > strong')), where);
      // The label without its chip (“Immediate”).
      const label = [...element.querySelector('.setting-row-label')?.childNodes ?? []].filter(node => !(node instanceof Element && node.classList.contains('settings-chip'))).map(node => node.textContent ?? '').join('').trim();
      return add(label, where, element.querySelector('.setting-row-description'));
    });
    return [{ page: id, label: title, where: crumb || 'Page', text: text(header?.querySelector('.settings-page-description')), element: page }, ...parts];
  }));
  return [...found, ...MOUNTED_WITH_PAGE.filter(target => !found.some(entry => same(entry, target)))];
}

/** The element of a result once its page is open. */
export const findSetting = (root: ParentNode, target: SettingsTarget) => indexSettings(root).find(entry => same(entry, target))?.element;
