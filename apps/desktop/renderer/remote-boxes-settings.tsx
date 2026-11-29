import { useEffect, useState } from 'react';
import { BOX_SIZE_NAMES } from '../../../packages/remote-boxes/sizes.ts';
import type { BoxSize } from '../../../packages/remote-boxes/sizes.ts';
import { TERMINATE_MESSAGE, boxMenuEntries, boxReadText, fellBackText, setupAgentControl, setupAgentLine } from '../../../src/resource-plugins/items/remote-box/card.ts';
import type { BoxView } from '../../../src/resource-plugins/items/remote-box/card.ts';
import { marketLabel, sizeLabel } from '../../../src/resource-plugins/items/remote-box/start-form.ts';
import { costDetail, costLine } from '../../../packages/remote-boxes/cost.ts';
import { agentChangeLimitsText } from '../../../src/resource-plugins/items/remote-box/agent-limits.ts';
import { Chip, EmptyState, InlineConfirm, ListItem, Note, SettingRow, SettingsList, SettingsPage, SettingsSection } from './settings-ui.tsx';
import { runBoxes, useBoxes } from './use-boxes.ts';

interface Configuration { profile?: string; region?: string; instanceProfile?: string; size: BoxSize; diskGb: number; idleHours: number; market: 'spot' | 'on-demand'; interruptionWaitMinutes: number; maxRunHours?: number; whenSpotHasNoCapacity: 'on-demand' | 'wait';
  subnetIds?: string[]; whenSetupFails: 'setup-agent' | 'tell-me';
  transfer: { uncheckedSkills: string[]; instructions: boolean; repository: boolean }; remindStoppedDays: number | null;
  agentLimits: { largestSize: BoxSize; largestDiskGb: number; longestIdleHours: number } }
/** What this computer has that can go to a box: names and sources only. */
interface Offered { skills: { name: string; source: string }[]; instructions?: string }
interface Found { boxId: string; recorded: boolean; unknown: boolean; machines: { id: string; state: string }[]; disks: { id: string; sizeGb?: number }[] }

const since = (iso?: string) => iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
/** Running since, stopped since: what a box costs is mostly how long it runs and that its disk exists. */
const costFacts = (box: BoxView) => box.state === 'connected' || box.state === 'not connected' ? `running since ${since(box.stateSince)}`
  : box.state === 'stopped' ? `stopped since ${since(box.stateSince)}, its disk still costs` : box.state === 'interrupted' ? `interrupted since ${since(box.interruptedAt)}` : box.state;
const SizeSelect = ({ label, value, change }: { label: string; value: BoxSize; change(size: BoxSize): void }) =>
  <select aria-label={label} value={value} onChange={event => change(event.target.value as BoxSize)}>{BOX_SIZE_NAMES.map(size => <option key={size} value={size}>{sizeLabel(size)}</option>)}</select>;

/** Settings → Remote boxes (BOX-CONFIG-01, BOX-COST-03): the account the boxes are made in, the defaults of a new box, how
 * far agents may change their own box, and every box with its state, cost facts and the person's actions. */
export function RemoteBoxesSettings({ hidden, openSecrets }: { hidden: boolean; openSecrets(): void }) {
  const [configuration, setConfiguration] = useState<Configuration>(), [account, setAccount] = useState({ profile: '', region: '', instanceProfile: '' });
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [terminating, setTerminating] = useState<string>(), [found, setFound] = useState<Found[]>();
  const [offered, setOffered] = useState<Offered>();
  const [changes, setChanges] = useState<Record<string, { size?: BoxSize; diskGb?: number; idleHours?: number }>>({});
  const { boxes, refresh } = useBoxes(!hidden);
  useEffect(() => {
    if (hidden) return;
    void Promise.all([runBoxes({ operation: 'configuration' }), runBoxes({ operation: 'account-defaults' }).catch(() => ({}))]).then(([value, offered]) => {
      const saved = value as Configuration, defaults = offered as Partial<typeof account>; setConfiguration(saved);
      setAccount({ profile: saved.profile ?? defaults.profile ?? '', region: saved.region ?? defaults.region ?? '', instanceProfile: saved.instanceProfile ?? defaults.instanceProfile ?? '' });
    }, failure => setError((failure as Error).message));
    void runBoxes({ operation: 'transfer-sources' }).then(result => setOffered(result as Offered), failure => setError((failure as Error).message));
  }, [hidden]);
  const act = async (input: Record<string, unknown>) => {
    setBusy(true); setError('');
    try { const result = await runBoxes(input); refresh(); return result; } catch (failure) { setError((failure as Error).message); return undefined; } finally { setBusy(false); }
  };
  const configure = async (patch: Record<string, unknown>) => { const saved = await act({ operation: 'configure', ...patch }); if (saved) setConfiguration(saved as Configuration); };
  // A tick shows at once; the saved configuration that comes back replaces it.
  const transfer = (patch: Partial<Configuration['transfer']>) => { setConfiguration(old => old && { ...old, transfer: { ...old.transfer, ...patch } }); void configure({ transfer: patch }); };
  const unchecked = new Set(configuration?.transfer.uncheckedSkills ?? []);
  const change = (id: string) => changes[id] ?? {}, setChange = (id: string, patch: { size?: BoxSize; diskGb?: number; idleHours?: number }) => setChanges(old => ({ ...old, [id]: { ...old[id], ...patch } }));
  const listed = boxes.filter(box => box.state !== 'gone');
  return <SettingsPage id="Remote boxes" title="Remote boxes" hidden={hidden}
    description="Machines in your own cloud account that agents run on. The app reaches them with the profile and region below; it never makes roles or policies. Every box and every change to one is yours: agents may only change the box they run on, within the limits you set here.">
    {error && <p role="alert">{error}</p>}
    <SettingsSection label="Account" description="As you type them for the provider's command line. Until you save, the fields offer this computer's command line profile, its region and the instance profile the provider's quick setup makes; Save account makes them the ones boxes use.">
      <SettingRow label="Profile" description="The command line profile boxes are made and reached with."><input type="text" aria-label="Box profile" spellCheck={false} autoComplete="off" value={account.profile} onChange={event => setAccount(old => ({ ...old, profile: event.target.value }))} /></SettingRow>
      <SettingRow label="Region" description="Choose one close to you: typing on a box feels like this computer under about 30 ms."><input type="text" aria-label="Box region" spellCheck={false} autoComplete="off" value={account.region} onChange={event => setAccount(old => ({ ...old, region: event.target.value }))} /></SettingRow>
      <SettingRow label="Instance profile" description="An instance profile the account already has, with remote session access and no further rights."><input type="text" aria-label="Box instance profile" spellCheck={false} autoComplete="off" value={account.instanceProfile} onChange={event => setAccount(old => ({ ...old, instanceProfile: event.target.value }))} /></SettingRow>
      <SettingRow label=""><button type="button" disabled={busy} onClick={() => { void configure(Object.fromEntries(Object.entries(account).filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]))); }}>Save account</button></SettingRow>
      {configuration && <SettingRow label="Subnets" description="Empty: boxes are made in the account's default network. Name subnets of one network, separated by spaces or commas, to make boxes there instead; their machines need a public address for outbound traffic. A box's setup agent may set them too.">
        <input type="text" aria-label="Box subnets" spellCheck={false} autoComplete="off" placeholder="The default network" defaultValue={(configuration.subnetIds ?? []).join(', ')} key={`subnets-${(configuration.subnetIds ?? []).join(',')}`}
          onBlur={event => { const subnetIds = event.target.value.split(/[\s,]+/).filter(Boolean); if (subnetIds.join(',') !== (configuration.subnetIds ?? []).join(',')) void configure({ subnetIds }); }} /></SettingRow>}
    </SettingsSection>
    {configuration && <SettingsSection label="New boxes" description="What the start form offers for a new box. Creating a box makes its values the next defaults.">
      <SettingRow label="Size"><SizeSelect label="Default box size" value={configuration.size} change={size => { void configure({ size }); }} /></SettingRow>
      <SettingRow label="Price" description="Spot is cheaper; an interrupted spot box keeps its disk and comes back with it.">
        <select aria-label="Default box price" value={configuration.market} onChange={event => { void configure({ market: event.target.value }); }}><option value="spot">Spot</option><option value="on-demand">On demand</option></select></SettingRow>
      <SettingRow label="When spot has no capacity" description="Use on demand: a spot box that finds no capacity, made new or moving its disk, runs on demand at the on-demand price and says so. Wait and tell me: it fails with the reason.">
        <select aria-label="When spot has no capacity" value={configuration.whenSpotHasNoCapacity} onChange={event => { void configure({ whenSpotHasNoCapacity: event.target.value }); }}><option value="on-demand">Use on demand</option><option value="wait">Wait and tell me</option></select></SettingRow>
      <SettingRow label="When setting up a box fails" description="Let a setup agent fix it: when creating, starting or connecting a box fails, a Claude agent on this computer, kept off the map, looks for the cause in your account with your profile, without asking before it acts, fixes it and tries again; Show box setup agent puts it on the map. Tell me: the box shows the failure and waits for you.">
        <select aria-label="When setting up a box fails" value={configuration.whenSetupFails} onChange={event => { void configure({ whenSetupFails: event.target.value }); }}><option value="setup-agent">Let a setup agent fix it</option><option value="tell-me">Tell me</option></select></SettingRow>
      <SettingRow label="Remind me about a box stopped for (days)" description="One reminder per box on its row below, when it has been stopped that long: its disk still costs. Keep asks again after as many days. Empty is off.">
        <input type="number" aria-label="Remind me about a box stopped for days" min={1} max={365} step={1} placeholder="Off" defaultValue={configuration.remindStoppedDays ?? ''} key={`remind-${configuration.remindStoppedDays ?? 'off'}`}
          onBlur={event => { const value = event.target.value.trim() === '' ? null : Number(event.target.value); if (value !== configuration.remindStoppedDays) void configure({ remindStoppedDays: value }); }} /></SettingRow>
      <SettingRow label="Disk (GB)"><input type="number" aria-label="Default box disk in GB" min={20} max={16384} step={1} defaultValue={configuration.diskGb} key={`disk-${configuration.diskGb}`} onBlur={event => { const value = Number(event.target.value); if (value !== configuration.diskGb) void configure({ diskGb: value }); }} /></SettingRow>
      <SettingRow label="Stops itself after (hours idle)"><input type="number" aria-label="Default box idle hours" min={0.1} max={168} step={0.1} defaultValue={configuration.idleHours} key={`idle-${configuration.idleHours}`} onBlur={event => { const value = Number(event.target.value); if (value !== configuration.idleHours) void configure({ idleHours: value }); }} /></SettingRow>
      <SettingRow label="Stop a box after it has run for (hours)" description="Whatever it is doing, also with a goal running: the app stops it through the provider while the app runs, and checks at every start and connect. Empty is off.">
        <input type="number" aria-label="Stop a box after it has run for hours" min={0.5} max={720} step={0.5} placeholder="Off" defaultValue={configuration.maxRunHours ?? ''} key={`run-${configuration.maxRunHours ?? 'off'}`}
          onBlur={event => { const value = event.target.value.trim() === '' ? null : Number(event.target.value); if ((value ?? undefined) !== configuration.maxRunHours) void configure({ maxRunHours: value }); }} /></SettingRow>
      <SettingRow label="Wait for an interrupted spot box (minutes)" description="After this the app moves its disk to another machine type, then to on demand."><input type="number" aria-label="Interruption wait in minutes" min={1} max={1440} step={1} defaultValue={configuration.interruptionWaitMinutes} key={`wait-${configuration.interruptionWaitMinutes}`} onBlur={event => { const value = Number(event.target.value); if (value !== configuration.interruptionWaitMinutes) void configure({ interruptionWaitMinutes: value }); }} /></SettingRow>
    </SettingsSection>}
    {configuration && <SettingsSection label="What goes to a box" description="Copied to every box when it is set up. Only names and sources are shown here, never contents; nothing is reviewed per box.">
      <SettingRow label="Repository" description="The repository of the agent's working folder: its remote without any sign-in, and its branch."><input type="checkbox" aria-label="Send the repository" checked={configuration.transfer.repository} onChange={event => transfer({ repository: event.target.checked })} /></SettingRow>
      <SettingRow label="Instructions file" description={offered?.instructions ? `Your standing instructions, ${offered.instructions}. It can name private systems.` : 'You have no standing instructions file.'}>
        <input type="checkbox" aria-label="Send the instructions file" checked={configuration.transfer.instructions} onChange={event => transfer({ instructions: event.target.checked })} /></SettingRow>
      <SettingRow label="Skills" description="Every skill goes, also one you add later, unless you untick it. Files that can hold sign-ins or keys never go.">
        <span className="terminal-goal-actions"><button type="button" disabled={busy || !offered?.skills.length} onClick={() => transfer({ uncheckedSkills: [] })}>All</button>
          <button type="button" disabled={busy || !offered?.skills.length} onClick={() => transfer({ uncheckedSkills: [...new Set([...configuration.transfer.uncheckedSkills, ...(offered?.skills ?? []).map(skill => skill.name)])] })}>None</button></span></SettingRow>
      {offered && (offered.skills.length ? offered.skills.map(skill => <SettingRow key={skill.name} label={skill.name} description={skill.source}>
        <input type="checkbox" aria-label={`Send skill ${skill.name}`} checked={!unchecked.has(skill.name)}
          onChange={event => transfer({ uncheckedSkills: event.target.checked ? configuration.transfer.uncheckedSkills.filter(name => name !== skill.name) : [...configuration.transfer.uncheckedSkills, skill.name] })} /></SettingRow>)
        : <Note>No skills were found on this computer.</Note>)}
      <SettingRow label="Secrets" description="A secret goes to a box when you grant it to the box's agent or its project; the grant is the choice."><button type="button" onClick={openSecrets}>Settings → Secrets</button></SettingRow>
    </SettingsSection>}
    {configuration && <SettingsSection label="Agents may change their box up to" description={`An agent on a box may resize it, grow its disk and set its idle time with its box tools, up to these limits; beyond them it asks you. It never creates, starts or terminates a box. ${agentChangeLimitsText}`}>
      <SettingRow label="Largest size"><SizeSelect label="Largest size for agents" value={configuration.agentLimits.largestSize} change={largestSize => { void configure({ agentLimits: { largestSize } }); }} /></SettingRow>
      <SettingRow label="Largest disk (GB)"><input type="number" aria-label="Largest disk for agents in GB" min={20} max={16384} step={1} defaultValue={configuration.agentLimits.largestDiskGb} key={`ldisk-${configuration.agentLimits.largestDiskGb}`} onBlur={event => { const value = Number(event.target.value); if (value !== configuration.agentLimits.largestDiskGb) void configure({ agentLimits: { largestDiskGb: value } }); }} /></SettingRow>
      <SettingRow label="Longest idle time (hours)"><input type="number" aria-label="Longest idle time for agents in hours" min={0.1} max={168} step={0.1} defaultValue={configuration.agentLimits.longestIdleHours} key={`lidle-${configuration.agentLimits.longestIdleHours}`} onBlur={event => { const value = Number(event.target.value); if (value !== configuration.agentLimits.longestIdleHours) void configure({ agentLimits: { longestIdleHours: value } }); }} /></SettingRow>
    </SettingsSection>}
    <SettingsSection label="Boxes" bare>
      <SettingsList label="Boxes">
        {!listed.length && <EmptyState title="No boxes">Start an agent with Runs on: New box to make one.</EmptyState>}
        {listed.map(box => {
          const entries = boxMenuEntries(box), off = (id: string) => entries.find(entry => entry.id === id)?.disabled ?? true, edit = change(box.id);
          return <ListItem key={box.id} data-box-id={box.id} title={`Box ${box.id.slice(0, 8)}`}
            chip={<Chip tone={box.state === 'connected' ? 'ok' : box.operation ? 'pending' : box.failed ? 'error' : 'neutral'}>{box.operation ? box.operation.kind : box.state}</Chip>}
            meta={<small>{sizeLabel(box.size)} · {marketLabel(box.market)} · {box.diskGb} GB disk · stops after {Math.round(box.idleMinutes / 6) / 10} hours idle · {costFacts(box)}{box.costEstimate ? <> · <span className="box-cost" title={costDetail(box.costEstimate)}>{costLine(box.costEstimate)}</span></> : null}{box.region ? ` · ${box.region}` : ''}{fellBackText(box) ? <><br /><span>{fellBackText(box)}</span></> : null}{boxReadText(box) ? <><br /><span role="status">{boxReadText(box)}</span></> : null}{box.error ? <><br /><span role="alert">{box.error}</span></> : box.lastFailure ? <><br /><span>Last failure, {box.lastFailure.kind}{box.lastFailure.step ? ` at ${box.lastFailure.step}` : ''}: {box.lastFailure.error}</span></> : null}{setupAgentLine(box) ? <><br /><span role="status">{setupAgentLine(box)}</span></> : null}{box.stoppedReminder ? <><br /><span role="status">{box.stoppedReminder.text}</span></> : null}</small>}
            actions={terminating !== box.id && <>
              {entries.some(entry => entry.id === 'start') ? <button type="button" disabled={busy || off('start')} onClick={() => { void act({ operation: 'start', boxId: box.id }); }}>Start</button>
                : <button type="button" disabled={busy || off('stop')} onClick={() => { void act({ operation: 'stop', boxId: box.id }); }}>Stop</button>}
              <SizeSelect label={`Size of box ${box.id.slice(0, 8)}`} value={edit.size ?? box.size} change={size => setChange(box.id, { size })} />
              <button type="button" disabled={busy || off('resize…') || (edit.size ?? box.size) === box.size} onClick={() => { void act({ operation: 'resize', boxId: box.id, size: edit.size }); }}>Change size</button>
              <input type="number" aria-label={`Disk of box ${box.id.slice(0, 8)} in GB`} min={box.diskGb} max={16384} step={1} value={edit.diskGb ?? box.diskGb} onChange={event => setChange(box.id, { diskGb: Number(event.target.value) })} />
              <button type="button" disabled={busy || off('grow…') || (edit.diskGb ?? box.diskGb) <= box.diskGb} onClick={() => { void act({ operation: 'grow', boxId: box.id, diskGb: edit.diskGb }); }}>Grow disk</button>
              <input type="number" aria-label={`Idle hours of box ${box.id.slice(0, 8)}`} min={0.1} max={168} step={0.1} value={edit.idleHours ?? Math.round(box.idleMinutes / 6) / 10} onChange={event => setChange(box.id, { idleHours: Number(event.target.value) })} />
              <button type="button" disabled={busy || off('idle…') || edit.idleHours === undefined} onClick={() => { void act({ operation: 'idle', boxId: box.id, minutes: Math.max(1, Math.round((edit.idleHours ?? 1) * 60)) }); }}>Set idle time</button>
              {box.failed && <button type="button" disabled={busy || Boolean(box.operation)} onClick={() => { void act({ operation: 'retry', boxId: box.id }); }}>Retry {box.failed.kind}</button>}
              {setupAgentControl(box) && <button type="button" disabled={busy} onClick={() => { void act({ operation: setupAgentControl(box)!.operation, boxId: box.id }); }}>{setupAgentControl(box)!.label}</button>}
              {box.stoppedReminder && <><button type="button" className="settings-danger" disabled={busy} onClick={() => setTerminating(box.id)}>Terminate box…</button>
                <button type="button" disabled={busy} onClick={() => { void act({ operation: 'keep-stopped', boxId: box.id }); }}>Keep</button></>}
              <button type="button" className="settings-danger" disabled={busy} onClick={() => setTerminating(box.id)}>Terminate…</button>
            </>}>
            {terminating === box.id && <InlineConfirm confirmLabel="Terminate box" keepLabel="Keep the box" busy={busy} cancel={() => setTerminating(undefined)}
              message={<><b>Terminate box {box.id.slice(0, 8)}?</b> {TERMINATE_MESSAGE}</>} confirm={() => { void act({ operation: 'terminate', boxId: box.id }).then(() => setTerminating(undefined)); }} />}
          </ListItem>;
        })}
      </SettingsList>
    </SettingsSection>
    <SettingsSection label="Found in the account" description="Every box the app made carries its tags, so it can be found without this computer's records. One that is not this installation's is shown as unknown and is not changed from here.">
      <SettingRow label="Look for boxes by tag" description="Asks the provider once; nothing changes."><button type="button" disabled={busy} onClick={() => { void act({ operation: 'inventory' }).then(result => { if (result) setFound(result as Found[]); }); }}>Look now</button></SettingRow>
      {found && (found.length ? found.map(entry => <SettingRow key={entry.boxId} label={`Box ${entry.boxId.slice(0, 8)}`}
        description={`${entry.unknown ? 'Unknown: not this installation\'s, not changed from here' : 'This installation\'s'} · ${entry.machines.length} machine${entry.machines.length === 1 ? '' : 's'} (${entry.machines.map(machine => machine.state).join(', ') || 'none'}) · ${entry.disks.length} disk${entry.disks.length === 1 ? '' : 's'}`} />)
        : <Note>No box was found by its tags.</Note>)}
    </SettingsSection>
  </SettingsPage>;
}
