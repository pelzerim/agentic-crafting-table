# Checkly On-call

Rules for the built-in item family that shows a person's on-call shift, the alerts
that page them and the open incidents of a Checkly account on the map, lets the
person acknowledge, snooze, escalate and resolve an alert, and has an agent
investigate each alert. The rule ids below (`ONCALL-…`) are part of the
[specification](specification.md); this page is where they are written.

Status of this page: **built except many alerts at once (ONCALL-GROUP), not yet tried
with a live account** (sections 13 and 14). A
rule describes the finished feature. What is live on a given commit is recorded in
section 14 and must be kept true there.

Decided by the owner on 15 December 2026: the family is built into the app and not
into a private pack; alerts that page the person become cards by themselves;
resolved alerts stay until removed; the four alert writes are for the person only;
every alert that pages the person is investigated, on by default; the look is the
app's own muted look with blue and red tinted faces. Everything else on this page
was settled while writing it and may be changed like any other rule.

## 1. What it is, and what it is not

**ONCALL-SCOPE-01 — Three item types.** `checkly-oncall.shift` (**On-call**: my
shift and the account at a glance), `checkly-oncall.alert` (**Alert**: one alert
group) and `checkly-oncall.incident` (**Incident**: one response incident). The
package id is `checkly-oncall`. These ids, the connection provider id
(ONCALL-CONN-01), the runtime operation ids and the MCP tool name on this page are
compatibility identifiers once released.

**ONCALL-SCOPE-02 — The app is the workbench, not the pager.** The app reads by
polling, at best once a minute, and only while it runs. It adds no sound of its
own and no arrival animation. A banner follows the app's notification settings
like any other Needs me reason. Nothing on this page may be described, in the app
or its documents, as a replacement for the phone that pages.

**ONCALL-SCOPE-03 — Not in the first version.** Posting an incident update,
declaring an incident, paging a person, shift overrides, status pages, and a link
that opens an alert or incident in the provider's web app (the API returns no
address for one).

**ONCALL-SCOPE-04 — Beside the parked incident response work.** That work lives on
its own branch and names no product. This family does not depend on it and changes
none of it.

## 2. Publishing

**ONCALL-PUB-01 — One narrow exception to the export check.** The public export
refuses the product's name and the hyphenated word for being on call. For this
family the check allows exactly:

- everywhere: the package id `checkly-oncall` (also as a prefix of ids and file
  names) and the display name `Checkly On-call`;
- only in this family's own files, `src/resource-plugins/items/checkly-oncall/`,
  `packages/provider-runtime/checkly-oncall*.ts`, `tests/fixtures/checkly-oncall*`,
  `tests/e2e/checkly-oncall*` and this page: the product's name as a whole word,
  the API host `api.checklyhq.com`, the one address
  `https://app.checklyhq.com/settings/user/api-keys`, the pages of ONCALL-LINK-01 with
  placeholders for every id (nothing else on that host), and the hyphenated word.

Every other rule of the check stays in force in those files. Any other file that
must mention the family uses the two strings allowed everywhere, and writes "on
call" as two words. A file outside the list that needs more is a reason to stop
and ask, not to widen the list.

## 3. Connection

**ONCALL-CONN-01 — One provider, a personal API key.** The connection provider id
is `checkly-oncall`, shown as "Checkly" in Settings → Connections: the
connection is named after the account, not after this family, so that other features can
use it later. Its id and its keychain service keep their names. It
needs a **user** API key: the shift and the alert writes belong to a person, and
keys without a person are refused by the API for both. The first step of How to connect names
both permissions the key needs: `alerts:respond` to act on alerts and
`response-incidents:create` to declare an incident.

**ONCALL-CONN-02 — The key lives in the system keychain.** Service
`dev.agentcraftingtable.checkly-oncall`, account `default`, stored by the person
with the Terminal command shown under "How to connect", whose first step links the page
where user API keys are made. The app never prompts for
the key, never writes it to settings, item data, plugin records, logs or errors,
and never sends it to the renderer or to an agent.

**ONCALL-CONN-03 — The account is picked, not typed.** "Connect" lists the accounts
the key may use (`GET /v1/accounts`, which needs no account header) by name; the
person picks one. The account id is the connection's account. Several connections,
one per account, are allowed.

**ONCALL-CONN-04 — What a request may be.** Every request goes to the fixed origin
`https://api.checklyhq.com` with `Authorization: Bearer <key>` and the account
header, follows no redirect, times out after 15 s, and reads at most 1 MiB. The
transport holds an allow-list of method and path shapes; anything else is refused
before it is sent. Reads go through the provider request budget; a 429 gives a
retry time that pauses background reads for the account.

Allowed reads: `/v1/accounts`, `/v1/on-call/me`, `/v1/on-call/schedules/on-calls`,
`/v1/on-call/schedules/{id}/shifts`, `/v1/alert-groups`, `/v1/alert-groups/{id}`,
`/v1/alert-groups/{id}/alerts`, `/v1/alert-groups/{id}/timeline`,
`/v1/response-incidents`, `/v1/response-incidents/{id}` and its `/updates`,
`/responders`, `/timeline`, `/alert-groups`, and `/v1/accounts/me/members` (members
only, for the names of ONCALL-READ-02). Each read carries only the query keys it
needs (`limit`, `nextId`, `state`, `type`, `from`, `until`, and on the alert group
list `search` for the history of ONCALL-INV-13: at most 200 characters, no control
characters), with checked values.
Allowed writes: `POST
/v1/alert-groups/{id}/acknowledge`, `/resolve`, `/snooze`, `/end-snooze`,
`/escalate`, and `POST /v1/response-incidents`, each with exactly the body keys of section 8.

**ONCALL-CONN-05 — States are told apart in words.**

| What happened | What the person reads |
| --- | --- |
| No connection | "Not connected", with the way to Settings (STATE-02) |
| 401, or 403 that is not one of the two below | "The Checkly key is expired or lacks permission. Reconnect the account." |
| 403 saying the feature is off for the account | "On-call is not enabled for this account." Not a credential fault; no reconnect is offered |
| 403 on the shift read with a key that has no person | "This key has no person behind it. Use a user API key." |
| 403 on a write | "This key may not act on alerts. Use a user API key with the alerts:respond permission." |
| 403 on Declare incident | "This key may not declare incidents. Use a user API key with the response-incidents:create permission." |
| Another refusal of Declare incident (4xx) | "Checkly refused the incident. Nothing was declared." |
| Network failure | "Checkly is unreachable. Check your connection and retry." |

The API description gives no error code for an account whose on call feature is
off, so that 403 is told from a permission fault by its message saying "not enabled"
or "disabled"; this is not checked against a live account. A key without permission
gets the same 403 on the shift read as a key with no person, and reads the same
sentence. A 401 or a 403 with `ERR_ACCOUNT_NOT_ACCESSIBLE` is a credential fault.

A failed read keeps the last snapshot and marks it "Updates paused", as for every
provider item.

## 4. The three items

**ONCALL-SHIFT-01 — The On-call item is added by hand, once per account.** From the
add menu, with the connection as its only field. Adding a second one for the same
connection opens the existing one instead. Everything that appears by itself
(section 5) hangs on this item: no On-call item on the map, nothing is placed and
no list is polled. A card left without an On-call item (none of its connection read
in the last two minutes) reads only its own alert group or incident by id. Who is on
call is then not known: an alert that was asking keeps asking in its period until it
stops firing, and none starts asking, so a restart that reads a card before its
On-call item rings nothing again. An On-call item that only muted projects show (MAP-25) is read and
places cards at the longest step of the cadence, every 10 minutes.

**ONCALL-SHIFT-02 — Its card.** Title "On-call · <account name>". Label, leading
with the state:

- `On call until Thu 09:00 · <schedule>` (the earliest end among my current
  assignments; "+1" for more schedules; without an end, `On call · <schedule>`);
- `Off call · next Mon 09:00` when my next shift is known (ONCALL-SHIFT-04),
  otherwise `Off call`;
- the sentence of ONCALL-CONN-05 when the feature is off or the key has no
  person. A credential fault or an unreachable provider keeps the last label and
  marks it "Updates paused", as for every provider item.

Times are absolute and never relative, so the label is true between reads. Cues, at
most four, in this order: firing alerts that page me ("2 firing", red),
acknowledged ones ("1 acknowledged"), open incidents ("1 incident", violet), and
schedules with nobody on call, state `GAP` ("<schedule>: nobody on call", or "2
schedules: nobody on call", red). A schedule in state `UNRESOLVED` has an empty
`onCall` because it is not known right now; it is no gap and gets no cue. Its face is tinted `info` while I am on call
(ONCALL-LOOK-01).

**ONCALL-SHIFT-03 — Its open view.** On top, across the view, **You**: each current
assignment with schedule, its end and how long that is, team, rotation and
"override" when it is one, on the `info` tint while I am on call, beside three
counts: firing, acknowledged or snoozed, open incidents. A count of zero is faint.
In the main column: **Open alerts** (every open alert group of the account, newest
firing first, each with priority, title, state line, source and how long ago it
fired; the alerts of a set are indented under the set's row) and **Open incidents**
(same). In the side column: **On call now** (every schedule: who, or "Nobody on
call" in the failing colour for a `GAP`, or "Not known right now" plainly for
`UNRESOLVED`, and when it changes) and **Your next shifts** (the next 30 days, when
ONCALL-SHIFT-04 allows). No write happens from this view.

**ONCALL-SHIFT-04 — Who "me" is.** The API names no user for a key. While I am on
call, my user is the one on-call entry whose schedule and rotation equal one of my
current assignments; when exactly one entry matches, its user id is remembered for
the connection. With a remembered id, shifts of the schedules I was seen on are
read for the next 30 days when the view opens, and the next start becomes the
"next" of the label. Without one, nothing is guessed: no next shift is shown. The
id, the schedules and the next start are kept in the item's data, so the label
knows the next shift only after the view was opened once.

**ONCALL-ALERT-01 — One Alert item per alert group.** Its provider identity is the
alert group id, so the same group is never two items. Title: the group's title, clipped
to the map's 500 characters; a blank title becomes "Alert" ("Incident" for an incident).
Label, leading with the state, absolute times (the day is added when it is not
today):

| State | Label |
| --- | --- |
| Firing | `Firing since 14:12 · <source>` |
| Acknowledged | `Acknowledged 13:40 · <source>` |
| Snoozed (any open state with a snooze that has not ended) | `Snoozed until 16:00 · <source>` |
| Resolved | `Resolved 14:25 · <source>` |

`<source>` is the first alert source's name, or its kind when it has none, "+1" for
more. Cues, at most four, the first four that apply: the priority (`P1`; red for
P1 and P2 while firing and not snoozed, neutral otherwise; left out when the group
has none); the investigation (section 10); its pull request; the linked incident
(`INC-12`, violet); "3 alerts" when the group holds more than one. A resolved
alert is done (`done`), which marks its card done; it is not removed, archived or
sent to the Undermap by the app.

**ONCALL-ALERT-02 — Its face tells the state.** `error` tint while firing and not
snoozed, `info` tint while acknowledged or snoozed, the plain card when resolved
(ONCALL-LOOK-01).

**ONCALL-ALERT-03 — Its open view.** In the main column: the investigation
(ONCALL-INV-16); **Alerts in this group** (state, title, description, labels, and
"Open in <source>" when the alert carries a link; the link opens in the browser).
In the side column: **Escalation** (one sentence from the detail read: how many steps ran, or that it
stopped when acknowledged, paused while snoozed, ended when resolved); **Incident**
(when linked; opens its card or offers "Show on map"); **Timeline** (newest first,
time, what happened, who when the entry names an actor that the members list
resolves; an entry kind the app does not know is shown by its kind in plain
words, never dropped). The header carries the state chip, priority, source, since
when and how often it fired, and the actions of section 8. While Acknowledge is
offered it is a visible button with its word in the header, Snooze… too when there
is room; the others may fold into "More actions". The title stays left, next to
the icon; the open item's Needs me state takes its own row under the header.

**ONCALL-INC-01 — One Incident item per response incident.** Identity: the
incident id. Title "INC-12 <name>". Label `Investigating · Major · lead <name>`
(the status word first), `Resolved 15:04 · Major` when resolved. Cue: "2 alert
groups". Face `info` while open; done when resolved.

**ONCALL-INC-02 — Its open view, read-only.** Status chip, severity, lead, who
declared it and when. In the main column: the incident's summary, when it has one;
the investigation of its alerts, when there is one; **Updates** (newest first: time,
status, author, message); **Alert groups** (each opens its card or offers "Show on
map"). In the side column: **Responders** with their roles; the Slack channel, when
present, as a link that opens in the browser. The API gives the status page incident no web address, so it is shown as
text (name, status, status page).

**ONCALL-LINK-01 — Every item opens its page on the web.** "Open on Checkly" in an
item's menu, and the way out in the header of its open view, open in the browser: for
the On-call item the account's alerts, for an alert card that alert, for an incident
card that incident. Copy URL copies the same address, and double-click opens it when
Settings → Map says so, as for every item with a page. The address names the account of
the item's connection, which each read notes; an item not read since opens the account
the browser is in. The API gives these addresses nowhere, so they are made from the ids.

## 5. What appears by itself

**ONCALL-MAP-01 — Two settings, in Settings → Items → Checkly On-call.**

| Setting | Values | Default |
| --- | --- | --- |
| Alerts on the map (`alertsOnMap`) | "That page me" (`paging`), "Every open alert" (`all`), "None, list only" (`none`) | `paging` |
| Incidents on the map (`incidentsOnMap`) | "Open incidents" (`open`), "None" (`none`) | `open` |

Both defaults place cards nobody asked for one by one. This is a named exception
to "quiet by default": placing the On-call item is the request, and the owner
decided the defaults. The settings are the way to quiet.

**ONCALL-MAP-02 — What "pages me" means.** An alert group pages me when it is open
(firing or acknowledged) and I am on call now. The API does not say who was paged
and cannot filter by it, so on an account with several teams this includes other
teams' alerts while I am on call. It is the rule until the API can say more
(section 15).

**ONCALL-MAP-03 — Where and how.** A placed card goes into the project of the
On-call item, in a column to its right, in the first free place from the top; an
incident goes in the column after that. A free place is measured with the card's own
size and the map's gap between items, on the grid when the map snaps, and by the
rule every move follows: the anchor of a project that has items is no obstacle, so
cards stand one under the other with nothing hidden between them. Nothing already
on the map is moved or covered. Each placed card gets a reference link from the On-call item; an alert
linked to an incident that has a card is linked to it too. Each card is placed on its
own, so a card the map refuses blocks no other; it counts as decided. A placement pass
that fails is dropped and the next one starts afresh.

**ONCALL-MAP-04 — Once, and never back.** One card per alert group or incident. A
card the person deleted, archived or sent to the Undermap is not placed again for
the same group or incident, also after the On-call item itself is deleted and added
again: what was decided is kept per connection, not per item. A changed setting
places and removes nothing that is already decided: cards on the map stay.

**ONCALL-MAP-05 — A limit.** At most 12 alert cards that are not done are placed
by itself per On-call item. Alerts beyond that stay in the list of the On-call
view, which then says how many are not on the map; one of them that asks me makes
the On-call item ask (ONCALL-NEEDS-04), so a page is never missed.

**ONCALL-MAP-06 — "Show on map".** From a list in an open view, by the person, for
any alert group or incident, whatever the settings and the limit say.

## 6. Reading

**ONCALL-READ-01 — One shared read per connection.** While an On-call item of a
connection is on the map, the package reads four lists once a minute for it: my
shift, who is on call, the open alert groups, the open incidents (and, for each
open incident, its alert groups). Every item of the connection takes its snapshot
from that read: an open alert or incident card takes it every minute however long
it stays unchanged, so asking starts and stops within a minute; a done one slows
down like any other item. An item's own poll never repeats a list read that is less
than a minute old. A list is taken only when all of its pages arrived; a partial read
changes nothing. Each list stands alone: one that fails keeps its last good copy and
the On-call view says so in its section ("Updates paused: <reason> Shown as read at
14:12."), while the others are taken fresh; one incident's alert groups failing keeps
that incident's last copy. A list that fails with no good copy yet, a rate limit, or
every list failing at once fails the whole read, as before. The schedules list
answers 422 when a page holds too many overrides; it is asked once more with a page
of 10, and only once.

**ONCALL-READ-02 — Detail on demand.** The alerts of a group, its timeline, its
escalation counters, an incident's updates, responders and timeline, the members
list for names, and the shifts are read when a view opens and on its refresh, not
in the background.

**ONCALL-READ-03 — An alert that left the open list.** It is read once by id; the
answer (resolved, usually) becomes its snapshot. A resolved alert is then read at
the slow pace of done items.

## 7. Needs me

**ONCALL-NEEDS-01 — A firing alert that pages me asks me.** Reason `input`
(Asking me), outcome bad, note `P1 alert firing` (`Alert firing` without a
priority). With a pull request from its investigation: `P1 firing · fix PR ready`
(`Alert firing · fix PR ready`); the new note keeps the period, so it rings nothing.
A new asking period starts each time the alert goes from not asking to asking: when
it first fires, when it fires again after it was acknowledged, when a snooze ends (by
itself or by "End snooze"), and when I come on call while it fires. It rings once per
period; a further firing inside a period rings nothing. The API sets `acknowledgedAt`
back to null when the group fires again, so the period is not taken from the
provider's fields: the card keeps its period and whether it asked at its last read in
its own data, so a restart neither rings again nor loses a period. An acknowledgement
or a snooze end the provider reports after the period began also starts a new one,
so a return to asking between two reads is kept when the provider still shows it.

**ONCALL-NEEDS-02 — It stops asking by itself.** When the alert is acknowledged,
snoozed or resolved, or when I go off call.

**ONCALL-NEEDS-03 — A pull request to review is my turn.** An alert that is not
asking, not resolved, and whose investigation opened a pull request: reason
`review`, note `Fix PR ready to review` or `Settings PR ready to review`, once per
pull request. While the alert asks again, a review already raised stays; it clears
when the alert is resolved. Findings without a pull request raise nothing.
An investigation agent kept off the map that waits for my input (a question, a
permission, an approval; not Claude's idle prompt) is my turn too: reason `input`
on the alert, note `Investigation needs you`, once per request, cleared when it is
answered or the run ends, as a rollout's hidden validation agent asks on its
rollout. While the alert itself asks (ONCALL-NEEDS-01), its own note stays and
nothing rings again. An agent the person put on the map asks on its own card.

**ONCALL-NEEDS-04 — An alert without a card, the On-call item asks.** For every
alert that asks me (ONCALL-NEEDS-01) but has no card: all of them while
`alertsOnMap` is `none`, and, whatever the setting, those left without a card by the
limit of ONCALL-MAP-05. Reason `input`, outcome bad, note `2 alerts firing`, once
per asking period of an alert, as in ONCALL-NEEDS-01. The On-call item keeps each
alert's period in its own data.

**ONCALL-NEEDS-05 — Nothing else raises Needs me.** Not an incident, not a shift
that starts or ends, not a schedule with nobody on call, not a flaky verdict, not an
investigation's report. An investigation raises Needs me only as ONCALL-NEEDS-03
says. Several alerts that belong together share one entry (ONCALL-GROUP-03).

## 8. Acting on an alert

**ONCALL-WRITE-01 — Five actions, for the person only.**

| Action | Request | Offered when | Confirm |
| --- | --- | --- | --- |
| Acknowledge | `POST …/acknowledge`, no body | firing, not snoozed | no |
| Snooze… | `POST …/snooze {until}` | open, not snoozed | a menu: 30 minutes, 1 hour, 4 hours, Tomorrow 09:00 |
| End snooze | `POST …/end-snooze`, no body | snoozed | no |
| Escalate now… | `POST …/escalate {stepRunCount, escalationVersion}` | firing, not snoozed | irreversible: "Page the next step now?" |
| Resolve… | `POST …/resolve`, no body | open | irreversible: "Resolve this alert group? It closes every alert still firing in it." |

All five are refused to every agent, whatever "Agents may act for you" says
(`humanOnly`). Acknowledge is the primary action while it is offered. The two
irreversible ones use the copper trigger and the caution confirm with the way back
first, which says what stays: **Don’t page** for Escalate now, **Keep open** for Resolve;
Snooze's way back is **Don’t snooze**. The same actions are in the card's context menu, where
Escalate and Resolve share the irreversible group **Escalate or resolve…**, whose own way out
reads **Leave the alert as it is**.

**ONCALL-WRITE-02 — Confirmed writes.** Each action is one request, sent once and
never retried. The API answers with the alert group after the change; that answer
is the new snapshot. Acknowledge, snooze, end snooze and resolve show the expected
state at once with "Confirming" and take it back when the provider refuses.
Escalate shows nothing until the answer. A request with no answer, or with a 5xx
answer that cannot say whether the change was made, is "outcome
unknown": the alert's view says so ("Checkly did not confirm the change. It
is not sent again; refresh the alert to see whether it happened.") for as long as the
change stays unconfirmed, also for the four writes that showed their state at once;
for escalate the menu that sent it says so. The card keeps the expected state with
"Confirming" until a read settles it, and the action is not sent again by the app.
The host raises no Needs me while it waits. When no read settles it within 30
minutes, the host takes the expected state back with "Acknowledging the alert
couldn’t be confirmed. Check it before trying again." (by the action's name) and
raises an error in Needs me, as it does for every provider. A write that fails in any
way drops the account's cached lists, so the read that settles it asks the provider
afresh and never judges the write by a list read before it.

**ONCALL-WRITE-03 — The state I saw.** The menus follow ACTION-BEST-EFFORT of the
specification: they open from the saved read, and nothing is asked of Checkly before the
write. `until` is an absolute time computed when I confirm. The read of a firing alert
keeps the group's `stepRunCount` and `escalationVersion`; Escalate sends the saved
ones unchanged. A step that moved since, or a repeat after a request that got no
answer, is then refused by the provider (409) and pages nobody. A saved read without the
counters asks for them once when the menu opens; when they cannot be read, nothing
is sent. The way out of Escalate reads "Don’t page", of Resolve "Keep open".

**ONCALL-WRITE-04 — Refusals in words.** 409 on acknowledge or snooze: "This alert
is already resolved." 409 on escalate: "The escalation moved on meanwhile. Nothing
was sent." 403: the sentence of ONCALL-CONN-05. After any refusal the alert is read
again.

**ONCALL-WRITE-06 — Declare an incident.** Right-click the On-call item, or its header:
**Declare incident** lists the severities Critical, Major, Medium and Minor. Picking one asks in
place: "Declare a major incident?", a required **Name** (focused, up to 255
characters), the note "It is recorded under your name. Checkly may open a Slack
channel and tell people, as your account is set up.", the way out **Don’t declare**, and
**Declare incident**. It sends one `POST /v1/response-incidents {name, severity}`
and nothing else: the API makes the key's owner the lead and applies the account's Slack
default. It needs the `response-incidents:create` permission, is for the person only
(`humanOnly`) and is never retried: every request declares another incident, so after
an answer that cannot say whether it was made the person reads "Checkly did not
confirm the incident. Look at the incidents before you declare it again." The On-call item is
read again afterwards; the incident appears in its list and, by ONCALL-MAP-01, as a card.

**ONCALL-WRITE-05 — Not tested against a live account.** Tests use fixtures of the
API's documented answers. Each of the six writes against a real account is a
check that needs the owner present; until then it is listed as pending, never as
covered.

## 9. Open views in general

**ONCALL-VIEW-01 — The shared frame.** The three views use the provider read view:
saved copy first, then a fresh read, the freshness stamp, the stale banner,
skeletons while loading, empty states in words ("No open alerts."). One open item
at a time: a row that leads to another item replaces the view.

**ONCALL-VIEW-02 — People are names where the API gives them.** Alert groups name
users by id; names come from the members list, read with the view. An id without
a name is shown as "someone", never as the id.

**ONCALL-VIEW-03 — How they are laid out.** From 900 px of width a view has a main
column and a narrower side column; below that the side column follows the main one.
Section headings are small capitals with a rule, and the count of a list of
alerts or incidents stands beside its heading. A row has two lines: the title, then the state in its colour with
the rest dim. The whole row is pressed, and a chevron stands at its end; "Show on map"
keeps its words, because it does something else. The button is named "Open: <title>"
or "Show on map: <title>" for screen readers and takes the keyboard focus for the row.
A 2 px line at the left of a row tells the state: red while firing, blue while
acknowledged, snoozed or an open incident. A person has a tile with their initials
beside their name. A timeline has its times in a column and a mark per entry: red when
the alert asked for someone, blue when someone took it, green when it ended, plain for
everything else, a kind the app does not know included.

## 10. Investigation

**ONCALL-INV-01 — On by default.** Setting "Investigate alerts that page me"
(`investigate`, default on), in Settings → Items → Checkly On-call. A named
exception to "quiet by default" by the owner's decision. What appears unasked is
one cue on the alert's card and, when there is one, the pull request's card; the
agent itself stays off the map. Turning the setting off starts nothing new and
leaves a running one alone. A waiting run the alert started leaves the queue and
reads "Not started" ("Not started: investigations were turned off in Settings."); a
run the person started stays and starts in its turn. Turning the setting on again
starts one for an alert that asks and has no investigation yet.

**ONCALL-INV-02 — When one starts.** When an alert's card first asks me
(ONCALL-NEEDS-01) and its alert group has no investigation yet, unless it is in an
alert set, which gets one for all of them (ONCALL-GROUP-05). One per alert
group: firing again, returning from a snooze or being read again starts none. An
alert first seen acknowledged or resolved starts none by itself, also when it fires
later; this is kept with the group. A group whose card was deleted, archived or sent
to the Undermap starts none. Where the app runs without agent sessions nothing is
decided and the view says so.

**ONCALL-INV-03 — How many.** At most two run at a time per connection; a run
counts for as long as its session can still work: "Gave no report" and "Stop" end
it by stopping the session (ONCALL-INV-14, -05). Others
wait, the higher priority first, then the older; a waiting alert shows "Waiting to
investigate". Each run is a paid model run, which is why the count is small and
why nothing restarts by itself (ONCALL-INV-15). A launch that fails reads "Could not
start" on the card, gives its reason in the view, and is not tried again by itself.
Just before its turn the alert group is read fresh. A run the alert started whose
alert was resolved meanwhile leaves the queue ("Not started: resolved before its
turn."). An acknowledged or snoozed alert keeps its place: acknowledging is the
first thing a person does on a page, and the cause is still wanted. A run the
person started starts also for a resolved alert.

**ONCALL-INV-04 — The agent.** A hosted agent started by the package, kept off the
map (LINK-07) under the label "Investigating <alert title>", linked to the alert
as a reference. The alert's text reaches the agent only inside the marked block of
its prompt: the agent is launched with its items' content withheld, so the context
the app delivers to it (at start, at each turn, and when it asks with
`agent.context`) names the alert by id and type only, with no title, summary or
content, and lists no other items of the project. The agent's map tools
(`workspace_read`) can still read the map, as any agent's can; that is reading it
chooses, not text delivered to it. Settings: "Agent" (`investigationAgent`: Claude or Codex, default Claude)
and "Working directory" (`investigationDirectory`: default the working directory
of the project that holds the On-call item, else the host's fallback directory).
It starts on the permission mode Settings give agents, as a rollout validation
agent does; the package chooses no looser one.
"Show the agent" puts its card beside the alert; from then on it is the person's.
Once its run has ended, a hidden agent retires as a rollout validation agent does:
after 15 minutes idle at its prompt it is archived, which stops its session and
keeps its conversation, and 14 days later it is deleted. While the conversation is
kept, "Show the agent" brings it back; afterwards the panel says the conversation
is gone and offers no button. The findings stay. An agent the person put on the
map is never retired by the package.

**ONCALL-INV-05 — Starting, repeating and stopping are the person's.** "Investigate
with an agent" (an alert without one), "Investigate again" and "Stop" are runtime
operation `checkly-oncall.investigation`, refused to every agent (through the
generic operations, the MCP tools and the box callers); the same operation reads
the panel and takes the report. A repeat keeps the old findings on screen until the
new report arrives. "Stop" ends a waiting or running run ("Stopped") and stops its
agent's session, whose conversation is kept; a report its agent sends after that is
refused. A "Stop" while the agent is still being launched stops its session as soon
as the launch returns, also when its outcome is unknown.

**ONCALL-INV-06 — It is a skill.** The procedure is the skill `alert-investigation`,
shipped as `skill/SKILL.md` in the package. When the working directory has a skill
of the name in setting "Skill" (`investigationSkill`, default
`alert-investigation`), the agent is told to run that one, so a team's own version
wins. Otherwise the shipped text is the prompt. Either way the prompt lists the
other skills found in the working directory by name (at most 50, in code-point
order) and tells the agent to use those that cover response policy, the health of
the affected component, and logs and traces before exploring on its own. A skill of
the working directory is a folder holding a `SKILL.md` under its `.claude/skills`
(Claude) or `.agents/skills` and `.codex/skills` (Codex); the person's own skills in
the home folder are not read, and a name other than letters, digits, `.`, `_`, `:`
and `-` is left out. The app's code names no skill other than the default.

**ONCALL-INV-07 — What the skill does, in this order.** (1) Read the response
policy the working directory's skills give for an alert of this priority, and
follow it. (2) Establish what is failing and since when, from the alert, its
source links and the working directory's ways to read health, logs and traces.
(3) Look at what changed shortly before: deploys, configuration, dependencies.
(4) Always judge the alert itself from its 30 days of history: is it flaky, and do
threshold, hold time, priority and routing still fit. (5) When the cause is in
code or in alert configuration kept in code, and the change is small and clear,
open a draft pull request (ONCALL-INV-08); otherwise say what it would do.
(6) Report once (ONCALL-INV-09).

**ONCALL-INV-08 — What it may and may not do.** It may read, report, and, while
setting "May open draft pull requests" (`draftPullRequests`, default on) is on,
open one draft pull request from a branch of its own in a GitHub repository of the
working directory: one of its git remotes on github.com, read when the run starts
and named in the prompt. Without such a remote the prompt says up front that no
pull request is taken. It is told not to mark a pull request ready, merge, deploy,
push to a default branch, or change alert settings other than through that pull
request. It cannot acknowledge, snooze, escalate or resolve: the app refuses those
to agents. The app does not police an agent's shell; apart from the alert writes
these are instructions, and the page says so in "How it worked".

**ONCALL-INV-09 — One report, in a fixed shape.** MCP tool
`workspace_report_investigation`, accepted only from the investigation's own
agent, once per run:

| Field | Shape |
| --- | --- |
| `verdict` | `cause-found`, `flaky` or `no-cause` |
| `confidence` | `high`, `medium` or `low` |
| `summary` | plain text, at most 600 characters |
| `evidence` | 1 to 8 entries of `source` (at most 24 characters) and `text` (at most 300) |
| `fix` | `{ kind: 'code' or 'settings', pullRequestUrl }`, or `{ none: reason }` (at most 300) |
| `settings` | 0 to 8 entries of `name` (at most 80), `now` and `proposed` (at most 120 each), `why` (at most 300) |
| `settingsNote` | required when `settings` is empty: why the alert's settings fit, at most 300 |
| `skills` | names of the skills it used, at most 12 |

`pullRequestUrl` must be an `https://github.com/<owner>/<repo>/pull/<number>`
address, written exactly so (no path, query or fragment after the number), in one
of the GitHub repositories of the working directory recorded when the run started
(owner and repository compared without regard to case); otherwise the report is
refused with the repositories that would be accepted, and without such a remote a
report that names a pull request is refused. A report is judged by what its agent
was told when it started: when "May open draft pull requests" was off then, a report
that names a pull request is refused; turning the setting off or on during the run
changes nothing for it.
Anything outside these shapes is refused with the field and what to correct, and the
agent may send a corrected report. Text is shown as plain text; control characters
other than a line break become spaces. A report is taken from the current run's
agent only: one from an earlier run's agent is refused.

**ONCALL-INV-10 — Words for the verdicts.** "Cause found", "Likely flaky", "No
cause found". Cue tones: blue, violet, neutral. While running: "Investigating"
(blue), and "Waiting for you" (blue) while its agent waits for my input; the panel
then says so and offers "Show the agent". Never amber.

**ONCALL-INV-11 — A flaky verdict quiets nothing.** It changes no Needs me reason,
no face, no polling and no action. The alert keeps asking until I acknowledge,
snooze or resolve it.

**ONCALL-INV-12 — The pull request becomes a card.** With a pull request address
and a GitHub connection, the pull request is placed as the app's pull request item
beside the alert and linked to it. Without a connection the findings show the
address as a link.

**ONCALL-INV-13 — History is read by the app.** The alert groups of the last 30
days whose title equals this one's (at most 300), counted per local day, shown as
30 bars with the counts in words, and given to the agent. When the read fails the
section is left out.

**ONCALL-INV-14 — No report.** After 45 minutes of work without an accepted report
the agent's session is stopped and the investigation reads "Gave no report". Time
the agent spends waiting for the person's input (a question, a permission, an
approval) does not count. An agent that ended its turn without a report and sits
idle at its prompt gets the same verdict earlier, by the rule rollout validation
uses: two minutes idle, unless background work it waits for still runs. The time
is measured in the app's process on a clock that a change of the wall clock does
not move. The conversation is kept until the agent retires (ONCALL-INV-04) and can
be opened. A report that arrives later is still taken and replaces "Gave no
report"; so is one after "Interrupted". After "Stop" none is taken.

**ONCALL-INV-15 — After a restart.** Findings, the pull request and the state
survive. A run cut off by quitting reads "Interrupted". Nothing is started again
by itself: the app never resumes an investigation agent at start, and when the
workspace service restarts while the session supervisor lives on, the session of
a run that was running is stopped before anything else starts, so no process of
an interrupted run works on. A record is kept until its alert has been resolved and
its card has been off the map for 30 days; then it is removed. A record that cannot
be read starts nothing, and a start or failure that cannot be recorded (a full or
failing storage) starts nothing and is not tried again, nor read from the provider
again, until the app restarts. A run that was waiting was never started; it keeps its place and starts
when there is room.

**ONCALL-INV-16 — The findings in the alert's view.** One panel above everything
else. Its first line has the verdict chip, confidence, which agent, how long, when,
and at its right end the panel's buttons. Then the summary, in larger type; Evidence
(source, sentence); Fix (the pull request row, or the reason there is none); Alert
settings (now, proposed, why, and the settings pull request; or the note); This
alert, last 30 days; How it worked (the skills used, and what it did not do). While
running: what it was asked to do, "Show the agent" and "Stop". Without one: why
("Investigations are off in Settings.", "Not started by itself: it was first seen
acknowledged.") and "Investigate with an agent".

**ONCALL-INV-17 — Tests call no model.** A fixture agent reports. An agent opening
a real pull request is a live write and is checked only with the owner present.

### Many alerts at once

**ONCALL-GROUP-01 — What belongs together.** Alerts of one connection that ask me
(ONCALL-NEEDS-01) form an **alert set** in two cases:

- *Incident*: two or more of them are linked to the same open incident.
- *Burst*: five or more of them began their asking period within five minutes. A
  burst takes further alerts that begin to ask until five minutes pass in which none
  did; then it is closed and takes no more. It does so also once it is an incident's
  set, and an alert of the incident that joins it counts as one that began.

A set takes alerts with and without a card. An alert is in at most one set. When an
alert of a burst is linked to an open incident, the burst is that incident's set, so
an incident never gets a second one; when its alerts are linked to several, it is the
set of the one most of them are linked to. A set ends when every alert in it is resolved;
an alert that fires after that is on its own again; an alert list kept from an
earlier read (ONCALL-READ-01) resolves nothing. Sets are known only while an
On-call item of the connection is on the map, whose minute read they are taken from;
they are kept per connection and survive a restart. They form whatever the
investigation setting says.

**ONCALL-GROUP-02 — The lead.** One alert of the set with a card on the map carries
the set's investigation, and nothing else: the higher priority, then the one that
fired first; the cards placed after the minute read that formed the set or changed its
lead count for it. It keeps the lead while its card is on the map, also when it is
acknowledged or resolved. When its card leaves the map the next one by the same order
takes over. A set none of whose alerts has a card has no lead and is not investigated.

**ONCALL-GROUP-03 — One entry in Needs me, on the On-call item.** From the moment a
set forms until none of its alerts asks, the On-call item asks for all of them, also
when only one still asks, and their cards keep their firing face and raise nothing. The
entry never moves to a card and never from one. It is the On-call item's one entry,
which also stands for the alerts of ONCALL-NEEDS-04 and for a second set: reason
`input`, outcome bad, note `6 alerts firing · P1` with the number and the highest
priority of all it stands for (`1 alert firing · P1` for one), and
`6 alerts firing · fix PR ready` with a pull request; without a set it keeps the note of
ONCALL-NEEDS-04. Opening it shows these alerts
first, each with its "Open".

**ONCALL-GROUP-04 — A page is never swallowed.** The entry rings, and comes back
unseen when it was seen:

- when a set forms, also when some of its alerts rang on their cards before;
- when an alert of the set begins to ask while no other alert of it asks;
- when an alert of the set begins to ask with a higher priority than every alert that
  asked in the set since none did.

Another alert that joins or begins to ask again, and a smaller number, change the note
and ring nothing. A card falls silent only once the On-call item is recorded as asking
for its set, so a write that failed or a restart between the two leaves the card
asking. The On-call item carries no entry while it is off the map or its project is
muted, nor for a set that cannot be read or stored: each alert then asks for itself,
which may ring again. When a card asked for itself meanwhile, the On-call item rings
once more as it takes the set back, and the cards fall silent once that ring is
recorded, so no banner closes without a new one. Ringing once too often is accepted; an
alert that asks without an entry is not.

**ONCALL-GROUP-05 — One investigation.** With "Investigate alerts that page me" on,
a set gets one investigation, kept with the lead. Alerts of the set whose own
investigation has not started leave the queue for it; one that already started runs
on and is not repeated. It counts as one of the two that may run at a time
(ONCALL-INV-03) and takes the place of its highest priority. It leaves the queue
unstarted only when every alert of the set was resolved before its turn. An alert that
joins after the agent started starts nothing. While the lead's own investigation runs,
the set's waits for it to end. So a burst or an incident starts at most two
investigations by itself, counting its alerts' own that started before it was one:
when two of those started, the set's is not started by itself. The set's
investigation belongs to the set, not to the lead: when the lead changes, a waiting one
moves with it, and one that runs, has ended in any way or was stopped stays what it is,
is shown from the new lead and is not started again. An alert of a set starts no
investigation of its own by itself, also when the set's is not started. "Investigate again" on
the lead starts a new one for the alerts that are then in the set and not resolved; "Investigate with an agent" on another alert of the set
starts one for that alert alone. Both are the person's.

**ONCALL-GROUP-06 — What the agent gets.** In the marked block of ONCALL-INV-04, in
place of one alert: how many alerts there are, counted by title, source and priority;
the alerts in the order in which they first fired, each with a number (`A1`, `A2`, …),
title, priority, state, source and time, at most 100, and how many more there are; the
linked incident's number and name; and three of them in full as ONCALL-INV-04 gives a
single alert: the lead, the one that fired first, and one of the most frequent title
that is neither. The history of ONCALL-INV-13 is the lead's. So a set costs at most
three detail reads and one history read, however large it is. The limit of the block
is that of a single alert; the list is cut before the samples. The prompt asks for
the one cause that explains most of them, starting with what fired first.

**ONCALL-GROUP-07 — What the report adds.** For a set the report must carry
`notExplained`: the numbers of the alerts its cause does not explain, empty when it
explains all. A number the agent was not given is refused; in the report of a single
alert the field is refused.

**ONCALL-GROUP-08 — What the person sees.** The lead's cue and panel are those of a
single investigation, and the panel names the set: "Investigated together: 14 alerts"
with the incident when there is one, and after the report, below the summary, "Explains
12 of 14" and the alerts it does not explain, each opening its card or offering "Show on
map". An alert that joined after the agent started is listed as "Joined later, not
looked at". Another alert's card shows the cue "Investigated together", and after the
report the verdict, or "Not explained"; its panel says which alert carries the
investigation, opens it, and offers "Investigate with an agent". The incident's open
view shows the same panel above everything else, with its actions going to the lead. The
On-call item's open view says it in one line above its open alerts, with the state or
the verdict and a button that opens the lead: the alert whose card ran the set's
investigation, or the lead before one ran. Without an investigation the line reads "6
alerts together · Not investigated". The alerts it asks for come first in its list, the
highest priority at the top.

## 11. Look

**ONCALL-LOOK-01 — A tinted face (host).** A snapshot may name `cardFill: 'info'`
or `'error'`. The card's face then uses the token pair of that status (fill and
edge) from [design tokens](design-tokens.md), with the app's usual inks on top;
at far zoom the icon tile carries the same fill. A Needs me frame replaces the
edge. A done card has no fill. Any item type may use it; this family is the first.
On the map the card's glyph takes the ink of the status, and the state, which is
what its line says before the first " · ", stands out from the rest: in the status ink
for `error`, in a brighter ink for `info`. The open view has the plain face under a
2 px band in the status edge colour, with the same glyph ink and an outlined chip.
On this family's `neutral` cards only a live card is tinted: a resolved alert or
incident and the On-call item while I am off call have the plain face and no band. The fill is saved on the
map item (`cardFill`) like its cues, so the card keeps it while reads are paused.
No brand colour is used anywhere at full strength, and nothing here is amber.

**ONCALL-LOOK-02 — Glyphs.** The On-call item's glyph is a raccoon, 12×12, named
`raccoon-mask` (the name `raccoon` is taken by another glyph), drawn
with filled areas because the mask does not read in one-pixel strokes (a stated
exception to that rule; it stays symmetric and inside rows 1 to 10):

```
............
XXX......XXX
X.XXXXXXXX.X
XX........XX
X..........X
X.XXX..XXX.X
XXX.X..X.XXX
XXXX....XXXX
X....XX....X
.X........X.
..XXXXXXXX..
............
```

Alerts use the existing bell, incidents the existing warning triangle. The
investigation cue uses the 8×8 magnifier below, which is the existing `search`
glyph row for row, so no new glyph is added for it:

```
.XXXX...
X....X..
X....X..
X....X..
.XXXX...
....XX..
.....XX.
......XX
```

**ONCALL-LOOK-04 — Readable cards.** The three cards are 240×96 at their default
size, so at near zoom each shows a title of up to two lines, the state line under it
("Firing since 14:12 · Checkout API", "On call until Thu 09:00 · Platform primary",
"Investigating · Major · lead Mira Okafor") and the cue row, none of them
overlapping. The state line stays when the card has cues and when it asks: the Needs
me reason heads the cue row, never the state line (map size preset
`summaryWithCues`).

**ONCALL-LOOK-03 — Tone.** All three types use the `neutral` card tone, so the
status of ONCALL-LOOK-01 is the only tint they carry.

## 12. Agents

**ONCALL-AGENT-01 — Agents read, people act.** Through the generic resource
operations an agent can read the three items and their context. It can run none of
the five alert writes and cannot start, repeat or stop an investigation. The
package adds one tool, the report of ONCALL-INV-09.

## 13. What is and is not verified

Everything about the API's answers comes from its public description. The one
account that could be tried has the feature turned off, so no shift, alert group
or incident was ever read live; only the account list was. The members list, rate
limiting and every write are untried. Tests of fixtures do not establish that the
live provider behaves as described. Pending, with the owner present: connecting a
real account, each read on it, each of the five writes, and an investigation that
opens a pull request.

## 14. Build slices

| Slice | Rules | State |
| --- | --- | --- |
| A · reading | PUB, CONN, SHIFT, ALERT-01..03 without actions, INC, MAP, READ, NEEDS-01, 02, 04, 05, VIEW, LOOK, AGENT | built; not verified against a live account |
| B · acting | WRITE | built; not verified against a live account |
| C · investigation | INV, NEEDS-03, the investigation and pull request cues | built; no model run, no live account |
| D · many alerts at once | GROUP | built; no model run, no live account |

Slice C is tested with a scripted agent in place of Claude: it reads the prompt,
reports through `workspace_report_investigation` and starts no model. Not verified:
an investigation by a real agent, the shipped skill's procedure in use, a draft pull
request opened on GitHub, the pull request card placed with a real GitHub
connection (unit tests only; the end-to-end run has no GitHub connection and shows
the link), and the history read against a real account.

Fix pass after review of slice C (15 December 2026): H1 the setting turned off takes the alert's waiting runs out of the queue; H2 an investigation agent is never resumed at start (`resumeAtStartup: false`, proven through the host's recovery list) and a restart stops its session; H3 a finished run's hidden agent is archived and later deleted as rollout validation does, and the panel then says the conversation is gone; M1 45 minutes of work, or idle at the prompt without a report, end a run and stop its session (time waiting for the person does not count; a monotonic clock); M2 the alert is read fresh before its turn and a resolved one leaves the queue (acknowledged or snoozed keeps its place); M3 a waiting agent raises Needs me on the alert ("Investigation needs you") and reads "Waiting for you"; M4 Stop during a launch stops the agent once the launch returns; M5 the alert's text reaches the agent only in the prompt (reference link, host flag `itemContentWithheld`); M6 a pull request only in a GitHub remote of the working directory; M7 records paged, pruned 30 days after resolve and card gone, a failing storage starts nothing and reads nothing again; L1–L5, L8; V1 pixel corners; V2 hidden items counted in no map label (plot, project dashboard, Undermap count). Checks: `npm run typecheck` clean; `npm test -- --changed main` 3953 tests, 3950 pass, 0 fail, 3 skipped; `npm run test:plugins` 164/164; `checkly-oncall.spec.ts` 2/2 after `npm run build`. Left open by decision: L6 (history undercount, DST edge), L7, L9 (first GitHub connection).

Slice D (16 December 2026): the On-call item carries the one entry of a set from the moment it forms until none of its alerts asks; a card falls silent only once the On-call item is recorded as asking for its set, and asks again whenever it cannot carry it (off the map, muted, no lists, failing storage, a refused write). The host has nothing of this slice. The set's investigation stays with the alert that ran it, a waiting one moves to a new lead; no alert of a set queues one of its own; a set gone at its turn is investigated as a single alert. A property test (`alert-sets.property.test.ts`) checks an oracle written from GROUP-01, -03, -04 and NEEDS-01 against the real workspace and `DesktopNotifications`, over archive, delete, below, mute, restart, refused writes, failing storage and lists; it fails when a ring is left out, a card falls silent early or the entry ends while one alert asks. Measured with fixtures: 5, 12 and 100 alerts in one read start one run each, 11 provider requests per launch. Not verified: a real agent on a set, a real burst on a live account.

Slices A and B are tested against fixtures of the API's documented answers only.
Still pending with the owner present: connecting a real key, the three items
reading a real account (including the feature-off and no-person sentences, whose
detection is unverified), and each of the five writes against a real alert
(ONCALL-WRITE-05).

The On-call item's connection field is a creation field the host reads as the
connection (`creation.connectionField`), and the alert view's header actions come
from the provider read view's `actions` slot; both are host additions this family
needed.

## 15. Follow-ups that need the provider

- A way to learn which alert groups paged the key's user (a field or a filter on
  the list), to replace ONCALL-MAP-02.
- A web address for an alert group and an incident in the API, to replace the ones made
  from ids (ONCALL-LINK-01).
- A "who am I" for a user key, to replace the guess of ONCALL-SHIFT-04.
