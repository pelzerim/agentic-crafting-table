import { MACHINE_NAME } from '../../../../packages/remote-boxes/machine-name.ts';
import { BOX_DEFAULTS, BOX_SIZES } from '../../../../packages/remote-boxes/sizes.ts';
import type { BoxSize } from '../../../../packages/remote-boxes/sizes.ts';
import type { BoxView } from './card.ts';

/** The choices of "Runs on" in the start form (BOX-MAP-02). */
export const THIS_COMPUTER = 'local', NEW_BOX = 'new-box';
export interface NewBox { size: BoxSize; diskGb: number; idleHours: number; market: 'spot' | 'on-demand' }
export const sizeLabel = (size: BoxSize) => `${size}, ${BOX_SIZES[size].cpus} vCPU ${BOX_SIZES[size].memoryGb} GB`;
export const marketLabel = (market: string) => market === 'spot' ? 'spot' : 'on demand';

/** This computer, a new box, then every box with no agent that is not gone; a stopped one is started for the agent. */
export function runsOnChoices(boxes: readonly BoxView[]) {
  return [{ value: THIS_COMPUTER, label: 'This computer' }, { value: NEW_BOX, label: `New ${MACHINE_NAME}` },
    ...boxes.filter(box => box.itemId === 'none' && !box.agent && box.state !== 'gone').map(box => ({ value: box.id,
      label: `${MACHINE_NAME} ${box.id.slice(0, 8)}… · ${sizeLabel(box.size)} · ${marketLabel(box.market)}${box.state === 'stopped' ? ' · stopped, starts for it' : ''}` }))];
}
/** A new box's values: the saved defaults, which are the last box created (BOX-CONFIG-02). */
export function newBoxDefaults(saved: Partial<NewBox> | undefined): NewBox {
  return { size: saved?.size ?? BOX_DEFAULTS.size, diskGb: saved?.diskGb ?? BOX_DEFAULTS.diskGb, idleHours: saved?.idleHours ?? BOX_DEFAULTS.idleHours, market: saved?.market ?? BOX_DEFAULTS.market };
}
interface StartRequest { requestId: string; nodeId: string; resourceId: string; pluginId: string; title: string; position: { x: number; y: number }; projectId?: string; data: Record<string, unknown> }
/** What the box operation is asked when the agent runs on a box; undefined for this computer. The folder chosen on this
 * computer names the repository the transfer list offers. */
export function boxStartInput(choice: string, newBox: NewBox, request: StartRequest) {
  if (choice === THIS_COMPUTER) return undefined;
  const agent = { requestId: request.requestId, nodeId: request.nodeId, resourceId: request.resourceId, pluginId: 'agent.session', title: request.title, position: request.position,
    ...(request.projectId ? { projectId: request.projectId } : {}), data: { provider: 'claude', model: String(request.data.model ?? 'opus'), task: String(request.data.task ?? '') } };
  const projectFolder = typeof request.data.cwd === 'string' && request.data.cwd ? { projectFolder: request.data.cwd } : {};
  return choice === NEW_BOX ? { operation: 'create', ...newBox, ...projectFolder, agent } : { operation: 'place', boxId: choice, ...projectFolder, agent };
}
