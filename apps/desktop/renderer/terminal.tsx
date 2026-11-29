import type { NativeTerminalOptions } from '../../../src/resource-plugins/types.ts';
import { droppedPaths, pastedImage, pastedPath } from './terminal-input.ts';
import { TuiDrag, dragIsEditable, dragText, lineDeletion } from './terminal-selection.ts';
import { terminalKey } from './terminal-keys.ts';
import { bindTerminalLinks } from './terminal-links.ts';
import type { TerminalLink } from './terminal-links.ts';
import { TerminalLinkMenu } from './terminal-link-menu.tsx';
import { TerminalFind } from './terminal-find.tsx';
import type { TerminalFindRequest } from './terminal-find.tsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import '@xterm/xterm/css/xterm.css';
import { observeTerminalPerformance, performanceMetrics } from './performance.ts';
import { bindTerminalWheel } from './terminal-wheel.ts';
import { bindTerminalIdentity } from './terminal-identity.ts';
import { createTerminalRenderer } from './terminal-renderer.ts';
import { useTerminalPreferences } from './terminal-preferences.ts';
import { useColorScheme } from './color-scheme.ts';
import { TERMINAL_CONTRAST, TERMINAL_THEMES } from './terminal-theme.ts';

const WRITE_SLICE = 32 * 1024;

export interface TerminalChannel {
  id: string;
  history: string;
  onOutput(listener: (data: string) => void | Promise<void>): () => void;
  onReset?(listener: (data: string) => void | Promise<void>): () => void;
  write(data: string, encoding?: 'binary'): void;
  resize(cols: number, rows: number): void;
}

/** A view only: unmounting never stops the underlying session. */
export function TerminalSurface({ channel, active, readOnly = false, nativeShiftEnter = false, nativePaste = false, selectionCut }: { channel: TerminalChannel; active: boolean; readOnly?: boolean; nativeShiftEnter?: boolean; nativePaste?: boolean; selectionCut?: NativeTerminalOptions['selectionCut'] }) {
  const container = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null);
  const instance = useRef<{ terminal: Terminal; fit: FitAddon; search: SearchAddon; renderer: ReturnType<typeof createTerminalRenderer>; wheel: ReturnType<typeof bindTerminalWheel> } | null>(null);
  const [linkMenu, setLinkMenu] = useState<TerminalLink>();
  const [find, setFind] = useState<TerminalFindRequest>();
  const activeRef = useRef(active); activeRef.current = active;
  const nativeKeyRef = useRef(nativeShiftEnter); nativeKeyRef.current = nativeShiftEnter;
  const nativePasteRef = useRef(nativePaste); nativePasteRef.current = nativePaste;
  const selectionCutRef = useRef(selectionCut); selectionCutRef.current = selectionCut;
  const findRef = useRef(find); findRef.current = find;
  const closeFind = () => { if (findRef.current) { instance.current?.search.clearDecorations(); instance.current?.terminal.clearSelection(); } setFind(undefined); };
  useEffect(() => { if (!active) { setLinkMenu(undefined); closeFind(); } }, [active]);
  const [mountId] = useState(() => crypto.randomUUID());
  const preferences = useTerminalPreferences(), preferencesRef = useRef(preferences); preferencesRef.current = preferences;
  const scheme = useColorScheme(), schemeRef = useRef(scheme); schemeRef.current = scheme;
  useEffect(() => { if (active) return observeTerminalPerformance(); }, [active]);
  useLayoutEffect(() => {
    // Leave ordinary history on the native viewport default: xterm 6 smoothing
    // can retain an old bottom target after output arrives while reading history.
    // Search decorations use xterm's proposed decoration API.
    const terminal = new Terminal({ allowProposedApi: true, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: Math.max(8, Math.min(32, Number(localStorage.getItem('craft.terminal.fontSize')) || 13)), cursorBlink: true, screenReaderMode: preferencesRef.current.screenReaderMode, scrollback: preferencesRef.current.scrollback, theme: TERMINAL_THEMES[schemeRef.current], minimumContrastRatio: TERMINAL_CONTRAST[schemeRef.current] });
    const fit = new FitAddon();
    const search = new SearchAddon();
    terminal.loadAddon(fit); terminal.loadAddon(search);
    const element = host.current!;
    terminal.open(element);
    setFind(undefined);
    const openFind = () => { const selected = terminal.getSelection(); setFind(old => ({ query: selected && !selected.includes('\n') ? selected : old?.query ?? '', request: (old?.request ?? 0) + 1 })); };
    // On macOS Ctrl+V pastes nothing in the browser, and the agent's own clipboard read works there.
    const tuiDrag = new TuiDrag();
    const copied = (text: string, then?: () => void) => void navigator.clipboard.writeText(text).then(then, error => window.craftingTable.reportError({ kind: 'recoverable', message: `Cut failed: ${(error as Error).message}` }));
    /** A terminal can only remove the line being edited; anything else on screen is copied. */
    const cut = () => {
      if (terminal.hasSelection()) {
        const text = terminal.getSelection(), buffer = terminal.buffer.active, position = terminal.getSelectionPosition();
        // A full-screen program that is not an agent would read these keys as commands.
        const editable = position && !terminal.options.disableStdin && (selectionCutRef.current || buffer.type === 'normal');
        const arrow = terminal.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[';
        const keys = editable ? lineDeletion(buffer, position, text, { left: `${arrow}D`, right: `${arrow}C` }) : undefined;
        terminal.clearSelection(); copied(text, keys ? () => terminal.input(keys, true) : undefined);
        return true;
      }
      const drag = selectionCutRef.current ? tuiDrag.selection : undefined;
      if (!drag) return false;
      const buffer = terminal.buffer.active, text = dragText(buffer, drag, selectionCutRef.current === 'end-included'), editable = dragIsEditable(buffer, drag);
      // The TUI deletes its own selection on Backspace, but its copy key would end that selection first.
      copied(text, editable ? () => terminal.input('\x7f', true) : undefined);
      return true;
    };
    const dragInput = terminal.onData(data => tuiDrag.input(data));
    terminal.attachCustomKeyEventHandler(event => terminalKey(terminal, event, nativeKeyRef.current, openFind, nativePasteRef.current && !navigator.platform.startsWith('Mac'), cut));
    // Before xterm's handler, which reads text only: an image reaches the agent as a local path it can attach.
    const pasteImage = (event: ClipboardEvent) => {
      if (!nativePasteRef.current || event.clipboardData?.getData('text/plain')) return;
      event.preventDefault(); event.stopPropagation();
      const image = pastedImage(event.clipboardData);
      if (image) void image.arrayBuffer().then(bytes => window.craftingTable.savePastedImage(new Uint8Array(bytes))).then(path => terminal.paste(pastedPath(path)),
        error => window.craftingTable.reportError({ kind: 'recoverable', message: `Image paste failed: ${(error as Error).message}` }));
    };
    element.addEventListener('paste', pasteImage, true);
    // The map leaves drops over a terminal alone; files arrive as their paths, which an agent attaches.
    const dragFiles = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = terminal.options.disableStdin ? 'none' : 'copy';
    };
    const dropFiles = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      if (terminal.options.disableStdin) return;
      const saveImage = (file: File) => file.arrayBuffer().then(bytes => window.craftingTable.savePastedImage(new Uint8Array(bytes)));
      void droppedPaths([...event.dataTransfer.files], window.craftingTable.pathForFile, saveImage).then(paths => { if (paths) { terminal.paste(paths); terminal.focus(); } },
        error => window.craftingTable.reportError({ kind: 'recoverable', message: `File drop failed: ${(error as Error).message}` }));
    };
    element.addEventListener('dragover', dragFiles);
    element.addEventListener('drop', dropFiles);
    const links = bindTerminalLinks(terminal, link => { if (activeRef.current) setLinkMenu(link); });
    const renderer = createTerminalRenderer(terminal, mode => { element.dataset.terminalRenderer = mode; });
    renderer.setActive(active);
    const pending = new Set<() => void>();
    const write = (data: string) => new Promise<void>(resolve => {
      const started = performance.now();
      performanceMetrics.record('terminal.output', data.length);
      pending.add(resolve);
      // xterm parses each write without yielding; slicing a large page lets
      // input and frames run between slices.
      let start = 0;
      do {
        let end = Math.min(data.length, start + WRITE_SLICE);
        if (end < data.length && data.charCodeAt(end - 1) >= 0xd800 && data.charCodeAt(end - 1) <= 0xdbff) end--;
        terminal.write(data.slice(start, end), end < data.length ? undefined : () => {
          if (pending.delete(resolve)) performanceMetrics.record('terminal.write', performance.now() - started);
          resolve();
        });
        start = end;
      } while (start < data.length);
    });
    const unsubscribe = channel.onOutput(write);
    const identity = bindTerminalIdentity(terminal, data => channel.write(data));
    const input = bindTerminalWheel(terminal, (data, encoding) => channel.write(data, encoding));
    const reset = channel.onReset?.(data => { input.reset(); terminal.reset(); return write(data); });
    const resize = terminal.onResize(({ cols, rows }) => channel.resize(cols, rows));
    // History can arrive before the next animation frame. Fit first so a
    // full-screen recording isn't parsed into xterm's default 80×24 grid and
    // irreversibly scrolls its first rows away before our observer runs.
    if (active && host.current!.clientWidth > 0 && host.current!.clientHeight > 0) fit.fit();
    terminal.write(channel.history);
    instance.current = { terminal, fit, search, renderer, wheel: input };
    return () => { dragInput.dispose(); element.removeEventListener('paste', pasteImage, true); element.removeEventListener('dragover', dragFiles); element.removeEventListener('drop', dropFiles); unsubscribe(); reset?.(); input.dispose(); identity.dispose(); links(); resize.dispose(); renderer.dispose(); terminal.dispose(); for (const resolve of pending) resolve(); pending.clear(); instance.current = null; };
  }, [channel]);
  useLayoutEffect(() => {
    const terminal = instance.current?.terminal;
    if (!terminal) return;
    if (terminal.options.screenReaderMode !== preferences.screenReaderMode) terminal.options.screenReaderMode = preferences.screenReaderMode;
    // Shrinking drops the oldest history rows of this view; the recording keeps them.
    if (terminal.options.scrollback !== preferences.scrollback) terminal.options.scrollback = preferences.scrollback;
    container.current!.dataset.terminalScrollback = String(terminal.options.scrollback);
  }, [preferences, channel]);
  useLayoutEffect(() => {
    const terminal = instance.current?.terminal;
    if (!terminal) return;
    if (terminal.options.theme !== TERMINAL_THEMES[scheme]) terminal.options.theme = TERMINAL_THEMES[scheme];
    if (terminal.options.minimumContrastRatio !== TERMINAL_CONTRAST[scheme]) terminal.options.minimumContrastRatio = TERMINAL_CONTRAST[scheme];
    container.current!.dataset.terminalTheme = scheme;
    // xterm sizes its rows to whole cells and leaves the rest of the host to its viewport, whose stock ground is black: under
    // the last row that remainder (less than one row) wears the terminal's own background.
    const viewport = container.current!.querySelector<HTMLElement>('.xterm-viewport');
    if (viewport) viewport.style.backgroundColor = TERMINAL_THEMES[scheme].background ?? '';
    container.current!.dataset.terminalContrast = String(terminal.options.minimumContrastRatio);
  }, [scheme, channel]);
  useLayoutEffect(() => {
    const current = instance.current;
    if (!current) return;
    current.renderer.setActive(active);
    if (active) current.terminal.refresh(0, current.terminal.rows - 1);
    current.terminal.options.disableStdin = !active || readOnly;
    if (!active || readOnly) current.wheel.reset();
    let fitFrame = 0;
    const fit = () => {
      fitFrame = 0;
      if (active && container.current!.clientWidth > 0 && container.current!.clientHeight > 0) {
        const started = performance.now(); current.fit.fit(); performanceMetrics.record('terminal.fit', performance.now() - started);
      }
    };
    const scheduleFit = () => { if (active && !fitFrame) fitFrame = requestAnimationFrame(fit); };
    const observer = new ResizeObserver(scheduleFit);
    observer.observe(host.current!);
    scheduleFit();
    const zoom = (direction: -1 | 0 | 1) => {
      if (!active) return;
      const fontSize = direction === 0 ? 13 : Math.max(8, Math.min(32, current.terminal.options.fontSize! + direction));
      current.terminal.options.fontSize = fontSize;
      localStorage.setItem('craft.terminal.fontSize', String(fontSize));
      scheduleFit();
    };
    const keyZoom = (event: KeyboardEvent) => {
      if (!active || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const direction = ['+', '='].includes(event.key) ? 1 : ['-', '_'].includes(event.key) ? -1 : event.key === '0' ? 0 : undefined;
      if (direction !== undefined) { event.preventDefault(); event.stopPropagation(); zoom(direction); }
    };
    const offZoom = window.craftingTable.onTerminalZoom(zoom);
    window.addEventListener('keydown', keyZoom, true);
    if (active) window.craftingTable.terminalZoomTarget(channel.id);
    // Enable and focus input in the same commit that reveals a running session.
    // Waiting for a passive effect/frame can drop the beginning of fast input.
    if (active && !readOnly) current.terminal.focus();
    // Let the map finish its selection focus before handing input to the terminal.
    const frame = requestAnimationFrame(() => { if (active && !readOnly) current.terminal.focus(); });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(fitFrame); observer.disconnect(); offZoom(); window.removeEventListener('keydown', keyZoom, true); if (active) window.craftingTable.terminalZoomTarget(null); };
  }, [active, readOnly, channel]);
  return <><div ref={container} className="terminal-surface nodrag nopan nowheel" data-terminal-id={channel.id} data-mount-id={mountId} aria-label="Terminal"><div ref={host} className="terminal-host" />{active && find && instance.current && <TerminalFind terminal={instance.current.terminal} search={instance.current.search} find={find} setQuery={query => setFind(old => old && { ...old, query })} close={() => {
    closeFind(); instance.current?.terminal.focus();
  }} />}</div>{active && linkMenu && <TerminalLinkMenu link={linkMenu} close={focus => {
    setLinkMenu(current => current === linkMenu ? undefined : current);
    if (focus && activeRef.current) instance.current?.terminal.focus();
  }} />}</>;
}
