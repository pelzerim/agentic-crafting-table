import { openResourceChoices } from '../../choices.ts';
import type { ResourceRecord, ResourceViewServices } from '../../types.ts';
import { AUTO_DEPLOY_OPERATION } from '../github-rollout/auto-deploy.ts';
import { othersSpeedLine, speedChoices, speedOf, VALIDATION_SPEEDS } from '../github-rollout/validation-speed.ts';
import type { ValidationSpeed } from '../github-rollout/validation-speed.ts';
import { validationHeader } from './header.ts';

/** The validation speed in a pull request's header (VALIDATION-SPEED): a dropdown beside Auto validate, and `entry`, Validation speed, which stands
 * in for it in the Actions menu once the header folds it there. The header first makes it compact (short labels, a fixed width), then folds it,
 * before the title row's blocked chips shrink. It shows the item's data whenever that changes, wherever the change came from. */
export function mountValidationSpeed(document: Document, services: Pick<ResourceViewServices, 'runAction' | 'observeData'>, resource: Pick<ResourceRecord, 'id' | 'data'>, notify: (message: string) => void) {
  const select = document.createElement('select'), entry = document.createElement('button');
  select.className = 'pr-validation-speed'; select.setAttribute('aria-label', 'Validation speed');
  const options = speedChoices().map(choice => { const option = document.createElement('option'); option.value = choice.id; option.textContent = choice.label; select.append(option); return option; });
  entry.type = 'button'; entry.className = 'pr-validation-speed-entry'; entry.textContent = 'Validation speed'; entry.setAttribute('aria-label', 'Validation speed');
  entry.setAttribute('aria-haspopup', 'menu'); entry.setAttribute('aria-expanded', 'false'); entry.dataset.menuGroup = 'validation'; entry.hidden = true;
  let shown = speedOf(resource.data), others: ValidationSpeed | undefined, saving = false, disposed = false, closeMenu: (() => void) | undefined;
  const show = (speed: ValidationSpeed) => {
    shown = speed; select.value = speed;
    select.title = entry.title = validationHeader({ data: { validationSpeed: speed } }, others).speedTitle;
  };
  const change = async (speed: ValidationSpeed) => {
    if (saving || speed === shown) { show(shown); return; }
    const before = shown; saving = true; select.disabled = entry.disabled = true; show(speed);
    try { await services.runAction(AUTO_DEPLOY_OPERATION, { operation: 'speed', speed, sourceResourceId: resource.id, requestId: crypto.randomUUID() }); }
    catch (failure) { show(before); if (!disposed) notify((failure as Error).message); }
    finally { saving = false; select.disabled = entry.disabled = false; }
  };
  select.onchange = () => { void change(select.value as ValidationSpeed); };
  entry.onclick = () => {
    if (entry.getAttribute('aria-expanded') === 'true') { closeMenu?.(); return; }
    const prompt = othersSpeedLine(shown, others);
    const speeds = { runAction: async () => ({ current: shown, context: {}, ...(prompt ? { prompt } : {}), options: speedChoices().map(choice => ({ id: choice.id, label: choice.label, description: choice.note })) }) };
    closeMenu = openResourceChoices(entry, speeds, { load: 'speeds', apply: 'speed', runtime: AUTO_DEPLOY_OPERATION }, async () => {}, notify,
      { menu: 'Validation speed', loading: 'Validation speed', pending: 'Saving the speed…' }, input => { void change(input.value as ValidationSpeed); });
  };
  const offData = services.observeData?.(data => { if (!saving) show(speedOf(data)); });
  show(shown);
  return {
    select, entry,
    /** The most thorough speed another pull request of its rollouts asks for, as the service last said. */
    setOthers(next: ValidationSpeed | undefined) { others = next; show(shown); },
    compact(on: boolean) {
      select.toggleAttribute('data-compact', on);
      for (const option of options) { const rule = VALIDATION_SPEEDS[option.value as ValidationSpeed]; option.textContent = on ? rule.short : rule.label; }
    },
    fold(on: boolean) { select.hidden = on; entry.hidden = !on; if (!on) closeMenu?.(); },
    dispose() { disposed = true; offData?.(); closeMenu?.(); },
  };
}
