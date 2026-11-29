import type { MountedResourceView, ResourcePluginViews, ResourceRecord } from '../../types.ts';
import { gridSvg } from './pixels.ts';
import { snowmanGrid } from './snowman.ts';

/** The snowman on the map (Day 23), at the card's size. */
function mountSnowmanFace(container: HTMLElement): MountedResourceView {
  const face = container.ownerDocument.createElement('div'), svg = gridSvg(container.ownerDocument, snowmanGrid(), 1);
  face.className = 'advent-item-face advent-snowman-face';
  svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%');
  face.append(svg); container.append(face);
  return { update() {}, dispose() { face.remove(); } };
}
/** Opening the snowman shows it large on the map's ground. */
function mountSnowmanView(container: HTMLElement, resource: ResourceRecord): MountedResourceView {
  const document = container.ownerDocument, root = document.createElement('section'), stage = document.createElement('div'), note = document.createElement('p');
  root.className = 'advent-item-view'; stage.className = 'advent-item-stage'; note.className = 'advent-item-note';
  stage.append(gridSvg(document, snowmanGrid(), 8));
  note.textContent = `${resource.title}, from the Advent calendar. It stands on the map while its gift is on.`;
  root.append(stage, note); container.append(root);
  return { update() {}, dispose() { root.remove(); } };
}
export const snowmanViews: ResourcePluginViews = { identity: resource => resource.id, mountDetail: mountSnowmanView, mountNode: mountSnowmanFace };
