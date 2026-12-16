# Changelog

Releases are Git tags (`vX.Y.Z`); `npm run update` moves a checkout to the newest one. Entries contributed by others name
their pull request and author.

## 0.33.0 — 2026-12-16

### Updates
- **Backup before an update**: Update and restart in Settings → General → About now saves and verifies a backup of the table and its session recordings before it updates, and keeps the newest three. **Backup folder before an update** under it shows where they go (beside the app data folder by default) and lets you choose another folder. If the backup fails, nothing is updated and About says why. (#54, @pmallol)
- **Opening the app during an update no longer breaks the update**: the app says it is updating and closes again, and opens by itself when the update is done. A failed second attempt now says why. (#56, @timohuovinen)

### Agents
- **OpenCode 2**: sessions start through its interactive `mini` command, with the selected model, opening prompt and table tools. (#57, @timohuovinen)
- **Agents add an item by its URL**: `item.add` with `data: {url}` now works for every type that is created from a URL, such as a pull request, an issue or a web link, as the agents' guide says, and the title may be left out. Data that does not fit is refused with the wrong fields by name and the expected shape.

### Map
- **W, A, S and D move the map**: hold a key for a smooth glide, two for a diagonal, Shift for speed. The keys are matched by position, so they sit in the same place on other keyboard layouts, and they leave text fields, terminals, open items and ⌘ shortcuts alone. Controls (`?`) lists them.
- **W, A, S and D move the map in even steps**: the map now moves once per display frame and by whole device pixels, no longer also on every key repeat.
- **Q and E zoom the map**: hold Q to zoom in and E to zoom out, smoothly around the middle of the view; Shift zooms faster. They work beside W, A, S and D, so you can move and zoom at once, and follow the same rules: matched by position, left alone in text fields, terminals and open items, and ⌘Q and ⌘E keep their meaning. Controls (`?`) lists them.
- **Group names count only what you see**: an agent kept off the map, such as a rollout's validation agent, no longer belongs to a group on the map, and counts neither in the group's name nor on a project's dashboard nor in the Undermap. A group with such an agent may change its name or colour once.

### Checkly On-call
- **Your shift, alerts and incidents on the map**: connect your account with a user API key in Settings → Connections (“How to connect” links the page where you create the key and shows the command that stores it in the system keychain), then add its item from the add menu. It shows until when you are on call and lists the open alerts and incidents, who is on call now and your next shifts. Open incidents, and alerts that are open while you are on call, get their own cards beside it; one you delete does not come back, and a resolved one stays, done, until you remove it. A firing alert that pages you is in Needs me. Each item opens its own page on the web from its right-click menu and its open view: the account's alerts, that alert or that incident. Settings → Items → Checkly On-call chooses what gets a card. The app reads once a minute while it is open; it does not replace the phone that pages you.
- **Acknowledge, snooze, escalate and resolve** an alert from its open view. Only you can: agents are refused. Escalating and resolving ask first.
- **An agent investigates each alert that pages you** (on by default, **Investigate alerts that page me** turns it off): a hidden Claude or Codex agent looks for the cause, judges from 30 days of history whether the alert is flaky or its settings no longer fit, and may open a draft pull request in a GitHub repository of its working directory (**May open draft pull requests**). Its findings are at the top of the alert, with the evidence, the fix and the settings it would change. At most two run at a time per account, and each ends after 45 minutes of work. If one waits for your input, the alert says so in Needs me. It follows the `alert-investigation` skill that comes with the app, or the skill of that name in your working directory, and is pointed to the other skills there.
- **Many alerts at once are one entry and one investigation**: alerts of the same open incident, or five or more that start asking within five minutes, share one entry in Needs me, on the Checkly On-call item, such as “13 alerts firing · P1”. It rings when they come together, when an alert of a higher priority joins, and when one fires again after none was asking. One agent investigates them together, looks for the cause that explains most of them and names those it does not explain; an alert that joins after it started is listed as not looked at. An investigation that already ran when the others came in runs on.
- **Clearer cards and open views**: a live card has its icon and its state in colour. The open views show your shift and the open counts on top, lists whose whole row opens the alert or incident, people with their initials, a marked timeline, and two columns when there is room.
- Not yet tried with a live account: everything above was tested against sample answers only.

### Menus
- **Pull request menus open at once, without asking GitHub**: Merge, Change state and Show/Ship are built from the pull request's last read, which now carries what they need, and the choice is sent to GitHub as it is; GitHub decides. The menus no longer read GitHub again in the background, and a background read makes no more requests than before. Only a pull request read by an older version reads its options once.
- **Approve and Cancel rollout open at once**: both are built from the rollout's last read, and the approval or cancellation is sent for the run you saw without reading the rollout first; GitHub refuses a gate that no longer waits or a run that already finished. If the run was re-run on GitHub since the last read, the choice goes to its newest attempt. The rollout shows “Approved · confirming” or “Cancelled · confirming” at once and goes back, with GitHub's reason, when GitHub refuses.
- **Change state of a GitHub issue opens at once**: it is built from the issue's last read, and the state you pick is sent without reading the issue first and shows at once as confirming. A state set on GitHub since the last read is replaced.
- **Change status of a Linear ticket opens at once**: the ticket's read now brings its team's statuses in the same request, so the menu needs no read, and the status you pick is sent without reading the ticket first and shows at once as confirming. A status set in Linear since the last read is replaced.
- **Checkly On-call alert menus open at once**: Acknowledge, Snooze, Escalate and Resolve are built from the alert's last read, which keeps the escalation counters when it brings them; only a read without them asks once, when Escalate is offered. The choice is the first request.
- **The way out of a provider menu says what stays**: Merge reads **Don’t merge**, Approve **Don’t approve**, Cancel rollout **Keep running**, closing a pull request and resolving an alert **Keep open**, escalating an alert **Don’t page**. Provider menus no longer end with a bare “Cancel”, which read like an action; Escape still closes them.
- **Declare an incident from the Checkly On-call item**: right-click it, or use its open view's header, pick Critical, Major, Medium or Minor, and name it; **Declare incident** stays unavailable until it has a name. It is sent once and never again: if it is not confirmed, the app asks you to look at the incidents before declaring it again. Only you can: agents are refused. The key needs the response-incidents:create permission, which How to connect now names. Not yet tried with a live account.

### Open views
- **Titles stay beside their icon**: the title of an open item that is in Needs me, such as a rollout waiting for approval, no longer slides to the middle of the header, and header actions that fit stay visible instead of going into the menu.

### Rollouts
- **Auto deploy no longer halts on an approval GitHub accepted**: when reading the rollout right after an approval failed, auto deploy stopped with “The approval could not be confirmed”. An approval, cancellation, merge, branch update, state change, retitle, reply or issue state change that GitHub confirmed is now done even if that read fails, and the item reads again on its next poll. Before halting on an approval whose outcome really is unknown, auto deploy reads the rollout once more and carries on when the gate no longer waits and the run has not failed or been cancelled.
- **A Codex validation of a larger rollout starts**: its request was longer than the opening prompt the app allowed Codex. The opening prompt is now held to what the platform takes (200,000 characters on macOS, 131,071 bytes on Linux and on a box, a 32,767-character command line on Windows), and a longer one ends the validation with a reason that names the limit. On Windows a larger validation still does not fit.
- **A hidden validation agent that waits for you says so**: while a validation agent the table started waits for your input, such as a permission or a Codex approval, its rollout shows in Needs me with “Validation agent waiting for your input”. Your own Codex approval and sandbox settings apply to a validation agent on Codex.
- **Auto validate keeps to the rollout's own agent**: while the chosen validation agent cannot start, the rollout's idle hidden validation agent is asked first, whatever it runs on, before an agent you connected.

### Fixes
- **A timer that stood still**: in one of the app's small extras the timer did not move after Start. It runs again.

## 0.32.0 — 2026-12-10

### Rollouts
- **Validations read the pull requests first**: a validation now gets the description of each pull request behind the rollout and of those it ships, as far as the table already has them (up to 3,000 characters each and 12,000 in all, template comments left out), and is told to read them first, check what they say the change does in the regions, clusters and components they name, and follow an “Agent validation instructions” section as added checks, which cannot change what counts as a pass. A description that is clipped or missing sends it to the pull request itself. Quick checks too.
- **Auto validate covers every rollout an auto deploy does not follow**: when auto deploy was started from one rollout of a merged pull request, the pull request's other rollouts were validated by nobody and their approvals were not held. Auto validate now steps back only for the rollouts the armed auto deploy follows.
- **Validations on Codex**: Settings → Items → Rollout → **Validation agent** chooses whether the validation agents the table starts itself run on Claude (the default) or Codex: Validate, Approve and validate, Auto validate, Auto deploy and Start a new agent. Quick checks run Codex on low effort and Slow and critical ones on high. After a switch, the next validation starts a new hidden agent on the chosen provider instead of asking the rollout's earlier one; an agent already on the map is asked as before. Known limit: on Codex a validation of a larger rollout (about eight or more shipped pull requests with descriptions) cannot start yet, because its request is longer than the opening prompt the app allows Codex; it ends inconclusive. Use Claude for those until this is fixed.

### Fixes
- **A large board no longer freezes when an item is merged or converted**: rechecking every connection after a provider item resolved to one already on the board, or after a link became a typed item, compared each connection with every other. On a board of about 2,000 items and 2,400 connections that held the workspace service for 30 to 40 seconds at a time, so the map stuttered and calls ended in “timed out; reconcile before retrying”. The check now reads the board once (about 20 ms on that board). (#58, @shiini2)
## 0.31.0 — 2026-12-08

### Needs me
- **One “Agent finished” while an agent waits**: an agent woken by a teammate or a background result while its test suite still runs no longer pings again at each turn end. An agent can say what it waits for and for how long (up to an hour); its item then stays working with that sentence, and you hear from it 3 minutes after the work ended, or with “Still waiting” once its time plus 3 minutes is up.
- **Agents can ask for you**: an agent puts its own item in Needs me with one short sentence that shows in the list, on the card and in the notification. Amber (My turn) when a large piece of work is done and worth a look, red (Asking me) when something it watches, such as a rollout, went wrong. An agent kept off the map, such as a rollout's validation agent, raises it on the rollout it checks, beside the rollout's own mark. A new request replaces the last one, also on another item, and agents are told to use it sparingly; the app holds them to it, at most one a minute, except red straight after amber. A seen request does not stay waiting, and ends when its agent is archived or deleted. A request never goes into a muted project.
- **Sound for urgent requests**: Settings → Notifications → **Let agents ask for a sound** (off by default) lets an agent's red request play the notification sound, even when Play a sound is off.
- **Card frames in the outcome colour**: every map card in Needs me now wears a frame in the colour of its corner mark: green when it went well (Agent finished, PR approved, Rollout finished), red when it went badly (Checks failing, Validation failed, an error), the tier's amber otherwise (dim amber for Finished). Finished cards get a frame, where they had none. A green frame is 2 px, as wide as the amber one of Asking me; My turn and plain Finished stay 1 px, on hover, focus and as a far-zoom icon's ring. Earlier and seen items stay without one, and so does an item that draws itself instead of a card.
- **Earlier rows open on hover**: rest the pointer on an Earlier row, or move keyboard focus to it, and it opens in place with the full reason, what the item is doing now, its project and when it was raised and seen. It folds when you move on, and no row moves under the pointer.

### Agents
- **Named Remote Control sessions**: a Claude agent started with Remote Control shows up in the Claude apps under its title on the map, such as “Validate · Checkout rollout”, instead of a name made from the computer's; an architecture overview reads “Explaining architecture of owner/repo#42” and a skill run “Running skill review”.

### Map
- **A finished rollout drops Auto deploy**: once a rollout under auto deploy has deployed and passed its validations, its card reads Passed with its duration again, while the pull request and its other rollouts still show Auto deploy.
- **Card cues stay readable**: a status cue on a map card no longer shrinks to a stub like “Q…”. It shows its whole label, its count, its first whole words with “…”, or its glyph alone, first cue first, with the full label in its tooltip. A rollout that auto deploy follows keeps its verdict on its own line again.
- **Something for December**: one of the surprises now notices the pointer, and does something when it keeps still.

### Rollouts
- **Validations of an archived rollout end**: a validation still waiting when its rollout was archived, sent to the Undermap or deleted now ends as No report by the usual rules, so its hidden validation agent is archived instead of staying open.
- **Archived validation agents are cleared away**: a validation agent the app started hidden is deleted 14 days after it was archived. Its validations, verdicts and reports stay on the rollout. An agent you put on the map and left there is never deleted this way.

## 0.30.0 — 2026-12-07

### Agents
- **Close from the terminal**: **Shift+Escape** closes an open agent or terminal view while you type in its terminal, and the session keeps running. Escape alone still goes to the agent. (#53, @pmallol)

### Settings
- **Search settings**: a field at the top of the Settings sidebar finds a page, section, provider or single setting by its name or description, and opens it, also under Advanced settings. ⌘F (Ctrl+F off macOS) goes to the field. (#50, @pmallol)

### Reviews
- **Pull requests with images**: a review or an architecture overview of a pull request that changes many images, such as screenshot baselines, no longer fails with “PR comparison exceeds the review size limit”. Only text changes count toward the limit now. (#52, @pmallol)

## 0.29.0 — 2026-12-04

### Install and updates
- **Homebrew on macOS**: `brew install --cask pelzerim/act/agentic-crafting-table` installs the app in Applications, with no `xattr` step; `brew upgrade --cask agentic-crafting-table` updates it. Building from a checkout stays the way on Linux and Windows and for working on the app; `npm run install:local -- --applications` puts such a build where the cask installed the app.
- **Update notice**: an app installed with Homebrew now says in Settings → General to quit it and run `brew upgrade --cask agentic-crafting-table` instead of `npm run update`. A downloaded app with no newer release known names the releases page.

### Needs me
- **Outcome colours**: wherever Needs me shows a reason in words beside its mark, the mark and the words now say how things went: green when it went well (Rollout finished, PR approved, Agent finished), red when it went badly (Rollout failed, Validation failed, Checks failing, an error), amber as before for everything else. This covers the Needs me rows, the corner mark and reason words on map cards, the project column's rows and their tooltip, a dashboard's Needs me rows and hover preview, the open item's frame bar and the reason in an Atlas item's tooltip. Each reason has its own colour; the mark takes the worst one of the item's tier. A row's edge follows its mark (a Needs me row on hover, a dashboard's Needs me row at rest and on hover). A mark that stands for several items takes the worst outcome among the items of its tier: the rail's Needs me slot (shape, fill, edge and number), the sheet's group marks and title counts, and the counts and marks in the project column, dashboards, the Atlas and on project plates. A neutral Asking me item keeps the Asking me mark amber even when My turn holds a failure. Card frames, Earlier, muted and seen rows, the rail at zero and the Dock badge stay as they were, and the tier's shape and words are unchanged. The rail's title and the counts' names say a green or red tier in words too (“2 asking (some went wrong)”, “1 finished (went well)”), and a pinned green or red slot stays unfilled on hover like an amber one.
- **Keep automatic reviews out of Needs me**: a new switch in Settings → Items → GitHub pull request → Automatic reviews (off by default). When on, reviews started by Review new pull requests, and reports a review workflow posts on its own, add their finished and to-review entries to Earlier instead of Needs me, its count, banners or notices. A failed automatic review still asks. Reviews you start yourself are unchanged.

### Agents and the map
- **Fewer refused writes**: an agent's change to the map (archiving, surfacing, editing an item, moving a to-do, …) is no longer refused because something else changed after its last read. It is applied to the current map when nothing it acts on changed since, apart from status such as summaries, activity and Needs me; changes that do not touch each other stack. When the same item, link or to-do did change, the refusal now names it and what changed it. An archive or delete read before a session started working or asking is refused, so it never stops that session. The same holds for the app's own actions.
### Rollouts
- **Tell every validation**: the Auto deploy settings window has a field under Speed for what every validation of the pull request's rollouts should know, up to 2,000 characters. Validations asked afterwards get it in their prompt as information from you, named by the pull request's number; it never changes what counts as a pass, the report format or what the agent may do. When other pull requests of the same rollouts tell their validations something too, the window names them. Only you can set it. A validation that was told something shows “with instructions”, with the full text in its tooltip.
- **Rollout view**: the project and plot row above the title is no longer cut off at the top of the frame, and has the same blue band as the title. (#51, @pmallol)

## 0.28.0 — 2026-12-02

### Rollouts
- **Validations**: a validating agent that ends its turn while a background command of its own still runs (waiting out a window, for example) is no longer marked **No report** after two minutes, which also halted Auto deploy; the two minutes count from when that work ended.
- **Auto deploy on the map**: while Auto deploy runs, the pull request's card and the card of each rollout it follows say **Auto deploy**. A rollout's card no longer says Waiting approval then, since Auto deploy approves that gate itself; failures and concerns still show. The cue appears and goes as soon as Auto deploy starts or ends.

### Agents
- **Gutter buttons**: a right click while the queued messages or the subagents list is open closes that list and leaves the agent open.
- **Move a subagent to the map**: subagents that may still be running now wait under their own closed group, **May still be running · N**, as finished ones do under **Finished · N**; the list says in one line what there is while none is known to run. The right-click menu leaves those that may still be running out.

### Map
- **Something for December**: one of the surprises now moves with the ground when the map is panned. A red number in the tool rail says how much still waits.

## 0.27.0 — 2026-12-01

### Rollouts
- **Validation speed**: a pull request's header has a dropdown beside Auto validate, **Quick**, **Normal** or **Slow and critical**, for every validation of its rollouts. Quick asks for a superficial check within 3 minutes; Slow and critical takes the time it needs and uses every skill the agent has. Normal validates as before. In a narrow view the dropdown shortens, then moves into Actions as **Validation speed**. A validation says “quick check” or “critical check” where it is listed. When another pull request of the same rollout asks for a more thorough speed, its validations use that one, and the pull request says so under its speed. Only you change the speed or Auto validate: an agent can read them but not change them.
- **Auto deploy settings**: Auto deploy now starts from a small settings window instead of a confirmation in the menu: what it will do, the choice for phases that already ran, and the speed. While it runs, **Auto deploy settings…** beside Stop changes the speed for the validations it asks for next.

### Agents
- **Move a subagent to the map**: when a Claude agent's subagent takes on more than it should, **Move a subagent to the map** in the agent's right-click menu or its Session menu, or the new button beside the queue button in its view, lists its running subagents, named background ones (teammates) included, with the finished ones under **Finished · N**. Pick one and a new agent starts beside it, linked to it and told what the subagent was asked, where it stood and which files it touched, with the subagent's own conversation to read; it starts as the subagent's agent type when Claude allows that. The main agent is told the work moved: a subagent it waits on is stopped with Escape, unless it runs other subagents in the foreground too (then that subagent keeps running until the main agent's turn ends); an agent at rest is told at once; otherwise the note waits in its queued messages, marked **From ACT**, and goes when its turn ends. A Claude agent can also move its own subagents with two new tools, **Subagents on the map** and **Move subagent to the map**, at most three an hour each and six for the whole table; it is told in the tool's answer instead of being typed to. The new agent never runs with looser permissions than the agent it came from. Settings → Agents → **In the agent's view** can switch off the message queue (its waiting messages are held, not lost), moving subagents, and agents moving their own; with both off the view has no bottom row. The buttons in that row show their tooltip at once.
- **Remote boxes**: starting a stopped box now resumes the agent that ran on it. Before, the box came back with the ended session's frozen terminal and the agent had to be resumed from the Session menu.
- **Queued messages**: the switch that sends the whole list, one message per finished turn, is now called **Automatically send** (it was Send in order). A message that waits because the agent's background work still runs says so.
- **Make a working agent go faster**: right-click a working Claude agent and pick **Make it go faster**: its turn is interrupted and it is asked to speed up. Or hold Ctrl and Alt, and the pointer over the map is a steaming cup; click the agent's card to pour it. The coffee sinks into the card's grass and its sheep or raccoon runs until the turn ends.
- **Remote boxes**: while a box is created, started, stopped, moved or terminated, the sheep or raccoon on its agent's card shows the wait, and the opened agent shows it larger with a named post per step; the box's clouds fill in and thin out along with it, and the card's line names the create step in plain words. Settings → Map → Working can switch the pictures off.

### Map
- **Something for December**: the surprise now waits in the tool rail at the left instead of a corner of the map. It is switched off in Settings.

## 0.26.0 — 2026-11-29

### Agents
- **Agents on remote boxes**: a new Claude agent can run on a machine in your own cloud account instead of on this computer. **Runs on** in the start form picks this computer, a new box or a free one. The app creates the box, installs what the agent needs and starts the agent there; its item shows the same terminal, status, Needs me and history as a local agent. A box nobody uses stops itself, and a stopped box starts again when you open its agent. Settings → Remote boxes holds the account, the defaults for new boxes, what is copied to a box, the limits for agents, every box with its cost estimate, and a reminder for boxes stopped for a long time. One cloud provider is built so far; `docs/remote-boxes.md` names it and says what the account needs.
- **Goals**: **Goal…** in an agent's Session menu gives the agent a check command and limits. It keeps working until the check passes or a limit is reached, on a box also with this computer closed. The goal's line in the agent's view says where it stands.
- **Secrets**: Settings → Secrets keeps secrets read from the keychain or a command and grants them to agents or projects by name. A granted secret reaches the agent at launch, on this computer or on a box; an agent can ask for one it misses.
- **Queued messages**: the button in the bottom left corner of an agent's view opens a list of messages for that agent. Send one now, or arm it to go when the agent finishes its turn; **Send in order** works through the list. **Queued messages…** in the Session menu opens the same list. A mark on agent cards is behind Settings → Map → Item cards, off by default.
- **A box agent can put a link on the map**: an agent on a box may add a pull request, issue, ticket, page or web link it worked on to the map, linked to its own item. It reaches nothing else on the map.
- **Find in an agent session with Ctrl+F**: on Linux and Windows Ctrl+F opens the find bar in a Claude, Codex or other agent session, and Ctrl+Shift+F does in any terminal; a shell keeps Ctrl+F. In the bar ↓ and ↑ step to the next and previous match as Enter and Shift+Enter do, and F3, ⌘G and Ctrl+G go to the next match, with Shift to the previous one. The terminal scrolls to each match, so a long conversation can be searched back through its scrollback. (#48, @timohuovinen)
- **Thinking details**: open native thinking controls from the agent session header. Pick the default for new and resumed Claude and Gemini sessions in Settings → Agents. (#49, @timohuovinen)

### Map
- **A plot is one ground**: a plot's colour covers the whole area its members span, and far parts of a plot are joined along their links.
- **Ctrl+F finds on the map and the Undermap on Linux and Windows**: the key opens the map's find bar, or focuses the Undermap's find field while below, as ⌘F does on macOS. The Super key still works. (#48, @timohuovinen)

### Rollouts
- **Cancel a running rollout** from its right-click menu.
- **Validation before approval**: a gated workflow is validated before its first gate, and an approval is asked for only after the validation due before it is final. A second rollout of a pull request joins its armed auto deploy, and a phase spelled differently in two jobs is one phase.

### Terminal
- **A session on a box opens at once**: opening it replays only the last part of its output instead of everything it ever printed.

### Performance
- **Smaller updates to the window**: the window is sent what changed in the workspace, not the whole workspace, on every change.

### Seasonal
- **Something for December**: a small surprise waits on the map from 1 December. It can be switched off where it appears and in Settings, and it is gone on 1 January.

## 0.25.0 — 2026-11-25

### Agents
- **Current model and effort in the agent view**: the menu bar of an open Claude or Codex session names the model and effort level it runs on now, such as `claude · opus 5.5 high`, instead of the model chosen at launch. It follows `/model` at once. Claude reports `/effort` when the next turn ends; Codex's `/model` shows within 2 seconds. (#38, @timohuovinen)
- **Prompt a new session from its start form**: the new agent form has an optional Prompt field. The session starts on that task with the project context, so there is no wait for the terminal to open before prompting. Command or Ctrl + Enter in the field starts the session. (#46, @pmallol)

### Map
- **Command + wheel zooms**: hold ⌘ and scroll with a mouse wheel or two fingers on a trackpad to zoom the map around the pointer, as in design tools, also over a card's scrolling content. Without ⌘, two fingers still pan, and a sideways-only scroll pans sideways with ⌘ too. (#45, @pmallol)
- **Command menu**: ⌘K opens one field to jump to an item or project, or run a command (New item, New project, Needs me, to-dos, Undermap, overview, zoom, Settings and more), each command with its key. Before you type it shows the items you opened last. ⌘F stays find only. Back from New item or New project returns to the menu, and both open where the menu stood. (#42, @pmallol)
- **Undo and redo on the map**: ⌘Z undoes the last move, resize, archive, removed connection, plot colour, name or lock, or Clear overlaps in this window, and ⌘⇧Z redoes it (Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y elsewhere). Neighbours a drop pushed aside go back too. Anything an agent or another window changed since stays where it is, and the notice says how many. (#39, @shiini2)
- **Tidy…**: the ground's menu tidies the board, a project's menu tidies that project. Line up items inside plots, space the plots out and give each plot its own colour, with a preview on the map before anything moves. Linked items line up left to right from the ticket: its agents beside it, their PRs beside them, then reviews and artifacts, each column one gap from the last. Plots linked to each other are placed side by side. Archiving finished work and AI renames and regrouping are optional. Apply is one step, undone from its notice or with ⌘Z. (#34, @shiini2)

### Items
- **Videos**: paste or drop a video file (.mp4, .mov, .m4v or .webm) or a YouTube link on the map and it becomes a Video item that plays inside its view, with seeking. The app only plays files a Video item on the map points to. YouTube videos play through YouTube's privacy-enhanced embed. YouTube links already on the map become Video items too. **Play in background** in a video's header keeps it playing after the item closes; only one video plays in the background at a time. **Notes** beside the player keep your thoughts while you watch: **Add time** stamps the current time, clicking a stamp jumps there, and **Send to agent ▸** sends the notes to an agent linked to the video. (#39, @shiini2)
- **Drop an item on a plot to add it**: dropping an item on a plot's coloured area adds it to that plot, a locked plot too. Before, a locked plot only took items through Move to plot. (#39, @shiini2)

### Terminal
- **Light mode text**: grey text that agents write in ANSI white, such as Claude Code's tool results and hints, is readable on the light terminal: faint text is darkened to a minimum contrast, while white bars and highlights keep their light colours. Reverse-video text gets the same contrast when the terminal draws without WebGL. (#44, @pmallol)

### Reviews
- **Send picker**: a long agent title no longer pushes the picker's send button off its left edge; the label ends in an ellipsis and the tooltip shows the full name. (#41, @pmallol)

### Performance
- **A large map no longer stalls**: a change to one item redraws that card, not every card, plot and line; map animations are listed four times a second instead of on every frame; to-do entries are read once per change and drawn only while the list is open.
- **Rollouts open at once**: an opened rollout shows what the app already has while it reads the newest state.

## 0.24.0 — 2026-11-17

### Agents
- **OpenCode, Pi, Gemini and Grok**: an agent session can run these CLIs in a real terminal too. They are off by default; turn each on in Settings → Agents → <name> → Enabled, where Claude and Codex can be turned off as well. OpenCode and Gemini get the table tools through a private per-launch config; Pi and Gemini can be resumed. These items show no working state, Continue list or skills. (#35, @timohuovinen)
- **Agent logos**: OpenCode, Pi, Gemini and Grok show their logos on the map and in the start form, like Claude and Codex. (#37, @timohuovinen)

### Settings
- **Corners setting moved**: Settings → Corners is now a Corners section in Settings → Map. (#36, @timohuovinen)
- **Agents have their own entry**: the pages of Claude, Codex and the other agent CLIs moved from Settings → Items to a new top-level **Agents** entry in the Settings sidebar. Every other item type stays under Items.

### Map
- **Badge notes no longer block a move**: a note shown as a badge on an item kept an invisible place on the map. With solid collisions an item stopped at it and snapped back; otherwise it was pushed aside unseen. It now takes no space while it is a badge.

## 0.23.0 — 2026-11-16

### Getting started
- **A guided first session**: choose a project folder, save a local task and link it to a Claude or Codex session. The guide opens automatically on a new workspace, checks installed CLIs and keeps progress when you return. Hiding or finishing it keeps it closed; reopen it from the empty workspace or Settings → General → Get started. GitHub and Linear are optional. (#28, @ferrandiaz)

### Updates
- **Any remote name**: `npm run update` and Update and restart fetch releases from the remote that points at the public repository, whatever it is called, instead of requiring `origin`. With none, they say so, list your remotes and give the command to add it; `git config act.updateRemote <name>` picks another, such as a mirror. (#33, @MegaMaddin)
- **Clearer update failures**: a failed update says which step failed, why where git says so, whether the checkout moved and what to do next, in the terminal and in Settings → About, instead of “Command failed: …”. (#33, @MegaMaddin)

### Agents
- **Ctrl+C no longer ends an agent**: every Ctrl+C still reaches Claude Code or Codex, so it stops a turn or a command as before. When the agent quits on one (both quit on a second Ctrl+C), the table resumes its conversation in the same item. `/exit` and Stop session still end it. (#31, @timohuovinen)
- **Same name in Claude and Codex**: an agent's name on the table is now also its name in `claude --resume` and `codex resume`, instead of an AI title such as “Table context offer acknowledgment”. A running Claude session takes a new name with its next prompt; a stopped one, and Codex threads, take it within 30 seconds. A `/rename` in either CLI renames the item on the table too. (#32, @timohuovinen)
- **Faster tool calls**: Claude no longer waits for the `PostToolUse` hook, which saves about 155 ms a tool call. (#29, @timohuovinen)

### Map
- **Marks use less CPU**: a working mark is redrawn only when its picture changes, in place of a style recalculation on every frame. On a dense map the renderer uses about 40% less CPU, and every mark keeps its pace. (#29, @timohuovinen)

### Pull requests
- **Labels on the card are a setting**: a pull request's GitHub labels now show on its map card only with Settings → Items → Pull request → **Labels on the card** on. It is off by default, so cards are as quiet as before 0.22.0. The open view lists the labels either way.

## 0.22.0 — 2026-11-13

### Map
- **Lock plot**: a locked plot keeps its members; nearby items and plots no longer join it. (#24, @shiini2)
- **Move plot to**: merge a plot into another plot, or move it with its items to another project. (#24, @shiini2)
- **Move project into**: move all of a project's items, plots and to-dos into another project. (#24, @shiini2)

### Needs me
- **Newest first**: Needs me now lists the newest first within each group. A toggle in its header switches to oldest first, and this Mac remembers the choice. (#24, @shiini2)
- **Clear all**: one button in the Needs me header marks every row it shows as seen, the same as pressing Seen on each. (#24, @shiini2)

### Pull requests
- **Labels on pull requests**: a pull request's GitHub labels show in their own colours, up to three on its map card then +N, and all of them in the open view. They stay after merge or close. (#24, @shiini2)

### Notifications
- **Quiet startup resumes**: turn off Settings → Notifications → **Notify for sessions resumed at startup** and agents ACT resumes after a restart raise no macOS banner until you next prompt them. Permission requests, questions and errors still notify, and Needs me rows still appear. On by default. (#24, @shiini2)

### Settings
- **Keep the Mac awake while work is running**: a new switch in Settings → General stops idle sleep while any item on the board is working, and lets the Mac sleep once everything is idle. (#24, @shiini2)
- **Settings remembers its page**: closing and reopening Settings returns to the page it last showed, until the app restarts. (#24, @shiini2)

### Agents
- **Map writes on a large workspace**: once the map is large, `workspace_apply` answers with a short receipt in place of the whole map. Before, every status update cost an agent the full map again, and on a large workspace Claude Code refused the result and showed the saved write as an error. (#30, @timohuovinen)

## 0.21.0 — 2026-11-12

### Agents
- **Agents may act for you**: an agent on the map can now do what before only you could in the app: merge a pull request, update its branch, change its state or its [show]/[ship] tag, approve a deployment, start or stop an auto deploy or a review loop, start validations and Explain architecture, send review findings to an agent, add linked pull requests and save a text file. Settings → General → Agents has the switch, on by default; turn it off and agents are told to ask you. An agent still cannot merge past a blocker, mute a project, hide items or change this switch.

### Map
- **Cracks on quiet sessions**: an optional switch in Settings → Map → Agent sessions, off by default. An agent session card that has done nothing for a week gets a small crack in from its edge, more at two weeks and again at four, so you can see how old it is. The tooltip says how long the session has been quiet. The cracks go when the session works again, and nothing cracks in the Undermap, where everything is old anyway. (#27, @timohuovinen)

## 0.20.1 — 2026-11-12

### Desktop
- **Microphone for sessions**: on macOS the app and the Claude sessions in it can now use the microphone, for example for voice input. macOS asks once; before, it refused without asking. (#26, @hwartig)

## 0.20.0 — 2026-11-12

### Text files
- **Text files as items**: **Add text file** keeps a file from your computer on the map and edits it in place. Code is highlighted, a Markdown file opens as a preview, and **Edit** switches to the editor. Edits save by themselves a moment after you stop typing, on ⌘S, when you close the item and when you quit. The workspace keeps only the path, so other programs and agents see every save in the file.
- **Click the preview to edit**: clicking the text of a Markdown preview opens the editor with the cursor where you clicked. Links still open, and dragging still selects text to copy.
- **Paste a path or drop a file**: pasting the path of a file on the map, or dropping a file from Finder, opens the form with the file filled in.
- **Changes from outside**: when another program changes the file, the open item shows the new text. If you have unsaved edits it asks first: **Reload** or **Keep mine**. With **Save automatically** on, closing the item before answering saves your edits over the change.
- **Save automatically**: Settings → Items → Text file → Saving has **Save automatically**, on by default. Turn it off and only ⌘S saves; the header reads “Unsaved”, and closing the item, travelling to the Undermap or quitting with unsaved edits asks “Unsaved, really close?” with **Cancel**, **Close without saving** and **Save and close**. The same question, with the reason, appears when a save on closing fails or has not finished after five seconds, so a disk that does not answer cannot keep the item or the app from closing.
- **The start of the file on the map**: set a text file's map size to Large and its card shows the first lines, rendered or highlighted. Small shows the name, Medium the name and the path.
- **Reveal in Finder**: the open item's header shows the file in Finder.

### Pull requests
- **Reviews the workflow posts on its own**: when your review workflow reviews a pull request without a `/review` from here, for example on every push, its review now appears as a Workflow review item next to the pull request and raises “Workflow review ready” when the report is written. A newer review replaces the older one in the same item. Reviews posted before this version first runs are not shown. On by default; turn it off under Settings → Items → Workflow review → /review workflow → Show reviews the workflow posts on its own.

### Fixes
- **Drop images and files on a session**: dragging a screenshot or any file from Finder onto an agent's terminal types its path, which Claude and Codex attach, as in a terminal app; an image dragged from a web page is saved first. Before, the drop did nothing. (#25, @MegaMaddin)

## 0.19.0 — 2026-11-10

### Map
- **Trackpad pans**: two fingers on a trackpad now move the map, and a pinch zooms it. A mouse wheel still zooms.

### Workspace service
- **No more “apply timed out” on a large map**: with hundreds of rollouts under the map the service spent seconds on every check of the few still on it, and handed every reader its own copy of the whole workspace, so it missed replies to your changes. A rollout check now follows only its own links, readers share one copy until the workspace changes, background checks find a card or its resource by id instead of searching the whole map, and a job update no longer reloads every job.

### Notes
- **Resize a note to any size**: dragging a note's corner now sets its height as well as its width, and it keeps that size whatever you write. Text that does not fit fades, with “+ N lines” to read the rest. A note you never resized still grows with its text.

### Code reviews
- **Open findings on the card**: turn on Settings → Map → **Open findings on review cards** and a review's map card shows one coloured number per severity for the findings not yet sent to an agent or ignored, such as a red 2 and an orange 1 for two critical and one high. Once all are dealt with, a faint check takes their place. Off by default.

### GitHub issues
- **GitHub issues as items**: paste a `github.com/…/issues/N` link (From URL, or a drop) to keep an issue on the map. It shows its title, its state (Open, Closed, Not planned), labels, description and latest comments, and refreshes like a pull request; issue links saved as web links become issues once GitHub is connected.
- **Change state and Mark done**: right-click → **Change state** (or the state chip in the open issue) closes it as completed or not planned, or reopens it, on GitHub. As a to-do, Mark done closes the issue and Reopen reopens it; closing it on GitHub ticks the to-do.
- **Linked pull requests**: right-click → **Linked pull requests → Add to the map** places the pull requests that close or mention the issue beside it.
- **Assigned issues in the to-do inbox**: turn on **Settings → Items → GitHub issue → Show my assigned GitHub issues in the to-do inbox** (off by default) and your open assigned issues wait there like Linear tickets. The inbox is called From GitHub, From Linear, or Assigned to you when it holds both. (#21, @MegaMaddin)

### Claude artifacts
- **The page opens inside the item**: an open Claude artifact shows its claude.ai page in the item view. Sign in to claude.ai inside the item once; the sign-in is kept apart from the app and survives restarts. Google sign-in opens in a small window inside the app; other links that open a new window go to your browser, and **Open in browser** is still in the header. (#19, @shiini2)

### Fixes
- **Starts after a crash or restart**: the workspace service and session supervisor no longer refuse to start with “Workspace service did not start” when, after a crash or a restart of the computer, another process or a Linux thread got the process ID that the earlier service recorded. The service now records when its process started and compares that too. (#22, @timohuovinen)
- **Quit anyway**: when the app could not finish closing, for example because the workspace service crashed and cannot start again, the error now offers **Quit anyway** next to **Keep open**; before, the app could not be closed. Quit anyway leaves running sessions to be picked up at the next start. (#22, @timohuovinen)

### Undermap
- **Adding a link brings it back**: adding an item by URL that its project holds only in Undermap now brings that item back to the map, instead of doing nothing visible. (#23, @MegaMaddin)

## 0.18.1 — 2026-11-05

### Item views
- **No crash on a brand-new item**: an open item whose details have not reached the window yet, such as a code review just started, is shown once they arrive; before, the window crashed with “Cannot read properties of undefined (reading 'key')”.
- **Centred refresh button**: the refresh glyph in an open item's header now sits in the middle of its button instead of 3px to the right. (#20, @MegaMaddin)

## 0.18.0 — 2026-11-05

### Auto deploy
- **Marks a draft ready**: armed on a draft pull request, auto deploy marks it ready for review once and carries on instead of halting. If GitHub declines it, or you set the pull request back to draft, it halts.
- **Picks up a running validation**: Auto deploy from here with **Validate what shipped first** waits for a validation already running on the rollout and gates on its verdict instead of asking for a second one; the plan says “V2 validating · counts once it passes”.
- **Action list opens on start**: starting auto deploy from the pull request unfolds its “N actions” list, so you see each step as it happens.
- **Waits for an approving review**: started before anyone approved, auto deploy now shows “waiting for an approving review” and merges once someone approves, instead of halting with “A required review is missing”. Changes requested still halts.
- **Alerts only when it matters**: while auto deploy runs, a rollout finishing a stage or waiting at a gate it approves, and a validation agent finishing, no longer notify you or show in Needs me. You hear about validation concerns or failures, a failed rollout, a halt, and “Auto deploy done” once everything shipped.
- **Phased rollouts with many regions**: a gate holding back many jobs no longer halts auto deploy with “could not be requested: … too_big”; the phase is named with two jobs and “+N more”.

### Workspace service
- **No disconnect under load**: the app no longer loses its connection to the local service when several views read the whole workspace at once. Views opening together share one read, and the service now holds up to 64 MB for a slow app instead of 8 MB.

### Map
- **Submenus stay open on the way there**: moving the pointer diagonally from a menu row to its submenu, for example to a submenu shown on the left near the right edge of the screen, no longer switches to the rows you cross; a row takes over when the pointer stops on it.
- **Every plot moves by its sign**: dragging a plot's sign moves it even when its first item is a hidden agent, such as a validation agent working off the map; before, the drag did nothing.
- **Readable location trail**: the Project / Item trail above an open item now sits on a solid plate with the cards' pixel corners, so cards scrolling under it no longer show through its text. (#16, @MegaMaddin)

### Linear
- **Copy URL and middle click work**: Linear tickets again offer **Open on Linear** and **Copy URL**, and a middle click opens them. Each read from Linear now saves the issue's link with the ticket; before, the first read dropped it, so every ticket lost its web page.

### Rollouts
- **Top no longer cut off**: showing a validation that is already running (“Showing V1 … instead of a second validation”) scrolls only the timeline; before, it could scroll the whole rollout view and hide its top.

### Pull requests
- **Inline images**: screenshots and other images attached on GitHub now show inside the description and comments of a pull request once you open them, instead of disappearing. Other images stay links. (#17, @MegaMaddin)

### Codex
- **Keeps its model on resume**: a Codex session started or resumed on the table runs on the model and effort it was started with. Before, it switched to your configured default, and a startup warning appeared. Codex opens that warning with F2, and Esc closes it again. (#18, @timohuovinen)
- **Stays on its own conversation**: a Codex sub-agent at work no longer moves the agent's item to the sub-agent's thread, which Codex then refused to resume. (#18, @timohuovinen)
- **Add system prompt**: the Session menu adds the workbench guide and current project context to a running Codex conversation at once, without starting a turn. (#18, @timohuovinen)
- **Found on Windows when installed with npm, pnpm or Yarn**: the table runs the native `codex.exe` behind the `codex.cmd` script, and also looks in the standalone installer's folder. (#18, @timohuovinen)
- **Less work while it runs**: table sessions turn off Codex's spinner in the window title, which the table does not show. The spinner made most of a working session's output. (#18, @timohuovinen)
- **New agent form opens faster**: the Codex model list from the last minute shows at once while a fresh one loads. (#18, @timohuovinen)

### Terminals
- **Less disk writing**: a streaming session no longer rewrites a copy of its whole recent output to disk five times a second; the recording database already has it. (#18, @timohuovinen)

### Platform
- **Linux**: A maximized window at 125% text scaling no longer shows a stray row of pixels under the menu bar. (#15, @timohuovinen)

## 0.17.0 — 2026-11-04

### Auto deploy
- **Rebases and fixes review findings**: an out-of-date branch is updated from its base on GitHub, merge conflicts go to an agent to rebase (twice at most), and blocking findings of the Claude review linked to the pull request (critical, high and security) go to an agent once before the merge; medium and low ones are left for you.
- **What it did**: the pull request's status line unfolds “N actions”, a list of every action with links to the agent, the review, the commit and the run; the rollout's timeline lists the same actions.

### Item views
- **Fill the map**: double-click an open item's title bar to fill the map with it; double-click again to put it back.

### Rollouts
- **Waiting approval stands out**: a rollout card waiting on an approval shows its state in the Needs me amber.
- **Running jobs by name**: auto deploy's deploying step names the jobs that are running instead of “other”.

### Updates
- **Downloads on every release**: each release tag builds macOS (Apple silicon), Windows and Linux apps on GitHub and attaches them to a GitHub release, with the changelog and how to open the unsigned builds. A downloaded app offers **Download** in Settings → General when a newer release is out.

## 0.16.0 — 2026-11-02

### Diagnostics
- **CPU profile**: Settings → Data & diagnostics → Service health can record what the workspace service spends its time on for 15 seconds, save the profile and list the busiest functions.

### Map
- **Find an item**: ⌘F on the map opens a find bar in the map's colours. Before you type it lists the items you opened last. Pick one and the map slides to it, then opens it; Escape closes the view again.
- **Minimap back as a choice**: Settings → Corners → Bottom-right corner chooses between the project overview, the default, and the minimap.

## 0.15.0 — 2026-11-02

### Platform
- **Windows**: Codex sessions no longer open an extra console window beside the app. (#14, @timohuovinen)

## 0.14.0 — 2026-11-02

### Platform
- **Windows, early**: Windows x64 support from a checkout, with PowerShell terminals, Credential Manager and the standalone Claude and Codex installs. Basic functionality is confirmed on Windows. (#11, @timohuovinen)

## 0.13.0 — 2026-11-02

### Map
- **Off-screen attention**: a new setting, off by default, in Settings → Map. With it on, when something that needs you is outside the view, a solid amber circle on the edge of the map points towards it and moves as you pan. There can be one in each direction, and close ones group into one with a count. Click one to slide to its nearest item at the same zoom; nothing opens or is marked seen. It stays clear of the rail, the zoom bar and open panels. (#12, @timohuovinen)

### Updates
- **Update and restart**: a refused update now says why in Settings. With more than 11 changed files, the reason was lost and About showed only a list of file names. (#13, @timohuovinen)

## 0.12.0 — 2026-11-02

### Agents
- **Session commands**: `/new`, `/clear`, `/fork`, `/branch` and `/resume` typed in a Claude or Codex terminal now follow the CLI on the map. New and forked conversations open in their own session beside the item, `/resume` goes to the item that holds the conversation, and the session view moves with you. The item where you typed keeps its conversation. `/new` and `/clear` do nothing in a session that has no conversation yet. (#9, @timohuovinen)
- **After a restart**: sessions a reboot ended no longer fill Needs me or turn every card amber. They show as ended, with a muted grey frame, until you resume them. A session that really failed still asks. (#8, @timohuovinen)

### Terminals
- **Cut**: Ctrl+X (Cmd+X on macOS) cuts selected text in every editable input. In a terminal that means the line being edited: an agent's prompt or a shell's command line. Text selected anywhere else in a terminal is copied, because a terminal can remove only what is being edited. With nothing selected the key reaches the terminal as before. (#6, @timohuovinen)

### Map
- **Radial menu on right click**: a new setting, off by default, in Settings → Map. Right-clicking the empty map opens the radial menu directly, with Mute project, Open archive and the other entries of the usual right-click menu among its items. (#10, @timohuovinen)
- The radial menu's agent entry shows a pixel agent instead of the robot emoji.

## 0.11.0 — 2026-10-30

### Agents
- **Codex defaults**: new Codex sessions and reviews start on the newest Sol model the installed CLI offers, at high effort. The version comes from the catalog, so a newer Sol needs no update here; a catalog without Sol uses Codex's own default. Resumed conversations keep their model and effort. (#5, @timohuovinen)
- **Paste in Codex**: Ctrl+V no longer shows "no image on clipboard" before text arrives. Text of any size pastes at once, and a screenshot attaches as an image, through Ctrl+V, Ctrl+Shift+V or the Edit menu. (#5, @timohuovinen)
- **Rename from the open view**: click an agent session's title in its open view to edit it; Enter saves the new name and Escape keeps the old one. A typed name is yours, so automatic agent titles leave it alone. (#5, @timohuovinen)
- **Provider buttons**: the new agent form chooses Claude or Codex with square logo buttons, Codex cards show the Codex mark, and the generic Agent session entry is 🤖. (#5, @timohuovinen)
- **Codex status**: a resumed Codex session no longer stays on "Resuming Codex…" until its first turn, and recovery no longer fails on it. A status an agent sets on its own item stays until Codex's status changes. A resume no longer adds another copy of the guide to the conversation. A stopped launch no longer reads as a failure, and an error from Codex itself no longer reads as a disconnect. (#5, @timohuovinen)
- **Launch errors**: a Codex update no longer breaks launches until restart, a slow launch no longer reports a false failure, a deleted folder gets a plain message, and a launch that is too long is refused before its item appears. (#5, @timohuovinen)

### Terminals
- **Right click in an open view**: Settings → General → Mouse behavior chooses whether a right click closes an open agent or terminal view anywhere, as before, or only outside it. (#5, @timohuovinen)
- Review findings longer than 64 KiB now reach the agent instead of failing. (#5, @timohuovinen)
- Reopening a long Codex or Claude session redraws its screen at once, instead of showing stray colour codes until new output arrives.

### Map
- **Move the map with an item open**: drag, scroll or pinch the board around an open item to look at what is next to it. The item stays where it is and keeps its own scrolling, and Back leaves the map where you moved it. (#3, @shiini2)
- **Order the Projects panel**: drag a project row, or a plot header within its project, to where you want it; a line shows where it lands and Esc cancels. Alt+↑ and Alt+↓ move the focused row. The order is saved, new projects and plots appear on top, and the folded column's icons follow it. (#3, @shiini2)
- **Where an item lives**: an open item names its project and plot above its title; click either to close the item and fly there. **Show on map**, the crosshair beside the close X, closes the item and centres the map on it. The trail at the top left now reads Project / Plot / Item. (#3, @shiini2)
- **Projects panel type**: project rows are larger and bold, plot headers are small upper-case labels, and item rows sit indented in regular weight with their reasons and states smaller, so the panel reads as a tree. (#3, @shiini2)
- With Solid collisions and Snap to grid, a dropped item stays where the drag showed it, instead of jumping back toward where it came from.
- A note shown as a badge goes to the Undermap with the items it badges, once none of them stays on the map.

### Appearance
- **Light mode.** Settings → General → Appearance chooses **System** (default: follows macOS and switches with it), Light or Dark. Cards, panels, settings, the map, the terminal and its ⌘F highlights all have light colours; amber still means Needs me. On System, test launches stay dark unless `ACT_TEST_APPEARANCE` pins light. (#4, @MegaMaddin)

### Pull requests
- **Merge when ready**: while GitHub cannot merge a pull request yet (reviews or checks missing, still checking), Merge offers “… when ready” through GitHub’s auto-merge, or “Add to merge queue when ready”. The card shows it, Cancel merge when ready turns it off, and Auto deploy waits for GitHub instead of merging again.
- **Copy URL** on Slack messages (their permalink), code reviews and workflow reviews (their pull request).

### Rollouts
- The phase track keeps build → dev → staging → production in order when a staging job finishes after production waits at its gate, and its cells widen to show a phase’s full name.
- When Auto deploy cannot request a validation, its halt message keeps the reason instead of cutting it off after a long list of jobs.

## 0.10.0 — 2026-10-29

### Platform
- **Linux** (x64 and arm64, tested on Ubuntu 26.04): `npm run dev`, `npm run package`, `npm run install:local` and `npm run update` work from the same checkout. The installer adds a desktop entry, so the app appears in the launcher and opens `act://` install links. `npm run sandbox:linux` writes the AppArmor profile that Ubuntu 23.10 and later require before Electron's sandbox can start; see [On Linux](docs/setup.md#on-linux). (#2, @timohuovinen)
- Linear and Slack read their token from the Secret Service keyring on Linux (`secret-tool`), and Settings → Connections shows the matching `secret-tool store` command. (#2, @timohuovinen)

### Agents
- **Claude's recap**: when Claude Code writes a recap of a session while you are away, Needs me and the agent's large card show it instead of the last line, and project summaries take it into account. A new prompt clears it.
- The table no longer keeps reconnecting with many agents open: each agent's connection to the table's tools now asks for what it needs instead of receiving every change to the whole workspace.
- **Explain architecture** no longer stops at Claude Code's "Do you trust this folder?": the app's own comparisons folder is marked trusted once, the way answering Yes does.

### Map
- Clicking an item in Needs me first centres the map on it at the current zoom, then opens it.
- A project title moves the project only from its title plate; the space beside it pans the map. Hovering the plate shows a grip, a grab cursor and an edge in the project's colour.

### Rollouts
- A finished rollout's open view has a purple **Send to Undermap** X at its top right.

### Map
- **Move the map with an item open**: drag, scroll or pinch the board around an open item to look at what is next to it. The item stays where it is and keeps its own scrolling, and Back leaves the map where you moved it.
- **Order the Projects panel**: drag a project row, or a plot header within its project, to where you want it; a line shows where it lands and Esc cancels. Alt+↑ and Alt+↓ move the focused row. The order is saved, new projects and plots appear on top, and the folded column's icons follow it.
- **Where an item lives**: an open item names its project and plot above its title; click either to close the item and fly there. The trail at the top left now reads Project / Plot / Item.
- **Projects panel type**: project rows are larger and bold, plot headers are small upper-case labels, and item rows sit indented in regular weight with their reasons and states smaller, so the panel reads as a tree.

## 0.9.0 — 2026-10-28

### Rollouts
- The phase track groups a rollout without stage rules by stage: parallel jobs whose ids interleave no longer become a phase each. Build jobs of every stage (`staging-build`, `prod-build`) count as build, `dev` is a stage, and `phase-N` labels split a stage into its phases, so a run of 24 jobs reads build → dev → staging → production · phase-1.

### Plugins
- A plugin pack may preset the **working animal** (sheep or raccoon) for the workspaces it is installed in: once, and only while the setting still has its default, so a choice made in Settings → Map stays. Plugin API 1.3.0.

## 0.8.0 — 2026-10-28

### Rollouts
- **Auto deploy from here**: a rollout that is already running can be handed to Auto deploy from its Actions ▾ or its right-click menu on the map, and a merged pull request offers **Auto deploy its rollout** while a rollout of its merge still runs. The confirm asks what happens to the phases that already deployed: **Validate what shipped first** (the default; a passing validation that already covers a phase counts) or **Start from the next phase**, with a plan per phase. A rollout of a push with no pull request on the map can be taken over too.
- **Phase track**: every rollout of two or more phases shows a row of pips (“4 of 8 deployed · 3 validated”) and a lane of phase cells under the verdict line: what deployed, which validation covers it, and who opens each gate (you, Auto deploy after a pass, or approved). The lane scrolls sideways with the current phase centred, folds the deployed and validated phases into one cell, and leaves your own scrolling alone for 10 seconds. Under Auto deploy it carries Auto deploy's step, what comes next and **Stop**.
- Clicking a phase filters the jobs rail and the timeline to it; click again or press Esc to clear.
- A gate Auto deploy will open says **Auto deploy approves after V2 passes** instead of waiting for you, and Auto deploy's own steps (what it asked to validate, what it approved, why it stopped) appear in the timeline.

### Map
- The large rollout card shows its phase pips and count.

## 0.7.0 — 2026-10-28

### Needs me
- **Close and mark seen**: an open item in Needs me has a close X with a check beside Mark seen. It marks the item seen and closes it; **⌘E** does the same, also from inside a terminal. (#1, @shiini2)

### Terminals
- In a terminal, **⌘⌫** deletes to the start of the line and **⌘←** / **⌘→** move to its start and end, as in iTerm2 and Terminal.app. (#1, @shiini2)
- **⌘C** copies in an agent session that captures the mouse, such as Claude Code, when the terminal has no selection of its own. Other terminal apps never receive it. (#1, @shiini2)
- **⌘F** finds text in a terminal: matches highlight as you type, Enter and Shift+Enter step through them, Esc closes the bar. (#1, @shiini2)

### Map
- Shift-drag selects a rectangle of items while Needs me is held open beside the map. (#1, @shiini2)
- **Resize the Projects panel** from its top-left corner; the size is kept. (#1, @shiini2)
- **Fold** each project and plot in the Projects panel with its chevron; folds are kept. (#1, @shiini2)
- **Filters** in the Projects panel: untick **Needs me** to list every item of each project by plot, and switch off **Agents**, **PRs**, **Rollouts**, **Tickets**, **Notes** or **Other** to hide that kind. (#1, @shiini2)
- The Projects panel **stays open while an item is open** and beside Needs me, and **M** toggles it there too. An item row opens that item in place of the open one; a project or plot row closes it and flies there. (#1, @shiini2)
- **Pin the Projects panel** to keep it open across Esc, row clicks and relaunch, beside To-dos, Reminders, the GitHub inbox and the Controls card. M closes it and unpins. (#1, @shiini2)

### Updates
- **Update and restart**: when a newer release is out and the app runs from its checkout, Settings → General → About offers it in place of Check now. The app quits as usual, builds and installs the newest release, and reopens; a failed update is shown there on the next launch. (#1, @shiini2)

## 0.6.0 — 2026-10-27

### Map
- **Move to plot**: right-click an item or a selection for **Move to plot ▸** with the project's plots and **New plot**. The chosen items are pinned in that plot: they stay its members wherever they sit, neighbours may still join and leave, and one pinned member keeps the plot alive. A pinned plot's sign carries a pin glyph; **Remove from plot** unpins. Items from several projects, or an item in no project, get **Items in one project only**.
- **One colour picker** for a project's neighbourhood colour, a plot's colour and a note's paper: pixel swatches, **Your colours** (the last eight custom colours you chose anywhere) and **Custom colour…**, which opens a hue/shade pad and a hex field in the app instead of the system dialog. Twenty neighbourhood presets (Emerald, Moss, Ice, Quartz, Birch, Sand, Clay, Copper, Coral and Obsidian join the ten biomes), ten note papers (moss, ice, sky, lilac, rose, peach, sand, fog and slate beside mint; a dark paper takes light ink), and a plot or paper may be any `#rrggbb`.
- **Project column**: a project row says each fact once. The rows are what waits on you (asking, my turn, with the reason and age), the lines the summary model wrote, and one meta line with open to-dos and working agents; colour is spent only on what waits, and the folded icon shows a count only for asking or my turn. Needs me rows are grouped by plot when two or more plots have them.

### Pull requests
- A pull request's **Merge**, **State** and **Show / Ship** menus open at once from their last answer and refresh in the background; an outdated pick fails on its own and the menu reads live next time.

### Rollouts
- An acknowledged validation alert is no longer raised again on every rollout pass, which pinned the local service and left the app **Reconnecting** on quit.

### Local service
- **Local service disconnected** no longer comes and goes on large workspaces: when the window is slow to take a snapshot only the newest one waits, and the service never drops the window for a backlog of older ones.
- Settings → Data & diagnostics → Support → **Service health**: timer lag, the slowest operations, snapshots and bytes per window, drops and memory per minute, with a download for a support report.
- Review checkouts are removed once their review is finished (about 750 MB each; a disk had run full on 46 of them). Reports and the git cache stay, and a review opened again rebuilds its checkout from the cache.
- Listing jobs no longer decodes every saved job on every poll.

### Speed
- The window receives only the map's items: Undermap items, their links and records stay in the local service until you go below, so a board with hundreds of items below no longer decodes and compares them on every change (one fixture's snapshot went from 309 KB to under 1 KB).
- Items under a muted cover are not rendered until you peek, and the pull requests of a muted project are read at the slowest polling step; unmuting reads them at once.

## 0.5.0 — 2026-10-26

### Map
- **Project column**: the bottom-right corner shows one icon per project that is not muted, in the project's colour with its most urgent state and a count (◆ asking, ▲ my turn, ✦ working). **M** unfolds it into a row per project with counts, a summary line and that project's Needs me rows; clicking a project flies to it, clicking a row centres the item. Quiet projects fold into one line. The minimap remains available through the `mapCorner` setting.
- **Summarise projects** (Settings → AI features, on by default): each project's summary line is one or two sentences from the summary model, refreshed only when the project changes and at most every 10 minutes per project; off, the line shows plain counts. The daily request limit shared by all AI features is now 500.
- The zoom bar sits in the bottom-left corner, right of the tool rail.

### Speed
- A change to one item no longer re-renders every card on the map: a snapshot keeps every unchanged item, and a card is re-measured only when its own item, record or presentation changed. On a 200-item board one change rendered 5,040 cards and now renders 11.

## 0.4.0 — 2026-10-26

### Map
- **Moving into items** (Settings → Map → Placing items): **Push aside** (the default) moves other items out of the way as before; **Solid** stops a dragged item at the items in its way and lets it slide along them. Items never overlap in either mode, with the grid on or off.
- A right click while a sidebar panel is open only closes the panel; it no longer also opens the map menu.
- Actions on the map no longer fail with **Revision conflict** while agents are busy. An agent's animation (pose, helpers, background tasks) no longer counts as a change to the map, and an action that raced with another change is applied to the newest map when nothing it acts on changed. Otherwise it says **This changed elsewhere while you were acting on it**.

### Reviews
- A finding sent to an agent shows a send flag instead of its checkbox in the findings list. **Select all** skips it, and **Select to send again** picks it once more.

### Rollouts
- **Approve**, merge and other GitHub writes no longer end in **The operation was aborted due to timeout** after 10 seconds; they get the service's own time limits.

### Speed
- The local service no longer stalls for up to 0.7 s on every rollout pass, so **Local service disconnected** no longer comes and goes on large workspaces.
- Reading the workspace is cached, and a save writes only what changed (about half the time per save).
- Saved commands no longer keep a copy of the whole workspace; the database shrinks (about half on a large one) the first time this version opens it.

## 0.3.0 — 2026-10-25

### Map
- **Note badges**: a note of one or two words (up to 12 characters) connected to items shows as a paper tab on each of them, and beside their names in Needs me and dashboards. A badge has its note's colour; right-click it (or the note) for **Colour** and **Show as ▸ Note / Badge** (a badge takes up to 24 characters). Agents see badges in `workspace_read` and are told how to use them.
- A plot's sign menu has **Move plot to ▸** another project or **No project**, and **Send plot to Undermap**. A moved plot keeps its layout, name and color.
- An agent's macOS notification and its card, when large, quote the last line it ended its turn on.
- **Delete in item menus** (Settings → Map → Removing items, off by default): an item's menu ends in **Delete…**, which removes it for good after **Delete permanently**. Provider data and sessions are kept.

### Standup report
- The **standup report** is back under Actions (key 6). A full week now works: every day's conversations and pull requests reach the report, read four at a time (a first 7-day report takes about three minutes), and one long story no longer costs the whole report.

### Reviews
- **Automatic reviews** (Settings → Items → GitHub pull request, off by default): every pull request that lands on the map afterwards gets a review from each chosen agent (Claude, Codex or both), drafts included.
- A review is marked done once every finding sent to an agent is fixed.
- **Trigger review ▸ Claude + Codex** starts a Claude and a Codex review at the same time; Review selection offers it too.

### Agents
- A pull request an agent is reworking shows as working, with **Reworking · what · agent** above its description and **Mark as completed manually**. When the agent finishes, the pull request enters Needs me as My turn. The agent guide asks agents to keep that note current, and to link pull requests that depend on each other as blocking.

### Rollouts
- A rollout started by a pull request with **Auto deploy** on is no longer validated twice per stage: Auto validate leaves it to Auto deploy.
- Taking a pull request out of the merge queue stops its **Auto deploy** quietly instead of halting it with a Needs me.

## 0.2.0 — 2026-10-21

### Updates
- A daily check reads the release tags of the app and of installed plugin packs. A newer release shows as a notice until it is opened or dismissed for that version.
- Settings → General → About shows the versions, a **Check now** button and the daily-check switch.
- `npm run update` moves a checkout to the newest release tag and installs it. It refuses while the app runs or the checkout has local changes.

### Map
- **Snap to grid** (Settings → Map → Placing items, off by default): an item's centre lands on an invisible 48 px grid when it is dropped, nudged with the arrow keys, or placed by the table, so connections run straight or at even angles.
- Pull request cards show their number (`#48`) as a tag in their status row, the way Linear cards show `BIL-128`.
- **Review selection ▸ Claude / Codex**: select several pull requests and start one review for each from the selection menu.
- The tool rail, its sheets, the Undermap portal and the breadcrumb slide off their edges while an item view covers them, and return when it closes.
- Right-clicking a rail tool (Needs me, To-dos, GitHub inbox, Reminders) holds it open through Escape, map clicks and opening items. A lock on its slot shows the hold; right-clicking again releases it.

### Needs me
- An agent's row quotes the last line it ended its turn on (secrets redacted, two lines at most) instead of “Ready for your next prompt”.
- Every group (Asking me, My turn, Finished, Earlier) folds from its heading; folds are remembered on this Mac.
- **Close and keep in Needs me** on every item frame: close an item you opened from Needs me without marking it seen.

### Agents
- **Stop session** moved into the agent's Session menu; plain terminals keep their Stop button.

### Reviews
- A review that found nothing shows a green **No findings** check on its card and leaves Needs me.

### Rollouts
- Automatic validations (Auto validate, staged runs, Auto deploy) go to the rollout's own hidden validation agent instead of an agent you are working with. A connected agent is asked only while Claude cannot start a session.
- Multi-phase rollouts are validated per phase: each gate that waits after something new ran gets its own validation, and so does the rest of the run when it ends. Approving a gate therefore leads to the next phase's validation.
- **Validate** and **Approve and validate** scope the validation to the phase that just ran, and are no longer answered by an earlier validation started from chat.

### Linear
- **Linked pull requests ▸ Add to the map** on a ticket adds every GitHub pull request linked to it, beside the ticket and connected to it.

### Docs
- A new demo in the README.

## 0.1.0 — 2026-10-20

- Initial public release.
