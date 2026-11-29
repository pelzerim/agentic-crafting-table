import type { ServiceModule } from '../../../../packages/plugin-sdk/host.ts';
import { adventConnector } from './connector.ts';
import { christmasTree, santaSled, snowman } from './definition.ts';

const service: ServiceModule = {
  activate(host) {
    host.connector(christmasTree.id, adventConnector('Christmas tree'));
    host.connector(santaSled.id, adventConnector('Santa’s sled'));
    host.connector(snowman.id, adventConnector('Snowman'));
  },
};
export default service;
