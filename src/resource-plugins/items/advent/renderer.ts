import type { RendererModule } from '../../../../packages/plugin-sdk/host.ts';
import { christmasTree, santaSled, snowman } from './definition.ts';
import { snowmanViews } from './snowman-views.ts';
import { sledViews } from './sled-views.ts';
import { treeViews } from './tree-views.ts';

const renderer: RendererModule = { activate(host) { host.views(christmasTree.id, treeViews); host.views(santaSled.id, sledViews); host.views(snowman.id, snowmanViews); } };
export default renderer;
