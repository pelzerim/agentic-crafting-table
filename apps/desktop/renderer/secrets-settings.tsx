import { useEffect, useState } from 'react';
import { Chip, EmptyState, InlineConfirm, ListItem, Note, SettingRow, SettingsList, SettingsPage, SettingsSection } from './settings-ui.tsx';
import type { RowStatus } from './settings-ui.tsx';
import { Segmented } from './ui/segmented.tsx';
import { shownArguments } from '../../../src/agents/command-text.ts';
import { SECRET_PRESETS } from '../../../packages/core/secret-names.ts';

type Source = { kind: 'keychain' } | { kind: 'command'; argv: string[]; confirmed: boolean };
type Grant = { kind: 'project' | 'agent'; nodeId: string };
interface SecretRow { id: string; name: string; note: string; source: Source; grants: Grant[] }
interface Target extends Grant { title: string }
interface Request { id: string; nodeId: string; name: string; reason: string; title: string }
interface Waiting { nodeId: string; title: string; projectTitle: string }
interface Listing { secrets: SecretRow[]; targets: Target[]; requests: Request[]; waiting: Waiting[] }

const run = (input: Record<string, unknown>) => window.craftingTable.runtimeRun({ action: 'secrets', nodeId: 'secrets', arguments: input as never });
const Arguments = ({ argv }: { argv: readonly string[] }) => <span className="platform-review-argv">{shownArguments(argv).map((token, index) => <code key={index}>{token}</code>)}</span>;
const argumentLines = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
const targetKey = (target: Grant) => `${target.kind}:${target.nodeId}`;

/** A new value or command for a secret. The value lives in this field only until it is sent once. */
function SourceForm({ initial, submitLabel, busy, submit, cancel }: { initial: { kind: 'keychain' | 'command'; argv?: string[] }; submitLabel: string; busy: boolean;
  submit(source: { kind: 'keychain'; value: string } | { kind: 'command'; argv: string[] }): Promise<boolean>; cancel?(): void }) {
  const [kind, setKind] = useState(initial.kind), [value, setValue] = useState(''), [command, setCommand] = useState((initial.argv ?? []).join('\n'));
  const ready = kind === 'keychain' ? value.length > 0 : argumentLines(command).length > 0;
  return <div className="secret-source">
    <Segmented<'keychain' | 'command'> label="Source" value={kind} change={setKind} options={[{ value: 'keychain', label: 'Value' }, { value: 'command', label: 'Command' }]} />
    {kind === 'keychain'
      ? <label>Value<input type="password" autoComplete="off" spellCheck={false} value={value} onChange={event => setValue(event.target.value)} />
        <small>Kept in the keychain and not shown again, here or anywhere in the app. One line, at most 4 KB; for a multi-line value such as a key file, use a command that prints it.</small></label>
      : <label>Command<textarea rows={3} spellCheck={false} value={command} onChange={event => setCommand(event.target.value)} placeholder={'gh\nauth\ntoken'} />
        <small>One argument per line. It runs without a shell on this computer each time an agent with this secret starts; its output is the value. You review it before it first runs.</small></label>}
    <span className="settings-confirm-actions">
      {cancel && <button type="button" disabled={busy} onClick={cancel}>Cancel</button>}
      <button type="button" data-solid disabled={busy || !ready} onClick={async () => {
        if (await submit(kind === 'keychain' ? { kind, value } : { kind, argv: argumentLines(command) })) setValue('');
      }}>{submitLabel}</button>
    </span>
  </div>;
}

/** The exact argument list of a command that has not run yet; nothing runs until the person accepts it. */
function CommandReview({ secret, busy, confirm }: { secret: SecretRow & { source: { kind: 'command' } }; busy: boolean; confirm(): void }) {
  return <div className="settings-card platform-review" role="group" aria-label={`Review the command of ${secret.name}`}>
    <p><b>Review before it runs</b> The command of {secret.name} runs as you, without a shell, each time an agent with this secret starts:</p>
    <p><Arguments argv={secret.source.argv} /></p>
    <Note>Its standard output becomes the value of {secret.name}. Nothing from this command has run yet.</Note>
    <span className="settings-confirm-actions"><button type="button" data-solid disabled={busy} onClick={confirm}>Let it run</button></span>
  </div>;
}

/** Settings → Secrets (SECRET-03). Every action applies at once; a value goes to the workspace service once and never comes back. */
export function SecretsSettings({ hidden }: { hidden: boolean }) {
  const [listing, setListing] = useState<Listing>(), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<string, RowStatus>>({}), [changing, setChanging] = useState<string>(), [removing, setRemoving] = useState<string>();
  const [granting, setGranting] = useState<Record<string, string>>({}), [answers, setAnswers] = useState<Record<string, string>>({});
  const [name, setName] = useState(''), [note, setNote] = useState(''), [preset, setPreset] = useState<typeof SECRET_PRESETS[number]>(), [addStatus, setAddStatus] = useState<RowStatus>();
  const refresh = () => run({ operation: 'list' }).then(value => { setListing(value as Listing); setError(''); }, failure => setError((failure as Error).message));
  useEffect(() => { if (!hidden) void refresh(); }, [hidden]);
  const act = async (input: Record<string, unknown>) => {
    setBusy(true); setError('');
    try { setListing(await run(input) as Listing); return true; } catch (failure) { setError((failure as Error).message); return false; } finally { setBusy(false); }
  };
  const title = (grant: Grant) => listing?.targets.find(target => targetKey(target) === targetKey(grant))?.title ?? 'Removed item';
  const check = async (secret: SecretRow) => {
    setChecks(old => ({ ...old, [secret.id]: { tone: 'pending', text: 'Reading…' } }));
    try {
      const result = await run({ operation: 'check', secretId: secret.id }) as { resolved: boolean; reason?: string };
      setChecks(old => ({ ...old, [secret.id]: result.resolved ? { tone: 'ok', text: 'Resolved' } : { tone: 'error', text: `Not resolved: ${result.reason}` } }));
    } catch (failure) { setChecks(old => ({ ...old, [secret.id]: { tone: 'error', text: (failure as Error).message } })); }
  };
  return <SettingsPage id="Secrets" title="Secrets" hidden={hidden}
    description="Environment variables your agents get. A secret is given to a project or to one agent and reaches its sessions from their next launch. The app keeps names and where each value comes from; a value you type is kept in the keychain and is never shown again. A grant decides what an agent is given; it does not stop a command an agent runs as you from reading the keychain or another process's environment.">
    {error && <p role="alert">{error}</p>}
    {Boolean(listing?.requests.length) && <SettingsSection label="Asked for by agents" description="Granting gives the chosen secret to that agent from its next launch. The agent never receives a value through its tools.">
      {listing!.requests.map(request => <SettingRow key={request.id} label={`${request.title} asks for ${request.name}`} description={request.reason}>
        <select aria-label={`Secret for ${request.title}`} value={answers[request.id] ?? listing!.secrets.find(secret => secret.name === request.name)?.id ?? ''} onChange={event => setAnswers(old => ({ ...old, [request.id]: event.target.value }))}>
          <option value="">Choose a secret…</option>
          {listing!.secrets.map(secret => <option key={secret.id} value={secret.id}>{secret.name}</option>)}
        </select>
        <button type="button" disabled={busy || !(answers[request.id] ?? listing!.secrets.find(secret => secret.name === request.name)?.id)}
          onClick={() => { void act({ operation: 'answer', requestId: request.id, secretId: answers[request.id] ?? listing!.secrets.find(secret => secret.name === request.name)!.id }); }}>Grant</button>
        {!listing!.secrets.some(secret => secret.name === request.name) && <button type="button" disabled={busy} onClick={() => { setName(request.name); setPreset(undefined); }}>Add {request.name}…</button>}
        <button type="button" disabled={busy} onClick={() => { void act({ operation: 'answer', requestId: request.id }); }}>Refuse</button>
      </SettingRow>)}
    </SettingsSection>}
    {Boolean(listing?.waiting.length) && <SettingsSection label="Moved by an agent" description="These agents are in a project they were not put in by you, so they get no project secrets until you let them, or move them yourself.">
      {listing!.waiting.map(entry => <SettingRow key={entry.nodeId} label={entry.title} description={`Now in ${entry.projectTitle}`}>
        <button type="button" disabled={busy} onClick={() => { void act({ operation: 'place', nodeId: entry.nodeId }); }}>Give it this project’s secrets</button>
      </SettingRow>)}
    </SettingsSection>}
    <SettingsSection label="Secrets" bare>
      <SettingsList label="Secrets">
        {!listing && <EmptyState title="Reading secrets…" />}
        {listing && !listing.secrets.length && <EmptyState title="No secrets">Add one below, then give it to a project or an agent.</EmptyState>}
        {listing?.secrets.map(secret => {
          const unconfirmed = secret.source.kind === 'command' && !secret.source.confirmed;
          const choices = listing.targets.filter(target => !secret.grants.some(grant => targetKey(grant) === targetKey(target)));
          return <ListItem key={secret.id} data-secret-id={secret.id} title={<code>{secret.name}</code>}
            chip={<Chip tone={unconfirmed ? 'pending' : 'neutral'}>{secret.source.kind === 'keychain' ? 'Keychain value' : unconfirmed ? 'Command, not reviewed' : 'Command'}</Chip>}
            meta={<small>{secret.note && <>{secret.note}<br /></>}{secret.source.kind === 'command' && <><Arguments argv={secret.source.argv} /><br /></>}
              {secret.grants.length ? secret.grants.map(grant => <span key={targetKey(grant)} className="secret-grant">{grant.kind === 'project' ? 'Project' : 'Agent'} {title(grant)}
                <button type="button" className="settings-quiet" disabled={busy} aria-label={`Withdraw ${secret.name} from ${title(grant)}`} onClick={() => { void act({ operation: 'withdraw', secretId: secret.id, ...grant }); }}>Withdraw</button></span>)
                : 'Not given to any project or agent'}
              {checks[secret.id] && <><br /><span role="status" data-tone={checks[secret.id].tone}>{checks[secret.id].text}</span></>}</small>}
            actions={removing !== secret.id && <>
              <select aria-label={`Give ${secret.name} to`} value={granting[secret.id] ?? ''} disabled={busy || !choices.length} onChange={event => setGranting(old => ({ ...old, [secret.id]: event.target.value }))}>
                <option value="">Give to…</option>
                {choices.map(target => <option key={targetKey(target)} value={targetKey(target)}>{target.kind === 'project' ? 'Project' : 'Agent'}: {target.title}</option>)}
              </select>
              <button type="button" disabled={busy || !granting[secret.id]} onClick={() => {
                const [kind, ...rest] = granting[secret.id].split(':');
                void act({ operation: 'grant', secretId: secret.id, kind, nodeId: rest.join(':') }).then(done => { if (done) setGranting(old => ({ ...old, [secret.id]: '' })); });
              }}>Give</button>
              <button type="button" disabled={busy || unconfirmed} onClick={() => { void check(secret); }}>Re-read</button>
              <button type="button" disabled={busy} onClick={() => setChanging(changing === secret.id ? undefined : secret.id)}>Change…</button>
              <button type="button" className="settings-danger" disabled={busy} onClick={() => setRemoving(secret.id)}>Remove…</button>
            </>}>
            {unconfirmed && <CommandReview secret={secret as SecretRow & { source: { kind: 'command' } }} busy={busy} confirm={() => { void act({ operation: 'confirm', secretId: secret.id, argv: (secret.source as { argv: string[] }).argv }); }} />}
            {changing === secret.id && <SourceForm initial={secret.source.kind === 'command' ? { kind: 'command', argv: secret.source.argv } : { kind: 'keychain' }} submitLabel="Save source" busy={busy}
              cancel={() => setChanging(undefined)} submit={async source => { const done = await act({ operation: 'update', secretId: secret.id, source }); if (done) setChanging(undefined); return done; }} />}
            {removing === secret.id && <InlineConfirm confirmLabel="Remove secret" busy={busy} cancel={() => setRemoving(undefined)}
              message={`Remove ${secret.name}? Agents lose it from their next launch${secret.source.kind === 'keychain' ? ', and its value is deleted from the keychain' : ''}.`}
              confirm={() => { void act({ operation: 'remove', secretId: secret.id }).then(done => { if (done) setRemoving(undefined); }); }} />}
          </ListItem>;
        })}
      </SettingsList>
    </SettingsSection>
    <SettingsSection label="Add a secret">
      <SettingRow label="Start from" description="Fills in a name and a suggested source; change either before adding.">
        {SECRET_PRESETS.map(entry => <button key={entry.name} type="button" disabled={busy} onClick={() => { setPreset(entry); setName(entry.name); setNote(entry.note); }}>{entry.label}</button>)}
      </SettingRow>
      <SettingRow label="Name" description="The environment variable agents see, such as DEPLOY_TOKEN." status={addStatus}>
        <input type="text" aria-label="Secret name" spellCheck={false} autoComplete="off" value={name} onChange={event => setName(event.target.value)} />
      </SettingRow>
      <SettingRow label="Note"><input type="text" aria-label="Secret note" value={note} onChange={event => setNote(event.target.value)} /></SettingRow>
      <SourceForm key={preset?.name ?? 'custom'} initial={preset?.source.kind === 'command' ? { kind: 'command', argv: preset.source.argv } : { kind: 'keychain' }} submitLabel="Add secret" busy={busy || !name.trim()}
        submit={async source => {
          setAddStatus({ tone: 'pending', text: 'Adding…' });
          const done = await act({ operation: 'add', name: name.trim(), note, source });
          setAddStatus(done ? { tone: 'ok', text: source.kind === 'command' ? `Added ${name.trim()}; review its command above` : `Added ${name.trim()}` } : undefined);
          if (done) { setName(''); setNote(''); setPreset(undefined); }
          return done;
        }} />
    </SettingsSection>
  </SettingsPage>;
}
