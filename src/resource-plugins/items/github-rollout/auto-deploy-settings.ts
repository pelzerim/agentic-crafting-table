import { renderChoicePick } from '../../choices.ts';
import type { ResourceViewServices } from '../../types.ts';
import { AUTO_DEPLOY_OPERATION } from './auto-deploy.ts';
import type { AutoDeploySettings } from './auto-deploy.ts';
import { othersSpeedLine, VALIDATION_SPEEDS } from './validation-speed.ts';
import { othersInstructionsLine, storedInstructions } from './validation-instructions.ts';
import type { ValidationSpeed } from './validation-speed.ts';

/** The window open now; opening another closes it. */
let shown: (() => void) | undefined;
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled)';
/** How close to the cap the count of Tell every validation shows. */
const COUNT_FROM = 200;

/** The Auto deploy settings window, a small modal dialog over the view. Before arming it holds what auto deploy will do, the
 * catch-up choice when rollouts already run, the pull request's speed and what every validation is told, with Start auto deploy; while
 * armed, the catch-up that was chosen, the speed and the text, with Save. Escape and Cancel close it without changes. The speed, the text
 * and arming are one unit: a step that fails puts back what was already saved and keeps the window open with the failure. Focus returns to `opener`, or to the view's header when `opener` is gone or disabled.
 * `done` hears what was saved. Returns a close that leaves focus where it is. */
export function openAutoDeploySettings(opener: HTMLElement, services: Pick<ResourceViewServices, 'runAction'>, done: (saved: { speed?: ValidationSpeed }) => void | Promise<void>) {
  shown?.();
  const document = opener.ownerDocument, backdrop = document.createElement('div'), dialog = document.createElement('div'), title = document.createElement('h2');
  const titleId = `auto-deploy-settings-${crypto.randomUUID()}`;
  backdrop.className = 'auto-deploy-settings-backdrop'; dialog.className = 'auto-deploy-settings';
  dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-labelledby', titleId); dialog.tabIndex = -1;
  // Escape inside the window closes the window only, not the view behind it.
  dialog.dataset.ownsEscape = '';
  title.id = titleId; title.textContent = 'Auto deploy';
  const loading = document.createElement('p'); loading.textContent = 'Checking auto deploy…';
  dialog.append(title, loading); backdrop.append(dialog); document.body.append(backdrop); dialog.focus();
  // Where focus goes back when what opened the window is gone or disabled by then: the view's header.
  const header = opener.closest('[data-expanded-item-id]')?.querySelector<HTMLElement>('.card-heading') ?? undefined;
  let closed = false, busy = false;
  const focusables = () => [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(entry => !(entry instanceof HTMLInputElement && entry.type === 'radio' && !entry.checked));
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) close(); return; }
    if (event.key !== 'Tab') return;
    const list = focusables(), first = list[0], last = list.at(-1);
    if (!first || !last) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  const trap = (event: FocusEvent) => { if (!dialog.contains(event.target as Node)) (focusables()[0] ?? dialog).focus(); };
  const close = (restore = true) => {
    if (closed) return;
    closed = true; if (shown === close) shown = undefined;
    backdrop.remove(); document.removeEventListener('keydown', key, true); document.removeEventListener('focusin', trap, true);
    if (!restore) return;
    const usable = (element: HTMLElement | undefined) => element?.isConnected && !(element as HTMLButtonElement).disabled ? element : undefined;
    (usable(opener) ?? usable(header))?.focus();
  };
  shown = close;
  document.addEventListener('keydown', key, true); document.addEventListener('focusin', trap, true);
  backdrop.onpointerdown = event => { if (event.target === backdrop && !busy) close(); };

  const text = (tag: 'p' | 'h3' | 'small', value: string, className = '') => { const node = document.createElement(tag); node.textContent = value; if (className) node.className = className; return node; };
  const render = (value: AutoDeploySettings) => {
    if (closed) return;
    title.textContent = value.title;
    const parts: HTMLElement[] = [text('p', value.prompt, 'auto-deploy-settings-prompt')];
    if (value.refusal) parts.push(text('p', value.refusal, 'auto-deploy-settings-refusal'));
    if (value.note) parts.push(text('p', value.note, 'auto-deploy-settings-note'));
    let catchUp = value.pick?.options[0]?.id, speed = value.speed?.current;
    if (value.pick && !value.refusal) {
      const section = document.createElement('section'); section.className = 'auto-deploy-settings-part';
      section.append(text('h3', value.pick.label), ...renderChoicePick(document, value.pick, id => { catchUp = id; }));
      parts.push(section);
    }
    if (value.chosen) {
      const list = document.createElement('dl'), term = document.createElement('dt'), detail = document.createElement('dd');
      list.className = 'auto-deploy-settings-chosen'; term.textContent = value.chosen.label; detail.textContent = value.chosen.value; list.append(term, detail);
      parts.push(list);
    }
    const section = document.createElement('section'); section.className = 'auto-deploy-settings-part'; section.append(text('h3', 'Speed'));
    if (value.speed) {
      const others = value.speed.others, raised = text('p', '', 'auto-deploy-settings-note');
      const showRaised = () => { raised.textContent = speed ? othersSpeedLine(speed, others) ?? '' : ''; raised.hidden = !raised.textContent; };
      section.append(renderChoicePick(document, { field: 'speed', label: 'Speed', options: value.speed.options }, id => { speed = id as ValidationSpeed; showRaised(); }, value.speed.current)[0], raised);
      showRaised();
    } else section.append(text('p', value.speedless ?? '', 'auto-deploy-settings-note'));
    parts.push(section);
    let told = value.instructions?.current ?? '', field: HTMLTextAreaElement | undefined;
    if (value.instructions) {
      const max = value.instructions.max, part = document.createElement('section'), heading = text('h3', 'Tell every validation');
      const hint = text('small', 'Added to every validation of this pull request\'s rollouts as information from you. It never changes what counts as a pass.', 'auto-deploy-settings-hint');
      const count = text('small', '', 'auto-deploy-settings-count'), box = document.createElement('textarea');
      part.className = 'auto-deploy-settings-part'; heading.id = `${titleId}-instructions`; hint.id = `${titleId}-instructions-hint`;
      box.className = 'auto-deploy-settings-instructions'; box.rows = 4; box.maxLength = max; box.value = told;
      box.setAttribute('aria-labelledby', heading.id); box.setAttribute('aria-describedby', hint.id);
      const showCount = () => { count.textContent = `${told.length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`; count.hidden = told.length < max - COUNT_FROM; };
      box.oninput = () => { told = box.value; showCount(); };
      const others = othersInstructionsLine(value.instructions.others);
      showCount(); part.append(heading, box, hint, count, ...(others ? [text('p', others, 'auto-deploy-settings-note')] : [])); parts.push(part); field = box;
    }
    const error = text('p', '', 'auto-deploy-settings-error'); error.setAttribute('role', 'alert'); error.hidden = true;
    const actions = document.createElement('div'), cancel = document.createElement('button'), go = document.createElement('button');
    actions.className = 'auto-deploy-settings-actions';
    cancel.type = go.type = 'button'; cancel.textContent = 'Cancel'; go.textContent = value.action; go.className = 'auto-deploy-settings-go';
    go.disabled = Boolean(value.refusal) || value.armed && !value.speed;
    cancel.onclick = () => { if (!busy) close(); };
    // What is stored now: the window's values, or what a failed put-back left.
    let storedSpeed = value.speed?.current, storedTold = value.instructions?.current ?? '';
    go.onclick = async () => {
      if (busy) return;
      busy = true; go.disabled = cancel.disabled = true; error.hidden = true; if (field) field.disabled = true;
      const source = String(value.context.sourceResourceId), before = storedSpeed, toldBefore = storedTold;
      const saveSpeed = (next: ValidationSpeed) => services.runAction(AUTO_DEPLOY_OPERATION, { operation: 'speed', speed: next, sourceResourceId: source, requestId: crypto.randomUUID() });
      const saveTold = (next: string) => services.runAction(AUTO_DEPLOY_OPERATION, { operation: 'instructions', instructions: next, sourceResourceId: source, requestId: crypto.randomUUID() });
      const changed = before && speed && speed !== before ? speed : undefined;
      const toldChanged = value.instructions && (storedInstructions(told) ?? '') !== (storedInstructions(toldBefore) ?? '');
      let speedSaved = false, toldSaved = false;
      try {
        // The speed, the text and arming land together: a step that fails puts back what was already saved.
        try {
          if (changed) { await saveSpeed(changed); speedSaved = true; }
          if (toldChanged) { await saveTold(told); toldSaved = true; }
          if (!value.armed) await services.runAction(AUTO_DEPLOY_OPERATION, { operation: 'set', ...value.context, value: 'arm', ...(value.pick && catchUp ? { catchUp } : {}), requestId: crypto.randomUUID() });
        } catch (failure) {
          const stuck = [];
          if (speedSaved && changed && before && !await saveSpeed(before).then(() => true, () => false)) {
            storedSpeed = changed;
            stuck.push(`The speed is still ${VALIDATION_SPEEDS[changed].label}: it could not be put back to ${VALIDATION_SPEEDS[before].label}.`);
          }
          if (toldSaved && !await saveTold(toldBefore).then(() => true, () => false)) { storedTold = told; stuck.push('What every validation is told is still the new text: it could not be put back.'); }
          throw stuck.length ? new Error([(failure as Error).message, ...stuck].join(' ')) : failure;
        }
        close();
        await done(speed ? { speed } : {});
      } catch (failure) {
        busy = false; go.disabled = cancel.disabled = false; if (field) field.disabled = false;
        error.textContent = (failure as Error).message ?? String(failure); error.hidden = false;
      }
    };
    actions.append(cancel, go);
    dialog.replaceChildren(title, ...parts, error, actions);
    (dialog.querySelector<HTMLInputElement>('input:checked') ?? (go.disabled ? cancel : go)).focus();
  };
  void services.runAction(AUTO_DEPLOY_OPERATION, { operation: 'settings' }).then(value => render(value as unknown as AutoDeploySettings)).catch(failure => {
    if (closed) return;
    const alert = text('p', (failure as Error).message ?? String(failure)); alert.setAttribute('role', 'alert');
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel'; cancel.onclick = () => close();
    dialog.replaceChildren(title, alert, cancel); cancel.focus();
  });
  return () => close(false);
}
