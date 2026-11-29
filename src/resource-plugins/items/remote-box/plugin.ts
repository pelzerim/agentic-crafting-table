import * as z from 'zod/v4';
import type { McpToolContribution, PluginDefinitionsModule } from '../../../../packages/plugin-sdk/host.ts';
import { BOX_SIZE_NAMES, MAXIMUM_DISK_GB } from '../../../../packages/remote-boxes/sizes.ts';

export const BOXES_OPERATION = 'box.boxes';
const OWN_BOX_ONLY = 'Only an agent launched from the table on a box has a box of its own.';
const SETUP_AGENT_ONLY = 'Only the setup agent the app started for a box has a box to set up.';
/** A tool on the box the calling agent runs on: the box comes from the agent's own item, never from its input. */
const ownBoxTool = (name: string, operation: string, description: string, inputSchema: z.ZodObject<z.ZodRawShape>, annotations: McpToolContribution['annotations'], requiresAgent = OWN_BOX_ONLY): McpToolContribution => ({
  name, description, inputSchema, annotations, requiresAgent,
  request: (input, binding) => ({ action: BOXES_OPERATION, nodeId: binding.agentNodeId ?? '', arguments: { operation, ...input, agentNodeId: binding.agentNodeId ?? '' } }),
});

const plugin: PluginDefinitionsModule = {
  runtimeOperations: [{ id: BOXES_OPERATION, description: 'Read the boxes and their configuration (list, status, configuration). Creating, starting, stopping, resizing, growing, switching spot and on demand, terminating and connecting are the person’s.',
    agentPolicy: { operations: { list: 'allow', status: 'allow', configuration: 'allow',
      'own-status': { redirect: 'Read your own box with box_status.' }, 'own-resize': { redirect: 'Resize your own box with box_resize.' },
      'own-grow': { redirect: 'Grow your own box’s disk with box_disk_grow.' }, 'own-idle': { redirect: 'Set your own box’s idle time with box_idle_set.' },
      'setup-status': { redirect: 'Read the box you set up with box_setup_status.' }, 'setup-retry': { redirect: 'Try the box again with box_setup_retry.' },
      'setup-use-subnets': { redirect: 'Name the subnets with box_setup_use_subnets.' } }, otherwise: 'humanOnly' } }],
  mcpTools: [
    ownBoxTool('box_status', 'own-status', 'Read the box you run on: its size, spot or on demand, disk size, used and free, idle time and minutes until it stops itself (while a goal runs or the person watches, the idle time counts from when that ends, which idleStopWaitsFor names), round trip to the person’s computer, and the limits the person set for your changes.', z.object({}).strict(), { readOnlyHint: true, openWorldHint: false }),
    ownBoxTool('box_resize', 'own-resize', 'Change the size of the box you run on, up to the largest size the person allows agents. The box stops for it (on spot its disk moves to a new machine): your process ends meanwhile, and with a goal the box supervisor starts you again and the goal continues. Refused while another operation runs on the box.',
      z.object({ size: z.enum(BOX_SIZE_NAMES).describe('small 2 vCPU 8 GB, medium 4/16, large 8/32, xlarge 16/64, xxlarge 32/128.') }).strict(), { readOnlyHint: false, destructiveHint: false, openWorldHint: true }),
    ownBoxTool('box_disk_grow', 'own-grow', 'Grow the disk of the box you run on while it runs, up to the largest disk the person allows agents. It never shrinks.',
      z.object({ diskGb: z.number().int().min(20).max(MAXIMUM_DISK_GB).describe('The new size in GB, larger than the current one.') }).strict(), { readOnlyHint: false, destructiveHint: false, openWorldHint: true }),
    ownBoxTool('box_idle_set', 'own-idle', 'Set how long the box you run on waits without input, output, a running goal or a watching client before it stops itself, up to the longest idle time the person allows agents.',
      z.object({ minutes: z.number().int().min(1).max(7 * 24 * 60) }).strict(), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
    ownBoxTool('box_setup_status', 'setup-status', 'Read the box you set up as the app holds it: its state, the operation under way and its step, the failed step and its error, what the last attempt did, where it is placed, its size, price, disk, region and profile, and the subnets boxes use.',
      z.object({}).strict(), { readOnlyHint: true, openWorldHint: false }, SETUP_AGENT_ONLY),
    ownBoxTool('box_setup_retry', 'setup-retry', 'Run the box\'s failed operation again through the app (or connect it), once you fixed the cause, and answer how it ended or the new error. A long one is answered as still running; read box_setup_status then.',
      z.object({}).strict(), { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, SETUP_AGENT_ONLY),
    ownBoxTool('box_setup_use_subnets', 'setup-use-subnets', 'Name the subnets boxes of this installation are made in instead of the default network\'s: subnets of one network whose machines get a public address. An empty list is the default network again.',
      z.object({ subnetIds: z.array(z.string().max(64)).max(16).describe('Subnet ids of one network, such as subnet-0123abcd.') }).strict(), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, SETUP_AGENT_ONLY),
  ],
  agentGuide: [{ id: 'box.guide', text: `On a box: box_status, box_resize, box_disk_grow and box_idle_set act on the box you run on, within the person’s limits. Register a PR you open there with workspace_apply item.add {id, resourceId: new UUIDs, pluginId, data:{url}, links:[{agent:true,kind:"reference"}]} and nothing more: pluginId github.pull-request for a pull request URL, github.issue for an issue URL, web.link for any other page; other changes to the map, links and workspace_create_item are refused there. The supervisor and tmux are not yours to stop; commits there are unsigned. A full disk: docker image prune -a --filter until=168h.` }],
};
export default plugin;
