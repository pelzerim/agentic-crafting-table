import { forwardRef, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { indexSettings, matchSettings } from './settings-search.ts';
import type { SettingsTarget } from './settings-search.ts';

export interface SettingsSearchHandle { focus(): void }

/**
 * The find field above the Settings tree (SETTINGS-SEARCH). While it holds text, its results
 * take the tree's place; arrows and Enter or a click open the setting, and Escape clears it.
 * Only a moving pointer selects: results also appear and scroll under one that rests.
 */
export const SettingsSearch = forwardRef<SettingsSearchHandle, { root: RefObject<HTMLElement | null>; reveal(hit: SettingsTarget): void; children: ReactNode }>(function SettingsSearch({ root, reveal, children }, handle) {
  const input = useRef<HTMLInputElement>(null), list = useId();
  const [query, setQuery] = useState(''), [active, setActive] = useState(0);
  useImperativeHandle(handle, () => ({ focus: () => { input.current?.focus(); input.current?.select(); } }), []);
  const typed = query.trim() !== '';
  const hits = useMemo(() => typed && root.current ? matchSettings(indexSettings(root.current), query) : [], [typed, query, root]);
  const choose = (hit: SettingsTarget | undefined) => { if (!hit) return; reveal(hit); setQuery(''); setActive(0); };
  return <nav className="settings-sidebar" aria-label="Settings navigation">
    <div className="settings-search">
      <input ref={input} type="search" role="combobox" aria-label="Search settings" placeholder="Search settings" spellCheck={false} autoComplete="off"
        aria-expanded={typed} aria-controls={list} aria-autocomplete="list" aria-activedescendant={typed && hits[active] ? `${list}-${active}` : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          // An input method is still composing: its Enter and Escape are not for Settings.
          if (event.nativeEvent.isComposing) { event.stopPropagation(); return; }
          if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); setActive(0); }
          else if (event.key === 'Enter') { event.preventDefault(); choose(hits[active]); }
          else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length) {
            event.preventDefault(); const next = (active + (event.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
            setActive(next); document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: 'nearest' });
          }
        }} />
    </div>
    <div hidden={typed}>{children}</div>
    {typed && (hits.length ? <ul id={list} className="settings-search-results" role="listbox" aria-label="Matching settings">
      {hits.map((hit, index) => <li key={`${hit.page}\n${hit.where}\n${hit.label}\n${index}`} id={`${list}-${index}`} role="option" aria-selected={index === active}
        onPointerDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(hit)}>
        <strong>{hit.label}</strong><span>{hit.where}</span></li>)}
    </ul> : <p id={list} className="settings-search-empty" role="status">No setting matches “{query.trim()}”.</p>)}
  </nav>;
});
