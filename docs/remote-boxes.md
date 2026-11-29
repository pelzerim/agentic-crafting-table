# Remote boxes

Status: plan; BOX-RUNTIME-01 … -04, the goals of section 8, the secrets of section 7a, the box lifecycle of sections 4, 4a and 5, the setup of section 7 and the map, settings and box tools of stage 6 are built (marked below); stage 6 awaits its live steps (19 … 24 of section 11a). The box lifecycle ran in four supervised live passes (section 11a); the setup of section 7 is proven against stand-ins only and awaits its live steps. `scripts/box-live.mjs` is the supervised live run. Rule ids (`BOX-…`) are for tests and reviews to point at. When a rule
is built it moves to the [product specification](specification.md) and is marked here.

## 1. Purpose

An agent on the map can run on a machine in the person's own cloud account instead of on their
computer. The first time such an agent is created the app creates the machine (a **box**), installs
what the agent needs, and starts the agent there. Opening the item shows the same terminal, status,
Needs me and history as a local agent. The agent can be given a **goal** and left alone: it keeps
working until a check command passes or a limit is reached, with the person's computer closed. A box
that nobody uses stops itself.

Only EC2 is built. Nothing outside `packages/remote-boxes` names EC2 or the `aws` tool.

## 2. Decisions taken

| Question | Decision | Why |
|---|---|---|
| Where the agent runs | The app's own session supervisor runs on the box | Status, recording, reconnect and Needs me work as for a local agent; the box keeps working alone |
| Who drives the loop | The supervisor on the box | The person's computer may sleep; every agent CLI gets the same loop |
| Typing lag | A region close to the person, measured, shown on the card | Under about 30 ms nobody feels it; no predicted echo |
| Reaching the box | SSH carried inside a Session Manager session, forwarding the supervisor's Unix socket | No open inbound port, no address to track (the address changes on every start), the socket and token protocol stays as it is |
| Setting the box up | A fixed base script, then a short-lived setup agent on the box working towards a check (`act-box doctor`) | The base must be the same every time; what a project needs differs and is found by an agent that is held to a check |
| Stopping on idle | A timer on the box shuts the machine down; the instance is created with "shutdown means stop" | Works with the computer closed and needs no cloud permission on the box |
| Size | Remembered defaults, changeable per agent, from the card and from an MCP tool | The person and the agent both change it quickly |
| Price | Spot by default, with the disk as the box's identity | An interrupted box comes back with the same disk and the goal continues |
| Secrets | One store in the app; an agent is granted secrets by name, wherever it runs | The same grant serves an agent on this computer and one on a box |
| Dev account answers (25 November 2026) | Session Manager access; the account's existing instance profile with no further rights; default 4 vCPU / 16 GB / 150 GB | The person's choices |

## 3. Lessons taken from the existing dev boxes

Read from the team's box tooling before planning. Each is a rule below.

1. Disks fill. 100 GB boxes with containers sat at 80–85 % and needed pruning by hand.
2. The public address changes on every start; anything that stores it goes stale.
3. A loop that decides "done" from a marker in a file spun to its iteration limit, twice. Done is
   what a check command says, nothing else.
4. "The loop is not running" was read as "the work is finished" while the agent had crashed half way.
5. A process started outside a login shell did not see the token; the agent exited after seconds.
6. A long-lived Claude token expires; the box then says "not logged in" and the loop burns iterations.
7. A very small machine died during unattended kernel upgrades.
8. An agent killed its own terminal multiplexer and with it the loop.
9. Boxes left running overnight were the main cost; stopped boxes still cost their disk.
10. Launching one instance type in one zone failed on capacity; a list of types and zones did not.
11. Commits made on a box are unsigned.

## 4. The box

- **BOX-CREATE-01** *(built against an in-memory account only; awaits the supervised live run, see the specification)* A box is one EC2 instance: Ubuntu 24.04 arm64 (image id read from the public
  parameter at launch), in the default network with a public address for outbound traffic
  and a security group with **no inbound rule**, metadata service version 2 only, root volume gp3,
  encrypted, "shutdown means stop".
- **BOX-CREATE-02** *(built against an in-memory account only; awaits the supervised live run, see the specification)* Tags on instance and volume: `act:box` (the box id), `act:item`, `act:workspace`
  (a hash, no names), `Name`. Every box the app created can be listed from the tags alone, with no
  local state.
- **BOX-CREATE-03** *(built against an in-memory account only; awaits the supervised live run, see the specification)* Launch walks a list of instance types of the chosen size across every zone and
  moves on only for capacity errors (lesson 10). *(Built, BOX-CREATE-05 in the specification: a spot
  launch with no capacity anywhere it may run continues on demand in the same operation, for a new box
  and for a disk move's replacement; the box says so on its card, in its view and in Settings; the
  person's "When spot has no capacity: use on-demand / wait and tell me", default use on-demand.)*
- **BOX-CREATE-04** *(built against an in-memory account only; awaits the supervised live run, see the specification)* The instance profile is one the account already has with Session Manager access.
  The app never creates roles or policies; it names the missing permission and stops.
- **BOX-CONFIG-01** *(built: model, operations and Settings → Remote boxes, BOX-SETTINGS-01 in the specification)* Box configuration: region, size (a named step: small 2 vCPU/8 GB, medium 4/16,
  large 8/32, xlarge 16/64, xxlarge 32/128, each mapped to a list of instance types), disk (default **150 GB**,
  lesson 1), idle hours (default **1**), instance profile name. Defaults live in Settings → Remote
  boxes. The values of the last box created become the defaults for the next (BOX-CONFIG-02).
- **BOX-CONFIG-02** *(built)* The last box's values become the next one's defaults.
- **BOX-CONFIG-03** *(built: the operations against the in-memory account, the agent's Session menu (BOX-MAP-04 in the specification) and the box tools)* Changing size: stop, change type, start. Changing disk: grow online and extend
  the filesystem, never shrink. Both from the card's menu and from MCP (section 9).
- **BOX-DISK-01** *(the box side built: log caps and the prune in the install step; the disk mark and guide text come later)* Container logs are capped, a daily prune removes unused images older than a week,
  and the card shows a disk mark above 80 %. The guide text for the agent names the prune command.
- **BOX-COST-01** *(built against an in-memory account only; awaits the supervised live run, see the specification)* A timer on the box checks every five minutes. The box is idle when no session has
  had input or output for the idle time, no goal is running, and no client is attached. Idle for the
  configured hours → `shutdown`. A supervisor that is not running counts as idle after 15 minutes.
  The idle time is a file on the box; changing it needs no restart.
- **BOX-COST-02** *(built: the card shows stopped with its time, gone, and the box's operations; a stopped box starts only on the person's Start box, never on opening; Terminate box… names what is lost. Hours running are in Settings → Remote boxes, not on the card, to keep it quiet)* The card shows running, stopped, or gone, and hours running since start. Opening a
  stopped box's agent starts the box. Terminating is its own menu entry with a confirmation that names
  what is lost (the disk).
- **BOX-COST-03** *(built: Settings → Remote boxes, Look now; against the in-memory account only)* Settings → Remote boxes lists every box found by tag in the account. Only boxes
  of this installation's records (tagged `act:installation`) have stop and terminate; any other box
  is shown as unknown and cannot be changed from the app (decided 26 November 2026).
- **BOX-UPGRADE-01** *(built against an in-memory account only; awaits the supervised live run, see the specification)* Unattended upgrades of the kernel are off on a box (lesson 7).

## 4a. Spot

The disk is the box. The instance is replaceable.

- **BOX-SPOT-01** *(built against an in-memory account only; awaits the supervised live run, see the specification)* A box is spot by default (Settings: spot / on demand), as a persistent request
  whose interruption behaviour is **stop**. An interruption stops the instance and keeps the disk;
  the provider starts the same instance again when capacity returns, with nobody connected.
- **BOX-SPOT-02** *(built against an in-memory account only; awaits the supervised live run, see the specification)* The box watches for the interruption notice. On notice the supervisor journals
  it, pauses the goal loop and tells the agent to stop at a safe point. After the restart the loop
  continues (BOX-GOAL-06). The card shows "interrupted" with the time.
- **BOX-SPOT-03** *(built against an in-memory account only; awaits the supervised live run, see the specification)* **Moving the disk**: a new instance is launched in the same zone, its own root
  volume is replaced by the box's volume, and the old instance is terminated. Host key, supervisor
  token, journal and repository are on the disk, so the goal continues. The host keys stay on
  the disk only because the install step tells cloud-init not to make new ones per machine; after a
  move the app made, it reads the host key again through remote commands and pins that one, never
  the key ssh is shown. This one
  operation serves three cases: an interrupted box that has not come back within the wait time
  (default 15 minutes; next type in the list, then on demand), a size change on a spot box, and a
  switch between spot and on demand.
- **BOX-SPOT-04** *(built)* Moving the disk needs the app connected; the provider's own restart
  (BOX-SPOT-01) does not. A box waiting for capacity while the app is closed keeps waiting.
- **BOX-SPOT-05** *(built against an in-memory account only; awaits the supervised live run, see the specification)* The root volume is **kept** when an instance is terminated by a move and deleted
  only by the box's own Terminate. Settings → Remote boxes lists volumes carrying the box tags with
  no instance (BOX-COST-03).
- **BOX-SPOT-06** *(built against an in-memory account only; awaits the supervised live run, see the specification)* Terminating a box cancels its spot request first, so no replacement is launched.
- **BOX-SPOT-07** *(settled by documentation, 25 November 2026: the type of a stopped spot machine cannot be changed, so a spot resize always moves the disk; a shutdown from inside is `instance-stopped-by-user`, not an interruption, and the app starts it again. The first still to be confirmed live)* To verify live before relying on it: that a shutdown from inside a spot box (the
  idle stop) leaves it stopped and does not count as an interruption; whether the type of a stopped
  spot instance can be changed in place (if so, a size change does not need a move).

## 5. Reaching the box

- **BOX-LINK-01** *(built against an in-memory account only; awaits the supervised live run, see the specification)* The app holds one key pair per installation, its private half in an owner-only file in the app's data folder (ssh needs a file; decided 25 November 2026, replacing the keychain). The public half is
  installed on the box through Session Manager, never through user data.
- **BOX-LINK-02** *(built against an in-memory account only; awaits the supervised live run, see the specification)* The box's host key is read through Session Manager once and pinned; a changed key
  refuses the connection.
- **BOX-LINK-03** *(built against an in-memory account only; awaits the supervised live run, see the specification)* One SSH connection per box, addressed by instance id, forwards the box supervisor's
  socket to a local socket. It reconnects with backoff; while it is down the item shows "not
  connected" and the agent on the box is unaffected.
- **BOX-LINK-04** *(built against an in-memory account only; awaits the supervised live run, see the specification)* The supervisor on the box runs as a service of the box's user, started at boot,
  under plain Node with its own token file. The token is read over SSH, never stored on the person's
  computer outside memory.
- **BOX-LINK-05** *(built against an in-memory account only; awaits the supervised live run, see the specification)* Round-trip time is measured on the open connection and shown in the item's details.

## 6. One supervisor per machine

Today the workspace service and the window assume one local supervisor.

- **BOX-RUNTIME-01** *(built, see the specification)* A session belongs to a supervisor: `local` or a box id. Launch, attach, input,
  resize, read, stop and wake route by it. Local behaviour does not change; the local path's tests
  stay green untouched.
- **BOX-RUNTIME-02** *(built for Claude, see the specification)* An agent provider prepares a launch for a target: local as today, or a box, where
  paths, the hook command and the MCP command are the box's. Only the person places an agent on a box
  (decided 26 November 2026): the field is refused in every agent-reachable path and a launch needs the
  person's placement; one agent item per box. A `/clear` or `/resume` in a box session is followed in
  place on the box; a `/fork` stays a background session there, and its opened view says so. Stage 6 may let an agent on a box
  propose a sibling on its own box for the person to accept; not now. Open: Codex and the terminal
  agents on a box; a supervisor still
  running an earlier build beside a prepared one (`pendingBundle`) ignores launch files, so a box
  agent launched before the switch starts without its hooks.
- **BOX-RUNTIME-03** *(built, see the specification)* Hooks on a box report to the box supervisor, which journals them with a sequence
  number. The workspace service reads them over the link and feeds the same handler local hooks use.
  Events made while nobody was connected arrive on reconnect, in order, at least once (once unless
  the workspace service stops between handling and acknowledging).
- **BOX-RUNTIME-04** *(built, see the specification; reinstalling on a mismatch built with the box lifecycle)* The supervisor bundle that runs on the box is built from the same source and
  carries its protocol number; a mismatch reinstalls it before use.

## 7. Setting a box up

- **BOX-SETUP-01** Base script, fixed, idempotent, with a progress file: build tools, git, gh, Node,
  tmux, container runtime, the supervisor and its native module, the agent CLIs, the idle timer,
  upgrade and disk rules. Tools are linked into a path every process sees (lesson 5).
  *(built, see the specification. Defaults chosen where this plan is silent, each the person's to
  change in stage 6: the agent CLIs are Claude Code and Codex, each the npm package of its native
  Linux arm64 program (`@anthropic-ai/claude-code-linux-arm64`, `@openai/codex@<version>-linux-arm64`)
  at the version pinned in `packages/remote-boxes/agent-clis.json` (updated with app releases),
  checked against the pinned integrity and unpacked, with no install script: the wrapper package's
  postinstall places that native program and is not installed at all; the native packages have no
  scripts in their registry metadata, so none runs; gh and the container runtime (`docker.io`) are Ubuntu's packages; the
  disk must have 10 GB free before the build tools, 5 GB before the agent CLIs and 15 GB before the
  container runtime, or the step fails naming both numbers.)*
- **BOX-SETUP-02** **What goes to a box** is chosen once in Settings → Remote boxes, not reviewed per
  box (decided 27 November 2026: "Lets default to sending all skills. Lets not have the review list as
  a step to create a box. lets have this inside settings instead."): the repository of the agent's
  working folder (ticked by default), the standing instructions file `~/.claude/CLAUDE.md` (unticked
  by default), and every Claude skill folder `~/.claude/skills/*` by name and folder, each ticked
  unless unticked; the unticked names are kept, so a skill added later goes. The git identity and
  the project's setup command go too. Secrets are not chosen there: the grant to the agent or its
  project is the choice (SECRET-05). The section shows names and sources, never contents.
  *(built 27 November 2026, see the specification: `transfer` in the box configuration, the
  `transfer-sources` operation, the section in Settings; the per-box list, its review form, its hash
  and the accepted secret names are gone. Credential files, keys and `.env` files never go; at most
  200 files and 2 MB per skill. No agent settings file is copied: none is named here, and they can
  hold tokens.)*
- **BOX-SETUP-03** Nothing secret is in user data, tags, shell profiles or launch arguments.
- **BOX-SETUP-04** After the base script a setup agent runs on the box with the goal "`act-box
  doctor` passes": repository present on the branch, agent CLI answers, GitHub access works, the
  project's own setup command succeeded. It is an ordinary goal (section 8)
  with a low limit. Its result is shown on the item; a failed setup is Needs me.
  *(The setup agent is built: `setup` copies the accepted entries and starts Claude on the box with a
  goal whose check is `act-box doctor` with the repository, branch and setup command, limits 5
  instructions and 2 hours; met and stopped are the goal's own Needs me. Its result, the doctor's lines,
  is shown in the agent's view and a stopped setup is Needs me on the box's item (BOX-MAP-02). A met
  setup ends once the doctor's lines are kept: its session is stopped, so no signed-in process idles on
  the box, and its item stays under the agent for the record, reading "Box set up", with no Needs me (its
  met goal raises none). A stopped setup's session is left for the person to look at.)*
  *(`act-box doctor` built, see the specification: one line per fact, `ok` or `FAIL`, exit 0 only
  when all hold: supervisor answering, node-pty opening a terminal, disk at most 80 % used (else it
  names the prune command), the agent CLI answering, its sign-in (the name of the granted secret, or
  the stored sign-in, never a value), git identity, hooks journaled; with `--repository <folder>
  --branch <name>` also gh signed in, the clone on that branch, and the project's setup command after
  `--`.)*
- **BOX-SETUP-05** An expired agent sign-in is its own state, "sign-in expired", detected by the
  doctor, never retried by a loop (lesson 6).
  *(the doctor's half built: `act-box doctor` reports "sign-in expired" for a stored Claude sign-in
  past its expiry that cannot renew; the item's state "sign-in expired" and its Needs me are built (BOX-MAP-02, -03). A long-lived token granted as
  a secret cannot be checked without a model call, so it counts as signed in.)*
- **BOX-SETUP-AGENT-01 … -08** When creating, starting or connecting a box fails (not for want of
  capacity), a **box setup agent** fixes it: a Claude session on this computer, kept off the map
  (`hiddenAt`, Show and Hide box setup agent as for validation agents), without permission prompts,
  with the `aws` command in reach through `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION` and
  `AWS_PAGER` (`setup-agent-environment.ts`) and the person's shell path, and only its own tools
  `box_setup_status`, `box_setup_retry` and `box_setup_use_subnets`. Its prompt
  (`setup-agent.ts`) names the box, the failed step and error, the account, the tags and the rules: fix,
  then `box_setup_retry`; never launch or touch the box's machine or disk; tag what it makes
  `act:installation` and `act:box-setup`; touch nothing without an `act:` tag except creating the
  default network (`aws ec2 create-default-vpc`); no roles, policies, users or instance profiles; no
  NAT gateways, elastic addresses or load balancers; no secrets printed; one or two closing sentences.
  The prompt is the only thing that enforces these rules: the agent holds the person's profile with no
  approval prompts. It starts only for typed causes the account can fix (`setupAgentCause`: no default
  network, missing or mixed named subnets, an `act-box` group with inbound rules, remote commands that
  timed out), in the box's own account checked right before, with the app's own sentence for the cause
  (never the provider's or the box's text, which `box_setup_status` marks as data); it inherits no `AWS_*`
  variable but `AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE` from the app's environment; it is
  never resumed at startup and the app ends it after 35 minutes of its own; one new agent a day per box,
  at most one message into it every five minutes. Its goal is met once the app has the box connected and installed (a status file
  the app writes), within 8 instructions and 30 minutes; met ends its session ("fixed"), stopped or
  silent ends it as given up and the failure shows as before. One per box; a later failure is typed to
  it; a new one replaces one that fixed the box; none starts again after one gave up. Boxes may be
  made in named subnets instead of the default network (`subnetIds`, Settings → Account → Subnets,
  or `box_setup_use_subnets`); the security group is then made in their network. Setting: Settings →
  New boxes → When setting up a box fails: "Let a setup agent fix it" (default) or "Tell me".
  *(built and tested against the in-memory account, a stand-in agent and seeded records, 27 November
  2026; the person asked for it after a create failed with "The account has no default network in
  this region." and nothing fixed it. Never run against a real account or with a real Claude
  session: see section 11a.)*

## 7a. Secrets

One store, used by every agent on the map, local or on a box. It replaces copying environment
variables by hand.

- **SECRET-01** *(built, see the specification)* A secret has a name (the environment variable an agent sees), a **source**, and a
  note. Sources: a value kept in the OS keychain by the app; or a command (an argument list, run
  without a shell on the person's computer) whose output is the value, so secrets that already live
  in a password manager or a keychain stay there. The app's own database holds names and sources,
  never values.
- **SECRET-02** *(built; grants decide what the app hands an agent and are no boundary against other processes of the
  same user)* A **grant** gives a secret to a project, or to one agent. An agent's sessions get
  the granted secrets as environment variables, set by the supervisor at launch. Nothing is granted
  by default. The agent sign-in and the GitHub token are secrets like any other, offered as presets.
- **SECRET-03** *(built)* Settings → Secrets: the list, each secret's source and grants, add, re-read,
  remove. A value is never shown after entry. Adding or changing a command source shows the command
  for review before it is run the first time.
- **SECRET-04** *(built)* Local agents: values are resolved when a session launches and exist only in that
  session's environment.
- **SECRET-05** *(built: the box supervisor keeps the sets in its file, every connect of a box sends the current set of the agent's grants, with no per-box acceptance since 27 November 2026; terminating destroys the disk and the copies with it)* The box keeps
  one secrets file, plaintext on the encrypted disk; the box user has administrator rights and runs
  its agent with prompts off, so that agent can read the file by design, and one agent item per box
  keeps other items' values off it. After a stop the file stays on the disk until the next connect
  or terminate. Box agents: the granted values go over the link into the box supervisor, which
  keeps them in one file readable only by the box's user on the encrypted disk, so a goal survives
  restarts with the app closed. On every connect the app sends the current set: a rotated value
  arrives, a withdrawn grant is deleted. Terminating the box destroys the copies. A secret is on the
  box when the person granted it to the box's agent or its project: the grant is the choice.
- **SECRET-06** *(built, as `secrets_list` and `secrets_request`: tool names cannot contain dots)* MCP: `secrets.list` gives the names granted to the calling agent and whether each
  resolved, never a value. `secrets.request` asks the person for a secret by name with a reason; it
  is Needs me, and the answer is a grant or a refusal.
- **SECRET-07** *(built, with a guard test)* Values never enter the graph, the event log, recordings' metadata, diagnostics,
  MCP answers or the renderer. Terminal output is the agent's own; the guide tells agents not to
  print secrets.
- **SECRET-08** *(built)* A secret that fails to resolve (the command fails, the keychain item is gone) does
  not stop a launch; the session starts without it and the item says which name is missing. An
  expired agent sign-in on a box is BOX-SETUP-05.
- **SECRET-09** *(built)* Project grants follow the person's placement: an item an agent or automation moved, or an
  agent started, gets no project secrets until the person confirms it or moves it.

## 8. Goals

- **BOX-GOAL-01** *(built, see the specification)* A goal is: the text, a check command (an argument list, run without a shell, in
  the session's folder, with a timeout and capped output), and limits: iterations (default 30), hours
  (default 12), and idle turns in a row (default 3: turns in which the agent used no tool and the check
  exited and printed as before; a silent check alone never counts).
- **BOX-GOAL-02** *(built)* The supervisor runs the loop. When the agent's turn ends: run the check. Exit 0 →
  the goal is **met**. Otherwise the supervisor gives the agent the exit code and the end of the
  output and the goal again. A limit reached → **stopped**, with the limit named. At least 30 seconds pass
  from one instruction to the check before the next, and a turn end that reports background work still
  running waits for the turn that work wakes (at most 2 minutes, and at most a third of the goal's remaining time).
- **BOX-GOAL-03** *(built)* Met and stopped both raise Needs me; met is the calm completion cue.
- **BOX-GOAL-04** *(built)* The agent asking the person something pauses the loop; it is Needs me and no limit
  counts down except hours.
- **BOX-GOAL-05** *(built)* The agent process ending is not the goal ending (lesson 4): the supervisor starts
  it again continuing its conversation, counted as an iteration.
- **BOX-GOAL-06** *(built for a supervisor restart; a box restart comes with boxes)* Goal state is journaled. After a restart of the box or the supervisor (a resize,
  for one) the loop continues from the journal.
- **BOX-GOAL-07** *(built)* Goals work for local agents too; nothing in the loop knows about boxes.
- **BOX-GOAL-08** *(built: a box launch sets `withoutPermissionPrompts` and `--permission-mode bypassPermissions`)* On a box the agent runs without permission prompts. Locally a goal uses the
  agent's configured permission mode and waits when it asks.
- **BOX-GOAL-09** *(built; a box's git identity turns commit and tag signing off)* The agent's guide says: the terminal multiplexer and the supervisor are not yours
  to stop (lesson 8), commits from the box are unsigned (lesson 11).

## 9. MCP

- **BOX-MCP-01** *(the box tools built for an agent's own box, against the in-memory account, see the specification; not built: the person's local agents acting on any box, since every cost decision is the person's in the window; a size beyond the person's limit is refused rather than proposed)* Tools, available to an agent for **its own** box only, and to the person's local
  agents for any box: `box.status` (size, disk used, hours running, idle time, goal state),
  `box.resize` (a named size, at most the maximum size set in Settings), `box.disk.grow`,
  `box.idle.set`, `goal.set`, `goal.status`, `goal.stop`. *(The goal tools are built, as `goal_set`, `goal_status`
  and `goal_stop`: tool names cannot contain dots.)*
- **BOX-MCP-02** *(not built as written: a tool call reaches the app only while it is connected (BOX-MCP-03), so the resize runs at once as the box's operation, saved on the box record on this computer and continued at the next start of the service, not journaled on the box)* `box.resize` asked by the agent on the box is journaled on the box as a request.
  The app carries it out when it is connected, because a stopped box cannot start itself. The tool's
  answer says so. The loop survives it (BOX-GOAL-06).
- **BOX-MCP-03** *(built, see the specification: the token is per box and connect, and the app accepts only items placed on that box, so it acts as that item only; proven with stand-ins, awaits the live step)* The box reaches the app's MCP surface through the same SSH connection, with a token
  that is valid for that item's tools only. With no connection the tools answer "not connected";
  goals never depend on them.
- **BOX-MCP-04** *(built, see the specification; decided by the person on 29 November 2026, hardened
  after a security review the same day; proven with stand-ins, awaits the live step)* What an agent on
  a box may change on the person's map: its own item's status, and one more thing, so that a pull
  request it opens on the box reaches the map as a local agent's does. It may add an item from a URL
  with `workspace_apply` `item.add`: data exactly `{ url }`, linked only to its own item as a
  reference, nothing else in the command, of one of the reviewed types the box allowlist names
  itself (`BOX_URL_TYPES` in `packages/core/box-callers.ts`): the GitHub pull request, issue and
  rollout, the web link, the Linear ticket and the Notion page. Any other type is refused whatever
  its definition says, so a type added later, or one an installed package brings, stays out until
  it is reviewed and named there. A Slack message is left out because its title is the start of the
  message text. The type reads the URL as it reads one the person pastes, and the item lands beside
  the agent. At most 10 in one request and 50 for each agent item (a second agent item on the same
  box, its setup agent, has its own 50), counted again inside the commit.
  - **What comes back.** Every `apply` of a box agent answers with its own item and the items that
    request added, never the rest of the map; its read answers its own item only. Before this the
    reply to an `apply` carried the whole map (on `main` too). When the URL is one the person already
    has, the box's new node keeps none of the person's state on it (summary, attention, its note),
    and the reply gives it and its resource by id, type and title only.
  - **One hop.** Every link saved that way carries the box (`addedFromBox`). For an agent on a box
    such a link reaches only the item at its other end, by title, type, summary and state: no facts,
    no content, and nothing further, also when that item shares a resource with one the person placed
    elsewhere. Once the person links the item themselves, it is context as for any agent.
  - **Nothing starts by itself.** A resource a box agent created (`addedFromBox` on the resource)
    whose every link carries a box's mark starts no automatic review and no generated title until the
    person links it themselves. A resource the person had before is never held: a box that links the
    person's own pull request does not delay its review.
  - **What stays open, and the person accepted it.** Each agent item on the box can make this computer read up to 50
    URLs of those types with the person's connected accounts (a web link from this computer's
    address), and learns the title the provider gives each one.
  - Still refused: any other item (a file on this computer above all), `workspace_create_item`, and
    changing, linking, reworking or archiving other items. Its guide gives the one call shape and says
    the rest is refused.

## 10. On the map

- **BOX-MAP-01** *(built, see the specification: the glyph is named `on-box`, since `remote` already marks a write to a provider; shown always, as part of the card)* A remote agent is the agent item with the `remote` pixel glyph beside its provider
  mark. No new colour.
- **BOX-MAP-02** *(built, see the specification; the item exists from the start and launches when the box is set up)* Creating: the agent creation form gains "Runs on: This computer / New box / an
  existing box", with size and disk prefilled from the defaults.
- **BOX-MAP-03** *(built, see the specification)* States on the card: creating (with the step), setting up, connected, not connected,
  stopped, sign-in expired, gone.

Open after stage 6 (each a recorded gap, none hidden behind a setting):
- BOX-MCP-02: an agent's resize runs at once as the box's operation, kept on this computer's
  record, not journaled on the box.
- BOX-MCP-01: the person's local agents acting on any box, and a resize beyond the person's limit
  as a proposal the person accepts, are not built (refused instead).
- BOX-DISK-01: the disk mark above 80 % on the card is not built (box_status and Settings show
  the disk).
- Codex and the terminal agents on a box (BOX-RUNTIME-02).
- With the app closed nothing outside the box enforces the idle stop: a box whose agent turned
  its own idle timer off keeps running and costing until the person stops it or the app runs
  again (then BOX-COST-04 and the person's longest running time apply). What an hour of each
  size costs is the person's to check with the provider.
- The activity the app's idle stop reads is the box supervisor's own account; a hostile box can
  claim to be busy. Only the person's longest running time bounds that.

Open after stage 7. Decided by the person on 27 November 2026:
- Spot without capacity: the app falls back to on demand by itself ("Fall back by itself"), built as
  BOX-CREATE-05 (a new box and a disk move's replacement; the person's "When spot has no capacity"
  setting, default use on demand).
- The five Settings screenshots that differ from main only by the two new sidebar entries were
  re-recorded by the team lead (`test(visual): five Settings screenshots…` on this branch).
- Main's own failing e2e tests are a separate cleanup later, not part of this branch: the full suite
  on the branch had 600 passed and 44 failed, on main 596 passed and 45 failed, and the only failures
  on the branch alone were exactly those five screenshots.
- The branch merges into main once the final review's blockers are fixed.

Still open for the person: cloning the repository in the copy step, with the granted GitHub token, so
a setup whose doctor already passes needs no model run; today the setup agent clones it.

## 11. Order of work

Each stage ends with `npm run check` green and its own commits.

1. **Supervisor per machine** (BOX-RUNTIME-01, -03, -04): routing by supervisor id; hooks journaled
   by the supervisor; a standalone build that runs under plain Node on Linux. Proven locally with a
   second supervisor in another folder standing in for a box.
2. **Goals** (section 8): the loop in the supervisor, with a scripted stand-in agent in tests; goal
   fields on the agent item; MCP goal tools.
3. **Secrets** (section 7a): store, sources, grants, Settings page, launch environment for local
   agents, MCP tools. Useful without boxes.
4. **Box lifecycle** (sections 4, 4a, 5): `packages/remote-boxes` with the cloud calls behind one
   interface and a recorded fake; create (spot and on demand), start, stop, move the disk, grow,
   terminate, list by tag; the SSH link; the idle timer; the interruption notice. First live run on
   the dev account, supervised, which also settles BOX-SPOT-07.
5. **Setup** (section 7): base script, what goes to a box (Settings), secrets to the box, setup agent,
   doctor.
6. **Map and settings** (section 10, BOX-CONFIG, BOX-COST-02/03), box MCP tools (section 9).
7. **Live acceptance** on the dev account: create, type, measure, goal with the computer's link
   closed, resize during a goal, a forced interruption (stop from outside, then a disk move), a
   rotated secret arriving on the box, idle stop, terminate; every box terminated and the account checked
   by tag afterwards.

## 11a. Live checklist (supervised run of `scripts/box-live.mjs`)

Each is a named step of the run; record what was seen.

1. **LIVE-HOSTKEY-MOVE** After `move-disk` (and after `resize` of a spot box), `connect` succeeds
   without a re-pin: cloud-init kept the host keys. Also note whether the key read through remote
   commands after the move equals the pinned one.
2. **LIVE-PREFLIGHT** `preflight`: the identity is the intended account (confirm it on screen; the
   output is printed only, never written to the state folder, a log or the ledger), the default
   network has a subnet per zone, the instance profile exists, the image id resolves.
3. **LIVE-ROOT-DEVICE** `create`: the image's root device name read before the launch matches the
   launched machine's `RootDeviceName`.
4. **LIVE-SECURITY-GROUP** The new `act-box` group has no inbound rule and the default outbound rule,
   and carries its tags (`act:box-group`, `act:test=1`).
5. **LIVE-REMOTE-COMMANDS** Right after boot the machine reaches `Online` before the first remote
   command, and a command result read too early answers "does not exist" and is read again.
6. **LIVE-SAFETY-SHUTDOWN** After the first trusted script a shutdown is scheduled; after the install
   it is cancelled (`shutdown --show` on the box).
7. **LIVE-SPOT-REQUEST-FAILED** A spot launch refused for capacity leaves no spot request behind.
8. **LIVE-REPLACEMENT-ROOT** In `move-disk`, the stopped spot replacement's own root disk detaches,
   and the box disk attaches under the root device name of the stopped replacement, which then boots
   from it.
9. **LIVE-IDLE-STOP** `idle-set 10`, wait: the box stops itself, its spot request shows
   `instance-stopped-by-user`, `status` shows it `stopped` (not interrupted), and `start` brings it
   back by hand (BOX-SPOT-07).
10. **LIVE-INTERRUPTED-START** Stop a spot box from outside the app as an interruption stand-in
   where possible; note whether a stopped, interrupted spot machine can be started by hand.
11. **LIVE-TOKEN-NEW-IMAGE** Note whether a retried launch after the image id changed answers
   `IdempotentParameterMismatch`, and that the next token launches.
12. **LIVE-BUILD-SWITCH** With a session running on the box, a rebuilt app connects without restarting
   the supervisor (`pendingBundle`); after the session ends the build switches.
13. **LIVE-BASE** After `create` of a box with this build: the install log shows the steps
   `base-tools`, `agent-clis-claude-codex` and `container-runtime` done; `claude --version`, `codex
   --version`, `gh --version`, `docker --version` answer for the box user from a plain `ssh` command
   (lesson 5), and `act-box` is on the path. Note the free disk after the install.
14. **LIVE-DOCTOR** `doctor` on a fresh box: one line per fact; `supervisor`, `terminal`, `disk`,
   `agent-cli` and `hooks` ok; `agent-sign-in` and `git-identity` fail with their reasons until set up.
15. **LIVE-SECRET-PROVIDE** `secret-provide`: the box file is `600` in a `700` folder and holds the
   throwaway value at launch, the rotated value arrives with the session's process unchanged, and the
   withdrawn value is gone; neither value is in any other file under `~/.act-box` (the supervisor's
   journal and the launch folders included) nor in the supervisor's log (`files 0, log 0` for each).
   No value is printed or put on a command line.
16. **LIVE-AGENT-SESSION** `agent-session`: the launch's files arrive in its launch folder on the box and
   its hook, sent with the box hook command, is journaled by the box supervisor.
17. **LIVE-SETUP** (a real model run on the box's own sign-in; only with the person present) `transfer
   --project <folder>` prints the list without values; `setup --project <folder> --accept` copies it,
   starts Claude on the box and sets the goal; the goal ends met (the doctor passes) or stopped with the
   failing fact named. Grant the box a sign-in first.
18. **LIVE-SWEEP** `sweep --terminate` at the end leaves nothing tagged `act:test=1`: machines, disks
   (deleting ones shown as such), spot requests and the security group.

19. **LIVE-BOX-START-FORM** (in the app, stage 6) Start a Claude agent with Runs on: New box (small,
   spot, 40 GB, half an hour idle): the item is on the map at once and its card reads "Creating the
   box · <step>", then "Installing · <line>", then "Setting up the box" with no review (before it,
   Settings → Remote boxes → What goes to a box shows names and sources only and has every skill and
   the instructions file unticked for the run); "Box setup" appears below the item; when its goal
   ends the view shows the doctor's lines and a met setup starts the agent.
20. **LIVE-MCP-LINK** In that agent's terminal ask it to call `box_status` and `workspace_read`: both
   answer (size, disk used and free, minutes to the idle stop, round trip). On the box `ls -l
   ~/.act-box/mcp` shows `token` 0600 and `app.sock`, the folder 0700. Note whether the forward came
   back after a link drop by itself (the card stays connected and `box_status` answers again).
21. **LIVE-MCP-LIMITS** With Settings → Agents may change their box up to: largest size medium, ask
   the agent for `box_resize` to large: refused, naming the limit. Give it a goal, then ask for
   `box_resize` small on the spot box: the answer says the disk moves and the goal continues; the
   card reads "Moving to a new machine", then the agent's process comes back and `goal_status` shows
   the same goal running; `box_status` says small.
21a. **LIVE-MCP-BOARD** (driven by `ACT_BOX_SCENARIO=board`, below) Ask the agent on the box to open a draft pull request in a throwaway repository
   and register it as its guide says: within a few seconds a pull request item appears beside the
   agent on the map, linked from it as a reference, titled by the provider; the service log shows no
   refusal. Ask it for `workspace_apply` `item.add` of a `workspace.text` item, of the same URL with a
   `context` link, and for `workspace_create_item`: each is refused with a plain reason. Ask it to call
   `workspace_run` `agent.context`: the pull request is listed with its title and `summary-only`, no
   description text. In the answer to the `item.add`, the map holds only the agent's own item and the
   new pull request (ask the agent to print the node ids it got back). Close the pull request
   afterwards.
22. **LIVE-MCP-NOT-CONNECTED** Quit the app; on the box (plain `ssh`), send one `initialize` line to
   `node ~/.act-box/bundle/box-mcp-pipe.cjs <item id>`: it answers "not connected".
23. **LIVE-BOX-MENU** Stop box from the Session menu: the card reads "Box stopped since …"; opening
   the agent starts nothing, its view's Start box does. Idle time…, Grow disk… work; Terminate box… names what is deleted, Keep
   the box keeps it, Terminate box removes the machine and disk (check by tag afterwards).
24. **LIVE-SETTINGS** Settings → Remote boxes lists the box with "running since" or "stopped since";
   Look now lists it as this installation's (and any box of another installation as unknown,
   offering nothing).

25. **LIVE-APP-IDLE-STOP** With the box's own idle timer stopped on the box (`sudo systemctl stop
   act-idle.timer`) and the idle time at 10 minutes, leave the agent idle with the app open: the
   app stops the box through the provider within a few minutes after the idle time (card "Box
   stopped since …"); the account shows it stopped.
26. **LIVE-RUN-LIMIT** Set Settings → Stop a box after it has run for 0.5 hours, give the agent a goal
   that keeps it busy: the app stops the box about half an hour after its start. Start it again,
   quit the app for more than half an hour, open the app: it stops the box after its connect.
27. **LIVE-SPOT-FALLBACK** At a moment when the region has no spot capacity for the size in any zone
   (it cannot be made to happen; it was seen on 26 November for the small size), start an agent on a
   new spot box: the box is made on demand in the same create, no spot request is left, the card adds
   "spot had no capacity, it runs on demand", the opened view and Settings → Remote boxes say it runs at
   the on-demand price, and the next box's default price is still spot. With "Wait and tell me" the
   create fails naming the capacity. The same for a spot box whose disk moves when no spot capacity is
   left for the replacement. Not yet seen.

**In-app run (`tests/live/box-acceptance.spec.ts`).** Steps 19 to 24, a goal with a real model, and
terminate are driven through the app by one supervised Playwright run, never part of `npm run check`,
CI or the e2e suite:

```sh
ACT_BOX_LIVE=1 ACT_BOX_PROFILE=<profile> ACT_BOX_REGION=<region> ACT_BOX_INSTANCE_PROFILE=<instance profile> \
ACT_BOX_PROJECT=<local git checkout with an https remote> \
ACT_BOX_CLAUDE_TOKEN_COMMAND='["<program>", "<arg>"]' ACT_BOX_GH_TOKEN_COMMAND='["gh", "auth", "token"]' \
ACT_BOX_SHOTS=<folder for screenshots> ACT_BOX_DATA=<empty folder, not inside the app's data folder> \
npm run test:box-live
```

The app runs on `ACT_BOX_DATA` (as `ACT_TEST_DATA_DIR`) and its service tags the box `act:test=1`
(`ACT_BOX_TEST_TAG=1`, honoured only with `ACT_BOX_LIVE=1`), so `box-live sweep --terminate` removes
what a run leaves. The two token commands become command-source secrets; the run never reads, prints or
shows a value. It prints one line per step and saves one screenshot per step; on any failure, a timeout
or Ctrl+C it terminates the run's box, closes the app and its service, and prints the sweep command.
`ACT_BOX_LIVE_DRY=1` (with `ACT_BOX_LIVE=1`, `ACT_BOX_SHOTS`, `ACT_BOX_DATA`, the rest optional) runs
step 1 only (account and secrets, no provider call) and stops before the start form: the app has no
stand-in account to go further without a real box.

Every wait of the in-app run ends at once when the box says it failed (a failed operation, three failed
launches, a stopped setup), printing the masked failure, its step and the last install lines, with a
screenshot of Settings → Remote boxes, before it cleans up. `box-live connect --tools` checks the agents'
tools path on a box without the app: the endpoint, the forward and the token as the app opens them, then
whether a connection on the box reaches the endpoint, naming the sub-step that failed with its error.

On a failure the in-app run also opens the "Box setup" item and the placed agent, screenshots each and
prints the last 40 lines of each session's terminal read through the supervisor (lines holding a
token-shaped string are left out). `ACT_BOX_KEEP_ON_FAILURE=1` keeps the box of a failed run for
inspection by ssh: it prints the box id and the sweep command instead of terminating.

In-app run 1, 26 November 2026: steps 1 and 2 seen (account, secrets, start form, item at once with the
mark and "Creating the box"); the create then failed right after the link step and the driver waited out
its 15 minutes; the reason was not recorded (the terminate cleared the record's error, and nothing was
logged). Cause found afterwards in the build: `import.meta` is empty in the CommonJS service bundle, so the
path to the supervisor build was undefined and every in-app connect threw before the install; box-live
reads the build from `dist` itself and never hit it. Fixed, with a runtime test over the built bundles;
failures are now logged with their step and kept on the record through a terminate.

In-app runs 2 and 3, 26 November 2026: `box-live connect --tools` on a real box printed "endpoint,
forward and token ok" and reached the app. Run 2 failed fast and plainly on a real capacity shortage for
the small types in all three zones. Run 3: the in-app create worked (the bundle path fix seen live);
step 3 passed (the transfer list showed names and sources only, skills and instructions unticked,
both secrets and the repository ticked, accepted); the setup then never started: the "Box setup" item
and the placed agent read "Starting Claude…" for 20 minutes, and the placed agent's view said "Session
not found". The record counted three connects. Found since, with the pinned Claude Code run locally in a
fresh home: before it reads a prompt it shows its onboarding (theme), the folder trust question and the
confirmation for running without permission prompts; nobody answered them on the box. Fixed: the
install pre-answers the first two, the launch the third; a box agent silent for two minutes says what its
screen waits for, and a silent setup stops; the waiting agent's view shows its box instead of a
terminal; the window's recovery reconnected every connected box (the extra connects), now it leaves a
link that is up alone; connects and link changes are logged. service.log keeps its lines across a stop
(run 3 had written none: nothing failed and links were not logged yet).

In-app run 4, 26 November 2026: the first-run answers held live (Claude started on the box without
prompts and took the goal's instructions); steps 1–3 passed; the setup stopped after 7 minutes with the
doctor failing agent-sign-in, git-identity, github and repository, and Claude on the box "Not logged
in". Causes found since: the setup agent's item lost `boxSetupFor` in its launch preparation, so the
box found no owner for it and gave it none of its item's two accepted secrets, silently (the launch
record was empty, nothing reported missing); the doctor read the git identity with `git config
--global`, which does not follow the include the box's identity is in. Fixed: the item keeps
`boxSetupFor`; a box launch that gets none of the accepted secrets reports them missing; the doctor
reads through includes and the setup reads the identity back before its agent starts; a failed setup
is not begun again by itself (it looped in a test); a setup cut off by a link drop retries the same
agent and launch. The link dropped once ("Connection corrupted") near the setup's start and came back;
box log lines now carry their time, the tools' forward among them, to set the two side by side. The
in-app run now prints each launch's resolved and missing secret names and the copy's result on a
failure, and says "not launched yet" for an agent with no session.

In-app runs 5 and 6, 26 November 2026 (the driver takes `ACT_BOX_PRICE`; run 6 on demand): run 5 found no
spot capacity for the small size in any zone. Run 6, on an on-demand box: the transfer list accepted
(repository, git identity, both secrets), the copy done, both launches resolved both secrets, Claude
signed in on the box, cloned the repository on its branch, the git identity ok, and the placed agent
launched and called the table's tools through the link; the tools were forwarded about a minute after
the link came up, with no drop. It failed at the driver's check that the doctor says ok for the
sign-in: the doctor lines kept after the setup failed agent-sign-in and github. Cause: the setup's goal
check ran the doctor for the setup session and passed (so the goal was met and the placed agent
launched, as it should after a met setup), but the app's own read of the doctor afterwards ran outside
any session, so the supervisor had no set to answer for; the agent's own `act-box doctor` in its shell
had the same gap. Fixed: the app names the setup session, box sessions carry their id. The setup
agent's tools reported the service disconnected part way; the cause was not found in the code (no link
drop, one connect, no endpoint reopened that run); the bridge now connects again after a loss, a tools
retry keeps live bridges, and every bridge start, end, refusal and its own lines go to the service log,
so the next run shows it. A question the agent ends its turn with reaches the map through the hook
journal (Needs me "Agent waiting" once Claude reports it idle), not through its tools.

In-app run 7, 26 November 2026, on demand: steps 1–5 seen live. The setup ended met with all nine of
the doctor's lines ok (sign-in through the granted secret, git identity, github, the repository on its
branch); the agent ran with "Runs on a box · small, 2 vCPU 8 GB · on demand · 40 GB · 30 ms round trip";
**LIVE-MCP-LINK** seen: real Claude answered "BOXSTATUS size=small free=33GB idle_stop=none" from
`box_status` through the link. It failed at step 6: the Goal form refused 0.25 hours (its step was 0.1)
and the run waited out the goal. Also seen: a raw schema error in the agent's view (the doctor block and
the Goal form left the terminal under two rows and a resize was refused); every bridge lost its service
connection 15 seconds after it started (the connect deadline stayed attached to the socket) and the
reconnect covered it; "idle_stop=none" because the person was watching, which held the idle stop. Fixed
since: quarter-hour goal hours and a run that checks its goal started; plain refusals; folded doctor
lines and a terminal that keeps its room; a bridge connection the deadline no longer cuts; box_status
gives the minutes and what holds them. The setup agent clones the repository itself (the copy step
copies only the accepted files and the identity); in run 7 it cloned, the doctor passed and the goal was
met in its first turn, 17 seconds. Skipping the model when the doctor already passes is not built: before
the agent the repository is not cloned and no session holds the sign-in the doctor checks, so the doctor
cannot pass then; a copy step that clones with the granted GitHub token would be the larger change.

In-app run 8, 26 November 2026, on demand: **all twelve steps passed** in 5.3 minutes with real sign-ins.
Seen in the app: **LIVE-BOX-START-FORM** (item at once, transfer review, setup met with the doctor's nine
lines ok, agent running, "25 ms round trip"), **LIVE-MCP-LINK** (`box_status` from real Claude:
"BOXSTATUS size=small free=33GB idle_stop=30"), a goal on a box with a real model (started from the
form, one instruction, met; card "Finished · Goal met"), the refusal half of **LIVE-MCP-LIMITS**
(`box_resize` to large refused naming the limit), **LIVE-BOX-MENU** (Stop box; opening started nothing;
Start box brought it back, connect 2, the session offered to resume), **LIVE-SETTINGS** (running since;
Look now: this installation's), Terminate box… with its text, the box gone and the sweep by tag empty.
The service log showed no 15-second bridge drops; both bridges ended with "closed" at the Stop box.
Not yet seen in the app: **LIVE-MCP-NOT-CONNECTED**, the resize half of **LIVE-MCP-LIMITS**,
**LIVE-APP-IDLE-STOP**, **LIVE-RUN-LIMIT**, a goal that runs on with the app closed, Terminate from
Settings; the second scenario covers all but LIVE-MCP-NOT-CONNECTED and LIVE-RUN-LIMIT.

**Second scenario (`ACT_BOX_SCENARIO=away`).** The same variables, cleanup and failure output; after the
agent runs and `box_status` answers it: (b) a goal of several turns (one line a minute to `PROGRESS.txt`,
three lines, then `LIVE_AWAY_DONE.txt`; 6 instructions, half an hour); once it runs the app, its service
and its local supervisor are closed and the run checks that neither socket of the data folder answers
(the run cannot see process ids of a detached service, so it checks the sockets instead); after six
minutes the app starts again on the same folder and the run asserts the link came back by itself
(another connect), the goal met with its last check inside the closed period, at least three
instructions, the item's last turn end inside the closed period (hooks journaled on the box), three
ordered lines in `PROGRESS.txt` read over ssh, and "Goal met" on the card; (c) the agent resizes its box
to medium with `box_resize` (the answer says the box stops and its process ends; on spot it says the
disk moves, the same code path the script proved), the box comes back as medium, the session is
resumed and `box_status` says medium; (d) the idle time set to 6 minutes, the smallest the form takes
(0.1 hours; there is no shorter one), the box's own idle timer stopped over ssh (the run builds the ssh
command as box-live does, with the installation's key and the pinned host key), the view closed; the app
must stop the box itself (`idle: stopped by the app` in the service log) and the card reads stopped
since; (e) Terminate… from the box's row in Settings → Remote boxes. Command:

```sh
ACT_BOX_LIVE=1 ACT_BOX_SCENARIO=away ACT_BOX_PRICE=on-demand <the same variables as above> npm run test:box-live
```

**Third scenario (`ACT_BOX_SCENARIO=setup-agent`).** The same variables, cleanup and failure output; Settings as in the
first, plus Subnets set to a well-formed subnet id that does not exist, and When setting up a box fails left at its default
(a setup agent fixes it). `ACT_BOX_LIVE_DRY=1` runs its settings step only, as for the others.

- **LIVE-SETUP-AGENT** Start a Claude agent with Runs on: New box (small, `ACT_BOX_PRICE`). The create fails on the missing
  subnet; the card says "A setup agent is fixing: …" naming the subnet, and no setup agent's card is on the map. Show box
  setup agent puts it beside the waiting agent, linked to it; its terminal, read through the supervisor, ends up with no
  permission prompt, first-run or trust screen (the app answers the trust screen of the setup agent's own folder at its next
  look; the run fails with the screen's text and a screenshot if one stays); Hide box setup agent takes it off again. Within
  20 minutes the box connects and its setup ends met. The run records Subnets in Settings now (cleared or real subnet ids),
  the setup agent's last sentence as the waiting item shows it, and its transcript tail, masked, in
  `setup-agent-transcript.txt` beside the screenshots; it asserts the setup agent's session ended, both setup agents' items
  off the map, and Needs me nowhere. Seen live 27 November 2026 (below).
- **LIVE-COST** The opened agent's header cost line and its title (whether prices were read or listed are both recorded),
  and Session → Show box health / Hide box health on the real box. Seen live 27 November 2026 (below).
- **LIVE-LEAVE** Send the agent to the Undermap: the question asks what happens to the box; Terminate box… and its
  confirmation; the box is gone, both setup agents' items are removed and the setup agent's status file is gone. Then the
  sweep line. Seen live 27 November 2026 (below).

```sh
ACT_BOX_LIVE=1 ACT_BOX_SCENARIO=setup-agent ACT_BOX_PRICE=<spot|on-demand> <the same variables as above> npm run test:box-live
```

**Fourth scenario (`ACT_BOX_SCENARIO=board`, LIVE-MCP-BOARD).** The same variables, cleanup and failure output, plus
`ACT_BOX_BOARD_URL`, an existing public pull request (`https://github.com/<owner>/<repo>/pull/<number>`) that nothing
writes to. Settings as in the first, plus Automatic reviews on (Claude). After the agent runs and `box_status` answers,
one prompt has it register the URL as its guide says, report the node ids its call returned, try a `workspace.text`
item, the same URL with a `context` link, `workspace_create_item` and a Slack message URL, report each refusal, and
report how `agent.context` lists the pull request; it is told to open, change or comment on nothing. The run asserts from
this computer: exactly one new item, a pull request for that URL, its resource marked with this box, one reference link
between it and the agent carrying the box mark, placed within 900 px of the agent; every `box <id> apply answered with
nodes …` line of the service log names only the agent and that item; at least three `box <id> refused …` lines, among
them the URL-item refusal; after two minutes no review run on the map. The agent's transcript tail goes, masked, to
`board-transcript.txt` beside the screenshots and its BOARD- lines into the run's output. Then Terminate box… from the
Session menu and the sweep line. What it cannot assert: what the agent printed is only its own words (the refusal texts
and the context entry are recorded, not checked); the log names the node ids of each apply answer, not its whole body,
and a refusal in the agent's bridge before the service (`workspace_create_item` is not registered for a box) leaves no
service line; no review in two minutes does not prove none would start later. `ACT_BOX_LIVE_DRY=1` runs its settings
step only.

```sh
ACT_BOX_LIVE=1 ACT_BOX_SCENARIO=board ACT_BOX_BOARD_URL=https://github.com/<owner>/<repo>/pull/<number> <the same variables as above> npm run test:box-live
```

Board run 1, 29 November 2026, spot, from `807f2a2f`: steps 1–7 passed. Seen in the app: the setup met with the
doctor's nine lines ok, the agent running ("25 ms round trip"), `box_status` through the link; the pull request item
on the map 240 px from the agent, linked to it as a reference with the box mark, no other new item; one apply answer in
the service log holding only the agent and the pull request; four refusals logged (the agent's first call used a wrong
type id, `github.pr`, and was refused before it retried with `github.pull-request`; then the text item, the `context`
link and the Slack URL); `workspace_create_item` was not there for the agent ("No matching deferred tools found"), as
it is not registered for a box; `agent.context` listed the pull request `summary-only` with empty facts (the agent's
words); no review run in two minutes with Automatic reviews on. Step 8 failed in the driver: the card's click was
intercepted by the agent's open view; the run now uses the open view's Session menu (checked in dry mode, which does not
reach step 8). Not seen: step 8 onward (Terminate box… from the Session menu and LIVE-SWEEP in this scenario); the
failure path terminated the box, and the tag sweep found only the `act-box` security group, which the app keeps for later
boxes and only `sweep --terminate` removes, as after every run. Since then the box guide names the type ids for a pull
request, an issue and a web link (guide v2026-11-29.2).

Away run 1, 26 November 2026, on demand: steps 1–6 passed (the goal ran; app, service and local
supervisor closed; nothing of the data folder answered); after the reopen the link came back by itself,
but the goal read paused, "the agent was stopped", from the moment the app closed. Cause: quitting the
app closed every session it listed, and the list joins every connected supervisor, so the box session was
stopped with this computer's and its goal paused (`sessions.stop` pauses a goal). The app's recovery
then resumed the box agent as a new process, so the item kept the stale paused goal. Fixed since:
quitting closes only this computer's sessions (BOX-GOAL-11), only an explicit stop pauses a goal
(BOX-GOAL-12: a process that ends soon after the person typed is no longer taken as their stop), the app
reads every box goal from the box supervisor when it comes back, and the run prints what the box
supervisor says right after the reopen, the agents' lines and the box's files on any failure.

Away run 2, 26 November 2026, on demand. Seen live: a box session and its goal loop keep running with the
app, its service and its local supervisor closed ("back after 362 s: the box session is running"), and
the link and both tool bridges come back by themselves on reopen. Not yet seen: the goal reaching met
while closed (it stopped 20 seconds after it started, by the repeats rule: the agent started a background
job and ended its turn twice, the supervisor instructed again 10 seconds later, and the silent check
counted as the same output each time), the resize, the app-side idle stop, Terminate from Settings. The
driver's ssh read after the failure was refused: its control path under the data folder was too long.
Fixed since: no progress now needs a turn without any tool use as well as an unchanged check (a silent
check alone never counts; BOX-GOAL-01), checks are paced at least 30 seconds after an instruction and
wait for background work a turn end reports (BOX-GOAL-02), the driver's ssh files live in a short folder
under /tmp, the away goal works in the foreground, and a stopped goal prints its reason.

Away run 3, 26 November 2026, on demand. Seen live: with the new no-progress rule the goal was still
running after 361 s with the app closed ("its goal is running, 1 instructions so far"), and the driver's
ssh read over the short control path worked. Not yet seen: the goal reaching met. It ran out of the
driver's wait: after the first turn ended (about 16:37:10, its PROGRESS.txt line written by a foreground
command) the next check came at 16:47:12, the full 10-minute background wait, so the turn end had
reported background work still running and nothing ended it or started a turn; a three-turn goal then
needs over half an hour. Fixed since: only the agent's own unfinished work (shells, subagents, workflows
with status running or pending) holds a check, never monitors, teammates, MCP tasks, cloud sessions or a
task without a status; the hold is at most 2 minutes and at most a third of the remaining time; the goal
says what it waits for and keeps a journal of its last events, which the run prints; the away goal runs
45 minutes and the run waits 25 minutes after the reopen for met.

Away run 5, 26 November 2026, on demand. Seen live: a goal of three instructions met entirely while the
app, its service and its local supervisor were closed (instructions 53 and 55 s apart, two waits for
"1 background task: shell Wait 45 seconds in the background", each ended when the task did, the check
exiting 0 at 17:24:30); waits for background tasks named and bounded; on return the link and tools came
back by themselves and the goal read met. Not yet seen: the card after the return (it read Needs me
"Agent waiting" instead of "Finished · Goal met", and so did "Box setup"), the resize, the app-side idle
stop, Terminate from Settings. Cause: Claude's idle notice after the met goal raised "Agent waiting",
and the turn end read on return restated "Agent finished"; the same idle notice would have done so a
minute after a goal met with the app open. Fixed since: a met goal speaks for the turn it ended (no
"Agent waiting" after it, no "Agent finished" read after it, either journal order), a met setup ends its
agent and raises no Needs me, and the run checks the card first and prints the items when it fails.

Away run 6, 26 November 2026, on demand: **all twelve steps passed** in 21.3 minutes with real sign-ins.
Seen in the app: a goal that runs on with the app, its service and its local supervisor closed (met 159 s
after the close, while closed, 3 instructions 52 s and 55 s apart, 2 of them while closed, PROGRESS.txt 3
lines in order), the card "Finished · Goal met" right after the return; the resize half of
**LIVE-MCP-LIMITS** on an on-demand box (the agent resized its own box to medium inside the person's
limit, the box came back, "connect 3, after resize", and `box_status` said medium);
**LIVE-APP-IDLE-STOP** (idle time 6 minutes, the box's own timer stopped, the view closed: "idle: stopped
by the app (no input or output for 7 minutes)", the card stopped since); Terminate from the box's row in
Settings → Remote boxes with its confirmation, the box gone, the sweep by tag empty.

Spot run, 27 November 2026, on the final state of the branch, with spot boxes created from the app.
Seen live: a spot box created from the app (scenario 1, all twelve steps: "Runs on a box · small, 2 vCPU
8 GB · spot · 40 GB · 34 ms round trip"); a goal met while the app was closed on a spot box (away
scenario, 172 s after the close, 3 instructions). Not seen: the resize of a spot box by its agent. The
agent called `box_resize` medium and had no answer after two minutes; the box stayed connected and small.
Cause found in the code: the resize began inside the tool call, its first provider call ran before the
answer went back, and its disconnect could close the tool bridge before the answer reached the agent.
Fixed since: the answer comes first, and the resize starts at the agent's next turn end or 5 seconds
later. The run now reads the resize from the app's record and keeps service.log next to its screenshots.

Away run on spot, 27 November 2026, tip 82320eee: **all twelve steps passed** in 23.2 minutes with real
sign-ins. Seen live: the goal met 159 s after the close, while closed, 3 instructions; the agent resized
its own spot box to medium within the person's limit: the tool answered first, the app moved the disk
to a new machine ("connect 3, after resize" about three minutes after the reconnect), the box came back
and `box_status` said medium after Resume; the app's idle stop ("idle: stopped by the app (no input or
output for 6 minutes)"); Terminate from Settings; the sweep by tag clean; the masked service.log kept
next to the screenshots.

Seen live in the app since 27 November: a spot box created from the app, and a resize of a spot box by
its agent (the disk moved to a new machine).

Default scenario on spot, 27 November 2026, from `a5836a66`: **11 steps passed** in 6.9 minutes. The setup
ran without a review step and met; "Runs on a box · small, 2 vCPU 8 GB · spot · 40 GB · 23 ms round trip";
`box_status` through the link; the goal met; `box_resize` beyond the limit refused; Stop box and Start
box; Settings and Look now; terminate; the sweep by tag empty.

Setup-agent scenario on spot, 27 November 2026, from `0b35a102`: **12 steps passed** in 4.9 minutes, the
sweep by tag empty afterwards.
- **LIVE-SETUP-AGENT**: the create failed on the missing subnet; the card said a setup agent is fixing it;
  nothing new on the map. Show box setup agent put it beside the waiting agent with its link; the trust
  screen of its own folder was answered by the app and no prompt showed; Hide took it off the map. The
  agent read the account, cleared the installation's subnets through its tool and retried, and created
  nothing in the account. The box connected about 3 minutes after the failure and its setup met; both
  setup agents off the map and the local session exited; Needs me nowhere.
- **LIVE-COST**: the header read "≈ $63/mo · $0.00 so far", its title "m7g.large at $0.08/hour (spot now) |
  disk 40 GB at $3.81/month | counted since …": the spot price and the disk price were read live. Show
  box health showed "Box set up · 9 of 9 ok".
- **LIVE-LEAVE**: Send to Undermap asked; Terminate box… confirmed; the box gone, both setup items and the
  setup agent's status file removed.
- Earlier attempts the same day: first the local setup agent sat on Claude Code's folder trust screen in
  the project folder (fixed: its own folder under the data folder, the trust screen of that folder
  answered, the goal set once the session reports); then the screen was detected but not recognised as
  its own folder (words placed by column moves were dropped, and its 42-character folder name was masked
  as a token; fixed: column moves read as spaces, the screen read unmasked for recognition).
- Seen: the local setup agent runs with the person's own local Claude configuration; their hooks and
  plugins ran in it.
- The waiting item showed the setup agent's last paragraph ("One thing I couldn't check: …") rather than
  what it changed; since, its prompt asks for a final "Changed: …" line and the item shows that.

Never seen live (all recorded, none claimed):
- **LIVE-SPOT-FALLBACK**, the on-demand fallback (built 27 November 2026; it needs a moment without
  spot capacity);
- a real interruption notice from the provider;
- **LIVE-MCP-NOT-CONNECTED**, **LIVE-RUN-LIMIT**, **LIVE-BUILD-SWITCH**;
- Codex on a box (not built).
- **LIVE-LEAVING** (built 27 November 2026): Stop box from the question when a box agent leaves the map, on a real
  box (Terminate box… from it was seen, LIVE-LEAVE); the stopped-box reminder after the days pass.
- **LIVE-COST** (seen 27 November 2026: the spot and disk prices were read live). Not seen: a real price read failing,
  and the cost "so far" over real hours against the provider's bill. Notes for that check: `aws
  pricing get-products` in us-east-1 answers the on-demand price of the box's type in its region and the gp3 price, and
  `aws ec2 describe-spot-price-history` the spot price of its zone, as the hand-made fixtures assume; whether the box
  profile may read the price list at all (`pricing:GetProducts`), else the list estimate stands, marked; the header line
  of a running and a stopped box against the provider's own bill for the same hours (it leaves out data transfer and
  taxes).
- **LIVE-SETUP-AGENT** (seen 27 November 2026, a missing subnet fixed by clearing the installation's subnets). Not
  seen: a setup agent creating something in the account (the default network, a security group) and its `act:` tags; a
  setup agent giving up at its deadline; a box made in named subnets (`subnetIds`) and its disk move there.
- The clouds at box agents (BOX-MAP-06) are visual only and were not judged live.

If the workspace service keeps a session attached while no view is open, (d) waits its full 20 minutes
and fails: that would be a finding, not a reason to weaken the check.

Decided since (27 November 2026): a new spot box that finds no capacity (seen three times on 26 November
for the small size in all three zones) falls back to on demand by itself, BOX-CREATE-05.

Seen in the first supervised run, 26 November 2026:
- **LIVE-PREFLIGHT**, launches of spot and on-demand boxes, the security group with its tags and the
  host key read through remote commands worked. A small spot box was placed as `m7g.large` once and
  `m6g.large` once.
- **LIVE-SAFETY-SHUTDOWN**, first half: a shutdown was scheduled about two hours ahead after the first
  trusted script. The cancel by the install was not reached (no link).
- A failed create stopped its machine; its spot request then showed `marked-for-stop`, later
  `disabled` / `instance-stopped-by-user`. Starting that machine by hand was refused with
  `IncorrectSpotRequestState` while `marked-for-stop`, allowed once the request showed
  `instance-stopped-by-user`, and could then fail with `InsufficientInstanceCapacity`. The app treats
  both refusals as "stopped: try again later or move the disk".
- **LIVE-SWEEP**: `terminate` and `sweep --terminate` removed the machine, disk and security group;
  nothing was left.
- The link never came up: the session plugin could not run on the computer of the run (wrong
  processor type), so every attempt ended in ssh's "Connection closed by UNKNOWN port 65535". Since
  then create and preflight check the plugin first, the link reports the proxy command's own reason,
  and a connect stops after the same lasting failure five times in a row.
- Second and third passes, 26 November 2026: spot create, install and connect worked; 50 `hello` round
  trips took min 21 / median 26 / p95 70 ms. Growing the disk 40 → 50 GB online worked (the root
  filesystem showed 48G). After the install the safety shutdown was cancelled ("No scheduled
  shutdown"), so **LIVE-SAFETY-SHUTDOWN** is seen in full; `act-supervisor`, `act-idle.timer` and
  `act-interruption` were active, the cloud-init file written and node-pty loaded.
- **LIVE-REPLACEMENT-ROOT**, seen as far as the attach: in `move-disk` on a spot box the old machine
  stopped, its request was cancelled, a replacement launched (`m8g.large`) and stopped, its own root
  disk detached and deleted, the old machine terminated, and the box disk attached as `/dev/sda1`.
  The replacement's start then failed with `IncorrectSpotRequestState` while its request was still
  `marked-for-stop` after the stop; a start now waits for the request to settle. Not yet seen: the
  replacement booting from the box disk, and everything after it in the move.
- Fourth pass, 26 November 2026: spot create with install; the link with a median round trip of
  22–31 ms over several connects; `shell-session` printed `ok` before the move, after the move and
  after the restart.
  - **LIVE-HOSTKEY-MOVE** seen: `connect` after `move-disk` succeeded without a re-pin.
  - **LIVE-REPLACEMENT-ROOT** seen in full: the replacement started and ran from the box disk.
  - Growing the disk online worked again.
  - **LIVE-IDLE-STOP** seen: idle time set to 10 minutes at 09:22 UTC, the machine stopped itself at
    09:37; `start` by hand afterwards brought it back and `shell-session` printed `ok`.
  - Right after the idle stop, `status` still showed the record as `connected` while the account
    showed the machine stopped: the record was not compared with the account. Fixed: `status` compares
    the record with the account first, the minute refresh treats a stopping machine as stopped, a
    connect to a machine the account shows stopped leaves the box `stopped` without waiting for a link,
    and records read `not connected` when the app starts until their link is up.
  - `terminate` and **LIVE-SWEEP** seen again: nothing tagged `act:test=1` was left.
- Fifth pass, 26 November 2026, on a spot box with the setup build:
  - **LIVE-BASE** seen: the install with the base steps finished; the doctor found the agent CLI.
  - **LIVE-DOCTOR** seen: `ok` for supervisor, terminal, disk (12 % used, 33 GB free), agent-cli and
    hooks; `FAIL` for agent-sign-in and git-identity, as expected on a box not yet set up.
  - **LIVE-AGENT-SESSION** seen: exit 0, launch files and the journaled hook arrived.
  - `shell-session` printed `ok`.
  - **LIVE-SECRET-PROVIDE** failed: the throwaway's name began with `ACT_`, which the app keeps for
    itself, so the box supervisor refused the set and the launch went ahead without it (no secrets
    file on the box). The routing was right: the set went to the box, as a runtime test with two real
    supervisors now shows. The failure was hard to read because the app's line gave no reason and the
    step read the box's answer as one shifted line. Fixed since: the line names the supervisor's
    reason (values cut out), the step uses a name a supervisor takes and reads the file's mode, the
    folder's mode and the value's hash each on its own, failing with "no file" when there is none.
  - The install log shows one `npm warn install-scripts` line. It comes from the bundle step, the
    only `npm install` left (node-pty and node-addon-api from their checked tarballs; the agent CLIs
    are only `npm pack`ed). npm 11 skips dependency install scripts and says so; the step then builds
    node-pty's native module itself and fails unless a terminal opens, and the doctor's terminal line
    was `ok`. Harmless.
  - `~/.act-box` was 0755 with its log and progress world-readable; now the folder is 0700 and those
    files 0600.
- Not yet seen: LIVE-INTERRUPTED-START, LIVE-TOKEN-NEW-IMAGE, LIVE-BUILD-SWITCH,
  LIVE-SPOT-REQUEST-FAILED, LIVE-ROOT-DEVICE as a separate comparison.

Downloads of the base script and how each is checked (open gaps kept on purpose are the ones not
verified against a pin):
- Ubuntu packages (build tools, git, gh, tmux, jq, unzip, `docker.io`): apt checks the archive's
  signature; versions are not pinned.
- The Node tarball: checked only against `SHASUMS256.txt` from the same origin, whose signature is
  not checked (not verified against a pin).
- node-gyp fetches Node's headers while building node-pty: not verified.
- `node-pty`, `node-addon-api`: pinned by the lockfile's integrity, checked before install.
- The agent CLIs: pinned version and integrity, checked before unpacking.
All of them rely on the transport's certificates.

## 11b. Rules and the tests that prove them

Every BOX-* and SECRET-* rule of the specification with the test files that prove it, as of
27 November 2026. A test of a fake account or a stand-in agent proves the app's side only; what was
seen live is in section 11a. Rules without a test: 1 (SECRET-03).

| Rule | What | Proved by |
|---|---|---|
| BOX-CONFIG-01 | Box configuration | src/resource-plugins/items/remote-box/start-form.test.ts |
| BOX-CONFIG-02 | Last values are defaults | src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-CONFIG-03 | Size and disk | packages/remote-boxes/lifecycle.test.ts |
| BOX-COST-01 | Idle stop | packages/remote-boxes/idle.test.ts |
| BOX-COST-04 | The app's own idle stop | src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-COST-06 | A box stopped for long | src/resource-plugins/items/remote-box/leaving.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-COST-05 | What a box costs, estimated | packages/remote-boxes/prices.test.ts, packages/remote-boxes/cost.test.ts, packages/remote-boxes/cli-machines.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-CREATE-01 | A box | packages/remote-boxes/cli-machines.test.ts |
| BOX-CREATE-02 | Tags | packages/remote-boxes/lifecycle.test.ts |
| BOX-CREATE-03 | The launch walk | packages/remote-boxes/lifecycle.test.ts |
| BOX-CREATE-04 | No roles made | packages/remote-boxes/lifecycle.test.ts |
| BOX-CREATE-05 | Spot without capacity falls back to on demand | packages/remote-boxes/lifecycle.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, src/resource-plugins/items/remote-box/card.test.ts |
| BOX-DISK-01 | Container hygiene | packages/remote-boxes/doctor.test.ts |
| BOX-GOAL-01 | A goal | packages/session-runtime/goals.test.ts |
| BOX-GOAL-02 | The supervisor runs the loop | packages/session-runtime/goals.test.ts, tests/runtime/goals.test.mjs |
| BOX-GOAL-03 | Met and stopped are cues | packages/workspace-service/goals.test.ts, packages/workspace-service/session-supervisors.test.ts, packages/core/completion-attention.test.ts |
| BOX-GOAL-04 | Asking pauses | packages/session-runtime/goals.test.ts |
| BOX-GOAL-05 | An ended process is continued | packages/session-runtime/goals.test.ts, tests/runtime/goals.test.mjs |
| BOX-GOAL-06 | Goals are journaled | src/agents/goal-text.test.ts |
| BOX-GOAL-07 | Local goals | tests/runtime/goals.test.mjs |
| BOX-GOAL-08 | Permissions | packages/session-runtime/claude-box.test.ts |
| BOX-GOAL-09 | The guide | packages/session-runtime/goals.test.ts |
| BOX-GOAL-10 | An agent's goal is a proposal | packages/session-runtime/goals.test.ts |
| BOX-GOAL-11 | A box goal outlives the app | packages/workspace-service/session-supervisors.test.ts |
| BOX-GOAL-12 | Only the person's stop pauses a goal | tests/runtime/goals.test.mjs, packages/session-runtime/ctrl-c-quit.test.ts |
| BOX-LINK-01 | One key per installation | packages/remote-boxes/lifecycle.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-LINK-02 | The pinned host key | packages/remote-boxes/link.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-LINK-03 | One connection per box | packages/remote-boxes/link.test.ts, tests/runtime/box-link.test.mjs |
| BOX-LINK-04 | The supervisor on the box | packages/remote-boxes/install.test.ts, tests/runtime/supervisor-node.test.mjs |
| BOX-LINK-05 | Round-trip time | packages/remote-boxes/link.test.ts, src/resource-plugins/items/remote-box/card.test.ts |
| BOX-MAP-01 | The box mark | tests/e2e/remote-boxes.spec.ts, src/resource-plugins/items/remote-box/card.test.ts |
| BOX-MAP-02 | An agent placed on a box | packages/workspace-service/agents.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, src/resource-plugins/items/remote-box/start-form.test.ts |
| BOX-MAP-03 | The box's line on the card | src/resource-plugins/items/remote-box/card.test.ts |
| BOX-MAP-06 | Clouds at an agent on a box | src/resource-plugins/items/remote-box/clouds.test.ts, src/resource-plugins/items/remote-box/card.test.ts, src/resource-plugins/pixel-glyphs.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-MAP-05 | A box agent leaving the map | src/resource-plugins/items/remote-box/leaving.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-MAP-04 | The box in its agent's view | src/resource-plugins/items/remote-box/card.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-MCP-01 | Goal tools | packages/mcp/box-tools.test.ts, packages/workspace-service/box-placements.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-MCP-03 | Tools through the link | packages/remote-boxes/box/mcp-pipe.test.ts, packages/remote-boxes/link.test.ts, packages/session-runtime/claude-box.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, src/resource-plugins/items/remote-box/mcp-endpoint.test.ts |
| BOX-MCP-04 | What a box may do here | packages/core/box-callers.test.ts, packages/core/item-links.test.ts, packages/workspace-service/agent-context.test.ts, packages/workspace-service/box-callers-service.test.ts, packages/workspace-service/auto-review.test.ts, packages/workspace-service/attach-titles.test.ts, packages/mcp/box-tools.test.ts, src/resource-plugins/items/remote-box/mcp-endpoint.test.ts |
| BOX-RUNTIME-01 | A session belongs to a supervisor | packages/session-runtime/supervisors.test.ts, packages/workspace-service/session-supervisors.test.ts, apps/desktop/session-router.test.ts |
| BOX-RUNTIME-02 | An agent prepared for its box | packages/session-runtime/claude-box.test.ts, packages/session-runtime/supervisor-launch-files.test.ts, packages/workspace-service/agents.test.ts, packages/workspace-service/box-placement.test.ts |
| BOX-RUNTIME-03 | Hooks through the supervisor | packages/session-runtime/supervisor-hooks.test.ts, packages/workspace-service/journaled-hooks.test.ts |
| BOX-RUNTIME-04 | A standalone supervisor | packages/remote-boxes/install.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETTINGS-01 | Settings → Remote boxes | tests/e2e/remote-boxes.spec.ts |
| BOX-SETUP-01 | The base script | packages/remote-boxes/install.test.ts |
| BOX-SETUP-02 | What goes to a box | src/resource-plugins/items/remote-box/boxes.test.ts, src/resource-plugins/items/remote-box/transfer.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-SETUP-04 | The setup agent | src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETUP-04a | `act-box doctor` | packages/remote-boxes/doctor.test.ts, tests/runtime/box-doctor.test.mjs |
| BOX-SETUP-06 | A box agent that does not start | src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETUP-AGENT-01 | A setup agent fixes a box that does not come up | src/resource-plugins/items/remote-box/boxes.test.ts, packages/remote-boxes/setup-agent.test.ts |
| BOX-SETUP-AGENT-02 | What it holds | packages/remote-boxes/setup-agent.test.ts, packages/session-runtime/claude.test.ts, packages/session-runtime/supervisor-secrets.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETUP-AGENT-03 | Its prompt is its only rule | packages/remote-boxes/setup-agent.test.ts, packages/remote-boxes/install.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETUP-AGENT-04 | Its tools and its goal | src/resource-plugins/items/remote-box/boxes.test.ts, packages/mcp/box-tools.test.ts, packages/core/box-callers.test.ts, packages/workspace-service/lifecycle.test.ts |
| BOX-SETUP-AGENT-05 | Subnets instead of the default network | packages/remote-boxes/lifecycle.test.ts, packages/remote-boxes/cli-machines.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETUP-AGENT-06 | One per box | src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SETUP-AGENT-07 | The setting | src/resource-plugins/items/remote-box/boxes.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-SETUP-AGENT-08 | Off the map, shown on request | src/resource-plugins/items/remote-box/card.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts, tests/e2e/remote-boxes.spec.ts |
| BOX-SPOT-01 | Spot by default | packages/remote-boxes/cli-machines.test.ts, packages/remote-boxes/lifecycle.test.ts |
| BOX-SPOT-02 | The interruption notice | packages/remote-boxes/interruption.test.ts, src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-SPOT-03 | Moving the disk | packages/remote-boxes/lifecycle.test.ts |
| BOX-SPOT-04 | Moves need the app | src/resource-plugins/items/remote-box/boxes.test.ts, packages/remote-boxes/lifecycle.test.ts |
| BOX-SPOT-05 | The disk is kept | packages/remote-boxes/lifecycle.test.ts |
| BOX-SPOT-06 | Terminate cancels first | packages/remote-boxes/lifecycle.test.ts |
| BOX-STATE-01 | Box records and operations | src/resource-plugins/items/remote-box/boxes.test.ts |
| BOX-TEXT-01 | Text from a box | packages/remote-boxes/box-text.test.ts, packages/remote-boxes/link.test.ts |
| BOX-UPGRADE-01 | No unattended kernel upgrades | packages/remote-boxes/install.test.ts |
| SECRET-01 | A secret | packages/workspace-service/secrets.test.ts |
| SECRET-02 | Grants | packages/workspace-service/secrets.test.ts |
| SECRET-03 | Settings → Secrets | no test |
| SECRET-04 | Values live in the session | tests/runtime/secrets.test.mjs, packages/session-runtime/supervisor-secrets.test.ts |
| SECRET-05 | On every connect, the current set | packages/workspace-service/secret-delivery.test.ts, tests/runtime/box-secrets.test.mjs |
| SECRET-06 | The agent's secrets tools | packages/mcp/secrets.test.ts, packages/workspace-service/secrets.test.ts |
| SECRET-07 | Values stay out of the app's records | packages/workspace-service/secrets-guard.test.ts |
| SECRET-08 | A missing secret does not stop a launch | packages/workspace-service/secrets.test.ts |
| SECRET-09 | Project grants follow the person's placement | packages/workspace-service/secrets.test.ts |

## 12. Not in this plan

Other clouds, moving a box to another zone, more than one agent per box, predicted local echo, signing commits on
the box, resize without the app connected.
