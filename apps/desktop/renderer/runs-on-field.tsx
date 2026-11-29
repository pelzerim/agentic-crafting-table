import { useEffect } from 'react';
import { BOX_SIZE_NAMES } from '../../../packages/remote-boxes/sizes.ts';
import type { BoxSize } from '../../../packages/remote-boxes/sizes.ts';
import { NEW_BOX, newBoxDefaults, runsOnChoices, sizeLabel } from '../../../src/resource-plugins/items/remote-box/start-form.ts';
import type { NewBox } from '../../../src/resource-plugins/items/remote-box/start-form.ts';
import { runBoxes, useBoxes } from './use-boxes.ts';

/** "Runs on" in the agent start form (BOX-MAP-02): this computer, a new box with its size, market, disk and idle time, or
 * an existing box without an agent. Where an agent runs is the person's choice, made here. */
export function RunsOnField({ value, change, newBox, changeNewBox }: { value: string; change(value: string): void; newBox?: NewBox; changeNewBox(next: NewBox): void }) {
  const { boxes } = useBoxes(true);
  useEffect(() => {
    if (newBox) return;
    void runBoxes({ operation: 'configuration' }).then(saved => changeNewBox(newBoxDefaults(saved as Partial<NewBox>)), () => changeNewBox(newBoxDefaults(undefined)));
  }, []);
  const box = newBox ?? newBoxDefaults(undefined), set = (patch: Partial<NewBox>) => changeNewBox({ ...box, ...patch });
  return <fieldset className="runs-on">
    <label>Runs on<select aria-label="Runs on" value={value} onChange={event => change(event.target.value)}>
      {runsOnChoices(boxes).map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
    </select></label>
    {value === NEW_BOX && <>
      <label>Size<select aria-label="Box size" value={box.size} onChange={event => set({ size: event.target.value as BoxSize })}>
        {BOX_SIZE_NAMES.map(size => <option key={size} value={size}>{sizeLabel(size)}</option>)}</select></label>
      <label>Price<select aria-label="Box price" value={box.market} onChange={event => set({ market: event.target.value as NewBox['market'] })}>
        <option value="spot">Spot: cheaper, may be interrupted</option><option value="on-demand">On demand</option></select></label>
      <label>Disk (GB)<input aria-label="Box disk in GB" type="number" min={20} max={16384} step={1} value={box.diskGb} onChange={event => set({ diskGb: Number(event.target.value) })} /></label>
      <label>Stops itself after (hours idle)<input aria-label="Box idle hours" type="number" min={0.1} max={168} step={0.1} value={box.idleHours} onChange={event => set({ idleHours: Number(event.target.value) })} /></label>
    </>}
    {value !== 'local' && <small>The box runs Claude without permission prompts. What goes to the box with it (the repository of the working directory above, your skills, the instructions file) is set in Settings → Remote boxes; secrets go when you grant them.</small>}
  </fieldset>;
}
