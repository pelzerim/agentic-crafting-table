import type { MountedResourceView, ResourcePluginViews, ResourceRecord } from '../../types.ts';
import { gridSvg } from './pixels.ts';
import { SLED_SCALE, sledFacing, sledGrid } from './sled.ts';

/** The event a parked sled sends when it is clicked or its Drive button is pressed; the map's sled layer drives it. */
export const DRIVE_EVENT = 'act-sled-drive';

/** The parked sled on the map (Day 4), facing the way it last moved. The whole sled is its Drive button, so a click drives
 * it instead of opening it; a press that moves drags it like any item. Hovering or focusing it shows a small Drive sign. */
export function mountSledFace(container: HTMLElement, resource: ResourceRecord): MountedResourceView {
  const document = container.ownerDocument, face = document.createElement('div'), drive = document.createElement('button'), sign = document.createElement('span');
  face.className = 'advent-item-face advent-sled-face';
  const svg = gridSvg(document, sledGrid(0, sledFacing(resource.data)), SLED_SCALE);
  drive.type = 'button'; drive.className = 'advent-sled-drive'; drive.setAttribute('aria-label', 'Drive Santa’s sled'); drive.title = 'Drive';
  sign.className = 'advent-sled-sign'; sign.textContent = 'Drive'; sign.setAttribute('aria-hidden', 'true');
  drive.addEventListener('click', event => {
    event.stopPropagation();
    drive.dispatchEvent(new CustomEvent(DRIVE_EVENT, { bubbles: true, detail: { resourceId: resource.id } }));
  });
  drive.append(sign); face.append(svg, drive); container.append(face);
  return { update() {}, dispose() { face.remove(); } };
}

/** Opening the sled shows it large and says how to drive it on the map. */
function mountSledView(container: HTMLElement, resource: ResourceRecord): MountedResourceView {
  const document = container.ownerDocument, root = document.createElement('section'), stage = document.createElement('div'), note = document.createElement('p');
  root.className = 'advent-item-view'; stage.className = 'advent-item-stage'; note.className = 'advent-item-note';
  stage.append(gridSvg(document, sledGrid(0, sledFacing(resource.data)), 8));
  note.textContent = 'To drive it, click the sled on the map, or focus it and press Enter. Steer with the arrow keys or W A S D; Escape or Park parks it where it is.';
  root.append(stage, note); container.append(root);
  return { update() {}, dispose() { root.remove(); } };
}

export const sledViews: ResourcePluginViews = { identity: resource => resource.id, mountDetail: mountSledView, mountNode: mountSledFace };
