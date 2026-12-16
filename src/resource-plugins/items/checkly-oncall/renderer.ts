import type { RendererModule } from '../../../../packages/plugin-sdk/host.ts';
import { ALERT_TYPE, INCIDENT_TYPE, SHIFT_TYPE } from './definition.ts';
import { alertViews, incidentViews, shiftViews } from './views.ts';

const renderer: RendererModule = { activate(host) { host.views(SHIFT_TYPE, shiftViews); host.views(ALERT_TYPE, alertViews); host.views(INCIDENT_TYPE, incidentViews); } };
export default renderer;
