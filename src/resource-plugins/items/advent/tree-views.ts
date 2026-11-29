import type { JsonObject, MountedResourceView, ResourcePluginViews, ResourceRecord, ResourceViewServices } from '../../types.ts';
import { PixelGrid, gridSvg, svgElement, svgPath } from './pixels.ts';
import {
  DECORATIONS, DECORATION_LIMIT, DecorationEdits, STAR_KIND, TRAY_KINDS, TREE_HEIGHT, TREE_WIDTH, cursorStep, decorationAt, decorationList,
  moveDecoration, placeDecoration, removeDecoration, snapDecoration, trayIconScale, treeGrid,
} from './tree.ts';
import type { Decoration } from './tree.ts';
import { giftInEffect, observeGifts } from './gifts.ts';

/** Screen pixels a tree pixel in the decorating view, and a press that moves further than this drags. */
const VIEW_SCALE = 8, DRAG_PX = 4;
const isLight = (entry: Decoration) => entry.kind.startsWith('light-') && Boolean(DECORATIONS[entry.kind]);

/** The tree on the map (Day 3): its blocks and decorations at the card's size. Lights are drawn one by one so they can
 * twinkle (Day 24); a star is a button that opens the Christmas card while that gift is in effect. */
export function mountTreeFace(container: HTMLElement, resource: ResourceRecord): MountedResourceView {
  const document = container.ownerDocument, list = decorationList(resource.data);
  const face = document.createElement('div');
  face.className = 'advent-item-face advent-tree-face';
  const svg = gridSvg(document, treeGrid(list.filter(entry => !isLight(entry))), 1);
  svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%');
  list.filter(isLight).forEach(entry => {
    const light = new PixelGrid(TREE_WIDTH, TREE_HEIGHT).draw(DECORATIONS[entry.kind].rows, DECORATIONS[entry.kind].palette, entry.x, entry.y), group = svgElement(document, 'g');
    group.setAttribute('class', 'advent-tree-light');
    for (const { token, d } of light.paths()) group.append(svgPath(document, d, token));
    svg.append(group);
  });
  face.append(svg);
  const star = list.find(entry => entry.kind === STAR_KIND);
  if (star) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'advent-tree-star'; button.setAttribute('aria-label', 'Open the Christmas card'); button.title = 'Christmas card';
    Object.assign(button.style, { left: `${star.x / TREE_WIDTH * 100}%`, top: `${star.y / TREE_HEIGHT * 100}%`, width: `${8 / TREE_WIDTH * 100}%`, height: `${8 / TREE_HEIGHT * 100}%` });
    button.addEventListener('click', event => {
      if (!giftInEffect(document, 'star-and-card')) return;
      event.stopPropagation();
      button.dispatchEvent(new CustomEvent('act-christmas-card', { bubbles: true, detail: { resourceId: resource.id } }));
    });
    face.append(button);
  }
  container.append(face);
  return { update() {}, dispose() { face.remove(); } };
}

const element = <K extends keyof HTMLElementTagNameMap>(document: Document, tag: K, className = '', text = '') => {
  const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node;
};
const button = (document: Document, label: string, className = '') => { const node = element(document, 'button', className, label); node.type = 'button'; return node; };
function decorationIcon(document: Document, kind: string) {
  const sprite = DECORATIONS[kind], width = sprite.rows[0].length, height = sprite.rows.length;
  // Outlined, so the white and silver ones read on a light tray too.
  return gridSvg(document, new PixelGrid(width + 2, height + 2).draw(sprite.rows, sprite.palette, 1, 1).outline('--act-advent-outline'), trayIconScale(kind));
}

/** Decorating the tree (Day 3): the tree drawn large on the map's ground with a tray of decorations beside it. Pick one in
 * the tray (a toolbar), then click the tree, or move the cursor with the arrow keys and press Enter; the pick stays for
 * the next. A placed decoration can be dragged, and a click on it with nothing picked, or Delete while it is focused,
 * takes it off. Undo takes back the last change; Clear asks first. Each change is saved into the item at once. */
export function mountTreeView(container: HTMLElement, resource: ResourceRecord, services: ResourceViewServices): MountedResourceView {
  const document = container.ownerDocument;
  const root = element(document, 'section', 'advent-tree-view'), stage = element(document, 'div', 'advent-tree-stage');
  const art = element(document, 'div', 'advent-tree-art'), hits = element(document, 'div', 'advent-tree-hits'), cursor = element(document, 'div', 'advent-tree-cursor');
  const tray = element(document, 'aside', 'advent-tree-tray'), tools = element(document, 'div', 'advent-tree-tools');
  const status = element(document, 'p', 'advent-tree-status'), actions = element(document, 'div', 'advent-tree-actions');
  const undo = button(document, 'Undo'), clear = button(document, 'Clear'), confirm = element(document, 'div', 'advent-tree-confirm');
  const confirmText = element(document, 'p'), clearAll = button(document, 'Clear all', 'advent-tree-danger'), keep = button(document, 'Keep them');
  art.tabIndex = 0;
  art.setAttribute('role', 'application');
  art.setAttribute('aria-label', 'Christmas tree. With a decoration picked, the arrow keys move the cursor and Enter places it.');
  Object.assign(art.style, { width: `${TREE_WIDTH * VIEW_SCALE}px`, height: `${TREE_HEIGHT * VIEW_SCALE}px` });
  tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-label', 'Decorations'); tools.setAttribute('aria-orientation', 'vertical');
  status.setAttribute('role', 'status');
  cursor.hidden = true; confirm.hidden = true;
  confirm.append(confirmText, clearAll, keep); actions.append(undo, clear);
  tray.append(element(document, 'h3', 'advent-tree-title', 'Decorations'), tools, status, actions, confirm);
  art.append(hits, cursor); stage.append(art); root.append(stage, tray); container.append(root);

  const edits = new DecorationEdits(decorationList(resource.data));
  let picked: string | undefined, at = { x: Math.floor(TREE_WIDTH / 2), y: Math.floor(TREE_HEIGHT / 2) }, note = '', keyboard = false;
  let saving = 0, queue: Promise<unknown> = Promise.resolve(), drawn: SVGSVGElement | undefined;
  const trayButtons = new Map(TRAY_KINDS.map(kind => {
    const choice = button(document, '', 'advent-tree-choice');
    choice.setAttribute('aria-label', DECORATIONS[kind].label); choice.title = DECORATIONS[kind].label; choice.dataset.kind = kind;
    choice.append(decorationIcon(document, kind));
    choice.onclick = () => pick(picked === kind ? undefined : kind);
    tools.append(choice);
    return [kind, choice] as const;
  }));
  const offered = () => [...trayButtons].filter(([, choice]) => !choice.hidden).map(([, choice]) => choice);
  /** One tray button is in the tab order: the picked one, else the first. */
  const rove = () => { const shown = offered(), current = shown.find(choice => choice.dataset.kind === picked) ?? shown[0]; for (const choice of shown) choice.tabIndex = choice === current ? 0 : -1; };
  tools.addEventListener('keydown', event => {
    const shown = offered(), index = shown.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (index < 0 || next === undefined) return;
    event.preventDefault();
    const target = shown[(index + next + shown.length) % shown.length];
    for (const choice of shown) choice.tabIndex = choice === target ? 0 : -1;
    target.focus();
  });
  const showGifts = () => {
    const star = trayButtons.get(STAR_KIND)!;
    star.hidden = !giftInEffect(document, 'star-and-card');
    if (star.hidden && picked === STAR_KIND) pick(undefined); else rove();
  };

  const say = () => {
    const list = edits.list, full = list.length >= DECORATION_LIMIT;
    status.textContent = note || (full ? `This tree is full: ${DECORATION_LIMIT} decorations. Take one off to add another.`
      : picked ? `${DECORATIONS[picked].label}: ${DECORATIONS[picked].place === 'foot' ? 'click under the tree to set it on the snow' : DECORATIONS[picked].place === 'top' ? 'click the tree to put it on top' : 'click the tree to place it'}, or use the arrow keys and Enter.`
        : 'Pick a decoration, then click the tree. Click a decoration on the tree to take it off.');
    undo.disabled = !edits.canUndo; clear.disabled = list.length === 0;
  };
  const pick = (kind: string | undefined) => {
    picked = kind; note = '';
    for (const [id, choice] of trayButtons) choice.setAttribute('aria-pressed', String(id === picked));
    root.dataset.picking = picked ? 'true' : 'false';
    rove(); paintCursor(); say();
  };
  const paintCursor = () => {
    const sprite = picked && DECORATIONS[picked], spot = picked ? snapDecoration(picked, at) : undefined;
    cursor.hidden = !sprite || !keyboard || document.activeElement !== art;
    if (!sprite) return;
    const box = spot ?? { x: at.x, y: at.y };
    cursor.dataset.fits = String(Boolean(spot));
    Object.assign(cursor.style, { left: `${box.x * VIEW_SCALE}px`, top: `${box.y * VIEW_SCALE}px`, width: `${(spot ? sprite.rows[0].length : 1) * VIEW_SCALE}px`, height: `${(spot ? sprite.rows.length : 1) * VIEW_SCALE}px` });
  };
  const paint = () => {
    drawn?.remove();
    drawn = gridSvg(document, treeGrid(edits.list), VIEW_SCALE, 'advent-tree-drawing');
    art.prepend(drawn);
    const focused = document.activeElement instanceof HTMLElement && hits.contains(document.activeElement) ? Number(document.activeElement.dataset.index) : undefined;
    hits.replaceChildren(...edits.list.flatMap((entry, index) => {
      const sprite = DECORATIONS[entry.kind];
      if (!sprite) return [];
      const hit = button(document, '', 'advent-tree-hit');
      hit.dataset.index = String(index);
      hit.setAttribute('aria-label', `${sprite.label}. Delete takes it off; drag it to move it.`);
      Object.assign(hit.style, { left: `${entry.x * VIEW_SCALE}px`, top: `${entry.y * VIEW_SCALE}px`, width: `${sprite.rows[0].length * VIEW_SCALE}px`, height: `${sprite.rows.length * VIEW_SCALE}px` });
      return [hit];
    }));
    if (focused !== undefined) (hits.querySelector<HTMLElement>(`[data-index="${Math.min(focused, edits.list.length - 1)}"]`) ?? art).focus();
    paintCursor(); say();
  };
  const save = (list: Decoration[]) => {
    saving++;
    queue = queue.then(() => services.saveData?.({ decorations: list as unknown as JsonObject[] })).catch(() => { note = 'The decorations could not be saved.'; say(); }).finally(() => { saving--; });
  };
  const change = (next: Decoration[] | undefined, refused: string) => {
    if (!next) { note = edits.list.length >= DECORATION_LIMIT ? '' : refused; say(); return false; }
    note = ''; edits.apply(next); save(next); paint(); return true;
  };
  const refusal = (kind: string) => DECORATIONS[kind].place === 'foot' ? 'Presents go on the snow at the foot of the tree.' : 'Decorations go where they touch the branches.';
  const pointOf = (event: { clientX: number; clientY: number }) => { const box = art.getBoundingClientRect(); return { x: (event.clientX - box.left) / VIEW_SCALE, y: (event.clientY - box.top) / VIEW_SCALE }; };

  art.addEventListener('click', event => {
    if ((event.target as HTMLElement).closest('.advent-tree-hit') || !picked) return;
    keyboard = false; change(placeDecoration(edits.list, picked, pointOf(event)), refusal(picked));
  });
  // A press on a placed decoration drags it; one that does not move is a click: it places the pick over it, or takes it off.
  hits.addEventListener('pointerdown', event => {
    const hit = (event.target as HTMLElement).closest<HTMLElement>('.advent-tree-hit');
    if (!hit || event.button !== 0) return;
    event.preventDefault();
    const index = Number(hit.dataset.index), start = { x: event.clientX, y: event.clientY };
    let dragging = false;
    hit.setPointerCapture(event.pointerId);
    const move = (moving: PointerEvent) => {
      if (!dragging && Math.hypot(moving.clientX - start.x, moving.clientY - start.y) < DRAG_PX) return;
      dragging = true; root.dataset.dragging = 'true';
      const spot = snapDecoration(edits.list[index].kind, pointOf(moving)), sprite = DECORATIONS[edits.list[index].kind];
      Object.assign(hit.style, spot ? { left: `${spot.x * VIEW_SCALE}px`, top: `${spot.y * VIEW_SCALE}px` } : {});
      hit.dataset.fits = String(Boolean(spot && sprite));
    };
    const end = (ending: PointerEvent) => {
      hit.removeEventListener('pointermove', move); hit.removeEventListener('pointerup', end); hit.removeEventListener('pointercancel', end);
      delete root.dataset.dragging;
      if (ending.type === 'pointercancel') { paint(); return; }
      if (dragging) { if (!change(moveDecoration(edits.list, index, pointOf(ending)), refusal(edits.list[index].kind))) paint(); return; }
      if (picked) change(placeDecoration(edits.list, picked, pointOf(ending)), refusal(picked));
      else change(removeDecoration(edits.list, index), '');
    };
    hit.addEventListener('pointermove', move); hit.addEventListener('pointerup', end); hit.addEventListener('pointercancel', end);
  });
  hits.addEventListener('keydown', event => {
    const hit = (event.target as HTMLElement).closest<HTMLElement>('.advent-tree-hit');
    if (!hit || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
    event.preventDefault(); event.stopPropagation();
    change(removeDecoration(edits.list, Number(hit.dataset.index)), '');
  });
  art.addEventListener('keydown', event => {
    if (event.target !== art) return;
    if (event.key === 'Escape' && picked) { event.preventDefault(); event.stopPropagation(); pick(undefined); return; }
    if (!picked) return;
    const next = cursorStep(at, event.key, event.shiftKey);
    if (next) { event.preventDefault(); event.stopPropagation(); keyboard = true; at = next; note = ''; paintCursor(); say(); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); keyboard = true; change(placeDecoration(edits.list, picked, at), refusal(picked)); }
  });
  art.addEventListener('focus', () => { keyboard = true; paintCursor(); });
  art.addEventListener('blur', () => paintCursor());
  undo.onclick = () => { if (edits.undo()) { note = ''; save(edits.list); paint(); } };
  clear.onclick = () => { confirmText.textContent = `Take all ${edits.list.length} decorations off this tree?`; confirm.hidden = false; actions.hidden = true; clearAll.focus(); };
  const closeConfirm = () => { confirm.hidden = true; actions.hidden = false; clear.focus(); };
  keep.onclick = closeConfirm;
  clearAll.onclick = () => { closeConfirm(); change([], ''); };
  confirm.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeConfirm(); } });

  const offGifts = observeGifts(document, showGifts);
  // What another window or the Christmas Eve star changes shows here once this view's own saves are written.
  const offData = services.observeData?.(data => {
    const list = decorationList(data);
    if (saving || JSON.stringify(list) === JSON.stringify(edits.list)) return;
    edits.reset(list); paint();
  });
  showGifts(); pick(undefined); paint();
  return {
    update() {},
    dispose() { offGifts(); offData?.(); root.remove(); },
  };
}

export const treeViews: ResourcePluginViews = {
  identity: resource => resource.id,
  mountDetail: mountTreeView,
  mountNode: mountTreeFace,
};
