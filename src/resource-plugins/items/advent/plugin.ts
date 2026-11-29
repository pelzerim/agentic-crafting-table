import type { PluginDefinitionsModule } from '../../../../packages/plugin-sdk/host.ts';
import { christmasTree, santaSled, snowman } from './definition.ts';

const plugin: PluginDefinitionsModule = { definitions: [christmasTree, santaSled, snowman] };
export default plugin;
