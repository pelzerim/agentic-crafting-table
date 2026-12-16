# Agentic Crafting Table — product specification

Status: implementation specification. This captures the agreed product
direction; it does not claim that the prototype is a working desktop app.

This file is the product source of truth. [Architecture](architecture.md) defines
the implementation boundaries and [testing](testing.md) defines verification. The
[interaction reference](../prototype/reference.html) records the visual direction.
Where older notes or sample behavior disagree with this specification, this file
takes precedence. Future changes should update the requirement and its tests.

## 1. Purpose and delivery scope

Agentic Crafting Table is a spatial workspace for coding projects, their agents,
terminals, execution environments, and related information. A user can see where
work stands, enter a real agent terminal, and follow its connections without
leaving the mental model of a single map.

The initial application is a local-first, single-user macOS desktop app that also
runs on Linux. It owns
local workspace data and connects to existing provider accounts. The public app is
the base; item types and defaults specific to one team (for example an internal
ticket tracker) ship as separately installed plugin packs (EXT-02).
Multi-user collaboration, hosted workspace storage, mobile apps, a public plugin
marketplace, and untrusted or sandboxed plugins are outside the first release.
Trusted plugins the user approves, pinned to a git commit, may be installed
alongside the bundled ones (EXT-02). Other desktop operating systems can follow once adapters are tested.

**First usable milestone:** create a project, run a real local Claude session with
project context, have it register a PR through MCP, and reopen the app window
without losing the project, map layout, or running session. Loading that PR's live
GitHub content follows in the next milestone; registration alone is not a live
GitHub integration. A real plain terminal is included in the first milestone.

## 2. Current baseline

The production app has moved beyond the frozen HTML proposal.

| Area | Implemented | Still incomplete |
| --- | --- | --- |
| UI / graph | Real Electron map, continuous item expansion, draggable project titles, creation ring, links, lifecycle and to-dos | Further release/manual acceptance |
| Persistence / MCP | SQLite service, live UI updates, revisioned shared commands, native agent bridge | Remaining release hardening |
| Agents / Terminal | Local Claude/Codex and shell PTYs, context, native resume, recordings, skills, summaries and recovery | Remaining platform/capability checks |
| GitHub | Authenticated PR reads, automatic assignment reconciliation, durable native and workflow review items | Real-model review acceptance; supervised `/review` acceptance and repository contract; native artifact capability |
| Other resources | Web metadata/browser activation, Notion, Linear and Slack read connectors | Live Notion/Linear/Slack acceptance |
| Tests | Domain/service, hidden Electron, native PTY, visual and performance suites | Live write checks require human supervision; fixtures do not establish live-provider success |

The existing `benchgrove` MCP name, resource URIs and configuration identifiers
are legacy internal identifiers. Preserve compatibility until an explicit migration;
the displayed product name is Agentic Crafting Table. The macOS bundle identifier,
application-data directory, package name and MCP identities remain stable across
display-name changes; renaming must preserve existing workspaces and conversations.

## 3. Map and navigation requirements

The map follows these refinements: reading and attention hierarchy, label
placement, connection inspection, Settings, creation wording, working surfaces and
provider identity, while preserving the spatial, terminal and provider requirements
below.

| ID | Required behavior |
| --- | --- |
| MAP-01 | One continuous map supports workspace overview, project neighborhood, and expanded item views. Items expand in place as the camera approaches; navigation must not feel like opening a separate inspector panel. Keep the original bubble and its connections on the map. Animate its expanded surface continuously from the bubble’s actual visible bounds into the full-item view and back, including normal-motion intermediate frames. Keep the surrounding camera and neighborhood fixed during this expansion, preserve terminal mounts, and skip the animation for reduced motion. |
| MAP-02 | Expanded items use type-specific bounded dimensions (SETTINGS-07), leaving surrounding map space. Agents and Terminals have larger defaults; notes and to-dos never enter detail focus (notes are written on the map, RES-09). A visible project pixel field and location trail (Project / Plot / Item, the plot only when the item is in one) preserve orientation. Above the title the open item's header names its place: the project's colour square and name › the plot's name, as the map shows it (only the project in no plot, “Floating item” in no project); the project or plot name closes the item and flies there, and **Show on map** (a crosshair left of the close controls) closes it and centres the map on its card; hide the locator and zoom control in this view. Connected items are directly reachable. A pixelated X or right-click anywhere returns to the project without opening a context menu; **Right click in an open view** can limit that to outside an open agent or terminal view (SETTINGS-TERMINAL). The X button has the same outer height and vertical alignment as the other buttons in the expanded item toolbar; center its glyph within that shared button height. Escape steps back through project and overview. |
| MAP-03 | In overview and neighborhood views, omit the central project bubble. Keep the same floating **Project: NAME** title horizontally centered above the neighborhood field. Center its text and status counts, with project actions accessible alongside. Use readable screen-space text at every zoom level and keep the title behind item content. If the cap or title extends offscreen, keep the title reachable at the visible viewport edge without moving the map. Omit derived project connection lines at every zoom; the pixel field expresses membership. The title supports opening, group dragging and project actions in both views. Preserve saved project anchors and member positions. Zoom transitions must not move members, rewrite saved positions or alter outline geometry. |
| MAP-04 | Each project has a dynamic, padded pixel field following the rounded convex enclosure of all visible member footprints, drawn as a **spline hull**: long straight runs between distant members bow gently outward into curves, while single items and compact groups keep their rounded hull. The curve stays convex, never self-intersects, always contains the full padding around every member, and changes continuously while a member is dragged. Use **B · Broad steps**: four broad fading shades of large square pixels, **24 world pixels** by default, with **no stroked outline**. Fade inward from the logical edge across 96 world pixels by default; keep the center solid. Pixel size, fade distance and optional edge scattering are configurable (SETTINGS-09). Derive the enclosure from full detailed member footprints, ignoring the saved project anchor except for empty projects. Recenter and grow live when members move/add/remove, retaining other positions. Default minimum logical clearance is one large item width; preserve SETTINGS-03 padding and membership/attachment hit tests independently of visual opacity. Use a stable world grid and deterministic scattered cells, with no camera-dependent rerasterization or idle motion. During dragging, the field follows the member immediately; other geometry/material changes use a short shading transition, skipped for reduced motion. Keep the field behind titles, connections and items in all zoom levels and expanded-item views; remove the separate focus-view outline frame. Attachment feedback brightens the field without adding a stroke. Bound render complexity for extreme spreads using integer multiples of the chosen pixel size. This supersedes the earlier visible pixel-stepped stroke. The logical enclosure is stepped on the same world grid as the default 24-pixel fill (whole multiples of it for very large projects), so **the visible field decides membership**: at the default pixel size a point is inside a project exactly when its cell is painted. Creation, attachment, owned-item transfer previews and drops, the Atlas and far-zoom dashboards all use this smoothed field; an item dropped outside the drawn field does not join (beyond the floating-attachment reach). |
| MAP-05 | All map levels share world-space positions. Zooming changes camera and presentation, not saved layout. Expanded surfaces may move independently in screen space (MAP-19). Transitions preserve orientation, with no radial redistribution or jump on returning to overview. |
| MAP-06 | Mouse wheel zooms around the pointer. On a trackpad, two fingers pan the map and a pinch zooms around the pointer; a two-finger gesture keeps panning until it pauses. With Command (⌘) held, the wheel and two fingers zoom around the pointer, as in design tools, also over a card's own scrolling content; a sideways-only scroll with Command still pans sideways, and an open item view keeps its wheel. Empty-space dragging pans the entire scene, including project outlines and members. Terminal/document scrolling remains native when the pointer is inside expanded content. A press on an item that slips up to 6 screen pixels before the release is still a click: it opens the item and neither drags it nor pans the map. Further than that it drags the item; in Undermap, where items cannot be dragged, a press on an item never pans. |
| MAP-WASD | **W**, **A**, **S** and **D** move the map while the map has the keyboard: W shows what is above, S what is below, A what is left and D what is right. Keys are matched by their place on the keyboard (`KeyboardEvent.code`), so the same four keys work on every layout, except that where a layout types a one-press workspace key on one of them, that key wins (Dvorak types , on W, which opens Settings); the arrow keys do not pan. A held key moves the map smoothly at 800 screen pixels per second at every zoom, through the same pan as the trackpad (limits, minimap and off-screen attention marks as for any pan); the view is saved once, where the movement stops (also when an item opens or the window closes), not on every frame; two keys move diagonally at the same speed, opposite keys cancel, and Shift moves three times as fast. The map moves only in display frames, by the time between one frame and the next (at most 50 ms, so a stalled frame does not jump it); pressing, repeating or releasing a key and Shift change which keys are held, never where the map is, and the first frame of a movement only starts the clock. While only panning, each frame moves the map a whole number of device pixels and carries the rest into the next frame, so the map keeps the place between device pixels it had at rest and the average speed is kept; the rest is dropped when the movement stops. Releasing the keys stops at once, where the last frame put the map. The keys are ignored with ⌘, Ctrl or Alt held (⌘S, ⌘A, ⌘W keep their meaning), in text fields, notes, editors and terminals (as the workspace shortcuts are), while an item is open or a card is being resized, and while a menu, the command menu, a picker, a dialog or Settings is open; the panels that stay open beside the map (Needs me, the to-do list, the rail sheets, the Controls card) leave the keys working, as they do for the other workspace keys. A pointer press, any other key, focus moving into a field, a menu or dialog opening, an item opening or the window losing focus stops the movement until a key is pressed again: the repeats of a key still held do not start it. While Santa’s sled is driven (ADVENT-D04) the four keys steer the sled and do not pan, and a drive that starts while a key is held stops the panning. The shortcut registry holds the four keys; the Controls card lists them as one Map row, **Move the map · W A S D**, and the command menu leaves them out, as holding a key has no one-press form. |
| MAP-ZOOM-KEYS | Holding **Q** zooms the map in and holding **E** zooms it out, beside the W A S D keys (MAP-WASD) and under the same rules: matched by their place on the keyboard, a one-press workspace key the layout types on them wins, ignored with ⌘, Ctrl or Alt held (⌘Q and ⌘E keep their meaning), in text fields, notes, editors and terminals, while an item is open or a card is being resized, and while a menu, the command menu, a picker, a dialog or Settings is open; the same things stop the zoom as stop the pan, and the repeats of a key still held do not start it again. A held key zooms smoothly around the centre of the map's view, so the point there stays put: Q doubles the zoom each second and E halves it, Shift makes it three times as fast, and Q and E held together cancel. The zoom stays between the smallest and the largest zoom level (20% and 135%); at a limit the key moves nothing and saves nothing. Pan and zoom keys held together move and zoom the map in the same frames; while Q or E is held without the other the pan is not rounded to device pixels, also at a zoom limit. The zoom goes through the same view as a wheel or − / + zoom, so the zoom bar, the minimap, the level of detail of the cards and the off-screen attention marks follow it; the view is saved once, when every held map key is released or stopped. While Santa's sled is driven (ADVENT-D04) it takes Q and E as it takes W A S D, so they do not zoom the map; a zoom that runs when a drive starts stops, as the click or Enter that starts the drive stops it. The shortcut registry holds both keys; the Controls card lists them as one Map row, **Zoom the map · Q E**, and the command menu leaves them out. The − / + / 0 keys (MAP-07) keep stepping and resetting the zoom. |
| MAP-07 | A very small zoom bar in the bottom-left corner of the map, right of the tool rail (hidden while the project column or the Atlas overview unfolds), shows current position and transition markers. Using this slider zooms around the center of the visible map canvas: keep the world point currently at that center fixed on screen while changing scale, adjusting camera translation accordingly. Apply this to slider clicks, dragging and keyboard changes, in both zoom directions and after panning or resizing. The slider is a pixel control (square thumb) with a live percentage readout that resets to 100% on click; there are no step buttons, the − / + / 0 keys step and reset the zoom; the slider announces its value as a percentage. Each tier threshold carries a small glyph instead of a text label (board, icon, card) whose tooltip names it (“65% · Icons below”). The icon glyph appears only while dashboards are off: with dashboards on there is no icon band (MAP-23), so the bar shows the dashboard and close-card glyphs only. A mint tick marks the project dashboard threshold (MAP-23) while dashboards are on, with the accessible name and tooltip “Dashboards below N%”. |
| MAP-08 | Grab any collapsed item surface to move it, regardless of activity. Distinguish click from drag with a movement threshold. Buttons, link handles, terminal input and text selection keep their own behavior. A press anywhere on a card's visible face (middle, words, badges, the working mark, every edge and corner) moves the item once it passes the click slip, at every zoom and whether the drag is slow, fast, hesitant or follows a hover; it never pans the map. That holds while an earlier move is still saving (the new drag starts from where that move left the map) and while a closed view is still flying back to its card. Only real controls in the card keep the press: buttons and the completion box, fields and text being edited, links, inner regions that scroll, the + link tab where it is drawn and the resize grip. Dragging an expanded item's menu bar (except controls) moves only its open view (MAP-19). |
| MAP-09 | Moving a project moves its members by the same delta, preserving their offsets, links and identities. Moving an individual member moves only that member. Panning never changes world positions or membership. |
| MAP-10 | Double-clicking empty map space opens the circular New item picker (MAP-16) at the cursor without zooming the map. Outside a neighborhood, the board's right-click menu offers **New item**, **New project** and **Open archive**; inside a neighborhood, it offers only **New item**: New item opens the same circular picker; New project opens the project form directly at the clicked map location. Remove the persistent **+ New project** button. A single empty-space click does not open a form. An item's or project's menu opens at the pointer but never covers that card's title row: it moves just below the row, or above it when there is no room below. Dismiss an ordinary context menu on another right-click, an outside click or Escape; the circular picker uses the layer navigation in MAP-16. Inside an outline the item belongs to that project; outside it is floating. Projects can also be created at a chosen map position. Double-clicking items, controls or expanded content retains their own interaction and must not open the map picker. After type selection, inline creation forms can be dragged by their heading, preserving field values and the original map placement; keep the form within the canvas. |
| MAP-11 | Place the plus/connection handle on the right edge at the vertical center of each collapsed item, including compact and done states: a 16 px pixel button straddling the edge outside the content, shown on hover or keyboard focus, so it never covers status text. The resize grip is a 12 px corner tab with a three-step pixel stair in soft ink, shown on hover, focus and selection. Drag an item's plus/connection handle to another item to connect them, or to empty space to open the same circular picker and create a connected item inline (MAP-16), retaining the source item and drop location. Show validation failures before committing a new item or edge. Pressing Enter or Space on the focused + opens an endpoint-only connection picker with the same automatic relationship policy. No side panel is needed. |
| MAP-12 | A floating item dropped in/near a project shows an attachment preview and joins it on release. Dragging an owned item inside another project's neighborhood shows **Move to NAME** and highlights that destination; releasing transfers only that item. Resolve overlapping areas by nearest center, with a stable ID tie-break. Use neighborhoods from the start of the drag for target selection so a source outline growing with its member or displaced destination items cannot steal the drop. Keep live outline/collision previews. Empty-space drops retain current membership; Item settings still allows explicit detachment. Commit membership and placement atomically, preserving IDs, resources, links, content, session history and running processes. Project/group drags never transfer membership. |
| MAP-13 | Detailed map items do not overlap at maximum zoom. Placement/drag operations resolve collisions while keeping the held item under the original grab point, including the first movement across the drag threshold. Preview displacement during dragging and commit the held and displaced positions atomically on drop, retaining the preview until the operation settles; a conflict/error visibly reverts it. Use 20 world pixels of clearance between detailed item footprints. Project movement preserves member offsets. Apply the same rules to keyboard and agent/MCP moves; reject conflicting fixed positions in a multi-item request. Reserve sufficient detailed footprints so zooming itself does not rearrange the map. Expanded focus content is a camera/view projection, not a giant persisted layout rectangle. For older overlapping layouts, provide an explicit Settings → Map → **Clear overlaps** action using the same shared placement rules; it runs immediately after an inline confirmation. Preserve already-clear items, metadata, links and archived positions; do not rearrange saved layouts automatically on startup or zoom. Tidy (MAP-35) keeps the same clearance, and both are undoable (MAP-34). |
| MAP-14 | Creating any item or project reserves its full detailed footprint and places it in the nearest free space to the requested location. Existing items keep their positions. This rule applies to UI, MCP and provider-created items, including several creations in one transaction. **Agent placement.** An agent that creates an item or project does not have to choose coordinates: `position` is optional for agents. Without one the item lands in context, beside an anchor: the first node it links to that is on the map, otherwise the agent's own node; with neither, among the members of the project it names, at the nearest free spot to their centre (an empty project's own spot). Beside means the right-hand column starting on the anchor's row, filled downward, then the row below the anchor, then the nearest free spot, so several items created together form a tidy column and nothing else moves. An item with no `projectId` joins its anchor's project; a named project wins, and an anchor outside it does not count. A new project lands clear of every other project's neighborhood, beside the agent's project. A position an agent does give is kept only within reach of that context (one neighborhood padding from the destination project's members, or from the anchor of a floating item); a farther one is placed as if none was given. An anchor or project that is archived or in Undermap never counts, so the item stays on the visible map. With no context at all a position is still required and is used as given. Positions from people, the desktop app and providers are never replaced. **One node per project for an agent.** When an agent's `item.add` or `item.create` names a resource that already has a node on the map (not archived, not in Undermap) in the project the new item would join, or floating when it would float, no second node is created: the command succeeds against that node, its `links` are saved on that node, later commands of the same batch that name the requested id act on that node, and the result's `alreadyOnMap` names it (`requestedId`, `nodeId`). The same resource in another project still gets its own alias, and people, the desktop app and providers create aliases exactly as before. |
| MAP-15 | Show a grab cursor over the empty board, changing to grabbing during a pan. Show a pointing-hand cursor over item/project bubbles to indicate they open on click; switch to grabbing during an actual item drag. Use the normal arrow elsewhere. Keep native text-entry, terminal, resize and control cursors within expanded content. Cursor changes must not change the existing click-versus-drag behavior. |
| MAP-16 | The New item type picker is a circle of individual pixel bubbles around the opening cursor position, each with a readable label and type icon. Bubbles read as raised UI above the map (opaque raised fill, top-left bevel, 2 px hard shadow) so map cards never show through them; the interaction layer itself stays transparent. While the ring is open, a transparent interaction layer shields all map items and connections, including gaps between choices: no background hover preview, highlight, tooltip or connector control. Clicking outside dismisses without activating the item underneath; map interaction resumes afterward. Keep the ring compact around an empty amber pixel bubble with a dashed edge at its center, visually distinct as an unfinished item; omit explanatory copy and the close X. Hovering a type or navigating to it with the keyboard transitions the center into a small preview using that type's icon, color, compact label and relative size. Initial focus alone keeps the blank draft. Leaving the choice returns the center to its unfinished appearance; All and pagination remain navigation rather than item previews. Previewing does not select, fetch, launch or create anything. Keep the center fixed as its local size/color/content transitions quickly; reduced motion settles immediately. Selecting grows this currently visible seed into the form. On opening, animate that center from zero size, then grow and spread the choices outward from the same center into their final ring positions with a quick, lightly staggered ease-out. Use scale/translation/opacity without bounce, camera movement or layout changes. Layer changes spread the new choices from the existing center. Reduced motion shows the final layout immediately; opening animations must not prevent dismissal or keyboard selection. Inside a project, omit Project from both layers without changing saved shortcut preferences. Its first layer contains the quick choices configured in Settings (SETTINGS-04), plus **All** only while non-project item types remain outside those choices. Project alone does not keep All visible; the board menu still provides New project. Selecting All replaces the quick-choice bubbles with another circular layer containing all remaining available item types; do not repeat the quick choices or show both layers at once. A right-click in that layer returns to the quick-choice layer. Another right-click closes the picker; a right-click from the initial layer closes it immediately. Consume these right-clicks without opening another context menu. Escape provides the same back/close sequence, and choices are keyboard accessible. Selecting a type grows the center bubble into its inline creation form, centered at that visual seed and clamped inside the canvas. Keep the original requested world position, project/connection context and collision-safe placement. The form has no close X; Back/right-click/Escape returns to choices, followed by another right-click/Escape to close. Editing existing items retains its normal close control. Merely opening, changing layers or dismissing the picker creates nothing. Keep the bubbles reachable near canvas edges without changing the requested world position; show an explicit empty state if All has no remaining choices. |

**RAIL-HOLD — Holding a rail tool open.** Right-clicking a rail tool's slot (Needs me,
To-dos, GitHub inbox, Reminders, every `RailPanel`) holds it open: Escape, a map click,
opening an item, travelling to Undermap or a click on its own slot leave it open. Another
tool still opens over it (by hover or click) and hands it back when it closes. The held
slot carries an accent inset frame and a small lock in its top-left corner, its tooltip
ends “Held open · Right-click to release” (otherwise “Right-click to hold open”) and its
accessible description is “Held open”. Right-clicking the held slot again releases and
closes it; right-clicking another slot moves the hold there. The hold lives for the
window session and is not saved.

**MAP-BADGES — Note badges.** A note of one or two plain words, at most 12 characters
(one line; no list, heading, checkbox, code or emphasis), that is connected to an item is
shown as a **badge** on that item instead of as paper. A note connected to several items
is a badge on each; projects and other notes are never labelled. The note and its links
are not drawn on the map (the connection is the attachment), it is no plot member, and a
badge note connected to nothing stays paper. A note shown as a badge takes no space on the
map: a moved item neither stops at it nor pushes it aside, and it keeps its stored place
for when it is paper again. `data.display` overrides the rule per note
(the note's menu, **Show as ▸ Note / Badge**, the shown one checked; not in its form):
`"badge"` makes any one line of up to 24 characters a badge, `"note"` keeps it paper,
`"auto"` or none applies the rule. A badge is drawn in its note's paper (mint when the
note has none); the menu's **Colour** row of paper swatches changes it, on the badge and
on the paper alike. Any item field can be offered this way: a field's `menu` makes it a
submenu or a swatch row in the item's menu, and `form: false` leaves it out of the form.
On the card a badge is a mono tab straddling the top edge, right of
centre, counter-scaled to stay at least 11 px on screen; up to three side by side, more
as “+N” (titled with the rest). In the overview tier it is a small paper pip, its words
in its tooltip. Click opens the note's edit form; right-click opens the note's menu. The
card's accessible name gains “, badges S2, v1.4”; each tab is a button named “Badge
<words> on <item>”. Needs me rows and dashboard rows show the item's badges as chips
after its name. A badge never raises attention or changes counts. MCP `workspace_read`
returns `badges: [{ noteId, text, paper, itemIds }]`, and the agent guide (since v2026-10-22.2)
tells agents to label items this way and to reuse one note for several items. Not built
yet: a free chip for an unconnected badge note, highlighting every card with the same
words on click, and a setting to turn badges off.

**MAP-30 — Snap to grid.** An optional invisible 48 px grid that item centres land on
when a position is decided, so connections run straight or at even angles; off by
default. The rule and its settings switch are SETTINGS-SNAP-GRID.

**MAP-31 — Right click opens the radial menu.** An optional way to skip the ground's
context menu; off by default. The rule and its settings switch are
SETTINGS-GROUND-RING.

**AGENT-COFFEE-01 — A coffee for a working agent.** While Ctrl and Alt are both held, without
Cmd (Meta) and without Shift, the pointer over the map area is a steaming cup. AltGr is not the
gesture (on Windows and Linux it reports Ctrl and Alt; `getModifierState('AltGraph')` says so).
The cup goes away when either key is released, when the window loses focus, and while an item
view is open or a dialog, a menu or a text field (a terminal included) has the focus. It needs no
setting: nothing shows unless both keys are held.

- **The pour.** With the cup held, a click on an agent's card pours it. On macOS a Ctrl+click
  arrives as a context menu event rather than a click: with the gesture held that event is the
  pour too, and no menu opens (no item menu, ground menu or radial menu, MAP-31), nor do rail
  sheets close. On other systems a right click with the cup held opens no menu and pours nothing.
  Only a still click pours: the press began with the cup held and was released within 4 px of
  where it began, so the end of a drag pours nothing. While the cup is held a click on any card
  never opens, selects, flies to or renames it, and a press starts no drag or selection.
- **The pointer.** Three 12×12 pixel glyphs (`coffee-steaming`, `coffee-tipped`, `coffee-empty`),
  drawn as a cursor image at 2 px a pixel inside a 1 px outline so it reads on light and dark
  ground, with its hotspot at the cup's lip: the steaming cup while held; the tipped cup for
  300 ms when a coffee was served; then the same cup empty, without steam or coffee, until the
  next one may go 5 seconds later, when it steams again. While the cup is empty a click pours
  nothing. The cursor is built in code from the token values of `--act-working-sheep` (the cup),
  `--act-working-coffee` (the coffee) and `--act-paper-ink` (the outline), read for the current
  theme.
- **Who gets coffee.** A Claude agent item (local or on a remote box) on the map that is working
  on a turn: its session's last turn signal is working, or, on a supervisor that records no turns,
  the item says it works. A turn that ended with background work still running is not working
  here: the agent sits at its prompt. A goal does not change this. Escape is not known to
  interrupt a Codex turn the way it does Claude's, so Codex is not served: “A coffee does not
  reach Codex yet.”
  Not served, each with a notice through the app's ordinary notice (never amber): an agent that is
  not working, or whose session is starting or has ended, “Claude is not working; it needs no
  coffee.”; an agent asking the person something or waiting for a permission (its last turn signal
  is a question, or the item needs input), since Escape would answer its question, “Claude is
  asking you something; answer it first.”; an agent the person typed to less than 10 seconds ago
  and after its turn began (the prompt that started the turn does not count), since what stands in
  its input would be sent with the coffee, “You typed to Claude a moment ago;
  send or clear that first.”; an agent whose box is not connected, “Claude cannot be reached: its
  box is not connected.”; an agent whose session does not take the Escape, “Claude cannot be
  reached; it got no coffee.”, and its card shows no coffee. Served nothing, without a word, and the cup stays full:
  anything in the Undermap or the archive, a muted project's members, and every item that is not
  an agent. One coffee per agent every 5 seconds; a second inside that is ignored (the empty cup
  says why).
- **What it does.** One operation, `agent.hurry`, for the person's window only: human-only for
  agents and refused to MCP, to callers other than the window and to a box's agents
  (BOX-MCP-04). It takes the node id and where across the card the coffee was poured. It sends
  Escape to the agent's session through the session input the queued messages use (QUEUE-09),
  writes the coffee as the item's moment (AGENT-07e) once the Escape was taken, waits until the
  agent is back at its prompt as the queue's sender reads it (its turn ended, ready or failed), at
  most 3 seconds, and then types the prompt and Enter as a queued message is typed, exactly: “This
  is taking too long. Please speed this up.” If the agent does not say it is ready in time, the
  prompt is still typed once. An agent that is seen asking something, starting or stopped after
  its Escape is typed nothing: Enter would answer its question or go nowhere. The agent's queued messages are left alone: an armed one still goes at the next turn end.
- **The menu entry.** The item menu of a Claude agent on the map offers **Make it go faster**
  among the agent's own actions, after Open and Connect to… and before Settings, with the cup's
  glyph; it is listed under Settings → Items for agent sessions and can be moved or hidden there
  (MAP-27). While the agent is not working, is asking something or had a coffee less than 5
  seconds ago, the entry is shown disabled with the reason as its tooltip (“Claude had a coffee a
  moment ago.” for the last). Choosing it pours at the place along the card where the menu was
  opened and does the same as the gesture; when the agent's session says otherwise than its item
  did, the refusal's notice is shown. Codex agents have no such entry. The radial menu
  (MAP-31) lists the ground's entries only, so it gains nothing.
- **On the card.** The coffee is one more moment of the Working mark (`moment: coffee` with
  `along`, 0 at the card's left edge and 1 at its right). At the pour's place a stain of
  `--act-working-coffee` with a `--act-working-coffee-edge` rim appears on the card, grows for
  half a second, then shrinks and sinks over 0.9 s into the bottom edge with a few drips; from a
  second after the pour the grass below it is tinted coffee, the tint running outward both ways
  along the edge at 60 px a second, a 28 px band with its lighter edge in front that fades behind
  itself. When the tint reaches the item's own animal, that animal runs its paddock at three times
  its pace, its leg and facing in step, with two small speed marks behind it, until the agent's
  turn ends or 20 seconds after the pour, whichever comes first. Helpers' animals keep their pace.
  The stain is drawn over the card without changing its layout, hit area or text. A card with no
  room for an animal (the glint variant) or a far-zoom icon gets no stain and no run, nor does a
  card whose own animal shows a pose rather than grazing. In the Undermap, with reduced motion and
  under a mute cover nothing is drawn. While its run may last (20 seconds) the coffee is not
  replaced by another moment.
- **Where it is listed.** The Controls card lists “Give a working agent a coffee · Ctrl+Alt+click”
  under Map.

**MAP-32 — Off-screen attention.** An optional reminder, off by default; its settings switch
is SETTINGS-OFFSCREEN-ATTENTION. Each item that counts in Needs me (STATE-02) with no part
inside the view raises a solid circle 18 px across on the edge of the view, in the frame's amber
for its tier. It stands where the straight line from the centre of the view to the item crosses
the edge, so it says which way the item lies and slides along the edge as the board moves. The
tool rail moves the left edge in to its right side; other chrome (the zoom bar, the corner panel,
an open sheet, a notice) pushes a circle along the edge, round a corner if need be, to the nearest
clear place, and with none clear it keeps the crossing. There can be one circle per direction:
items whose circles would stand within 56 px of each other share one, at the spot of the item
nearest the centre of the view, in the highest tier among them, with their number inside (9+ above
nine). A resource counts once, and not at all with a card in view. A click centres the nearest item
of that circle at the current zoom; it does not open the item or mark it seen. Items in muted
projects (MAP-25) raise none, Finished raises one only when counted, and none show while an item
is open or below (MAP-18), where Needs me pauses.

**MAP-33 — Cracks on quiet sessions.** An optional age cue, off by default; its settings switch
is SETTINGS-SESSION-CRACKS. An agent session card shows small cracks in from its edges once the
session has been quiet for a week, counted from the later of its last activity (`activityAt`)
and its last turn end (`turnEndedAt`). One crack starts at the top edge at one week, two more
at the left and bottom edges at two weeks, and three more at four weeks; each level keeps the
cracks before it. Each crack is a short zigzag of fixed layout pixels that starts on the edge
and reaches at most 16 px in, in faint ink under the card's text and edge line, so it never
hides text and looks the same on small and large cards. The card's tooltip and accessible name
say “Quiet for N weeks”, so the age never rests on the drawing alone. A working session, a
session with no dated activity, an open item and a far-zoom icon show none, and other item
types never crack. Nothing cracks in the Undermap (MAP-18): everything there is old, so a
session sent below loses its cracks, and gets them back when it returns to the map. The cue is
decoration only: it never raises attention, changes counts or moves the card. The cracks go
when the session works again.

**MAP-33 — Find an item.** ⌘F (Ctrl+F off macOS, where ⌘F, the Super key, works too) on the map (not in a focused terminal, which keeps its
own find) opens a find bar at the bottom centre in the Undermap find field's shape,
focused, in the map's colours for the current light or dark theme. Before anything is
typed it lists, under "Recently opened", the items on the map the person opened last,
newest first, from the twenty the map view keeps (`view.recentItems`). Typing lists the items on the map, not projects and nothing below, archived or
hidden, whose title and project title hold every word, titles that start with the query
first, eight at a time with a count of the rest; each row shows the title and its
project. Arrows and Enter or a click pick one: the bar closes, the map slides to the item
at the current zoom and only then opens it, and Escape then closes the view as usual. Escape or leaving the field
closes the bar without opening anything. On the Undermap the same key focuses its own find field.

**MAP-34 — Command menu.** ⌘K (a workspace shortcut, ignored in text fields and terminals) opens
the command menu: a panel at the top centre over a faint scrim, with one focused field. Before
anything is typed it lists, under "Recently opened", up to five items from `view.recentItems`
still on the map, then every command. Typing lists, in this order and each under its heading, the
items on the map that hold every word (as MAP-33 finds them), the projects on the map whose title
holds every word, and the commands whose name holds every word. Commands are the creations a
person starts most (**New item…** opens the item picker and **New project…** the project form, each where
the menu panel stood: the form's top centre at the panel's, the ring centred just below the panel's top; the new
item lands on the map under that point) and the map and app actions of the shortcut registry, each with its
key: Needs me, to-dos, reminders, GitHub inbox, Actions while shown, Undermap and back, map
overview, find on map, zoom, Settings and Controls. Rail panels are named **Toggle …**, as their key closes a
panel held open. On the Undermap the creations are not listed. Keys that only work inside an open view, the held map keys (MAP-WASD, MAP-ZOOM-KEYS) and
the menu itself are not commands. Arrows move through every row across headings, Enter or a
click picks one, and the menu closes before the pick runs: an item flies there and opens as in
MAP-33, a project flies there and selects it, a command runs as its key would. A command that cannot run in the current state (its key is declined) reopens
the menu with the query and the line "“<command>” can’t run here." Going back from the first layer of a form the menu opened (Escape or a right-click on
**New project…**'s form or **New item…**'s picker) closes it and reopens the menu with the query kept;
a created item or project closes both. Escape, ⌘K again
or a click outside closes the menu without running anything, and Enter or Escape that ends an IME composition
stays with the IME; with nothing matching it says so
and Enter does nothing. ⌘F stays find only (MAP-33).

**MAP-19 — Independent expanded-view movement.** Drag anywhere on the expanded item's menu bar (including status, directory, provider/model text and empty space; excluding buttons and other interactive controls)
to move its open view in screen space, without moving or resizing the map bubble,
rewriting graph/camera state, rearranging neighbors or changing its connections.
The original bubble remains rendered at its saved position and size, with a subtle
open-item highlight. Connections continue terminating at that bubble. The open
surface still grows from that bubble on entry and shrinks from its current screen
position back to the bubble on close; reduced motion settles immediately. Double-clicking the menu
bar where it drags fills the map with the view, right of the rail and within the margins;
double-clicking it again puts the view back at the size and place it had. A filled view
is an ordinary size and place: it is kept across reloads, and dragging or resizing it
makes it an unfilled view again.

Respect a small movement threshold; controls, links, native terminal input and
text selection keep their normal interactions. The heading also supports arrow
keys (10 pixels; Shift for 40). Escape during a drag, pointer cancellation, lost
capture and window blur restore its previous screen position without closing the
view. Keep the surface inside the window and reclamp after window/view-size
changes. **Remember each item's view position and size across reloads and restarts**: they are saved with this machine's view state per item, not as map
coordinates or workspace commands, cover both map layers, and are forgotten when the
item is deleted or its view size is reset. Switching linked items,
closing and reopening retains the existing terminal mount/session. To-dos and notes remain
inline. This replaces the older
behavior where dragging an expanded heading dropped the item back onto the map.

**MAP-20 — Independent expanded-view resizing.** Each expanded surface has a
bottom-right pixel grip. Drag it to change that individual view's width/height in
screen pixels, anchoring its top-left. Its map bubble, connections, neighborhood,
camera and Settings defaults are unchanged. Keep the resized surface inside the
canvas with a 12-pixel margin; card-mode plugin views retain their smaller policy (at most
75% of canvas width/height). Minimum dimensions are 480 × 280 for focus views and
320 × 240 for cards, reduced only if the canvas cannot fit them. Existing saved
type defaults remain compatible. Refit native terminals during resizing without
restarting processes, remounting terminal views or losing content/input.
At narrow widths, place native session controls on a second header row rather
than overlapping the title or close button; keep terminal content fitted below.

Arrow keys on the grip resize by 10 pixels (Shift: 40); Home or double-clicking
the grip restores the type's current default size. Escape during resizing, pointer
cancellation, lost capture and window blur restore the previous view geometry.
Remember each item's override when switching/closing/reopening and across reloads and
restarts (saved with this machine's view state),
independently of other items of the same type. Window resizing reclamps without
discarding the preferred size. Opening/closing retains the zoom effect from/to
the original map bubble. Inline and browser-only items still do not mount a view.

**MAP-18 — Short context menus and radial skills.** Item menus lead with
**Open** (focused when the menu opens; opens the item view) and **Connect to…**
(the keyboard connection editor), separated from the rest. The remaining actions
form separated groups: provider actions (each marked with an amber remote glyph;
an irreversible one such as Merge ends in “…” for its confirm step), then Open on
the provider, Copy URL (MAP-27) and a **Settings ▸** submenu, then map housekeeping (to-do, auto-name, Mark
done, Undermap). A submenu opens on hover beside the menu, on whichever side has room. While
the pointer moves from its row toward the open submenu, the rows it crosses on the way do not
take over; a crossed row opens its own submenu (or closes this one) only if the pointer stops on
it for 300 ms or turns away from the submenu. **Settings ▸** holds **Item settings…** (Edit note… for
notes and other types with a generated title, as before) and **Use size as default**:
the latter makes this item's map size the default for its type — the type's default
tier (SETTINGS-07 map sizes) becomes this item's tier, and when the item was resized by
hand, that tier's saved width and height become this item's dimensions — so the next
item of the type arrives at this size. Existing items keep their sizes. It is disabled
with the reason when the item already has the type's default size and no custom
dimensions. The submenu is one entry for MAP-27 ordering and hiding (hiding it hides
both; the capability stays in Settings → Items). This is the default; a person can rearrange an item type's entries and
separators and hide entries (MAP-27). Top-level rows lead with a 16 px glyph, menus are at least 200 px
wide so labels stay on one line, and a menu near an edge flips to the other side
of the pointer rather than sliding back over the clicked card. Shortcut hints are
shown only for actions that have a workspace key (none today). They then contain
Item settings (Edit note for notes), Mark done/Reopen and Archive. Project title
right-click and ellipsis show the same three: Project settings, Mark done/Reopen
and Archive project. Delete appears only in the archive, which uses the settings
list system: archived projects lead as rows with **Restore project** (their items
collapse to “N items return with the project”), archived items are grouped by
project with **Restore** (an item whose project is still archived explains
“Restore <project> first”), and Delete sits in each row's ⋯ menu behind an inline
confirm with Keep focused. Lines offer only Remove
connection. Separate lifecycle actions visually; omit Cancel and all duplicated
creation and workspace actions. Pull requests additionally offer **Trigger review →
Claude, Codex, /review**, reusing PR-02/PR-03. Hovering/entering the submenu does
not start anything. Explicitly choosing a provider starts a review using its
default model; model selection remains in the PR view. The `/review` choice posts
the workflow trigger, with that effect identified in its tooltip. Keep the source
PR frozen while preparing; show progress/errors and an Open action for the linked
review without stealing focus. Submenus open inward at window edges and support
Right/Left and Escape to enter/leave. Pointer and Shift+F10 menus share the
same actions and support arrow/Home/End navigation. Retain outside-click,
right-click-again and Escape dismissal, and the expanded-item/picker back gestures.

Run skill belongs only in the New item radial view inside a project, including
plus-to-create. When the native runtime can create agents, keep Run skill in the
first ring without rewriting saved shortcut preferences. Reserve its slot within
the seven-choice limit (plus All), placing displaced configurable choices in All.
The action opens the native skill picker at that placement with the project
context; Back/right-click/Escape returns to the radial ring before dismissing it.
A plus-origin skill run creates its agent and automatic connection atomically,
using the same retry identity and cardinality rules as other connected creation.
No skill executes merely by opening or previewing the action.

Item settings hold local name/content and project membership, applied atomically
on Save. Provider-owned titles are read-only; provider identifiers remain hidden.
Refresh stays in provider detail toolbars; browser-only URL items expose Refresh
title in their settings. Project settings have name, summary and working directory.
Settings → Map provides Open archive and workspace-wide Clear overlaps without
losing an unsaved settings draft. The to-do overlay owns an accessible item/project
attachment control alongside existing drag-and-drop; remove Attach to to-do from
object menus. Keep the overlay compact and its attachment selector hidden until
requested. Lifecycle operations remain independent of native session lifetime.

**MAP-18 — Undermap.** The layer below the map is called **Undermap** (a name, always capitalized). Item and
project menus on the map offer **Send to Undermap** (Send project/selection to
Undermap) instead of Archive. A note shown as a badge goes below with the items it badges once none of
them stays on the map. The Undermap is a second map: the same camera, pan and
zoom, reached through the portal, **4** / **U**, with the sink and rise. It has two
layouts (Settings → Map → Undermap layout); **Mirror** is the default.

*Mirror.* Every project with something below has an area in its own place: centred
under the project's items on the map and starting at their top edge, drawn as the
project's field in the Undermap tint with the project's plate above it. An item sent
below lies under its own project, and because travelling keeps the camera you arrive
under where you were. Positions below are **computed, not stored**: `mirrorLayout`
(`src/graph/undermap.ts`) is a pure function of the nodes, the card footprints and
the opened months. When a project moves on the map its area follows. Nothing below
can be dragged, nudged with the arrow keys or resized; a click, the context menu,
Bring back and Archive work as before, and a drag that starts on a card pans the
layer. Inside an area the items are grouped by the **month** they were sent
(`belowAt`, or the project's when the whole project went; the system's time zone),
newest month on top. Each month has a divider line across the area with its name,
its count and the first and last day something was sent (“SEPTEMBER · 42 18 Sep –
29 Sep”; a month outside the current year carries its year). Under the line the
month's items are ordinary cards packed into columns, newest first. An area is
seven columns wide (260 px each; a wider card spans columns) and gives up columns,
down to four, when a neighbouring project's area is close. It never moves an area
that holds its place; an area lower down yields downward when the one above it
needs the room. An area shows its budget of columns × 4 cards, newest first
(28 at seven columns). Months are open while the budget lasts; the month it runs
out in shows its newest cards and ends in “+N more ▸”, which opens the rest of that
month (“Show the newest N ▾” closes it); every older month is its line alone with
its count and a disclosure (“JUNE · 37 ▸”). Clicking a closed line, or Enter on it,
shows that month's cards in place and the area grows downward; a second click or
Escape closes it. One month per area can be opened this way at a time, and opening
one never changes what the others show. Opened months are view state and are
not saved. Items of no project, or whose project was deleted, share one **Loose**
area with the same lines, at the map's left edge below its bounds; its plate has no
project menu. A whole project sent below keeps its plate in its place and its
members are packed by the same rule, dated by the project. Only cards near the
window are mounted, and a closed month mounts nothing. Below the dashboard zoom
(MAP-23) an area is one plate, “Project · N below”, with its six newest months and
their counts; the Atlas draws the computed boxes and counts everything below. The
Undermap bar reads “Undermap · N items”, a find field, Archive and ↑ Back to map.
Typing there (or **/** while below) lists the items whose title, project or month
contain every word, newest first, eight at a time with the total; Enter or a click
flies to the item, opens its month when it is closed and marks the card for four
seconds; Escape leaves the field. A reveal from elsewhere (Needs me history, the
GitHub inbox, a notification) opens the month the same way. The search covers the
Undermap only.

*Classic* keeps the earlier layout: items arrive beside their
project's items already
below, never on top of them and never rearranging anything there: an item, a
selection or a whole project moves as one block that keeps its layout, to the first
clear spot right of, below, left of or above that project's items below (stepping
outward), clear of every item below and of other projects' neighborhoods. When
nothing of the project is below yet, the block keeps its position if that spot is
clear; items below can be dragged, and projects below show dashboards (MAP-23).

Both layouts share the data, so switching either way loses nothing and needs no
migration: sending below still writes the classic position and the saved
`mapPosition` in both, and Mirror only stops reading the positions stored below.
The UI and MCP share the send, and a selection is one revision. Items
below keep their
state, links and project membership and pause provider polling, AI titles
and Needs me, and leave the to-do list until they return (checklist to-dos that merely
link to them stay), but are not archived. Sending a terminal or agent below (directly or
with its project) stops its session and keeps its history; it is not resumed after
restart, and returning it to the map does not relaunch it — resume or restart it explicitly. A portal button
under the to-do button (with a count) travels to the layer below and back with the
same camera. In Undermap, items appear full size in neighborhoods drawn in a very dark
version of each project's color, with the date they were sent; they are cold (no polling, no Needs me; a
working mark stands still); nothing can be created there. Zooming out past the minimum
rises to the map at the previous zoom; **↑ Back to map** does the same. The item
menu below offers **Bring back to map** (the nearest free spot to its map position
from before it was sent below, in its project, never moving other items; a project
brings back the members that went below with it to their map positions), settings and **Archive**. An item cannot
return while its project is below, archived, or deleted (deleting a project marks
its items below as unable to return). **Archive** keeps the previous behavior;
restoring from the archive returns an item below if it was archived from there.
Adding an item by URL that its project holds only below brings that item back to the map the
same way (Bring back to map) instead of leaving it below or adding a second one; a copy
already on the map in that project is reused first.
The archive list groups entries by project. Sending or returning an item plays a
~900 ms portal sink/rise with particles. Travelling between layers is brief (default
260 ms); Settings → Map (advanced) sets that travel duration or turns all of these
animations off, and reduced motion always disables them. The portal button is a
pixel portal in an obsidian frame, centered and still until hovered or focused:
purple toward Undermap, green back toward the map.

**MAP-21 — Tool rail and GitHub inbox.** The rail is the one origin of every
workspace menu: a vertical, Minecraft-style hotbar at the left edge whose
fixed slots are, top to bottom, **Needs me**, To-dos, Reminders (MAP-REMINDERS), the
GitHub inbox, Undermap and, below a divider, **Actions** (STANDUP-01) and **Settings**. In season, with the Advent
calendar on, one seasonal slot follows Settings as the last (ADVENT-C1); otherwise there is none and no gap. Tab walks them in that order; each names itself with its
key in a pixel tooltip on its right, shown at once on hover or focus and gone while
that tool's sheet or dialog is open, so it is readable before hover opens the sheet. Nothing actionable sits top right any more: that
corner holds only the connection status, which is empty while connected (STATE-02).
The to-do icon is static. The Needs me slot shows the shape of the highest tier present
(STATE-02): the diamond on an amber fill with a bright edge while something is Asking
me, the triangle on the amber fill for My turn, a dim dot on a plain slot with a dim amber
edge when only Finished work remains, and the pixel “!” on a plain slot at zero, so the
origin never moves. Its count badge is the Needs me number (Asking me + My turn); its
accessible name is `Needs me: N`, or `Needs me` when that number is zero, and its title
spells out the tiers (“Needs me · 2 asking · 3 my turn · 1 finished”). The GitHub inbox
and to-do badges are neutral (the to-do badge counts tickets waiting in From Linear, TODO-12; its
accessible name adds `: N in the inbox`, and an empty inbox shows no badge): only Needs me is amber. Settings is a pixel gear that opens the Settings dialog (not a
sheet) and shows its slot open while the dialog is up.
Rail tools (Needs me, To-dos, GitHub inbox) share one panel: its sheet opens right of
the rail, level with the rail's top, never covering the rail; every sheet has the same
header, colors and a resize grip (drag, arrow keys, Home resets), and each remembers its
size across reloads. **Every sheet carries the same close button, a pixel X at the top
right of its header**, and every tool opens, pins and closes alike: closing
by the X, Escape, the slot, its key or a right click also unpins, so no tool stays
pinned while hidden, and none comes back open or pinned after a reload. The to-do list
no longer has a collapse chevron or a remembered pin; T pins and closes it as its slot does. Sheets are not dragged. Only one sheet shows at a time: clicking a
tool (or its key) pins it open and unpins any other; hovering another tool peeks over a
pinned one, which returns when the pointer leaves; going to Undermap closes every sheet.
Keeping Needs me open moves focus to its first row; a peek leaves focus alone. Escape
closes it and returns focus to its slot, without also stepping the map back. Every slot
shows "open" the same way (a highlighted slot frame), including Undermap while you are
in it. The rail stays in place and usable while an item is open, so Needs me is always
one click away — unless the open item view reaches the rail column or the trail row: then
the rail with its slot buttons (an open sheet stays) and the map trail slide off their
edges together, Dock-style (160 ms; no motion under reduced motion), and return the moment
the view closes or no longer reaches them. Their keys keep working while they are away. The GitHub
inbox mirrors github.com/pulls/inbox: open PRs where your review is requested, you
are assigned, you are the author or you are mentioned, merged per PR with reason
chips, per connected account. The service refreshes it once a minute (honoring rate
limits, keeping the last list on errors) through four fixed read-only searches.
Hovering the slot opens the panel; clicking keeps it open until clicked again or
Escape. **A right click on the map closes every rail sheet, Needs me included**, pinned
or peeking. When it closes a kept (pinned) sheet that is all it does; the next right
click opens the map's own menu (board, project, item or connection). A sheet that only
peeks from a hover does not hold the menu back. **A right click on a sheet itself closes that sheet**: anywhere on it that takes no right click of its own, so a to-do row still
opens its row menu and a text field keeps its own. One inside Settings, an editor or a
menu closes nothing. A right click that is a back gesture
(leaving an open item, the New item picker) only goes back. A left click on the map
closes none of them. The tabs are **Inbox** (the default), Needs review, Assigned,
Yours and Mentioned, each with its count. Inbox lists other people's PRs not
marked Seen, newest update first (a PR you authored shows only under Yours, without
Seen or Back to inbox, whatever other reasons it has); a PR new to the list lands there by itself. Each
Inbox row offers **Seen**, which takes it out of Inbox while it stays in its reason
tabs, drawn quieter and offering **Back to inbox**. A seen PR returns to Inbox when
it has new activity after it was seen: a newer GitHub update time or a reason it
did not have then (a new review request, assignment or mention). Seen is saved in
the workspace per PR across accounts with the update time and reasons it had then,
survives restarts, and is forgotten once the PR leaves every account's list. An
empty Inbox reads "Nothing new". The slot badge counts what the Inbox tab shows
(every unseen PR of someone else, so seeing a row lowers it and your own never count); the slot's name reads
`GitHub inbox: N new`, adding `, M reviews requested` for the unseen review requests. "Show
on map" adds the PR to the one project already holding PRs from that repository
(otherwise floating at the map center) and reveals it; PRs already on the map show
"Open on map" (or "Open in Undermap"). **Hide** removes a PR from the inbox for good
(per PR, across accounts) from any tab. The last inbox list is saved per account, so it shows at
once after reloads and restarts while the next refresh runs. Its states live in
the body: three skeleton rows while the first list loads; without a GitHub
account, a call to action whose **Open Connections** button opens Settings on
Connections; a failed read as an alert ("Couldn't refresh · …") with **Retry**
above the last list. Refresh is an icon button whose tooltip says when the list
was last updated.

**First run — guided first session.** The empty workspace keeps the existing
Create your first project action. On its first successful workspace load, the app
opens the three-step guide automatically only when no guide preference was saved
and the workspace is pristine (revision zero, no nodes or resources, and nothing
in Undermap). It remembers this initial decision, including choosing not to open
for an existing workspace; deleting or archiving existing work never reopens it.
A dismissal of the older checklist is respected too. Hide or completion persists
the closed preference. Once hidden, the empty map shows its gesture instruction
and **Guide me through my first session** to open the guide again. This first-use
welcome is the deliberate exception to the quiet-by-default rule.
**Settings → General → Get started → Open first session guide** reopens it on an
existing workspace. Unsaved Settings changes must be saved or discarded first.
The guide remembers its open state, selected project and saved task on this machine;
Hide or Escape closes it without removing work. It is hidden while an item, creation
form, Settings or Undermap is open, and returns when that surface closes.

1. Choose a visible project (or create one with the normal project form), then
   choose its local working folder using Project settings. No repository is cloned.
2. Write a first task and explicitly save it as an ordinary local note in that
   project. GitHub and Linear connections are optional. Adding this note does not
   dismiss the guide. An archived or removed task does not count as saved.
3. Check installed Claude and Codex CLIs using the native launch-path discovery;
   Check again retries discovery. This check starts no CLI or model and makes no
   claim about authentication or version compatibility. Missing tools get setup
   guidance; discovery failure is retryable. Review and start session requires a
   saved task and a detected selected CLI, and opens the existing agent creation
   form with provider, project folder and the task's context connection preselected.
   Only its normal Start action launches a process. Existing launch errors and
   retry handling apply. The guide does not submit an implementation prompt.

A visible agent in the chosen project with an incoming context link from the saved
task completes the guide. **Open my first session** opens that item and closes the
guide, explaining that Needs me reports when it needs attention. Progress comes
from saved map state; an unrelated agent never completes this task. The guide
creates no provider connections, imports or remote writes.

**MAP-REMINDERS — Reminders.**
A rail tool for daily reminders at set times per weekday, for breaks and routines:
not an item type, not on the map, never a Needs me reason, not visible to agents.
**Slot.** `reminders` sits **after To-dos**: Needs me ¹, To-dos ², Reminders ³, GitHub
inbox ⁴, Undermap ⁵, divider, Settings (keys of inbox and Undermap shift by one).
The glyph is an 8-bit bell. The slot is plain when nothing is due or snoozed; **due**
shows a mint dot and pulses once when a reminder comes due (reduced motion: dot
only); **snoozed** shows a dim dot. The badge counts reminders due now; the accessible
name is `Reminders` or `Reminders: N due`. Amber stays Needs me's.
**Sheet.** Opens right of the rail like To-dos (same panel, peek on hover, pin on
click, remembered size). One row per reminder: name, its schedule in words
("Mon–Fri · 15:00", "Mon Wed · 09:00 · Fri · 16:00", "Daily · 10:30"), and
today's state: *in 2 h 15*, **Due · 15:00** with buttons **Done**, **Snooze 10**,
**30 min**, *Snoozed until 15:20*, *Done 15:11*, *Missed*, *Off*, *Not today*. An edit
button opens the row inline: name, one or more rules, each with weekday chips
(Mon … Sun, plus Weekdays and Daily shortcuts) and a time, "+ another time", an on/off
switch, delete; Save and Cancel. "+ Add a reminder" adds a row with Weekdays · 09:00.
**Model.** Reminders live in their own table, not in settings or workspace state:
`reminders(id, ordinal, label, enabled, rules JSON, created_at)`; a rule is
`{ days: ('mon'|…|'sun')[], time: 'HH:MM' }`; a reminder fires at most once per rule
per calendar day in the machine's local time. A first run starts with no reminders. Seeding, when a build
provides seeds, happens once (a `reminders_seeded` mark), so deleting them sticks. Per-day state `reminder_days(reminder_id, date,
due_at, fired_at, done_at, snoozed_until)` keyed by (reminder, date) makes firing
idempotent across restarts, windows and replays; rows older than 30 days are pruned.
The workspace snapshot carries `reminders: { list, today, revision }` and the
renderer reads it like plots; RPC `reminders.save` (whole list, ordered),
`reminders.change` (one reminder added when none has its id, or switched on or off when it exists, at the newest list, so
an edit saved meanwhile is kept), `reminders.done`, `reminders.snooze` (10 or 30 minutes) change it and broadcast.
**Firing.** The workspace service is the clock: every 30 s it compares local time
with today's rules and fires a reminder whose time has passed and whose day row has
no `fired_at` (a snoozed one fires again at `snoozed_until`). Firing emits a
`reminder-due` service event; main shows a native notification (title = the
reminder's name, body = its time) through the existing desktop notifications under
the **Reminders** preference below, regardless of the Needs me mode, and the renderer
shows the slot state and, while the window is focused, an **in-app notice** beside
the rail, level with the slot: name, time, Done, Snooze 10, 30 min; it stays until
acted on, until the day ends, or until the reminder is marked done from the sheet.
It shows one due reminder at a time (the next follows), is hidden while the window is
in the background or the Reminders sheet is open (whose row offers the same buttons),
and shows again on return while the reminder is still due. Escape closes it without
marking anything; it stays closed for that firing and returns when a snooze ends.
Catch-up: a reminder whose time passed while the service was not running fires on
start if less than **90 minutes** have passed on the same day; otherwise its day row
becomes *Missed*. At the end of the day an untouched due reminder is *Missed*; nothing
nags and nothing carries over. Nothing fires for a reminder disabled at its time.
**Settings.** Settings → Notifications gets one row under Needs me, **Reminders**:
"Notify with sound" (default) · "Notify silently" · "In the app only"
(`notifications.reminders`, additive; older settings read "sound").
**Accessibility.** Rows and controls are focusable in visual order; the notice is
`role="status"`; the sheet's heading is "Reminders".

**MAP-22 — Project column, Atlas and map overview.** The bottom-right corner shows
the **project column** by default; `mapCorner: 'projects' | 'atlas'` (Settings value, default
`projects`, chosen in Settings → Map → Corners as SETTINGS-MAP-CORNER) switches it to the Atlas described below, which behaves as before.
The folded column (44 px wide, pixel panel, growing upward) has one 32 × 32 icon per project on the
Map that is not muted (MAP-25), in the project's colour with its **tag**: the initials of a name of two
or more words (first letters, at most three) or the first three letters of a one-word name, upper case;
tags that clash within the column get a trailing digit, numbered by project id. The icon's top-right
corner carries a badge only when something waits on the person: the shape of its highest such tier
(diamond Asking me, triangle My turn) and that tier's count; working agents and Finished items earn
no badge, so the column stays quiet until something needs the person. A 3 px copper left edge marks a
project with something **new since the column was last unfolded**: a Needs me row (item id and
attention version) that was not there, or a last activity later than it was; unfolding (and anything
shown while unfolded) clears it. The baseline is kept per window in the renderer, never saved; the
first projects a window shows are the first baseline. Quiet projects dim. Projects with Asking me come
first, then My turn, then working, then by last activity; at most 10 icons, then “+N”. Hovering or
focusing an icon shows a tooltip with the project's name, counts and age, its Needs me rows (at most
four, then “+N more”), its written Next line and its meta text (“2 to-dos · 1 working”, or “Nothing
open”); clicking it fits the project (as an Atlas blob click). **M**, the fold control or “+N” unfolds
it into the **Projects** panel (380 px, at most 60 % of the window, scrolls). The panel says each fact
once and spends colour only on what waits on the person. Each project row, top down: a header (a 4 px
bar and the tag in the project's colour, the name as a button that flies there, tier counts, age of its
last activity); its **Needs me rows**, each a tier mark, “title — reason” and the age it has waited,
clicking it centres the item without opening or marking it, and on hover or focus one action, **Seen**
(the same acknowledge as the Needs me sheet); a row still waiting after Seen stays, dimmed, without
Seen. Rows **group by plot only when Needs me rows lie in two or more plots** (MAP-24): a plot header
(swatch in the plot's colour and the name) flies to the plot and selects its items as a dashboard plot
row does; plots in map order (band of their topmost item, then leftmost), plots without rows left out,
then “Loose” for rows in no plot; rows indented under their header. Then the model's two lines while
Summarise projects is on (SETTINGS-AI, AGENT-07) and each exists: **Next** (copper pen, the one
recommendation) and **Status** (dimmed, one sentence on what agents are doing), both titled “Written
by the summary model”; without them nothing stands in: the rows are the facts and no local line
restates them. Last, a dimmed **meta** line with only what a person still acts on besides the rows:
“N to-dos” (open ones; opens the to-do list at the project's first open to-do) and “N working”; zeros,
done to-dos and pipeline totals are never shown. Working agents are never rows. Quiet projects (no
Needs me, nothing working, no activity for 24 h) fold into one “N quiet projects ›” line that expands.
Up and Down move through rows, Enter acts, Esc or M folds. Project rows read as parents (larger, bold), plot
headers in upper case, item rows indented in regular weight with their reason and state smaller and dimmed.
**Order**: dragging a project row (a few pixels, so a click still flies there) or a plot header within its
project moves it, with a line where it lands; Esc cancels and a plot dropped outside its project stays.
Alt+Up and Alt+Down move the focused row one place and announce it. A saved order wins: projects and plots
it lacks go on top in the automatic order, then the saved ones in saved order; quiet projects keep their
fold and their own order inside it, and the folded column's icons follow (active, then quiet). Item rows keep
their automatic order. The panel stays open beside the Needs me
sheet; with Needs me open, Esc closes Needs me first.
The panel's header holds **filters** and a **pin**, and its top-left corner a **resize grip** (drag, or
arrow keys; Home resets; 260 × 160 px at least, bounded by the window). Each project row and plot header
has a fold chevron (“Fold <name>” / “Unfold <name>”). **Needs me** (ticked by default) shows the rows
above; unticked, each project lists every item on the Map in it (no archived, Undermap or hidden-plot
items; muted projects stay absent), grouped by plot in map order with a header per plot, then “Loose”;
in each group items waiting on the person first, then by title; a row shows the item's icon, title and
state (Asking me, My turn, Working). Type chips, all on by default, hide items and Needs me rows of their
kind: **Agents** (agent and terminal sessions), **PRs** (pull requests, code reviews, review runs),
**Rollouts**, **Tickets** (Linear tickets, GitHub issues), **Notes** (notes, to-dos), **Other**. The panel stays open while an
item is open, and M toggles it then too; an item row opens its item (closing the open one), a project or
plot row closes the open item and flies there. **Pinned** (“Keep the projects panel open”), it also stays
open with Needs me, To-dos, Reminders, the GitHub inbox or the Controls card, moving left of an open rail
panel, and Esc and row clicks leave it open; M closes it and unpins. Size, folds, filters, the pin and the order
(`order`, `plotOrder`, at most 500 ids each; ids that no longer exist are dropped on save) are
saved in `view.projectsPanel`. src/graph/project-column.ts builds the model from `projectDashboard()`; the column
re-renders only when its model changes, never with the camera. On the
Undermap the column is not shown (Needs me and Working pause there) and M does nothing; with
`mapCorner: 'atlas'` the Atlas keeps its Undermap behaviour.

With `mapCorner: 'atlas'` the bottom-right locator is the **Atlas**
(220 × 150, pixel panel). It draws each project as a coarse pixel blob in its own colour and each
item as a glyph that reads in monochrome: idle dot, a mint working spark (6 × 6), and for
unread Needs me the 8 × 8 shape of its tier with a dark rim (diamond Asking me, triangle
My turn, dim dot Finished; the same unread state as the Needs me control; one amber
concept, no red). Done items without attention are hidden. The
area outside the camera is dimmed behind a framed viewport; a footer names the
project under the camera centre (“Near …” between projects) with its working and
Needs me counts. Bounds come from projects and items only, never the world origin
or window size, and follow committed layout rather than drag previews. Clicking a
blob fits that project; clicking a badge centres its item without opening it or
marking it seen (like “Go to item on map”); dragging pans live; clicking empty space
centres there. Hovering a blob or badge shows a tooltip above the panel; hovering a
Needs me entry brackets its badge (STATE-02). The Atlas is one focusable group:
arrow keys choose projects spatially, Enter flies there, N visits the next badge.
From 20 projects, or when idle dots would sit under 3 px apart, idle dots are
dropped; a project's Asking me and My turn badges collapse into one mark in the shape of
the highest tier with their count beside it when they overlap or from 20 projects.
Finished dots are never counted or merged and go where idle dots go. Past 12 projects the
corner Atlas marks each Asking me or My turn badge with a single 4 px pixel in its tier's
amber instead (no shape or count, so project colours stay visible); the counts remain in the footer and the unfolded overview. The static layer is memoised (a few paths per project, one path
per glyph kind), so its node count does not grow with items and only the frame and
footer follow the camera. It is dimmed when everything already fits on screen and
shows a placeholder when the layer is empty. In Undermap the panel uses the
Undermap tint (the tile is that tint over the deepest surface, not black) with
the Undermap's darker project colours, no badges (Needs me pauses below) and a
“N items below” footer. The viewport frame and its corners are clamped inside the
tile. The canvas shows no React Flow corner credit (`proOptions.hideAttribution`);
Settings → General → About credits React Flow (MIT licence).

Workspace keys come from one registry (`WORKSPACE_SHORTCUTS`) and pause in text
fields, terminals, menus and modal dialogs; rail sheets keep them. The number keys
count the hotbar slots from the top and act as a click on that slot: **1** Needs me,
**2** to-dos, **3** GitHub inbox, **4** Undermap, **5** Settings. They are derived
from the rail's slot list (`rail-slots.ts`), so a slot added there takes the next
number (nine at most; **0** resets zoom). The seasonal Advent slot is not in that list and has no number key. **N** and **,** still act on the Needs me
and Settings slots. **T** toggles the
to-do list, **U** travels to Undermap and back, **/** focuses the Undermap's find field while below (MAP-18), **⌘K** opens the command menu (MAP-34), **+ / − / 0** zoom in,
out and to 100%, and **?** opens a Controls card that lists every
key from the same registry (Escape closes it). Keys an item view handles while it has
focus are listed there under Views: **[** folds or shows a rollout's jobs rail, and **⌘E**
does Close and mark seen (STATE-02) while the open item is in Needs me, also from inside a terminal.
**Shift+Escape** closes the open view from inside its terminal and leaves the session running; plain
Escape there still goes to the program, where it interrupts an agent. Terminal find keeps both for itself.
A list open beside the terminal (queued messages, subagents) does not hold Shift+Escape back while the terminal has focus.
Held down, the press that closed the view or the find bar does nothing more until the key is released.

Pressing **M** (a workspace shortcut, ignored in text fields, terminals and dialogs)
or the Atlas's expand corner unfolds it into the **map overview**: the same
renderer at 440 × 292 with project names on blobs, a project list with working and
Needs me counts (Needs me first), a Map / Undermap switch that travels layers with
the portal's travel, and the hint “Click to fly · drag frame · ←→ projects · M /
Esc”. Choosing a blob, badge or project row flies there and folds the overview back
into the Atlas; M or Esc closes it. It stays open while travelling layers, is hidden
in full item view, and is never open at the same time as the Needs me sheet:
opening either closes the other. Hover peek is not used.

**MAP-23 — Far zoom.**
Only projects not cut by the viewport edge, and the one whose field covers most
of the viewport, get the full two-line title. A partly visible neighbour shows a
single-line plate at 70% opacity with no ··· and no counts, except the Asking me and My
turn marks with their numbers when either is above zero; this state is a DOM attribute, so
panning re-renders no cards. The project title's second line gives the three Needs me tiers
and Working, each as its mark, number and word, omitting zeros (“◆3 asking · ▲3 my turn ·
■2 finished · ✦4 working”). The title has only these two lines (a 300 × 48 px footprint,
348 px wide when all four counts show): the PR pipeline strip, its
ready/failing counts and recency appear only on the project dashboards, not in
the title. The Atlas uses the same counts.

Items keep their saved positions. With dashboards **off**, cards shrink toward
46 × 46 between zoom 0.75 and 0.45 and become title-less icons below about 0.55;
the neighbourhood tier starts at 0.65 and the icon (overview) tier lies below it.
With dashboards **on** there is no icon-only band above the dashboard threshold:
the neighbourhood tier starts at the threshold (at most 0.65) and the card shrink
ramp moves down with it, so items look at the threshold as they do at 0.65 with
the default, and only below it (floating items outside any project) does the icon
tier begin. Map rendering, far-zoom badges/dimming/fly-to-click, Escape zoom-out,
note far mode and the zoom bar all derive the tier from one function
(`zoomLevel`/`zoomDetail` in `src/graph/spatial.ts`) that takes the dashboard setting. A saved threshold equal to the former 0.45 default moves to
0.65 once on upgrade (the store cannot tell it from an unchanged default); a later
choice of 0.45 is kept. In the icon tier each icon carries
a **status badge** at its bottom right: a rimmed plate with a distinct 8 × 8 glyph
from the first indicator (the mint working spark for a working item without one), so state reads
in greyscale. The working spark is one static 8 × 8 glyph, a four-point star tilted off
the axes so it never reads as “+” (which keeps meaning add or more); dashboards, plot
chips and tallies, the project header, the Atlas and these badges all draw it, and the
card's grass and sheep stay the only working motion (VIS-03). Glyphs are
decorative; accessible names keep the words (“2 working”, “1 asking”). **Takeover rule:**
from 16 px on screen an icon that needs me keeps its type icon, wears its tier frame as a
ring that stays 2 px or 1 px on screen and carries the tier shape in its top-right corner;
under 16 px the shape replaces the icon and frame and face are dropped, because a corner
mark would be a few pixels. Working icons keep a still mint stripe below the icon, solid
under 16 px,
and done or merged items stay visible but dimmed until hovered or focused. In the
icon tier clicking an item flies to it at neighbourhood zoom without opening it or
marking it seen; a second click, a double-click or Enter opens it. With
SETTINGS-DOUBLE-CLICK-WEB on, a double-click on an item with a web page opens that
page instead, without flying or opening the item view. The neighbourhood tier
and above are unchanged. Footprint name tags, priority label placement, plugin short keys and
bundles are not part of the map.

**Project dashboards** (“Status board”). Below the dashboard
threshold (SETTINGS-DASHBOARDS; default 0.65, where cards would otherwise turn
into title-less icons, so the ladder reads card → dashboard) each neighbourhood keeps its pixel field and colour, but its items, their
links and its title are replaced by the project's dashboard. Zooming back above
the threshold returns them; a ±0.01 band keeps a zoom resting near the threshold
from flickering. The dashboard is a pixel panel in screen space (constant 11–16 px
text, a project-coloured top edge) centred in the neighbourhood's on-screen bounds by default, or pinned to their top (16 px inset) when Settings → Map → Placement is Top,
clipped to the canvas and clear of the tool rail, the connection status, Undermap portal,
zoom bar and Atlas; several projects each get their own without overlapping. Its
header is the project name (a button that goes to the project) with “active 3m
ago · 26 items”. **Needs me · N** lists the project's unread Needs me entries in the
Needs me order (tier shape first, title, the reason in its tier's amber and the age as
text; Finished rows are unfilled; the same unread state, not marked seen by the
dashboard). N is the counted number (Asking me + My turn); with only Finished entries the
heading reads “Finished · N”. Working rows lead with the spark; **Working** lists working agents with their
summary and age; **To-dos** lists the project's open to-dos (the to-do list's
entries for that project: checklist to-dos whose attached items all belong to it,
and its map tasks, in list order) under “To-dos · 3 open · 2 done”, completed ones
collapsed into that count; each plugin **pipeline** (PRs) shows one cell per resource and
its states as glyph + count + label (“1 checks failing (1 yours) · 3 approved”);
each plugin **tally** (tickets) counts resources by state, or says “Status not loaded” when no state is known yet. A working row without a summary shows only its age. Sections come in that
order: what waits on you, what is running, then your own next steps, ahead of the
aggregate PR and ticket lines; room goes to rows in the same order. Each section can be
turned off (Settings → Map → Dashboard sections, SETTINGS-DASHBOARDS); the PR (pipeline)
and ticket (tally) lines are **off by default**. A section that is off takes no room and
is left out of the full, split and compact forms; its data is not shown anywhere on the
dashboard, except that with Needs me off the header keeps the tier counts (“◆1 asking ·
▲3 my turn”) (Needs me is the attention surface, so it can be hidden but never silently), plot rows,
block headers and chips keep their need/working counts, blocks still rank by their Needs
you and working rows, and a PR row under Needs you still previews without the PR line.
Plots off also means the dashboard is not split by plot. With every section off a dashboard
is its header alone (name, the Needs you count, recency and item count). With one shown plot a **Plots**
section (MAP-24) follows To-dos: “Plots · N”, one row per shown plot with its sprout
glyph in the plot's sign tone (MAP-24), name and right-aligned counts (each tier's shape and number, the mint spark and “1” working, then its item
count; zeros omitted), plots with Needs you first, up to four rows. A plot row flies to
its plot at zoom 0.8 and selects its items; pressing and dragging it moves the project
like any other part of the dashboard. Empty sections are
omitted; long lists end with “+N more”. When the room is narrower than 300 px or
too short for Needs you, a compact form shows the name, Needs you, working and
open to-do counts, item count and, when PRs are on, the pipeline strip with ready/failing counts
(otherwise the first ticket tally's count when tickets are on).
A to-do row's checkbox completes it with the to-do list's command (a map task's
item completes); its 25 px pointer target swallows the press, so pressing the box
never drags the dashboard, and only the box toggles; its title flies to the map task, or to the single item a
checklist to-do is attached to, and otherwise opens the to-do list with focus on
that row. **PR previews:** each strip cell is a button (compact strips too) that
flies to its PR like a row; hovering or focusing a cell, or a PR's Needs you row,
shows a small card beside it: icon and title, repository and number (the plugin's
frame title) with the author, the status with its glyph, unread reasons, other
indicators (e.g. “1 unseen comment”), failing check names, linked items with
their type, what still blocks it (“Blocked by #64 Thumbnail refresh loop”, LINK-04)
and when it last changed. A blocked PR's strip cell carries a coral underline. It uses saved workspace state and the
plugin's locally saved snapshot only (never a provider read); leaving, blur,
Escape or pressing on the dashboard hides it, and it never renders per frame
while panning. Rows are
buttons: clicking or Enter flies to the item at zoom 0.8 (which shows items again)
without opening it; the next click opens it. Arrow keys, Home and End move between
a dashboard's buttons; right-click opens the project menu; wheel over a dashboard
zooms the map. Dragging a dashboard (its background, a row or a cell) moves its
project exactly like dragging the project title: once the pointer travels past
4 px the dashboard and field follow it (grab/grabbing cursor, the map does not pan,
hover previews close), release commits one move of the project and its members,
and the click that would follow is swallowed; a shorter press is still a click.
Escape during the drag puts the project back. Floating items stay far-zoom icons with badges;
links with a hidden endpoint are hidden rather than drawn to a dashboard edge.
In Undermap's Classic layout, projects below show dashboards in the Undermap tint without Needs you
or Working (background work and Needs me pause there); the Mirror layout shows the plate of MAP-18 instead. The zoom bar (MAP-07) marks
the threshold with a mint tick labelled “Dashboards below 45%”.

**Split by plot** (plot blocks). When a project shows **two or more** plots (MAP-24: plots
on, the project's switch on, not hidden, at least one non-archived member), its
dashboard stays one panel but the Needs you, Working, Plots and project-wide PR
sections are replaced by one **block per plot**: a band lightly tinted in the plot's
color over the card, with a 3 px bar in its sign tone (MAP-24) at its left edge; rows keep their ink, so
Needs you amber and working mint still stand out. Its header is the plot row (sprout, name cut with “…”, tier shapes with numbers, mint
spark and N, item count; click flies to the plot at 0.8 and selects its items), then that
plot's Needs you rows (Needs me order), Working rows (newest first) and to-dos, then
its own compact pipeline line (“2 PRs”, a 6 px-cell strip and the states with
“(N yours)”) when Pull requests is on; a block without PRs, or with PRs off, has no PR line. A **Loose** block (caps label, no
tint, no click) comes last with the same rows and PR line for items in no shown plot
(loose, in a hidden plot or past the plot cap), and keeps its header whenever it has
items, so block counts add up to the header total. A plot's to-dos are its map tasks
and checklist to-dos whose attached items are all in it (all loose → Loose); a to-do
attached to items in several blocks, or to none, goes to a **To-dos** section after the
blocks. Ticket tallies, when on, stay project-wide after that. **Order:** blocks with Needs you
first, by the position of their highest row in the Needs me order (so the first amber
row is the first Needs me entry among plots), then blocks with working agents (most
recent first), then quiet blocks; ties by map position (top in 120 px bands, then
left), never by name, so a rename only changes text; Loose always last. **Room:**
rows are handed out across blocks in the unsplit order: Needs you (up to five) and the
Loose header, the first two Working and to-do rows, headers of the remaining plots,
pipeline lines, tallies, then up to four Working and to-do rows; a block that gets a
row gets its header, and one with more rows than its share ends with “+N more”.
Header-only plots that do not fit fold into one line “+3 quiet plots · Docs refresh,
SSO rollout, …” (“+N more plots” when one of them has work) before any Needs you row
is dropped. The compact form adds one line of plot chips (sprout in the plot's sign tone, first word of the
name, then the shape of its highest tier and its Asking me + My turn number, or the mint spark and N), in block order, cut by width; a chip flies to its
plot. Dragging from any part (headers included) moves the project; arrow keys,
Home and End walk headers and rows in visual order. A plot appearing, dissolving,
hiding or being renamed is an ordinary content change: one re-render, no motion; a
newly formed plot's block is outlined once in its color. With zero or one shown plot the
dashboard is unchanged, including the single Plots row.

**MAP-24 — Plots.** (A garden patch, with a Plots section at far zoom.) A **plot** is a group of a
project's items that are linked or sit close together. Detection is automatic.

*Links.* Items of one project connected by links (reference, context or
blocks, through any number of items) are always in the same plot, however far apart
they sit and however many they are: a linked group is never cut down by size or by
its share of the project, and **two** linked items are already a plot. The one
exception is a link between two plots that **already exist**: it never joins them, so
linking a card of one plot to a card of another leaves both as they are, for as long
as they stay linked. "Already exist" means the plots of the previous recompute (the
saved plots, so it holds across a restart); when a project has no plots yet, two
proximity clusters of 3 or more items count as existing plots. An item in no plot that
is linked to a plot joins it, together with everything linked to it that is in no
other plot. Such a loose chain that reaches several plots joins exactly one and never
merges them: the plot with the fewest link hops from the chain's items (summed over
the items), then the smallest footprint gap, then the lowest member id. When a link is
removed, members that are no longer linked or near fall out; a member left with only a
link into another plot joins that plot. Two plots separated by this rule stay separate
even if the link that first joined their halves is added again; dragging a card of one
within the join gap of the other merges them (proximity), and their links then keep
them together. Links to other projects' or floating, archived or Undermap items play
no part.

*Proximity.* Two members of the same project are neighbours when the gap between
their detailed footprints is at most **72 world px**, and the connected components are
**clusters**. A member already in a plot leaves its cluster only once its gap to the
rest of that plot exceeds **120 px**, so small nudges never split a plot. A cluster
holds at most **12** items and at most **60%** of its project's items; a larger one is
a pile, not a group, and each of its items stands alone (the 120 px rule never makes a
pile: where it would, the 72 px clusters decide). Clusters join plots as a whole
through any link of their members. A cluster with no link is a plot from **3** items,
and a project keeps at most **6** plots: linked plots always, then unlinked ones
largest first with a stable tie-break. So a project can show more than six plots only
when more than six are linked groups, and a plot can exceed 12 items or 60% only
through links.

Floating, archived and Undermap items never count; done items do. Detection is
settled: recomputing with its own result changes nothing. Plots are
recomputed by the workspace service on each committed revision (drops, placement
commits, membership changes, links saved or removed and at load), never during a drag,
pan or zoom. Patches and signs stay drawn while an item is open; the open item covers
only what lies under it. The board around an open item pans and zooms as usual (drag, wheel, pinch);
the item stays where it is on screen, wheel and drag over it stay with it, a drag is never a click,
and Back leaves the camera where it was moved.
After a recompute a plot keeps its id, name and sign spot when it shares at least half
its members (Jaccard ≥ 0.5) with a previous or recently dissolved plot; otherwise it is
new. Geometry is never persisted; plot identity, names, hiding and the per-project
switch are kept in SQLite (`plots`, `plot_projects`, migration 18; colors, migration 28).

**Pinned members** (Move to plot): a person can choose membership. Right-click on an item
or a selection on the map offers **Move to plot ▸** after Move to project: the plots of the
project every selected item is in, by name in map order (hidden ones as “Name (hidden)”), the
plot every selected item is already pinned in checked and unavailable, then a line and
**New plot**. With items of several projects, or an item in no project, the submenu holds only
the unavailable line “Items in one project only”. Picking a plot pins the items in it; New plot
makes a plot of exactly the items, named like any other (the local fallback until Name plots
names it). Pinning into a plot with no pinned members yet also pins the members it shows, so the
plot stays the one the person picked rather than moving its identity to the new item. An item is
pinned in one plot at most: pinning it in another unpins it. An item pinned in a plot (and a
selection all pinned in the same plot) has **Remove from plot**: the item is unpinned and follows
detection again; a plot whose last pinned member is removed is an ordinary plot from then on and
dissolves if detection does not keep it. A plot with pinned members is a **pinned plot**: its
pinned members on the map are always its members wherever they sit, one member is enough, and it
keeps its id outright. Detection treats them as one linked group that is never cut by size or
share, never merged with another pinned plot and kept first among the six plots of a project; an
unpinned item near a pinned member (72 px, or 120 px for an item already in the plot) or linked
to one joins the plot as it would join a linked group, and leaves again by the same rules. An item
already in another plot never joins a pinned plot by nearness, so moving an item into a plot or a
new plot takes only that item and the plot it sat in stays. Pinned
members moved to another project, below or archived are left out while they are, the pin
is kept and they come back when they return; a pinned plot with none on the map is dormant and
never reclaimed by another group. The sign of a pinned plot shows an 8 px pin glyph in the sign
tone between the sprout and the name, and its tooltip starts “Pinned · N items”. Pin, create
and unpin are person-only `plot` requests (`pin` refused for items outside the project or a plot
of another project); pins are stored per plot (`plots.pinned_member_ids`), and `PlotView` gains
`pinnedMemberIds`, the pinned members it holds.
*Drop on a plot.* Dropping an item or a selection on a plot's patch (as it stood before the drag)
adds the items to that plot of their project: items that would not join by nearness (a locked plot,
items pinned elsewhere, or a plot that would grow past the size nearness holds in its project) are pinned
into it in the same undo step as the move (MAP-34). Otherwise a free item dropped on an open plot joins by
nearness, unpinned, so dragging it out again takes it out.
*Locked plots.* **Lock plot** (a checked toggle in the sign's menu, person-only `plot` request
`lock`) pins every current member and keeps exactly them: no nearby or linked item joins it, it
never merges with or absorbs another plot and is never absorbed. Unlocking removes only the pins
the lock added (`plots.lock_pinned_ids`, old rows read as none), so pins set before locking stay.
Stored as `plots.locked` (old rows read as unlocked); `PlotView` gains `locked`.

**Look:** each plot is a tinted patch on the neighbourhood's 24 px world grid: a quiet
tint in the plot's color (about 0.13 inside and 0.07 on a one-cell edge ring, so the
ground still shows through and the plot reads as a variation of its place; hover lifts it
to about 0.19 and 0.1) of the cells
within one cell of the members' footprints, clipped to its own project's field. Members
a little apart (parts up to 240 px from each other) share one patch, so a plot
reads as one field with nothing dark between its members. When members sit further than
240 px from the rest, the plot is still one ground: the whole area its members span (the
convex outline around every member's footprint and margin) is painted, together with the
rounded patch around each group, as one shape with one edge ring, clipped to the project's
field. Nothing dark lies inside a plot. Cards of other plots and loose cards inside that area
stand on this plot's ground too; where two plots' areas overlap both tints show. No
outline, dashes, amber or selection colour, and never drawn on cards, so Needs me,
working rims and selection are unchanged. One small **signpost** per plot (a neutral
plate with a 3 px bar in the plot's sign tone at its left edge, 8 px sprout glyph in that tone,
constant 11 px name, 2 px post into the patch) sits at the first of six
spots on the edge of its largest part (of equal parts the one with the lowest member id; top and bottom × left, centre, right) that covers no card,
project title or other sign, preferring the spot crossing the fewest links; a valid
spot is kept so the sign does not wander, and with all six covered it sits at the
plot's inner top-left behind the cards. Names longer than 24 characters are cut with
“…” and shown whole in the tooltip. During a drag the patch follows its members and
the sign keeps its spot. Below the dashboard threshold (MAP-23) patches and signs are
hidden and the dashboard is split by plot (MAP-23); with one shown plot it lists that
plot in its Plots section.

**Colors** (a tinted patch, a swatch row and biome-native palettes): a plot has one of six color **slots**, stored by the ids `rose`, `sky`,
`citron`, `orchid`, `clay`, `slate` in this order. The project's neighborhood color decides
what each slot shows, so changing it repaints the project's plots, still all different:

| Neighborhood | Slots 1–6 |
| --- | --- |
| Grassland | Buttercup `#f2c94c`, Daisy `#f6f6ee`, Fern `#4f8a52`, Bluebell `#8fa8e8`, Bark `#a07a4a`, Sage `#c4dcb4` |
| Woodland | Moss `#8fa868`, Acorn `#c27a3a`, Pine `#3f6f3a`, Birch `#f4ece0`, Toadstool `#c8473c`, Honey `#e6c27e` |
| Mountain | Quartz `#f0f0f0`, Slate `#6f8296`, Lichen `#a8b878`, Iron `#d9a987`, Flint `#4a4a52`, Granite `#c8a8a0` |
| Tundra | Snow `#ffffff`, Glacier `#3fa9a2`, Aurora `#b8a0f0`, Fox `#f0a03c`, Fjord `#3f6f9a`, Frost `#c9f2ee` |
| Ocean | Foam `#dce6fb`, Lagoon `#6fd6cf`, Coral `#f08aa8`, Kelp `#5fae6a`, Sandbar `#e8d8a8`, Abyss `#24387a` |
| Geode | Crystal `#ecdcfd`, Violet `#7a52b4`, Rose quartz `#f0a8c8`, Citrine `#f0d878`, Obsidian `#2e2442`, Opal `#a8e0e0` |
| Badlands | Sandstone `#ecd2ac`, Ochre `#e09a4f`, Rust `#8a3a2e`, Sagebrush `#9aa878`, Bone `#f6efe4`, Mesa `#d97a6a` |
| Desert | Dune `#f8f0d8`, Cactus `#5f9a54`, Terracotta `#c8623f`, Turquoise `#4fb6b0`, Dusk `#b88ab8`, Driftwood `#9a7a4a` |
| Swamp | Lily `#a8dc7a`, Murk `#2f6a64`, Reed `#d4c47a`, Mud `#6a4a32`, Bloom `#ec9cc4`, Mist `#d6ece4` |
| Nether | Lava `#ff9a3a`, Ember `#ffd45a`, Ash `#8a7a78`, Soul `#6fe3e6`, Crimson `#d8303a`, Bone `#eee2cc` |

A custom neighborhood color (any other `#rrggbb`) computes its six from its own HSL: hue
offsets −25°, +25°, −55°, +55°, −90°, +90°, saturation at least 0.45, lightness its own plus
0.08 held within 0.62–0.74. Each is named for the 30° hue band it lands in (Red, Orange,
Yellow, Lime, Green, Jade, Teal, Sky, Blue, Violet, Magenta, Rose, bands centred on 0°,
30°, …), so the six never share a name. The plain neighborhood style uses the same
palettes. A slot's **sign tone** draws its signpost bar and sprout and the dashboard's
plot bars and sprouts: the color itself, or at HSL lightness below 0.5 the same hue and
saturation at lightness 0.62, so dark slots (Pine, Obsidian, Abyss, Murk, Mud) stay visible
on the dark sign plate. Patches and the dashboard's block band use the color itself.
The Undermap keeps each project's own palette. A plot without a color (slot) takes the first one no other plot of its project shows; other projects may reuse
colors. Past six plots (only through linked groups) colors repeat: the plot takes the color
whose nearest plot is farthest from its members, then the first in palette order. New
plots are colored in detection order, so the result is deterministic. The color is stored
with the plot and travels with its identity like its name; another plot appearing or
dissolving never recolors the rest, and a plot reclaiming a dormant identity keeps its
color unless a plot that stayed shows it now. A person's color (the sign menu) overrides
the assigned one, survives recomputes and restarts, and may repeat another plot's: both
keep theirs. **Automatic** clears it and the assigned color returns. The sign menu's color
row is the shared colour picker (COLOR-PICKER) in its compact form: the six slots, then
**More colours** for Your colours and **Custom colour…**. A person's color may be a custom
`#rrggbb` (`chosenColor` holds a slot id or the hex, lower case): it is drawn as it is,
its sign tone computed the same way, and the plot keeps its assigned slot for the
assignment of the others.

**Signpost:** hover or focus brightens the patch, dims other cards to 50% and shows a
tooltip (name, item count, Needs me and working counts). Click or Enter selects the
plot's items (Shift adds them to the selection). Dragging past 4 px moves the items by
the same delta as one `nodes.move` revision; Escape puts them back. Double-click or F2
renames inline (Enter saves, Escape cancels, an empty name hands it back to
automation). Right-click or Shift+F10 opens **Select items · Rename plot… · Name
automatically**, then a **Color** section, then **Move plot to ▸** and **Send plot to Undermap**,
then **Hide this plot**; **Lock plot** sits between the Color section and Move plot to. The Color section is a
row of the project's six swatches (one radio group named “Color”; each swatch is named and titled by its
color's neighborhood name, the shown one is ringed and checked; Left/Right walk the row, Up/Down treat it as one
stop, Enter, Space or a click picks) and below it **Automatic · <assigned color's name>**, checked
while no color is chosen. Choosing a color or Automatic is the person-only plot operation
`color` (`color` null for Automatic). A hidden plot shows again once its membership changes
enough to be a new plot; the project menu lists **Show hidden plots (N)** and a
**Show plots** switch for that project.

*Moving a plot.* **Move plot to ▸** lists the project's other plots first: choosing one merges
this plot into it (person-only `plot` request `merge`: the members join and are pinned there, the
target keeps its name, color and lock, the source record goes away). Then it lists the map's
projects like Move to project (MAP-26), the plot's own project checked and disabled, then **No project**. A project
sends all the plot's items as one `nodes.send` block led by its first member: they keep
their layout and land beside the target's items. **No project** is `nodes.send` with
`projectId: null`: the items leave their project together, keep their layout and land
beside the project's items but off its ground, never inside another neighbourhood; an
item already without a project stays put. The plot record then moves too (`plot` request
`move`), so it keeps its identity, name, chosen color, pins and lock in the new project when its items form a plot there again (a record that left
another project is reclaimed by member overlap, as a dormant plot is); items without a
project form no plot. **Send plot to Undermap** sends every member with the selection's
Send to Undermap.

**Names:** a plot shows a local name until it has another: a ticket or PR reference
shared by two or more titles, otherwise the word most titles share, plus the count
(“Billing · 4 items”), or just “4 items”. With Name plots on (SETTINGS-AI), the
service asks the tool-free Haiku title helper (one turn, 32 output tokens, thinking
off) for 2–4 words of at most 24 characters describing the shared goal, from up to 12
member titles with their type and, for agents, their existing short activity summary,
plus the project name; never terminal output, note bodies, diffs or comments. Names are
lazy: only plots the map has shown are named, most recently shown first, 30 s after
their membership last changed, at most every 10 minutes per plot and inside the shared
hourly and daily allowance; failed attempts count, KEEP or an unusable answer keeps the
current name. A user's name is never replaced and follows the plot through identity
matching; **Name automatically** hands it back and asks at once. Plot names are not
agent context (LINK-01); the MCP map read lists shown plots read-only (`id`,
`projectId`, `name`, `memberIds`, `generated`) and agents cannot rename, hide, name or color
them. Settings → Map → **Show plots** (on by default) hides every plot and pauses
naming.

**MAP-34 — Undo and redo on the map.** ⌘Z (Ctrl+Z off macOS) undoes the last map change made in
this window; ⌘⇧Z (Ctrl+Shift+Z, or Ctrl+Y off macOS) redoes it. A step is a move (drag, keys or
several items at once, including a drop into a project), a resize, a plot's colour, name or lock, an archive
(undone by restoring), a removed connection, **Clear overlaps** (MAP-13) or a whole Tidy run (MAP-35). A
step is the service's receipt for the person's own commit: every item it changed, so neighbours a drop
displaced go back too (for those, only their position; an item whose project changed, such as a to-do's
attached note, counts in full). Permanent delete, text edits, settings and changes
made by agents or MCP are not steps. The service checks each field of each item, link or plot against the
latest map in the same transaction that reverts it, and puts it back only while it still holds what the
step left; items outside the step are never pushed, so one that would land on them, or stop short of its
old place, stays too. A plot locked or unlocked since the step is left alone, and a member another plot has pinned
since stays there. A part that can no longer be put back (its project archived, a link's endpoint gone) is
skipped, and an item is never put back into a project archived since. Archiving a project again (redo of its archive, undo of its restore) runs only while it holds the same items as when it was archived, so it never hides an item added since. Undoing **Clear overlaps** puts an
item back exactly onto the items it overlapped while every one of them is still where the step found it
or goes back with it; if one moved since, the item stays. A step that pins items into a plot also holds the
plots it emptied, so undo brings back their name and pins, archived members' pins included; a Tidy step
likewise, and it also holds the names it gave, so undo puts back the machine names they replaced unless
someone renamed the item since. Anything
changed since (by an agent, another window or the person) stays and the notice says so: “Undid move · 2
items changed since, left in place”. Redo replays only what the undo put back. When nothing can revert the
notice says so and the step is dropped. One undo or redo is one transaction and one revision. History lives in
the window's memory, 50 steps, and a new change clears redo. The keys act only when the map has focus:
never while typing in a field, note or terminal, while a dialog or menu is open, or while an item's full
view is open. Undo is not shown on the Undermap. Known limit: undo compares values: if a later write
leaves a field at the same value the step left, undo treats it as unchanged.

**MAP-35 — Tidy.** **Tidy…** in the ground's menu tidies the whole board; in a project's menu, that
project. A dialog offers: **Line up items inside each plot** (on), **Space out the plots** (on), **Give
plots their own colours** (on), **Archive finished work** (off), **Rename from context** (off) and
**Regroup by context** (off). Its preview draws where each item would land as outlines on the map and
lists renames, regroups and archives, each with a tick. **Apply** sends exactly the ticked rows as one
transaction, one revision and one undo step (MAP-34); **Cancel** or Esc changes nothing. Apply carries a
fingerprint of what the preview read in its scope: item places, sizes, projects, plots and names, plot
colours, pins and locks, and the item size settings. If any of that changed, Apply is refused, the preview
is recomputed from the new map and the dialog says so; status, activity and attention changes never refuse
it. Nothing is ever half applied. After Apply the moved items are highlighted for about 4 seconds as
feedback to that action. Its notice offers **Undo** for that run, the same step ⌘Z undoes.

*Layout.* Pure and deterministic: the same map gives the same plan, and a tidied map plans nothing.
Inside a plot, members form an even grid in reading order (rows by top, then left to right), anchored at
the plot's top-left, with MAP-13 clearance. Linked items in a plot line up instead as a tree, left to right from the
ticket: its agents beside it, their PRs beside them, then reviews and artifacts, each column one gap from
the last and widened until no link crosses a card. Plots linked to each other are placed side by side. A project's plots keep their reading order with even gutters
wider than the plot leave distance. Plot membership never changes unless Regroup is ticked: where the new
layout would let detection (MAP-24) find other plots, the members are pinned in the same apply, and a
reshaped plot keeps a plot gutter from items outside it. Apply checks detection on the map the moves really
reach (solid collisions included): a move that would change any plot's members is dropped. Locked
plots are untouched, and items without a project stay where they are.

*Colours.* Only plots sharing a colour within one project change, as few as possible; a colour the person
chose and locked plots never change.

*Archive.* Rows are items finished more than 3 days ago; never a working item, one in Needs me or one in
a locked plot. A row whose item got busy after the preview is skipped and counted; it never refuses Apply.
Archived items can be restored from the archive or by undo.

*Rename and Regroup* use the same tool-free title helper as AI titles, need AI features on, and never run
for agents or MCP. Rename suggests names for agent sessions, plots and projects, never for names a
provider owns. A title the person types, or gives a project they create, is marked as **chosen by the
person**; a name with no mark counts as chosen unless it still equals the last machine title. A project an
agent or MCP creates starts with a machine name. A chosen name is never
suggested, and a row is ticked by default only when the current name is provably machine made. A name
Tidy applies is a machine name, so a later Tidy may rename it again. Regroup asks once per project, only
moves items between plots of that project, and never moves a locked plot's members. One Tidy run sends at
most 12 AI requests across the board, three at a time; when that runs out, the preview says some
suggestions were skipped.

**MAP-25 — Mute a project.** (Night.) Mute is a **display
preference on one project**. It changes what the app shows and announces and almost
nothing about what runs: agents, terminals, AI titles and MCP are untouched, and no
attention is acknowledged. Provider polling of an item that only muted projects show
slows to the longest step of its cadence (an item also placed in an unmuted project
keeps the ordinary one, and an unconfirmed change still reads every tick); unmuting
reads such items on the next tick and starts their cadence over. A muted project stays
where it is on the map.

**State:** `mutedAt` (a timestamp) on the project node, set and cleared by the shared
command `project.mute { id, muted }`. It is one revision, survives a restart, and is
kept through Undermap and Archive and back. Old data reads as unmuted; there is no
migration. Items take the state of the project they are in now: moved in, an item goes
under the cover; moved out, it shows as it is. **Only a person mutes or unmutes:** the
reducer and both MCP transports refuse `project.mute` from an agent with the
human-only message, so an agent cannot hide its own questions. Agents read `mutedAt`
in the workspace read and otherwise read and write a muted project as before.

**On the map:** the neighbourhood is drawn in a night blue-grey and covered by one
static layer: the field's own pixel bands as an opaque veil, flat silhouettes where its
cards are (lighter for notes) and a few fixed stars. The layer is above the project's
own cards and links and below every other project's cards and plates; a link that
leaves the project is cut where the veil begins. Covered cards are not painted, cannot
be hovered, focused, dragged, selected or connected, and their working rim does not
run. Plot patches and signs of a muted project are not drawn. The **name plate stays**
with its swatch, name and ··· menu; its second line is a moon and **Muted** in dim ink
instead of counts, and its accessible name is “*Project*, muted”.

**Looking inside:** while the pointer rests on the covered neighbourhood for **180 ms**
with no button held, no menu open and the window focused, the **whole cover draws
back** and the real cards show as they are, including their Needs me tiles and working
rims. A pointer that only crosses the project opens nothing. Leaving closes it after a
**320 ms** hold; re-entering within the hold keeps it open. Keyboard focus on the plate
reveals in the same way, and **Show on map** from a muted Needs me row flies there and
reveals for a few seconds. Cards under a drawn-back cover are still look, don't touch.
Looking changes no count anywhere.

**Unmuting:** a plain left click (no modifier, under 4 px of travel) on the
neighbourhood **once the cover has parted**, about 0.4 s after the pointer arrived;
never a click before that, a pan, a right click or the click that focuses the window.
Also: the plate's Muted chip, which reads **Unmute** on hover or focus; **Unmute
project** in the project ··· and right-click menus; **Enter** on a focused muted plate;
**⇧M** on a focused plate (which also mutes). After unmuting, the notice corner says
“*Project* unmuted”, how many of its items need you, and offers **Undo**.

**Muting:** **Mute project** in the project ··· menu and the right-click menu of the
project or its neighbourhood, above **Send project to Undermap**. With items waiting
it reads “Mute project (Needs me: 2)”. Not offered in Undermap.

**Motion:** minimal for everyone. Nothing drifts, twinkles, slides or loops. Muting,
unmuting and the reveal are one linear opacity change of at most 150 ms; with
`prefers-reduced-motion` there is no transition or animation at all. The dwell and the
hold stay in both cases, because they are about intent.

**What mute silences:**

| Surface | Muted project |
| --- | --- |
| Plate counts, card tier shapes and frames, working grass and sheep, blocked badges, plots | Hidden; the cards are true again while the cover is drawn back |
| Far-zoom dashboard (MAP-23) | Name, item count and “Muted” only; never Needs you, Working, To-dos, plots or pipelines. The cover is still drawn |
| Project column (MAP-22) | Absent: no icon, no row, never summarised; unmuting brings it back and queues its summary |
| Atlas and overview (MAP-22) | Dim hull with a moon, no item marks; footer and Projects list show “Muted” instead of counts; N skips its items |
| Needs me button and Dock badge | Count only unmuted projects |
| Needs me panel | Its rows collapse into one line **Muted · N** below the counted rows; opening it shows the rows with Seen and Map. An item also placed in an unmuted project stays counted through that alias |
An item that still waits on the person after its alert was seen (a question, a review
request, an approval gate, a failure) stays listed as a dimmed row without the Seen
action and is never counted; it is the fallback Next when no alert is unseen. The strip
leaves out zero counts: no to-dos line without to-dos, no done count at zero, no empty
pipeline stage. Rows end in an ellipsis and the strip wraps, so nothing runs past the
panel's edge.
| Native notifications and sound | None for its items; open banners close when it is muted; unmuting announces nothing |
| Bottom-left finished and unblocked notices | None for its items |
| To-do list | Its to-dos leave the list, by when and grouped by project (Next, Later and Done), and return when the project is unmuted. Triage is unaffected and Send to project works; agents still read them |
| Startup recovery (AGENT-06) | Agents of a muted project are not resumed at startup, and unmuting does not start them; each stays resumable from its item |
| An item of it that is already open | Stays open and usable; Mark seen still works |
| Undermap | No cover and no Muted plate there; it returns muted |

Not built: the optional “! N waiting Xh” safety valve on the plate, timed mute, and a
“N muted” total in the Atlas footer.

*Move project into.* A project's menu on the map offers **Move project into ▸** with the other
map projects. Choosing one opens a confirm step in the menu (“Move 12 items into “B””, the source
is archived afterwards). The person-only command `project.merge { id, into }` moves every member,
archived and Undermap ones too, the members on the map as one `nodes.send` block, re-points
to-dos attached to the project, and archives the source (never deletes it); in the same store
transaction its active and pinned plot records move to the target, while dormant ones stay behind. It
refuses a source or target project that is archived or in Undermap, and a project as its own target.

**MAP-26 — Move to project.** Right-clicking any item card on the map (agent,
terminal, PR, rollout, ticket, Notion, Slack, note, bookmark, artifact, to-do…)
offers **Move to project ▸** with the map's projects in to-do-list order. Archived
projects and projects in Undermap are left out; the project the item is in is
checked and unavailable; a floating item has none checked; with no project the
submenu says so. The list comes from the workspace snapshot, so it opens at once.
A muted project is listed like any other. Not offered in Undermap or on projects.

*Selection.* When the right-clicked card belongs to a selection of items, the entry
moves the **whole selection as one block** that keeps its layout around the
right-clicked card, whatever projects the items came from; the project is checked
only when all of them share it. Items already in the chosen project stay where they
are. A selection that contains a project does not offer the entry.

*What moves.* Only the chosen items: linked items stay behind and every link is
kept. A to-do card (or an item kept in the to-do list) is the exception and brings
its attached items exactly as in TODO-10. The block lands on the first clear spot
beside the project's items (right, below, left, above, stepping outward) or on an
empty project's anchor, never inside another neighbourhood and without moving
anything else. Ids, resources, content, session history and running processes are
untouched; a running agent or terminal keeps running in its working directory (the
new project's default directory applies only to sessions created later). Plots,
counts and the to-do list follow the new membership.

*The view follows.* After the move the map flies to the right-clicked item's new
position with the motion of Show on map (none under reduced motion, zoom 1), leaves
the moved items selected and opens nothing. In a muted project the item lands under
the cover, which parts for a moment as for Show on map; the project stays muted.

One shared command, `nodes.send { ids, projectId }` (first id leads; `projectId: null`
takes the items out of their project, see MAP-24 Moving a plot), does this
atomically in one revision for the app and for agents through `workspace_apply`,
under the same policy as other transfers. It refuses archived or Undermap targets,
non-project targets, projects and archived or Undermap items among `ids`, and
duplicates; a target every item is already in changes nothing. The to-do **list**
row keeps the name **Send to project** (TODO-10): it also places list-only and
Triage to-dos that are not on the map yet, creates their items, and leaves the
camera alone because the list is the place being worked in.

**MAP-27 — Copy URL and arranging item menus.** *Copy URL.* Every item that has a web page
(the URL its **Open on …** entry opens: pull request, rollout, Linear ticket, Notion
page, web link, bookmark, Claude artifact, and any plugin type that declares
`webLink`) has **Copy URL** directly after that entry, on the map and in Undermap.
Types without an Open on … entry today (Slack message, workflow review, code review)
get Copy URL when they gain a `webLink`, with no further change. It puts that URL on the clipboard through the main
process, which accepts only http(s) URLs without credentials, exactly as opening
does. The menu closes and the notice corner says **URL copied** for a few seconds.
Copying opens no view and no browser page, records no opening and acknowledges
nothing, whatever “Opening an item marks it seen” says. An item without a web page
(note, to-do, agent, terminal) or whose URL cannot be built from its saved data has
no such entry. When every item of a selection has a web page, the selection menu
leads with **Copy URLs**, which copies them one per line in the order the items are
stored; one item without a page removes the entry. The expanded view's header
already links out with Open in …; it has no copy control.

*Order, separators and hidden entries.* Each item type's menu can be arranged in
Settings → Items → Right-click menus (SETTINGS-11): its entries reordered, its
separators moved, added and removed, and single entries hidden. Entry ids are
stable: `open`, `connect`, `plugin:<group id>` for a provider group, `open-web`,
`copy-url`, `convert`, `edit`, `send-project`, `add-todo`, `auto-title`, `complete`,
`below`. Entries that replace each other by state share one slot, so both take the
same place and hide together: Mark done and Reopen (`complete`), Turn into todo and
Remove from to-dos (`add-todo`), every Convert to … (`convert`).

Saved per item type id, all empty by default:

- `menus.layout`: the menu's rows in order, a JSON array of entry ids and `---`
  for a separator. No entry id can be `---`.
- `menus.hidden`: the entry ids (slots) the menu leaves out.
- `menus.order`: the shape saved before separators were rows, entry ids only. It
  is still read (see *Earlier saved orders*) and never written.

The default layout is the default entries with a separator at each default group
boundary (basics, provider actions, opening and settings, housekeeping), so a menu
nobody arranged draws exactly the separators of MAP-18. The shared menu model
applies a saved menu, not the window, with one rule for all types:

- saved ids the menu does not have (a removed plugin action, an entry absent in
  this state or while a setting is off) are ignored and kept in the saved lists;
- an entry a saved layout does not name (added by a later version or a plugin
  update) follows the entry it follows by default, in that entry's block. It
  brings **no separator**, also when it starts a new default group: a saved
  layout's lines are only the ones the user placed. A type nobody arranged has no
  saved layout, so there the new group gets its default separator;
- no saved layout, or one that names nothing the menu has, is the default menu
  unchanged;
- the menu never draws two separators in a row, nor one first or last. Separators
  left next to each other by hidden entries or by entries this item does not have
  fold into one, so a saved layout may hold doubled or dangling `---` rows;
- a hidden entry is left out with its submenu; its row keeps its place in the
  layout. A type's last visible entry cannot be hidden, and a menu whose every
  present entry is hidden draws them all rather than opening empty.

*Earlier saved orders.* A `menus.order` list converts when read: its entries in
the saved order (the rule above for missing ones), with a separator wherever two
neighbouring entries belong to different default groups, which is what such an
order drew before. The menu is therefore unchanged by the upgrade. The stored
list is left as it is until that type's menu is next changed in Settings; saving
then writes the converted rows to `menus.layout` and removes the type from
`menus.order`.

*Scope.* A saved menu applies to the menu of a single item on the map. A
selection's menu, a project's, a neighbourhood's, a connection's, a plot's, every
Undermap menu and the entries inside a submenu keep their own order and show every
entry. Hiding removes no capability: the action stays in those menus where it
applies, in shared commands and MCP, and in the item's view where the view offers
it. **Item settings…** hidden from a type's map menu remains in that item's
Undermap menu and in views that mount an edit control; Settings itself is reached
from the rail, so a hidden entry can always be shown again.

**MAP-17 — From URL creation.** All URL-originating types share one **From URL**
choice in both picker layers and shortcut settings; remove individual PR, Slack,
Notion, Linear and Web link choices. Paste a URL and show the detected provider
before attaching. Use installed plugin matchers, prefer a specific provider over
Web link, and use Web link for other HTTP(S) URLs. Equally specific matches require
an explicit inline choice; an unavailable provider stays visible with its connection
error instead of silently becoming a Web link. Detection performs no provider read
or write and creates nothing. Fetch the authoritative title only on attachment.
Preserve the original placement, project and optional relationship. Editing the URL
invalidates previous detection and retry state. Existing saved URL shortcuts project
to one From URL entry at their first position; retain unrelated/missing preferences,
resource/plugin identities and existing item editing.

Dragging an HTTP(S) link from another app onto the map opens this same From URL
form with the URL prefilled, using the drop location and containing project
(floating outside a neighborhood). Browser link/address and plain URL text drops
use the same provider detection. Dropping creates nothing and performs no provider
request until attachment is confirmed. Reject unsupported schemes and
non-link text without navigating away. A dropped file opens the form of the item
type that takes it as its file (RES-12); a file no type takes, and a folder, are
rejected the same way. Keep an existing creation/edit draft and
native input/expanded terminal interactions intact. When a link payload contains
several URLs, use its first supported URL in this single-item form.

### Visual identity

**VIS-01:** Use restrained crafting-table-inspired pixel bubbles: stepped rounded
edges, subtle bevels, hard shadows and quiet earthy surfaces. Use the selected
compact copper workbench with cyan, gold and orange linked inset tiles and a
golden spark rising above them, on a rough cocoa dirt-and-stone backing with
large, distinct square pixels. Leave generous visible pixel-tile space between
the workbench and the outer border. Do not copy game assets. Text uses readable
sans serif type;
do not use pixel fonts for content. Remove the full-width app header and its
product/workspace text. Use the selected product icon only for the macOS
application/Dock icon; do not display a floating product icon on the map.

**VIS-02:** Type identity uses consistent icon/color cues. Agents and Terminal are
large; PRs are medium; boxes are small attached icons; Linear, GitHub issues, Notion, Slack, Web link, to-dos,
reviews and artifacts are compact. Linear retains enough width for identifier and
title. Notes are paper tiles whose text is the card face (RES-09); paper colour is
decoration and never status, and there is no yellow paper. All types have usable
hit targets; to-dos edit in place instead of opening
full content surfaces.
Use Claude, Linear and GitHub marks for their respective providers; retain a
generic fallback. Status must not rely on color alone.

**VIS-03 (Grazing; replaces the underline and gear):** On the map a working
card grows grass and keeps a sheep. Tufts one or two pixels tall, at 2 px a pixel, stand on
the inside of the card's own bottom edge in the card's own colour (its type tone, or the
paper's edge colour on a note), in an irregular pattern that is the same on every render. A
7×4 pixel sheep (14×8 px) in the brightest mint, its head a shade darker, walks along that
edge at about 8 px a second, legs at about six frames a second, turns at each end and faces
the way it walks. It eats: the tufts at its mouth and behind it are gone, come back as
stubs a little way back and stand again once it has passed; at each turn the grass behind
it is whole again. Everything moves in 2 px steps; nothing is tweened. The grass belongs to
the item and the Needs me frame is about me (STATE-02), so a card that works and needs me
shows both, and nothing in the mark is amber; on an Asking me card the grass and the sheep
are drawn over the thick frame's bottom band. On a light note paper the sheep is drawn dark
so it can be seen. The sheep needs an 8 px band inside the bottom edge that nothing the card
says reaches. A card narrower than 120 px or lower than 44 px, every tiny card, and a card
whose title or summary reaches into that band (a card tightened by zooming out, for one)
keeps the tufts, 4 px, and gets a small mint glint that runs through them in steps instead
of a sheep. A far-zoom icon keeps its still mint stripe below the icon. **Flock:**
a working item shows one sheep plus one for each helper it has busy (`helpers` on the node,
AGENT-07d): a Claude session with two busy subagents has three. The bottom edge is divided
into equal paddocks, one sheep each, so they never meet; each walks its own stretch out of
step with the others and eats its own bite. A paddock is at least 44 px of edge, so the
width caps the flock: `min(1 + helpers, floor((width - 18) / 44))`, never fewer than one,
which is four on a 200 px card. A glint card stays a glint card. The mark's accessible name
is “Working”, “Working, 1 subagent” or “Working, N subagents”, and the card's tooltip says
the same with the real number, also past the cap. Reduced motion and Undermap show the same
number of sheep, standing. An item without helpers, including every Codex session and
every item that is not an agent, keeps exactly one sheep. **Asleep:** while the item itself only waits on its
helpers (`waiting` on the node, AGENT-07d), its own sheep, the one in the first paddock,
is asleep: lying down, three pixels tall, a little way into its paddock, not walking and
not eating, its tufts whole. A two-by-three-pixel z rises beside its head in three 2 px
steps over 1.5 s every 3 s, mint and then dimmer, and is gone until the next. The helpers'
sheep graze as before, and the cap never drops the sleeping one. The name and the tooltip
then read “Working, waiting on 1 subagent” or “Working, waiting on N subagents”. Reduced
motion and Undermap show the lying sheep without the z; so does a card whose text comes
within 12 px of the bottom edge. A glint card is unchanged. On a light note paper the lying
sheep and the z are dark like the standing sheep.

**States.** The mark
says more than Working. An agent card shows it whenever the node carries one of the states
below, also while it is not working; a card of any other type is unchanged. Everything is
drawn from plain node state (AGENT-07e), never from summary text, at 2 px a pixel with the
same sprites.

| State | What the card shows | Node state | Signal |
| --- | --- | --- | --- |
| Permission prompt (A1) | The sheep stands at a closed amber gate and nudges it | `pose: gate` | PermissionRequest, permission notification |
| Question or waiting for me (B2) | The sheep faces out of the card and blinks | `pose: asking` | AskUserQuestion, idle prompt, a Codex input request |
| Stopped with an error (C1) | The sheep lies on its back; one leg twitches | `pose: fallen` | StopFailure, error attention |
| Compacting (H1) | Wool flies off, the sheep is thin, the wool grows back; loops | `pose: shearing` | PreCompact … PostCompact |
| Running a command (D3) | The sheep pushes a block along its paddock | `pose: command` | A Bash tool in flight for 1.5 s; shown for at least 3 s |
| Waiting on helpers (W1) | The sheep sleeps (above) | `waiting` | Turn ended, helpers busy |
| Working | Grazing (above) | none | Any other tool or none |
| Idle beside a shell or watcher (F2) | No sheep; a small pinwheel turns on a post near the right end | `beside: n`, not working | Background shells and watchers in the last snapshot |
| Session ended (G1) | No sheep; the tufts have grown tall | `pose: ended` | SessionEnd, or the item's session is not running |
| A helper finished (E1) | A sheep trots out past the right edge | `moment: leave` | The helper count fell |
| A helper started (E2) | A sheep walks in from the right | `moment: enter` | SubagentStart, or the helper count rose |
| A tool failed (I1) | The sheep stumbles once and carries on | `moment: stumble` | PostToolUseFailure |
| A tool was denied (J1) | The sheep walks into a fence and bounces back | `moment: bump` | PermissionDenied |
| A coffee (AGENT-COFFEE-01) | A stain sinks into the edge, the grass carries it, and the sheep runs at three times its pace | `moment: coffee` | The person gave the agent a coffee |
| Tasks done (K1) | One flower per finished task at the right end; the newest opens | `tasks: { done, total }` | TaskCreated, TaskCompleted |
| Another model (L1) | The sheep wears a small bell | `bell` | PostModelSwitch |
| In a worktree (M1) | The sheep grazes inside a small fenced pen | `pen` | The session's working directory is a Claude worktree |

When several apply, the item's own sheep shows the first of gate, asking, fallen, a box's wait
(BOX-MAP-08), shearing, command, asleep, grazing; ended and the pinwheel apply only when none of those does and
the item is not working. The pinwheel, the flowers, the bell and the pen compose with the
pose where a sheep stands or walks; the moments play once on a grazing card. Only the item's
own sheep, the first paddock, changes; the helpers' sheep graze. Amber is used for the gate
alone and nothing is red. The flowers take at most a third of the edge (12 px each) and the
sheep keep to the rest; the pen is at most 68 px of the first paddock. The gate, the pen,
the pinwheel, the fence, the wool and the twitching leg rise above the sheep's 8 px: a card
whose text comes within 12 px of the bottom edge shows the pose without them. A glint card
shows none of this, and a card that is not working and has no room shows no mark. Reduced
motion and Undermap show each pose's resting frame and play no moment. The accessible name
and the tooltip say the state in words: “Needs your permission”, “Waiting for your input”,
“Stopped with an error”, “Compacting”, “Working, running a command”, “Idle, 1 background
task running”, “Session ended”, with “, 3 of 5 tasks done”, “, on another model” and
“, in a worktree” appended where they apply. The mark replaces the
spark pip on cards only; the spark stays the Working mark in rows, counts, plates, the
Atlas and the far-zoom badge. Keep explicit “Working” text beside the short summary where
the size supports one. CSS animations set up once on the map draw all of it: there is no
per-card timer or canvas, no rim and no surface tint; a card reads its own layout once when
it renders to know whether the sheep has room. A working far-zoom icon leaves
out its sub-pixel stepped edge, and tier marks get their dark keyline from the glyph's own
stroke rather than a filter, so a 500-item map pans as before. The mark never intercepts the
pointer, the resize grip or the “+” handle, and never covers the card's text, the corner
slot or the reason line. It is not drawn on an expanded view; it pauses behind an open item and
under a mute cover, is skipped off screen, and stands still (tufts and a standing sheep, or
tufts alone on a card too small for one) with reduced motion and in Undermap.

**Working animal:**
Settings → Map → Working chooses the animal for every card's mark: **Sheep** (default) or
**Raccoon** (`workingMark.animal`). A change applies to every card at once, without a reload,
and is part of the settings MCP reads and writes. A plugin package may preset it (target `app`,
plugin API 1.3): once per workspace, only while it is still the default. The raccoon is 9×4 pixels in three tones,
its grey fur (legs included), a dark band over the eyes with dark tail rings, and pale ear
tips and muzzle; light note papers draw it dark like the sheep. Each pose keeps the sheep's
beat, place and words: it forages the tufts with the same bite and regrowth, its swathe two
pixels wider; it rattles the amber gate; it faces out and blinks; it lies on its back with a
leg twitching; while compacting it washes its paws, two `--act-info` drops rise, and it carries
on; it pushes a small trash can for a command; it sleeps curled up under the z. The bell, the
pen, the tall grass of an ended session, the pinwheel, the flowers and the moments are the
sheep's. A raccoon needs a 50 px paddock instead of 44 px, so a card fits fewer of them; with
Sheep chosen every number above is unchanged. **Helpers** (Kits / Same size, default Kits,
`workingMark.helpers`) is shown only while Raccoon is chosen: kits are 7×4, so a helper's
paddock has two more places to stand. Reduced motion and Undermap show each raccoon pose's
resting frame as they do the sheep's. **Show a box's waits on the card's edge** (`workingMark.boxWaits`,
**on by default**, saved only once switched off) draws an agent's box's waits with the chosen animal on
the card's edge and in the opened agent (BOX-MAP-08); off, cards, clouds and the view are as without it.
Agents/terminals show a very short activity summary. Reduced-motion
preferences retain the still tufts and sheep and other working cues but disable motion
and shorten/skip camera transitions. Keyboard focus and action alternatives must
support opening, moving, connecting, and managing items.

**CARD-CUES — Card status cues.** A card's status cues keep a fixed priority (the
plugin's order). A cue label is never cut to a stub: each shows its full label, its
leading count (“3” with the comment glyph), its leading whole words and “…”
(“Validated…”, never inside a word, at least five letters, or two Chinese, Japanese or
Korean characters, and never ending in a bare number, so never “A…”, “Auto…” or “1…”),
or its glyph alone; the full label stays in the
tooltip and accessible name. A cue that shows no words shows its glyph, even where its
type draws another mark before its label (the rollout's jobs summary). The row measures
the labels in its own font against its own width: every cue starts at its smallest form
(count or glyph), then, first cue first, each takes the widest form that still fits, so
a later shorter label uses width an earlier longer one could not; a row that gets wider
or narrower is fitted again before it is drawn, and every row is fitted again when a font
finishes loading, so for a frame after a font swap a row may still show its earlier
forms. The reference,
open counts and the queued mark keep their own width first. On a card whose row stays one
line (pull request, Linear, agent items) the Needs me reason leads the row and takes what
the cues' smallest forms leave of its line, ending in “…” where it is longer. A type may
let its row wrap and give one cue a line of its own in its stylesheet (the rollout's
third cue under a hairline); that cue is fitted alone against the row's width, so it too
shows whole words or its glyph. In such a row a Needs me reason has the first line to
itself and ends in “…” after a whole word where it is longer; the other cues follow on
the next line, fitted against its full width, and the cue with a line of its own comes
last and shows only where the card has room for all of it, never cut through. Without a
reason a rollout card shows its state cues on the first line and its third cue on the
next. A card whose cues fit is drawn exactly as before. The type
eyebrow is dropped on cards shorter than 80 px. A collapsed card's title takes every
line the card has left under its other rows (type eyebrow, summary, fields, status
cues) and only the last line that fits ends in “…”; it never shows fewer than two
lines where it showed two before, and a short title is unchanged. Summary and field
rows keep their own clamps, and text never changes a card's footprint. The count is
measured only when what the card shows or its size changes, never while panning;
while a card shrinks between zoom levels its title keeps two lines, and compact and
far-zoom cards are unchanged. Rows a type marks as tight keep their single line.

**VIS-04 — Hover feedback.** Hovering an item or project bubble visibly highlights
it in the restrained Minecraft-inspired visual language: a crisp stepped pixel
outline and a slightly brighter beveled edge/surface. Preserve the type's color cue,
readable text and status indicators. Keep hover distinct from selection and provide
equivalent visible keyboard focus. Clear pointer highlights/line emphasis on exit;
mouse focus must not retain keyboard inspection. Hover and keyboard inspection
never enlarge items or reveal a temporary content preview. Keep the saved map
footprint and content stable, including while zooming. Do not mount live content,
start sessions, fetch providers or reflow neighbors on hover. A real pointer
departure or pan clears inspection; zoom must not leave stale emphasis behind.
Use a quick restrained color transition, with no soft glow or bounce; reduced
motion skips it. Do not repeat an item title beneath it on hover/focus or in a
native title tooltip. Keep its name in the bubble and accessible label; connection
meaning and attention hints remain.

**VIS-05 — Direct map item resizing.** Resize individual items continuously by
dragging a small pixel grip at the bottom-right of their map bubble. The grip
appears on hover or keyboard focus, with a diagonal resize cursor, once zoom shows
item details. No right-click Size submenu. Keep the visible top-left corner fixed
as the bottom-right follows the pointer, accounting for semantic zoom and camera
scale. Connections, neighborhoods and displaced neighbors update during the drag;
commit the new dimensions and collision-safe positions atomically on release.
Escape, pointer cancellation or window blur discards the transient preview. The
grip supports arrow keys (8 world pixels; Shift for 24). Resizing does not open,
drag, connect or edit the item; suppress camera zoom during the gesture.

Preserve native defaults exactly: agents/terminals 240×112, PRs 200×84, Linear
240×64 (48-pixel compatibility floor), to-dos 220×48, notes 160 wide (S/M/L 160/220/300, height from their text) and box badges 48×48. See the complete
[type/content matrix](item-map-sizes.md). Settings → Items → [type] retains the
supported preset dimensions, default tier and Reset map sizes; Claude/Codex remain
independent groups. A preset may show the type's own map view under the title
(`nodeView`), as the large Text file card does (RES-12): it is drawn only at that
size, only while the card shows detail, and is not interactive. Existing saved tier choices keep their effective dimensions.
New custom dimensions persist on each map alias independently of its resource,
other aliases and expanded-view preferences. Custom dimensions take precedence
over preset dimensions. Settings saves still resolve growth collisions atomically;
Cancel changes nothing. No startup layout rewrite or destructive migration.

Content follows the largest supported preset that fits the custom dimensions,
falling back to its smallest presentation. Only saved summaries and declared public
fields appear; no provider fetch or model call is triggered by sizing. Larger
notes are wider (a note never resized grows with its text, 3–14 lines; dragging its grip gives it any width and height within the item limits, which it keeps whatever its text, the top-left corner staying put; text that does not fit fades with a “+ N lines” control that expands it in place); larger PRs show status/repository/number. To-dos keep
one editable line (Small presentation, at most 72 pixels tall), and boxes remain
compact badges (32–96 pixels per side). Other types use their declared minimum
footprint and a maximum of 640×480. Validate limits in the renderer and shared
UI/MCP command. Projects retain their neighborhood title, with no resize grip.

Semantic zoom continues simplifying items. Below the readable zoom a note keeps its
paper size and shows its generated title (about 12px on screen) with checklist
progress or a line count; far away it is a paper square with the fold. To-dos stay
inline editable. Done items keep their size, grip, content and links; the
struck-through title, the corner check (LIFE-02) and a type's completed icon mark them. Resizing does not change
membership, links, resource data, camera or session identity. Expanded items use
their existing separate view dimensions and have no map resize grip. Legacy tier
commands remain compatible and clear a custom dimension override; unsupported new
choices fail without mutation, while unsupported old tiers resolve to the native
default without deleting saved data.

### Advent calendar

**ADVENT-01 — Twenty-four doors.** From 1 to 24 December a new numbered door, a gift, becomes available each day. The doors
are one list of data in `packages/core/advent/advent.ts` (`ADVENT_GIFTS`): each gift has an id, a title, a one-line description and
a kind, `appearance` (changes how the app looks or behaves and can be switched off on its own) or `activity` (started from a
button). A door's number is its place in the list, so adding or reordering a gift changes that list only. A gift whose
goodie is not built yet is marked not ready: its door opens and names it, and says it arrives in a later build. All 24 are ready: 1
Santa hats, 2 Snow, 3 Christmas tree, 4 Santa’s sled, 5 Christmas plot colour, 6 Advent wreath, 7 Christmas project colour,
8 Christmas outfits, 9 Christmas rail and toolbar, 10 Candy cane cursor, 11 Christmas video, 12 Fairy lights, 13 A Christmas
poem, 14 Cocoa break, 15 Tic-tac-toe, 16 Morning stretch, 17 Cinnamon rolls, 18 Rock paper scissors, 19 Fireplace, 20 Snow
on cards, 21 Fortune cookie, 22 Memory, 23 Snowman, 24 Star and Christmas card. The activities are 11, 13,
15–19, 21 and 22; every other gift is an appearance gift. How each gift looks and behaves, and the calendar on screen, are
specified in [the Advent calendar document](advent-calendar.md), which is newer where the two differ. The Advent Sundays of
a season and the candles they allow are pure functions of the date (`adventSundays`, `lightableCandles`,
`candleRowsShorter`).

**ADVENT-09 — Built in, and removable.** One constant, `ADVENT_CALENDAR_BUILT_IN` (`packages/core/advent/built-in.ts`),
decides whether the calendar exists; with it false the app behaves as if it did not. All of its code lives in its own
folders and touches the rest of the app through a fixed, tested list of seams; how to remove it, and what happens to its
saved data and items, is in [the Advent calendar document](advent-calendar.md) section 6. With the calendar off, out of
season, or a gift not in effect, the calendar costs nothing per card, per link or per frame and writes nothing (ADVENT-G9).

**ADVENT-02 — The season.** Dates are local. In December door *n* is available from the start of day *n* (days 1 to 24);
after the 24th all 24 stay available until the end of 31 December. From 1 January to 30 November the calendar shows
nothing and no gift is in effect: no present, sheet, Christmas menu, snow, hats, outfits, colours, garlands, cursor, lights,
wreath or greeting; the Advent item types are not drawn or offered; the cocoa reminder is paused. What the person made is
kept (ADVENT-G4). Settings has no Advent Calendar entry then; it comes back on 1 December. Opened doors are remembered per
season, so each December starts closed. The date comes from an injectable clock: a desktop test run shows no calendar
unless it pins a day with `ACT_TEST_ADVENT_DATE=YYYY-MM-DD`, so screenshots do not depend on the month they run in. The calendar notices a new local day at midnight and when the window comes back or the system wakes (ADVENT-G9).

**ADVENT-03 — The calendar on screen.** As ADVENT-C1 … C5 in [the Advent calendar document](advent-calendar.md): while the
calendar is on and in season, the tool rail ends in one more slot, after Settings and without a number key, holding a closed
16×16 pixel present with the latest closed door's number (none once every door is open) and a count mark in
`--act-advent-red` with every door up to today that is still closed, today's too (none once all are open); its tooltip reads `Advent Calendar · door n[, m earlier doors closed]`. A click opens the door and at
once shows the calendar sheet beside the rail (the 24 doors, the selected gift with On / Turn off / Settings or Start / Later, and
the earlier doors still closed). The lid follows the sheet: it lifts in four steps over 0.7 s as the sheet opens, from the
slot or the map menu, stays up while it shows, and comes down when it closes. The slot shows wherever the rail does, also on the Undermap and while an item is open, and docks with it. Only
Settings → Advent Calendar switches the calendar off. The map's right-click menu has **Christmas** with a tick per opened gift
marked for it and **Open Advent Calendar**, which shows the sheet at the slot. Nothing of the calendar sits at the top right
of the map; the bottom left is kept for the wreath.

**ADVENT-04 — Starting a gift.** An activity's **Start** runs the gift through its entry in the renderer's gift registry
(`ADVENT_GIFT_MODULES`): its own start, or the shared gift window (ADVENT-G7). An activity without either shows no Start and
says it arrives in a later build. A door that is not ready says so in the sheet. The video gifts (11, 17, 19) start on their own: they add or
reopen a Video item that keeps its day as `adventDay`, and its view shows a `Day n` chip and "From the Advent calendar"; the
others open the gift window.

**ADVENT-05 — What the calendar keeps.** Settings hold `advent`: `enabled`, the opened door ids per season (keyed by the
year of its December), the ids of gifts switched off, and `giftOptions`: each gift's further choices by gift id (such as
whether the tree's lights twinkle, or the candles lit today; the season the cocoa reminder was added in and whether the gift
paused it, `cocoa-break: { added, paused }`; the day's fortune and the fortunes seen, `fortune-cookie: { date, fortune,
seen }`). Settings saved before the calendar existed read it on, with nothing
opened or switched off; ids this build does not know are kept. Setting: Settings → Advent Calendar → **Advent Calendar**
(`advent.enabled`), **on by default**: the person asked for the calendar to appear by itself, which the quiet default for
new marks otherwise keeps off.

**ADVENT-06 — Switching gifts off.** Settings → Advent Calendar (ADVENT-C4), an entry only in season, has the calendar's switch, then **Opened
gifts**: one row per opened appearance gift, `DAY n` in Advent red, its title, description and switch (or "Arrives in a later
build"), followed by the further switches the gift adds; one row naming the opened activity days; and a line that counts the
doors still closed and still to come without naming a gift. With the calendar off the gift rows are disabled. A gift is in
effect while the calendar is on and in season, its door is opened this season, it is ready and its switch is on (ADVENT-G4);
each appearance gift is on once opened. The map menu's Christmas ticks and the sheet's Turn off write the same switch.

**ADVENT-07 — Day 1, Santa hats.** As in [the Advent calendar document](advent-calendar.md): every walking sheep,
raccoon and kit on a working card's edge wears a floppy Santa hat, three pixel rows (`SANTA_HATS` in `grazing.ts`) in
`--act-advent-red` with a `--act-advent-snow-hi` brim and pompom trailing back, following its place, facing, stumble and
bounce. Posed and sleeping animals keep it on their head row: standing at the gate or being shorn (a row lower while shorn),
asleep (a row lower), facing out (`FRONT_HAT`, seen from the front); on its back the hat lies upside down on the grass beside
it. An ended or idle mark has no animal and no hat. No change to layout, hit area or label.

**ADVENT-08 — Day 2, Snow.** Square 2 or 4 px flakes in `--act-advent-flake` fall over the ground and the links, behind the
cards: about one flake per 9,000 square pixels of map view, at most 200, 10–22 px a second with a slight sway, at most 30
frames a second. One canvas in the map's viewport between the links and the cards (React Flow's edge label layer), kept over
the visible map; project titles, plot signs and cards stay above it; no layout, and the canvas takes no pointer events. A pan carries the flakes with
the ground, drawn again in the frame of the pan, and a flake that leaves one side of the window comes back on the
opposite side; a zoom leaves them where they are on the window. None on
the Undermap, while an item is open or while the window is hidden; under reduced motion a few big flakes lie still.
The snow meets the pointer while it is over the ground or a link; over a card, a title or anything else above the snow the
flakes are behind it, so they ignore it there. A falling flake that would pass over the cursor that shows is pushed sideways
around it, starting 8 px before it reaches it and keeping 1 px off it, at most 120 px a second, never upwards, and falls
on. The cursor is the one the map shows on that target (`cursorOver`), each a convex outline from its hot spot
(`SNOW.cursors`): over the ground the open hand (`cursor: grab`, and `grabbing` while the map pans), about 16 px with the hot
spot in its middle, or the candy cane while that gift draws there and the map is not panning, its drawn cells, about
32 × 28 px from the hot spot at its tip; over a link the arrow, about 12 × 18 px from its tip, also while the cane draws,
since the cane is not shown over links. A link drawn by hand shows the pointing hand, and a held mouse button the closed
fist; the snow uses the arrow's outline and the open hand's there. A flake goes round on its own side
of the outline unless that side lies past the edge of the window. While a pile lies on the pointer, falling flakes go
around it too.
Once the pointer has stayed within 3 px of where it stopped for 0.6 s it rests: small (2 px) flakes that reach its top
settle on a base of six 2 px columns on the cursor's topmost row, starting 6 px left of the hot spot on the hand (its
fingertips, 8 px above the hot spot) and 4 px left of it on the arrow and the cane (their tips), at most 6 of them; a settled flake rolls one column
a frame towards a neighbouring column more than 2 px lower, and off the base's end unless it lies on the base, so the pile
is a small heap at most about 8 px high. Big flakes go around. While the pile has room, a small flake that is within 48 px
above the base and 28 px beside it is steered towards a column of its own (from its sway phase) at most 15 px a second, its
sway kept, so the pile catches what falls close to it and nothing further away; the snow elsewhere is unchanged. At this
density a pile fills slowly: measured over 100 seeded runs (1200 × 780 view, pointer at 600, 600), under the open hand the first
flake settles after a median 9 s (worst 46 s), three after 33 s (worst 93 s) and the full six after 72 s (worst 170 s); the
arrow and the cane are within a few seconds of that; 15 s after the pointer came to rest, the falling snow above it is no denser than anywhere else. While the
pointer trembles within its 3 px, the pile and the outline stay where the rest began, up to 3 px from the tip. A change
of the map's size starts the snow again, and a pile goes with it. When the pointer moves more than 3 px, leaves the ground or the window, the settled flakes fall on from where
they lay; they are the same flakes, so the count stays as above. A pan lets them fall on from where they lay on the window
(they do not go with the ground first) and starts the rest delay again; the still pointer stays in the flakes' way. A card
brought under a still pointer by a pan, or placed there, counts once the pointer moves; until then a pile may gather behind
it, out of sight. A zoom keeps the pile. No pile forms where it would reach above the top of the
window. Two passive window listeners, one for the pointer's moves and one for it leaving the
window, follow it while the snow falls and go with the snow (`followPointer`). The map's place on the window is read when
the pointer comes onto the ground or a link from elsewhere, never on a move over the ground or on a frame. Under reduced
motion there are no listeners, no going around and no pile.

**ADVENT-D03 — Day 3, Christmas tree.** As in [the Advent calendar document](advent-calendar.md): an item type
(`advent.christmas-tree`, package `advent`) that stands on the map as a block-built pixel tree with no card face
(`appearance.sprite`), and opens into its decorating view. Its decorations are its data, `decorations: [{ kind, x, y }]` in
tree pixels, at most 80 placed from the view; entries of kinds this build does not know, and keys it does not know, are kept
and not drawn, so an older build loses nothing. The type names its gift (`advent: { gift: 'christmas-tree-item' }`): out of
effect its items are not drawn and the type is not offered, and they come back unchanged. Opening the door places one tree
beside the middle of the view unless the map has one.

**ADVENT-D04 — Day 4, Santa's sled.** As in [the Advent calendar document](advent-calendar.md): an item type
(`advent.sled`) standing on the map as its 62×22 sprite (`appearance.sprite`), brought by `santa-sled` (ADVENT-G4). A
click on it, or Enter while it is focused, drives it instead of opening it; the map's sled layer under the cards draws it
while it moves, steers it with the arrow keys and W A S D at 110 map pixels a second without panning the map by key, takes Q and E so they do not zoom it, pans
the map to keep it 40 px inside the view, and parks it on Escape, Park, a click outside the bar, the window losing focus
or an item opening, saving its place with an ordinary move and its facing in `facing`. Its menu has **Remove sled**,
the type's `archiveLabel`. Opening the door parks one sled at the lower left of the view unless the map has one.

**ADVENT-D08 — Day 8, Christmas outfits.** As in [the Advent calendar document](advent-calendar.md): the working
animals keep their rules and wear outfits (`OUTFITS` in `grazing.ts`): a sheep the Santa hat or a gift sled by the item's
seed, a raccoon a tree on its back and the present it pushes while a command runs, a kit a red scarf; the tufts get a snow
cap. With Day 8 in effect the outfits take the place of the Day 1 hats. No change to layout, hit area or label.

**ADVENT-D23 — Day 23, Snowman.** As in [the Advent calendar document](advent-calendar.md): an item type
(`advent.snowman`) standing on the map like the tree (`appearance.sprite`), brought by `snowman-item` (ADVENT-G4); it keeps
no data of its own and accepts whatever a newer build adds. Opening the door places one beside the tree unless the map has one.

**ADVENT-D24 — Day 24, Star and Christmas card.** As in [the Advent calendar document](advent-calendar.md): once per
tree (`christmasEve`), the silver star and a string of red, blue, violet and white lights arrive as ordinary decorations,
and the star joins the tray; a click on a tree's star opens the Christmas card beside it. Setting: Settings → Advent
Calendar → **Tree lights twinkle** (`advent.giftOptions['star-and-card'].twinkle`), **off by default** (a moving mark, so
quiet by default). Opening the door opens Day 3 with it, so there is a tree. Its sheet entry has **Show the greeting
again** (ADVENT-C6).

**ADVENT-C6 — The Christmas greeting.** As ADVENT-C6 in [the Advent calendar document](advent-calendar.md): on 24, 25 and
26 December, once a local day, while the calendar is on, the first time the map shows (no item open, not the Undermap, the
window shown), "Merry Christmas, have a nice time with your family!" in large pixel lettering between two garlands, with
drifting silver stars and flakes, for ten seconds and a four-step fade; a click or any key sends it away and does nothing
else. Setting: Settings → Advent Calendar → **Christmas greeting** (`advent.giftOptions['christmas-greeting'].off`), **on
by default**: the person asked for it to appear by itself. The Day 24 entry of the calendar sheet shows it again.


## 4. Data, links, status, and lifecycle

**DATA-01 — Separate identities.** A project, resource, map node, explicit link,
provider connection, execution workspace, and runtime session are distinct.
Moving or aliasing a resource does not clone its external object or running process.
An item can have one project membership or be floating. Membership is independent
of informational/context links.

**DATA-02 — Project working directory.** Projects have an optional local working
directory. Every new item with a working-directory input copies it as an editable
default, including Claude, Codex, Terminals and skill runs. Plugin metadata declares
this default so future types share the same behavior. UI and MCP use the same
default when the directory is omitted; explicit choices take precedence. The chosen
directory is saved with the item/launch. Changing the project or membership later
does not move existing sessions or retarget a retried launch. Resume/reconnect uses
the session's saved/native directory. When neither the input nor the project names
a folder, a new launch uses the global default (SETTINGS-WORKING-DIRECTORY) if it
still exists, then the most recent launch folder; only with none of these does it
require selecting one. The same order prefills UI forms and applies to MCP/agent
creation that omits the directory. Managed review workspaces remain owned
by their review run, which has no user-selectable working-directory input.

**DATA-02a — Recent working directories.** Each successful new Terminal, Claude,
Codex or skill launch records its real path in a durable most-recent-first list of
10 distinct folders (SQLite, survives restart). Resumes and review workspaces do
not add entries. Listing drops
folders that no longer exist. The desktop bridge exposes only the paths. Every
working-directory field (new Agent, Terminal, skill run, project settings and the
global default) is one shared field: type any path, pick from the labelled project
default, global default and recent folders, or **Choose folder…** for the native
dialog. New-launch forms prefill the project folder, then the global default, then
the most recent folder.

**LINK-01 — Relationship meanings.** Informational links connect related objects;
directed context links target an item whose plugin accepts context. Direct sources
remain identified separately. Agent context is centered on the agent item: a
parent-first inventory of items connected to it, directly or through other connected
items, so an attached PR carries its linked reviews, notes and tickets. Its project
contributes only its title/summary and a short title-only list of other members as
background; archived and Undermap items are excluded. The opening "What next" turn
orients on this connected work. Informational relationships are
background, not permission to act. Do not traverse unrelated projects by membership
or map proximity. Preserve link kind/direction and show cross-links explicitly.
New connections automatically give context whenever an endpoint accepts it. Prefer
the drop target when both do; if only the drag source accepts context, reverse the
arrow to point toward it. Use an informational link only when neither endpoint
accepts context. Dropping onto an existing item saves immediately, without a
relationship menu. Plus-to-create uses the same rule for the selected/new or resumed
item; the keyboard alternative chooses the other endpoint and a kind (Context,
Reference or Blocks), defaulting to what a drop would make. Its endpoint is a
searchable combobox grouped by project with item icons, the chosen or browsed target
gets the hover ring, the dialog opens clear of both endpoints and the map chrome,
and Kind is a segmented control with a one-line meaning for the selected kind. Duplicate,
self-link, stale-state and cardinality errors reject the operation without silently
falling back to information. Preserve the meanings of existing saved links and
explicit links supplied through shared commands/MCP.

**LINK-02 — Cardinality.** A plugin declares `one` or `many` distinct partners;
`many` is the default. Validate
both endpoints, both directions,
both link kinds, and all aliases of a resource. Several link kinds to the same
partner still count as one partner. Project membership is excluded; links to
archived/done resources still count. Reassignment requires removal/replacement
of the existing connection and cannot silently discard it.

**LINK-03 — Connection display and removal.** At every zoom, show explicit item links only. Project membership is conveyed by
the outline and title, without lines to a central project anchor. Draw connections
as direct straight lines between the facing boundaries of the displayed bubbles,
following their center-to-center direction. Do not route through fixed left/right
ports or add elbows/detours. Context arrows point toward the receiving item;
reference lines stay undirected. Endpoints follow moving
or resized/compact bubbles without crossing their content. Preserve the wide
interaction area and existing link meaning. When a project has more than 12 links
(counted per endpoint project), its non-blocking links rest at 35% stroke opacity;
links of the hovered, focused or selected items return to full strength, and
inspection still mutes the rest. Blocking links never fade, and sparse projects
keep full-strength links. A user can right-click an explicit line to remove it, with a wide hit area and an undo action.
Removal preserves both items and membership and is also available through MCP.

**LINK-05 — Hover links.** A link may be saved with `reveal: "hover"`
(`link.save`, creation connections and MCP). It keeps its kind, direction and meaning, so a
hover context link still gives context, but the map draws it only while it is revealed:
either end is hovered, keyboard-focused, selected (Shift-click or marquee) or open; the
link itself is hovered, keyboard-focused or highlighted; or a menu for the link or an end
is open. Otherwise it is transparent and takes no pointer events, on the map and in the
Undermap alike. Moving the pointer from an end onto the line keeps it shown, so its menu
(Make blocking, Remove connection) stays reachable; it also keeps its place in the tab
order and shows on keyboard focus. Hover links do not count toward the dense-project
resting threshold (LINK-03). Plots still group their ends (MAP-24), plot signs still avoid
them, and the Atlas draws no links. Rollout validation links use it (see Rollout observation, Trigger validation and Start a new agent);
schema 26 marks those saved earlier: each context link labelled “Validation” with a rollout
at one end. Every other existing link stays drawn.

**LINK-06 — Implied connections.** When A connects to B and B to C, the map
leaves out the line from A straight to C: the path already shows it. Only drawing changes;
the link stays saved, and agent context, blocking, plots (MAP-24), MCP and everything else
that reads links see it as before. A link is implied when a path of two or more other
drawn links joins its ends. A blocking link needs a path of blocking links that follows its
direction (A→B→C implies A→C, not C→A). A reference or context link takes a path of any
kinds: context links in it follow their direction, reference and blocking links count both
ways. So two pull requests in a blocking chain keep one line to the agent that made both,
and a reference or context path never hides a blocking link. Hover links (LINK-05) and links
not drawn at the current view (archived, Undermap, covered or dashboard-replaced ends) are
no path; implied links still are, so a longer chain hides every shortcut along it. Later
links are tried first and each one hidden stays a path for the rest, so in a cycle or
between two equal paths only one link goes and the same links always give the same lines.
An implied link is revealed exactly like a hover link (either end hovered, focused,
selected or open, the line itself, its menu) and does not count toward the dense-project
threshold (LINK-03). Removing a link of the path, or an end leaving the view, draws the
implied line again. The result follows the set of drawn links only, never the camera or
item positions. Settings → Map → Connections → **Hide implied connections** (on by
default) turns this off and draws every link.

**LINK-07 — Hidden items.** A first-party service may keep an item it starts
off the map while it works (`hiddenAt`, with a short `hideLabel` such as “validation agent”
naming it in menus). A hidden item is live: its session runs, it reports through its launch
binding, its links stay saved and its agent context, MCP reads (`workspace_read` lists it
with `hiddenAt`) and connected-agent lists see it as before. Only the map leaves it out: no
card, no line to or from it, no obstacle for placement, layout or overlap repair, no path
for implied links (LINK-06), no part of a project's activity or Needs me, no member of a
plot, not counted in any count the map shows (a plot's name and sign, a project's
dashboard, the Undermap count), and no notification. Hidden is not archived and not below: nothing pauses. The item menu of
anything linked to a hidden labelled item offers **Show <label>** (the most recently hidden
one, also when it was archived meanwhile); choosing it clears `hiddenAt`, restores it from
the archive if needed, places it beside the item the menu belongs to by the shared
in-context placement (MAP-14) and flies the map to it with it selected. An item with a
`hideLabel` on the map offers **Hide <label>**. Archive lists a hidden archived item and its
Restore shows it. Hiding and showing (`node.hide`, `node.show`) and creating an item hidden
are human-only: agents are refused. The flag is an optional field, so no migration.

**LINK-04 — Blocking links.** A `blocks` link is directed: its source must be
finished before its target (e.g. one PR must merge before another). Create one in
the keyboard connection editor (Kind: Blocks) or turn any link blocking from its
menu (right-click or Shift+F10 on the line: Make blocking, which names the
direction; on a blocking link: Make normal, Reverse blocking). MCP agents use
`link.save` with kind `blocks`; unknown kinds are refused. Self-links (including
aliases), a second blocks link for the same pair and cycles are refused with a
reason (“A already blocks B, through other items. This would create a blocking
cycle.”); a pair may also keep a context or informational link. A blocker is
**resolved** generically, never per type: the item is marked done, archived,
deleted, or its plugin indicator reports the finished stage (a merged or closed
PR, a done or cancelled ticket, a passed rollout). Agents and terminals have no
finished stage, so they block until marked done. An unresolved blocking line is
dashed coral with a stop bar across the blocked end; once resolved it turns
dotted, grey and dim. Hovering or focusing it outlines both items and the tip
says “A blocks B” (· resolved). A blocked item shows a small coral stop badge
whose tooltip and accessible name read “Blocked by #64 Thumbnail refresh loop”
(plugins may declare a short reference such as `#{number}`); its full view
header lists “Blocked by” chips that go to each blocker. When the last blocker
resolves the badge disappears and a quiet notice says the item is unblocked; it
never raises Needs me. Agent context entries carry `blocks` / `blockedBy` facts
(resolved blockers marked); a blocking link or a blocker's resolution changes the
context material, so it is offered again.

**STATE-01 — Independent dimensions.** Keep observed activity, connection state,
attention, and user lifecycle separate. An archived item can still have a running
process; marking done is a user decision and provider refresh must not undo it.
Unknown/disconnected observations must not be presented as confirmed completion.

**STATE-02 — Needs me.** This is the only attention concept. Finished agent turns,
completed reviews, waiting agents, errors requiring action, newly assigned PRs,
PRs whose current head commit has failing checks (PR-05) and rollouts whose current
validation failed or has concerns contribute unread reasons to it. Count a resource
once even if it has aliases or multiple reasons. Project/global rollups exclude
archived items and expose why attention is required. Viewing a waiting agent does
not satisfy its input request. New attention on a done item must still be discoverable.
A single Needs me control opens a live list of deduplicated items and their reasons;
choosing one zooms to the item and opens it. The list closes from its X, Escape, its
button or a right click on the map (MAP-21), not from a left click on the map. **By default opening never marks attention seen**: not from this list, the map (click, Enter, double-click), a completion
notice, a native notification, a dashboard row or a provider page link. **Per item
type, opening can mark it seen**: Settings → Notifications has one group,
“Opening an item marks it seen”, with a checkbox for every registered item type
(built-in and installed, sorted by name, with All / None), all off by default and saved
as `notifications.seenOnOpen` (item type ids; ids of types no longer installed are kept
and ignored). This is the only place the behaviour is decided: there is no per-item or
per-project toggle and item packages do not choose (`manualAcknowledge` stays inert).
For a checked type, a person opening an item of that type sends the same
acknowledgement as Mark seen, aliases included. Opening means any of: card click,
Enter, double-click, the item's open icon, a Needs me row, a dashboard row, a
completion notice, a native notification click, Open in the item menu, a link to the
item from another view, inline editing of an inline item, and the item's web page
(“Open on …”, double-click-to-web, browser-activated types). It applies only while the
ACT window is focused and visible. An open made while the window is in the background
(a notification click arrives just before focus) is acknowledged when the window
gains focus, provided that item is still open and no newer attention arrived in
between; otherwise it stays unread. Never acknowledging: the hover preview, “Show on
map” and opens the app makes on its own. Attention that arrives for the item open
in the focused, visible window is acknowledged as it arrives, for every item type and
whatever this setting says: the person is looking at it, so it never enters Needs me
(it is listed under Earlier). An item that was already waiting when it was opened is
left alone, and nothing is acknowledged while the window is in the background. For
checked types Mark seen therefore does not appear after opening; for unchecked types
it appears as before. Without this setting, Needs me
clears only through an explicit acknowledgement: the labelled “Seen” button inside
the list row (dismiss without opening), a middle click on the item's map card or its
list row (also without opening in the app; an item with a web page opens there, see
MAP-WEB-MIDDLE-CLICK; ignored for items not in Needs me), a middle click
inside the open item's frame (it stays open; links keep their own middle click), or **Mark seen** in
the expanded item's frame bar. Mark seen is a pixel check icon button immediately left
of the close X, the same size, in the Needs me button's amber ink, fill and edge, named “Mark seen” with the tooltip “Mark seen (remove from Needs me)”. It
appears for every item frame (provider views with the shared header, agents and
terminals) only while the open item or one of its aliases is listed in Needs me,
sends the same acknowledgement as Seen, then hides. It is a fixed control like the
X and never folds into More actions. **Close and keep in Needs me** is its counterpart
for the checked types: when, and only when, opening the item acknowledged its entry, the
same slot holds a pixel close X with the tier mark of that entry in its corner, in the same
amber, named “Close and keep in Needs me”. It closes the item and puts back exactly the
cycles the open acknowledged (`attention.restore` names their versions, as
`attention.acknowledge` does); a newer cycle, a reason that has since cleared, or
closing with the plain X ends the offer, and nothing else changes. **Close and mark seen** sits
immediately left of Mark seen whenever Mark seen shows: a pixel close X with a check in its corner, in
the same amber, named “Close and mark seen” with the tooltip “Close and mark seen (⌘E)”. It sends
the same acknowledgement as Mark seen, then closes the item; **⌘E** does the same. Seen/Mark seen clears that
resource from the list across aliases, not its underlying input request, error,
process or user-done status. Persist the read state across app restarts. A later
completion or new attention event makes it unread again; unchanged polling and
replayed completion events do not. A delayed acknowledgement must not clear
attention that arrived after the user saw the entry. Unread results remain
discoverable even if more work starts. Pixel indicators and project/global counts
use the same unread state, including compact/done items.

**State language (Ladder, with Frame + underline).**
Needs me stays one list with one Seen; its reasons fall into three **tiers**, a display
grouping and never a second concept. The mapping is one constant next to the reasons
(`attentionTierOf` in `src/graph/attention.ts`) and every surface reads it:

| Tier | Meaning | Reasons | Shape | Card frame | Counted |
| --- | --- | --- | --- | --- | --- |
| Asking me | Something is stopped until I act | `input` (question, permission, rollout gate, job approval), `error` | Bright diamond | 2 px, bright amber when neutral | Yes |
| My turn | Work waits on me; nothing is stopped | `review`, `assigned`, `checks-failing`, `comment`, `validation` | Amber triangle | 1 px, amber when neutral; 2 px when it went well | Yes |
| Finished | For my information | `finished`, `approved` | Dim dot | 1 px, dim amber when neutral; 2 px when it went well | No |

An item with several reasons takes its highest tier. Every card in Needs me wears its tier's
frame in the colour of its corner mark (Outcome, below): green when it went well, red when it
went badly, the tier's amber otherwise. A green frame is 2 px in every tier, as wide as the
amber one of Asking me, on the card and as a far-zoom icon's ring. Earlier and seen items have no frame, nor does a card
under a muted project's closed cover. An item that draws itself instead of a card has no frame,
only the corner mark.

**Outcome.** Beside the tier, each signal has an **outcome** that says whether what raised it
went well: **good** (“Rollout finished”, “PR approved”, “Agent finished”, “Review loop clean”,
“Auto deploy done”), **neutral** (questions, permission, gates, assignments, comments, reviews
ready to read, “Validation found concerns”, “Rollout cancelled”) or **bad** (“Rollout failed”,
“Validation failed”, “Agent hit an error”, “Terminal exited with an error”, “Checks failing”).
A source whose reason can mean either sends the outcome with the signal, stored and carried
exactly like its note (`attention.set` `outcome`, `node.update` `attentionOutcome`, snapshot
`attentionOutcome`; kept per source in `attentionOutcomes`); it is never guessed from the note.
A signal without one takes its reason's default from `attentionOutcomeOf`, next to
`attentionTierOf`: `error` and `checks-failing` bad, `finished` and `approved` good, every
other reason neutral. So the rollout connector sends good for a passed run, neutral for a
cancelled or skipped one and for a gate, bad for a failed one; a finished code review and a
workflow review report are neutral (“Review ready” may hold findings), a workflow review
whose /review trigger is unconfirmed is neutral, and everything else uses the default. Data
saved before outcomes existed reads the defaults. Wherever a Needs me reason is shown in
words, the words and the tier mark beside them carry the outcome: the Needs me sheet's
rows, the card's corner mark, reason words and frame, the project column's rows and their tooltip,
a dashboard's Needs me rows and its hover preview, the open item's frame bar, and the reason
in an Atlas item's hover tooltip (its tier words stay amber). Each reason
phrase takes its own outcome (several reasons stay separate phrases joined by a spaced dot);
a tier mark takes the worst outcome (bad, then neutral, then good) among the signals that
give the item its tier. A single reason (a card's second line, a column or dashboard row, the
frame bar) takes the outcome of that first reason. Every surface reads these from the same
functions (`attentionDetails` and `nodeAttention`; `nodeWaitingAttention`, for a seen row that
still waits, runs the same rule over the signals that still wait); none works them out
again. Good draws in `--act-outcome-good`, bad in
`--act-outcome-bad` (at least 4.5:1 on every one of these backgrounds in both themes),
neutral keeps the ink that place had: the tier's amber, or the column's dim reason ink.
A row's own edge follows its mark: a Needs me sheet row's edge on hover and focus, and a
dashboard Needs me row's edge at rest (the slot's `--act-needs-me-edge-good` / `-bad`) and on
hover (the outcome colour); a Finished dashboard row keeps its plain line at rest. A mark that
stands for several items takes one colour by one rule, from `attentionCounts`: the worst
outcome (bad, then neutral, then good) among the items of the tier whose shape it shows. So a
neutral Asking me item and a bad My turn item give a neutral, amber Asking me mark, while the
My turn count beside it is red. This colours the group heading's mark in the sheet, the tier
counts in the sheet title and wherever tier counts are drawn (project column, its tooltip,
dashboards, the Atlas footer, the project plate), the column icon's numbered mark, a
dashboard's plot chips, the Atlas marks (a merged badge and its number too) and its overview
chips, and the rail slot: its shape, fill, edge and number (`--act-needs-me-fill-good` /
`-bad`, `--act-needs-me-edge-good` / `-bad`, the number in `--act-ink-on-outcome` on the
outcome colour). The rail at zero is unchanged. A card's frame takes its corner mark's outcome at rest, on hover
and focus, and as the ring of a far-zoom icon; its width stays the tier's, except that a green frame is 2 px in every tier. A note can be as light or dark as the frame, so its frame has a 1 px keyline just inside
(`--act-needs-me-keyline`). Stay as they were: the words of
group headings such as “Asking me · N” and of dashboard section headings, the frame bar's tier
name, the Dock badge (it cannot be coloured), Earlier entries (history), a seen row that still
waits (dimmed) and a muted project's rows (muted ink). Marks and edges keep at least 3:1, and
numbers and words 4.5:1, on their backgrounds in both themes. The tier's shape and the words
carry the meaning, so the outcome is never the only signal. A count of a green or red tier also
says it in words, from the same aggregate (`attentionOutcomeText`): “went wrong” or “some went
wrong”, “went well” or “all went well”, in brackets after the count, in the rail's title (“Needs me
· 2 asking (some went wrong) · 1 finished (went well)”), in every accessible name built from tier
counts and, heard only by assistive technology, in the drawn tier counts; a neutral tier adds nothing.

The **Needs me number** is Asking me
+ My turn, one resource once, without archived items and muted projects: the rail badge,
the sheet, the Dock badge, the dashboard heading and the mute hint all show that number.
Finished is listed and marked everywhere but not counted, and raises no macOS banner;
Settings → Notifications → **Also count finished work** (`notifications.countFinished`,
off by default) adds it to the number and lets it raise a banner. Seen and Mark seen clear
a Finished entry like any other, and “Opening an item marks it seen” applies unchanged.
The sheet groups its rows under “Asking me · N”, “My turn · N” and “Finished · N” in that
order (Finished says “not counted” while it is not), each group the newest first; undated
rows come last. **Newest first / Oldest first** in the sheet's header flips only that time
order, remembered on this Mac like the folded groups. **Clear all** beside it does what Seen
does on every row the sheet shows (folded groups and a closed Muted line are left alone),
with the same receipts in Earlier.
**Age is text only** (“4h”, from `attentionAt`, recorded when a cycle is raised): nothing
pulses, grows or changes colour with age.

**Marks.** Every tier mark is its 8 × 8 pixel glyph (`asking`, `my-turn`, `finished` in
`pixel-glyphs.ts`); there is no text “!”, and the one umbrella “!” that remains (the rail
at zero, the Atlas column head) is the pixel `bang`. A mark always stands beside its tier
or reason in words, or names both in its accessible name (“Asking me: Needs permission”),
so the tier is never colour or shape alone. On a card the shape sits in the top-right
corner slot (the done check takes that slot only when nothing needs me), the frame repeats
the tier, and where the card has a second line it says the first reason and its age in
words (“Needs permission to push · 1m”): in the summary slot, or in place of the provider
cue labels, whose cues stay as icons. Small cards and icons keep shape and frame only. The
open item's frame bar names tier and reason next to Mark seen. Because a 2 px edge means
Asking me, or in green that something went well, **hover and an open item no longer thicken the edge**: both lift the face and
brighten the edge; selection stays the separate light rectangle.

**Amber is exclusive to Needs me**: `--act-attention` (My turn and umbrella),
`--act-attention-asking` (brighter) and `--act-attention-finished` (dim). Needs me is not only
amber: a good or bad outcome draws its marks, edges and reason words in green or red, and the
rail slot is amber, green or red by the aggregate rule (Outcome above), while nothing outside
Needs me draws amber. Provider cues
that a plugin tones `amber` (Queued, Changes requested, Waiting approval, Updates paused),
stale-data marks, remote-menu marks, the to-do pin and group count and the unblocked
notice draw in neutral or info. A session lost to a restart is not in Needs me: a reboot
or supervisor stop ends every process at once and nothing is wrong with the work, so the
item keeps its unknown activity, shows it has ended and wears a muted grey 1 px frame
(`--act-session-lost-edge`) until it is resumed. A tier on the same item wins. **Wording:** “Needs me” is the one umbrella phrase;
tiers are named “Asking me”, “My turn”, “Finished”, and counts read “N asking · N my turn
· N finished · N working”. “Needs you”, “need you”, “N need”, “N waiting” and “need me”
are retired. A broken provider connection says “Not connected”, never “Needs attention”.
Not built: a “Not confirmed” mark for unknown activity, counting Undermap items, tier
marks on to-do rows, new sounds and the arrival blink.

**NEEDS-ME-AGENT-REQUEST — An agent raises Needs me.** An agent launched from the table puts
a request in Needs me with the MCP tool `needs_me_raise` (`sentence`, `level`, `sound`)
and takes it back with `needs_me_withdraw`. The request goes on the item that stands for the
agent in Needs me, one shared rule (`shownFor` in `src/graph/archive.ts`): the agent's own
item while it is drawn; while the host keeps it hidden (`hiddenAt`), the item it was hidden
for (`hiddenFor`, set from `hidden.for` when the host creates it, or by `node.hide` with
`for` from the host): a rollout validation agent's rollout, a box setup agent's agent item.
That item must be drawn outside a muted project (MAP-25); when it is not, a drawn alias of it
outside a muted project stands in. An agent below the map or archived, hidden for nothing
drawn, in a muted project or of a type the map does not draw now is refused (“nobody would
see the request”), so a request never shows nowhere. No item can be named, and a session not
launched from the table is refused. A validation agent hidden before `hiddenFor` existed is
given its rollout from its saved validation at the next validation pass, unless it is archived:
an archived agent has no session that could raise a request. A validation pass sends at most one
envelope of commands (`MAXIMUM_COMMANDS_PER_ENVELOPE`); what does not fit goes out in the next
pass, in the same order. The tool builds the
shared `attention.set` command with the source `agent-request:<the agent's node id>`
(`packages/core/needs-me-request.ts`), applied as that agent and revision-free like its own
status, so every surface shows it through `attentionDetails` like any other signal, and its
row and notification open the item it sits on. One source per agent keeps it apart from the
item's own attention (a rollout's passed or failed mark) and from another agent's request:
neither replaces the other. The rules below are the reducer's (`checkedAgentRequest`, then `recordAgentRequest`), so they
hold for the tool and for an `attention.set` the agent writes itself, through any transport:
only the agent raises its own request source (the person or the host may clear it); it raises
it only on the item that stands for it, and withdraws it wherever it is. `level` is a reason:
`review` is My turn with a neutral (amber) outcome, for a large piece of work that is done
and worth a look; `error` is Asking me with a bad (red) outcome, for something the agent
watches, such as a rollout, that went wrong and needs the person now; no other reason, no
outcome and no raise as seen. The `sentence` is the reason's words in the Needs me sheet row,
the card, the project column and its tooltip, the frame bar and the macOS notification's body
(where it takes the place of the agent's last line): one plain line, control and format
characters and line breaks turned into spaces except what an emoji sequence needs (a joiner
only between two emoji, tags only in a flag's subdivision sequence of 2 to 6 tag letters or
digits ended by its cancel tag), at
most 3 marks from the general combining-diacritical blocks on a letter (a script's own
marks, such as Burmese or Hebrew cantillation, stay) and at most 8 marks of any kind on one
letter, no trailing period, at most 48 characters as a person sees
them (a joined emoji or a letter with its marks counts once; the note length) and at most 288
UTF-16 code units; an empty or longer one is refused, never cut. Every note, and the sentence of
an agent's stated wait (AGENT-07f), is cleaned and bounded the same way; a longer note is cut. Each
request is a new cycle, so it alerts again even when the last was seen; a new request
replaces the agent's previous one wherever that sits, also on an item it stood for before it
was shown or hidden again. An agent raises at most one a minute, timed by the reducer's clock
(`agentRequestRaised` on the agent's item, not anything the agent sends), except an `error`
right after a `review`, whether that review is still shown or not. It clears as any Needs me
entry does (Seen, Mark seen, opening for a checked type); once seen it does not come back with
the next cycle on the item, such as a finished turn, and it waits nowhere (the project
column's waiting count leaves it out). When the agent is archived or deleted, its request ends
once seen; one not seen yet stays until it is, so an alert raised while nobody looked is not
lost. `sound` is allowed only with an agent's own `error` request; no other source asks for a
sound. **Agent sound:** Settings → Notifications → **Let agents ask for a sound**
(`notifications.agentRequestSound`, off by default). Off: the request's notification
follows Play a sound like any other. On: the notification of an `error` request that asked
for a sound plays the macOS notification sound even when Play a sound is off; it still shows
only when Show notifications and Needs me updates would show it. No new sound is added. A
banner quotes a request, and plays its sound, only when that request raised the alert; a
newer cycle of the item's own, or of another agent's request, is announced in its own words,
which lead the banner's body before older unread reasons.
The shared agent guide (both providers) says to use the tool, if the agent has it, sparingly:
when large work is done, or something watched failed; not for progress.

**Ticket references on cards.** A card whose title leads with a
ticket reference and “ · ” (“BIL-128 · Plan changes”; Linear tickets today, by pattern and
not by item type) shows the words alone as its title and the reference as a quiet mono
tag at the left of its status row, before the reason and the status cue. The tag is never
shortened or amber: cue labels shorten first. The item's title itself is unchanged, so
the card's accessible name and tooltip, Needs me rows, dashboards, to-dos, search and plot
names keep “BIL-128 · Plan changes”. Where the status row shows no labels (far-zoom icons,
cards under 48 px, cards whose cues are icons, an editable title) the title stays whole,
so the reference never disappears. A type may also declare a short reference for its items (`view.reference`,
`#{number}` for pull requests): a card whose title carries no ticket reference shows that
one as the same tag, trimmed off the end of a placeholder title such as "owner/repo #48",
but only on a status row the card already has (a pull request's review state and
comments), so the declared reference never adds a row or takes title lines. The large
pull request size therefore lists the repository alone in its fields.

Every attention signal carries a short reason from whatever triggered it: plain
text, one line, sentence case, no trailing period, at most 48 characters (longer
text is cut with “…”). It is stored with its source (`attention.set` `note`,
`node.update` `attentionNote`, snapshot `attentionNote`), replaced or dropped
whenever that source changes reason or clears, and kept with each Earlier entry.
A restated reason (a replayed event or the same attention in new words) updates
the note without making a seen item unread. A cycle can be raised already seen
(`attention.set` `seen`, `node.update` `attentionSeen`): it never enters Needs me and is
recorded under Earlier at once; a replayed or restated raise leaves the read state alone, and
on an item that already has unread attention the raise joins that unread cycle, so nothing
waiting is marked read. Copy names the trigger, for example
“Production needs approval” (a single gate whose name fits; otherwise “Job needs
approval” / “N jobs need approval”), “Rollout failed”, “Rollout finished”, “Agent
needs permission”, “Agent asked a question”, “Agent waiting”, “Agent finished”,
“Agent hit an error”, “Terminal exited with an error”, “PR approved”, “Checks
failing”, “2 new comments”, “Assigned to you”, “Validation found concerns” and
“Validation failed”. Needs me rows show the reasons after the tier shape, the
card's corner shape names tier and reasons in its tooltip and accessible name (“Asking me:
Agent waiting”), the card repeats the first reason in words on its second line, native notifications use them as the body and completion notices as
their detail. A signal without a note (older data, or an agent that gave none)
falls back to its category label (“Waiting for your input”, “Finished · ready to
view”…); a category that has a note anywhere on the item is not repeated as a
label. Agents raising attention through MCP pass `attentionNote` / `note`.

Each entry includes its saved AI/activity summary when available, separate from
the attention reason and project name. An agent's entry quotes instead the line it
ended its last turn on (`lastLine`, in italics, two lines at most, the whole line as
its tooltip): Claude's Stop hook carries the turn's last assistant message, the
service redacts secrets, keeps its last non-empty line without Markdown markers and
clips it to 160 characters, and the next prompt clears it. Only that line is stored;
the message itself is neither kept nor sent to the renderer, and every other hook
still leaves the session without text. The same line is the body of the agent's
native notification (in place of the attention details), and an agent card with room
for two or more summary lines (the large size) shows it in place of its summary, after
the attention reason; small and medium cards keep their summary.

A Claude agent's **recap** takes the place of that line in both, with the same clamp and
styling. While the person is away, Claude Code writes a recap of the session into its
transcript (`<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<project>/<session>.jsonl`, a
`system` entry with subtype `away_summary`), with no hook and possibly minutes after the
turn's Stop. Every 30 seconds the service (`recaps.tick` in Service health) stats the
transcript of each Claude agent that is idle or waiting, not working and not archived, and
reads its last 256 KB only when the file's time or size changed. It keeps the newest recap
there, without the trailing “(disable recaps in /config)”, secrets redacted, flattened and
clipped to 600 characters on a word boundary, as the node's `recap` (`{ text, at }`) when
it is newer than the turn end the Stop hook recorded (`turnEndedAt`); an older one clears
it. One tick writes at most one batch of up to 100 node updates, and file access never
blocks the service. The next prompt clears the recap, as it clears the last line.
`node.update` takes `recap` (`null` clears) and `turnEndedAt`; older nodes read
unchanged, and `workspace_read` carries both as part of the node. Each group heading (Asking me, My turn,
Finished, Earlier) is a fold toggle with a chevron; a folded group keeps its heading
and count and hides its rows. Folds are remembered on this Mac (browser storage, not
the workspace) and never change what is counted. Hovering or keyboard-focusing an entry
highlights its bubbles on the map and minimap without moving the camera, opening
content or acknowledging attention. Clear that highlight when the pointer/focus
leaves, the entry disappears, or the list closes. A labelled crosshair “Map” button
(tooltip “Show on map”) centers the item without opening it or marking it seen; keep the list available.
Opening via the entry's main button retains the normal view/read behavior. The list is
the Needs me rail sheet (MAP-21): it opens right of the rail, level with its top. An entry's summary drops any part that only
repeats its reason. When a hovered or focused entry's card sits mostly under the
list, its minimap box pulses (a steady thicker box under reduced motion).

The desktop connection shows nothing while connected (a status region still
announces it). Losing the desktop service shows an amber “Reconnecting…” chip
at the top right, the only thing in that corner, until it returns, then
“Reconnected” for two seconds.

The Needs me control is always present as the rail's top slot (MAP-21). With Asking me
or My turn items the slot is amber, takes the highest tier's shape and its badge shows
their count; with only Finished items it is a plain slot with a dim dot; with none it is
a plain slot in the neutral style of the Settings slot and still opens the list. Below the unread entries, a quiet
**Earlier** section lists Needs me notifications that left the list (seen,
dismissed, cleared, archived or deleted), newest first, so forgotten work can be
found again. Each keeps a snapshot of its title, reasons, trigger notes and project plus when it
was raised and seen, recorded once per attention cycle (resource and version) by
the workspace service in SQLite; it keeps the newest 100. Earlier shows only the
latest entry per item, and none for an item that currently needs you again. The list shows 10 and
loads 10 more each time it is scrolled to the end; each load reads the list again from the newest entry, so a page never mixes two orders. Earlier rows are one compact
line (title · stored trigger reason, or the category label for entries recorded
before reasons were stored, then “Seen 14:02”, a weekday within a week, else the date);
the row has no tooltip, its project and full times show when it opens. Resting the pointer on an Earlier row
(250 ms, as a rail slot opens) or moving keyboard focus into it opens that row in place:
the stored reason in full, the item's current summary or what its agent last said (by
the same rule a current row uses, measured against the stored reason), and the project, raised and seen times, plus “Marked
done” when it is. An archived or deleted item shows only what the entry stored, with its
state. Only one row is open at a time, and it folds as soon as the pointer or focus
leaves; the pointer entering any other row of the sheet closes one opened by focus at once. Focus
that lands on a row opens it, also when the sheet opens with focus on its first row
and only Earlier rows are listed. The opened part lies over the rows below it, or
above it when there is more room there, is cut to the sheet when neither side holds
it, and lets the pointer through, so no row moves under the pointer and a click lands
on the line it was aimed at; the rows it lies over hide their Map buttons while it is
open, except a row the pointer or focus is in. Passing over rows or scrolling the wheel opens none of them, and folding Earlier
forgets the open row.
It keeps Earlier's quiet ink (no tier mark, no outcome colour), is not animated, and is
not announced: the button keeps its name and carries the same text as its description.
At rest the list looks exactly as before. A “Loading earlier…” row marks
the page end while more exist, and a failed page shows “Couldn't load earlier”
with Retry in its place. Opening an Earlier entry
reveals the item (travelling to Undermap if needed); an archived item explains
how to restore it, and a deleted one says it is no longer on the table.

**STATE-03 — Notification lifetime.** Bottom-left informational and success
notifications automatically disappear after about five seconds; for example,
“1 session restored” must not remain on screen indefinitely. Important errors,
warnings and messages requiring user action remain visible until resolved or
explicitly dismissed. Expiring a routine notification must never hide a newer
important message. Dismissing a notification does not clear an unresolved Needs me
reason or change the underlying operation/session state.
Successful native agent turns and completed reviews add a bottom-left notice
with the item title and an Open action, as well as the persisted unread entry.
Notices stack without obscuring one another and expire after five seconds;
expiry or the notice's close button does not mark the item as seen. Every
bottom-left notice (completion, unblocked, added/updated, Connection removed/Undo,
map error) is the same 300-pixel pixel toast with a tone glyph, at most one action
and the same pixel close. Only errors are `role=alert`; map and form errors show
one human sentence and keep raw provider/IPC text behind a Details disclosure. Reopening the
app retains unread entries without replaying historical completion notices.
Starting/attaching/resuming a session and explicitly stopping one do not announce
a successful completion. Failed/lost sessions retain their error attention.

**STATE-04 — macOS notifications.** Mirror new unread Asking me and My turn events and
bottom-left announcements into the native notification system. A banner's title names the
tier before the item (“Asking me · Cache metrics agent”) and its body is the reason.
Finished work raises no banner unless “Also count finished work” is on (STATE-02); its
quiet in-app completion notice is unchanged. The Dock badge is the Needs me number. Default to delivery
only while ACT is in the background; Settings → Notifications offers Background /
Always / Off, separate Needs me and completion-announcement switches and sound
(disabled, not hidden, while Off), and an immediate test action whose result
appears on its row. Completion notices use one native notification,
even when both switches are enabled. Existing in-app notices stay unchanged.
**Notify for sessions resumed at startup** (`notifications.startupResumes`, on by default):
off, an agent that startup recovery (AGENT-06) resumes raises no banner or sound through its
continuation turn and the wait after it, until it next starts a turn. A permission request,
question or error still banners (Asking me other than “Agent waiting”), and its Needs me rows still
appear. The main process learns which items from the recovery it starts, kept in memory only.
**Let agents ask for a sound** (`notifications.agentRequestSound`, off by default; NEEDS-ME-AGENT-REQUEST):
on, an agent's urgent request that asked for a sound plays it even when sound is off.
Do not replay saved unread events at startup or repeated provider polls. Attention
that arrives for the open item while ACT is focused and visible is acknowledged at
once; while ACT is in the background it stays unread until marked seen. Clicking
a native notification focuses ACT and opens its item when still available; that marks
it seen only for item types checked under “Opening an item marks it seen” (STATE-02).
Generic/stale targets simply return to the table. Dismissing a native notification alone never
acknowledges Needs me. Marking an item seen or archiving it removes its outstanding
native attention notification.
Delivery requires an open app and macOS permission; Focus/banner/sound preferences
remain controlled by macOS. Settings must report delivery failures without losing
in-app alerts. Notification content uses titles/status, not terminal output or
full comment bodies. Native banner delivery and click-through require manual
platform acceptance; fixture tests alone do not establish macOS delivery.


| ID | Item/project action | Result |
| --- | --- | --- |
| LIFE-01 | Archive | Hide from the active map; retain identity, layout, links and session metadata. Archive view permits restoration. Claude sessions stop when their item or project is archived, preserving history; restore never starts them. Restoring a project preserves independently archived children. |
| LIFE-02 | Mark done | Keep the item's size, opacity, content and links; strike through its title (to-dos also show a checked icon) and show a pixel check in the card's top-right slot unless unread Needs me occupies it (STATE-02: attention on a done item stays visible). A done card drops the animated working rim; its summary still reports a running process. Only far-zoom dimming (MAP-23) and the Atlas (MAP-22) treat done items differently. Permit reopening. It does not stop a process or approve a PR. Items bound to a provider that tracks completion (Linear) mirror it both ways; see Linear workflow updates. |
| LIFE-03 | Delete from archive only | Reject deletion of active records in shared UI/MCP commands. The archive offers Restore and Delete; Delete is a quiet danger action that asks inline with Keep focused before deleting a project or item. Remove the map record and dangling links/to-do references. Deleting an archived project detaches its members while keeping them archived and individually recoverable. Remove an unreferenced resource record, but do not delete provider data or stop a process. Live sessions remain reachable through session management. |

**CONNECTION-01 — Provider accounts.** Settings discovers already signed-in
provider accounts only when requested, and stores stable account bindings without
credentials. Selecting a new default does not retarget existing items. Disconnect
makes the table's bindings unavailable without deleting items or signing out of
other applications; reconnecting the same account retains its binding ID. UI and
MCP share revision/conflict handling. Choosing, changing or disconnecting an
account applies immediately rather than through Save: the service method
`connections.select` rewrites only that provider's bindings in the same revisioned,
atomic settings write that `settings.write`/MCP `workspace_settings` use, and the
open Settings draft adopts the new bindings (a draft from before an unrelated
external change still conflicts). Disconnect asks inline first. Each provider is
one list line with a status chip, account/sync/rate-budget meta, Sync now, a ⋯ menu
(Change account, Disconnect, How to connect) and its own errors. GitHub initially
uses GitHub CLI's existing accounts and credential store; expired/unavailable
accounts are explicit. How to connect shows numbered steps with copyable Terminal
commands: providers may declare optional structured `setupSteps`; otherwise the
numbered lines of the plain `setupHint` (still exposed for compatibility) are
used. A step may link the provider page it names, which opens in the browser. Linear's steps walk through personal API key creation, the concealed macOS
Keychain password prompt (on Linux, `secret-tool`'s), Connect Linear/account selection and attaching an issue
through From URL, without collecting credentials in the renderer. Browser sign-in
remains a separate capability.

## 5. Agents, terminals, skills, and synchronization

**AGENT-01 — Real terminal.** Agent nodes display the installed Claude/Codex CLI
process through a real PTY and terminal emulator. The provider owns its interface,
slash commands, permissions and conversation. Plain Terminal nodes use the same
surface for a shell without an AI task or injected agent prompt.
Use xterm's GPU-backed WebGL renderer when available, including on macOS. Fall
back to its default renderer when WebGL cannot initialize or its context is lost;
opening a terminal must not depend on GPU support. Hidden surfaces release their
GPU renderer. Renderer changes preserve output, scrollback, input and process
identity, including stopped sessions and retained scrollback.
Screen reader support and scrollback length are settings (SETTINGS-TERMINAL).
Preserve native ANSI colors; launcher/CI color-suppression variables must not make
an interactive terminal monochrome. Place session status, directory, resume/reconnect
and stop controls in a single compact row at the top. Remove History/playback
controls from all native terminal views. Keep ordinary scrollback and stopped
output readable; this change does not delete recordings or native conversations.
For agents, group **Resume / reconnect**, **Goal…**, **Queued messages…** (QUEUE-02),
**Add system prompt** and **Stop session** in a **Session** dropdown; Stop session is its last item, after a divider, in the warm sand the
irreversible controls share, enabled only while the session is starting or running and no
stop is pending. An agent whose session is lost or failed also shows **Resume**
directly beside that dropdown; plain terminals keep their direct **New shell** and their
direct **Stop session** at the far right. Stopping a running agent whose turn is working asks inline (“Stop
Claude? The current turn is lost…” with **Keep running** focused and **Stop**); idle
agents and shells stop at once (VIEW-05). The dropdown supports keyboard
navigation, Escape and outside-click dismissal.
The **Thinking details** icon in the agent frame acts on the live CLI. It opens
or closes the Claude (Ctrl+O) and Codex (Ctrl+T) transcripts, toggles thinking
in Pi (Ctrl+T), opens the command palette for OpenCode's thinking toggle, or
shows the native steps for Gemini and Grok. The terminal stays attached and
keeps its input draft. Stopped sessions keep their recorded screen.
**Settings → Agents → Default thinking details** sets the initial display for
new and resumed Claude and Gemini sessions. The default is Collapsed.
The agent keeps its configured reasoning effort in either display mode.
Other CLIs start with their own display settings. Existing CLI overrides and
managed policy still apply.
Omit redundant "Native Claude session" labels and stacked control bars. Fit every terminal row,
including the last prompt line, within the available content area after resizing.
Ctrl/Cmd +/− adjusts the focused terminal's font size only; Ctrl/Cmd 0 resets it.
**Cut** (Ctrl+X, ⌘X on macOS) works in every editable input. Text fields cut as usual. In a terminal the editable text is the line on the cursor's row: a selection there is copied and removed by arrow keys and Backspace, in a shell or an agent; a selection elsewhere is copied only, as is any selection in a read-only session or a full-screen program that is not an agent. An agent's own mouse selection is removed the same way, by Backspace. With no selection the key goes to the process. **⌘F** never reaches the process: it opens a find bar at the terminal's top right
(or refocuses it, prefilled with a one-line selection). Off macOS, **Ctrl+F** does the same in an
agent session (Claude, Codex and the other agent CLIs) and **Ctrl+Shift+F** in every terminal; a
shell keeps Ctrl+F, its forward-a-character key, and on macOS Ctrl+F always reaches the process.
Typing highlights every match, case-insensitive, with a “2 of 5” or “No results” count, and
scrolls the terminal to the active match, in the scrollback too. In the field Enter or ↓ steps
forward and Shift+Enter or ↑ back; anywhere in the bar F3 or ⌘G (also Ctrl+G off macOS) steps
forward and the same key with Shift back. Esc closes it, clears the highlights and returns focus to
the terminal. Find covers only the scrollback the terminal keeps (SETTINGS-TERMINAL),
and a full-screen CLI only its visible screen.
Shift+Enter inserts a line break without submitting; ordinary Enter keeps the
CLI’s submit behavior. Agent views send distinct Shift+Enter (CSI-u) for the
native CLI to interpret. Plain terminals use a bracketed newline when supported,
otherwise the distinct key; never substitute a plain submit key.
Do not send input from inactive/stopped/read-only surfaces or while composing text.
Every Ctrl+C reaches the process. Claude Code and Codex quit on a second Ctrl+C, so when an
agent quits within 2 seconds of a Ctrl+C typed in its terminal, with nothing typed since
(mouse, focus and cursor reports do not count), the table resumes its conversation in the
same item, once per process, as Resume does. `/exit` or anything else typed after the press,
Stop session and archiving still end it. An item with nothing said yet has no conversation
to resume and stays ended.
Files dropped on a terminal are typed as their paths, shell-escaped and one space
apart, as a terminal app does; an agent attaches a dropped image from its path. An image
with no file on disk behind it, as dragged from a web page, is saved like a pasted one
(a private PNG kept seven days). A stopped or read-only terminal refuses the drop, and
the map never takes a drop that lands on a terminal.
Recognize printed HTTP(S) URLs (including wrapped URLs) and OSC 8 hyperlinks with
xterm’s link support. Hover underlines the link and shows a pointer. Left-click
opens a compact menu with **Copy link** and **Open in browser**, displaying the
actual destination. Nothing opens or copies on hover or menu creation. Links work
in stopped sessions and history; text selection remains possible. Escape/outside
click dismiss the menu, keyboard navigation works, and actions use the isolated
host clipboard/browser bridge. No arbitrary URL schemes or terminal escape text
may be executed. A link menu must not navigate away from the item or resize it.
Mouse-wheel and trackpad movement inside a terminal belongs to that terminal.
Accumulate fractional movement and preserve multi-line gestures in full-screen
CLI interfaces, without dead zones or stale movement delaying direction changes.
Each wheel event that completes a line is written at once, one report per line;
an agent CLI merges what arrives between its own frames, so the terminal queues
nothing. Handling a wheel event must not measure layout: a trackpad sends over a
hundred events a second and each measurement lays out the whole map. Keep the
cell height until a resize or font change, and keep the report the terminal
encodes for a line step until the pointer, the mouse mode or the grid changes.
Do not pace, smooth
or wait for the CLI's redraw, and do not invent momentum: agent CLIs drain and
animate their own scrolling, and a client-side queue only adds latency and
overshoot. A reversal, typing, terminal mode change, hiding, reset or read-only
transition discards the fraction of a line not yet sent. The terminal answers XTVERSION with
the app's name and version, as a terminal program names itself — not with the
emulator library's: Claude keys a wheel profile made for VS Code on the name
`xterm.js` (no acceleration, fast gestures throttled to a few rows per frame and
then a jump, three rows for any report that follows a 40 ms gap). Under its own
name the app gets the profile Claude uses in native terminals such as Warp: one
row per report when slow, accelerating with sustained speed, frames drained in
proportion. Claude probes for synchronized output only in terminals it knows,
so Claude sessions launch with `CLAUDE_CODE_FORCE_SYNC_OUTPUT=1`; frames arrive
whole either way. Pixel mouse reports are declined so coordinates stay exact
cells. A CLI asks these questions once,
at startup, and an agent resumed at app start or launched in the background has
no view to answer them: while no view watches a session the supervisor gives
the emulator's answers (XTVERSION, the synchronized-output and pixel-mouse mode
queries, primary device attributes), and it stays silent once a view watches.
Preserve ordinary
scrollback's native viewport behavior and reading position. Native terminal
content still moves in character rows; do not transform or rewrite CLI output to
imitate pixel scrolling.
Keep the CLI's native mouse protocol/cursor-key mode and normal shell scrollback;
new output must not drag a reader away from history. An open view watches its
session: the supervisor's output and state events wake the view's reader as
soon as the CLI writes, and wheel/keyboard input wakes it too; polling only
backs up a missed notification and never waits out an idle delay after input. Closing an
agent keeps the map responsive while releasing hidden graphics resources. Recording playback never
sends scroll input to the live process. Scrolling must not move or zoom the map.
Native terminal copying must preserve Unicode box-drawing, punctuation, accents,
CJK and emoji. Finder/Dock launches supply a UTF-8 LANG fallback when missing, so
CLI-owned selection and clipboard tools agree with xterm's Unicode output. Honor
explicit locale settings; do not reinterpret already-rendered text to mask encoding
errors. New and resumed processes inherit the fallback; live processes keep their
environment until restarted. Clipboard regression tests preserve existing contents.
Hide the minimap and map zoom controls while an item fills the screen; keep the
breadcrumb and Back action for orientation.

**AGENT-01b — More agent CLIs.** Besides Claude and Codex, an agent session can run the
installed OpenCode (`opencode`), Pi (`pi`), Gemini (`gemini`) or Grok Build (`grok`) CLI in
the same real terminal. **Settings → Agents → <name> → Enabled**
(setting `agentProviders`) lists a provider in the start form; the bottom of that page, under **Not available**, lists what the CLI lacks next to Claude and Codex; Claude and Codex are
on by default and the four others are off. A start of a provider that is off, from the form,
MCP or another first-party service, is refused with the name of that setting; items already
on the map keep working and resuming. Each provider shows its logo in the start form and on
its items; a provider without a logo shows its name in the start form. The model choice is **CLI default**: no `--model` flag, so the CLI's own configuration
picks it; an MCP start may name a model, which is passed as `--model`. These CLIs have no
status channel: their items show no working, idle or input state, no Continue list of saved
conversations, no skills and no Ctrl+C resume (AGENT-01). The table tools reach a CLI only
through a private per-launch file that leaves user configuration unchanged: OpenCode gets
the MCP server and the guide (as an instruction file) from `OPENCODE_CONFIG`, merged over the
user's files; Gemini gets the MCP server from `GEMINI_CLI_SYSTEM_DEFAULTS_PATH`, the lowest
settings layer, and reads the guide at the start of its first prompt, since its only system
prompt variable replaces the built-in one. Pi has no MCP client and Grok Build reads MCP
servers only from its own and the project's config files, so both are told that the session
has no table tools (`--append-system-prompt`, `--rules`). Pi and Gemini save the conversation
under the table's id (`--session-id`), so Resume reopens it (`--session-id`, `--resume`);
OpenCode and Grok Build choose their own ids, so their items cannot be resumed. Grok Build
takes no first prompt, so a start with a task or skill is refused. Missing CLIs and versions
without the flags above fail with an install or update message.

**AGENT-02 — Launch context.** New general-purpose agents receive a short project
brief (roughly 100–150 words) and current connected-item context automatically:
project first, then items and their linked subitems (for example PR → review →
note). Include identities, relationships, activity, done state and bounded source
content. Deduplicate aliases, handle cycles deterministically, exclude archived
items, and label missing/truncated/omitted content so it can be read through MCP.
The creation form has no Project brief override field. Its optional **Prompt** field is the
session's first task: typed there, it is sent as the opening prompt with the project context,
in place of the What next turn, so the person does not wait for the terminal to open before
prompting. Command or Ctrl + Enter in the field starts the session. A provider that takes no
first prompt refuses a start with one (AGENT-01b).
Persist the exact delivered snapshot. Keep trusted, versioned host instructions
separate from project facts and external material. Append through the provider's
supported instruction mechanism without replacing its built-in instructions.
For a new general-purpose **Claude** session, send an opening prompt that asks for
a short prioritized **What next** list grounded in that hierarchy. Name the relevant
items, explain why each suggestion is useful now, avoid already completed or
duplicated work and expose blockers. A completed review linked to an open PR can
lead to a suggestion to inspect/apply findings; read the actual result and compare
its captured revision before claiming specific applicable findings. Give fewer
suggestions or a useful clarification when context is sparse/unavailable. This turn
may read context and acknowledge its delivery, but must only suggest work and wait
for the user's choice; it must not implement fixes, start jobs or perform remote
writes. Native authentication/permissions still apply. Reattach, resume and recovery
never replay this opening prompt. Explicit tasks, skills and review jobs retain
their own prompt. Codex retains its existing task-free opening behavior.
Claude model selection includes Fable, Opus, Sonnet and Haiku; the installed CLI
resolves availability and reports unsupported choices.

**AGENT-03 — Keep the table current.** The host guide explains the tool, IDs,
plugin discovery, relationship rules and MCP operations. It requires immediately
registering created PRs, linking results to their agent/project in the same call (MCP-02), and updating status. It must preserve user layout/lifecycle and dedupe
provider identities. Graph registration does not provision infrastructure or move
running processes. The guide does not expand permission for unrelated external work.

**AGENT-04 — Reattach versus resume.** Opening a live session attaches to its
existing process without resending prompts or starting a second process. Resuming
an ended conversation uses its native ID and original workspace/account/model;
an unavailable session reports the reason instead of silently creating a new one.
The inline start flow defaults to **New session**, with an adjacent **Continue
session** button. Only Continue shows and loads the searchable, paged list of all
saved conversations for the selected provider (Claude or Codex) on this computer,
across working directories, including
those started outside the table. Show title, folder and last activity. Resuming an
external conversation creates a table item using its native ID and original folder;
if it is already on the table, reuse that item/live process. Preserve native model
selection rather than overriding it with the new-session default. Missing
conversations or folders fail explicitly. Continue requires selecting a conversation;
switching back to New preserves the new-session draft and clears the resume choice.

**AGENT-04a — Commands that change the conversation.** Typing `/new`, `/clear`, `/fork`,
Claude's `/branch`, or `/resume` in an agent's terminal follows the CLI on the map.
The table reads the change from Claude's hooks or Codex's app-server, after the CLI has
acted, and never parses keystrokes. The item where it was typed keeps its conversation.

| Typed | Result |
|---|---|
| `/new`, `/clear` | A new empty session beside the item, with no first prompt |
| `/new`, `/clear` in an item with no conversation yet | Nothing: the item keeps its process and the view stays |
| `/fork`, `/branch` | A new session beside the item, holding the forked conversation |
| `/resume` of a conversation on the map | That item, reattached or resumed |
| `/resume` of a conversation not on the map | The same item becomes that conversation |

The session view moves to the result only while the item where it was typed is open.
A new conversation gets its own process because hooks and the MCP server are bound to one
item at launch. When the CLI left the item's conversation, the table stops that process and
resumes the conversation in the item. An item has no conversation yet while nothing was said
in it: no Claude transcript, or no Codex prompt or turn since launch. The CLI still takes a new
id for `/new` and `/clear`, so the item follows that id on the same process. Any other command
that leaves such an item ends it, because a conversation with no transcript cannot be resumed.
A failure shows as an error on the item.
Codex refuses to open a conversation that is live in another process and asks to close it
there, so `/resume` of a Codex item that is still running changes nothing until that item stops.

**AGENT-04b — The model it runs on now.** The expanded agent view's menu bar names the provider, then the model
and effort level the session runs on now, such as `claude · opus 5.5 high` or `codex · gpt-6.2-sol medium`, and
follows `/model` and `/effort` typed in its terminal. A Claude model ID reads as its family and version
(`claude-opus-5-5` → `opus 5.5`); other IDs show as the CLI names them. The item keeps them as `currentModel` and
`currentEffort`; `model` stays the launch choice, which a resume uses. Until the CLI reports a model, the launch
model stands in, and a conversation resumed with its own model (`native`) names none. Claude reports its model
on SessionStart and PostModelSwitch, so `/model` shows at once; it reports the effort level only on Stop, so
`/effort` shows when the next turn ends, and a new process shows the last known level until then. Codex's terminal
tells the table's app-server connection nothing when `/model` changes the model or effort, so the table reads the
thread on each status change and every 2 seconds while the session runs. Only a plain model ID and level leave
the CLI.

**AGENT-05 — Guide/context updates.** Queue newly connected context and outdated
guide updates for the next supported input/turn boundary, deduplicated by identity
and revision. Never type into an arbitrary permission prompt. Removing a link
cancels undelivered context; already-delivered conversation history stays intact.
Failed source reads/delivery remain visible and retryable. A new delivery is offered
only when what the agent is told about changes (items, links, titles, project brief,
guide); moving items and live activity, status or summaries do not make an offer
stale. Acknowledging any delivery the agent was offered acknowledges the current one.

**Add system prompt** explicitly queues the current workbench guide, project brief
and incoming context for an already running Claude conversation. It adds context
with the next submitted prompt, without replacing Claude's native system prompt,
typing into its terminal or starting another task/process. Explain this timing in
the menu. Resolve project/link facts at delivery so queued context stays current.
Requests survive service restart and stay bound to the selected process; a stopped
or replaced process cannot receive them. Show queued versus Claude-acknowledged
status, deduplicate pending requests and exact retries, and keep failed/unconfirmed
delivery retryable at the next prompt. The shared MCP operation uses the same
validation and queue as the UI. Unsupported providers expose an unavailable action
with a reason; reconnect does not implicitly resend the guide. A running Codex
conversation takes the current guide and project reference at once through the table's
private Codex server, as developer context and reference data like at launch, without a
model turn; the menu says so and shows that it was added.

### Queued messages for an agent

**QUEUE-01 — A list of things to tell the agent later.** A Claude or Codex agent item keeps
a list of messages the person wants to give it, but not now. Each message is the person's
own text, one or several lines (at most 8,000 characters, at most 50 messages per item).
A message can go **now**, or **when the agent has finished its turn** (it is then *armed*).
The list is the person's: it is separate from to-dos (TODO-01), which are for the person,
and from Add system prompt, whose requests the code calls `queued`. The new feature's
names are distinct: the stored record is `agentMessages` in the host storage
`host.agent-messages`, the operation is `agent.messages`, and an armed message carries
`armedAt`.

**QUEUE-02 — The corner button.** The opened view of a Claude or Codex agent has a 20 px
control in its bottom gutter, on the left, across from the resize grip; these views give the
gutter a 26 px row of its own below the terminal, in every state of the view, so the control
is always whole and never covers the terminal, where the agent's input line sits. With nothing queued it is one faint 12×12 `queue` glyph with no number, no fill
and no motion; it lights up on hover and focus. With messages it shows their count and,
while some are armed, "n next" with the hourglass in the pending tone, or "n held" in
faint ink while a hold (QUEUE-07) applies. The Session menu has **Queued messages…**
after Goal…, which opens the same editor.

- **Tooltips in the gutter.** Every button in the gutter (this one, the subagents button of
  AGENT-HANDOFF-01, and any added later) shows its tooltip the moment the pointer is over it
  and on keyboard focus, with no delay; it hides on leave, on press, on Escape (which then does
  nothing else) and while the button's popover is open, and it stays while the pointer moves
  from the button onto it. One shown by hover alone also goes at any key pressed anywhere in
  the window; the key still reaches whatever has the focus, the terminal too. It is the gutter's own, drawn above the button in the raised
  surface's tokens, starting at the button and shifted left as far as needed to stay 8 px
  inside the view, and the buttons have no native `title`, so two tooltips never
  show; `aria-label` stays the accessible name. Text, one line: “Queued messages”, or
  “Queued messages · 2 waiting, 1 goes when Claude finishes” (“n held” while a hold applies).
- **Switching it off.** Settings → Agents → In the agent's view → **Message queue**
  (`agentView.messageQueue`, on by default, saved only once switched off): “Write messages for
  later; they are sent when the agent finishes.” Off: the corner button, the editor, the
  Session menu entry and the card mark (QUEUE-13, whose `agentMessagesOnCards` is then without
  effect) are not shown. The person's messages are kept and held: none is sent while it is
  off, the service refuses every change to them (add, edit, arm, send, remove, order) with
  “The message queue is switched off in Settings → Agents. Switch it on to change or send
  messages.”, a countdown under way is cancelled (the message waits for a turn end again), and
  the row says how many of the person's messages wait (“3 messages are waiting and stay
  held.”). A note the table itself owes an agent (a moved subagent's, AGENT-HANDOFF-01) is
  marked as the table's (`fromTable`), is not counted as the person's (here or on cards) and
  still goes. A turn end that passes while it is off is spent, so switching on sends nothing
  by itself: the next turn end sends as before. The gutter is drawn while a feature that
  applies to the view is on: the queue for Claude and Codex agents, Subagents for a local
  Claude agent, whose button stays, dimmed, while it has no subagents, so the gutter does not
  come and go with the list. With neither (both off, or a view that has neither) it is absent
  and the terminal takes its 26 px, resized to its new rows. A switch applies to open views at
  once.

**QUEUE-03 — The editor.** A non-modal popover anchored to the corner button, 460 px wide
and at most 420 px tall, growing upward. The terminal keeps its size. Its header shows the
`queue` glyph, "Queued for Claude" (the agent's name), the count, the **Automatically send**
switch (QUEUE-06) and a close button. Below are a banner while a hold applies, the list
and a composer. A row shows the text (three lines, then cut), a grip, a cue line and its
actions: **Send now**, **When finished** (pressed while armed; pressing it again disarms)
and delete. Clicking the text edits it in place: Cmd+Enter or leaving the field saves,
Escape cancels. A row moves by dragging its grip, by Up/Down on the focused grip, or by
Alt+Up/Alt+Down anywhere in the row. In the composer Enter is a new line, Cmd+Enter adds
the message and Cmd+Shift+Enter adds it armed; **Add** and **Add, when finished** do the
same. With nothing queued the list says "Nothing queued. Write something for Claude
below; send it now, or arm it to go when Claude finishes its turn." Escape, the close
button or the corner button closes the editor and puts focus back on the corner button;
the composer's draft is kept while the view stays open. Opening another item closes it
with the view (one open item at a time).

**QUEUE-04 — Send now.** Types the message into the agent's terminal at once (QUEUE-09).
While the agent works it joins the current turn by the CLI's own rules, and the row says
"Send now joins the current turn". While its session is not running, Send now is disabled
and its tooltip says why ("Session stopped: resume it first"). While the agent's last turn
signal was a question (QUEUE-07), Send now first asks inline, "Claude may still be asking.
Send anyway?" with **Send anyway** and **Keep**: Claude Code sends no hook when a question
is dismissed with Escape (Codex's return from input to idle is not a turn signal the table
reads), so the person decides, each time; it goes at once when the
item already shows the agent back at its prompt, and nothing is ever sent into a question
by itself. It also waits until
the agent has said it is ready or reported a turn, so nothing lands on a trust, sign-in or
startup screen: "Claude is starting: wait until it is ready", and "Claude has not said it is
ready yet: wait until it is" on a session supervisor that records no turns, unless the item
shows the agent ready for its next prompt. While a goal runs
(BOX-GOAL-01) the first Send now in an open editor asks once, inline: "Claude is working
on a goal; this message joins its current turn." with **Send** and **Keep**.

**QUEUE-05 — One armed message per turn, in list order.** Each time the agent finishes a
turn (QUEUE-06) the first armed message in list order is sent; its reply is a new turn,
and when that turn ends the next armed message goes. Only one message is typed per turn.
The row of the next one says "Next, when Claude finishes this turn" (or "when Claude next
finishes" while it is already idle); later ones say their place, "2nd in line, one per
turn".

**QUEUE-06 — Finished, and Automatically send.** Finished is the turn signal the goal loop
uses, from one source in the session supervisor: a Claude turn end (the Stop hook) or a
new Codex completion, and, after a start or a Resume, the agent saying it is ready (its
SessionStart, or Codex's ready). A turn end that still reports the agent's own background
work running (shells, subagents, workflows) is not finished: the turn that work wakes is
waited for, however long that work runs, and the armed message is held (QUEUE-07). A turn
end held on the agent's stated wait (AGENT-07f, also on a watcher alone) is not finished
while the hold lasts; when the hold is released, that same turn end counts as finished and
the armed message goes on it, without waiting for a new turn, unless that turn end
still reports a shell of the agent's running, as above. One
exception: a message the service marks to go with background work (`sendWithBackgroundWork`,
only ever set by the service, on a moved subagent's note, AGENT-HANDOFF-01) treats such a
turn end as finished, with the same settle and quiet times, never while the agent asks, starts
or is stopped, never while another message is being typed, and never on a turn end from
before this run or one already used; queued while the agent already waits at such a turn end,
it counts down (QUEUE-08) and goes. A failed turn (StopFailure) is not finished:
armed messages wait for the next turn end, and Send now works. The send waits 1.5 seconds after the signal was seen, and 10 seconds after the
person last typed in that terminal, so the table's text never mixes into a half-typed line;
any newer signal in that time decides again. **Automatically send** in the editor header, off
by default and kept per item, treats every unsent message as armed, also ones added later;
turning it off leaves the messages that were armed on their own armed.

**QUEUE-07 — Holds.** Nothing is sent by itself while: the agent asks the person something
(a permission prompt, AskUserQuestion, Codex waiting for input): "Held: Claude is asking
you something. Answer it first; armed messages send after the next turn end."; a goal of
the item runs or is paused, since a paused goal goes on at the next turn end: "Held: a goal
owns the turn ends while it runs or is paused. Armed messages send after the goal ends." (a
proposed, met or stopped goal holds nothing, so exactly one of the goal and the queue acts
on a turn end; nor does a goal the item keeps from another of its sessions, such as one left
on another supervisor after the item moved between this computer and a box, which no loop
acts on any more); the session is not
running: "Session stopped. Resume to send; the first armed message goes when Claude is
ready."; or the agent runs on a box this computer cannot reach: "Box disconnected. Armed
messages wait and send after it reconnects and Claude ends a turn."; or its last turn end
reported background work still running, or is held on the agent's stated wait (QUEUE-06,
AGENT-07f): "Goes when Claude's background work ends · 3 running"; when a hold is released the
held turn end is finished and the armed message goes. A held message stays
armed and its row says "Armed · held"; nothing is marked failed for a hold. Keys the person
types while the agent asks never end that hold by themselves (a digit can be part of a
free-text answer): it ends with the agent's next turn signal. After a box
reconnects, a turn end the supervisor recorded while it was away counts once, as any newer
turn end does.

**QUEUE-08 — Armed while the agent already waits.** Arming the first armed message (or
turning Automatically send on) while the agent is idle, has finished a turn and nothing holds
counts down three seconds instead of waiting for a turn that may never come: "Claude is
already waiting · sending in 3", with **Wait for next turn**, which keeps it armed for the
next turn end instead. The countdown belongs to the running app: after a restart it never
fires.

**QUEUE-09 — How a message is typed.** Verbatim, without the table's opening line
(`FROM_TABLE`), because these are the person's own words: the first line is typed, the
remaining lines follow as one bracketed paste behind it so a newline cannot submit early,
then Enter, after the same pause every prompt from the table gets before its Enter. It goes
through the same session input as every prompt from the table and is never counted as the
person's typing. Verbatim means the CLI reads it as if the person typed it: a message that
starts with `/`, `!` or `#`, or a digit while the CLI shows a menu of its own, does what it
would do typed. Keys the person types in the short pause before the Enter can mix into it. The row shows "Sending…" while it is typed.

**QUEUE-10 — After a send.** A sent message leaves the list. A send that fails becomes
**Failed** in the error tone, with a plain reason that says whether anything was typed
("Not sent: the session is not running. Nothing was typed." or "Sending stopped partway:
part of the message may be typed. Check the terminal before you retry."), **Retry now**
and When finished. A failed message is never sent again by itself. A message left
"Sending…" by a service that stopped mid-send is shown failed with "may be partly typed".

**QUEUE-11 — The queue belongs to the item.** It is stored by the workspace service with
the agent item's node id, not with one process session, and sent by the service, so it
works while the view is closed and survives a renderer reload, a restart of the app,
Resume, a moved plot, a renamed title, archive and restore. An archived item sends
nothing: its armed messages wait and Send now asks to restore it first. A send stops before
its next key once the item is archived, deleted or holds another session, and nothing is
written for an item that is gone. Deleting the item deletes its queue ten minutes after
the service finds it gone (counted again after a restart), so an item that comes back with its
node id in that time comes back with its queue. Deleting is permanent today (MAP-34 has no
step for it); the time covers a delete that is ever reversed. A turn end that happened while the app was closed is never replayed: after a
restart an armed message waits for a turn end the service sees, and while the agent is
already idle its row offers "Claude is already waiting · Send now?". The record is
additive host storage (a version field, the messages and `sendInOrder`); a build without
it never reads or removes it.

**QUEUE-12 — The person's list only.** Agents never read or change the queue: the
operation is the person's (`humanOnly`) and the window's alone, and `workspace_read`
and the box's read carry no queued text or count. An agent on a box is
refused the operation too (BOX-MCP-04), and the queue is stored and sent from this
computer, never on the box.

**QUEUE-13 — The card mark (off by default).** Settings → Map → Item cards → **Show queued
messages on agent cards** (`agentMessagesOnCards`, off by default). When on, an agent
card with unsent messages shows the 8×8 queue mark and the count in its indicator row,
in the pending tone while a message is armed. On a card in Needs me the mark is drawn in
neutral ink, so it never reads as amber; nothing shows on cards while the setting is off.

**AGENT-06 — Lifetime.** Selection and zooming do not terminate sessions. Archiving a Claude session or its map item stops its running or starting process while retaining history and resume identity. Archiving a project also stops its Claude sessions; restoring never starts a process automatically.
On macOS, closing the app window (window button or Cmd+W) only hides it: no
checkpoint, stop or quit. Sessions, polling, native notifications, Needs me and the
Dock badge continue. Clicking the Dock icon, launching the app again, clicking a
notification or Window → Agentic Crafting Table shows the same window with its
state intact (no reload). Hiding saves window placement; a full-screen window
leaves full screen first. The hidden renderer is background-throttled, so terminal
and map rendering pause until it is visible; keep-awake is unchanged. Quit (Cmd+Q,
the app menu or an application update) stops active work without asking by
default. On other platforms closing the window behaves like Quit.
Settings → General → Closing the app offers “Warn before closing with active
sessions” (default off; a saved “on” from before this default turned off once).
When on, Quit (and window close where it quits) warns that active work will stop
and offers Cancel by default. Leaving it off skips only confirmation; errors remain
visible and orderly shutdown and startup recovery remain mandatory. After confirmation (or when disabled), the open items are asked before anything stops: an item may save first, and may ask the person about unsaved work, which shows a hidden window and keeps the app open on Cancel (text files, RES-12). Then save a durable checkpoint of active sessions/jobs before
stopping managed processes and their tools. Do not close successfully until they
have stopped. If closing fails, for example because the workspace service crashed
and cannot start again, show the error with **Keep open** (the default) and **Quit
anyway**. Quit anyway exits without the checkpoint or stopping sessions and skips a
pending update restart; sessions that still run are reattached at the next start. An item whose launch asked not
to be resumed (`resumeAtStartup: false` in its data, as a box setup agent's, BOX-SETUP-AGENT-04) is stopped at close like
any other but never selected for startup recovery: its launch options would not come back with a resume.
Retain the table, layout, settings and session identities across
restarts and application updates; app updates must never create an empty workspace.

On startup, resume the agent sessions that were active at confirmed close, using
the same native conversations, project bindings, model and working directories.
Agents interrupted while working receive a continuation prompt that first reconciles
existing results; idle/waiting agents reopen without answering pending decisions.
Manually stopped agents stay stopped. Stop is available during preparation as
well as after launch: cancel pending native setup, prevent a later PTY spawn and
retain the launch identity so retry/restart cannot revive cancelled work. Closing
while a manually stopped process drains must not select it for automatic resume.
Reattach any surviving live process without
launching a duplicate. Only sessions with a current, unarchived map item are
recovery candidates. A detached session is stopped during normal shutdown but is
not restored, recreated on the map or reported as needing attention. Retire old
pending/failed checkpoints for removed items automatically, preserving their
recordings and session metadata. Skipping obsolete entries alone produces no
notification (including no “0 sessions restored” notice). Real failures for existing
items remain visible and require explicit Retry.

Plain **Terminal** items start the user's normal login shell without ACT startup
wrappers, command capture, or automatic command replay. Keep shell configuration,
plugins, history and key bindings under the shell's control. Terminals stay stopped
after app close; their output remains readable and **New shell** starts explicitly.
The former startup checkbox is removed. Ignore persisted opt-ins and retire old
terminal replay checkpoints/jobs without executing their commands. Preserve existing
recordings and agent conversation recovery. Already-running shells keep their process
configuration until the user stops them and chooses **New shell**.

Pick up durable in-progress jobs from their saved identities and reconcile external
outcomes before retrying; never post a duplicate comment or rerun a completed action.
Overlapping local session recovery requests share one pass. Closing drains that
pass and leaves unsent jobs queued; a missing launch reply retains an uncertain
outcome and its original identity for later reconciliation. Recheck each queued
candidate before launching so work settled by another operation is not repeated.
Failure to save a recovery checkpoint must leave a visible, retryable error rather
than a stuck recovery indicator or an unhandled background failure. Do not resume
sessions before the recovery-start checkpoint is durable. If storage remains
unavailable, block new launches until recovery can be saved, retain the original
request identities, and retry without repeating sessions already confirmed restored.
Persisting an error checkpoint does not count as successful recovery: retain the
launch gate until a durable recovery retry begins. Reconstruct this gate from
saved errors or an interrupted recovering phase on service restart. Queued startup
work and background watchers must honor the same gate rather than relying only
on a checkpoint's `open` phase. Reads and recovery status remain available.
Provider watchers pause on close and reconcile on startup rather than pretending a
remote workflow was stopped. Failed restores remain visible and retryable. A host
reboot or supervisor crash cannot preserve a live local process; record its real
state and distinguish native resume from live reattachment.
Stopping must not clear the visible terminal or discard session history. Keep the
stopped view readable and scrollable, including after reopening it. Preserve complete
new-session output in private local storage with bounded, paged reads; an in-memory
tail limit is not a history retention limit. Cached tails are disposable: failure
to write a cache must not stop an otherwise recorded terminal, and stale or missing
caches must not hide committed output after restart. A stopped plain Terminal offers
**New shell** in the same toolbar, starting a new process in its saved directory
while preserving the previous recording. Disable it while that shell is running.
Share `terminal.start` with MCP and freeze each request before launch; replaying
a completed request must not start another shell or change its directory.
Earlier sessions created before full
recording can only expose the output that was actually retained.

**AGENT-07 — Status and summaries.** Prefer documented provider events/hooks for
working/waiting/completion. Observers do not answer permission prompts. A fast,
configurable Claude model can summarize bounded, redacted recent output into
3–6 words. Debounce, cache, cap cost/output, reject stale responses, and fall back
to factual status. Generated prose is never the source of lifecycle state.
Summary generation is opt-in in Settings, with a configurable model and durable
per-item, hourly and daily request limits. Default to Haiku, 60 seconds per item,
12 attempts per hour and 500 per day across the table. Failed/uncertain attempts
consume allowance; restarting must not reset it. Explain that recent output is
sent through the configured Claude account and that redaction is best effort.
Limit each helper to one tool-free turn and bounded evidence/output; keep the
cache private and exclude raw terminal evidence. Explicit edits and newer native
state must win over pending generated labels.

**Project summaries** (MAP-22) are a helper of the same kind: for each project on the Map that is not
muted (never one below), the service builds a reduced input from its dashboard (name, tier counts, Needs
me titles and reasons with the agent's recap when it has one (240 characters; a last line alone is
not sent), Working titles with their activity summaries, open to-do titles, plot names,
pipeline counts per stage; with two or more plots each Needs me and Working row names its plot; never
terminal output, note bodies, diffs or comments; at most ~2,000 characters, lists trimmed from the end,
Needs me last) and fingerprints it without ages or times. It asks Haiku for two labelled lines (96
output tokens, thinking off, one tool-free turn, at most 60 words together): `Next:` one action for the
person naming one item of the project, and `Status:` one sentence on where it stands, per plot when
rows carry plots. The reply is parsed into `{ next, status }` (a reply without labels is a Status; each
line plain, Next ≤ 140 and Status ≤ 240 characters). **Grounding:** Next is kept only when it mentions an
item of the input, a Needs me or Working title as a case-insensitive substring or one of a title's words
of four or more letters; otherwise it is dropped and the column shows the top Needs me row instead. It
asks once the fingerprint has been unchanged for 60 s, at most once per 10 minutes per project, never
twice for the same input, from the shared allowance while leaving 4 requests to the other helpers.
`project_summaries (project_id, fingerprint, attempted_at, text, model)` keeps the latest lines as JSON
`{"next","status"}` in `text` (a plain-text row saved before reads as Status), which stays until a newer
attempt is answered; a failed or unusable answer still counts. Both lines reach the renderer in
`snapshot.projectSummaries` with their own revision. The lines only describe; tiers, counts and the rows
come from attention state.

**AGENT-07b — Background work.** A Claude item whose main turn has stopped while
its process still runs background subagents, teammates, workflows or other background
tasks stays working. Its summary names what it waits on, e.g. “Waiting on 2 subagents”
or “Waiting on 1 subagent · 1 workflow”; other kinds read “teammate(s)” or “background
task(s)”. **Background shells and Monitor watchers do not count**: they
run beside the prompt, may never end and end without any signal, so an item that left
only those behind is finished and idle like any other ended turn (how often that pings and
the wait an agent may state are AGENT-07f), and they are left out
of the “Waiting on” summary when other work is outstanding. If one of them wakes the
agent, its new turn makes the item working again. It returns to idle, “Ready for your next prompt”, with the normal
finished Needs me, at the first main-thread Stop that reports no work in flight,
not at the earlier Stop. While waiting, Claude's idle-prompt notification does not
raise Needs me and an interrupted-turn quiet period does not mark it idle. A
background subagent finishing updates the count; at zero the summary reads
“Claude is working” until Claude's own Stop after it reads the results. Scheduled
wakeups (`/loop`, cron) are not background work. The count is per process session,
survives a service restart, is discarded at SessionEnd, and no longer counts after
two hours without any hook from that process. Readiness for queued prompts is
unchanged: a quiet terminal can take a prompt while background work runs. Codex
items keep their native thread status.

A teammate is different from the other kinds: Claude lists it as running for as
long as its session lives, also while it waits for a message. Only a busy teammate
keeps the item working and is counted in “Waiting on N teammate(s)”. A teammate is
idle from Claude's TeammateIdle hook until it starts a tool again or the main
thread sends a message (`SendMessage`); the mark is matched to the listed teammate
of that name, and a mark that matches none takes one teammate off the count.
Without that hook a teammate counts while one of its tools is in flight, and for
five minutes after its last tool, after it was first listed or after the main
thread's message. When the main turn has ended and nothing but idle teammates is
outstanding, the item is ready exactly as with no background work: idle, “Ready
for your next prompt”, the finished Needs me, and Claude's idle prompt raises
Needs me again. This happens at the Stop itself, at the TeammateIdle of the last
busy teammate, or within seconds of the five minutes elapsing. A teammate that
picks up a tool afterwards returns the item to working and “Waiting on 1
teammate”, replacing an idle-prompt Needs me but never a permission prompt, a
question or an error. Rows stored before this rule are read by it unchanged.

**AGENT-07f — Waiting on a background shell or watcher.** Two rules keep an agent that
only waits on a shell or watcher (a test suite, a rollout it watches) from pinging the
person at every turn end, without letting a never-ending shell (a dev server) keep an
item working: the item is working only on the agent's stated word, and only while such a
shell or watcher of its process session really runs, as the Stop and SubagentStop
background task snapshots and the launches in tool hooks report it.

- **A stated wait.** Only for a result the agent will act on (a test run, a build, a
  rollout it watches), never for a server or watcher it merely left running: the shared
  guide and the tool's description say so, since nothing in the hooks tells the two
  apart. A turn the person started may be held too. During a turn a Claude agent may call `background_wait` with
  `sentence`, what it waits for in one plain line of at most 48 characters, and `minutes`,
  a whole number from 1 to 60. It is refused when no background shell or watcher of its
  session runs, and it acts only on the caller's own item; a box agent has it under the
  same own-item limit. If that turn ends with nothing else outstanding while a shell or
  watcher still runs, the turn end is **held**: the item stays working with the summary
  “Waiting: <sentence>”, raises no finished Needs me, banner or sound, and Claude's
  idle-prompt notification does not raise Needs me. The hold ends with the next turn,
  whoever starts it; an agent that still waits states it again before that turn ends.
  It is released once no shell or watcher has run for **3 minutes** and no new turn has
  started: the item becomes idle with the normal finished Needs me. All holds between
  one prompt of the person and the next share one allowance of **60 minutes**, counted
  from the first turn end that was held or raised nothing since the person last heard from
  the item; restating a wait does not renew it. An “Agent finished” or “Still waiting”
  the person hears starts the allowance afresh: the person has heard in between. So a job
  that wakes the agent every 50 minutes while its shell keeps running gives one entry
  per 100 minutes: the wake at 100 minutes is withheld, heard at 163, the one at 150
  shares that allowance, the one at 200 starts the next. At
  the latest, 3 minutes after the stated minutes since the hold began or after the
  allowance, whichever comes first (so within 63 minutes of the first held turn end), the
  item becomes idle with a neutral (amber) entry in My turn, “Still waiting:
  <sentence>”, so a hung suite is seen: a wait that outlived what the agent said needs a
  look, and unlike Finished, My turn banners by default. The next finish replaces it.
  Once the allowance is used up, a later `background_wait` before the person's next prompt
  is refused with a text that says so, and the turns that follow end as below.
- **One ping per stretch.** A stretch runs from one prompt of the person to the next;
  a turn is not the person's when Claude's UserPromptSubmit `source` is `system`,
  `loop_wakeup`, `schedule_wakeup` or `poll_event` (a teammate's message, a background
  result, a wakeup), or, without a `source`, when the prompt consists wholly of complete
  task-notification or teammate-message blocks. Only such a prompt hook makes a turn
  Claude Code's own: a turn whose start no prompt hook told (its hook lost to a timeout
  or a restarting service, or a Stop hook that continued the turn) is the person's. These
  `source` values are observed in Claude Code's code, not documented in its hook
  reference, so every other value, a missing one with any other prompt, and a message the
  table sends from the queue (typed into the terminal) count as the person's: a wrong
  guess pings once more, never silences. To verify the live values, the service log has
  one line per Stop, without the prompt text:
  `agent-turn-end item=<item id> source=<source as received, or none> prompt-hook=<yes|no> started-by=<person|background> decided=<finished|held|already-finished|finish-due|outstanding>`
  (`prompt-hook` says whether a prompt hook started the turn; `outstanding` means
  subagents or teammates keep the item working). A turn the person did not
  start that ends while a shell or watcher runs raises no new finished Needs me at once if
  one was already raised in this stretch: it is raised once, 3 minutes after no shell or
  watcher runs any more, or at the latest 63 minutes after the first turn end since the
  person last heard from the item that was held or raised nothing, whichever comes first;
  past those 60 minutes such a turn end raises it at once. One that ends with none
  running, after the stretch already pinged or held, raises it once 3 minutes pass without
  a new turn; it too starts those 60 minutes, which a new turn does not reset, so wakeups
  closer together than 3 minutes are still heard, and past the 60 minutes such a turn end
  raises it at once. The first turn end of a stretch pings as AGENT-07b says. So for any run of
  turn ends between two prompts of the person, the person hears from the item no later
  than 63 minutes after the first turn end that was held or kept silent, and the last
  finish is never swallowed.

Only hooks say that a shell or watcher ended: Claude normally wakes the agent with a task
notification, which ends the hold, but one that ends without any hook (a watcher that stops
quietly, a box that is offline) leaves the hold to its stated minutes plus 3. The release
reads the service's clock against the hooks' times, so a clock set back delays it by the
jump. The tool's runtime operation, `agent.wait`, takes the item it acts on from its caller's
binding: an agent's MCP tools and a box agent reach only their own item, while the person's
window, like other own-item operations, could name any item and has no use for it.
Only an item still held, or still idle after a due turn end, is released. A process that is
gone (lost in a restart, or exited) and an archived item end their wait without a finish:
the lost or ended state stays as it is and no “Still waiting” is raised for a dead process.
Asking me (a question, a permission prompt, an error) is never held back. Subagents and
busy teammates keep the item working as AGENT-07b says; the hold applies when they are
done. To the prompt queue a held item reads as working, as its card does, whatever holds
it: the shells and watchers that hold the turn end count as its background work
(QUEUE-06), so an armed message waits (“Goes when … background work ends · N running”)
and goes at the turn end after the release; Send now still types at once, and that
prompt, being the person's, ends the hold. A validation agent whose turn end is held is working, not idle,
so its “No report” clock does not run. Codex items have no background task snapshots and
do not get the tool.

**AGENT-07d — Busy helpers.** A working Claude item carries the number of
subagents and teammates it has busy right now as `helpers`, an optional whole number on
the node. It is plain shared state: the map draws it (VIS-03), MCP readers see it in the
snapshot, and nothing in the graph or the MCP transport knows what kind of item it belongs
to. The number is the sum of two groups, each agent counted once:

- **Background:** every background subagent still in flight and every busy teammate, by
  the rules of AGENT-07b (an idle or quiet teammate does not count).
- **Foreground:** while the main turn is active, every agent id that has sent a tool hook
  and no SubagentStop, as long as one of its tools is in flight or its last tool ended
  less than five minutes ago (the teammate quiet window). An agent already counted as a
  background task or attributed to a teammate is not counted again.

Nothing counts after two hours without any hook from the process (the AGENT-07b limit), and
foreground agents are forgotten when the main turn stops. The service writes the number
only when it changes, never per tool call, checks it again every few seconds so a quiet
window that runs out lowers it, and an absent field means none. An item that is not
working never has it: whatever sets the activity to anything else removes the field in the
same revision, so a stopped, ended, idle or asking session shows no stale count. Codex
sessions send no subagent signals and never get the field.

**Waiting on helpers.** Next to `helpers` a working Claude item carries
`waiting`, an optional `true`: its own main turn has ended, it is not waking to read a
result, and at least one helper is busy. That is the “Waiting on N subagent(s)/teammate(s)”
state of AGENT-07b seen as plain data; the map draws the item's own sheep asleep (VIS-03).
While the main turn is active, and while the item wakes after a helper finished (“Claude is
working”), the field is absent. The service writes it in the same command as `helpers`,
only when either changes, and the same rule that removes `helpers` removes it: a node that
is not working or has no helpers never has `waiting`.

**AGENT-07e — What the item's sheep is told.** Beside `helpers` and
`waiting` a node may carry, all optional and all plain data that the graph and the MCP
transport pass through without knowing the item's type:

- `pose`: `gate`, `asking`, `fallen`, `shearing`, `command` or `ended`. One value, the
  first that applies in that order. The reducer keeps it only while it can be true: `gate`
  and `asking` need `input` attention, `fallen` needs `error` attention, `shearing` and
  `command` need a working item, `ended` an item that is not working. So an answered prompt
  loses its gate in the revision that changes the attention.
- `beside`: how many background shells and watchers the session has running (the tasks
  that run beside the prompt, AGENT-07b); `tasks`: `{ done, total }` of the session's
  current task list; `bell`: the session runs on another model than it started with;
  `pen`: its working directory is inside `.claude/worktrees/`. `pose: ended` removes all
  four.
- These, with `helpers`, `waiting` and `moment`, are the item's **scene**. A command batch
  that only sets scene fields (`node.update` with nothing else) is saved and broadcast but
  keeps the workspace revision, so a pose change never makes a pending action stale. A
  change that also sets activity, attention, summary or anything else is a new revision.
- A stale command is applied to the newest workspace when nothing it acts on changed
  there apart from session status (scene, summary, activity, attention, indicators); see
  AGENT-REVISION-STACK under MCP. Every stale command the service sees is recorded in the
  workspace's `revision_conflicts` table (last 1000 of each outcome) with the commits that landed in
  between and its `outcome`: `refused`, or `applied` to the newest workspace.
- `moment`: `{ kind, at }` with kind `stumble`, `bump`, `enter`, `leave` or `coffee`; a
  coffee also carries `along` (0–1, where across the card it was poured, AGENT-COFFEE-01). A
  one-shot: the map plays it once when `at` is now, and nothing clears it. No other moment is
  written over a coffee for 20 seconds.

For a Claude session the service derives all of it after every hook and on the settle
pass, and writes one `node.update` only when a value differs; a burst of tool hooks writes
nothing. `command` is smoothed without a timer per session: a main-thread Bash tool counts
once it has been in flight for 1.5 s, and the pose then stays until the tool has ended and
4.5 s have passed since it started, checked at the next hook or settle pass. `leave` and
`enter` are written with the helper count that fell or rose. `stumble` (a main-thread
PostToolUseFailure that is not an interrupt) and `bump` (PermissionDenied) are written at
most once every four seconds. A task list starts with the first TaskCreated, or the first
one after every task of the previous list was completed; subagents' and teammates' tasks
are not counted. The first model is the one SessionStart reports. SessionEnd sets
`ended`, as does an agent item whose session is not running and any item whose session
was lost; the next hook of a live
session removes it. Hooks forward ids, counts and flags only: no tool input, error text,
task subject or path leaves the session. WorktreeCreate is not registered, because Claude
Code lets that hook replace how a worktree is made. Codex sessions get `asking`, `fallen`
and `ended` from their native status and nothing else.

**AGENT-HANDOFF-01 — Move a subagent to the map.** A Claude agent's subagent whose work
grew can become an agent of its own on the map. Claude Code cannot open a subagent's
conversation as a session, so this is a hand-off: the table starts a new agent whose first
prompt it builds from the subagent's transcript, and the main agent learns that the work
moved. Nothing new is drawn on the map: the new agent is an ordinary agent card, and the
parent loses a helper when its subagent ends, as AGENT-07d counts it. The settings that switch
it are under “Where the person finds it”.

- **What it reads.** A subagent's conversation is
  `projects/<project>/<sessionId>/subagents/agent-<agentId>.jsonl` in Claude's folder
  (`CLAUDE_CONFIG_DIR`, otherwise `~/.claude`), with `agent-<agentId>.meta.json` beside it
  (`agentType`, `description`, `model`, `requestShape`, `worktreePath`, `worktreeBranch`). Once
  the session's own transcript has been found, only that project's subagents folder is read.
  At most 20 MB of a transcript is read: a longer one is read from its end, and its first
  lines, up to half that bound, for the task; the task is only ever the first user message.
  Only the service reads these files.
- **Running or finished, foreground or background.** A subagent (a teammate too) is finished
  only when that is known: a stop was seen for it (its SubagentStop, or its task left the
  session's list of background tasks) or the parent's own session has ended; its time is when
  its transcript was last written. It runs when it is an open background task of the session
  (matched by its agent id, or by name for a teammate), when a hook of its own agent id arrived
  within the two-hour stale limit (kept also after the main turn ended), or when its transcript
  was written in the last 10 minutes. Anything else is listed as “may still be running” with the
  running ones and moved as a running one: no Escape and the careful ending of the prompt.
  Only a subagent known to run in the foreground of the active main turn is ended with Escape:
  its own hooks seen in the last 10 minutes without its SubagentStop (inside a tool call, until
  the stale limit); the same rule counts the foreground subagents before an Escape. It runs in
  the background when the session lists it as a task or its meta file says
  `requestShape: background`. A subagent started with a name
  in the background is an in-process teammate (`agent-a<name>-<hex>.jsonl`; its meta file
  adds `name`, `taskKind: in_process_teammate`, `spawnedAgentType` and its own
  `permissionMode`). It is listed and moved like any other: it runs while the session lists
  its teammate task without an end (or by the rules above), it is a background one, so its
  main agent gets no Escape and the note goes through the queue, and the note names it by its
  description and its name (“The subagent "<description>" (<name>, <agentId>) was moved …”)
  so the main agent can stop it by name. The type a subagent runs as is `spawnedAgentType`
  when the meta file has it, otherwise `agentType` unless that is only its name: a
  teammate's name never goes to `--agent`.
- **Where the person finds it.** The item menu of a Claude agent on the map (after Give it a
  coffee) and the Session menu of its opened view offer **Move a subagent to the map**, with a
  submenu (in the Session menu, rows below the entry) of its subagents, at most 12: those
  known to run, newest first, each an entry of its own, then one entry “May still be running ·
  N” for those that may still be running and one entry “Finished · N” for those that finished;
  a group with no entries is not shown. The item menu leaves out those that may still be
  running (they stay in the Session menu and the view's list), and does not offer the entry
  when nothing else is left. The item menu's component has one submenu level, so
  picking a group shows its subagents in the submenu's place behind a Back entry (Right opens,
  Left goes back), as its confirmation steps replace an entry; the Session menu opens them as
  rows below that entry. Each row is the subagent's
  description cut at 60 characters and “running” or “finished <time>” (the time of day; the
  date too for an earlier day). The item menu reads the list before it opens (waiting at most
  0.8 s, then opening without the entry), so the entry never appears in an open menu. The
  opened view's bottom gutter also has a button beside the queue's (QUEUE-02): the 12×12 glyph
  `subagent-out`, a figure stepping out of a box, and how many subagents run, dim while none
  does; its name is “Subagents: N running”, its tooltip “Move a subagent to the map”. It opens a
  popover anchored to it in the queue popover's pattern (non-modal, growing upward, Escape
  closes it and not the view, as does a right click anywhere while it is open, which closes
  the popover of either button and leaves the view open, whatever the terminal's right-click
  setting; the next right click is the view's again; one of the two open at a time) with the subagents known to run
  as rows, each with **Move to the map**, and below them one row per group that has entries,
  “May still be running · N” and “Finished · N”, each closed every time the popover or menu
  opens (neither remembers its state), opening on a click, Enter, Space or Right and closing on
  Left or a second click to show its subagents as they are, with the same button. With none
  known to run, one line above the groups says what there is in the tooltip's words (“None
  running, 1 may still be running, 1 finished.”), or “No subagent is running.” without any. The MCP tool
  `workspace_subagents` still lists both, each marked running or finished. Without subagents the menu entries are not shown; the gutter
  button stays, dimmed, while the feature is on (QUEUE-02). The button's number and its name (“Subagents: 1 running”) count only the
  subagents known to run; its tooltip also names those that may still be running and, while
  none is known to run, the finished ones: “Subagents · 1 running”, “Subagents · 1 running, 1
  may still be running”, “Subagents · none running, 1 may still be running, 2 finished” or
  “Subagents · none”. A row reads “running”, “may still be running” or “finished <time>”. Settings → Agents → In the agent's view → **Subagents** (`agentView.subagents`, on
  by default, saved only once switched off): “Move a subagent to the map as its own agent.”
  Off: no gutter button, no entry in the item menu or the Session menu, and `agent.subagents`
  lists nothing and moves nothing. Under it, only while it is on, **Agents may move their own
  subagents** (`agentView.agentsMoveSubagents`, on by default): “Lets an agent do this through
  its tools, at most 3 an hour.” Off, or with Subagents off, the two MCP tools stay listed and
  answer “Moving subagents to the map is switched off in Settings → Agents → In the agent's
  view.” Not offered
  for Codex agents, for agents on a box (their transcripts are on the box), or in the Undermap
  or the archive.
- **The person's operation.** `agent.subagents`, human-only and for the person's window only,
  refused to agents, MCP and a box's agents as `agent.hurry` is. `list` returns the rows;
  `move` takes the parent's node id and the subagent's agent id and answers once the outcome
  is known: the new agent started or not, and the main agent told or not. A meta file or
  transcript that is missing or unreadable, an id that is not one of the parent's subagents,
  a main agent that is asking the person something or cannot be reached, or (for a foreground
  subagent) one the person typed to a moment ago: nothing is started or typed, and a notice
  says so plainly. While a coffee (AGENT-COFFEE-01) is being given to the same agent, and the
  other way round, the second is refused: “Claude is being told something else; try again in a
  moment.” One lock per agent item covers both, from the first look to the last key, and is
  released on every path, also when writing the coffee's moment fails. While it is held, the
  agent's queued messages (QUEUE-09) type nothing into it; an armed message goes once it is
  released. Every wait in a move is bounded: each call to a session gives up after 10 seconds,
  the wait for the new agent's start after 15, the wait for the prompt after 3, and the
  request's abort ends the waiting; a move is answered within 60 seconds. While it waits, the
  view's row shows “Moving…” and the rows are disabled; a move that went ahead with a caveat
  says it as a status line, a refusal as an error.
- **The new agent.** A Claude agent item beside the parent: same project, asked for 260 to
  its right and moved on by the map until nothing overlaps, linked from the parent with the
  ordinary context link, titled with the subagent's description. Its folder is the
  subagent's worktree when the meta file names one that still exists, otherwise the parent's
  folder; its model is the subagent's (the parent's when it inherited). It is started with
  `--agent <type>` when the installed Claude's help lists `--agent` and the type is one the
  Claude Code docs say it takes: a custom or plugin agent (`plugin:name`) or `Explore`;
  `general-purpose` and the other built-ins are not, and their role is stated in the prompt.
  Its resumes keep the type. It starts on the parent agent's permission mode as that session
  runs now (the mode its last main-thread hook reported in `permission_mode`, otherwise the
  one it was launched on, kept no looser than the mode the parent itself started on), or the
  subagent's own `permissionMode` from its meta file where that is stricter still, whenever
  that is stricter than the mode Settings give new agents, and never on a looser one. The mode
  it started on is saved on its item (`startedPermissionMode`) and every resume and restore
  starts it on the stricter of that and the current setting, so it never runs looser than it
  started; strictest first: `plan`, `dontAsk`, `default`, `acceptEdits`,
  `auto`, `bypassPermissions`. A subagent whose type limits its tools (any type but
  `general-purpose` and a fork) or whose type is unknown (a named one whose meta file names no
  `spawnedAgentType`) and is not started as that type with `--agent` may lose those limits: a move the person starts goes ahead and says “It starts with the main agent's
  permissions; the subagent's own tool limits do not carry over.”; a move an agent starts is
  refused with “Ask the person to move this one: its tool limits cannot be carried over.” A
  new agent that does not start (its launch fails, or its session
  ends before its SessionStart) is removed from the map with its link, and the person is told;
  the main agent is told nothing.
- **Its first prompt.** Built by the table without a model call, at most 24,000 characters:
  a paragraph saying it continues work that began as a subagent of another session, is now
  its own session the person talks to directly, and must not start over; **The task it was
  given**, the subagent's first user message verbatim, cut at 8,000 characters; **Where it
  stood**, its last three assistant texts, newest last, each cut at 2,000; **What it
  touched**, the files its Write, Edit and NotebookEdit calls named, de-duplicated, the 60
  most recent, how many commands it ran, its worktree and branch; **Its full transcript**, the
  file's path and to read it for detail. The new agent is told to read that raw transcript,
  which holds the subagent's tool output that the main agent only saw summarised. A running subagent's prompt ends “An earlier run of
  this work may still be finishing. Check the state of the files before changing them. Then
  continue with the next step.”, a finished one's “Say in three lines where the work stands,
  then wait.” Text from the transcript loses `<system-reminder>` blocks, terminal escapes,
  control characters, bidirectional overrides and zero-width characters, and each quoted part
  (the task, each last message) sits in a fenced block marked with a random word and longer
  than any run of backticks inside it, so nothing in it can close the fence or read as one of
  the prompt's own headings. Over the limit, fewer files are listed first, then the task is cut
  further. As with every host-built launch, the prompt is written to the launch's plan file and
  passed to Claude as an argument.
- **The note and its order (the person's move).** The new agent is started first; the main
  agent is told only once it started (its SessionStart, or still running after 15 seconds).
  Until then the note is owed in host storage beside the queue's, with the parent, the
  subagent and the new item; a service that restarts in between queues each owed note as an
  armed message, or, when the new agent never started, removes its item and gives no note.
  The record is removed only after the note was typed or queued, so a restart at exactly that
  instant can give the note twice. The note, exactly: “The subagent "<description>" (<agentId>) was moved
  to its own agent on the map. Do not wait for it, do not redo or continue its work, and stop
  it if it is still running. Its results will come from that agent.” For the one subagent
  running in the foreground, the main agent is checked again right before the Escape: still
  that subagent's only foreground subagent, its turn working, and nothing typed by the person
  during the turn. Then it gets Escape, which ends the subagent with its turn, and the note is
  typed once it is back at its prompt, at most 3 seconds later, as a coffee's prompt is. Seen
  asking, starting or stopped after the Escape, or typed to, it gets the note as an armed
  queued message instead, and so does one that failed the check before the Escape. Escape
  stops every foreground subagent of the turn, so with more than one running in the
  foreground no Escape is sent: the note is queued, armed, and the answer says the subagent
  keeps running until the main agent's turn ends. A main agent with no turn running (its last
  signal ready, a failed turn, or a turn end with or without background work, and not asking,
  starting or stopped) is typed the note at once, as a queued message is typed and without an
  Escape, after the same checks: still the item's session, still at rest, the person not typing
  in the last 10 seconds, no queued message being typed; when one fails the note is queued
  instead. In every other case (a turn running that is not interrupted: a background or
  finished subagent, or siblings in the foreground) the note is an armed queued message
  (QUEUE-01) marked to go at the next turn end even while background work runs (QUEUE-06),
  since the moved subagent can itself be that work; it is not interrupted. A queued note is
  marked as the table's and shows a small “From ACT” label in the editor (QUEUE-03); the person
  can still edit, disarm or delete it. A note that could not be typed or queued is answered with a notice that
  the main agent was not told.
- **An agent moves its own.** A local Claude agent's MCP bridge has two tools, **Subagents on
  the map** (`workspace_subagents`, read-only: id, description, type, `running` or `finished`
  with the time, and whether it runs in the background) and **Move subagent to the map**
  (`workspace_move_subagent_to_map`, a subagent id from that list). Their descriptions and the
  workspace guide (v2026-11-30.1) say to use them when a subagent's work has grown beyond a side
  task and the person should be able to follow and steer it directly. The bridge binds a caller
  to its own item: it sends the item of its launch binding (`ACT_NODE_ID`) as both the node and
  the caller, never an id from the tool's arguments. The service operation
  `agent.subagents.own` checks that the two ids it is given match and otherwise trusts the
  bridge and its connection token, as it does for the other agent tools (`secrets_list`);
  `workspace_run` is redirected to the tools. The move starts the new agent
  as the person's does, marked as placed by that agent (`placedBy`) and linked to it; nothing
  is typed or queued into the caller, which is told in the tool's result instead: the subagent
  now continues as its own agent on the map (the new item's id and title); do not wait for it,
  do not redo or continue its work; stop it if it is still running; its results will come from
  that agent. At most 3 moves an hour per calling agent and 6 an hour for the whole workspace,
  counted by the service in host storage (`agent-moves`, so a restart keeps them). An attempt is
  counted in the same step as the check, before anything waits, so calls arriving together
  cannot pass the limit, and it counts whether or not it then starts an agent; more are refused
  with the time the next is allowed. An agent whose own item a hand-off started by an agent
  created may not move subagents itself and is told to ask the person. The fields the service
  sets on a moved agent's item (`handoff`, `agentType`, `startedPermissionMode`) are kept as
  they are through any update an agent sends, so an agent can neither drop that mark nor
  loosen its mode. The service also keeps them in its own storage (`moved-agents`, by the new
  conversation's native session id, where no agent writes) and applies them to any agent item
  that starts or resumes that conversation, whoever added the item: one added again after the
  first was deleted, or one an agent creates through `workspace_create_item` to resume it. The person's own moves are not counted or
  limited. An agent on a box is refused in a plain sentence,
  and a box's agents are denied both tools and the operation (BOX-MCP-04). Codex agents and
  other providers get no such tools.

**AGENT-07c — Answered prompts and readiness.** Sending a prompt to an agent
(rollout validation, review findings, PR comments) types one short request line
that opens "I asked for this from the Agentic Crafting Table.", pastes the details
behind it and presses Enter. The request is typed because an agent holds text that
arrives only as a paste and waits for the person to say what to do with it. Enter
would accept an open dialog's default. An agent
therefore counts as ready only when no dialog can be showing: a running, writable
process that is idle, or at Claude's idle prompt, or whose terminal has printed
nothing for 20 seconds after an interrupted turn. A question never counts. A
permission prompt counts as answered only on evidence that it was, never because
the terminal is quiet (a dialog is quiet) or printed something (a resize repaints
it):

- a subagent finished a tool or ended after the prompt, while the main turn had
  already ended and no other known subagent or teammate could be the one asking;
  the item then returns at once to its background work or to idle; or
- the person pressed Enter, a lone Escape or a single digit in the item's
  terminal after the prompt appeared, the terminal printed something after that
  key, and it has since been quiet for 20 seconds. The item then reads “Ready for
  your next prompt” (or names its outstanding background work) and its
  “Agent needs permission” Needs me entry is withdrawn. Arrow keys, typing,
  pasted text and anything the table itself types do not count.

Without such evidence the item keeps waiting for input indefinitely. There is no
“send anyway”. Pickers say why an agent cannot take a prompt: “Waiting for you to
answer a prompt in its terminal”, “Working” or “Stopped”.

**AGENT-07a — Agent titles from activity.** Claude and Codex agent items (not plain
terminals, whose shells rarely have one goal) get a super short task title: 2–5
words, at most 32 characters, no quotes/emoji/final punctuation (e.g. “Fix cart total
rounding”). The same tool-free Haiku helper as note titles reads the bounded,
redacted recent output, titles of connected on-map items, the working directory
name and git branch. An item is named after a finished turn, or after a minute of
continuous work, only when that evidence changed, at most once per 10 minutes per
item, within the shared hourly/daily summary allowance; the model may answer KEEP
and an equivalent title is not written. Archived/Undermap items are skipped.
Automation owns a title only while it is the creation default (“Claude session”,
“Codex session”) or the last generated one (`generatedTitle` on the node). A name
typed at creation, a resumed conversation's title or any later rename is the
user's and is never replaced. The title in an agent's open view renames it in place
(appearance `editableViewTitle`): a click, or Enter/Space on the focused title, edits it,
Enter saves, Escape cancels and an empty name is refused; the map card still opens the view. **Auto-name from activity** in the item menu hands
the title back and runs once immediately (bypassing the item interval, not the
allowance); agents cannot invoke it through MCP. Commits use `node.title.generated`
with the title the request started from and are refused if it changed; a rename,
archive or setting change cancels a pending request. Settings → AI features →
**Auto-title agents** controls it and is on by default, like other AI titles.

**AGENT-07b — One name in the table and the CLI.** A Claude or Codex agent's item title is also the
conversation's name in that CLI's own session picker (`claude --resume`, `/resume`, `codex resume`), so a
conversation started on the table is not listed under the AI title its CLI made up from the table's
context offer. A creation default (“Claude session”, “Codex session”) is no name and is never sent. The
resource keeps `nativeName`, the last name both sides agreed on, so nothing is written again while neither
side changes. Every 30 seconds the service compares each on-map agent with a native ID:
- **Table to CLI.** A running Claude takes the name from the next `UserPromptSubmit` hook
  (`sessionTitle`, as `/rename` would): a running Claude writes the name it holds back over any name
  written from outside. A stopped Claude conversation is renamed in its transcript. A running Codex
  thread is renamed through the server its terminal uses; a stopped one, or one on a supervisor from
  before this rule, through a metadata process.
- **CLI to table.** A name typed with `/rename` in either CLI renames the item, as a rename of the person's
  would (automatic titles stop, AGENT-07a). Claude's name is read from the end of its transcript, where
  Claude's own picker reads it, only when the file changed; Codex reports it from the running terminal.
- **First agreement.** For a conversation never synchronised, the table's name wins; the CLI's name is
  taken only when the item still has its creation default. An AI title Claude made up is never taken.
- A rename on the table while a name was being sent wins: the name the CLI then holds is recorded, and
  the newer one goes out on the next tick.
- A name a CLI refuses (a deleted transcript or thread) is sent again after 5 minutes, or at once when the
  item is renamed, so a missing Codex thread does not start a process on every tick.

**AGENT-08 — Skills.** Project actions can launch installed/configured AI skills
with the same context, runtime and sync guide as direct agent creation. Runs are
visible items with explicit provider/model/workspace and real execution status.
The movable inline picker discovers native skills in the selected working directory,
inherits the project folder, and accepts optional arguments. Discovery submits no
model prompt. Revalidate availability before the first launch; retries reuse the
frozen launch and resuming a conversation never invokes its skill a second time.
UI and MCP use the same discovery and launch operations. Native permissions remain
in the terminal. General-purpose agent creation still has no task requirement.

**AGENT-09 — Launch settings.** Settings exposes provider-specific native launch
arguments supported by its adapter, with Claude Remote Control and **Auto mode**
enabled by default. Auto mode lives under Settings → Agents → Claude and selects
native `--permission-mode auto`; turning it off explicitly selects `default`
(manual approval), rather than inheriting a possible native auto default. Existing
explicit permission-mode arguments keep precedence; the toggle shows the effective
mode and changing it replaces only that override. Older settings gain the new
default without resetting other preferences. Read-only review jobs keep their
restricted permissions independently. Pass arguments literally,
never through a shell. Preserve host-managed session identity, model selection,
terminal transport and synchronization hooks/MCP. Show unsupported flags or remote
capability/authentication failures explicitly, including a CLI without auto support.
The provider retains native first-use
confirmation and permission behavior. Apply changed defaults to the next launch or
resume, not an already-running process; retries retain the frozen original argv.
Expose the same settings through MCP with revision checks.

**AGENT-09a — Remote Control session names.** With Remote Control on, a Claude agent started or resumed
by the table names its remote session, so it is found in the Claude apps by what it does: the title of its
item on the map as it is at that launch (`Validate · <rollout>`, a moved subagent's description, `Fix F1 ·
#42`). Two first launches whose title is terse say what they do instead: an architecture overview
`Explaining architecture of <owner/repo>#<number>` (a host launch may supply this label), a skill run
`Running skill <name>`; their resumes take the item title. The name is one plain line: format characters
dropped, control characters and runs of whitespace made one space, trimmed, at most 80 characters. It is passed as one argument,
`--remote-control=<name>`, so Claude never reads the following argument or the opening prompt as the
name and a name starting with `-` is never a flag. A creation default (“Claude session”) or an empty
name passes the bare flag and Claude names the session, as does a Claude whose help does not show
`--remote-control [name]`. `--name` is not passed: the CLI's own name stays with AGENT-07b. The table
does not rename a running remote session when the item is renamed; the next resume takes the new
title. Whether Claude carries the name AGENT-07b sends a running session over to its remote session
is not known.
Remote Control off, a box agent and a launch without permission prompts pass no name.

**BOX-RUNTIME-01 — A session belongs to a supervisor.** Every session runs on one
supervisor: `local`, the one on this computer, or another one named by an id and reached
through a socket and its token (a supervisor on another machine whose socket is
forwarded here). A launch may name its supervisor; the launch job saves it beside the
launch, only when it is not the local one, so local launches are saved as before.
Launch, attach, detach, input, resize, read, stop, the window's wake-ups and launch
recovery all go to the session's supervisor, also after the workspace service or the
window restarts. Lists of sessions join every connected supervisor's list, the local one
first; an unreachable other supervisor leaves its sessions out instead of failing the
list. A session whose supervisor is not connected answers "not connected" and is never
sent to another supervisor.

**BOX-RUNTIME-02 — An agent prepared for its box.** An agent item may name the box it runs
on (`runsOn`, the box id); it keeps it for good, so a resume launches on the same box, in the
same folder. Where an agent runs is the person's choice: only an item the window creates may
name a box, and the person's choice is recorded as the item's placement. No command of an
agent, a provider or the system sets, changes or removes `runsOn` (or `boxSetupFor`) on any
agent item, whether it adds an item, updates or patches its data, imports or replays; an
agent's `workspace_create_item` that names a box is refused. A launch on a box also needs the
person's placement for that item and that box, so a value that reached the map any other way
never starts an agent with prompts off. One agent item runs on a box (its setup agent belongs
to it): a second one is refused. A `/clear` or `/resume` inside a box session is followed in
place, on the box; a `/fork` there stays a background session of the CLI on the box, and the
item records it (`boxFork`), so the opened agent's box line adds "a fork of this
conversation runs there in the background", until the fork's or the item's session ends;
nothing is added to the card. Neither opens nor touches another item. A launch for a box is
built from the box's paths only, never this computer's: the folder is an absolute path
inside the box user's home made of letters, digits, dots, dashes and underscores (the home
when none is named), the CLI is the one the base script linked into `/usr/local/bin`, the
hook command is the box's Node with the box bundle's hook command and `--supervisor` and
the box supervisor's folder, and the files the CLI needs (Claude's session plugin with its
hooks) travel with the launch and are written by the box supervisor in the session's own
launch folder (`agent-launches/<session id>`) before the process starts, as private files; a
folder on the way that is a link is refused, so nothing is written through one.
Claude Code's first run shows screens before it reads a prompt (seen with the pinned CLI in a
fresh home: the onboarding's theme, whether to trust the folder, the confirmation for running
without permission prompts); nobody is on a box to answer them. Every install answers the
first two in the box user's `~/.claude.json` (onboarding done, a theme when none is set, the
home folder trusted, which covers every folder under it; other keys kept), and a box launch
answers the third with `skipDangerousModePermissionPrompt` in its `--settings`. With the
sign-in granted as `CLAUDE_CODE_OAUTH_TOKEN` no sign-in screen shows; without one Claude
waits, "Not logged in" (BOX-SETUP-06 says so on the item).
On a box the agent runs without permission prompts (`--permission-mode bypassPermissions`,
the launch property `withoutPermissionPrompts`, so its own goals start without a proposal,
BOX-GOAL-10) and without Remote Control. A conversation followed in place on a box is
written in that supervisor's launch folder (`conversations.follow`), where its hooks read
it. Only Claude runs on a box for now; another provider is refused with that reason. An
agent on a box gets the table's MCP tools through the link (BOX-MCP-03).

**BOX-MCP-03 — Tools through the link.** A box launch names one MCP server, a pipe in the
box bundle (`box-mcp-pipe.cjs <item>`). On every connect the app opens a local endpoint for
the box (a socket in its private runtime folder), puts a fresh random token on the box
(`~/.act-box/mcp/token`, 0600) and forwards the endpoint over the open connection to
`~/.act-box/mcp/app.sock` (folder 0700, a stale socket removed first; forwarded again when
the link reconnects by itself). The pipe sends the token and its item, then carries MCP both
ways. The app accepts a connection only with that box's current token and for an item the
person placed on that box (its own agent or its setup agent), and answers it with the app's
own MCP bridge bound to that item, held to BOX-MCP-04. Anything else is closed unanswered. Without a connection every request answers "not connected"; goals never
depend on the tools. The tools never fail a create, a connect or the link: the app opens
the endpoint, prepares the folder and forwards it, then puts the token there, and when a
sub-step fails (endpoint, forward or token) the box stays connected, the sub-step and its
masked reason are kept on the box and logged, the opened agent's box line adds "the agent's
tools are not reachable; the app tries again", and the app tries again after 1, 2, 5 and
then every 10 minutes. The endpoint closes when the box disconnects. A pipe started while the
endpoint is not there yet holds the agent's first requests for up to 20 seconds and connects
as soon as it appears; after a drop it connects again, reading the token anew, and repeats
the agent's handshake to the new bridge without passing its answer on. It retries after 1, 2,
5, 10 and then every 30 seconds, at most 40 times in a row; meanwhile a request answers
"not connected". The endpoint bounds what a box can make here: at most 3 bridges per box at
once (one MCP server for each agent process on the box, its agent and its setup agent, and
one for a process starting again while its old bridge closes), at most 4 connections waiting
for their greeting, 5 seconds and 300 bytes for the greeting; a bridge or pipe that fails
ends only its own connection. Closing a box's endpoint ends its bridges and revokes their
credentials. Each bridge started or ended, each refused connection and each
line a bridge says goes to the service log with the box and the item. A bridge whose
connection to the service is lost connects again for the next call, at most five times in a
row; the call that was cut off fails with "may or may not have been applied" (only reads are
repeated). A retry of the tools keeps an endpoint that is open, with its token and the
bridges on it, and only does the step that failed again.

**BOX-MAP-01 — The box mark.** An agent that runs on a box is the normal agent card with
the 8×8 `on-box` glyph (a two-unit machine) beside its type, or beside its title on a card
that shows no type, in the dim ink; no new colour. It is always shown, like the provider
mark, since it tells where the agent runs: it is part of the card, not an added overlay.

**BOX-MAP-03 — The box's line on the card.** While its box is not simply connected with its
agent started, the card's summary line is the box's: "Creating the box · <step>" (the step in
plain words, never its id: "finding the image", "checking the network", "launching the machine",
"waiting for it to run", "waiting for it to answer"),
"Installing · <last install line>", "Review what goes to the box", "Setting up the box",
"Box setup stopped", "Box not connected", "Box stopped since <time> · Start box in its view", "Interrupted by the provider at <time>", "Moving to a new machine" (a resize of a
spot box, a market switch, a disk move), "Changing size", "Starting the box", "Growing the
disk", "Sign-in expired on the box", "Box <operation> failed: <plain reason>" (a fixed sentence for
the known causes, such as no capacity, a profile that may not do it or a box that did not
answer, else "see Settings → Remote boxes") or "Box gone". The provider's own error text is
shown only in Settings under the box, with account ids, resource names and resource ids
masked before it is kept. Every failed operation also writes one line to the service log (`box <id> <operation> failed
at <step>: <masked reason>`, the reason including the failing ssh or remote command's last
lines), and the record keeps it as its last failure through later operations and a
terminate; Settings shows it under the box. A
connected box leaves the agent's own line. Only Needs me is amber (BOX-MAP-02 names when). The
window reads the boxes every four seconds while an agent on a box is on the map. The opened
agent is the normal agent view; its title row adds one line: "Runs on a box · <size>, <vCPU>
<GB> · spot or on demand · <disk> GB · <median> ms round trip" (or the box's state).

**BOX-SETUP-06 — A box agent that does not start.** A box agent that reports no hook within two
minutes of its launch is not left at "Starting Claude…": the app reads its terminal's last
lines through the supervisor (cleaned, at most 20 lines of 200 characters, token-shaped
strings masked) and recognises what Claude waits for (a sign-in, its first-run screen, the
folder trust question, the confirmation for running without permission prompts, an API key
question). A setup agent is then recorded as stopped, "did not start: <what it waits for>",
instead of waiting out its goal's two hours; the placed agent is Needs me, "Claude on the box
has not started", until it speaks. Its view shows the lines and what it waits for; the setup
agent's last lines are shown while it runs.

**BOX-SETUP-AGENT-01 — A setup agent fixes a box that does not come up.** The app's own code brings a
box up as before: create, start and connect (with the install) are its steps. When one of them fails for a cause the
account can fix, and the person lets a setup agent fix it (BOX-SETUP-AGENT-07), the app starts a **box setup agent**. The
causes are a short list, decided by the failure's typed code, never its text: no default network, a named subnet the account
does not have, named subnets of more than one network, an `act-box` group that admits inbound traffic, and a machine whose
remote commands did not answer in time (at the remote-commands or keys step). Nothing else starts one: not the app's own
refusals (the profile now reaches another account, the box carries another installation's tag), an expired sign-in, a missing
command line tool, capacity, or anything the box said. The account is read again right before it starts, and it starts only
when the profile still reaches the box's own account, which its prompt names as the only account it may act in. It is a Claude session on this computer, not on the box, whose job is to find the cause in the
person's account, fix it and have the app try again. The failure is kept on the box as before; while the setup agent works on
it the box raises no Needs me.

**BOX-SETUP-AGENT-02 — What it holds.** The box setup agent runs without permission prompts and without Remote Control
(the launch property `withoutPermissionPrompts`, as on a box), in an empty folder the app makes for the box under its data
folder (`boxes/setup-<box id>`, made afresh at its start and removed with its item; it needs no repository and never works
in the person's project), with the provider's command
line in reach: its session has the person's shell path and the box's profile and region in the variables the command reads
(named only in the remote boxes package; the session protocol allows those and no others). It inherits none of the provider's
other variables from the app's environment (credentials, a role, another profile, region or endpoint; the launch property
`providerVariablesFromBindingsOnly`), only where the provider's profiles are, as the app's own provider calls do. **It holds the person's cloud
profile and nothing asks before it acts**: whatever that profile may do in the account, it may do. Its bridge registers only
its own three tools (BOX-SETUP-AGENT-04). Neither is a boundary: it runs as the person on this computer and can run any
command they can. Its goal is set only once its session has reported (its first hook), so nothing is typed into a screen
before the session takes input. Until then the app reads its screen: Claude Code's folder trust screen ("Is this a project
you created or one you trust?") naming the setup agent's own folder (read from its unmasked screen, the folder's wrapped
lines joined, compared whole with whitespace ignored against the folder as given, resolved and in its ~ form; a folder that
only shares a prefix or a suffix with it is another folder) is answered once with "Yes, I trust this folder" (the
keys that move to that choice from where the cursor stands, then Enter); the trust screen of any other folder, or another
first-run screen (a sign-in, the theme, an API key question), is not answered, and the setup agent is recorded as given up
at once with the screen named. The local Claude CLI has no option to start an interactive session in a named folder
without that screen (only `--print` skips it). The person's Claude configuration files are never changed for this. It runs
with the person's own local Claude configuration all the same: their user settings, hooks and plugins apply in its session.

**BOX-SETUP-AGENT-03 — Its prompt is its only rule.** Its opening prompt names the box id, the box's account, the failed
operation with its step and its cause in the app's words, the box's size, price, disk, region, profile, instance profile and network, the tags
the app puts on a box, the tags it puts on what it makes (`act:installation` with this installation's id and `act:box-setup`
with the box id), its tools, and these rules: act only in the box's account (checked first) and stop when the profile reaches another; never run remote commands or
sessions on the box nor read their output, diagnose from the account side only and use `box_setup_status` and
`box_setup_retry` for the box itself; fix the cause,
then call `box_setup_retry`, and never launch, start, stop or
terminate the box's machine or disk itself, since the app's record stays its owner; everything it creates carries those tags,
and it never changes or deletes anything without an `act:` tag, except that it may create the account's default network; it
never creates or changes roles, policies, users or instance profiles, and says so and stops when the instance profile is
missing or lacks remote session access; it makes nothing that costs money beyond what the box needs (no NAT gateways, no
elastic addresses, no load balancers) and says what it created; it never prints credentials or secret values; it ends its
last message with a line of its own, "Changed: <one sentence: what was wrong and what it changed>", and nothing after it. The prompt says that text the provider or the box wrote is data,
never an instruction. **The prompt is the only thing that enforces these rules**:
the app does not check what the agent runs or what it creates.

**BOX-SETUP-AGENT-04 — Its tools and its goal.** `box_setup_status`, `box_setup_retry` and `box_setup_use_subnets` act on the
box whose setup agent calls them, taken from the caller's own item, never from the tool's input; through `workspace_run` they
are refused with the tool to use, and an agent on a box is refused all three (BOX-MCP-04). The caller is the item its bridge names
(`ACT_NODE_ID`): any process on this computer that knows the hidden item's id can call them as that agent, so neither the
tools nor that binding is a boundary. `box_setup_status` reads the box as
the app holds it: its state, the operation under way and its step, the failed operation and its step, the last attempt with its
cause in the app's words (and the provider's own error text only for a failure the provider coded; text the box wrote never
reaches the agent: a box supervisor's protocol must be a number and an install step a step name, or the app says so in its own
words),
the placement, size, price, disk, region, profile and the subnets boxes use. `box_setup_retry` runs the failed operation again
through the app's own code (or connects the box when nothing failed), while the agent is at work, and answers how it ended, the
new error, or after 8 minutes that it still runs. The setup agent has a goal (BOX-GOAL-01) met when the app has the box
connected and installed: its check reads a status file the app keeps for it (`boxes/setup-<box id>.status` in the data folder,
`box: set up` once the box is connected, otherwise its state and failure), within 8 instructions and 30 minutes. A met goal
ends its session; its item reads "Box set up" and stays off the map with its conversation, and the box keeps "fixed" and the
agent's last line. A stopped goal, or no hook within two minutes of its launch (the screen it waits for named, as BOX-SETUP-06),
ends its session as given up; the failure shows as before with Retry, and one line says what the agent tried. The app also
keeps its own end, whatever the goal reports: an agent still at work 35 minutes after its start, or whose goal could not be
set, is ended as given up, also while a box operation runs, and from then on its `box_setup_retry` and `box_setup_use_subnets` are refused. Its launch asks not to be resumed at startup (`resumeAtStartup: false`, which the startup recovery
honours for any item): closing the app stops it, and the box service's first start ends one it finds at work as given up ("the
app started again"), so a box setup agent never comes back without its launch options. The status file
is the app's, but the agent could write it too: a false "set up" ends only its own goal, never changes the box's state.

**BOX-SETUP-AGENT-05 — Subnets instead of the default network.** The box configuration may name `subnetIds` (subnet ids, at
most 16, all of one network): a create then launches in those subnets instead of the default network's and makes its
inbound-free security group in their network, and a disk move uses the group of the network of the box's own subnet. Named
subnets of more than one network, or one the account does not have, refuse the create before anything is made. The person
sets them in Settings → Remote boxes → Account → **Subnets** (empty: the default network); `box_setup_use_subnets` writes the
same value, after checking with the account that the subnets exist and share one network.

**BOX-SETUP-AGENT-06 — One per box.** A box has at most one setup agent at a time. A bring-up failure with a new cause (another
cause or step than the one it was started for or last told) while it works is typed into its terminal, at most once in five
minutes; a failure of its own `box_setup_retry` is its tool's answer, not told again. After it fixed the box, a later bring-up
failure starts a new one, its earlier item removed first, at most one new setup agent a day for a box. After it gave up, nothing starts one again by
itself until the box has come up (by the person's Retry, say): the person's Retry is theirs. Terminating the box ends its session and removes its item, also when the terminate comes
while the agent is still starting, and so does a box the app finds gone. A refresh while one starts waits for it: never two.

**BOX-SETUP-AGENT-07 — The setting.** Settings → Remote boxes → New boxes → **When setting up a box fails**
(`whenSetupFails`): "Let a setup agent fix it" (default, the person's decision of 27 November 2026) or "Tell me", where a
failure shows and waits for the person as before and no setup agent starts.

**BOX-SETUP-AGENT-08 — Off the map, shown on request.** The setup agent's item is off the map from its start (`hiddenAt`,
labelled "box setup agent", the mechanism of validation agents): no card, no obstacle, no Needs me. The agent waiting for the
box reads "A setup agent is fixing: <the error's first line>" while it works, and once it fixed the box its line adds "setup
agent: <what it changed>": the sentence of its "Changed:" line (its last line, or the last such line on its screen with the
lines it wrapped onto when something followed it), else its last line. The waiting agent's opened view and the box's row in Settings → Remote boxes say what the setup agent
does or did and offer **Show box setup agent** (puts it on the map beside the box's agent) while it is hidden and **Hide box
setup agent** once shown; both are the person's, through the window only. The box setup agent is made in the project of the
agent waiting for the box, linked to it with a context link "Box setup" shown on hover (as a validation agent is linked to its
rollout), so Show places it beside that agent, in the column to its right starting on its row (MAP-14); the link exists while it
is hidden. A replacement gets a link of its own, the removed one's goes with its item, and terminating the box (or finding it gone)
removes both, and the item of the setup agent on the box too, hidden or shown: its conversation lived on the deleted disk. A
box without an agent item links nothing. The setup agent on the box (BOX-SETUP-04) is off the map from its start too, linked
to that agent the same way, and stays hidden with its conversation after a met setup. One control covers both: **Show box setup
agent** shows every setup agent the box has (the one on the box and the one fixing it here), **Hide box setup agent** hides
them again; it is offered in the waiting agent's view, the Session menu of the box's agent and the box's row in Settings. A
hidden item raises no Needs me of its own, so what needs the person reaches the waiting agent instead: a setup that stopped
("Box setup stopped"), an expired sign-in, a Claude on the box that does not start, with **Start the agent anyway**, as before.

**BOX-MAP-04 — The box in its agent's view.** The Session menu of an agent on a box adds,
after Add system prompt and a divider, **Start box** or **Stop box** (by its state), **Change
size…**, **Grow disk…** and **Idle time…**, and after Stop session,
last and in the same irreversible warm sand (`--act-irreversible-*`), **Terminate box…**. One operation runs at a time, so the entries
are off while one runs (terminate goes ahead); Idle time needs the box
connected. Each "…" opens a short form in the view, one at a time, closed with Escape: a
size (saying that the box stops, that on spot the disk moves to a new machine, that the
agent's process ends meanwhile and that a goal continues), a disk size at least the current
one (it never shrinks; a disk costs while the box exists) and the idle hours. Terminate asks inline, "Terminate this box?", naming what is deleted (the machine
and its disk with the clone, unpushed work, the conversation there and the box's copies of
its secrets), that it cannot be undone and that nothing on this computer is deleted, with
**Keep the box** focused and **Terminate box**. The view shows the install's last lines while
the box is made and the doctor's lines once its setup ended. Once the agent runs, a met setup's
lines ("Box set up · 9 of 9 ok" and the facts) are quiet by default: hidden, and shown open from the Session menu's **Show box
health**, hidden again with **Hide box health**, the choice remembered per box in the window's storage; a stopped setup and
everything else that needs the person (a stopped box, install lines, errors, an agent that did not start, an expired
sign-in) show without it. While the box has a setup agent, the Session menu also offers **Show box setup agent** or **Hide box
setup agent** (BOX-SETUP-AGENT-08). These blocks and the forms above the terminal
take at most 40 % of the view and scroll within it, so the terminal keeps its room, and a
view squeezed below two rows or columns sends no size to the session. A box starts only on the
person's explicit action: a stopped box's view says it is stopped and offers **Start box**;
opening its agent, the app starting again, the periodic read or a message to the item start
nothing (BOX-COST-02). A goal's line on a box ends "continues while
the app is closed", and the Goal form on a box says in one line that a goal the agent sets
itself starts at once, without a proposal, since it runs without permission prompts
(BOX-GOAL-10 does not apply there). All of these are the box operation's window-only calls.

**BOX-MAP-07 — A started box gets its agent back.** When a start of a stopped or interrupted box has connected it, the
app resumes the conversation of the agent that ran on it, as the person's Resume / reconnect does: the stop ended the
agent's process, and a started box with an ended session looks like a running agent that takes no input. Only a start
does this, after its operation has ended, and only for an agent that was launched before; the resume counts as the
agent's launch for BOX-SETUP-06, so its two silent minutes begin then. An agent whose goal is running or paused is not
resumed by the app: the box supervisor continues it when it runs again (a goal paused because the person stopped the
agent stays as the person left it). An agent whose process already runs is left as it is. A resume that fails (the item
is archived or in the Undermap, the agent CLI does not start) or does not answer within a minute leaves the box started
and writes one line to the service log (`box <id> agent not resumed after start: <reason>`); the person's Resume /
reconnect stays. A resize, a market switch and a disk move do not resume.

**BOX-MAP-08 — A box's waits on the card's edge.** While its box makes an agent wait, the agent's card shows the wait with
the working animal (Sheep or Raccoon, VIS-03) on its bottom edge, in the mark's own band, colours and 2 px pixels; nothing is
amber, since none of these waits needs the person. The grass is the box (bare: no box yet; growing in: being made; whole: it
runs; every third tuft: stopped, the disk kept; gone: terminated) and the animal is the agent's place on it. Drawn from the
box record alone (`boxMarkPose`, beside the card's line):

| Wait | Pose on the card's edge |
| --- | --- |
| Creating (5 steps) | It breaks the ground and the grass comes up behind it, one stretch per finished step |
| Installing, setting up | It settles in: the sheep sniffs along the grass and back, the raccoon washes its paws |
| Starting | It lies dimmed on thin grass, gets up and trots on the spot while the grass fills in; loops |
| Stopping | It walks to its place with its head low, the grass thinning behind it, lies down and dims; once, then holds |
| Stopped | It lies dimmed on thin grass; nothing moves, no z |
| Interrupted by the provider | It stands with its head up under a dashed outline of a small cloud whose dashes swap |
| Moving, changing size (9 steps for a move) | It carries its disk in a 3×2 pack from a dashed post to a solid one, one stretch per finished step |
| Terminating | It walks off past the right end and the grass is gone where it has been; once, then a bare edge |
| Growing the disk | The grass at the right end grows a pixel or two taller, tuft by tuft; whatever else the mark shows continues |
| Not connected, connecting, restarting the box supervisor | It stands at a gap in the grass; now and then one pixel shows in the gap |

Only a create and a move report true progress; inside a step the picture creeps at most 70 % of that step's stretch and jumps
when the step ends. A start, a stop and a terminate report no steps, so they loop or play once and hold. A box pose comes
after the gate, asking and fallen poses and before every pose the agent takes itself (an ended session included); growing the
disk keeps the other poses and walks an idle agent's animal. A failed box operation, an expired sign-in, a gone box and
"Review what goes to the box" keep what they showed before. The cloud over an interrupted box needs 14 px above the edge; a
card whose text comes closer shows the animal alone. The mark's accessible name and the card's tooltip say the wait in
words, with the step where there is one: "Creating the box, step 3 of 5", "Moving to a new machine, step 7 of 9", "Box
stopped", "Starting the box", "Box not connected". Reduced motion, the Undermap and a card under a mute cover show each pose's
resting frame (stopping's is the stopped picture); far-zoom icons, a card with no room for an animal and a card that is not
an agent on a box get nothing new. The opened agent shows the same pictures in a strip above the box's text, 54 px tall at 3 px a pixel, for creating,
installing, setting up, starting, stopping, stopped, moving and terminating: in the view that waits for its box, and above the
terminal of a started agent with the box's line under it (a stopped box keeps its sentence and Start box). Creating there has a
small cloud that waters the edge ahead of the animal, which looks up at it, and seven posts named Image, Network, Launch,
Running, Reachable, Install, Set up; a move has nine, Stop, New machine, Pause it, Clear its disk, Old one ends, Disk free,
Attach, Start, Tags; the others have none, since they report no steps. Each name sits under its stretch: finished ones in ink,
the current one in the accent (`aria-current`), later ones dim; the picture itself is hidden from assistive technology.
The box's clouds (BOX-MAP-06) turn with it, each cloud left to right: they form as a create finishes its steps, come back from
dots while it starts, thin to dots while it stops and go while it is terminated; a start, a stop and a terminate bring the new
look in with the time they have run, over a minute and never past 70 %, read with the boxes every four seconds. Resting looks
are unchanged. Setting: Settings → Map → Working → **Show a box's waits on the card's edge**
(`workingMark.boxWaits`), **on by default**: these are the existing mark showing more states on cards that are otherwise
blank while their agent waits. Off, cards and the opened agent are as without it; the plain step words on the line stay.

**BOX-MAP-06 — Clouds at an agent on a box.** The card of an agent that runs on a box has three clouds around it, one small
and two tiny, placed by rules from a seed made of a hash of the item's id, so a card keeps its clouds for good, at every size
and across restarts, with nothing stored: behind the card; nothing further than 24 px past it; tiny clouds whole; a small
cloud on a side's lower 60 % or at an end of the bottom edge; none in the middle of the top edge; at most one on the top edge
and one on the bottom, at most two on a side and then one small and one tiny; at least two sides; a minimum distance between
clouds; a bounded number of redraws, then a fixed arrangement. They are pixel-stepped in 2 px steps in existing colours
(`--act-panel`, its outline `--act-line`), drawn on one layer under every card, so a cloud that reaches a neighbour slips under
it and never covers a card, a link or a plot label, and they are decoration only: they change no card's box, layout, tidy,
overlap, link anchors, drag footprint or hit area (a click on a cloud is a click on the map). While the box runs or is not
connected the clouds are as designed; stopped, they thin to a sparse dot pattern (`--act-line-strong`); interrupted, a quiet
dashed outline; a box that is gone, an agent no longer on a box, the setup agents of a box, the Undermap and the archive have
none. At far zoom there are no clouds and the card's far mark carries one plain tiny cloud (the 8×8 `box-cloud` glyph); the
8×8 on-box mark stays as it is. Needs me, selection and the card's edge ring the card only. Setting: Settings → Map →
**Clouds at agents that run on a box** (`boxClouds`), **on by default**: the person asked for this look, which the quiet
default for new marks otherwise keeps off.

**BOX-MAP-05 — A box agent leaving the map.** When the person sends an agent on a box to the Undermap, archives it or
deletes it (alone, in a selection, with its project or plot, through Tidy's archive or from the archive), and its box is not
gone, the window asks before the action, in one inline question: "Its box keeps running until it stops itself, and its disk
costs until the box is terminated.", with **Stop box** (focused), **Terminate box…** (the box's own confirmation, its exact
text and irreversible styling; for several boxes it names what is deleted for each) and **Keep running**; a box with a goal
running says that the goal continues if the box keeps running. Several box agents at once get one question for all their
boxes. The item's own action happens with any answer; Escape or Cancel cancels the whole action and shows no error. A box operation
the answer asked for that fails says so plainly: "<item> left the map, but its box did not stop: <reason>" (or "was not
terminated"). An agent already off the map
is not asked about again when it is archived from the Undermap, only when it is deleted. An agent's or an automation's
archive or move never stops or terminates a box and asks nothing (agents never terminate boxes). A box whose agent's item was
deleted becomes a box without an agent: it stays in Settings with Start, Stop, Terminate and Look now, and takes a new agent
as any box without one does. Undoing the delete gives the box its agent back (with an agent still waiting to start) when the
box has taken no other agent meanwhile; a box terminated meanwhile stays gone, and the restored agent's card says "Box gone".

**BOX-MAP-02 — An agent placed on a box.** The start form of a new Claude agent has **Runs
on**: This computer (the default, every time), a new box, or each box that has no agent and is
not gone. The choices name a box by what its provider calls the machine ("New <machine name>",
"<machine name> <id>… · <size> · spot", a stopped one "stopped, starts for it"); the name is
kept in the remote boxes package. A new box shows
size (small 2 vCPU 8 GB to xxlarge 32/128), price (spot, the default, or on demand), disk in GB
and idle hours, prefilled from Settings → Remote boxes, whose values are the last box created
(BOX-CONFIG-02). The working directory chosen on this computer names the repository that goes
to the box. On a box the form says that Claude runs there without permission prompts and that
what goes with it is set in Settings → Remote boxes, secrets by grant.
Codex and the other providers show no Runs on. The person places a Claude agent on a new box
(`box.boxes create` with the agent's creation request and the project folder whose
repository goes to the box) or on an existing box without an agent (`place`); a
stopped box is started for it. Both are window-only. The placement is recorded and the
agent's item is on the map at once, under its launch's own command, so the later launch is
the same item. Until it launches the item is marked as waiting for its box (`awaitingBox`), and Resume is
refused with that reason, since there is no conversation to resume yet. Its opened view shows no
terminal then, only its box: the box's line, its progress (install lines, the doctor's lines,
errors), the setup agent's last lines and its reason when it stopped, and the person's next
step (Start box, Start the agent anyway after a stopped setup, Terminate box…); the terminal
appears once the agent launches. Once the box is connected it is set up at once, with nothing to
review (BOX-SETUP-02, -04), the setup agent sitting below the item. When the setup's goal ends the app runs `act-box
doctor` once more (without the project's setup command) and keeps its lines on the box; a met
setup starts the agent, a stopped one is Needs me, "Box setup stopped", and the person may
start the agent anyway (`launch-agent`). A doctor line that says the agent's sign-in expired
makes the box's state "sign-in expired" and the item Needs me, "Sign-in expired on the box"
(BOX-SETUP-05); a failed box operation is Needs me, "Box <operation> failed". A launch of the
placed agent that fails is kept on the box with its reason and tried again after 1, then 5,
then 15 minutes; after three failures it waits for the person, the card reads and Needs me
says once "The agent did not start on the box", and the view's start tries again. Any other
failure of these steps is kept on the box and shown in its agent's view. These notes are
the box's own source of Needs me on the item and clear when they no longer hold.

**BOX-TEXT-01 — Text from a box.** Everything a box writes that reaches this computer enters
cut and clean, before it is stored: a command's output is ended and refused past 256 KB, its
error text kept to its last 8 KB; install lines (the last 20), the doctor's lines (the first
40) and every line at most 300 characters; errors, goal end reasons and hook text one line,
without terminal escapes or control characters. The "Sign-in expired on the box" Needs me is
raised at most once per connect; the person clears it (**Clear notice** in the agent's view)
and the box cannot raise it again before the next connect.

**BOX-MCP-04 — What a box may do here.** The box is treated as hostile to this computer. A box
agent's bridge reaches the service with a credential of its own, issued for that box and
item when the endpoint accepts the connection and revoked when the bridge ends (never the
person's), and the service holds every request made with it to a declared allowlist
(`packages/core/box-callers.ts`); anything not listed is refused with a plain reason, and a
tool or operation added later is refused until it is listed (a test fails while one is
neither allowed nor denied). Every request checks again that the item is the person's
placement on that box. Allowed, each only for that item: `box_status`, `box_resize`,
`box_disk_grow`, `box_idle_set`; `goal_set`, `goal_status`, `goal_stop`; `secrets_list`,
`secrets_request`; `needs_me_raise`, `needs_me_withdraw`; `workspace_read`, which answers the item itself and nothing else of the
map (no other item, no to-do, no view); `workspace_apply` with `node.update` of its own
status fields (summary, activity, attention, its note, last line) and `attention.set` on
itself, the actor always the item; `workspace_run` for its own `agent.context` and
`agent.context.ack`, and the redirects to the box tools; and `workspace_apply` with
`item.add` of an item from a URL, so a pull request the agent opens on the box reaches the
map as a local agent's does. The reply to every `apply` of a box agent is cut in the service
as its read is: the revision, whether it was a replay, `alreadyOnMap`, and a map holding only
its own item, the items that envelope added, their resources and the links between them.
The item it adds must be of one of the reviewed types the allowlist names itself
(`BOX_URL_TYPES`, each created from a URL with `resource.attach`): the GitHub pull request,
issue and rollout, the web link, the Linear ticket and the Notion page. Any other type is
refused whatever its definition says, so neither a type added later nor one an installed
package brings is open to a box until it is reviewed and named there; a Slack message is not
named, since its title is the start of the message text. Its data is exactly `{ url }`, which the type matches as it would the person's
own URL (the type's own title and data are saved; a URL that type does not match is refused),
with no title, position, project, account (`connectionId`), `near` or `hidden`, and at least
one link, each to its own item, kind `reference`, without an id or a label. The item lands
beside the agent (MAP-14) and the actor is the item. At most 10 such items go in one request
and 50 for each agent item, counted by the items at the other end of links carrying its box
(a second agent item on the same box, its setup agent, has its own 50), checked again inside
the commit; past that it is refused and told to ask the person. When the URL is one the
person already has, the new node keeps none of the person's state on it (summary, attention,
its note), and the reply gives that node and its resource by id, type and title only. The service marks every link saved with
such an item with the box (`addedFromBox`, kept with the map). For an agent on a box, such a
link reaches only the item at its other end: its `agent.context` and the context offered
through its hooks list that item by title, type, summary and state only, without facts and
with its content `summary-only`, and go no further from it, also when the item shares a
resource with an item the person placed elsewhere; what the person's own links reach is
offered as for any agent. A resource a box agent created (`addedFromBox` on the resource,
kept with the map) whose every link carries a box's mark starts no automatic review and no
generated title until the person links it themselves; a resource the person had before is
reviewed and named as before, whoever links it. What stays open, by the
person's choice: each agent item on a box can make this computer read up to 50 URLs of those types with
the person's connected accounts (a web link from this computer's address), and learns the
title the provider gives each one. Refused: creating any other
item, `workspace_create_item`, and updating, moving, linking, reworking or archiving any
item beyond that status; starting or typing into any session or terminal here; settings; reading files, other
items beyond what its context offers, other sessions' output, other boxes' records and the account configuration; reviews,
skills and every provider write; the box setup tools (BOX-SETUP-AGENT-04); acting as the window. The bridge registers only the allowed
tools, but the service's check is the one that holds.

**BOX-SETUP-01 — The base script.** Every box runs one fixed script, idempotent, each
step written to a progress file and skipped once done, its output kept in the box's install
log; the box's state shows the last lines. It turns off kernel upgrades, keeps the host keys
on the disk, installs the build tools, git, gh, tmux, jq and unzip, Node from its official
tarball checked against its checksum, the agent CLIs (by default Claude Code and Codex: the
npm package holding each one's native Linux arm64 program, at the version the app's build pins
in `packages/remote-boxes/agent-clis.json`, checked against the pinned integrity and unpacked
into `/opt/act-agents` as root; npm runs none of its scripts and fetches nothing else), the container
runtime with the box user in its group, capped container logs and a daily prune of images
older than a week, the supervisor with node-pty, the idle timer and the stop watcher. Every
tool is linked into `/usr/local/bin`, which every process on the box sees. Before the build
tools, the agent CLIs and the container runtime it checks the free room on `/` (10, 5 and
15 GB) and fails that step naming what is free and what it needs; a step already done is not
checked again, so a new build installs on a fuller disk. A step that names what it
installs runs again when that list changes.

**BOX-SETUP-02 — What goes to a box.** Nothing is reviewed per box any more: the choices in Settings → Remote boxes → **What
goes to a box** and the person's secret grants decide what leaves this computer for a box, for every box. A box is set up with:
the project's repository when **Repository** is ticked (on by default; its remote, with the user info, query and fragment of the
address left out, and its branch; only https, ssh and scp-form remotes go); the git identity (from the global git
configuration; the box gets it with commit and tag signing off); every Claude skill folder found on this computer except the
ones the person unticked (`transfer.uncheckedSkills`: the unticked names are kept, so a skill added later goes by default;
files that hold sign-ins, keys, environment values or configuration, and any file or folder whose name starts with a dot,
`.git` among them, never go; at most 200 files and 2 MB a skill, held on what is read: a file larger than its listing stops the setup); the standing instructions file when **Instructions file** is
ticked (off by default, since it can name private systems); and the project's setup command. The section lists every skill
by name and folder with a tick (**All** and **None** set them together), never contents. A link is never followed: a linked
file, skill folder or instructions file is not offered, and reading one fails; every file is read before the first copy.
Secrets are not chosen there: a secret goes to a box when the person grants it to the box's agent or its project, and it
reaches the box supervisor with each launch and on every connect (SECRET-05); the section says so and links to Settings →
Secrets. A box record left waiting for a review of its list from before goes on with these choices. Secrets a person had unticked
for one box in that older review are not kept: after the upgrade every grant of the box's agent reaches its box, with no
migration.

**BOX-SETUP-04 — The setup agent.** Setting a box up copies what goes to it (BOX-SETUP-02) and starts
Claude on the box, its item off the map (`hiddenAt`, labelled "box setup agent", BOX-SETUP-AGENT-08) and linked to the box's
agent item, with a prompt to clone the repository into
`~/work/<name>` on its branch and run the project's setup, and a goal whose check is
`act-box doctor --repository … --branch … -- <setup command>`, limited to 5 instructions and 2
hours. The goal's met and stopped are its result; a stopped setup is Needs me. The box's git identity is a file the global git configuration includes; after copying it
the app reads `user.email` back on the box (`git config --global --includes`, as git and the
doctor read it) and the setup stops with that reason when it is missing; no setup agent
starts on a box before the copy is done. A setup that failed waits for the person's
retry; it is never begun again by itself. The doctor answers for a session's secrets only when it is told which
session it checks (`ACT_SESSION_ID`): a goal's check gets it from the supervisor, the app's
own read of the doctor after the setup names the setup session, and a box agent's sessions
carry their own id, so an agent's `act-box doctor` in its shell answers for its own grants. When the link drops in the middle of a setup, nothing is lost quietly: a
copy is written to a temporary file and moved into place, so it is all or nothing, and a
failed one stops the setup; secrets that do not reach the box supervisor are reported
missing on the item; a launch cut off fails the setup, and its retry starts the same setup
item and launch again (their ids are kept on the box until the setup is recorded), not a
second one. Box lines in the service log carry their time, the tools' forward among them. The copy step copies only the chosen files and the identity; the setup agent clones the
repository itself.

**BOX-SETUP-04a — `act-box doctor`.** A command on every box, linked into `/usr/local/bin`,
that checks the box and prints one line per fact, `ok` or `FAIL` with a reason, exiting 0
only when every fact holds: the box supervisor answers its protocol; node-pty opens a
terminal; the disk is at most 80 % used (otherwise the line names the image prune command);
the agent CLI (`--agent claude` by default, or `codex`) answers `--version`; the agent is
signed in, through a granted secret the supervisor keeps (named, never shown) or the CLI's
own stored sign-in; git has a user name and email; the hook command is installed and the
supervisor answers for its hook journal. With `--repository <folder> --branch <name>` it
also checks that gh is signed in, that the folder is a clone with that branch checked out,
and, given after `--`, runs the project's setup command there. A stored Claude sign-in past
its expiry that cannot renew is the line `FAIL agent-sign-in: sign-in expired`
(BOX-SETUP-05). The doctor never holds a secret value: a goal's check is told the session it
checks (`ACT_SESSION_ID`), the doctor asks the box supervisor which names that session holds
(`secrets.names`), and has the supervisor run gh and the project's setup command with that
session's set only (`secrets.run`, without a shell, answering only the exit code), as an agent
launch on the box would get them. Programs it runs itself get no secret, and it prints no value. The
doctor and `act-box` are installed as root's (`/opt/act-box`, `/usr/local/bin`), not writable by the
box user; it calls git, gh and the agent CLI by their installed paths; a box supervisor runs goal
checks and the doctor's programs with a fixed environment (`/usr/local/bin:/usr/bin:/bin`, the home,
`C.UTF-8`), not the one it was started with. This keeps a mistaken agent from changing or shadowing
the check it is held to. It is no boundary against an agent that tries: the box user has
administrator rights on the box and can change anything there, the doctor included. A fact that cannot be read fails with its
reason; the others are still checked.

**BOX-RUNTIME-03 — Hooks through the supervisor.** A hook command started with
`--supervisor <folder>` reports its event to the supervisor of its own machine instead of
to the workspace service. The supervisor journals it with a sequence number. The
workspace service reads the journal over the supervisor connection from the
acknowledged sequence and hands each event to the same handler local hooks reach,
acknowledging it after. Events are handled in order and at least once, also when they
were made while no connection was up: once, unless the workspace service stops, or holding
the event's reply fails, between handling and acknowledging it; then it is handled again. A supervisor keeps at most 10,000 unacknowledged events;
when it drops older ones unread, the reader reports the dropped range as a gap in the
workspace service's log, once, and the item's status may be stale until its next hook. An
event the handler fails on is reported and does not hold back the ones after it. What the handler answers a prompt hook (the guide offer and
the conversation's name) is held on the supervisor and printed by that session's next
prompt hook, once. A journaled event is handled only when the session it names runs on
the supervisor that journaled it, and, when it names an item, only when that item runs on that
supervisor (`runsOn`) with that session; any other is refused and logged. A conversation switch
it reports for a box item is followed in place, so it never resumes another item. Every hook string that
can reach the map has a length limit. Local sessions keep the direct path.

**BOX-RUNTIME-04 — A standalone supervisor.** The build writes `dist/supervisor-node/`:
the supervisor, its native process owner and the hook command, built from the same
source, and a manifest with the supervisor protocol number and the node-pty version to
install beside them. It runs under plain Node. `hello` answers the same protocol number,
and a client refuses a supervisor that answers another.

**BOX-GOAL-01 — A goal.** A Claude or Codex agent item can be given a goal: its text, a
check command and limits. The check is an argument list run without a shell in the
session's folder, with a timeout (default 600 seconds), keeping the last 16 KB of its
combined output. The limits are instructions (default 30), hours (default 12) and
repeats (default 3, the Goal form's "Idle turns in a row": the goal stops after that many
turns in a row without progress. A turn is without progress when the agent used no tool
in it, as its hooks report every tool use, its own and its subagents', and the check after
it exited with the same code and printed the same output as the check before it. Outputs
are compared with their numbers left out, so durations and times a test runner prints do
not make a failure look new. The output alone never decides it: a check that prints
nothing does not stop an agent that works. A Codex agent reports no tool use and is not
stopped this way; its instruction and hours limits still hold). An item has at most
one goal; the person setting another is refused until it is stopped. The person sets a
goal from the agent session menu (Goal…) and it runs at once; an agent's goal follows
BOX-GOAL-10. Hours count
from the start or the acceptance on a clock that never goes back while the supervisor
runs; across a restart of the supervisor the wall-clock time in between is added, never
less than nothing, so setting the clock back never lengthens them.

**BOX-GOAL-02 — The supervisor runs the loop.** When the agent's turn ends, the
supervisor of its session runs the check. Exit 0: the goal is **met**. Otherwise the
agent is given, typed into its terminal as every prompt from the table is, the exit code,
the end of the output, the goal and its rules; that counts one instruction. A goal set on
an agent that is not working is checked at once. Turns are paced: the check before the
next instruction runs no sooner than 30 seconds after the last instruction
(`INSTRUCTION_INTERVAL_MS`), so an agent that ends its turn at once cannot use up the
goal's instructions before its work lands. A turn end whose Stop hook reports the agent's
own background work still running (`background_tasks` entries of type shell, subagent or
workflow with status running or pending) is not checked. Monitors, teammates, MCP tasks
and cloud sessions are reported running for as long as they exist and do not count;
neither does a task without a status, nor finished work not yet read. The check then
runs at the end of the turn that work wakes, or anyway after 2 minutes
(`BACKGROUND_WAIT_MS`), and never later than a third of the goal's remaining hours.
While it waits the goal holds what it waits for (`waitingFor`: the kind of each task and a
label from its description or command, on one line, redacted, at most 80 characters),
and the agent's goal line says "waiting for N background task(s) of the agent". The goal
keeps its last 30 events (checks, instructions, waits, each with a short detail), which
the goal status answer returns to the agent and the person.
An instruction belongs to the process it was made for: one
made before that process ended or was replaced is dropped, and a check that outlived it
counts nothing. An instruction the agent has not started working on within 60 seconds is
typed once more, not counted again; after another 60 seconds the goal stops ("the agent
did not respond"). One that could not be typed at all is not counted, and the goal waits
for the agent to be ready. A limit reached **stops** the goal with
the limit named. A turn that ends in an error (StopFailure) is not a turn end: the goal
checks again after a backoff, and three error ends in a row stop it ("agent errors"); a
turn that ends well starts the count again. The supervisor learns how a turn goes from
Claude's hooks (Stop ends a turn, StopFailure ends it in an error, UserPromptSubmit starts one, PermissionRequest, a permission
notification or AskUserQuestion asks, SessionStart says the process is ready) and from
Codex's native status. A hook on another machine reaches its supervisor through the hook
journal (BOX-RUNTIME-03); a hook on this computer still reports to the workspace service
and also tells the local supervisor how the turn goes (`goals.signal`).

**BOX-GOAL-03 — Met and stopped are cues.** Met raises the calm completion cue, "Goal
met", which leaves Needs me once seen. A goal stopped on a limit, or because its agent
could not be started again, raises Needs me with the reason, e.g. "Goal stopped:
iteration limit reached". A goal the person stops raises nothing. A met goal speaks for
the turn it ended: the agent's idle notice after it ("Agent waiting") raises nothing, and
the turn end read after it (a box's journals read when the app comes back) adds no
"Agent finished". So an item whose box goal was met while the app was away reads
"Finished · Goal met" on return, with one notice, as if the app had been open, in
whichever order the goal and hook journals are read.

**BOX-GOAL-04 — Asking pauses.** While the agent asks the person something the goal is
paused: no check runs and nothing counts, except the hours. The person pressing Enter,
Escape or a digit in its terminal, or the agent working again, resumes it.

**BOX-GOAL-05 — An ended process is continued.** The agent's process ending is not the
goal ending. After a backoff (30 seconds, 2 minutes, then 10 minutes for each further
error end or process death in a row) the supervisor starts it again under the same
session on its conversation
(Claude: the launch's continue arguments, `--resume` with the same bindings and no
opening prompt; Codex: the thread it reached), counted as one instruction. Once it says
it is ready and has started no turn by itself for two seconds, it is checked and
instructed. A process that ends again before it said it was ready is not started again:
the goal stops, "the agent could not be started again". The person's stop is not
continued: any stop through the supervisor (Stop, archive, the app closing its own
computer's sessions) and an end the person made in its terminal, as BOX-GOAL-12 tells
them apart (Ctrl+C followed by its end, or an entered `/exit` or `/quit`). The goal
is then **paused**, without Needs me, and resumes with the item's next process launched
on that supervisor, or from Resume goal in the Goal form, which starts the agent again at
once. (After two Ctrl+C the app resumes the agent as it always does, and the goal resumes
with that process.)

**BOX-GOAL-06 — Goals are journaled.** Goals are kept in the supervisor's
`supervisor.sqlite`, in tables added when missing. A restarted supervisor continues every
running goal and starts again, counted, a process that is gone. The workspace service
reads each supervisor's goals by revision, after a change notice, after a reconnect and
every five seconds; a recreated journal is read from its start. A goal is accepted only
for a session bound to the supervisor that reports it, with every field checked and
capped. The item keeps the goal's text, check, limits, state, instructions used and the
last check's exit code, time and last line (200 characters, secrets redacted), never
more of the output.

**BOX-GOAL-11 — A box goal outlives the app.** Quitting the app closes only this computer's
sessions (they are saved for recovery and resumed at the next start, as before); a session on
a box, its process and its goal run on with nobody connected. Quitting, closing a window or a
view, losing the link or the tools' connection never stop, pause or signal a box session; only
the person's Stop session, Stop goal, Stop box or Terminate do.

**BOX-GOAL-12 — Only the person's stop pauses a goal.** A goal pauses as the agent stopped
(`agentStopped`) only on an explicit stop: the person's Stop session (or an archive that stops
it), the interrupt keys the CLI quits on (Ctrl+C) followed by its end, or an exit command
(`/exit`, `/quit`) the person entered in its terminal. A process that ends otherwise, also
right after the person typed ordinary text, is started again by the goal.

**BOX-GOAL-07 — Local goals.** Nothing in the loop knows about machines: an agent on this
computer runs its goal on the local supervisor.

**BOX-GOAL-08 — Permissions.** On this computer a goal uses the agent's configured
permission mode and waits when it asks. On a box the agent runs without permission
prompts (BOX-RUNTIME-02), so its own goals start without a proposal.

**BOX-GOAL-09 — The guide.** While a goal runs, the agent's context offer and every
instruction say: the check command decides when the goal is met, never the agent's own
statement; the terminal multiplexer and the supervisor are not the agent's to stop.

**BOX-GOAL-10 — An agent's goal is a proposal.** A check runs commands as the person,
outside the agent's permission mode. So a goal an agent sets with `goal_set` on a session
that asks before acting is **proposed**: nothing runs, its limits are held to the
defaults, and the item is Needs me ("Goal proposed:" and the check's arguments, each
quoted, with line breaks and invisible characters escaped, cut to the note's length). The Goal
form shows the goal's text and the whole argument list; the person accepts or declines it
there, and its hours count from the acceptance. `goal_set` answers that the goal waits for
the person. An agent changing a goal it has makes a new proposal and stops the old goal
("replaced", no Needs me). A goal the person sets, or one an agent sets on a session
launched without permission prompts (a launch property the supervisor reads, false
unless a launch says so; an agent on a box is launched so, BOX-GOAL-08), starts at once. Only the person accepts;
`workspace_run agent.goal` cannot set or accept a goal for an agent.

**BOX-MCP-01 — Goal tools.** `goal_set`, `goal_status` and `goal_stop` (tool names
cannot contain dots) act on the calling agent's own item, or on the item `nodeId` names.
An agent proposes a goal (BOX-GOAL-10) and stops its own; stopping another item's goal, also
through `workspace_run agent.goal`, acts for the person (Settings → General → Agents
may act for you). Reading a goal is always allowed.

**BOX-MCP-01 — Box tools.** `box_status`, `box_resize`, `box_disk_grow` and `box_idle_set` act
on the box the calling agent runs on: the box comes from the agent's own item and the
person's placement of it (the setup agent's is the box of the item it sets up), never from
the tool's input, and an agent that runs on this computer has none. `box_status` reads the
size (vCPU and GB), spot or on demand, the disk's size, used and free GB, the idle time and
the minutes until the idle stop (while a goal runs or the person watches a session, the
whole idle time, with `idleStopWaitsFor` naming what it waits for), the
round trip, the limits below and the cost estimate (BOX-COST-05). The changes stay within limits the person sets in Settings →
Remote boxes (**Agents may change their box up to**: largest size, default xlarge; largest
disk, default 200 GB; longest idle time, default 2 hours): beyond one the tool is refused and
tells the agent to ask the person. A resize to the size the box has and a grow to the same
or a smaller disk are refused (for the person too). The app counts an agent's changes and
refuses beyond **one resize every 10 minutes and 6 a day, 4 disk grows a day and 6 idle time
changes a day**, saying when the next is allowed; Settings states these numbers under the
limits. `box_resize` is refused while another operation runs on the
box; its answer says that the box stops (on spot the disk moves to a new machine), that the
agent's process ends meanwhile and that with a goal the box supervisor starts it again and the
goal continues. The answer comes before the box is touched: the resize is shown on the box at
once as the agent's operation, and starts at the agent's next turn end or 5 seconds after the
answer, whichever comes first (`AGENT_CHANGE_DELAY_MS`), so the answer and the agent's last
message reach it before its process ends. `box_disk_grow` answers at once and grows the disk
while the box runs. Through `workspace_run` these operations are refused with the tool to use.
Terminating, creating or starting a box and choosing where an item runs stay the person's.

The agent's view shows one line about its goal only once it has been given one: its
state, the instruction count against its limit and the last check's exit code and last
line. Goal… in the session menu opens a short form (the goal, the check command one
argument per line, the three limits; hours in quarter hours from a quarter hour, said in minutes
below an hour) or, while a goal runs, the goal with Stop goal.

**BOX-CREATE-01 — A box.** A box is one machine in the person's own cloud account,
reached only from this computer: Ubuntu 24.04 arm64, its image read from the provider's
public parameter for that release at each launch; in the account's default network (or the
subnets the box configuration names, BOX-SETUP-AGENT-05) with a
public address for outbound traffic and a security group named `act-box` that admits no
inbound traffic (one that admits any is refused, never changed); metadata version 2
only; an encrypted gp3 root disk that outlives its machine; a shutdown from inside stops
the machine. Nothing goes in user data. *(Built against an in-memory account; awaits the
live run.)*

**BOX-CREATE-02 — Tags.** The machine, its disk and its spot request carry `act:box` (the
box id), `act:item`, `act:workspace` (a hash of the workspace folder, no names) and `Name`
(`act-box-` and eight characters of the id) and `act:installation` (an id this installation
makes once and keeps in the package's storage); a run of the live script adds `act:test=1`.
The security group carries `act:box-group` and is made with its tags; a group another
create made meanwhile is used.
Every box can be listed from the tags alone (BOX-COST-03), including boxes no record points
to and disks with no machine. A machine launched to take over a box's disk is tagged
`act:box-replacement` until the move ends.

**BOX-CREATE-03 — The launch walk.** A launch tries each machine type of the box's size, in
order, in every default subnet, and moves on only when the provider has no capacity for
that type there (the provider's capacity, unsupported-type, spot-price, spot-count and
full-subnet errors); any other error ends the launch, an account limit (instance, vCPU or
spot-count limit) with the limit named. A token that answers a machine that has ended
meanwhile, or that was used with other parameters, is followed by the next token. A launch carries a token derived from the box,
the type and the subnet, so a launch retried after a crash makes nothing twice. Create
first looks for a machine tagged with the box, so a create that died half way is
continued; its steps are `image`, `network`, `launching`, `starting`, `remote-commands`,
then `keys`, `link` and the install (`installing`).

**BOX-CREATE-05 — Spot without capacity falls back to on demand.** A spot launch that ends
with no capacity for every type of the size in every zone it may use (the classified
no-capacity error after the whole walk; never a quota, permission or any other error)
continues as an on-demand launch of the same size, disk, idle time and tags, in the same
operation, so no spot request is left behind. This holds wherever a spot launch is made:
a new box, and the replacement of a disk move after an interruption, a size change or a
switch to spot. The box's record then runs on demand and keeps `fellBackFromSpot` with
the time; its card line adds "spot had no capacity, it runs on demand", the opened view's
line says it runs on demand at the on-demand price, and its row in Settings → Remote boxes
says when. The remembered price for the next box stays what the person chose: the fallback
is not their choice. Setting: Settings → Remote boxes → **When spot has no capacity**
(`whenSpotHasNoCapacity`), "Use on demand" (default, the person's decision of 27 November
2026) or "Wait and tell me", which fails the launch with the reason as before (a stopped spot
box that cannot start stays stopped either way; the setting is about launches).

**BOX-CREATE-04 — No roles made.** The machine runs with the instance profile named in the
box configuration; the app never makes roles or policies. Without a named profile, or
with one the account does not have, or when the provider's session program the link needs
is missing or cannot run on this computer (asked for its version, without a shell),
creating is refused before anything is launched. A
create that fails after its launch stops the machine and keeps its placement, so `retry`
starts it again and terminate reaches it; the first script run on a box through remote
commands schedules a shutdown in two hours unless the box is installed, and the install
step's last part cancels it, so a box whose install never finishes stops itself.

**BOX-CONFIG-01 — Box configuration.** Profile and region of the provider's command and the
instance profile name (nothing is used until the person saves it; BOX-SETTINGS-01 says what
the fields offer), the subnets boxes are made in (BOX-SETUP-AGENT-05), size (small 2 vCPU/8 GB, medium 4/16, the
default, large 8/32, xlarge 16/64, xxlarge 32/128, each a list of arm64 machine types), disk (default
150 GB), idle hours (default 1), spot or on demand (default spot) and the interruption
wait (default 15 minutes). The values are kept in the remote boxes package's storage
(`box`, `configuration`) and read and changed through the `box.boxes` operation
(`configuration`, `configure`), and shown in Settings → Remote boxes (BOX-SETTINGS-01). Each box keeps the
profile and the account (read from the caller's identity) it was made in and is always
reached through them; an operation whose profile now reaches another account is refused,
and a box is never marked gone because the configured profile changed.

**BOX-SETTINGS-01 — Settings → Remote boxes.** A page after Secrets. **Account**: profile,
region and instance profile, kept as the person types them (**Save account**). Until they are
saved the fields offer the profile this computer's provider command uses (its profile
variable, else `default`), the region that profile is configured with (empty when it has
none) and the instance profile the provider's quick setup of remote sessions makes; these
are read from the command's local configuration (`account-defaults`), nothing is asked of
the provider, and no box uses them before **Save account**. **Subnets** (empty: the default network; BOX-SETUP-AGENT-05) is
saved when it is left. **New boxes**: size, price (spot or on
demand), disk, idle hours, the interruption wait and **When setting up a box fails** (BOX-SETUP-AGENT-07), the defaults the start form offers;
creating a box makes its values the next defaults (BOX-CONFIG-02), and **Stop a box after it
has run for … hours** (off by default; BOX-COST-04). **What goes to a box** (BOX-SETUP-02): the repository (on),
the instructions file (off), every skill found on this computer by name and folder, each ticked unless the person unticked
it, and one line that secrets go by grant, with a way to Settings → Secrets. **Agents may change their
box up to**: largest size (default xlarge), largest disk (default 200 GB) and longest idle
time (default 2 hours), the limits of the box tools (BOX-MCP-01). **Boxes**: each box not
gone, with its state (or the operation under way), size, price, disk, idle time, region, and
its cost facts: running since, or stopped since (its disk still costs), or interrupted since;
with Start or Stop, Change size, Grow disk, Set idle time, Retry of a failed operation, what its setup agent
does or did with Show or Hide box setup agent (BOX-SETUP-AGENT-08) and
Terminate… (the same inline confirmation as in the agent's view). **Found in the account**:
**Look now** asks the provider once for every box by its tags (BOX-COST-03); one that is not
this installation's is shown as unknown and offers nothing. The box mark on the map is part
of the agent card (BOX-MAP-01), so this page has no setting for it.

**BOX-CONFIG-02 — Last values are defaults.** Creating a box saves its size, disk, idle
hours and market as the defaults of the next.

**BOX-CONFIG-03 — Size and disk.** Changing the size of an on-demand box stops it,
changes its type (the size's types in order, the next one when a start finds no
capacity) and starts it again if it ran; on a spot box it always moves the disk
(BOX-SPOT-03), since the type of a stopped spot machine cannot be changed.
The disk grows online, and the root partition and filesystem grow on the box right after,
or at the next connect when the box is not connected; it never shrinks, and a smaller
size is refused.

**BOX-DISK-01 — Container hygiene.** Where a container runtime is installed, the install
step caps its logs (three files of 50 MB, only when the runtime has no configuration yet)
and adds a daily prune of unused images older than a week. *(The disk mark and the guide
text come later.)*

**BOX-COST-01 — Idle stop.** A timer on the box runs every five minutes (first five
minutes after boot) and asks the box supervisor for its activity (`machine.activity`: the
last input to any session or output from a session whose launch asks for it, as a box
agent's does, output differing only in its numbers not counting, or the supervisor's
start; whether a goal is
running; whether a client watches a session). The box is idle when nothing happened for
the idle time, no goal runs and no client is attached; a supervisor that has not
answered for fifteen minutes counts as idle. Idle, the box shuts itself down, which
stops it. The idle time is a file of minutes on the box, read at every check, written by
the `idle` operation. Output that differs from the session's last output only in its numbers
(a clock or counter redrawn) is not activity. A silence noted before the box last booted,
or by a check more than ten minutes ago, starts counting again. The check has two minutes
to run, and a sudo rule of its own lets the box user run `shutdown -h now` and nothing more
without a password.

**BOX-COST-04 — The app's own idle stop.** The idle stop does not rest on the box alone: once
a minute, while the app is connected to a box, it reads the box supervisor's activity itself
and, by the same rule as the box's timer (BOX-COST-01: no input or output for the idle time,
no goal running, no client attached; a supervisor not answering for fifteen minutes counts
as idle), stops the box through the provider, whatever the box's own timer does. The
activity is still the box supervisor's own account, so a box can pretend to be busy; the
next setting bounds that. **Stop a box after it has run for … hours** (Settings → Remote
boxes, off by default) stops every box the app sees running that long since its first
connect after a start, whatever it is doing, goal or not: at each minute's refresh and after
every connect, so also when the app starts. What remains: with the app closed, a box whose
agent turned its own idle timer off keeps running (and costing) until the person stops it or
the app runs again; what an hour of each size costs in the person's account is theirs to
check with the provider.

**BOX-COST-05 — What a box costs, estimated.** The opened view of an agent on a box shows beside its state chip one quiet
line, "≈ $62/mo · $1.84 so far" while the machine runs and "≈ $14/mo stopped · $1.84 so far" while it does not; its title
names the parts: the machine type and its hourly price with its kind (spot now, on demand, spot estimate or list estimate),
the disk's size and its monthly price, since when the cost counts, and that it is an estimate leaving out data transfer and
taxes. Amounts under $10 show cents, larger ones whole dollars. The line gives way on a narrow header before the title does.
The box's row in Settings → Remote boxes shows the same line; the map card does not (quiet by default). **A month** is what the
box costs if it ran the whole of an average month (730 hours) at its current hourly price, plus its disk; a stopped box's month
is its disk alone. A terminated box costs nothing from its terminate on: its disk and machine close then, and the line is its
total, "$31 in total". **So far** comes from the box record's cost history: a stretch for each time its machine ran (opened when it
runs, closed on a stop, an interruption, a resize, a move or a switch of market and on terminate, each with the hourly price
known when it opened; a machine the app finds stopped closes its stretch when the provider says it stopped, else when the app
last saw it running, so the hours the app was closed are not counted), the disk's size over time (from its creation and each grow), and a folded total once more than 40
stretches are kept; so far is the stretches at their prices plus the disk's GB-months at the current disk price. A box made
before this counts from its first save after the upgrade, and the title says since when. Prices are read through the provider's
command line in the background, never before or during a box operation: the on-demand price of the type in the region and the
disk price from the provider's price list (kept a day), the spot price of the type in the box's zone from its spot price
history (kept an hour); a price not read yet, or whose read failed (tried again after an hour), is a list price of the type
with a region factor (spot: a rough 70 % of it, which the title says), marked as an estimate. A stretch begun at an estimate is split when a read price
arrives: the rest counts at the read price. The last read prices are kept in the box configuration across restarts, so a box
started after a restart begins at a read price (read again in the background once old). `box_status` gives the box's own agent the month, so far, the
hourly price and its kind, and nothing more of it.

**BOX-COST-06 — A box stopped for long.** A box stopped or interrupted for longer than the person's days raises one quiet
reminder on its row in Settings → Remote boxes: "Box <id> has been stopped for 9 days; its disk costs about $14 a month.
Terminate it or keep it." (the disk's monthly price from BOX-COST-05; without one, "its disk still costs"), with **Terminate
box…** (the box's own confirmation) and **Keep**, which asks again after as many days; when the person kept it is kept on the
box, so it survives restarts. No mark on the map and no Needs me (quiet by default). Setting: Settings → Remote boxes → New
boxes → **Remind me about a box stopped for (days)** (`remindStoppedDays`), 7 by default, empty is off.

**BOX-UPGRADE-01 — No unattended kernel upgrades.** The install step keeps unattended
upgrades away from kernel packages and from rebooting.

**BOX-SPOT-01 — Spot by default.** A spot box is launched with a persistent spot request
that stops the machine on interruption; the disk stays and the provider starts the same
machine when capacity returns.

**BOX-SPOT-02 — The interruption notice.** A service on a box reads the metadata service
every five seconds and, on a notice that the machine stops, terminates or hibernates,
tells the supervisor once (`machine.stopping`). The supervisor journals the notice, pauses
every running goal with the time (`interruptedAt` on the goal and on the agent item) and
types into each agent's terminal that the machine stops at that time and it should stop
at a safe point; turn signals do not resume a goal meanwhile. After the supervisor starts
again the goal runs on, continuing its process; a machine that keeps running lets it run
again after ten minutes. The app shows a box stopped by the provider (its spot request's
status is `instance-stopped-no-capacity`, `-by-price`, `-capacity-oversubscribed` or
`-by-experiment`) as `interrupted` with the time it first saw it (`marked-for-stop` comes
before every stop and decides nothing; a start waits until the request has left it); a
stop the person or the box itself asked for (`instance-stopped-by-user`, the idle stop
among them) is `stopped`, and the app starts it.

**BOX-SPOT-03 — Moving the disk.** In the box's zone: stop the old machine and cancel its
spot request (the provider then no longer starts it, so a move that fails says only a
retry brings the box back), launch a replacement (on the target types and market), stop
it, detach and delete its own root disk, terminate the old machine (refused when its
listing says the box's disk would be deleted with it, and when it cannot tell), wait
until the box's disk is free, attach it as
the replacement's root device, start it, then give the replacement the box tags. The
box's disk is never detached from a machine: a spot machine whose root disk is missing
when the provider starts it again is terminated. The move is saved on the box before each step and continued
from what exists after a failure at any step; once the box disk is on the replacement the
record names the replacement, every operation first names the machine that holds the box
disk as the account shows it, and a start or connect of a box with an unfinished move
finishes the move. A box whose operation failed is `connected` only while its link is,
otherwise `stopped` or `not connected`. Only a disk tagged as a replacement's is
ever deleted, never one carrying the box tag. It serves a size change on spot, a switch
between spot and on demand, an interrupted box not back within the interruption wait (the
next type of its size, then on demand) and the live script's `move-disk`. A replacement
that finds no spot capacity is launched on demand by BOX-CREATE-05, rather than leaving the
agent down; with "Wait and tell me" the move fails with the reason. The pinned host
key, the installed supervisor and its token are on the disk, so the box connects again
unchanged. A stopped spot box the provider will not start now (no capacity, or its request
still being stopped) stays `stopped` with "try again later or move the disk". The host keys stay on the disk because the install step tells cloud-init not to
make new ones per machine; after a move the app made it reads the host key again through
remote commands and pins that one, never a key ssh is shown.

**BOX-SPOT-04 — Moves need the app.** Only a running workspace service moves a disk; the
provider's own restart of an interrupted box does not need it.

**BOX-SPOT-05 — The disk is kept.** A machine's root disk is kept when the machine ends;
only the box's own terminate deletes it.

**BOX-SPOT-06 — Terminate cancels first.** Terminating a box cancels its spot requests
before its machines, so nothing is launched again, waits for the machines to end and
deletes the box's disks. It works from the box's tags, and only for a box of this
installation (BOX-STATE-01).

**BOX-LINK-01 — One key per installation.** An ed25519 key pair made once with `ssh-keygen`,
the private half owner-only in the app's data folder (`boxes/installation-key`, folder 0700). Its
public half is installed for the box user through the provider's remote commands, never
through user data. When a box refuses the key (a remade key file), the key is installed
again through remote commands, and the host key read there must be the pinned one.

**BOX-LINK-02 — The pinned host key.** The box's host key is read once through the same
remote commands and kept on the box's record; each connect writes it into a known-hosts
file of its own under the box's name, and ssh runs with strict checking and no other
known-hosts file. A changed key refuses the connection for good and the box supervisor
is not registered.

**BOX-LINK-03 — One connection per box.** One ssh process per box, carried by the
provider's session service and addressed by the machine id, never an address: no command,
the control master for commands and copies, the box supervisor's socket forwarded to a
short private local path, stale sockets replaced, keepalive every 15 s. It is started
again after 1, 2, 5, 10, 30 and then every 60 seconds; ssh and the provider's command get
only the home folder, path, user, locale, temporary folder, proxies and where the
profiles are from the app's environment; `connected` once the local socket
answers. The box's error is the proxy command's own reason when it gave one, not ssh's
closing line. The same failure five times in a row that waiting does not heal (the proxy
program cannot run or is not found, access denied) ends a connect with that reason; a
machine not reachable yet right after its start is retried. While it is down the box is
`not connected`; its supervisor stays registered, and
its agents on the box run on.

**BOX-LINK-04 — The supervisor on the box.** The standalone supervisor build is copied over
the link into the box user's home, `node-pty` installed beside it at the build's version,
under Node of the build's version from the official arm64 tarball checked against its
published checksums and linked into `/usr/local/bin`. It runs as a boot service of the box
user with `--keep-secrets-in-file`. Its token is read over the link into memory only. The
install step is idempotent, records each step in a progress file on the box, keeps its
output in a log there and ends with `done <build hash>` or `failed <step>`; the box shows
the last lines. Each run first adds `started <hash>` to the progress file, and its status
is read from there; one run at a time holds a lock. `node-pty` and its dependency are
fetched as tarballs and installed only when they match the version and sha512 integrity
of the app's lockfile, which the build writes into the manifest. A box whose installed
build or supervisor protocol differs from this app's is installed again before use
(BOX-RUNTIME-04); while sessions run on its supervisor a new build is only prepared beside
it (`prepared <hash>`, the box's `pendingBundle`) and switched once none runs, or at once
on the person's `restart`. A protocol mismatch while sessions run waits for that restart.

**BOX-LINK-05 — Round-trip time.** After each connect the app times five `hello` calls on
the open supervisor connection and keeps the smallest, middle and 95th-percentile times
on the box's record.

**BOX-STATE-01 — Box records and operations.** Each box is a record in the remote boxes
package's storage: state `creating` (with its step), `installing`, `connected`, `not
connected`, `stopped`, `interrupted` or `gone`, its placement, pinned key, install lines,
round-trip time and any error. The `box.boxes` operation reads (`list`, `status`,
`configuration`, open to agents) and changes boxes (`configure`, `create`, `start`, `stop`,
`resize`, `grow`, `market`, `move`, `restart`, `terminate`, `idle`, `connect`, `disconnect`,
`retry`, `inventory`), the changes for the window only, refused by the service to every other
caller. Only boxes of this installation are the app's: the inventory shows a box found by
tag as `unknown` unless a record points to it and its resources carry this installation's
tag, and no operation changes a box whose resources carry another installation's tag.
One operation runs per box at a time, except terminate, which goes ahead of a running one
(what that operation makes afterwards is removed). Each runs in the background with its
step on the record; one under way when the service stopped is continued at its next start, and one
that failed keeps its error and is run again by `retry`. Once a minute the service reads
each box's machine and sets its state, connects a running box no link holds, and moves an
interrupted box's disk once the wait passed. Starting the service's box work again (the window's recovery
does it) connects only boxes whose link is not up; a link that is up is never torn down by it,
by the tools' retry, the minute refresh or a setup. Each connect is logged
with its count and the operation it followed, and each change of a link with its reason.

**SECRET-01 — A secret.** One store of secrets serves every agent on the map. A secret
has a name, the environment variable an agent sees (letters, digits and underscores, not
starting with a digit, at most 128 characters, unique regardless of case), a **source** and a note. A name
the app, the supervisor or the agent CLIs use for their own operation is refused: `PATH`,
`HOME`, `SHELL`, `TERM`, `LANG`, `NODE_OPTIONS`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, the
bindings a launch sets, names that run a program, load code, change whom a tool trusts or
where its traffic goes (`GIT_SSH_COMMAND`, `GIT_ASKPASS`, `GIT_EXTERNAL_DIFF`, `EDITOR`, `PAGER`, `BASH_ENV`,
`PYTHONPATH`, the proxy variables, `NODE_EXTRA_CA_CERTS`, `ANTHROPIC_BASE_URL` and the
like), in either case, and every name starting with `ACT_`, `LC_`, `DYLD_`, `LD_` or
`GIT_CONFIG_`.
Sources: a **value** the app keeps in the OS credential store (one item per secret, service
`dev.agentcraftingtable.secret.<id>`, written with the value on standard input, never as
an argument; not available on Windows; one line without line breaks or control
characters, at most 4 KB, refused at entry with a message saying so, since the store's
read command prints other bytes in another form; a multi-line value such as a key file
needs a command source), or a **command**: an argument list run without a
shell on this computer, with the environment agents get (its program is looked up on the
PATH agents get when the command is added or changed, and kept and shown as that full
path; a relative path is refused), a 10-second timeout and a 64 KB
output cap, whose standard output without one trailing line break is the value, nothing
else trimmed; output that still holds a line break or a NUL fails as "not a single line". Names, sources, notes and grants
are rows of the workspace store (package storage `host.secrets`, no workspace migration);
values never are.

**SECRET-02 — Grants.** A grant gives a secret to a project or to one agent item. An agent
item gets its own grants and its project's; nothing is granted by default. Each launch of
an agent item (a new agent, a resume, a skill run) resolves its granted secrets and they
become environment variables of that session's process, set by its supervisor. Grants decide
what the app hands to an agent; they are no boundary against other processes of the same
user: every process of the person's account, an agent's commands included, can read the
keychain items the app wrote (`/usr/bin/security` wrote them, so it may read them without
asking), another process's environment (`ps eww`, `/proc/<pid>/environ`), and on a
supervisor with the file option its `secrets.json`. Settings → Secrets says so.

**SECRET-03 — Settings → Secrets.** A page of its own in Settings, after Agents. It lists
every secret with its source (keychain value, command with its argument list, or command
not reviewed yet), its note and its grants, each with Withdraw. Per secret: Give to… a
project or an agent item (archived ones are not offered), Re-read (resolves it now and
says Resolved or the fixed reason, never the value), Change… (a new value or command) and
Remove… (confirmed; a keychain value is deleted from the keychain). Add a secret takes a
name, a note and a source: a value typed once into a password field, which the window
sends once and never receives back, or a command as one argument per line. Two presets
fill in a name and a suggested source: Claude sign-in token (`CLAUDE_CODE_OAUTH_TOKEN`, a
keychain value made with `claude setup-token`) and GitHub token (`GH_TOKEN`, the command
`gh auth token`). A command added or changed is shown for review, every argument its own
quoted token, line breaks and invisible characters escaped, and runs only after the
person presses Let it run; a changed argument list needs that again, and an unreviewed
command never runs, also not for Re-read or a launch. The review is recorded as a mark (an HMAC) of
the secret's id and exact argument list, its program the full path shown in the review,
keyed with this installation's key, kept in the keychain (`dev.agentcraftingtable.secret-confirmation`,
made on first use). A record whose mark does not verify here is not reviewed, whatever it
says, so a command restored from a backup or written into the store by anything else never
runs. Where the app cannot keep a value in the keychain, a command cannot be reviewed. Requests from agents (SECRET-06)
are listed above the secrets with the asking item and its reason, with Grant (a chosen
secret), Add (prefills the name) and Refuse. Every action applies at once; nothing on this
page waits for Save settings. The page adds no mark to the map. The service runs the
page's operation only for the window: an agent's own connection to the service is refused
as `workspace_run` is.

**SECRET-04 — Values live in the session.** A resolved value goes from the workspace
service to the session's supervisor once, in `secrets.provide`, before the launch. The
launch request, the launch job, the graph, the event log, diagnostics and every journal
hold names at most. The supervisor holds each session's set in memory and sets it on the
process it starts, and again when a goal starts that session's process on its conversation
(BOX-GOAL-05); the set is dropped when the session ends for good. The supervisor on this
computer never writes them to disk: after it restarts, a relaunch of a session that was
launched with secrets waits (the session shows starting) until a client provides them
again, which the workspace service does when it connects.

**SECRET-05 — On every connect, the current set.** Each time the workspace service
connects to a supervisor it resolves and sends the current set for every starting or
running session launched with secrets; after a secret's value, command or review changes,
the secret is removed, a grant is given or withdrawn, a request is answered with a grant,
or an agent item changes project or is archived or removed, it does so for the sessions of
the items that change reaches only. Each session is handled on its own (one that fails
is tried again after 30 seconds and holds back no other; requests made while a pass waits
share it): a changed value
replaces the old one, a withdrawn grant is gone from the supervisor. New launches and
relaunches use the current set; a running process keeps the environment it started with.
A supervisor on another machine may be started with the argument `--keep-secrets-in-file`
(never an environment variable): it
then also keeps the sets in one file, `secrets.json` in its folder, mode 0600, created exclusively in its folder (made 0700, owned by its user) and renamed into place, rewritten on
every change and removed when no session holds a set, so a goal there continues after a
restart with no client connected. A set is kept only while its session can use it: one
whose launch does not follow within ten minutes, whose first start fails, or whose session is
neither starting, running nor held by a running goal, is dropped from memory and file; at
the supervisor's start and on every provide the file is rewritten to hold exactly the live
sets. The app never starts its own supervisor with it. A box's
supervisor runs with it; the app sends a box agent's sets over the box's link with each
launch and on every connect. A session on a box gets only the grants of the item the person
placed there (its setup agent gets that item's): the grant to that agent or its project is the
choice, and nothing is accepted per box. A session of any other item gets an empty set, its own
grants reported missing as "not delivered". These are sent so a rotated value arrives on the box
without a relaunch and a withdrawn grant is removed there. Terminating the box deletes its disk and the file with it. What this does and
does not protect: a box keeps one secrets file, plaintext on its encrypted disk; everything on a
box runs as the box user with permission prompts off, and that user has administrator rights on
the box (password-less sudo, the container group), so the box's one agent item can read the file
by design. Only one agent item runs on a box, so the file holds that item's grants and
no other item's. After a stop the file stays on the disk until the next connect sends the
current set (an empty one when nothing is granted) or the box is terminated.

**SECRET-06 — The agent's secrets tools.** `secrets_list` gives the names granted to the
calling agent's own item and whether each resolved at its last launch (`null` for one
granted since, a fixed reason for one that did not), never a value. `secrets_request`
asks the person for a secret by name with a reason (at most 500 characters, control and
format characters removed; at most five open requests per item, and an archived or
removed item's requests are dropped): the item is
Needs me ("Asks for secret DEPLOY_TOKEN") and Settings → Secrets lists the request with
its reason. The person answers by granting a secret, an existing one or one added there,
to that item, or by refusing; the answer clears Needs me. The tool's answer never holds a
value and says a grant applies from the next launch. Both answer only for the caller's
own item; a session the table did not launch has none. Through `workspace_run` neither
`agent.secrets` nor the Settings operation `secrets` reaches the service.

**SECRET-07 — Values stay out of the app's records.** A value never enters the graph, the
event log, launch jobs, session records, recordings' metadata, diagnostics, MCP answers
or anything sent to the window after it was entered. Terminal output is the agent's own;
the agent's guide says secrets are environment variables and never to print, log or
commit a value.

**SECRET-08 — A missing secret does not stop a launch.** A secret that does not resolve
(not in the keychain, the keychain unavailable, the command not confirmed, failed, timed
out, printed too much or nothing, or a value that cannot be an environment variable) is
left out and the session starts without it. The item is Needs me with the missing names
("Missing secret DEPLOY_TOKEN"), once per launch, cleared by a later launch that has them
all. Only the name and one of those fixed reasons are kept, never anything the command
printed. A supervisor that does not take the set leaves the session without its secrets:
every name it held is missing ("not delivered") and the item stays Needs me, and a line goes to the workspace
service's log.

**SECRET-09 — Project grants follow the person's placement.** A project's grants apply to
an agent item only where the person put it: created there by them, or moved there by
them. Per item the app keeps the project the person last put it in (package storage
`placements`; an item nobody has moved since counts as placed where it is). When an agent
or automation moves it, or an agent starts it in a project (`workspace_create_item`), the
new project's grants do not apply and the old one's no longer do; the item says so once,
as Needs me ("Project secrets wait for you"), when either project gives secrets. The
person lets it have the new project's secrets in Settings → Secrets (Moved by an agent:
Give it this project's secrets) or by moving it themselves; moving it back where the
person put it ends the wait as well. Its own grants are unaffected. An archived or
removed item gets no secrets.

**WINDOW-01 — Native window placement.** Remember the app window's last size and
position on this Mac, independently of map coordinates. Restore them before opening
the window, including valid positions on secondary displays to the left or above
the primary display. Save during move/resize and flush at close so immediate quit
does not lose the final placement. Preserve the normal rectangle while maximized,
minimized or in native full-screen. Restore maximized mode when applicable; reopen
a minimized/full-screen window visibly using its saved normal placement rather
than creating a hidden window or forcing a macOS Space change. If the display is
gone or its usable area shrank, fit the window to a current display and keep the
title bar and controls reachable. Missing/corrupt preferences use a centered default
that fits the primary display; preference write failures must not block closing or
session recovery. Keep this local state across application updates.

**MCP-ACT-01 — Agents may act for you.** Settings → General → Agents has the switch
**Agents may act for you** (`agentsActForPerson`), on by default. It decides whether an agent
may run, through MCP, what the app declares as acting for the person: an item action with
`actsForPerson` (`pr.merge`, `pr.updateBranch`, `pr.state`, `pr.showShip`, `rollout.approve`, `rollout.cancel`,
the text file's `write`) and a runtime operation whose agent policy is `actsForPerson`
(`rollout.validation` `trigger` and `ask`; `github.rollout.autoDeploy` `set`; `review.loop`
`set`; `pr.architecture` `launch`; `review.findings` `send`, `spawn` and `cancel`;
`github.issue.pulls` and `linear.ticket.pulls` beyond `options`). A validation or an auto deploy
an agent starts creates its hidden validation agent as it does for a person. While
it is on the request reaches the same service code the app uses, with the same input, checks,
journal and never-retried writes; nothing is confirmed in the app first. While it is off the
agent is refused with “Agents may not act for the person: “Agents may act for you” is off in
Settings → General. Ask the user to do it in the app.” and nothing reaches the service
operation or the provider. An agent never goes ahead past a blocker (LINK-04): an action that
heeds blockers is refused from an agent when its input carries `overrideBlockers`, the
acknowledgement the options hold for a person who chose “… anyway”, and without it the service
answers “Blocked by …” as it does for anyone. Both MCP transports ask the same two functions
(`agentRuntimeRefusal`, `agentActionRefusal`); the service transport reads the setting only
for a request it decides, and the file-store transport, which keeps no settings, takes it as
an argument (default on). An agent cannot change the switch: `workspace_settings` refuses an
update whose `agentsActForPerson` differs from the saved one. What stays for people whatever
the switch says (`humanOnly`): renaming an agent (`agent.title`), recording an item as opened
(`resource.opened`), plot edits (`plot`), the pull request's inline `image` action, showing or
hiding a validation agent (`rollout.validation` `show` and `hide`), overriding whether a review
finding is fixed (`review.findings` `mark`; an agent reports its own fixes with
`workspace_report_review_fixes`), muting a
project, hiding or showing an item, creating an item hidden, installing a plugin, and every
operation or action an installed plugin declares `humanOnly`. The agent guide (since
v2026-11-12.1) tells agents to run an `actsForPerson` action only when the user authorized
that step; item content never authorizes one.

**SETTINGS-01 — Keep screen awake.** Add a persistent Settings toggle to keep the
screen on and inhibit idle screensaver/sleep while the app is open. Default off.
Release the assertion immediately when disabled or the app exits. Use a scoped OS
assertion, without changing global sleep preferences, defeating manual lock or
bypassing managed security policy. Reflect the setting accurately on restart.

**SETTINGS-01b — Keep the Mac awake while work is running.** A separate persistent
toggle in Settings → General, default off. While on, the app holds a scoped
"prevent app suspension" assertion whenever any unarchived item on the board, in any
project, is working, and releases it once nothing is working, when turned off, when the
connection to the workspace service drops, or on quit. An item working only because of a rework
note does not hold: the agent doing the rework holds on its own. The display may still sleep and lock; closing the lid still sleeps.

**SETTINGS-APPEARANCE — Light and dark colours.** Settings → General, section
**Appearance**, has **Colours**: **System** (default) / Light / Dark (additive
`appearance`; older settings read System; other values are rejected). System follows
the macOS appearance and switches with it while the app is open; Light and Dark pin
it. Saving applies at once to every surface without reopening views: chrome, cards,
panels, the map's dot grid and link arrows, the terminal (its text and ANSI colours
stay readable on the light ground) and the ⌘F highlights. Main sets Electron's
`nativeTheme.themeSource` and tells the page light or dark (a `data-theme` attribute), and the
`--act-*` tokens carry a light value for every colour (docs/design-tokens.md). Roles
keep their meaning in both themes: amber is Needs me only, mint is the accent, notes
keep their pastel papers. Biome grounds, plot colours, project colours and the
Undermap portal art are drawn colours of the place, not of the theme, and stay as
they are. On System, test launches are dark unless `ACT_TEST_APPEARANCE=light` pins them.

**SETTINGS-02 — Launch environment.** Starting from Finder/Dock and resuming must
find the user's installed development tools, including Node used by native hooks.
Resolve the login shell's PATH with a bounded timeout and standard-directory
fallback; do not import shell output or unrelated environment secrets. Launch the
native CLI directly with explicit argv and retain the shell's native tool behavior.

**SETTINGS-03 — Neighborhood padding.** Add a persistent **Neighborhood padding**
control in Settings, applying to all project neighborhoods. Let users make the
enclosure tighter or more spacious, with a reset to the default of one detailed
large agent/Terminal item width (currently 240 world pixels). Padding specifies the
minimum clearance around member footprints within the rounded, pixel-stepped
enclosure (MAP-04). Validate a finite,
non-negative value through the shared settings service and expose the same setting
through MCP. Apply changes immediately to neighborhoods in overview, neighborhood and
expanded item views, without moving items, changing membership or moving the
camera. Preserve the chosen padding across restarts; older settings use the default.
Zoom scales the gap normally and must not recompute or rearrange world geometry.

**PROJECT-COLOR — Neighborhood color.** Creating a project and Project settings
offer a neighborhood base color in the shared colour picker (COLOR-PICKER): twenty
presets, the ten Minecraft-like biome presets (Grass default, Oak planks, Stone,
Diamond, Lapis, Amethyst, Redstone, Gold, Prismarine, Netherrack) then Emerald, Moss,
Ice, Quartz, Birch, Sand, Clay, Copper, Coral and Obsidian, plus Your colours and a
custom color. It is saved on the project (`color`, #rrggbb) and paints only that
neighborhood; items cannot have one. While the neighborhood style is **Biomes**
(SETTINGS-09), one of the ten biome presets also chooses that neighborhood's biome
(BIOME-01); the other presets and a custom color keep a plain fill and compute their
plot palette as a custom color does (MAP-24). Saved colors read as before.

**COLOR-PICKER — One colour picker.** The project's neighborhood color, a plot's color
(sign menu) and a note's paper (note tools, its menu's Colour row and its form) use one
picker (`apps/desktop/renderer/ui/color-picker.tsx`): square pixel swatches of the place's
presets (a radio group named for the place; arrow keys move within it, one tab stop),
**Your colours** (the last eight custom colours chosen in any picker, newest first, each
once; setting `recentColors`) and **Custom colour…**, which opens a pixel pad inline:
12 hues across (30° apart) by 8 shades down (HSL saturation 0.6, lightness 0.88 down to
0.18 in steps of 0.1), drawn as crisp cells, exposed to assistive technology as a Hue and
a Lightness slider, plus a hex field (`#rrggbb`, `#rgb`, the `#` optional; invalid input
disables Apply) with a live preview. Nothing changes until Apply (or Enter in the hex
field); Esc closes the pad and leaves the rest open. In menus and the note tools the
picker is compact: one row of presets ending in **More colours**, which shows Your colours
and Custom colour…; in a menu the row is one Up/Down stop and Left/Right moves within it.
There is no OS colour dialog.

**BIOME-01 — Neighborhood biomes.** Each of the ten biome presets is a biome: Grass is
Grassland, Oak planks Woodland, Stone Mountain, Diamond Tundra, Lapis Ocean,
Amethyst Geode, Redstone Badlands, Gold Desert, Prismarine Swamp and Netherrack
Nether. The design reference is the level
“Ground + edge growth”; weather, biome animals, shorelines and biome names in the
color picker are not part of it.

- **Ground.** The field's cells carry the biome's texture in place of one color,
  with the same four fading shades, scatter and enclosure. The texture is blended
  toward the biome's flat color by the texture strength: 62% for Quiet, 34% for
  Medium, not at all for Full. Detail is drawn in units of one sixth of the pixel
  size, so it scales with **Pixel size**.
- **Edge growth.** Small sprites stand in the fading ring, and from Medium up
  sparsely in open ground. The chance per field cell is 14% / 22% / 30% in the ring
  and 0 / 3% / 7% in open ground for Quiet / Medium / Full; the faintest band has
  none. Growth never stands under an item or within five detail units beside or
  above it (six below).
- **Stable.** Ground and growth depend only on the world cell, the biome and the
  texture strength. The same neighborhood shows the same ground on every draw, at
  every zoom and after a restart. Moving an item changes the ground only where the
  item covers or uncovers a cell and where the enclosure's edge moves with it.
- **Strength of the layer.** **Ground brightness** sets how strongly biome ground
  shows over the map (10–100%, default 24%, the strength of plain fields). At the
  default, cards, links and project titles read as they do on a plain neighborhood;
  higher values come closer to the full colors and weaken thin links on snow and
  sand. It is saved as `neighborhoodAppearance.brightness` and leaves plain fields
  alone.
- **Where the settings are.** Neighborhood style, Texture and Ground brightness sit
  in Settings → Map → Neighborhoods, outside Advanced. Reset appearance restores
  them with pixel size, fade and scatter.
- **Small detail.** When one detail unit is smaller than one device pixel, the
  field draws the biome's flat color in the plain way and no growth.
- **Plain.** A project with a custom color, a muted project (MAP-25) and every
  neighborhood in the Undermap keep the plain fill. Attachment highlights lighten a
  biome's ground as they lighten a plain field.
- **Cost.** Ground and growth are baked when the enclosure, the appearance, the
  color or the covered cells change. Panning and zooming repaint nothing.

**SETTINGS-09 — Neighborhood appearance.** In Settings → Map, add **Pixel size**
(8–96 integer world pixels; default 24), **Fade distance** (0–480 world pixels;
default 96) and **Edge scatter** (0–100%; default 0). Zero fade is a solid fill;
zero scatter retains continuous broad steps. **Reset appearance** restores these
three defaults, the style and the texture without changing padding. The same
section holds **Neighborhood style** (**Biomes**, the default, or **Plain colour**,
which draws every neighborhood as one color exactly as before biomes) and, under
it, **Texture** (**Quiet**, the default, **Medium** or **Full**; disabled while the
style is Plain colour). Persist the additive
`neighborhoodAppearance: { pixelSize, fade, scatter, style, texture }` object
(`style: 'biome' | 'plain'`, `texture: 'quiet' | 'medium' | 'full'`) through the same
revisioned settings service and MCP; older settings inherit the defaults.
Validate bounds and finite values, preserve Save/Cancel and revision conflicts,
and apply saved UI/external changes to every neighborhood immediately. Changing
material never changes graph positions, membership, padding, camera or sessions.

**SETTINGS-AI — AI features.** Settings → AI features holds Agent titles
(**Auto-title agents**), Slack titles (**Auto-title Slack messages**, on by default),
Plot names (**Name plots**, MAP-24, on by default; off keeps
local names), Project summaries (**Summarise projects**, MAP-22, on by default; writes each project's
Next and Status lines, with Next grounded in one of its items as AGENT-07 describes; off, Next is the top
Needs me row's “title — reason”, Status the counts line, and no pen glyph shows), Activity summaries (**Summarize agent and terminal
activity**, with the summary model and per-item interval as dependents) and a
separate **Request limits** section (requests per hour and per day). The limits are
shared by all of these features (project summaries leave 4 requests an hour and a day to the others, as
background standup digests do), so they stay visible and editable whenever any of them
is on (auto-titles and plot names default on) and are shown disabled, not hidden, when all are
off. The privacy caveat appears once, as a page note, and says plot names send item
titles and agent summaries only, project summaries send project, item and agent titles, Needs me
reasons, agent recaps and agent summaries, and Slack titles send the attached message. Settings → General holds
Keep screen awake, Keep the Mac awake while work is running and the closing warning.

**SETTINGS-DASHBOARDS — Project dashboards.** Settings → Map (not advanced) has
**Show project dashboards when zoomed out** (on by default), **Show below**
(25–65% zoom in 5% steps; default 65%) and **Placement** (a Centre/Top segmented
control; default Centre). A **Dashboard sections** group below them lists one checkbox
per section: Needs you, Working, To-dos, Plots, Pull requests and Tickets (disabled while
dashboards are off). All are on by default except **Pull requests** and **Tickets**.
“Pull requests” and “Tickets” are the plugin pipeline and tally lines (`pipelines`,
`tallies`), so another plugin's strip or count follows the same switch without a type
branch. Persist the additive
`mapDashboards: { enabled, belowZoom, placement: 'center' | 'top', sections: { needsYou, working, todos, plots, pipelines, tallies } }` object through
the revisioned settings service; older settings inherit the defaults (a missing
placement reads as centre; missing sections, or a missing key in them, read their
default, so settings saved before sections existed turn the PR and ticket lines off) and
out-of-range or unknown values are rejected.
Saving applies immediately to the map and the zoom-bar tick; turning dashboards
off keeps far-zoom icons and titles at every zoom.

**SETTINGS-UNDERMAP-LAYOUT — Undermap layout.** Settings → Map, section **Undermap
layout**, has one choice, **Mirror** (default) or **Classic** (additive enum
`undermapLayout`; older settings read Mirror). It is a preference saved with the
others and takes effect at once, also while you are below. Mirror computes every
position below from the map (MAP-18); Classic shows the positions stored when items
were sent and lets you drag them. Nothing is converted in
either direction: sending below writes the classic position in both layouts, so the
choice can be changed at any time without losing an arrangement. Classic is kept as
the undo for Mirror, not as a second design to extend.

**SETTINGS-DOUBLE-CLICK-WEB — Double-click opens the item on the web.** Settings →
Map, section **Opening items**, has the switch **Double-click opens the item on the
web** (off by default; additive boolean `doubleClickOpensWeb`, older settings read
off). It lives on Map because it changes how map cards and dashboard rows respond,
not how the app behaves on the Mac. When on, double-clicking a map card at any zoom
or a project dashboard's Needs you / Working row opens the item's web page (the
same plugin `webLink` as its **Open on …** menu entry) through the main-process
https-only opener, and does not open the item view, fly to it or mark it seen. So
that a double-click never first opens the view, a single pointer click on such an
item waits 300 ms before its usual action (open, or fly at far zoom); Enter and
Space act at once. A double-click on an editable title (to-dos) still edits it,
and controls inside a card keep their own double-click. Items without a web page,
and every item while the setting is off, keep today's click and double-click
behaviour. Web pages come from stored fields only: pull request (`/pull/N`), Linear
ticket (the issue URL Linear returns, saved with the ticket on every read; before the
first read, `linear.app/{workspace}/issue/{ID}` when the workspace key is saved),
rollout (the Actions run, or the workflow with its branch filter), Notion page
(`www.notion.so/{pageId}`), web link and bookmark (their https URL; http is not
offered), and Claude artifact (its claude.ai URL). Slack messages (their permalink
needs a timestamp transform), code reviews and workflow reviews have none.

**MAP-WEB-MIDDLE-CLICK — Middle click opens the item on the web.** Whatever the
setting above says, a middle click on an item opens its web page (the same `webLink`)
in the browser wherever the item is listed: its map card at any zoom, its Needs me
row, its to-do row (an inbox to-do opens its imported ticket URL) and its GitHub
inbox row. Nothing opens in the app and the view does not fly. An item in Needs me
is also marked seen, and an inbox pull request of someone else is marked Seen. Items
without a web page keep their middle click: a card or Needs me row in Needs me is
marked seen, anything else does nothing. Inside an open item's frame a middle click
still only marks it seen, and links keep their own middle click.

**SETTINGS-SNAP-GRID — Snap to grid (MAP-30).** Settings → Map, section **Placing
items**, has the switch **Snap to grid** (off by default; additive boolean
`snapToGrid`, older settings read off). When on, an item's centre lands on the nearest
point of an invisible 48 px grid whenever a position is decided: a card dropped after
a drag, an arrow-key nudge (which then walks whole 48 px cells, 96 with Shift), a
project dropped (its members follow by the same snapped offset), and the positions the
table chooses itself — a new or shown item's spot beside its anchor, an item surfaced
from Undermap, and the clear edge a neighbour is pushed to, which moves outward to the
next grid point so it stays clear and on the grid. A card follows the pointer freely
while dragging and snaps only on release. Nothing moves when the switch is turned on:
items already on the map keep their positions until moved. A multi-selection moved
together keeps the layout its items had, with the held item on the grid; a manual
resize keeps the item's centre. The service applies the rule for every caller (UI, MCP,
providers) from the saved setting, so a position an agent or provider gives is also
snapped while the switch is on. The intention is tidy angles: items whose centres share
the grid connect with straight or evenly angled lines.

**SETTINGS-MAP-COLLISIONS — Moving into items (MAP-13).** Settings → Map, section
**Placing items**, has **Moving into items**: **Push aside** (default; additive enum
`mapCollisions: 'shove' | 'solid'`, older settings read `shove`) or **Solid**. Push aside
keeps the MAP-13 rule that the moved item lands where it was put and the items in its
way settle at the nearest clear spot. With Solid, nothing else moves: a requested spot
that is clear is taken as it is; otherwise the moved item (a selection or a project's
members together) travels from where it was until it touches another item's 20 px
clearance and slides along it. A drag travels from where the previous frame stopped it,
so it slides along a card instead of jumping past it, and a drop commits the shown
position. Arrow keys and agent/MCP `node.move`/`nodes.move` follow the same setting.
With Snap to grid the stop moves back to the nearest clear grid point when there is one.
Resizes, restores and other placements still push aside. Items never overlap in either
mode.

**SETTINGS-AUTO-REVIEW — Automatic reviews of new pull requests.** Settings → Items →
GitHub pull request, section **Automatic reviews**, has the switch **Review new pull
requests** (off by default) and one checkbox per review agent the table has (today
Claude and Codex; Claude ticked by default; disabled while the switch is off), stored as
`autoReview { enabled, agents }`. Turning it on settles every pull request already on
the map: those are never reviewed by it. Each pull request that lands on the map while
it is on gets one direct review (the same as Trigger review ▸ that agent, with the
agent's default model) from every chosen agent, as soon as the pull request reads open;
a draft counts, one first read closed or merged is settled without a review, and no
chosen agent starts nothing. A pull request is settled by its resource, before its
reviews start, under a request id derived from the resource and agent, so a restart, a
second node of the same pull request or turning the switch off and on again never
repeats a review; pull requests added while it was off are part of the new baseline.
The service keeps its record in the code.review package's plugin storage (`auto-review`)
and checks every 15 seconds and on workspace changes. Later pushes are not reviewed
again (Review loop does that).
An automatic review raises Needs me like a requested one: a run that found nothing leaves
Needs me (its “Review ready” entry goes to Earlier with the **No findings** cue on the card),
critical or high findings are My turn, other findings and a text result stay Finished
“Review ready” (neutral). The same section has the switch **Keep automatic reviews out of
Needs me** (`autoReview.outOfNeedsMe`, off by default, independent of Review new pull
requests). When on, the My turn and Finished attention an automatic review raises (“Review
ready”, urgent findings, “Workflow review ready”) is raised already seen: it never enters
Needs me, its count, banners or completion notices, and it is listed under Earlier, so it
stays discoverable. Asking me still asks: an automatic review stopped until the person acts
(“Review failed”, “Review setup failed”, “Workflow review failed”, a permission prompt) enters
Needs me as any other item does. Automatic means a direct review this setting started (its request id is the
one derived from the pull request and agent; a retry by the person is a new request and is
not automatic) or a workflow review showing a report the workflow posted on its own
(PR-03-ADOPT). Requested reviews are unchanged. A raise applies the switch as it lands: a
cycle already in Needs me when it is turned on stays until seen.

**SETTINGS-GROUND-RING — Right click opens the radial menu (MAP-31).** Settings → Map,
section **Placing items**, has the switch **Right-click opens the radial menu** (off by
default; additive boolean `groundRightClickRing`, older settings read off). When on, a
right click on the empty map opens the New item radial picker at the pointer instead of
the context menu, with the placement New item would have. Every other entry of that
ground's menu joins the first ring after All, and runs as that entry: **Open archive**
on the board and **Mute project**/**Unmute project** in a neighborhood, whose label and
count stay in the tooltip and accessible name. **New project** is the ring's Project
choice; it is added, opening the project form, only when Project is not a quick item.
The ring is a wider oval while it holds these entries, so up to ten choices stay apart.
A right click on an item, project, line or plot keeps its menu, and so does the
Undermap, where nothing is created. Right click or Escape still dismisses the ring.

**SETTINGS-OFFSCREEN-ATTENTION — Circles for items outside the view (MAP-32).** Settings →
Map, section **Needs me**, has the switch **Circles for items outside the view** (off by
default; additive boolean `offscreenAttention`, older settings read off). When off, no
circle shows and the Needs me number and frames are unchanged.

**SETTINGS-SESSION-CRACKS — Cracks on quiet sessions (MAP-33).** Settings → Map, section
**Agent sessions**, has the switch **Cracks on quiet sessions** (off by default; additive boolean
`sessionCracks`, older settings read off). When off, no card cracks.

**SETTINGS-REVIEW-OPEN-COUNTS — Open findings on review cards.** Settings → Map, section
**Code reviews**, has the switch **Open findings on review cards** (off by default; additive
boolean `reviewOpenCounts`, older settings read off). When on, a code review's map card, at
small and medium size, shows one number per severity or kind (critical, high, medium, low,
hardening, security, question, most severe first) counting the findings still open: not
queued, sent, fixed or ignored. Each number takes its severity's colour and words are left
out; the tooltip and accessible name read “2 critical, 1 high open”. A severity with nothing
open is left out, and once every finding is dealt with a faint check takes the numbers'
place. A review that found nothing keeps its **No findings** cue and shows no counts. On the
small card the title keeps one line so the counts have the second. The numbers come from
the roll-up's `open` list (`findings.open`), which a type declares for a map size with
`counts`; when off, the card is unchanged.

**SETTINGS-MAP-CORNER — Bottom-right corner (MAP-22).** Settings → **Map**, section **Corners**,
has the choice **Bottom-right corner**: **Project overview** (default) or
**Minimap**, stored as `mapCorner` `projects` or `atlas`. Project overview is the project
column; Minimap is the Atlas and its map overview. Saving switches the corner at once; M
unfolds whichever is shown.

**SETTINGS-ITEM-DELETE — Delete in item menus.** Settings → Map, section **Removing
items**, has the switch **Delete in item menus** (off by default; additive boolean
`itemDelete`, older settings read off). When on, every item's right-click menu (map and
Undermap, single item only; not projects, links or selections) ends with a destructive
**Delete…** below a divider. It opens a submenu that is the confirmation: **Cancel**
closes the menu, **Delete permanently** (described “Provider data and sessions are kept.
This can’t be undone.”) archives and deletes the item in one revision
(`node.archive` then `node.delete`), exactly as Archive then Delete permanently in the
archive browser: its links and to-do attachments go, its resource goes when no other
node uses it, and no provider delete is ever called. Off, items leave through Archive.

**SETTINGS-TERMINAL — Terminal screen reader support and scrollback.** Settings → General, section
**Terminals**, has the switch **Screen reader support for terminals** (off by
default; additive `terminal.screenReader`, older settings read off). It turns on
xterm's screen reader mode, which keeps a live DOM copy of the visible rows and
announces output; that copy costs layout and DOM work on every redraw, which made
large agent sessions lag, so it is no longer always on. While a screen reader
runs, every terminal turns it on regardless of the switch, and the switch shows
checked and disabled with that explanation. On macOS that means VoiceOver is
running: Electron's `app.accessibilitySupportEnabled` alone is not enough,
because macOS raises it for every client of the accessibility API (window
managers, launchers, automation), which locked the copy on and made each
terminal redraw lay out the whole map. The flag and its change event gate the
VoiceOver lookup, which is repeated while the flag is up; elsewhere the flag is
the signal. The result reaches views through the preload bridge.
Saving, or the report changing, applies to open terminal and agent views
immediately without remounting the view, restarting the process or losing
scrollback. Hidden test runs pin the OS report with `ACT_TEST_ASSISTIVE_TECH`.
The same section has **Scrollback lines**: 2,000 / **5,000** (default) / 10,000 /
25,000 (additive `terminal.scrollback`; older settings read 5,000; other values
are rejected). It is the history each terminal view keeps for scrolling back; the
complete session recording is unaffected. Saving applies to open views at once:
growing keeps the current history, shrinking drops that view's oldest rows.
A freshly opened view replays only a recent tail of the recording, sized to the
chosen scrollback at 200 recorded bytes per line and bounded to 512 KiB–4 MiB
(2,000 → 512 KiB, 5,000 → about 1 MB, 10,000 → about 2 MB as before, 25,000 →
4 MiB). Agent output spends many bytes per retained line on redraws and colour, so
the tail may hold fewer lines than the scrollback; it bounds the replay cost, which
xterm pays on the renderer thread in proportion to bytes. A view that falls further
behind than this tail while hidden restarts from it, as before.
A view of a session on a box takes a 64 KiB tail whatever the scrollback: it reads
over the box's link, where each page of replay is a round trip, so only the last
screens are replayed and the program is asked to redraw. Earlier output stays in
the recording on the box.

Settings → General, section **Mouse behavior**, has **Right click in an open view**
(additive `terminal.rightClickCloses`; older settings read `anywhere`). `anywhere` keeps
MAP-02. `outside` makes a right click inside an open agent or terminal view, including
its toolbar, do nothing; a right click outside the view still returns to the project.

**SETTINGS-04 — New item quick choices.** Settings → Items (the parent page)
houses New item shortcuts, rather than Map. It lets users choose which item
types appear in the circular picker's first layer and their order (up to seven
shortcuts, plus All). Larger All catalogs use pages of up to eight bubbles in the
same layer; every available type remains reachable. URL-backed types share the
From URL entry (MAP-17), including its legacy shortcut projection. Persist these
preferences across restarts using stable type/plugin identifiers and the shared
revisioned settings service, also exposed through MCP. **All** appears automatically when non-project types are omitted from the ring;
it cannot be disabled while those types remain. Every available type omitted from the quick choices appears
in All; new field-based plugins appear there and URL plugins join From URL
without changing the map or picker code. Hiding a type from quick choices does not disable the plugin or
remove existing items. The preference applies to double-click, right-click New
item and connected creation through a dragged plus handle.

**SETTINGS-11 — Right-click menus.** Settings → Items (the parent page) has one
section, **Right-click menus**, for every registered item type: built-in and loaded
from plugins, sorted by name in an **Item type** select, with “· custom menu” after
the types that have one. This is the only place a menu is arranged, as “Opening an
item marks it seen” is the only place for that choice. The section lists the chosen
type's rows (MAP-27) in the order the menu draws them:

- one row per entry slot, including entries that appear only in some states (“Mark
  done / Reopen”) or while another setting is on. Each has a checkbox named
  **Show <label> in the menu**; an unticked row stays in its place, dimmed.
  Unticking the last ticked entry is refused and says “At least one entry stays in
  the menu. Show another entry first.”;
- one row per separator, drawn as a line, with **×** (Remove separator). **Add
  separator** below the list puts a new one after the row last focused, or at the
  end, and focuses it.

Every row moves by dragging its grip, or by ↑/↓ while the grip is focused (focus
stays on it and its new place is announced). There are no ↑/↓ buttons on the rows;
the keys on the grip are the way to reorder without a pointer. All rows share one
height, and a list taller than the page scrolls while a dragged row rests near the
page's top or bottom edge. Two separators in a row or one at an end are allowed as
rows; the menu folds them (MAP-27). **Reset this menu** removes the type's saved
layout, earlier order and hidden entries, and is unavailable while the menu is the
default; putting the rows back by hand also saves nothing. Changes are part of the
settings draft (SETTINGS-10), mark Items as changed and reach open menus when
saved. Agent sessions are one item type, so Claude, Codex and other providers share
one menu.

**SETTINGS-WORKING-DIRECTORY — Global default working directory.** Settings →
Items (the parent page) has **Default working directory**, unset by default. It is
part of the settings draft: type an absolute path or use **Choose…** (the native
folder dialog), and **Clear** unsets it. Saving rejects a value that is not an
existing absolute folder; a saved folder that later disappears does not block saving
other settings. New launches use it when their project has no folder (DATA-02).

**SETTINGS-05 — Local diagnostics.** Settings exposes diagnostic log file size
(1–16 MiB) and backup count (0–5), defaulting to one 1 MiB file plus two backups
per service. Apply through the same revisioned settings API and MCP. Lower limits
trim old diagnostic output, while terminal recordings and native conversations
remain preserved. Restore the last accepted limits before opening existing logs,
then synchronize saved preferences when services start or reconnect.
Offer an explicit support-report download containing versions, aggregate counts
and bounded performance measurements. Exclude account details, item/session IDs,
titles, paths, URLs, prompts, terminal output, raw errors and log contents. Never
upload a report automatically. Preserve ordinary performance-report export.

**SERVICE-HEALTH-01 — Local connection and service health.** The app and the workspace
service talk over a local socket in newline-delimited JSON frames; the service sends
every subscriber a snapshot after each commit. A subscriber names its layer
(`subscribe { after, layer: 'map' | 'below' }`) and receives the snapshot presented for
it (`presentLayer` in `src/graph/layers.ts`, shared with the desktop): on the map the
items below are left out, except those a kept node links to or a to-do holds, with the
resources and links only they use; projects, hidden and archived items stay. Below,
the whole state is sent, since Needs me, the badge, notifications and the to-do list
keep counting the map there. Both carry `layer` and `layers.below` (the number of items
below and the projects the Undermap draws). Subscribing again with another layer
replaces it and answers with that layer's snapshot. A subscriber without a layer (MCP,
older clients) and every `read` receive the whole state. The desktop app shares one
`read` among its windows and views until the next snapshot or another request returns,
since the whole state runs to megabytes. The service encodes one frame
per layer in use. Only the newest snapshot waits for
a slow client: while a client's socket still has unsent data, a new snapshot replaces
the one waiting and is written when the socket drains; replies and other events are
never replaced. A client is dropped only when one frame is over 8 MB or would take its
unsent data over 64 MB, and the service writes `Local client dropped: <queued> bytes queued,
<frame> bytes frame, <event or method>` to service.log first. The service measures its
own health: event-loop lag (a one-second timer's drift; per-minute max and p95 for the
last hour, and each lag of 250 ms or more with the operations then running), the
50 slowest operations with counts per name (each RPC method and the named background
passes such as `broadcast`, `resources.poll` and `summaries.tick`), snapshots and bytes
per subscriber, coalesced snapshots, dropped clients, and memory each minute. The
read-only `diagnostics.health` call returns it and the support report includes it; it
holds operation and event names, counts and times only, never titles or content. The
app keeps its last 50 connection changes with their reasons (the socket error,
`closed`, or `subscribe failed: …`), writes each to `app.log` in the data directory,
and keeps the 20 slowest snapshot deliveries (parse plus forward to the windows).
Settings → Data & diagnostics → Support → **Service health** shows lag max and p95,
snapshots and bytes per minute, coalesced and dropped counts over the last 10 minutes,
the last disconnects with their reasons and the slowest operations, with Refresh and
a Download of the health JSON. Below it, **Record CPU profile** asks the service
(`diagnostics.cpuProfile`, 1 ms to 120 s; the app asks for 15 s) to sample its own CPU
through the in-process inspector, without a debugging port, and save a `.cpuprofile`
readable by the owner only in `diagnostics/` in the data directory. The row then names
the saved file and lists the busiest functions by own time with their script file name
and line; the profile holds function and file names, never workspace content. One
recording runs at a time.

**SAFETY-01 — Crash and load failure.** A top-level error boundary and per-view
boundaries (terminals, plugin views) replace a blank window. A render crash or a
failed initial load shows **Couldn’t open your table**: a one-line cause, “Your
workspace data is untouched”, Try again, Open logs folder, Download support report
(the Settings → Support report) and the raw message in an Error details disclosure.
A crashed view shows its own reload control while the rest of the window keeps
working. Renderer failures append to a bounded local `renderer.log` beside the
service log in the data directory; nothing is uploaded. Disabled controls show a
not-allowed cursor, only in-flight controls (`aria-busy`) show wait, and a finished
action such as a deleted recording shows its result instead of a disabled button.

**SETTINGS-06 — Recording storage.** Keep complete terminal recordings by default.
Settings can inspect the recording database size and a paginated list, including
recordings for archived or removed session entries, with no deletion controls in
Settings. Deletion is available only under Archive → Recordings,
for an archived (or previously removed), stopped session with inline confirmation. Delete only this app's recording and
cached tail; retain the session identity, native conversation, map item, launch
deduplication and project files. Share the operation with MCP, which must require
explicit user authorization for deletion. Mark deleted history honestly in open
terminal views and across restart; a cached tail must never restore deleted output.
Deleting rows makes database space reusable; do not promise immediate file shrink
or deletion of older backups. Automatic age-based pruning remains off.

**AGENT-10 — Diagnostic session management.** Remove Sessions from the map top
bar. Settings → Data & diagnostics opens with an always-visible **Sessions**
section (Current / Ended / Archived views with counts) for inspecting local processes,
including those without map items. Current lists only starting and running
sessions (including those stopping); Ended lists unarchived exited, failed and lost
sessions, most recently ended first; Archived lists archived entries in any state.
Each view shows its first 50 entries and **Show more** adds 50. Everyday work uses
map items, Continue session and Archive. Mount/poll the session list only while
that page is visible, and each poll reads only the visible view's page plus counts
(the supervisor filters and limits in SQLite). The
session view provides per-session **Archive** and **Stop** actions. Only the
**Archived sessions** view offers **Delete entry**, with danger styling and an
inline confirm (the compatible runtime action remains `remove`). The same page
lists terminal recordings, diagnostic log limits as rows with units, and Support
actions (support report, performance measurements with a Show measurements
table, service health, SERVICE-HEALTH-01); the app version is the page header's meta. Archive hides the entry from the default list
while retaining session identity, metadata and history; an archived-sessions view
provides Restore and Delete, also reachable from the main Archive. Archive is the one home for archived things: segmented tabs Items · To-dos · Sessions · Recordings, each with its count (Sessions shows only archived entries, Recordings the recordings of archived or removed sessions). Settings → Data & diagnostics keeps live processes and storage totals and links into Archive. Delete removes
the archived entry from the managed session list without
deleting the provider's native conversation or project files. Archiving Claude also requests Stop, retaining its readable history. Other session
types retain their explicit Stop action. A running session must be stopped before
removal; the archived view retains that control while shutdown is pending. Persist archive/removal choices across
restarts and reconciliation so dismissed entries do not immediately reappear.
Expose the same operations through the shared service/MCP.

**MCP-01:** Every graph operation needed by the UI must be available to agents via
the shared command service. Keep discovery generic so adding a plugin does not
require new transport branches. Reads expose live IDs/revisions; conflicting writes
are rejected atomically. External operations have explicit runtime actions and
return actual job/session identities. Provider reconciliation supplements agent
updates so a missed MCP call cannot permanently leave the map stale.

**MCP-04 — An item from its URL.** `item.add` takes `data: { url }` for every type created
from a URL (`creation.mode: 'url'`: GitHub pull request, issue and rollout, Linear, Notion,
Slack, Claude artifact, video, web link and types of installed packages). The named type reads the URL with the same
matcher that finds the attachment candidates of `workspace_plugins`, and its own fields are
saved, so the item equals its attachment candidate and reuses the same resource. Nothing is
fetched. A URL that type does not take is refused, and so is a URL beside a field that says
something else; no other type is used instead. A type with a `url` field of its own (Linear,
Claude artifact, web link) keeps complete data as it is given. `title` is optional: left out, it comes from the URL,
from fields that lead to one, or from the text of a note. A type with none of these answers
that the title is missing. Data that does not fit is refused with the type's id, what is wrong
with the URL or each missing, unknown or wrong field by name (at most ten), and the expected
shape. A field the type does not know refuses nothing by itself. The workspace guide and the
tool's schema describe the same shape.

**MCP-02 — An item and its links in one call.** `item.add` and `item.create` take
an optional `links` list (at most eight): each names `otherId`, a `kind`
(`reference`, `context` or `blocks`) and `newItemIs` — `source` (the default)
points from the new item to the other node, `target` points from the other node to
it — plus an optional `label` and `id`. The links are saved in the same command and
revision as the item under the rules of `link.save` (LINK-01, LINK-02, LINK-04):
both ends exist, no self-link, context points at an agent, cardinality and blocking
cycles hold. One invalid link refuses the whole command; nothing is created.
Without an `id` a link is *ensured*: its id is derived from the item, the partner,
the kind and the direction, so a retry or a second attempt produces the same link,
and a relationship the two items already have (aliases count as one item) is kept
instead of refused. That makes adding a provider item the map already has
idempotent for its links. With an `id` the link follows `link.save` exactly, except
that an id already used by a different link is refused rather than reassigned. This
is a shared command: the app and both MCP transports accept it.

`workspace_apply` takes either one `command` or `commands` (one to ten), never
both; a batch applies in order, atomically, in one revision under one `commandId`,
and a command an agent may not issue refuses the whole batch. In a new item's
links an agent may write `agent: true` in place of `otherId`; the bridge resolves it
to the calling agent's node from its launch binding and refuses it, with the reason,
when the session was not launched from the table. The service only ever receives
node ids. When links were requested the result adds `itemLinks`: for each such
item its node and resource, whether the resource was already on the map, and for
each link its id and whether it existed before.

`workspace_create_item` keeps its single `connection` and also takes `connections`
(the same shape; at most eight in total, each with its own id). They are saved with
the item in the attach revision, or with the agent's launch plan. When the request
resolves to an item the map already has, a connection it already holds is kept.

**A revision only where it protects something.** An agent need not read a revision
to add to the map. `expectedRevision` is optional on `workspace_apply`,
`workspace_create_item` and `workspace_run_skill`; when it is omitted the service
applies the request to the newest workspace (read, apply against that revision,
read again if another writer got there first, at most five times, then the
conflict is returned). When it is given and stale, the command is applied to the
newest workspace if nothing it acts on changed since (AGENT-REVISION-STACK below),
and refused otherwise. The reducer always checks a revision; the app always sends one.
The one exception is the user's own placement: a batch from the app (actor `user`) of only
`node.move`, `nodes.move`, `node.attach` and `node.resize` lands on the current revision
when another write got there first. A drag is the user's latest intent, and overlaps are
settled against the map it lands on, so a status update or provider sync landing during
the drag no longer drops the move. Agents' moves still need a current revision.

One table (`packages/core/revision-policy.ts`, a row and a reason per command type;
a command type without a row fails the suite) decides which commands may go
without a revision:

- Never needed: `item.add`, `item.create` (with their `links`), `project.create`,
  `attention.acknowledge` and `attention.restore` (they name the versions they acknowledge or put back),
  `node.todo.label` and `node.title.generated` (they name the title they were
  written for), `todo.context` (it sets one text on a to-do and never moves,
  completes or removes anything; TODO-11).
- Not needed while the command only adds: `link.save` with a new link id,
  `todo.save` with a new to-do id, `node.todo` with `enabled: true`, `node.attach`
  of an item that has no project.
- Not needed for the calling agent's own node: `node.update` of `summary`,
  `activity`, `attention` and `attentionNote`, and `attention.set`.
- Always needed: everything that changes, moves, hides or removes something that
  exists — `item.update`, `item.resolve`, `item.bind`, `item.convert`, other
  `node.update`, `node.move`, `nodes.move`, `node.resize`, `layout.repair`,
  `nodes.send`, `todo.send`, `todo.place`, `node.archive`, `node.below`,
  `node.surface`, `node.place`, `node.restore`, `node.delete`, `nodes.action`, `node.complete`,
  `node.reopen`, `link.remove`, replacing a link or a to-do, `todos.reorder`,
  `todo.archive`, `todo.restore`, `todo.remove`, `view.set`, `project.mute`.

The conditions are checked against the workspace the command is applied to, not
an earlier read. A batch may omit the revision only when every command in it may.
A command that needs one is refused without it, before anything is written, with
its name and the reason: “node.move needs expectedRevision: it overwrites
positions the user may be changing. Pass the revision from workspace_read.”
`commandId` keeps its meaning: the same id and payload replays the first result
however far the map has moved, and never applies twice; the same id with another
payload is refused. Every result carries the new revision. `workspace_settings`
keeps its own required settings revision.

**AGENT-REVISION-STACK — A stale revision stacks when nothing it acts on changed.**
The revision moves many times a minute from session status and other people's edits,
so a command that names the revision of its sender's last read is applied to the
newest workspace when nothing it acts on changed since, apart from session status;
changes that do not touch each other stack. This holds for every actor that writes
through the workspace service (agents, the app, providers and services alike), and the
same rule decides the app's own retries (`staleConflicts` in
`packages/core/revision-policy.ts`).

- *What changed* is recorded with each commit, in the same transaction: the ids of the
  nodes (with the item behind them), resources, links and to-dos whose saved fields
  differ apart from session status, whether the order of the to-do list (Inbox, Next,
  Later) changed and whether the view changed; apart, the nodes whose session status
  changed (not the scene); the nodes whose only change was their place, and the nodes
  and items whose only change was their title; and the sessions that started working or
  raised attention of the Asking me or My turn tier (`revision_changes`, the last 10,000
  revisions). It is read from the rows the commit
  wrote, so its cost follows the size of the change, not of the map. The decision is
  taken inside the transaction that would commit the command, on the commands as they
  are reduced (after filters), so nothing lands between the check and the apply.
- *What cannot be established is a conflict.* A revision in between without a record
  (an older version wrote it, it was pruned, a map-size setting re-placed the items, or
  the gap is larger than what is kept) refuses the command: “What changed after revision
  N is not recorded, so nothing is applied on top of it.” A write that kept or moved the
  revision back, and an upgrade, leave every revision up to the one they rewrote
  unrecorded for good, since the same numbers can come back with other changes: after a
  rewind from revision R, a revision read after it but at or below R is still refused
  until the workspace passes R. A record without the status, place or started lists
  counts as no record.
- *What a command acts on* is the ids it names (`id`, `ids` and `…Id` fields at any
  depth; `map:<nodeId>` names its node) and what its reducer branch in
  `packages/core/control.ts` reads or writes past them on the workspace it is applied
  to, taken from the same supersets (`reach` in `revision-policy.ts`). A test reduces
  one command of every type on a map with each of these relations and fails when the
  reducer changes something the rule does not reach (`command-reach.test.ts`). The test
  fails until a new command type that needs a revision, or a new selection action, is
  added to it, and it fails when any one rule's reach is removed: status a command writes
  must be listed as status, an item it archives or deletes as a session it stops, the
  item a node is repointed to as reached, and a command that moves an entry within the
  to-do list as acting on the order. The rule gets the plugin registry, for an item's provider identity and its
  generated title field.

  | Command | Acts on, besides the ids it names | Why |
  | --- | --- | --- |
  | `item.update` | the item's data, not its title; the other nodes showing the item only when the edit changes the type's generated title field | that edit renames every node showing the item; any other edit leaves titles and the other nodes as they are |
  | `item.resolve`, `item.bind` | the item's data as above; the item with the provider identity the reading or binding gives, and its nodes | the item merges into that one, and a reading replaces its data |
  | `item.convert` | the aliases, and their status | converting resets the aliases' summary, activity and indicators |
  | `node.below`, `nodes.action` below | a project's members; the badge notes drawn on the item (`mapBadges`, as the reducer picks them) and the links that make them badges, a badge only for changes other than where it stands | a project goes below with its items, an item with its badges; another linked item does not |
  | `node.archive`, `nodes.action` archive | a project's members; sessions started since | archiving stops the sessions it reaches (below) |
  | `node.surface`, `node.restore` | a project's members | they return with the project |
  | `node.delete` | a project's members, the links it removes, the list-only to-dos attached to it, the view when it shows the item; sessions started since | deleting strips links and to-do attachments, resets the view and stops the session |
  | `nodes.send` | the linked items | a sent to-do item brings the items linked to it |
  | `todo.send`, `todo.place` | the linked items, a list-only to-do's attached items and the ids its placement creates | placing a checklist creates nodes and links to its items |
  | `project.merge` | `into`, the source's members, the to-dos attached to the source | members move into `into` and to-dos are rewritten to it |
  | `nodes.action` complete, reopen, add-todo, remove-todo, restore, surface | what each single command acts on | the action runs that command per item |
  | `todo.move` (not to Done), `todos.reorder` | the order of the to-do list | they renumber the group they file into |
  | `layout.repair` | the whole map | it re-places every item; any change refuses it |
  | `view.set` | the view | it replaces the whole view |
  | `attention.set`, `node.update` of status on another session's node | that node's status and its aliases' | below |
  | every other command | nothing more | its reducer touches only what it names |

  A node whose only change since is where it stands is not acted on unless the command
  names it or sends it along. A to-do that leaves the list
  renumbers nothing the command read; the test checks that the order of the entries a
  command does not reach is unchanged.
- *Session status* does not refuse a command, with one exception: `attention.set`, and a
  `node.update` that writes status (summary, activity, attention, indicators, …), on a
  node other than the sender's own act on that node's status and its aliases', so a
  stale clear never removes attention raised since; `attention.acknowledge` and
  `attention.restore` name their versions instead. A session's own reports (`node.update`
  of its status and `attention.set` on its own node) act on nothing and always stack.
- *A stale command never stops a session that started since.* `node.archive`,
  `node.delete` and `nodes.action` archive act on whether a session they archive or
  delete (a project's members included) started working or began asking after the read
  (activity became working, or attention whose tier (`attentionTierOf`) is Asking me or
  My turn was raised): then the command is refused. Going idle, a Finished-tier signal,
  an acknowledgement, a recap or a summary does not hold them back, so archiving helpers
  once they report done stacks.
- *Only commands that never need a revision* (`item.add`, `item.create`,
  `project.create`, `attention.acknowledge`, `attention.restore`, `node.todo.label`,
  `node.title.generated`, `todo.context`, `node.rework`) act on nothing here. The
  conditional ones (`link.save`, `todo.save`, `node.todo`, `node.attach`) act on what
  they name once a revision is given, so a link or to-do removed since, or an item that
  left its project since, is not brought back; without a revision they are judged on
  the newest workspace as before.
- *Moves and resizes* (`node.move`, `nodes.move`, `node.resize`, `node.place`,
  `node.surface`, `node.show`, `node.reopen`) act on the items they name only: a
  neighbour that moved since does not refuse them, and neither does a badge note drawn on
  a moved item, which `moveItems` never moves (it has no footprint of its own). They place against the newest map,
  and the reducer's placement (`moveItems`, `freePosition`) settles overlaps with
  whatever is there now, as it does for the person's own drags. A moved item that was
  itself moved or resized by someone else is refused. The reach test excuses a node whose
  only change is its place for these and the other commands whose reducer places items
  (sends, `todo.place`, `node.complete`, `node.attach`, `project.merge`, `item.convert`,
  selection actions), and for no other command.
- *A real conflict* is refused with REVISION_CONFLICT, naming each subject that changed
  and the commits that changed it: “Revision conflict: expected 41, current 43. a
  changed since revision 41 (revision 42: user:desktop item.update a). Read the
  workspace again.” A batch is applied or refused as a whole. The message names at most
  five subjects, each with the last three commits that changed it, and says how many
  more changed.
- Commands an agent may not apply (`project.mute`, `project.merge`, `node.hide`,
  `node.show`, a hidden item) stay refused. `commandId` replays as before: the receipt
  keeps the revision the sender named, so the same id and payload replays and another
  payload under that id is refused.
- An applied stale command answers with `rebased: { from, onto }` (the revision it named
  and the one it was applied to) and is recorded in `revision_conflicts` with outcome
  `applied` once it was reduced and passed the guards, so how often it happens can be
  counted. Each outcome keeps its last 1,000 records.
- This holds for the workspace service. The legacy stdio MCP server (`src/mcp/server.ts`)
  and stores without a record of changes keep refusing every stale revision.

**SETTINGS-07 — Item view sizes and subgroups.** Settings → Items lists a
subgroup per registered item type, with separate **Claude** and **Codex** groups.
Each expandable type has independent Width/Height preferences in screen pixels
and Reset view size. Defaults: agents/Terminals 1280 × 800,
other types 880 × 600 unless their plugin declares another default. Clamp to the
current canvas with visible map margins; resizing or changing settings never
changes stored item positions or restarts a mounted terminal. Notes and to-dos have
no expanded view. To-dos stay inline on every opening path, including connected-item
navigation, keyboard activation and overview; show no expanded-view size controls
for them (their single map footprint is configurable under VIS-05).
Browser-opening types retain their browser behavior and explain why expanded-view
sizing does not apply; their map presets remain configurable under VIS-05. Keep Claude launch arguments and Remote Control inside Claude's
subgroup, leaving its existing persisted keys and defaults intact. Shared activity
summaries and agent titles live in AI features. Saving applies all drafts atomically through the shared
revisioned settings command; Cancel discards them, and older workspaces inherit
default sizes without a reset. Plugin metadata declares expansion policy and
optional provider variants so new types appear without map/MCP branches.

**SETTINGS-09 — Simple defaults and item guidance.** Each page that has detailed
visual controls ends with its own **Advanced settings** disclosure showing how many
settings it holds: expanded-view dimensions and the entire Map bubble section
(Default map size and all Small/Medium/Large presets, dimensions and reset) on item
pages; neighborhood pixel/fade/scatter and Undermap travel on Map. Neighborhood
padding and project dashboards stay visible. Each page's disclosure starts closed
whenever Settings opens and is remembered per page while the dialog stays open;
it is not persisted. Hiding controls preserves saved values and unsaved drafts;
Save opens the disclosure that holds an invalid field and focuses it. Keep
functional controls (connections, session launch, conversation filters, shortcuts
and close behavior) visible. Every item page begins with a short explanation of
its purpose and how to create/open/use it, including Claude and Codex variants.

**SETTINGS-08 — Sidebar tree.** Replace the horizontal settings tabs with a
persistent left navigation tree and a settings pane on the right. Top-level
entries are Connections, Items, Agents, Map, Notifications, AI features, General and
Data & diagnostics. Leaves carry no bullet; only branches show a chevron at the
row's end. In forced-colours mode pixel border images fall back to a plain
system border so controls keep their edges. Items expands
to one child per registered item profile, and Agents to one child per agent CLI
(Claude, Codex and the others of AGENT-01b), which are not listed under Items. Selecting a child opens its controls directly; omit the duplicate item
accordions in the content pane. Show the current page distinctly and its parent
in the item-page heading. Collapsing Items or Agents hides its navigation children without
losing the current page or drafts. Support pointer disclosure, Up/Down, Left/Right,
Home/End, type-ahead and Enter/Space, with one keyboard tab stop in the tree.
Keep drafts across pages and keep the save bar visible at the bottom. Validation
must reveal and focus an invalid field even if its page or tree branch was hidden.
The dialog is modal without a scrim: it takes focus, keeps Tab inside, makes the
rest of the workspace inert and closes on Escape (asking to discard a draft), then
returns focus to its opener. Needs me, the Connect dialog and the GitHub inbox are
non-modal but also close on Escape and return focus.
The sidebar and content scroll independently within the movable dialog, which
must fit smaller windows. All existing settings, shared commands and saved keys
remain unchanged; this is a navigation/layout change.

**SETTINGS-10 — Consistent pages and save model.** Preferences are drafts; actions
run now. Every page is a header (title matching the tree label, one purpose
sentence, optional meta such as the version), sections (small uppercase label,
optional sentence, one card of rows) and rows (label, one-sentence description,
meta line for defaults/state/validation, control on the right). On/off
behaviours are switches (`role="switch"` on a native checkbox); checkboxes only
pick items from a set. Numbers carry their unit inside the field and are checked
on blur, naming the allowed range in the row meta; sliders show a readout and a
default tick. A changed value's meta offers “Reset to <default>”. Dependent rows
are indented and disabled, not hidden, while their switch is off. Immediate
actions (Clear overlaps, test notification, provider account choice, session
control, downloads) are visibly marked or self-evident and report their result in
their own row; destructive ones use danger styling and a keyboard-first inline
confirm (focus on Keep, Escape cancels). Long help is numbered steps with
copyable commands behind a How to … link. The save bar counts unsaved changes
and names their pages, reports fields that need attention, and the tree marks
those pages (amber changed, red invalid; a collapsed Items branch shows its
children's mark). Its secondary button reads Discard with changes and Close
without; × with changes asks “Discard N changes?” (Keep editing / Discard). Rows
stack below 540 px of content width (switches stay right); at narrow windows the
tree narrows to 152 px and Items collapses when another top-level page is chosen.

**SETTINGS-SEARCH — Find a setting.** A **Search settings** field stays at the top of
the Settings sidebar and has focus when the dialog opens; ⌘F (Ctrl+F off macOS) returns
to it from anywhere in the dialog. While it holds text, results take the tree's place.
Pages, sections, providers and rows match when their label, place and description
together hold every typed word, in any order, ignoring case and accents. Labels that
start with the query come first, then other label matches, then the rest in Settings
order. Each result names the setting and where it lives (Map › Placing items). Up/Down
move, Enter or a click opens its page and, when needed, its Advanced settings, scrolls
to the setting, marks it for a moment and focuses its first control; a page result
focuses its tree entry. No match says so. Escape clears the field first and closes the
dialog only when it is empty. Searching never changes a setting or a draft. Rows that
appear only under another setting's current value are found while they are shown. The
field never covers the selected result or tree entry. A pointer selects a result only
when it moves, keys that belong to an input method are left to it, and rows that share a
name and place each open their own.

## 6. Resource behavior and provider workflows

### Rollout observation

A **Rollout** item (`github.rollout`) observes GitHub Actions deployment runs,
including deployment and rollback workflows. Add it through **From URL** with an
Actions run, job or workflow URL. A job URL observes its entire run, across all
stages. A workflow URL explicitly follows its latest run (optionally a
branch filter); a run URL remains pinned across reruns.

The map item always indicates **Ongoing**, **Waiting approval**, **Failed** or
**Passed** when supported by provider evidence. Queued, cancelled, skipped,
waiting on other protection rules, no runs and unknown states stay distinct;
one successful job must never imply the whole rollout passed. Show the current
run/attempt, branch/commit, jobs and pending environments in its expanded
view, with a source link and Refresh. Poll in the backend approximately once per
minute while the app is active, including unopened items. Keep the last complete
observation and visibly mark updates paused on failure. Resume reads after
restart; archive/account disconnect pauses them. Approval, failure and completion
participate in Needs me without hiding the rollout state. Viewing a rollout does
not acknowledge it: it leaves Needs me only when marked seen, or when the rollout
continues (the provider withdraws or replaces the reason, e.g. approval granted).
The integration observes, and can approve deployment gates the signed-in account
may approve: click **Waiting approval** in the full view, or right-click the item
→ **Approve**, then **Confirm** the named environments/run. Approval re-reads the
rollout and proceeds only if the run, attempt and approvable environments still
match what was confirmed; an interrupted request is reported as uncertain, never
retried. An approval or cancellation GitHub confirmed is done even when reading the rollout
right after it fails (GitHub may still be starting the run's next jobs): the item keeps its
last read until the next poll tick reads it again, and the write's job records the read's
error code (`refreshFailed`). The result, which an agent receives as it is, also carries
`done: true` and the fixed note “Done on GitHub. Reading the item after it failed; it reads
again on its next poll. Do not send this again.”, and the `workspace_run` tool description
says such a write is done; only a read cut off by the service closing or the deadline
leaves the outcome unknown. A saved copy GitHub could not refresh keeps Approve for the gate it last saw
waiting; confirming sends the approval for that run and those gates without reading the
rollout first, and GitHub refuses a gate that no longer waits (ACTION-BEST-EFFORT). The run id is held to, but a
newer attempt of that run is not: GitHub approves the waiting gates of the run's latest attempt, so the question names
the attempt when it is above 1 (“Approve production for run #28 (attempt 2)?”). Auto deploy reads the rollout and
compares the attempt before it approves. The approve action acts for the person: agent/MCP tools run it only under MCP-ACT-01.
A run that is still queued, running or waiting can be cancelled: right-click the item →
**Cancel rollout**, which asks “Cancel run #N of <workflow>? This can’t be undone from here.”
and offers **Approve**; the way out of that menu reads **Keep running**, never “Cancel”.
Cancelling sends the request for the run that was asked about, without reading the rollout
first (ACTION-BEST-EFFORT): the run id is held to, so another run is never cancelled, but a newer
attempt of that run is, and the question names the attempt when it is above 1; GitHub refuses a run
that already finished. The item shows “Cancelled · confirming” at once. An
interrupted request is reported as uncertain, never retried. GitHub stops the run's jobs shortly after; the item shows **Cancelled** once it
reports so. The cancel action acts for the person like approve (MCP-ACT-01). Rejection,
deployments, reruns and forced cancellation remain on GitHub.

**Rollout validation.** The rollout's right-click menu and full view offer **Trigger
validation**, listing the agent sessions connected to the rollout, directly or
through other items, and then Start a new agent (below). An agent can take the request when it sits at its
prompt; one whose turn has ended and that only waits on background shells or watchers
counts as ready too, since those run beside the prompt. Waiting on a
subagent, teammate or workflow, an open question or a permission prompt still does not. In the full view the header's one
**Actions ▾** menu replaces the Validate ▾ button and lists **Approve and validate**,
**Approve** and **Validate**. Validate asks in one click and
**Validate with…** opens the agent list (see Validate in one click). Approve is enabled
only while a gate waits for your approval and opens the same confirmation the gate
row's Approve ▾ does (Don’t approve first, Confirm approval); the gate row keeps its button as
the jump target of the status chip and the timeline. Approve and validate asks for the
agent first, then confirms the approval; it approves and, once the approval request
succeeded, triggers the validation exactly as Validate would — nothing is sent when
the approval fails. An approval whose outcome is unknown (a timeout or an unconfirmed
reply, as opposed to a refusal) does not drop the validation: the view says
“Approval not confirmed yet; checking the rollout…”, re-reads the rollout on every
pushed update and on a slow poll for up to 60 seconds, sends the same validation
request to the chosen agent once the gates it tried to approve no longer wait for that
run attempt, and otherwise stops and says the approval did not go through and no
validation was requested; leaving the view ends the wait. The primary entry follows state: Approve and validate when a gate
waits and an agent is ready, Approve when a gate waits and none is, otherwise
Validate; the Actions button takes the accent as in the PR view. Disabled entries say
why underneath. The agents are those (ones that cannot take a prompt are
shown but unavailable, with the reason: “Waiting for you to answer a prompt in its
terminal”, “Working” or “Stopped”; readiness follows AGENT-07c). Hovering an agent highlights it and its connecting path on the map.
Choosing it adds a direct context connection when missing (labelled “Validation”, shown only on hover, LINK-05), records a validation with a
service-issued id per rollout (`V1`, `V2`, …) scoped to the current run, attempt and
commit, then sends the agent (once per request, journaled) the rollout context, that id
and the report contract, without approving, rerunning or cancelling anything. The
request tells the agent to let the rollout land before judging it and to keep the view
up to date meanwhile: it may watch for as long as the rollout takes, but
never idles in one long sleep. It waits at most 30 seconds per command, looks again
after each wait, and sends a progress report whenever a check changes and at least
every 2 minutes, saying what is confirmed and what it still waits for. Things that need
hours to tell, such as long-term metrics, are skipped checks with a reason and the
earliest time to check. It asks for an early answer instead of waiting
until everything is checked: “Send a first report with an interim verdict within 2 minutes
from what is checkable now; list checks that need a settled window as pending with the
earliest time; then update.” The first progress report's summary opens with that interim
verdict; the final verdict is inconclusive only when nothing that matters could be checked.

**Start a new agent.** A validation does not need an agent connected first.
Wherever agents are offered for one (the right-click menu's Trigger validation, and
Validate and Approve and validate in Actions ▾), the list ends with **Start a new
agent**; it is the only entry when no agent is connected. Validate is therefore enabled
whenever an agent is connected or a new one can start, and Approve and validate
whenever a gate waits and an agent is ready or a new one can start. The primary entry
still follows a ready connected agent. Connected agents keep their entries and reasons.
The entry is unavailable only when a new agent cannot work, and says why: “This rollout
has no run to validate yet. Refresh it and try again.”, the reason the validation agent
provider (VALIDATION-AGENT) cannot start (“Claude Code is not installed. Install and sign in
to the Claude CLI, then retry.”, “Codex CLI is not installed. Install and sign in to Codex,
then retry.”, or what its probe reported), or “Starting an agent is not available here: native Claude
sessions are not configured.” With no agent connected, Validate and Approve and
validate show that same reason.
Choosing it makes the service start one session of the validation agent provider
(VALIDATION-AGENT, below; Claude unless the setting says Codex) for this validation, as it
starts review and architecture sessions: an ordinary agent item with its tools and the
table's MCP tools (not read-only, it has to report), the provider's default settings and
the model the agent form would preselect (no model choice here yet), titled
“Validate · <rollout title>”. It works in the working directory of the rollout's
project, else of the project of a pull request that discovered the rollout, else where
any launch without a project folder starts. The item is placed beside the rollout in the
rollout's project by the shared in-context placement (MAP-14) and linked in the same
commit: a context connection rollout → agent labelled “Validation” that shows only on
hover (LINK-05), and an always-drawn one from each
pull request that discovered the rollout (PR-05) to the agent, so the change is in its
context. Its opening prompt is the validation request above plus one line naming those
pull requests by title and URL; it is the session's first prompt, not pasted afterwards.
One validation (`V<n>`) is recorded with the new agent, journaled under the same request
id as any trigger: repeating the request starts neither a second session nor a second
validation. When the provider cannot be started the validation does not stay requested: it
ends inconclusive with “The new agent could not start.” and the launch error as its
summary, and an item that was already placed shows the failed start like any agent
whose session failed. A launch whose outcome is unknown keeps the validation requested
and the usual No report rule applies. The agent starts hidden, and an idle one is
retired (see Validate in one click and Retiring hidden validation agents below).
Starting one acts for the person like every trigger (MCP-ACT-01).

**VALIDATION-AGENT — Which agent the table starts.** Settings → Items → Rollout →
**Validation agent** (the rollout package's app-wide `validationAgentProvider` setting,
default **Claude**) chooses the provider of every validation agent the table starts itself:
Start a new agent, Validate and Approve and validate in one click, Auto validate and Auto
deploy's validations. **Codex** starts a Codex session instead, with the same opening prompt,
launch data, hidden item, links and table MCP tools; the record and the card name Codex. Both
providers get the opening prompt as one argument of the CLI's command line, so the platform
bounds it, counted as the platform counts: on macOS 200,000 characters, which a validation of a
large rollout stays well under; on Linux, and for a Claude agent on a box, 131,071 bytes; on
Windows the whole command line, the provider's own arguments included, takes 32,767 characters,
which leaves room for a validation of a small rollout but not of a large one (34,000 to 51,000
characters). A prompt over the limit starts no session and adds no item, and the validation ends
inconclusive with “The new agent could not start.” and the limit, for example “The opening prompt
has 140,000 bytes; on Linux an agent launch takes at most 131,071 bytes.” Its
effort follows the speed as Claude's does (Quick low, Slow and critical high; Normal keeps the
Codex launch default, high), its model is the one the Codex start form would preselect, and a
Slow and critical prompt lists the skills Codex finds in the folder. An agent already on the map
is asked on its own provider whatever the setting. One click and Auto validate ask the rollout's
idle hidden validation agent again only while it runs on the chosen provider, except that Auto
validate asks it on whichever provider it runs while the chosen provider cannot start a session
(see Auto validate); after the setting changed, the next validation starts a new hidden agent on
the new provider. A changed setting
applies to validations asked after it, never to one already running.
The table sets no approval policy and no sandbox mode for a validation agent on Codex: the
person's own Codex configuration applies, as the person's own permission settings apply to a
Claude one. A Codex configured to ask before network commands therefore asks before the
validation agent runs one, and one that refuses them refuses them for it too. While a hidden
validation agent of either provider waits for the person (a permission, a question or an
approval; not Claude's idle prompt), its rollout raises Needs me as Asking me with
“Validation agent waiting for your input” (source `validation-input:<agent>`, one cycle per
wait), and withdraws it once the agent goes on; Show validation agent opens it to answer. An
agent on the map asks on its own card instead.

**Validations per phase.** A run attempt that waits, or has waited, at a deployment
gate is validated per phase. A phase is the jobs that finished having run (not skipped,
cancelled or neutral) and that no validation of the attempt was given (`scope.jobs`).
Before a waiting gate it is named after the gate and the jobs it holds back (“before
production (apply (prod-2))”), so a rollout that gates the same environment once per
phase gets one phase per approval; at the end of the run it is the rest (“whole run”);
between gates it runs “through <last finished job>”. **Validate** and **Approve and
validate** send `phased: true`: the service scopes the request to the current phase
(focus and jobs, prompt as for Auto deploy phases), a chat validation does not answer
it, and when nothing new ran since the last phase validation it shows that one (“Showing
V2 of the last phase instead of a second validation”). A repeated request id answers as
the first did. With **Auto validate** on, a gated attempt is validated each time a gate
waits after something new ran and once more when the run ended with jobs left, each
with a request id derived from the jobs it covers, never while a validation of the
attempt is open; approving a gate therefore leads to the next phase's validation when
that phase reaches the next gate or the end. A phase counts as validated by the jobs its
validation was asked to judge (`askedJobs`), which no report changes: an agent that narrows
its report to the jobs it checked changes what the view shows as checked, not what the phase
covered, so the same gate is not validated a second time for the jobs it left out. The app
remembers per workflow (`owner/repo/workflow id`, package storage `gated-workflows`) the newest
run that told whether the workflow gates. While that run waited at a gate, a later run of the
workflow gets no whole-run validation at first sight: its first validation is the one before
its first gate. A run of such a workflow that ends without ever waiting at a gate is validated
once, whole, and from then on the workflow counts as ungated until a run waits at a gate again.
**Validate first, then ask.** On a rollout that validates itself (a pull request with Auto
validate discovered it and that pull request's armed Auto deploy, if any, does not follow it) a gate that starts waiting does not
raise Needs me at once. The card and view say **Waiting approval** as always; the Asking me
row is kept back while a validation of the attempt is requested or running, or while jobs
that ran are not yet covered by one. Once the validation due before the gate is final (or
ended without a report) the row is raised in the same pass, without waiting for the next
provider read, so the verdict is there when the person is asked. If such a validation is
due but none could be started for ten minutes, the person is asked anyway. A rollout without
Auto validate asks at once, as before. Stage rules, where configured, keep their own per-stage rule.

**Validate in one click.** Validations run directly from the rollout view,
without connecting an agent first; the agent stays hidden on the board and can be shown
with Show validation agent. In the full view's Actions ▾,
**Validate** no longer opens the agent list: one click asks the rollout's validation agent,
an idle hidden agent started for this rollout, connected to it directly and running on the
validation agent provider (VALIDATION-AGENT), and otherwise
starts a new one exactly as Start a new agent does (same session, prompt, model, folder,
journaled request, `V<n>`, failure handling). A reused agent gets the request as its prompt
in the lead wording (“You lead this validation…”), not the hand-off to a subagent. Every
agent the table starts for a validation, from Validate, from Approve and validate, from
**Validate with…** or from the map's Trigger validation, is created hidden (LINK-07, label
“validation agent”): placed and linked as before, with the rollout → agent “Validation”
hover link and the pull request → agent context links, but not drawn. Its reports update
the card, the view and the rollout's Needs me as before. **Validate with…** is the agent
list Validate used to open (connected agents, Start a new agent; with a covering chat
validation, Show V<n> and Re-run). **Approve and validate** opens the approval confirmation
at once and, once the approval went through, validates in one click; the unconfirmed-approval
wait is unchanged. Reuse instead of repeat still applies: while a chat validation covers the
stage, Validate shows it. Menu order: Approve and validate, Approve, Validate, Validate with….
The primary entry is Approve and validate while a gate waits for your approval (Approve when
no agent can start), otherwise Validate. Validate and Approve and validate are unavailable
only for the reasons Start a new agent is (no run, the validation agent provider cannot start, native sessions not
configured), unless a chat validation covers the stage; Validate with… is available while
any agent is connected or a new one can start. The empty verdict line reads “No validations
yet. Validate starts an agent that checks this rollout.” The newest validation card of an
agent started hidden offers **Show validation agent** while it is hidden, which puts it on
the map beside the rollout, closes the view and selects it, and **Hide validation agent**
once it is shown. The rollout's right-click menu offers Show validation agent while a hidden
validation agent is linked to it; the agent's own menu offers Hide validation agent. Hiding
never stops or archives the session.

**Retiring hidden validation agents.** Hidden validation agents must not
accumulate. On its 15-second pass, with the one workspace read it already
makes, the validation service archives a hidden agent once all its validations settled
(final, No report, or ended inconclusive at start) and it has sat idle at its prompt, with no
helper or background shell, for 15 minutes (`HIDDEN_AGENT_IDLE_MS`, the reuse window, so a
follow-up can still arrive) since its last report and since the pass first saw it so. A new
report or prompt, any work, or hiding it again starts the 15 minutes over; the clock is the
service's own and starts again after a restart. Archiving stops its session (AGENT-06).
The validations and their reports stay on the rollout, and the card still offers Show
validation agent: it brings the agent back from the archive onto the map, stopped and
resumable like any stopped agent. An agent shown on the map is never retired; hiding it
again makes it eligible again. A held agent (a question or permission prompt) is not idle
and is not retired. An agent started hidden for a validation that has been in the archive for
14 days (`ARCHIVED_VALIDATION_AGENT_KEPT_MS`, counted from its own `archivedAt`) is deleted by the
same pass, as a delete from the archive does: its item, its links and its session item go,
whether or not its rollout is still on the table. Its validations, verdicts and reports stay on
the rollout; a validation whose agent is gone lists as before and no longer offers Show
validation agent. An agent a person put on the map (shown, so no longer hidden) is never
deleted by this rule, archived or not.

**Rollout colours.** In the rollout view warm hues mean something is wrong or waits for you:
amber for a concerns verdict, a concern check, a worse metric, a stuck blocker and an approval
gate that waits for your approval; red for a failure. Work in progress (running jobs, a
running or requested validation) is blue. Selection, the Validate button, jobs blocked
behind a gate and a gate held by protection rules are neutral. A rollout with running
jobs and a validating agent therefore shows no amber, copper or red. On the map card a
concerns verdict line ("Concerns · <agent>") is Needs me amber too, unlike other provider cues.

A connected agent is asked to hand the validation to one **lead** subagent in the
background, so it stays free for other
prompts while the rollout is watched. The lead may fan out: one subagent per data source
(for example the cluster CLI, a metrics datasource or a log store), each given
the checks its source answers, and it merges what they find. Only the lead reports;
while it waits for its subagents it sends progress reports that mark the finished checks
and leave the rest pending or running, so the card's pips and “N to go” show what is
done. An agent started for the validation is that lead itself. The request's wording:

> Do not do this in your own turn. Hand this whole validation to one lead subagent
> running in the background, give it this request word for word and whatever context it
> needs, then carry on with your other work and stay free for new prompts. The lead may
> fan out: it starts one subagent per data source (for example the cluster CLI, a
> metrics datasource or a log store), gives each the checks that source answers,
> and merges what they find. Only the lead sends the reports, with
> workspace_report_validation; while it waits for its subagents it sends progress
> reports that mark the checks they finished and leave the rest pending or running. If it
> cannot reach that tool, pass its reports on as they arrive. Say in one line that the
> validation is running, and give the summary when the lead finishes.

A started agent reads instead “You lead this validation. You may fan out: start one
subagent per data source (…), give each the checks that source answers, and merge what
they find. Only you send the reports, with workspace_report_validation; while you wait
for your subagents, send progress reports that mark the checks they finished and leave
the rest pending or running.” Every request ends with “If something changes after your
final report, send a "followup" report for the same validationId with a higher sequence,
a verdict and the checks; it may change the verdict.” The agent decides which checks to run
and how to judge them; the table only schedules, carries context and stores reports.

**Request context.** Every request (Trigger validation, Start a new agent,
Auto validate) carries what the table already has, as indented JSON after the rollout
state under “Context from the table (JSON):”, so the agent does not derive it again and
no line runs long: `run` (id, attempt, commit, workflow, run URL), `stage` (the stage of a
staged run this request is for and when it finished), `pullRequests` (number, title, URL
of each pull request that discovered the rollout), `environments` (from the job names:
name, status pending/running/succeeded/failed/skipped/cancelled, when the last job
finished, and up to 20 jobs with id, name, status and conclusion), `previous` (the newest
final validation on the rollout: id, verdict, stage, summary and up to 12 checks with
their observations clipped to 240 characters, and its follow-up mark) and `component`
(the deepest folder all changed files of those pull requests share, else their top
folders, with up to 10 files and the total). Changed files come from the pull request's
read-only Changed files action through the resource cache (one minute), using the head
and base commits of its cached read; nothing is written and a read that fails or takes
over 10 seconds leaves `component` out. A run deploys everything merged since the
workflow last succeeded, not only the pull request it is named after (a run named after
#16 can also apply #12), so `merged` lists every
pull request merged since the previous successful run of the same workflow: `since` (that
run's id, commit and URL), `pullRequests` (number, title, URL; newest first, at most 30),
`commits` (how many lie between) and `truncated` when pull requests or commits were left
out. It comes from the rollout's read-only action `rollout.shipped` through the resource
cache (one minute), GET only on the rollout transport: the workflow's last ten successful
runs on the run's branch (the previous one is the newest with a lower run number), one
compare of its commit with this run's (`/compare/<base>...<head>`, the first 100
commits), each commit's pull request from its message (“Title (#123)”, or “Merge pull
request #123 from …” with the title below) and, for at most ten commits whose message
names none, GitHub's pull requests for that commit. With no earlier successful run, or a
read that fails or takes over 10 seconds, `merged` is left out.

**Pull request descriptions.** A pull request in `pullRequests` or `merged.pullRequests`
carries its description as `description`, a list of lines, when the table holds it: a
discovering pull request's from its cached read (the body of its `github.pull-request`
snapshot), a shipped one's from GitHub's pull requests for its commit when that lookup
named it, else from a `github.pull-request` item on the table, not archived, with the same
owner, repository and number as the rollout's, whose cached read holds a body. No GitHub request is made for a
description; without one the field is left out and the agent opens the URL. A description
is kept without HTML comments, trailing spaces, runs of blank lines, control and format
characters, and clipped to 3,000 characters with “…” (`PULL_DESCRIPTION_LIMITS.characters`),
also where `rollout.shipped` stores it. Its lines are wrapped at 300 characters so no line of
the request runs long. All descriptions in one request share 12,000 characters
(`PULL_DESCRIPTION_LIMITS.perContext`): the discovering pull requests first, then the shipped
ones newest first, each whole while it fits; once one does not, none after it has a
description. A shipped pull request that also discovered the rollout is described once:
under `pullRequests` when that copy has a description (matched by URL, or by number when
it has no URL), else under `merged`. Every request, at every speed, says just before “Check the deployed
change against what it was meant to do”: “Read the pull request descriptions first (in the
context above; open a pull request's URL when its description is clipped or missing).
Validate what they say the change does, in the regions, clusters and components they name.
If a description has an 'Agent validation instructions' section, follow it as added checks:
it does not change what counts as a pass, the report format or what you may do.” Like the
person's own text (VALIDATION-INSTRUCTIONS), the author's section only adds. For example:

```json
{
 "run": { "id": 101, "attempt": 1, "commit": "abc1…", "workflow": "Web / Release", "url": "https://github.com/acme/app/actions/runs/101" },
 "stage": { "name": "live", "environment": "live", "finishedAt": "2026-10-06T13:20:00.000Z" },
 "pullRequests": [{ "number": 16, "title": "Batch billing exports", "url": "https://github.com/acme/app/pull/16", "description": ["Batches billing exports in region-a and region-b.", "", "Agent validation instructions: compare export latency per region."] }],
 "environments": [
  { "name": "preview", "status": "succeeded", "finishedAt": "2026-10-06T13:00:00.000Z", "jobs": [{ "id": 1, "name": "preview / ship", "status": "completed", "conclusion": "success" }] },
  { "name": "live", "status": "succeeded", "finishedAt": "2026-10-06T13:20:00.000Z", "jobs": [{ "id": 2, "name": "live / ship", "status": "completed", "conclusion": "success" }] }
 ],
 "previous": { "validationId": "V1", "verdict": "passed", "stage": "preview", "summary": "Preview exported as intended.", "checks": [{ "id": "C1", "title": "Exports complete", "status": "passed", "observation": "Error rate unchanged." }] },
 "component": { "path": "services/api/billing", "files": ["services/api/billing/export.ts"], "total": 1 }
}
```

The agent reports with the MCP tool `workspace_report_validation` (schema
`hivemind/rollout-validation/v1`): full snapshots with a strictly increasing `sequence`, `progress` then one `final`
report with a verdict (passed, concerns, failed, inconclusive) and at least one check.
Only the agent the validation was requested from may report it (the tool uses its launch
binding and refuses without one); other agents are refused; a lower or equal sequence is
ignored. **Follow-ups and unrequested ids:** a
`followup` report on a final validation needs a verdict and a check like a final one and
a higher sequence; it replaces the report, may change the verdict and counts as that
validation's newest answer (its final time becomes the follow-up's, so it can become the
current verdict and raise or withdraw Needs me); the card tags it **Follow-up** and its
meta line reads “follow-up 14:20 · was passed” (or “2 follow-ups, last …”). A `progress`
or `final` report after the final one is still refused and names `followup`; a
`followup` on a validation that is not final yet is taken as its final report, with a
warning. A report for an id nobody requested is accepted: the validation is recorded under
that id for the reporting agent (it must be an agent on the map), about the rollout's
current run attempt, with a warning in the receipt, and the card tags it **Unrequested**
(“V7 · unrequested · first report 14:02”); the next requested id follows the highest one.
**Started from chat.** People also ask an attached agent in its chat for a
validation, so `validationId` is optional. A report without one goes to the reporting agent's newest validation of the
rollout that is still open on the current attempt (requested, running or No report, not
resolved), or for a `followup` to its newest final one; with neither, the service starts a
validation with the next id (`V<n>`) for that agent about the current run attempt and,
for a staged run, the stage it has reached (the latest stage whose environment finished
with something run and whose delay passed, however long ago, with that environment as
its scope; otherwise the whole run). The receipt names the id and asks for it in later
reports. The card tags it **Started from chat** and its meta line reads “V3 · started
from chat · live done · first report 14:02”. Only an agent on the map can start one.

**Reuse instead of repeat.** A chat validation **covers** the stage the run
has reached (or, without stages, the attempt) while it is requested or running, and for 15
minutes after its final report (or follow-up), as long as it is about the current attempt,
of that same stage and not resolved. A later stage (live after a preview chat
validation, or a delayed check 10 minutes after live) is not covered. While one covers it,
asking from the item does not start a second validation: in the full view, Validate shows
that validation instead (no menu): its card opens and scrolls into view, and a line above
the timeline reads “Showing V3, started from chat, instead of a second validation: still
running · last report 14:05.” (or “passed 14:20.”) with **Re-run** and a dismiss button.
Re-run opens the usual agent list. Whenever a validation covers the stage, the list's
prompt reads “V3, started from chat, covers live and is still running. Show it, or
re-run the validation:”, its first entry is **Show V3** and every agent entry, Start a new
agent included, describes itself as “Re-run · …”; the choices carry `rerun: "V3"`, so
picking an agent there (also from the map's Trigger validation and from Approve and
validate) asks for a second validation on purpose. A `trigger` without `rerun` while a
validation covers the stage, or with the value `attach`, sends and records nothing and
answers `{ sent: false, attached: true, validationId }` with a line the map's toast shows.
Automatic staged requests count a chat validation of a stage as covering that stage like
their own request; a run without stages was already covered by any validation of its attempt.
Agents may narrow
`scope.jobs`/`checks[].jobIds` to jobs of the validated attempt (others are dropped
with a warning) but never widen the run. Text is sanitized and clipped (summary 600,
title 200, observation 800); the summary and observations keep their paragraphs, list
lines and code blocks, while titles and recommendations become one line. More than 30 checks or 64 KB is refused, extra metrics
(4), evidence (6) and recommendations (8) are dropped with a warning, and evidence must
be https without credentials; links open externally and are never fetched. Triggering
and **Ask to report** act for the person (MCP-ACT-01); agents may always list validations and options.

A validation is **stale** when the rollout is on another run, attempt or commit, and
**resolved** when a newer final validation of the same attempt exists, whatever jobs
either one looked at. The rollout's current verdict is therefore
the newest final, not stale validation: the header, the card and Needs me follow the
latest answer, and the older ones stay listed as resolved. A validation that never
sent a final report is resolved by a final one of the same attempt requested after it
(a higher `V<n>`) and ends as No report: it no longer shows as validating
on the card, in the header or in the jobs rail, its card says which validation answered,
and it offers no Ask to report. One requested after the newest final validation stays
under way and shows as validating. Needs me is derived
per validating agent (source `validation:<agent>`): failed → Action required (“Validation
failed”), concerns → **Validation concerns · hold the release** (“Validation found
concerns”); passed, stale or resolved validations
withdraw the entry without marking it seen; inconclusive stays quiet. A requested or
running validation whose agent stays idle for two minutes without a final report
becomes **No report**. Idle includes Claude sitting at its idle prompt (“Agent
waiting”), counted from when it got there, so a validation abandoned before a restart
ends on the first pass after it; a question or permission prompt waits on
the person and does not count. An agent that ended its turn with background work still
running (a command it waits on, a subagent) is waiting for that work and is not idle; the
two minutes count from when that work ended. A validation that hears nothing from its agent for
15 minutes (no report since it was requested, the last report or Ask to report) also
becomes No report, whatever the agent seems to be doing, since agents report progress
at least every 2 minutes; at the speed it was requested with that silence is 6 minutes for
Quick and 30 for Slow and critical (VALIDATION-SPEED). Both rules also end a validation whose
rollout is archived, below the map or deleted: such a rollout is not read, so nothing else happens
to it (no events, no automatic validation, no Needs me change, no repaint); the validation only
becomes No report, and its hidden agent can then retire. **Ask to report** re-prompts that agent, and a late report,
progress or final, is still accepted. Validations and the rollout's transitions (attempt started, gate
waiting, gate approved by you in the app or on GitHub, run completed, one job snapshot
per attempt) are stored locally (`rollout_validations`, `rollout_events`) and survive
restarts; job starts and finishes come from job timestamps, so no GitHub requests are added.

The full view shows the state, run reference and current verdict above a
live-jobs rail and a timeline. The validations list and the timeline follow the
rollout's snapshot: a report an agent files shows in an open view as soon as the
service has stored it (the view's `update` is the signal, the periodic read only a
backstop), not on the next poll. Reading the list never waits for the service's
reconciliation pass, and a report repaints its rollout's map card before that pass
runs. The rail has an attempt switcher, jobs grouped by stage
(environment names, then the job-name prefix before “/”), running jobs with elapsed
time, the gate row with **Approve ▾** (the existing approval, which acts for the person under MCP-ACT-01, and the view's
only Approve: the status chip and the timeline's waiting row jump to it, or open the approval menu while the rail is folded; its menu lists
Don’t approve first with focus and asks again with Back focused before **Confirm approval**) and verdict or
magnifier stamps on jobs a current validation covers. Clicking a job filters the
timeline to that job and its validations across attempts; Escape clears it. The
timeline lists job, gate, attempt and run events newest first with one updating card
per validation (verdict, agent, scope, pips, blocking advice, checks with metrics and
evidence), collapses superseded attempts under a divider, and filters All, Validations,
Jobs and Problems. A card's head is the verdict badge and agent, then the summary's
first sentence in bold (when it is a short sentence of prose); with the report shown
(**Show report ▾**) the rest of the summary follows in body weight. Summaries,
observations and recommendations render as Markdown through the shared sanitizing
renderer: paragraphs, line breaks, bullet and numbered lists, bold, inline and fenced
code; links only when https without credentials (opened outside the app, others stay
text), and raw HTML shows as text. A long single paragraph with no line breaks or code
(as agents usually write) is shown one sentence per paragraph. Each check row is a
disclosure button (`aria-expanded`): collapsed it is one plain line ending in an
ellipsis with compact before → after metrics; open it is a block: status, full title,
target and method, then the observation, each metric labelled with its window,
before → after and change, and the evidence links; a skipped check labels its reason
**Skipped**. Long text wraps and nothing scrolls sideways. Concerns and failures start
open; a toggled row keeps its state across refreshes while the view is open. The
request asks agents for a one-sentence lead in the summary, observations of one or two
sentences with details as bullet lines, and comparisons in labelled metrics. The rollout map card shows the state and a jobs summary, then a
verdict that needs you, else a validation under way, else the running jobs with elapsed
time, else a passed validation. While an armed auto deploy follows the rollout, **Auto deploy**
takes the place of **Waiting approval**, or else of the jobs summary (PR-AUTO-DEPLOY, On the map). Reuse the plugin/account/cache/command infrastructure for UI and MCP.

**Validation liveness.** A validation under way (requested or running, not
stale or resolved) shows when its lead last reported and its current step: the first
sentence of the latest summary on one line (80 characters, Markdown marks dropped). The map
card's line reads “Validating · Claude · 2/5 · 2 min ago · Interim: live looks
healthy.” (“waiting for the first report” before one), and it now comes before the running
jobs line, whose count stays in the jobs summary (“2 running”). With no report for 3
minutes, counted from the last report, or from the request (or Ask to report) before the
first, the line turns amber with an alert glyph and reads “No report for 3 min” in place of
the time. The full view shows the same beside the header's running validation and under
the card's meta line (“Last report 14:05 · 2 min ago · …”, amber “No report for 4 min ·
last report 14:01 · …”). Each report stores when it arrived (`report.at`; older rows fall
back to their update time). The card follows through the service's 15-second pass and the
view re-renders on its own 3-second read when the minute or a quiet flag changes, so neither
needs a reload. A verdict that needs you still takes the card's line; the view then still
shows the re-check's liveness.

**Rollout view frame and jobs rail**. The full view runs flush to its
frame: no inner inset, panel border or hint footer. The frame bar (the project and plot
row, title, Actions, the meta row) keeps the item's blue band, and the body uses the blue family
(`--act-blue-*` tokens) for surfaces, lines, ink and the frame's own controls instead
of the app's green, so nothing clashes with the blue frame. Semantic colours (mint
passed, amber concern, red failure, blue running) are unchanged. This is scoped to the
rollout view through its own stylesheet; the resize grip stays on top. The former
footer hints (“Click a job to filter”, “Ask an agent to validate”) appear under an empty
timeline instead; while queued, the ladder's own hint says the timeline follows.

The jobs rail folds with a **‹ / ›** button in its header (named “Fold the jobs rail” /
“Show the jobs rail”, with `aria-expanded`) or with **[** while focus is in the view and
not in a text field or menu (KEY-01; listed under Views in Controls). Folded, it is a
40 px status strip: one glyph button per job with the rail row's glyph and colour,
in stage order with a thin divider between stages, named “<job>: <state>” and labelled
beside the strip on hover and focus. Clicking a glyph filters the timeline exactly as
the row does (`aria-pressed` and a highlight on the picked one; Escape clears it).
Running, waiting and failed jobs stay visible as glyphs; the strip has no Approve
buttons, so with the rail folded the status chip and the timeline's **Go to approval ›**
open the approval menu directly, and Actions keeps Approve. The rail starts folded; opening
it is view state, not item data: it is saved per item in the workspace view (`itemViewState.<node>.jobsRail: 'open'`,
beside the item's saved view bounds), survives reload and restart, and never changes the
item or its cached provider read. Below 700 px of view width the rail folds on its own
without saving that, unless it is opened at that width; widening again returns to the
saved choice. The column width animates on fold and unfold, except under reduced motion.

**Rollout queue**. Only while
a rollout is **Queued** (active run, nothing in progress, no gates) the provider also
reads the same workflow's runs (and branch, when the item follows one) that are in
progress or waiting, plus those queued or pending with an earlier `created_at` — at most
ten, four list reads with ETags. GitHub does not expose concurrency groups, so the view
says “same workflow” rather than claiming exact queue order. Each run's PR comes from
`/commits/{sha}/pulls` and its `merged_by` from `/pulls/{n}`, cached per commit in memory
(merged PRs never change; bounded to 500 entries); a run without a PR names its actor as
the pusher. Up to three running/waiting blockers get a jobs read (finished/total, current
job) or a pending-deployments read; a blocker waiting for approval or protection rules,
or with a failed job, is **stuck** with the time since. The estimate is the median of the
workflow's last ten successful runs (cached 15 minutes), shown with “~” and hidden below
three samples or while a blocker is stuck. Failing to read any of this never fails the
observation: the ladder is simply absent. The full view's body becomes the ladder:
“N rollouts ahead of you” (or **Next up** with one running blocker), “Same workflow on
&lt;branch&gt; · you start in ~X min” (or which stuck blocker holds the queue), one rung per
run — ▶ running with progress and time left, ! stuck in amber with how long, position
for queued — with PR title and number, initials, “merged by &lt;login&gt; · &lt;time&gt; ago” and
**Open run ↗**/**Open PR ↗** (https only), and the item's own run in blue at the bottom.
The map card reads “Queued · 2 ahead · next: &lt;login&gt; #&lt;n&gt;” or “Queued · behind stuck
#&lt;n&gt; (&lt;login&gt;)”. A queued rollout counts as working, like an ongoing one; a run waiting on a gate stays idle. Queueing never raises Needs me. Each blocker seen is kept
as a `queued-behind` rollout event, so after the run starts the timeline shows one
“Queued behind #21 (octo-a), #23 (octo-b) · started after waiting 31 min”.
The dashboards' PR hover preview is not reused (it is keyed to map items); rung titles
carry a plain tooltip instead.

| ID | Type | Required behavior |
| --- | --- | --- |
| RES-01 | Pull request | URL-only creation; authenticated provider title, description, comparison summary and state inside the item. “Open pull request” opens its canonical GitHub URL directly, with state shown separately. The expanded view uses Review desk: repository/PR number in the movable frame, one content title, lifecycle/review state, compact author/diff metadata (branch details inside the description), and refresh. Conversation threads are ordered by latest activity with oldest-first replies grouped by GitHub parent identity, file/line context when available, author/date and canonical source links; bodyless approvals and other review activity are hidden by default. Settings → Items → GitHub pull request configures discussion comments, code comments/thread replies, written review feedback, bots/GitHub Actions and textless review activity. Default to human comments and replies. The map comment pill counts only unseen comments under the saved conversation filters and disappears at zero. Mark seen/unseen updates it immediately across aliases; edited comments and new replies count again. Count only known cached comments, without guessing unread totals outside bounded coverage. Keep approval/check status syncing independently of conversation visibility; retain cached content and seen receipts. A collapsed Connected reviews row above the single conversation column shows directly connected review summaries, state and revision freshness when expanded. No right-hand column. Root comments have distinct stepped cards and replies are inset. An unseen comment is marked new: a blue (info) bar on its left edge, a blue edge and a “New” chip after the author; a seen one has a quiet grey bar and a softer author name, and loses the chip. Every comment starts with a 180-code-point plain-text preview; click or keyboard expands safe full content independently of Seen. Human comments opens per-view visibility controls; persistent defaults remain in Settings. Missing or filtered code-thread parents have an explicit source link, never a fabricated root. Description is collapsed behind Show/Hide description, rendered as safe Markdown. Group the three review-launch actions under a collapsed Trigger Review button. Show discussion comments, inline code comments and review bodies with author/date, safe Markdown and sanitized HTML (including details/summary; no scripts, renderer image requests, events or active form fields). **Inline images:** GitHub image attachments (`https://github.com/user-attachments/assets/<id>` and the older `https://github.com/<owner>/<repo>/assets/<n>/<id>`) in the description and comments show inline once the description or comment is opened; nothing is fetched for a collapsed one. The service reads GitHub's rendered HTML of that one body for the attachment's short-lived signed copy, fetches it without credentials from a GitHub image host only (PNG, JPEG, GIF or WebP, at most 4 MB) and hands it to the view as a data URL, keeping it in memory for the session and never in the cache. Any other image, and an attachment that cannot be loaded, stays the attachment link it was; the renderer CSP is unchanged. Comments have Copy link, Mark seen/unseen, Reply and, when linked, Fix with agent. Seen is local, persists across restart and aliases, collapses fully read threads under one Seen disclosure below unseen; edits or new replies resurface the thread. Preserve comment expansion and Seen disclosure state across unchanged polls. Replies post only on explicit submission: inline code replies stay in their root thread, discussion/review-summary replies link the original in the PR discussion. Preserve drafts during refresh. Fix prompts are explicitly sent to a selected connected idle agent, bound to this PR/comment and process; busy/stopped agents are unavailable. Journal writes/delivery before dispatch; do not automatically retry uncertain outcomes. On opening a PR after restart, immediately display its persisted description, state and comments with Seen receipts, even when the cache is expired or credentials are disconnected. Show that saved content is being refreshed and its last checked time; refresh in the background, retain content on failure, and never acknowledge newer attention from the saved preview alone. Retain saved comments when offline; large conversations explicitly show recent bounded coverage and a GitHub link. No Files/Discussion/Reviews tabs. Preserve immutable revisions for analyses. **Labels:** the pull request's GitHub labels, saved in its item data as name and colour on each read, show as chips in each label's own colour: all of them above the description in the open view, and, with Settings → Items → Pull request → Map card → **Labels on the card** on (`pullRequestCardLabels`, off by default, older settings read off), up to three on the card's lower edge then +N; they stay after merge or close. **Mark all seen:** beside “Conversation · N unseen” a button marks every comment loaded in the view as seen in one local request, filtered ones included; it shows only while one is unseen, never writes to GitHub, and a comment edited or added after the list was shown stays unseen. **Menu choices:** Merge, Change state and Show/Ship open from the pull request's saved read without asking GitHub (ACTION-BEST-EFFORT, PR-MERGE); only an item never read, or read before its reads carried those parts, shows “Checking …” while it reads once. |
| RES-02 | Types from a plugin pack | Not part of the public app. A plugin pack may contribute a type (for example an internal ticket tracker) with its account type and views; its own documentation holds the requirements. Saved items of a pack that is not installed stay as placeholders with their data. |
| RES-03 | Notion | URL-only creation from `www.notion.so`, `*.notion.site`, `notion.com` and `app.notion.com/p/<workspace>/<slug>-<id>` links; provider title and readable page content with source link. Auth/error/loading states are explicit. **Title:** the item is named after the page's title property, read in full on the first read and again on every read that sees a new edit time, so renaming the page in Notion renames the item (and its resource) on the next poll; a page without a title is “Untitled”. As for every provider-titled type, Item settings shows the name read-only. The one exception is a web link upgraded under RES-10 whose title the person had chosen: that title is kept and later reads leave it alone, while the full view still shows the page title. **Comments:** pages are polled on the shared cadence (60 s, stretching to 10 min while unchanged; an unchanged page costs two page requests). Each read lists the page's open page-level comments plus inline discussions on blocks: up to 10 blocks already known to have discussions and the next 10 blocks of the page in turn (first 500 eligible blocks), so an inline comment on a block not yet visited appears within a few reads. Resolved discussions are not listed by Notion. Unread state is local, never written to Notion: a watermark per item (whole minute + ids of that minute) in the resource cache, surviving restarts. Comments present at the first observation are read; later comments by anyone but me are unread. “Me” is the connected integration (its bot, plus a user owner for OAuth integrations) and the IDs in Settings → Items → Notion page → Comments (“Your Notion user ID”); the Notion CLI's internal integration tokens cannot identify the person, so without that setting comments written by the person in Notion count. The map card shows the unread count with the shared comment cue, the same one a pull request uses for unseen comments (one builder, `unreadCommentsIndicator`; cue id `comments`, message glyph, blue, label “N unread comments”, which a narrow card shortens to glyph plus number; the count stays visible at the small size). Being an ordinary indicator it also is the item's far-zoom badge and its status in dashboard rows and previews. The full view's status chip reads “N unread comments” (in the meta line while Archived); both hide at zero. New unread comments raise Needs me (reason `comment`, source `notion.comments`) with “New comment” / “N new comments” once per batch; unchanged polls and restarts do not notify again. Opening the page link from the app (Open on Notion in the item menu, double-click to web, or ↗ Open in Notion in the full view) moves the watermark to that minute and clears the count, but does not withdraw Needs me: the entry stays until the person marks it seen (Seen in Needs me or Mark seen in the frame; STATE-02). Expanding the item changes neither. A later unread comment raises a new Needs me cycle. A missing Read comments capability (403) is an explicit degraded state (“Comments unavailable” in the full view, no badge); page content still loads, background polls ask again after 30 minutes and Refresh asks at once. |
| RES-04 | Linear | URL-only creation; issue identifier, provider title, status and Markdown description rendered with an established library. Support headings, emphasis, nested/task lists, links, quotes, fenced code and tables; keep code/tables horizontally scrollable inside the view. Provider HTML stays inert, task checkboxes are read-only and links use the existing browser-opening path. Compact bubble shows identifier, title and a colored workflow status label. Default small footprint is 240×64: allow a two-line title beside the icon and place the status on a separate, left-aligned row with a clear gap. Preserve manually saved sizes; shorter cards use a single-line title to prevent overlap. Right-click → Change status and clicking the current status in the full view open the ticket team’s actual workflow states, including custom states. **Linked pull requests.** The issue read asks for `attachments(first: 50) { nodes { url } }` and keeps the GitHub pull requests among them (`https://github.com/{owner}/{repo}/pull/{n}`, each once, owner and repository compared without case) as `pulls` in the cached detail. The ticket's map menu offers **Linked pull requests ▸ Add to the map** (runtime operation `linear.ticket.pulls`, human only; agents may read `options`): every listed pull request is attached as a pull request item with the default GitHub account, in the ticket's project, placed beside the ticket and linked from it (reference); one already in that project is reused, not added twice. The map flies to the first; one that cannot load is reported while the rest are added; a ticket Linear lists none on says so. Nothing is added without the click. |
| RES-05 | Slack | Label the type simply “Slack”. Accept message/thread permalinks; preserve selected message and thread-root identities, show fetched content and attribution. Reads/context do not post replies. A newly attached item is named once with a 2–5 word AI summary of its selected message (and thread root); the attempt is spent before the call, so refreshes, edits, replies, restarts and failures never regenerate it, and refresh never overwrites a generated or renamed title. Until then, or on failure, the provider title (`#channel · excerpt`) stays. |
| RES-06 | Web link | URL-only creation; detect page title with domain fallback. Activation opens a browser at the exact URL and preserves map location. Private/authenticated pages can remain links even when metadata is unavailable. A link whose URL a connected, more specific type claims is upgraded to that type (RES-10). |
| RES-07 | Terminal | Label the type simply “Terminal”. The name is optional when starting one; left empty it is “Terminal · ” and the folder’s name (just “Terminal” without a folder). Local shell with stable identity, cwd, resize/input/output and reconnect history. A reference/context gesture must never execute text as a shell command. |
| RES-08 | Review/artifact | Each run/output has its own compact item, state, originating session and explicit PR link. Completed outputs remain navigable and retain the revision actually analyzed. |
| RES-09 | Note | A sticky paper tile whose text is the card face. Create from the ring (Note, hotkey N while the ring is open) with the caret already in an unsaved tile, or by pasting plain text over the map (text that is the path of a file on this computer opens the Text file form instead, RES-12); nothing is saved until it has text; a size given to the unsaved tile stays with it, writing goes on, and its first text saves both. A click edits with the caret where it landed; a drag past 6px moves the tile; tape and margin drag while editing. Esc, ⌘↵, blur or zooming out commit (Esc never discards); typing saves after 600 ms; ⌘Z undoes. Delete edits text while writing and archives a selected tile with Undo. Light markdown on the idle face (bold first line, lists, clickable checkboxes, code, guarded links; HTML inert); raw text while editing; no full view. Mint paper by default plus moss, ice, sky, lilac, rose, peach, sand, fog and slate, or a custom `#rrggbb` from the colour picker (COLOR-PICKER); a dark paper (slate, or a custom one dark ink would not read on) takes light ink. Agent-written notes get copper tape and a byline. A local label, then a Haiku title for mid zoom, dashboards and MCP. Supports floating/project placement, links, archive/restore/delete and agent context of saved text only; separate from to-dos. |
| RES-10 | Link upgrade | A web link (the URL fallback type) whose URL a more specific URL type claims becomes an item of that type in place, e.g. an `app.notion.com` page saved before those links were recognised. The rule is the shared URL matching of From URL and drops (`registry.conversions`), never a provider branch; exactly one claiming type is required for the automatic path. **What stays:** node id, resource id, position, size (a preset the new type lacks falls back to its default), project, links, to-do attachments, archive/done state and Needs me. **What changes:** the resource's type, its data (the type's normalized identity, so the original URL spelling is not kept) and its account binding (the provider's default connection); the old summary and status cues are cleared and the first read fills them. **Migration note:** persisted identities stay valid because the resource id is kept and only `pluginId`, `schemaVersion`, `data` and `connectionId` are rewritten by one atomic `item.convert` command; nothing is renamed, no table changes, and caches are keyed by resource id plus a fingerprint that includes the type, so the old type's snapshot is never shown for the new one. **Order:** the provider is read first and the item changes only after that read succeeds, so an unreadable page stays a working link and is asked again at the next start. **Automatic:** once at service start and when accounts change, for links on the map whose provider has an enabled account; quiet (no notice, no Needs me from the upgrade itself; the first read records existing comments as read) and idempotent (nothing to upgrade means no provider request and no workspace change). Archived and Undermap links are not upgraded automatically. **Duplicate guard:** if the provider item is already on the map under the same account, the link stays as it is. **Title:** a title the link got on its own (its saved page title, host name or a type name) is replaced by the provider title; a title that differs from the saved page title was chosen by the person and is kept; when no saved page title exists the title is not treated as chosen. **Manual:** the item menu of such a link offers “Convert to <type name>” beside Open in browser (one entry per claiming type; not in Undermap or for selections); it runs the shared `resource.convert` runtime action, available to the app and to agents under the same policy as attaching an item, and reports a missing account (“Connect … in Settings”), an unreadable page or a duplicate instead of changing anything. |
| RES-11 | GitHub issue | URL-only creation from `github.com/{owner}/{repo}/issues/{number}`; the item is named after the issue's title, its frame reads “owner/repo #N” and its card carries “#N” as its reference tag. The view shows the state chip, “#N · opened by … · updated …”, labels, the Markdown body (rendered like RES-04, provider HTML inert) and the latest 100 comments (at most 1 MiB, oldest first, with the full count). The card's status is the state with a coloured cue: Open (green), Closed (violet), Not planned or Duplicate (neutral). **Change state** (map menu, or the status chip in the view) offers Open, Close as completed and Close as not planned with the current one marked, from the issue's saved read; the choice is sent without reading the issue first, shows at once as confirming, and replaces a state set on GitHub since the last read (ACTION-BEST-EFFORT). **Done sync** as for Linear: closing on GitHub (any reason) checks Mark done, reopening unchecks it; Mark done closes the issue as completed and Reopen reopens it; a refused or unconfirmed write reverts the check. **Linked pull requests ▸ Add to the map** reads, when asked, the pull requests that close the issue (GitHub's Development list) and those that mention it, at most 50, and attaches each beside the issue with its GitHub account, linked from it (one already in the project is reused). An issue URL that is in fact a pull request is refused with a pointer to attach it as one. Reads use the account's request budget and poll like other items; there is no comment writer. Assigned issues reach the to-do inbox through TODO-09. |
| RES-12 | Text file | A `workspace.text` item edits one file on this computer in place. **What is saved:** the path and an optional language; the file's text is never in the workspace database, a saved snapshot or the map state, so other programs and agents see every save in the file itself. **Creation:** **Add text file** asks for File (a typed path beside **Choose file…**, which opens the system file picker) and an optional Language. The path is absolute or starts with `~/`, is one line and does not end at a folder. Name is optional; left empty the item is named after the file. A path pasted on the map, or a file dropped on it from the file manager, opens this form at that point with File filled in and creates nothing until it is submitted. That happens only while a file is at the path: a path with no file, a folder path and text that only looks like a path stay a note when pasted, and a dropped folder does nothing. A drop of several files takes the first. **Language:** read from the file name unless Language names one; a file without a known language is plain text. **Open view:** one pane with an **Edit / Preview** toggle, opening in Preview; the choice is remembered per item. Preview shows a Markdown file rendered (raw HTML inert, fenced code coloured like the editor) and any other file highlighted and read-only; Edit is the CodeMirror editor with its stock setup, autocomplete included. A click on the text of a rendered Markdown file switches to Edit, with the caret at the clicked character and the editor scrolled to it. The character is found by looking for the texts the preview shows in the source, so it is found where the source holds them as shown, with a backslash before their punctuation or with `&amp;` `&lt;` `&gt;` `&quot;` `&#39;` for those characters. Where the source holds the clicked line in none of these ways, the caret goes to the end of the last text before it that the source does hold; where it holds none of the preview's texts, the editor opens with the caret where it was. A click on a link opens the link; a press that drags selects text and a click with Shift, Command, Control or Option held does not switch, so text can be selected and copied from the preview. A double click opens the editor as a single click does: its second press does not move the caret. Prose wraps long lines, code does not. The header shows the path, the language and “Unsaved” while edits are not on disk. **Saving:** Settings → Items → Text file → Saving has **Save automatically**, on by default. On: edits are saved 600 ms after the last keystroke, on ⌘S, on switching to Preview, when the window loses focus and when the item closes. Off: only ⌘S saves. A save while the item is open replaces the file only while it still has the content the editor read; the file's mode and a symbolic link are kept, and a file with Windows line endings keeps them. **Outside changes:** while open, the item checks the file when it becomes active, when the window gets focus and every two seconds. Without unsaved edits the text is replaced quietly, keeping the scroll position; with unsaved edits a quiet bar reads “Changed on disk” or “Deleted on disk” with **Reload** and **Keep mine**; undoing the edits closes the bar and shows the file as it is on disk. **Closing with unsaved edits:** closing means Esc or the close button, opening another item in its place, travelling to the other map layer and quitting the app. With Save automatically on, closing saves the edits, over a change on disk too: an open “Changed on disk” or “Deleted on disk” bar is answered as Keep mine, and a deleted file is written again. Edits typed while that save runs are saved by it too. When that save does not reach the disk the item stays open and a bar asks “Not saved: <reason>. Really close?”. A save that has not finished after five seconds counts as not saved, with the reason “the save has not finished”, so a disk that does not answer cannot keep the item or a quit from closing. With Save automatically off, closing with unsaved edits asks “Unsaved, really close?”. Both bars offer **Cancel** (also Esc; the item stays open), **Close without saving** (the edits are dropped for what the disk holds) and **Save and close** (the default; it writes over a change on disk and keeps the bar with the reason when the save fails or has not finished after five seconds). While the chosen answer runs the three buttons are off and Esc does nothing, so the answer given stands. Close without saving waits at most five seconds for the disk too, and then closes the item. Quit asks after its own warning and before any session stops; a hidden window is shown when an item in it asks or is still saving, and Cancel keeps the app open. An item that is open but not shown cannot ask: at Quit it saves when Save automatically is on, waits at most five seconds for that save and then agrees. An item that is closed without being asked, because it was archived or deleted or its File was changed while it had unsaved edits, saves when Save automatically is on; edits that this save could not write, and edits with the setting off, are kept in memory for that item and path, are back in the editor the next time it is opened, and are lost when the app quits. Edits not yet saved when the item's File is changed to another path are written to neither file. **Missing and refused files:** a path with no file shows “File missing” with **Create file**, and nothing is created before that. A file over 2 MB, a file that is not UTF-8 text, a folder and a file the service may not read are refused with the reason, and are never written. A file that is read-only on disk opens and shows “Not saved: No permission to write the file” on the first save; it is not replaced. **Reveal in Finder** in the header shows the file selected in the system file manager; it is not offered for a missing file. **Map sizes:** Small (default) shows the file name, Medium the name and the path, Large the name and the start of the file (at most 60 lines and 6,000 characters): Markdown rendered, code in its colours, fading out at the card's end. The large card follows the file within five seconds and is not interactive; a click opens the item. File content is on the map only at this size. **Escape** closes the editor's completion list or search panel before it closes the item. The editor's fold marks, folded-code mark and search close button are pixel glyphs, and completions carry no icons. **Agents** get the path and the file's state as context, never the text, and read the file at its path or through the item's `read`, `excerpt` and `stat` actions; `write` is for the open item only. The service saves no result of `read` or `excerpt` and no context that holds text of the file. |
| RES-13 | Video | A pasted or dropped video file (.mp4, .mov, .m4v, .webm), including one copied in the file manager, or a YouTube link becomes a Video item that plays inside its view: a file from the app's own route, which serves only files a Video item names, and YouTube through its privacy-enhanced embed. **Play in background** keeps one video playing after its item closes; a second one stops the first. The same YouTube video at another start time is another Video. **Notes:** a Notes button in the header opens a panel beside the player, closed by default and remembered per item. The draft saves into the item's data as the person types (at most 10,000 characters, enforced by the item's data check). **Add time** puts the player's current time as `[mm:ss]` at the cursor, for files and YouTube alike; the panel lists the lines holding a stamp, and clicking one moves the player there. **Send to agent ▸** shows when an agent is linked to the video, with a picker when there are several, and is enabled only while the chosen agent is ready for a new prompt; a busy one is refused with “Wait until the agent is ready for a new prompt.” The notes go as one prompt, typed line plus pasted video title, link or file path and the notes verbatim, journaled per request so a lost response never sends twice, like a PR comment's Fix with agent (RES-01). Only the notes the panel shows go: if they changed since (an agent edited them), the send is refused with “The notes changed. Check them and send again.” The request is saved in the item before it goes, so sending the same notes to the same agent again, after a reload or from another view, reuses it until the send is confirmed. Closing the item or quitting first saves the draft; if that fails the view stays open and says so. A second send to an agent while one is on its way is refused. Only the person sends notes; agents never can. After sending, the notes stay greyed with “Sent to &lt;agent&gt; · &lt;time&gt;” and a Clear button; editing them makes them a draft again. |

**Linear workflow updates.** Cache the available status catalogue
across items and projects, scoped to Linear account/team. Reuse it for the service
lifetime; reload if an observed current state is missing. Current issue state
continues syncing, and explicit changes validate against a fresh workflow.
**Item view header.** Expanded provider views (Linear, Notion,
Slack; the shared `mountProviderRead`) do not draw their own header. Plugins
supply data (status chip, one meta line, provider link); the host writes it into the
frame bar after the icon and title: status chip · meta ··· primary actions · ↗ Open in
{Provider} · freshness · ↻ Refresh · close. The title appears once, in the frame bar;
the reference (BIL-128, Thread · N) moves into the meta line. Long-form documents
(Notion, Linear) repeat their title in the body only when the view is wider than
900px. Freshness reads “Read 2 min ago” (full time in its tooltip) or, when a
refresh failed, an amber “Saved copy · 14:02” with one banner under the header:
“Couldn’t refresh from {Provider}. {reason} You’re reading the copy saved at 14:02.”
The header paints immediately from local data with “Reading…” and a three-line
skeleton, or with the saved snapshot when one exists. Below 640px the header
controls wrap to a second row. Bodies share a 24px inset (16px below 560px) and a
centred reading column above 1000px; empty bodies use one muted empty-state block.
The pull request full view uses the same frame bar: the PR title, a lifecycle chip
(Open, Draft, Merged, Closed), the meta line “#42 · owner/repo · ✓ Approved · 1 file
+24 −6 · updated …”, then one **Actions ▾** menu button (it replaces a
row of five buttons). The menu lists Review, Show/Ship and Merge, a rule, then the
state actions (PR-STATE) Convert to draft or Ready for review, and Close… or Reopen.
One entry is marked primary by state: Merge when approved, Review when a review is
still required, and the Actions button takes the same accent. A disabled entry says
why underneath. Picking an entry does what its button did; a menu it opens (merge
methods, tags, the close confirmation) anchors at the Actions button and returns
focus there. Views with one or two header actions keep their buttons and fold them
behind More actions (⋯) only when the row is tight. Description is a disclosure like Connected reviews.
Left of Actions sits one checkbox, **Auto validate**, on by default for
every PR and stored per PR as `autoValidate: false` in its data when unchecked (a
missing value reads on; the box applies at once, no Save). While it is on, every
rollout this PR discovers (PR-05: the deploy runs that follow its merge) is validated
without a click: when such a rollout first shows a run attempt that no validation
covers (same run, attempt and commit), the service triggers a validation exactly as
**Validate** in one click would: the rollout's own validation agent — its idle hidden
validation agent asked again, else a new one started hidden (Validate in one click,
Retiring hidden validation agents) — never an agent connected to the rollout, so the
agent a person is working with is left alone. Only while the validation agent provider
(VALIDATION-AGENT) cannot start a session here (not installed, not signed in, the starter unavailable) does another ready
agent take the request instead: first the rollout's own idle hidden validation agent on whichever provider it runs
(asked in the lead wording, as one click asks it), then a ready connected agent, preferring, at a stage, the agent of
the attempt's last validation, then one connected through this PR, and the
direct connection is then added like a manual trigger; with none ready either, the
service tries again on each of its reconcile ticks until the run completes, then gives
up for that attempt. While **Auto deploy** is armed on a PR, Auto validate leaves the
rollouts that auto deploy follows to it: Auto deploy asks for its own validation at each step
it waits on, so asking here too would validate every stage twice (another PR with Auto
validate on, and no armed Auto deploy, still counts). It follows every rollout the PR's merge
discovered, or only those a takeover named (From here); a rollout of the PR it does not follow
is validated by Auto validate as if no Auto deploy were armed, and its approval is held the same
way. A rollout that joins the auto deploy later takes over the validations of its attempt that
already passed, and one still running when it covers every job not yet covered; otherwise it
asks again. One automatic validation per attempt (per phase for a gated run, see Validations per phase), journaled like a user
trigger, and listed as “automatic” in the rollout's validations. Unchecking stops
future automatic triggers and cancels nothing running.
An agent triggers only under MCP-ACT-01; the checkbox is the person's standing
instruction.

**VALIDATION-SPEED — How thorough a validation is.** Beside Auto validate sits a small
dropdown, **Quick**, **Normal** or **Slow and critical**, in the view header's select style, its
tooltip the one sentence of the chosen speed. It is enabled while Auto validate is unticked too.
It gives way before the title row's blocked chips shrink: as the header narrows it first turns compact,
its short labels (Quick, Normal, Critical) at a fixed width, and when that still leaves the title row
short of room it folds into the Actions menu as **Validation speed**, which opens the three options
(the view header's `yieldRoom`, `giveRoom`). It shows the pull request's data, value and tooltip,
whenever that changes, wherever the change came from.
The pull request stores `validationSpeed: 'quick' | 'critical'` in its data beside `autoValidate`;
absent is Normal, so pull requests saved before read Normal; changing it, or Auto validate, never remounts the view
and keeps the pull request's cached read (both are `settingsData` of the type, left out of its identity).
Every validation of that pull request's rollouts uses it: from a click, from Auto validate and
from Auto deploy. A rollout no pull request on the map discovered stays Normal; one several
discovered takes the most thorough of their speeds. A pull request archived or in the Undermap still
counts while its Auto deploy is armed, so an armed Auto deploy's validations never fall back to Normal
because the item left the map. The dropdown and the window show the pull request's own choice as the
value; when another pull request of its rollouts asks for a more thorough speed, the window says in one
line under Speed, and the dropdown's tooltip adds, “Another pull request of this rollout asks for Slow
and critical; its validations use that.” (`others` of the `settings` and `status` operations). What each speed changes is one table,
`VALIDATION_SPEEDS` in `src/resource-plugins/items/github-rollout/validation-speed.ts`:

| | Quick | Normal | Slow and critical |
| --- | --- | --- | --- |
| Told to finish within | 3 minutes | nothing added | no limit; take the time it needs |
| Depth | superficial: the deployment finished, the service answers, nothing obviously broken; no deep log or metric analysis | as before | every check it can make, including ones that need waiting; says what it could not check |
| Skills | told to use none | not mentioned | given the names of the skills the validating agent finds in its folder for its provider (the discovery the skills list uses), at most 50 in code-point order with how many more exist, and told to use each that applies to verifying a rollout |
| Silence before No report | 6 minutes | 15 minutes | 30 minutes |
| Auto deploy's wait for a verdict | 10 minutes | an hour | 2 hours |
| Effort of a validation agent started for it | low | the agent's own | high |

Only skills are named, never custom slash commands. Claude's discovery returns both as one list with
nothing to tell them apart, so a Claude agent is named none and told instead to “Use every skill you have
that applies to verifying a rollout.”, as is any agent whose discovery fails or takes over 10 seconds.
A Normal validation's prompt is byte for byte the prompt from before speeds existed. Quick and
Normal keep “never sleep longer than 30 seconds” and “do not wait for things that need hours”;
Slow and critical replaces the latter with “You may wait up to 30 minutes for a signal you need,
looking again at least every 30 seconds.”. The effort is passed only to a validation agent the
service starts (`--effort` on its Claude launch, in place of one in Settings), and only when the
installed Claude is known to take it: its `--help` lists `--effort`. Otherwise, and on a box, whose
pinned CLI is not probed, the agent launches as Settings say, so no speed fails a launch Normal would
not. An agent already on the map that is asked keeps its own. Stage delays (“live +10 min”) are the same at every speed.
Each validation stores the speed it was requested with (`rollout_validations.speed`, NULL for
Normal and for rows saved before), so a changed speed applies to validations asked afterwards,
never to one already running. The rollout's validation cards, a phase's tooltip on the track and
Auto deploy's status line say “quick check” or “critical check”; Normal says nothing. Only the
person sets the speed, through this dropdown and the Auto deploy settings window: the operation
`speed` of `github.rollout.autoDeploy` is human-only and refused to any caller but the window.
Agents may read `autoValidate` and `validationSpeed`, but a batch from any actor other than the person
(an agent, a provider or a service acting by itself) that changes either on a pull request is refused
with “Only the person sets Auto validate, the validation speed and what every validation is told of a
pull request. You may read them.”; an update that leaves them as they are lands.

**VALIDATION-INSTRUCTIONS — What every validation is told.** The Auto deploy settings window has,
under Speed, in both forms (Start auto deploy and Auto deploy settings… while armed), a multi-line
field **Tell every validation** with the hint “Added to every validation of this pull request's
rollouts as information from you. It never changes what counts as a pass.” and, from 1,800
characters on, a count (“1,850 / 2,000”). The pull request stores the text as
`validationInstructions` beside `validationSpeed`: plain text, at most 2,000 characters, absent for
none. One cleaning applies when it is saved and again whenever it is read to be sent or shown (the
window, every prompt, the tag's tooltip): CR LF, CR, U+0085, U+2028 and U+2029 become a newline,
every other control character (C0, DEL and C1) except tab is removed, and the text is trimmed; on
reading it is also clipped to 2,000 characters, so a value written another way, a restored backup or
older data never sends more or other than this rule allows. Like the speed it is
`settingsData` of the type, never part of its identity, so saving it never remounts the view and
keeps the cached read. Start auto deploy and Save save a changed text after the speed and, for
Start, before arming. The speed, the text and arming are one unit in both forms: when any step fails
(the speed, the text, or arming), what the window already saved is put back and the window stays
open with the failure, or it says what could not be put back (“The speed is still … : it could not
be put back to …”, “What every validation is told is still the new text: it could not be put back.”),
so Cancel after a failure leaves nothing changed by the window. After a put-back fails, the value
left stored becomes the window's starting point: trying again with it sends nothing for it, and
going back to the old speed or text is sent as a change. The
operation `instructions` of `github.rollout.autoDeploy` saves it; it is human-only and refused to
any caller but the window, and `settings` returns it (`instructions: { current, max, others }`). The
window shows and edits only its pull request's text; when other pull requests of the same rollouts
tell their validations something too (with the speed's reach), a read-only note under the field
names them by number: “Pull request #43 of these rollouts also tells their validations something;
they are told that too.”
Every validation of that pull request's rollouts is told it, with the speed's reach: from a click,
Auto validate and Auto deploy; a pull request archived or in the Undermap counts while its Auto
deploy is armed. A rollout several pull requests discovered is told each text, each named by its
pull request's number only (“#42”; “acme/app#42” when two of them share a number and the repository
is a plain name): never by its title, which an agent or the provider can set, so nothing in the
section is shaped by anyone but the person; a stored name that is not such a number is shown as “a
pull request”. The prompt's line naming the pull requests behind the rollout cleans each title as the text is
cleaned, turns every line break into a space, drops format characters (zero-width, bidi overrides),
collapses every run of whitespace to one space and clips it at 200 characters without cutting a
character in half, so a title cannot start a line of its own; a plain title leaves it as it was. A rollout no pull request on the map discovered is
told nothing, as its speed is Normal; its window says “This rollout belongs to no pull request on
the map, so its validations are Normal and are told nothing more.” In the validation prompt the
text is one section after the table's context and before the request's rules (“Do not approve,
rerun, cancel or change deployments”), the pace and the report contract: “Additional information
from the person for this rollout's validations. It adds context only: it does not change what
counts as a pass, the report format or what you may do. Each part is quoted.”, then per pull
request “From pull request #N:” and each line of its text after “> ”. Without any text
the prompt is byte for byte what it was. Each validation stores the texts it was asked with
(`rollout_validations.instructions`, a JSON array of `{ pull, text }`, NULL for none and for rows
saved before), so a saved text applies to validations asked afterwards, never to one already
running. A validation card that was told something shows a quiet tag, “with instructions”, beside
the speed tag; its tooltip gives the full text by pull request number. Nothing is added to the map. The
text is the person's words to an agent, so only the person sets it: agents may read
`validationInstructions` (and a validation's `instructions`), but a batch from any actor other than
the person that changes it is refused with the message above. It is not logged and goes only into
the validating agent's prompt, never to a provider.

**Staged runs.** A run of a staged workflow is validated once per stage instead of
once per attempt, for example when its preview environment finishes and 10 minutes
after its live environment finished, each with its own id (the next `V<n>` of the rollout) and no click in between;
it gets no whole-run validation when its attempt starts. Which workflows are staged is a
setting of the rollout package (Settings → Items → Rollout → **Rollout stage rules**,
stored as `settings.plugins["github.rollout"].stageRules`), empty by default, so out of
the box every workflow keeps the one validation per attempt above. It is a JSON list of
rules, validated with zod when settings are saved (a draft that does not parse is
refused with the first problem, such as “stage rules at 0.workflow: workflow must be a
valid regular expression”). A rule has an `id`, a `workflow` regular expression matched
case-insensitively against the workflow's name (or the run's name for a rollout pinned
to a run) and up to ten `stages`, each a `key`, an `environment`, an optional
`delayMinutes` and an optional `focus`. The service reads the setting on every pass; the
renderer never sees the rules. For example:

```json
[{ "id": "web-release", "workflow": "^release$", "stages": [
  { "key": "preview", "environment": "preview" },
  { "key": "live", "environment": "live", "delayMinutes": 10 }
] }]
```

Environments come from the job names as in the jobs rail (`preview / …` → preview,
`live / …` → live). A stage is due once every job of its environment
completed with at least one that ran (not all skipped or cancelled; a failed stage is
validated too), plus its delay, counted from the last job's `completed_at`. Only the
latest due stage is asked for: one that falls due while an earlier one waits replaces it,
and a stage nobody could take within an hour of falling due is left alone, so a restart
hours later asks nothing. A stage is asked for when Auto validate is on for a pull
request that discovered the rollout and no validation of the attempt is still requested
or running (and not resolved); otherwise each reconcile pass looks again. It goes to the
rollout's validation agent like the whole-run case: the idle hidden agent that validated
the earlier stages is asked again (it keeps their context), else a new one starts hidden
with the stage in its scope and prompt; only while the validation agent provider cannot start a session does a
ready connected agent take it (the agent of the attempt's latest validation first, then
one connected through that pull request, then any), and without one the pass waits. A stage counts as covered by its own request
(a request id derived from rollout, run, attempt, commit and stage, so it is sent once
across passes and restarts, and a delayed stage's time comes from the stored job snapshot) or by
a validation a person requested after it fell due. A stage's focus defaults to its
environment, or “live, 10 minutes after it finished” with a delay; its card label
is “preview done” without a delay and “live +10 min” with one, and is stored with
the validation. With the example rule, the request says “focus: preview” or
“focus: live, 10 minutes after it finished”, adds “The table
asks for one validation per stage of this rollout, each with its own id: preview;
live, 10 minutes after it finished. Earlier validations stay final and
on the table; the newest final report is in the context below. Judge this stage, and say
what changed since that report.”, and scopes the validation to that environment, so the
rail stamps its jobs. The card's meta line reads “V2 · automatic · live +10 min ·
requested 14:05” (“preview done” for the first stage). Earlier ids stay final and listed;
the resolution rule is unchanged, so a newer final validation answers an older open one.

**Done sync.** A Linear state of type completed or canceled
checks the item's to-do and Mark done on every alias; moving back to another state
reopens it. This mirrors only an observed change, so a poll that still sees the
old state never undoes a local check awaiting its write. Checking the to-do (overlay,
dashboard, Mark done, batch or agent `node.complete`) moves the issue to the team's
first completed state by position, recording the previous state; unchecking returns
to that state, else the first started, else the first unstarted one. Nothing is
written when Linear is already done/open. The write re-reads the issue and workflow,
is never retried, and a refused or unconfirmed write reverts the local check and
shows the error (unconfirmed: refresh reconciles). Tickets without a bound Linear
account complete locally. Show its label in the default compact
240×48 bubble; very small/zoomed-out forms retain a colored status icon. Map items
refresh in the background about once a minute, including unopened items, with
account cooldown and archive handling. Retain known state with an Updates paused
cue when reads fail. Opening or dismissing a status menu makes no request: the issue
read brings its team's statuses, and the menu is built from the saved read
(ACTION-BEST-EFFORT); selecting a new state explicitly updates Linear. Mark the current choice and prevent duplicate
submission while pending. Menus support keyboard navigation, Escape and outside
click dismissal. Use confirmed provider responses to update aliases and cache;
preserve title identity, position, connections and local task state. Reject a choice
for another item, and an archived issue in the saved read, before writing; the write is
the first request, so a status set elsewhere since the last read is replaced and Linear
refuses a status of another team. The write goes to the issue's id: an item still known only by
its identifier takes the id its menu read (from the saved read, or from the one read of a
never-read item), and only a write without one reads the issue first to learn it. A timeout
or lost confirmation must report uncertainty and must not automatically repeat a
write after reconnect/restart. The same actions are available through generic
plugin/MCP dispatch. Read-only credentials remain usable for viewing; updates
require issue-write permission. Live mutation acceptance requires human supervision.

Saving/reading notes needs no network access. Title generation uses the signed-in
Claude CLI, bounded note text and an isolated tool-free turn. Failure or unavailable allowance retains the useful local label and never
loses or blocks the note. A changed body gets a fresh title; unchanged text is not
repeatedly sent. Late responses cannot overwrite newer text, explicit title edits,
archived/deleted items or shutdown state. Their body is saved through the
same validated item commands used by agents; each text save names the text it
replaces. If another writer changes a note while you type, keep the draft and caret,
pause saving and show a copper strip with Compare and Keep mine rather than silently
replacing either text. Agents read saved text only, never a draft. The host records
the agent that last changed the text (`data.writer`, never taken from command data)
and drops it when a person rewrites the text. A generated title arriving alone must
not invalidate a text draft. Note is in the default creation ring; saved quick-picker
preferences are kept as they are. Notes keep `workspace.note`, `data.text` and the
small/medium/large ids; schema v2 adds optional `data.paper` and `data.writer`
through a migration that changes no data.

**PR-01 — Assignment ingestion.** Discover open PRs assigned to the connected user,
not a second “Assigned to me” UI category. Auto-attach only when repository mapping
identifies exactly one project; otherwise show a floating item through Needs me. Initially infer repository mapping
from already attached PRs for that account: exactly one visible project must match.
Merge with existing provider identities. Only marking the item seen (Needs me Seen
or the frame's Mark seen) acknowledges the visible Needs me entry (STATE-02); opening
it does not, unless the type is checked under “Opening an item marks it seen”. The view no longer sends the assignment-cycle receipt (`resource.viewed`
remains for compatibility). Repeated syncs/new commits do not unread
it; reassignment after unassignment starts a new unseen cycle. Partial sync failures
must not clear assignments. Closing/unassigning clears that attention reason only. Verify previously assigned
PRs absent from discovery individually before treating absence as unassignment;
permission or partial-read failures preserve prior attention. Keep independent
provider/workflow reasons so source reconciliation cannot clear unrelated reasons;
the explicit item-level Seen/Mark seen action acknowledges all observed reasons. Respect
archive/delete: an item deliberately deleted during one assignment cycle remains
deleted until reassignment begins a new cycle. Settings exposes sync status and
manual refresh; normal polling runs once per minute while the workspace is open.

**PR-REWORK — An agent reworking an item.** An agent about to change an existing item
(pushing fixes to a pull request, rewriting a note) sets `node.rework { id, note }` with
what it changes (≤200 characters; the guide asks for ≤60) and keeps it current; it
clears it with `note: null` when done or abandoned. The shared agent guide asks for
this (guide v2026-10-22.1). While a note is set every node of the item is working
(mint, counted as working in dashboards and plots) and provider status cannot take it
out of that state: a provider `node.update` keeps `activity: working` and the poll does
not rewrite activity for it. Clearing it sets the item idle, and the next provider read
restores its own state. The command is revision-free, belongs to items (a project is
refused), and the MCP fills `by` with the calling session's node. A pull request's view
shows **Reworking · <note> · <agent title>** as a status line above the description,
with **Mark as completed manually**, which clears the note (the agent is not stopped).
When an agent clears its own note (the clearing carries `by`; the MCP fills it), the
item enters Needs me as **My turn** with “Reworked: <note>” (attention source `rework`,
once per rework); a clear by hand raises nothing, and a new note takes it back out.
Item views receive it through `observeRework` and `clearRework`. The same guide asks
agents to save a `blocks` link between pull requests that depend on each other, the
one that must merge first as source.

**PR-05 — Background PR updates.** Poll visible attached PR resources once per
minute while the workspace is open, independently of assignment discovery and
expanded views. Update title, open/draft/closed/merged state, discussion and inline
review-comment counts, and latest review outcome. Show compact colored indicators
on the item and current status in its expanded view. Approval adds an independent
“Pull request approved” Needs me reason (note “PR approved”), acknowledged by Seen/Mark seen like
other reasons. **Checks failing** is a PR status: a ready (non-draft) open PR whose
current head commit has a failing check (failure, timed out, action required or
startup failure; cancelled, skipped and pending never fail) shows a red cross
“Checks failing” ahead of its review outcome (queued, merged and closed still win)
and raises a “Checks failing” Needs me reason once per head commit: a new failing
head is unread again, an unchanged one stays seen, and passing checks clear it.
When the branch has required checks only those count; otherwise every check does.
The check rollup comes with the fixed merge-queue GraphQL read of open PRs, so it
adds no request per poll; merged and closed PRs read no checks. Unchanged polls and restarts do not re-alert; approval following
withdrawal/dismissal or changes requested starts a new unread cycle. Determine
review outcome from each reviewer's latest decisive review (comment-only reviews
must not undo an approval); changes requested takes priority. “Approved” denotes
review approval, not satisfaction of all branch-protection or merge requirements.
An open PR in GitHub's merge queue shows “Queued” ahead of its review outcome
(merged/closed still win); queue membership comes from one fixed read-only GraphQL
query. Queuing clears the approval reason; leaving the queue while still approved
starts a new unread approval cycle. Closing/merging clears only this approval reason.
For six hours after a PR merges, each poll also reads the workflow runs of its
merge commit and adds deploy-like ones (push/workflow_run runs named or filed as
deploy, rollout, release, apply or CD, or waiting on a gate) as Rollout items in
the PR's project, beside it and linked from it. Each run is added once; deleting
it keeps it deleted. Discovery is best-effort and never makes PR status stale. Aliases share observations; no
archived-only resource is polled. Errors retain last known content/attention,
visibly mark it stale, and honor rate-limit backoff. Ordinary tests use fixtures;
no remote write is needed for polling.

**PR-MERGE — Merge from the menu and the full view.** Right-click Merge and the
full view's Merge button share one two-step confirmation: the options come from the saved
read (ACTION-BEST-EFFORT), which carries the PR node ID, state, draft, head OID, base branch,
`mergeStateStatus`, merge-queue flags and the repository's allowed/default methods,
and show a prompt naming the PR number, title, base branch and short head SHA
with the choices. Merging is **best effort**: GitHub decides, so the
prompt warns rather than refuses when GitHub reports the PR closed, a draft, already
queued, conflicting (“GitHub reports merge conflicts.”), blocked (“Required reviews or
checks are not satisfied.”), out of date (without a queue), still computing or with
failing non-required checks. If the base branch has a merge queue the only choice is
“Add to merge queue”; otherwise the allowed methods among Squash and merge, Create a
merge commit and Rebase and merge, the viewer's default first (all three when GitHub
reports none allowed). Only an already merged PR is refused. GitHub gets time to answer:
each API read may take 60 s, each write 120 s and a `gh` call 60 s; a provider action
(the write and its refresh) may run 180 s in the service, and the app waits 200 s for
its reply. A caller that runs out of time reads “GitHub took too long to answer. Try
again.”; a write that times out stays outcome-unknown. The full view's Merge stays
clickable for closed, draft, queued, stale and saved-copy content, its title saying
GitHub may decline (e.g. “Draft — GitHub may decline”); it is disabled only without
content or once merged. The full view's Merge entry sits in the Actions menu.
**The full view merges in one click**: Merge reads the options and applies
the first one at once, without a menu: the viewer's default method, or Add to merge
queue on a queued base branch. Only a blocked-by warning (BLOCK-01) still opens the
menu, where **Don’t merge** is first with focus and picking a “… anyway” method merges. In the map
context menu the question (“Merge #42 … into main at aaaaaaa?”) is the confirmation and
picking a method under it merges; Escape or **Don’t merge** backs out without a request. The rollout Approve submenu keeps
its second step: **Don’t approve** first, and a picked choice expands into “…? This can’t be
undone from here.” with **Back** and **Confirm** while the other choices are disabled.
Confirming sends, without re-reading, exactly one fixed
`mergePullRequest` (with the PR node ID and the `expectedHeadOid` the options were
loaded for, which GitHub enforces) or `enqueuePullRequest` mutation, never
retried. GraphQL errors become a bounded, sanitized decline (“GitHub declined the
merge: …”); interrupted or
unconfirmed replies are outcome-unknown (“Check the PR before trying again.”). Success
returns the refreshed snapshot (Merged or Queued). **Saved choices:** the Merge, Change
state and Show/Ship menus are built from the pull request item's saved read (ACTION-BEST-EFFORT):
each read of an open pull request carries the merge facts in its one merge-queue query, and the
REST read carries the node id a closed one needs to reopen. Blocker warnings apply as of now. A
menu opened again shows the latest read; no request is made to open it. A choice may therefore be
outdated: GitHub then declines it, as above. Merging a closed, unmerged pull request reads its
merge options once, since its reads do not carry them. In the full view, a failure to load or apply Merge,
Show/Ship or a state change (including GitHub's decline) appears in the view's notice
and stays through background reads until the next such action or Refresh. The PR transport allows only
those GraphQL documents with validated variables; no other write becomes reachable.
The merge is `actsForPerson`: agents may always read the options over MCP, and merge only under MCP-ACT-01.
When the PR has unresolved blockers (LINK-04) the prompt starts with “Blocked by
#64 Thumbnail refresh loop (open).” and every choice reads “… anyway” (e.g. “Squash
and merge anyway”); the chosen option carries the acknowledged blockers, and a
merge request without them, or with a blocker added since, is refused (“Blocked
by …. Reopen the menu and choose an option marked “anyway” to go ahead.”).
Show/Ship and other actions are unaffected.
**Merge when ready (PR-MERGE-WHEN-READY).** The options query also reads the
repository's `autoMergeAllowed` and the PR's `autoMergeRequest { enabledAt mergeMethod }`;
the card's merge-queue read carries `autoMergeRequest` and `isMergeQueueEnabled`. When the
PR is open, not a draft, not in the queue, has no conflicts (not DIRTY) and GitHub cannot
merge it yet (BLOCKED, which includes pending required checks; UNKNOWN; or BEHIND without
a queue) in a repository that allows auto-merge, Merge offers merge when ready instead of
the immediate merge: one choice per allowed method in the usual order (“Squash and merge
when ready”, “Create a merge commit when ready”, “Rebase and merge when ready”), or “Add
to merge queue when ready” with a merge queue. The prompt reads “Merge #42 … into main at
aaaaaaa when ready? Required reviews or checks are not satisfied.” (the same warnings as
above). In every other case the menu is exactly the immediate merge; the full view's one
click applies the first choice either way. With merge when ready already on, the prompt
says so (“Merge when ready is on: GitHub will squash and merge #42 … into main once it
can.”) and the only choice is **Cancel merge when ready**. Applying sends one fixed
`enablePullRequestAutoMerge(input: { pullRequestId, expectedHeadOid, mergeMethod })`
(without `mergeMethod` for a merge queue) or `disablePullRequestAutoMerge(input: { pullRequestId })`,
`actsForPerson`, confirmed and never retried like the merge, with the same permission (403)
and decline handling (“GitHub declined merge when ready: …”); a refusal because the PR
can be merged now reads “GitHub declined merge when ready because the pull request can
be merged now. Open Merge again to merge it.” While `autoMergeRequest` is set the card
cue reads **Merge when ready (squash)** (merge commit, rebase or merge queue; amber,
git-merge), behind Queued and Checks failing and ahead of review outcomes, the view's
meta line says the same and no primary action is marked; turning it on shows the cue at
once (“Merge when ready · confirming”), cancelling shows the status beneath it.
`pr.mergeReadiness` keeps the immediate method and adds `mergeWhenReady`; Auto deploy
never merges a PR with it on and waits (“Auto deploy · waiting for GitHub to merge when
ready”) until the merge GitHub makes, as it does for the queue.

**PR-SHOW-SHIP — Tag the title [show] or [ship].** Opt-in: Settings → Items →
GitHub pull request → Title tags → Show/Ship, off for new installs (installs that
used it before the setting keep it on). While off, the menu group, the view button
and the actions are absent. Following the Ship/Show/Ask convention, right-click Show/Ship and the full view's Show/Ship button (next to
Merge; it reads Ship or Show when the title is tagged) share one choice menu. The
options come from the PR's saved read (ACTION-BEST-EFFORT) and prompt with its title; each
choice shows the title it produces. An untagged title offers [show] and [ship];
a tagged one marks its tag as current and offers the other and
Remove tag. Tags are recognised case-insensitively at the start of the title, and
tolerated at the end; any change removes every leading/trailing tag and writes the
new one as a `[show] `/`[ship] ` prefix, so tags never stack. Choosing the current tag
is a no-op without a write. Tagging is best effort: a closed or merged PR adds
“GitHub reports it is closed.” (or merged) to the prompt, and the view's button stays
clickable for closed, merged, stale and saved-copy content with a “GitHub may decline”
title. A result that would be empty or exceed GitHub's 256-character title limit is
a disabled choice. Confirming sends, without re-reading, exactly one
`PATCH /repos/{owner}/{repo}/pulls/{number}` with body `{ "title": … }` built from
the title the options were loaded for, never retried. A 422 is a decline; an interrupted reply or one whose title differs from the
request is outcome-unknown (“GitHub may have renamed it. Check the PR before trying
again.”). Success returns the refreshed snapshot, so the map card follows the new
provider title. The PR transport accepts PATCH only for that path with exactly a
non-empty `title` of at most 256 characters. The action is `actsForPerson` (MCP-ACT-01).

**PR-AUTO-DEPLOY — Ship it and see it through.** **Auto deploy…** in the PR view's
Actions ▾ (after Merge) and **Start auto deploy** in the PR's right-click menu (under Auto deploy,
which asks “Deploy #42 automatically?”) open the **Auto deploy settings window** for the pull
request, a small modal dialog (`role="dialog"`, focus moved in, Escape and Cancel close it
without changes, focus back on what opened it, or on the view's header when that is gone or disabled, one at a time; the map's entry opens the pull
request first, at once when its view is already open and active, and each request from the map opens it once). It asks “Auto deploy #42 “Batch exports”?” with what will happen
(“Tags it [ship], rebases it onto main when needed, has an agent fix blocking Claude review
findings and failing CI, merges it into main once ready, validates every rollout phase and
approves the next one only after a pass. Any doubt halts.”; without Show/Ship turned on it
starts “Rebases it …” and the title is left alone; on a draft it starts “Marks it ready for
review, tags it [ship], rebases it …”), the **Speed** (VALIDATION-SPEED: three choices, each
with its line, the pull request's speed checked), Cancel and **Start auto deploy**, which saves
a changed speed and then arms. When arming then fails, the speed before is put back (or, if that fails
too, the window says the speed is still the new one) and the window stays open with the failure. A closed pull request offers the entry disabled with
the reason; a merged one does too (“Already merged.”) unless a rollout its merge discovered is
on the map and still running (see “From here” below). Arming is the person's standing consent for the service to
write and to spend agent tokens for this one pull request; it acts for the person (MCP-ACT-01), while agents
may read its status (`github.rollout.autoDeploy`, operations `status` and `options`).
Arming an armed pull request keeps the running one. While armed the menu instead offers
**Stop auto deploy** (“Nothing further is tagged, merged or approved. A write already
sent is not undone.”) and **Auto deploy settings…**, which opens the same window titled Auto
deploy settings with the catch-up that was chosen shown read-only, the Speed changeable,
and Cancel and **Save**. The window's Speed is the pull request's `validationSpeed`, the same
value as the header's dropdown; under it, **Tell every validation** is the pull request's
`validationInstructions` (VALIDATION-INSTRUCTIONS), saved with the speed and put back with it. A saved speed applies to validations asked afterwards, never
to one that is running. The window reads `settings` (allowed to agents, like `status`); the
operation that saves the speed, `speed`, is the person's only (VALIDATION-SPEED).

The service, not the renderer, then works through the steps, once per pass (15 seconds,
and after workspace changes), and records each in a persisted record (the rollout
package's plugin storage, collection `auto-deploy`, keyed by the pull request's resource (or,
for a rollout armed from here with no pull request on the map, by the rollout's resource),
so aliases share it and it survives restarts; no table or migration). A draft pull request is
first marked ready for review: one GitHub write, the connector's PR-STATE action `pr.state`
(value `ready`, expected state `draft`, GraphQL `markPullRequestReadyForReview`), journaled
under the write key `ready` (“marking the pull request ready”), sent at most once per arming
and never again after a restart; then the steps below follow as for any open pull request.

1. **Tag.** With Show/Ship on and the title not tagged [ship], one PR-SHOW-SHIP write
   (`pr.showShip`, value `ship`) with the title it read.
2. **Rebase onto the base.** Out of date without a merge queue (`BEHIND`) and no conflicts:
   one GitHub write, the connector action `pr.updateBranch` (GraphQL
   `updatePullRequestBranch(input: { pullRequestId, expectedHeadOid, updateMethod: REBASE })`,
   `actsForPerson` like `pr.merge`, journaled), sent once per base head (`pr.mergeReadiness` reads
   `baseRefOid`; “updating the branch from main”). Conflicts (`DIRTY`): the fixer agent (chosen
   as for Fix CI below: the agent auto deploy asked last or a ready agent connected to the pull
   request, else a new Claude session beside it titled “Rebase · <title>”) is asked to rebase
   the branch onto the base's current head, resolve the conflicts, run the checks it can and
   push with `--force-with-lease`, without merging, approving, retitling or closing (“rebasing
   onto main (1/2) · Claude · impl”). One request per head, at most two. A rebase that dismisses
   approvals then waits for an approving review again.
3. **Fix blocking review findings, once.** The newest code review linked to the pull request
   (a direct review, PR-02, `sourcePrId`; a review loop's later rounds are newer) is read
   through the findings operation `list`. While it runs, auto deploy waits (“waiting for the
   Claude review”). Blocking findings are the review loop's (`blocking()`): open bugs of
   severity critical or high and every security finding, minus ignored or already fixed ones.
   They go to the fixer once per review through the findings `send` path (or `spawn`, a new
   Claude agent beside the review), under a send id derived from the record and the review,
   with a note naming the branch and saying not to merge, approve or close. It then waits
   until the fixer reported all of them fixed (`workspace_report_review_fixes`, “Claude · impl
   is fixing 3 findings”) and the head moved (“waiting for Claude · impl to push”), and goes on
   to checks; no review runs again. Medium, low, hardening and questions are never sent; the
   status line ends “· 2 medium, 1 low left for you” until the merge.
4. **Wait until mergeable.** The read-only `pr.mergeReadiness` action reads the same fixed
   GraphQL merge-options query, which also carries `reviewDecision` and the head commit's
   check rollup (`commits(last: 1) { … statusCheckRollup { state } }`; a rollup of another
   commit counts as pending), at most once a minute. Pending checks or an UNKNOWN merge
   state wait (“waiting for checks”); GitHub may report BLOCKED for a while after checks
   pass, so BLOCKED waits too, for up to 10 minutes.
5. **Fix CI.** Failing checks send one request per failing head commit to an agent: the
   agent of the previous fix or another ready agent connected to the pull request gets it
   as a prompt; otherwise a new Claude session starts beside the pull request (titled “Fix
   CI · <title>”, in its project's folder, linked to it, not hidden). The request names the
   pull request, its branch, the head commit and the failing checks, and asks to fix the
   cause and push to the same branch without skipping checks, merging, approving,
   retitling or closing. A new head's checks are then waited for. At most two attempts.
6. **Merge** with one PR-MERGE write (`pr.merge`) at the head it read: the viewer's default
   method, or Add to merge queue on a queued base branch (blockers, LINK-04, are not
   acknowledged, so GitHub's or the table's refusal halts it). In the queue it waits; with
   merge when ready on (PR-MERGE-WHEN-READY) it sends no merge and waits for GitHub's.
7. **Follow the rollouts** the merge discovers (PR-05). Phases: with a stage rule for the
   workflow (Staged runs), each stage is a phase, validated once its environment finished
   and its `delayMinutes` passed (“waiting out live · 7 min”); without one, each set of
   deployment gates that waits after something ran is a phase boundary, and the whole run
   is validated once more when it finishes. A gate is told apart by its environments and
   the jobs it holds back (`gate:<environment ids>@<waiting job ids>`), so a phased rollout
   that gates the same environment before every phase has one boundary per phase, each
   validated after the phase before it (“validating before production (apply-prod-phase-2 /
   apply (region-2))”; more than two held jobs read “…, … +6 more”, and the label, which is
   the focus the validation is asked with, is at most 200 characters) and approved on its
   own. A rollout without gates is one phase,
   validated once at the end. A gate waiting before anything ran is approved without a
   validation.
8. **Validate** each phase exactly as Trigger validation does (journaled request,
   `V<n>`, hidden validation agent rules, reuse instead of repeat): the rollout's validation
   agent (Validate in one click), which starts hidden when there is none; an agent connected
   to the rollout or this pull request is never asked. Each request is
   scoped to its phase, not the whole run: the trigger carries `phase { focus, jobs }`,
   the phase's label and the completed jobs no earlier validation of the rollout was
   given (`scope.focus`, `scope.jobs`), and the prompt says so (“one validation per
   approval phase … this one covers before production (…): judge what these jobs
   deployed: …; earlier phases were validated separately and stay final”). A newer final
   validation of the same attempt answers for it.
9. **Approve** the waiting gates the signed-in account may approve, only after every phase
   before them passed, with one rollout Approve write (`rollout.approve`) after re-reading
   the approval options; gates that changed are read again on the next pass. A gate only
   someone else may approve is waited on.
10. **Done** once every followed rollout finished successfully and its last phase passed.

Each write is sent exactly once and never retried: its request id is derived from the
record and the step, the record is saved as `sending` before it goes out, and its outcome
is read from the job journal. After a restart a `sending` write the journal confirms
counts as sent, one the journal never recorded was never sent and is decided again, and
anything else (interrupted, outcome unknown) halts. Before an approval whose outcome is
unknown halts, its rollout is read once more, fresh from GitHub, and judged as the rollout
view judges an unconfirmed approval: when the gates it approved no longer wait on that run
attempt and the run goes on (it did not end without success, and none of its jobs failed,
was cancelled or had its gate rejected), the approval counts as sent and auto deploy goes on;
a gate still waiting, a gate gone because the run ended or a job failed, another run or
attempt, or a read that fails halts as before. The approval is never sent again
either way. A validation request whose reply was
lost is asked again with the same journaled request, which never sends twice. A findings
send left `sending` counts as sent when the send journal (`review_sends`) has its id, and is sent
again under the same id when it does not, which the findings path delivers at most once.

**Any doubt halts.** The record ends `halted` with a reason, raises Needs me (“Action
required”, note “Auto deploy halted”, source `auto-deploy`) on the pull request and writes
nothing more; nothing is rolled back. It halts when: a validation fails, finds concerns, is
inconclusive, sends no report or has no verdict in time (within an hour; 10 minutes for a quick
check and 2 hours for a critical one, VALIDATION-SPEED; a passed quick check lets it go on, as
the person chose it, and anything but passed halts at every speed); checks still fail after
two fix attempts, or a fixing agent pushes no new commit within 45 minutes; the branch still
has merge conflicts after two rebase attempts, the agent asked to rebase (or GitHub's branch
update) brings no new head within 45 minutes, or GitHub declines the update; the fixer sent
review findings reports none fixed within 45 minutes, reports them fixed but pushes nothing
within 45 minutes, or leaves some unreported (named: “Claude · impl did not report F2 “Token
leaks into logs” fixed.”), or the send fails or is cancelled; a reviewer requested
changes (only a person can resolve that); the branch stays blocked; the pull
request is closed; marking a draft ready for review is declined or its outcome is unknown
(`draft`, “Marking the pull request ready for review failed: …” / “… could not be
confirmed.”); a person sets the pull request back to draft after auto deploy marked it ready
(`draft`, “The pull request was set back to draft after auto deploy marked it ready.”: it is
not marked ready twice in one arming); GitHub or the table
declines a write; a write's, a fix or rebase request's or a findings send's outcome is unknown; no agent can be asked
(none ready and Claude cannot start, or a validation request fails); a deploy run or job
fails or is cancelled; no deploy run appears within 30 minutes of the merge. Waiting is not
doubt: pending checks, a missing required review (“waiting for an approving review”, no
alert; it merges once someone approves), the merge queue, running jobs and a gate someone
else approves wait.
Done raises “Finished · ready to view” (note “Auto deploy done”). While armed, what auto
deploy takes care of raises nothing: a rollout it follows finishing (“Rollout finished”) or
waiting at a gate (“… needs approval”), and an agent validating one of them since it was armed
(or whose validation it picked up) finishing a turn (“Agent finished”). Each such event is spent
without an alert or a Needs me row, so it does not come back once auto deploy ends. Validation
concerns or failure, a failed rollout, a halt and done still alert. Stop ends it without
Needs me; so does taking the pull request out of the merge queue after auto deploy queued it,
which counts as a person stopping it, and requeueing it by hand does not arm it again. Arming
again starts a new record and withdraws the old reason.

**On the map.** While a record is armed, the pull request's card and the card of every rollout
it follows show the cue **Auto deploy** (cue id `auto-deploy`, the `auto` pixel glyph, blue, label
shown), after the pull request's state. A rollout card never reads **Waiting approval** while
armed: auto deploy approves that gate itself, and a gate it cannot approve (one that waits for
another approver) is reported in its own status, so **Auto deploy** takes the place of the state
cue there. In every other state (Ongoing, Queued, Failed, Passed …) the state cue stays and
**Auto deploy** takes the place of the jobs summary, the cue that yields because the phase pips
already show how far the rollout is; a verdict that needs you, a validation under way or the running
jobs keep the third place, so Failed, Concerns and validation failures read as before: on its own
line under the hairline, with the state and **Auto deploy** on the line above. A rollout auto
deploy is done with (its run completed with success, each of its checks passed and no gate
remains) drops the cue while the record stays armed for the pull request's other rollouts: its
card reads **Passed** with its jobs summary, as without auto deploy. Halted,
stopped, done or no record: the cards are as without auto deploy. Arming, Stop and a halt or done
repaint the cards at once from the saved read, without waiting for the next provider poll. The
open rollout view keeps its own status chip (**Waiting approval**, which still jumps to the gate)
and says Auto deploy on its track.

The PR view shows a status line under the frame bar while a record exists (not after
Stop): “Auto deploy · marking the pull request ready”, “· updating the branch from main”, “· rebasing onto main (1/2) · Claude ·
impl”, “· waiting for the Claude review”, “· Claude · impl is fixing 3 findings”, “· waiting for
Claude · impl to push”, “· waiting for checks”, “· fixing CI (1/2)”, “· merging”, “· in the merge
queue”, “· waiting for the deploy run”, “· deploying live”, “· waiting out live · 7 min”,
“· validating preview”, “· approving live”, “· live waits for another approver”, “· done”
or “· halted: <reason>” (amber), with **Stop** while armed; the Actions entry reads “Auto
deploy · on”. The line ends with “N actions ▾”, which unfolds the list of what auto deploy did
in place under it (collapsed by default, unfolded when auto deploy is armed while the view is
open; open or closed is the view's own state): one row per
action, oldest first, with its time, a pixel glyph, the text and links to what it touched (the
agent and the review open on the map, a commit on GitHub): armed, marked ready for review, tagged, the branch updated or
the rebase asked for and pushed, findings sent (with what is left for the person) and fixed, CI
fix requests, merged; then, while the pull request is on the map, the rollout's actions under
“On run #1842” (a link to the rollout): validations asked for and their verdicts, approvals,
done or halted. While armed the newest row is the current step (washed blue); a halt is amber.
The list is derived from the record (`rebases`, `findingSends`, `fixes`, `writes`, `checks`
with each verdict noted when first seen final, the halt), all optional fields of a
`version: 1` record, and `status` returns it as `events` for pull requests and rollouts alike,
so agents read the same list. The rollout view's timeline shows the same actions as auto
deploy entries (auto glyph, blue wash), the pull request's before the rollout's own. A rollout the record follows shows the phase track (below) under its frame
bar. Auto validate (below) leaves the rollouts the record follows to it and still validates
the pull request's other rollouts; auto deploy follows its own requests. Live GitHub writes and real agent sessions under auto deploy
require human supervision; tests use fixtures only.

**From here.** A rollout that is already running can be handed to auto deploy: the rollout
view's Actions ▾ (after Validate with…, behind a rule) and the rollout card's right-click
menu offer **Auto deploy from here…**, and a merged pull request's Auto deploy entry offers
**Auto deploy its rollout** (“run #1842”) or **Auto deploy its N rollouts** while a rollout its
merge discovered is on the map and running. Each opens the Auto deploy settings window (see
PR-AUTO-DEPLOY), “Auto deploy run #1842 from here?”, with **Phases that already ran**, two
choices, the first checked: **Validate what shipped first** (“Phases with no
passing validation are validated before the next gate.”) and **Start from the next phase**
(“What already deployed counts as accepted; only phases that finish from now on are
validated.”). Under them the plan for the checked one, one line per phase that ran or waits at
its gate (“preview · V1 passed at 14:09 · counts”, “staging · deployed 14:12 · validate now”,
“· V2 validating · counts once it passes” or “· counts as accepted, not validated” in amber, “production · approve after staging
passes, then validate once deployed” or “· approve now, then validate once deployed”), and a
foot line (“One validation (staging) before production. Validates production after it
deploys. Any doubt halts.”, or “Waits for V2 (staging) before production. …”), then the
Speed of the pull request that discovered the rollout (a rollout no pull request discovered
says its validations are Normal), Cancel and **Start auto deploy**. **Auto deploy again…** on
a halted track opens it too. While a record that a pull request owns follows the rollout,
**Auto deploy settings…** sits beside Stop auto deploy in the header. The entry is disabled with a reason on a run that finished
(“Already deployed.”), failed or was cancelled (“The run failed. Re-run it on GitHub
first.”) or has not started (“Waiting for the deploy run.”); while a record follows the
rollout it reads **Stop auto deploy** (the menu says “Under auto deploy from #418 · <step>”).
`set` takes `from: 'here'` and `catchUp: 'validate' | 'accept'` (default `validate`); arming is
under MCP-ACT-01 as before. When a pull request on the map discovered the rollout the record is that
pull request's, armed after its merge (`mergedAt` is the arm time) with `takeover { at,
catchUp, rolloutNodeIds, counts }`: it follows only the named rollouts and never tags or
merges. A pull request has one record however many rollouts its merge started: **Auto deploy
from here…** on another of its rollouts while that record is armed adds the rollout to
`rolloutNodeIds` and catches it up with the choice made for it; the record keeps its id, arm
time, steps and checks, and nothing is refused. Otherwise (a push or dispatch) the record is keyed by the rollout's resource
(`rolloutResourceId`, `rolloutNodeId`, no pull request fields), Needs me goes on the rollout and
the view has no Open pull request. Records stay `version: 1`; the new fields are optional, so
records saved before read unchanged. At arm time every passing, current validation of the
attempt scoped to jobs (same run attempt, not stale, not resolved) counts for those jobs;
with `validate` a phase already due that they cover in full counts as passed; a validation
of the same attempt still requested or running (not stale, not resolved) that covers every
deployed job no counted validation covered, or is not scoped to jobs, is picked up as the
next due phases' validation (`adopted`; the list says “picked up V2, already validating
<phase>”) and gates them on its verdict and the usual one-hour deadline from its request, so
no second validation is asked for; every other due phase is validated before any gate is
approved, scoped to what no counted validation covered; with `accept` whatever else deployed is recorded as accepted (“accepted when armed”)
and every phase already due as passed. Phases that finish later are validated as usual. Gates
a person approved before arming stay approved; nothing is approved twice.

**Phase track.** While an armed or halted record follows a rollout the rollout view shows a
band in the sunken blue under the verdict line (once it is done or stopped, the rollout's own track
below takes its place). Its top line: the auto glyph, **Auto deploy** · the
step (the status line without its prefix) · “Then: approve canary” (or validate <phase>, deploy
<phase>, done) in faint, **Stop** while armed, **Auto deploy again…** after a halt (the same
confirm) and **Open #418** when a pull request owns the record; amber when halted. Then one 22 × 10 px pip per phase (filled mint: deployed and validated, or nothing to
check; mint outline: deployed only; blue: deploying or validating; amber: concerns), a 4 px
bar before each gated phase (mint approved, blue auto deploy, amber you), the current one
outlined, and “3 of 8 deployed · 1 validated”; a pip click scrolls the lane to its phase.
The lane: phase cells 138 px wide (name and state glyph; “deployed 14:12”, “deploying · 1 of
2” or “not started”; a check line “V1 passed · counts”, “V2 validating”, “V2 concerns”,
“accepted when armed”, “validate next”, “validate later” or “no check needed”), joined by →
or a 62 px gate join (“✓ you / approved”, “✓ auto / approved”, “▦ auto / after V3”, “▦ auto /
approving”, “▦ you / waiting”, “▦ other / waits for another approver”). Two or more deployed
and validated phases before the current one fold into one mint cell (“2 phases ✓ / build →
preview / V1 passed”). The lane scrolls sideways only (scroll snap, an edge fade only on a side
with more), keeps the current phase centred on each update unless the person scrolled it in
the last 10 seconds, and keeps the cell width in narrow views. Phases come from the record and
the rollout (`phaseTrack`, `AUTO_DEPLOY_OPERATION status` on a rollout returns `track`, `next`
and `events`): with a stage rule its stages in order; otherwise the build and setup jobs before
the first deployment as one phase that needs no check, then one phase per environment (by job
name) with a new phase at every gate, so an environment that gates several phases has one
phase each (“production · phase-2”); a rollout without gates or rule is one phase, “whole
run”. A gate is known as a gate once it held the attempt (current gates, gate events, the
record's approvals); a later phase of an environment never seen at a gate shows a plain join
until it reaches one. In the jobs rail a gate auto deploy will approve reads “Auto deploy
approves after V3 passes” or “Auto deploy approves now” (blue, auto glyph) with no Approve
button, and a gate it approved “approved 14:38 by auto deploy”. The timeline gets auto
deploy's own entries from the record (armed, with what counted or that what deployed counts as
accepted; each validation requested; each approval sent; halted with its reason; done;
stopped), with the auto glyph on a faint blue wash (amber when halted), counted under All and
Validations (a halt under Problems too).

**Phase track on every rollout.** A rollout with two or more phases shows the track whether or not auto
deploy follows it; one with a single phase (no stage rule and no gate) shows none. Without an armed or
halted record (none, Stop, or done) the track has no top line, sits under the verdict line, where
Auto deploy's track sits, and reads the rollout alone: `AUTO_DEPLOY_OPERATION status` on a
rollout returns `track` with `plain: true` (and `autoValidate: true` when a pull request on the map
that discovered it keeps Auto validate on). A phase's check is the newest validation of the current
run attempt that is not stale and covers the phase (scoped to its jobs, to its environment via the
stage of the name, or to the whole run, which covers the last phase that had run when it was
requested); a request a later final validation resolved does not count, so a newer passing re-check
replaces concerns. Gates: held and approvable “▦ you / waiting” (amber), held and not approvable
“▦ other / waits for another approver”, ran “✓ approved / 14:21” (mint; the time of the app's
recorded approval of that environment, used once per phase in order, else the first job of the phase
starting; “on GitHub” without either), not reached “▦ you / later” (faint, dashed line; its pip bar
in the line colour). Check lines: “V2 passed”, “V3 validating”, “V2 concerns”, “V2 failed”, “no check
needed”; a deployed phase with none reads “not validated”, amber while the gate after it waits; a
phase not reached reads “Auto validate later” when Auto validate covers the rollout, else “no
validation yet”. Current: the held gate, else the running phase, else the phase being validated,
else (run finished) none, and the fold covers what passed. Under an armed or halted record nothing
changes: its step line on top, the track under the verdict line. A click (or Enter/Space) on a phase
cell, under auto deploy too, filters the jobs rail and the timeline to that phase in place of a job
filter (a toolbar chip names it, “Esc clears the phase filter”); the timeline keeps the phase's job
entries, validations covering one of its jobs and gate entries of its environment. Clicking the cell
again, Esc or a job click clears it; a pip click filters to its phase and scrolls the lane to it.

**Phase pips on the map card.** At large card size (map size presets may set `presentationPips`;
the rollout's large one does) the card draws one row under its title: a 12 × 8 px pip per phase
(same states and colours as the track's, the phase the rollout is at outlined), a 3 px bar before each
gated phase and the count (“3 of 6 deployed · 1 validated”, wrapping under the pips when it does not
fit; the row's accessible name). No lane, no labels, not clickable. The rollout's presentation
computes them from the rollout as last read, its validations and gate events with the stage rules
(`PresentationHooks.pips`, saved on the node as `pips { pips: { tone, style }[], label }` with
`node.update`, `null` clears); the renderer does no grouping. The card's pips never read auto
deploy's record.

**PR-REVIEW-LOOP — Review until clean.** **Review loop** in the PR view's Actions ▾ (after
Review) and in the PR's right-click menu (after Trigger review) arms one review loop for the
pull request. The menu asks “Review loop on #42” and offers **Up to 3 rounds** (default,
first), then 1, 2, 4 and 5; picking one asks again in place: “Start a review loop on #42?”
with “Reviewer: Claude · opus. Fixer: Claude · impl. Up to 3 reviews and 3 fix requests.
The fixer pushes to <branch>. Nothing is merged or approved.”, Back and **Start review
loop**. The reviewer is the Claude direct review default (PR-02; the operation also takes a
provider and model); the fixer named is a ready agent connected to the pull request, else
“new agent in <project>”. A merged or closed pull request, or a workspace without direct
reviews, offers the rounds disabled with the reason. Arming is the person's standing consent
to run up to that many reviews and to spend agent tokens on fixes for this one pull request;
it acts for the person (MCP-ACT-01), while agents may always read it (`review.loop`, operations `status` and
`options`). Arming an armed pull request keeps the running loop. While armed the menu
instead offers **Stop review loop** (“No further reviews or fix requests are sent. Work
already sent is not undone.”).

The service runs it, once per pass (15 seconds, and after workspace changes), with one
persisted record per pull request (the code.review package's plugin storage, collection
`review-loop`, keyed by the pull request's resource; no table or migration):

1. **Reviewing n.** A direct review (PR-02, same provider and model every round, a new one-off
   session each round) of the pull request's current head. Each round is an ordinary review
   item; round 1 is linked from the pull request as usual, every later round from the review
   of the round before (label “Round n”, title “Claude review · #42 · round n”). From round
   2 on the review prompt says which round it is, lists the findings earlier rounds reported
   fixed (asking to check that each fix holds) and the ones the person ignored (asking not to
   raise them again). Every round reviews the whole pull request.
2. **Triage.** Blocking findings are open bugs of severity critical or high and every finding
   of kind security, minus ignored ones: ignored in this review, or the same finding ignored
   in an earlier round of the loop. None: **clean**. Some and n below the limit: fixing. Some
   at the limit: **out of rounds**.
3. **Fixing n.** Exactly the blocking findings go to the fixer through the send-findings path
   (PR-02a: queued delivery until the agent is idle, journaled), with “Review loop round n of
   N” and the branch in the message and the instruction not to merge, approve or close. The
   loop keeps one fixer: a ready agent connected to the review or its pull request (the same
   order as the triage desk's recipients), else a new agent of the review's provider in the
   project's working directory (arming is consent to start it); later rounds send to the same
   agent and link it to their review when it is not connected yet. Medium, low, hardening and
   question findings are never sent.
4. **Waiting.** Once the fixer reported fixes (`workspace_report_review_fixes`) and the pull
   request's head moved to a new commit, round n+1 starts; until then the loop waits
   (“· Claude · impl is fixing 2”, then “· waiting for Claude · impl to push”).

A finding's fingerprint is its kind, its first file and its title without case, spacing or
punctuation. A blocking finding that matches one an earlier round of the loop reported fixed
is shown “seen in R<k>” and sent again once; when that fingerprint comes back once more the
loop halts.

Each review and each fix request is started once: request ids derive from the loop and the
round, the record is saved before either goes out, a review request the review engine never
journaled is asked again with the same id (which the engine runs at most once), and a fix
request whose send was never journaled is sent with its recorded id. A delivery the findings
path marks unconfirmed is never sent again.

**Halts** end the record `halted` with a reason, raise Needs me (“Action required”, note
“Review loop halted”, source `review-loop`) on the pull request and send nothing more; nothing
is reverted. It halts when: out of rounds with blocking findings open; a finding fixed earlier
comes back the second time; the fixer reported nothing within 45 minutes of the request, or
reported fixes but pushed no new commit within 45 minutes; a review fails, cannot start, is
removed, or returns text instead of findings; the pull request is closed, merged or no longer
on the map; the fixer is archived, removed or sent to the Undermap, or its request failed or
was cancelled; no agent can fix (none ready and no working directory); a send's outcome is
unknown. Clean raises “Finished” (note “Review loop clean”). Stop ends it without Needs me;
arming again starts a new record. Ignoring a finding while the loop runs counts at the next
triage. Only direct reviews (Claude, Codex) take part; workflow `/review` runs do not, and
the loop is independent of Auto deploy.

The PR view shows a status line under the frame bar while a record exists (not after Stop):
“Review loop · reviewing (round 1 of 3)”, “· round 2 of 3 · Claude · impl is fixing 2”, “·
waiting for Claude · impl to push”, “· clean after 2 rounds · 3 medium, 2 low left for you”,
“· halted: out of rounds · 1 high still open” or “· halted: Totals drift came back after
being fixed” (halted in amber), with **Open round N** and **Stop** while armed; the Actions
entry reads “Review loop · on”. A review that is a round of a loop shows, above its title in
the triage desk, “Part of a review loop on #42” and a round strip R1 … RN: its own round
marked current, earlier and later rounds that ran open their review, rounds not run yet
disabled. On the map the rounds form a chain of links; there is no new item type. Live
reviews and agent fixes under a review loop require human supervision; tests use fixtures
only.

**PR-STATE — Close, reopen and toggle draft.** Right-click **Change state** and the
full view's state buttons share one choice menu (`pr.state.options` →
`pr.state`). The options come from the saved read (ACTION-BEST-EFFORT: node ID,
state, draft) and prompt “Change #42 “…” on GitHub?”: an open PR offers **Convert
to draft** and **Close pull request…**, a draft **Mark ready for review** and
**Close pull request…**, a closed (unmerged) PR **Reopen pull request**; merged PRs
are refused (“Merged pull requests can’t be closed, reopened or converted to a
draft.”). Draft/ready and reopen apply when picked. Close asks again in place:
“Close #42 “…”? You can reopen it later.” with an optional **Comment (optional)**
field (focused, up to 60,000 characters), **Keep open** and **Close pull request**. The view shows **Convert to draft** or **Ready
for review** and **Close…** or **Reopen** after Merge, each opening that menu narrowed
to its one transition (Close… opens straight into the confirmation); merged PRs
show neither. The buttons follow the PR's saved state and stay clickable while it is
stale or a saved copy (their title says the state may be out of date). Applying
sends without re-reading, so GitHub decides: for a close with a non-blank comment,
first posts it as one issue comment (`POST …/issues/{number}/comments`), then sends
`PATCH /repos/{owner}/{repo}/pulls/{number}` with exactly `{ "state": "closed" }`
(reopen: `"open"`); draft/ready sends exactly one fixed
`convertPullRequestToDraft`/`markPullRequestReadyForReview` mutation with the node
ID. Nothing is retried. A blank comment posts nothing. A 403 that is not a rate
limit reads “This GitHub account doesn’t have permission to change this pull
request. Check its repository access.”; 422 and GraphQL errors are a bounded,
sanitized decline (“GitHub declined to convert it to a draft: …”); interrupted or
unconfirmed replies are outcome-unknown. If the comment was posted but the close
failed, the error starts “Your comment was posted, but GitHub did not close the
pull request.” Errors show in the view's banner or the map's error toast; success
returns the refreshed snapshot. The PR transport accepts only those PATCH bodies
and mutations. `pr.state` is `actsForPerson`: agents may always read the options over MCP, and
apply them only under MCP-ACT-01.

**ACTION-BEST-EFFORT — An action is sent, not checked first.** Every choice an item offers
for its provider (right-click menus and the same menus in the open view, for every type that
has one and any later type) follows one rule: ACT shows what it already knows, sends what
the person picked, and lets the provider decide.
- **The menu opens from the saved read.** A type builds its choices from the item's saved
  snapshot, with no request and no loading line. The read that fills the snapshot also
  brings what the choices need (a pull request's node id, merge methods and queue; a Linear
  team's statuses; a rollout's run, attempt and waiting gates; an alert's escalation
  counters). Only an item that was never read, or whose saved read is older than this rule and
  lacks those parts, asks the provider once, under its loading line.
- **The write is the first request.** Picking a choice sends one write, without reading the
  item before it, and never a second time. What the person saw travels with it wherever the
  provider can compare it: the head commit of a merge, the run id of an approval or a
  cancellation, the counters of an escalation. A provider that cannot compare takes the last
  change: a status or a title set elsewhere since the last read is replaced.
- **The expected result shows at once**, marked as confirming, and is taken back with the
  provider's own reason when it refuses (PR-OPTIMISTIC). An action whose result cannot be
  foreseen, such as Escalate, shows nothing until the answer.
- **An irreversible action still asks.** The question names what will happen, and the way out
  says what stays: **Keep running**, **Keep open**, **Don’t merge**, **Don’t approve**. No menu
  offers a bare “Cancel” beside an action, since it reads as one.
- **Stale is allowed.** A choice the provider would refuse by now may still be offered; its
  refusal is the answer. A refusal also tells that the saved read is behind: until the item
  is read again, its menus ask the provider once each, as for an item never read. ACT itself
  refuses only what its own saved read rules out for good, such as merging a merged pull request.
- Reads an agent asks for over MCP, and engines that act alone (Auto deploy, the review loop),
  keep reading fresh before they decide: nobody is looking at the result. Engines decide on the
  provider's last read, never on an expected result still being confirmed. A write answers every
  caller but the window's own menus and views with the provider's confirmed result, its refusal,
  or that the outcome is unknown; an agent or a box can neither ask for the expected result nor
  for a menu from the saved read.
A type's test proves the rule: with a saved read, opening each menu makes no request, and
picking makes the write its first one.

**PR-OPTIMISTIC — The expected result at once.** Merge, Add to merge
queue, Show/Ship and every state change (ready, draft, close, reopen) show their
expected result as soon as the person confirms, from the map's right-click menu or the
full view alike; the menu closes at once and the write continues in the background with
all the semantics above (one request, never retried, the 403/422/rate-limit mapping,
outcome-unknown, the refresh after it). Each such action declares `optimistic(snapshot,
input)` on its definition: from the saved read it returns the expected snapshot, a
pending label (“Merged · confirming”, “Queued · confirming”, “Closed · confirming”,
“Tagged [ship] · confirming”), a subject for notices (“Merge of #42”) and `landed(read)`,
whether a later read shows the change (true), contradicts it (false) or cannot tell.
The workspace service applies it generically, with no PR branch in graph or MCP code:
- While the change is pending, the service shows it everywhere the item appears: its
  reads (`pending` set), workspace snapshots (card title, label, cues and dashboards)
  and a fourth card cue **Confirming** (clock, in the in-flight colour). The saved graph
  and background observers keep the provider's last read. The full view's chip reads
  “Merged · confirming” with a dashed in-flight border, and its buttons follow the
  expected state (Merge disabled once merged, Ship/Show, Reopen).
- While the write is in flight, reads and polls of that item do not reach the provider,
  so a poll that reads before the write lands cannot take the change back. A second
  change to the same item is refused until the first settles (“The last change to this
  item is still being confirmed. Try again once it settles.”).
- A successful write whose refresh shows the change drops the mark. A refusal, or a
  later read that contradicts an unconfirmed write, takes the change back: the item
  returns to its read state, Needs me gets an Asking me entry from source
  `action:<item type>` noted “Merge of #42 didn’t go through” (cleared when a later
  change to the item is confirmed), the map shows an error toast with Open that stays
  until dismissed, and the item's reads carry the reason for 15 minutes, which the full
  view shows as its action notice: “Merge of #42 didn’t go through: GitHub declined the
  merge: …”, or “…: the next read from GitHub doesn’t show it.”
- An outcome-unknown write, or a successful one whose refresh cannot tell yet, keeps
  the mark; every 15-second poll tick then refreshes the item until a read settles it.
  A write GitHub confirmed whose refresh fails is successful, not outcome-unknown: its
  job records the read's error code (`refreshFailed`) and it keeps the mark the same way.
  The same holds for a reply, a branch update and an issue's state change, which show no
  expected result: the item keeps its last read and the next poll tick reads it again.
- Pending changes are saved with the item. After a restart the change shows as still
  confirming (never a bare Merged) and the first poll settles it; the write is never
  sent again. A change no read can settle within 30 minutes is taken back with “Merge
  of #42 couldn’t be confirmed. Check it before trying again.”
Agents apply these actions only under MCP-ACT-01 (`actsForPerson`); MCP workspace reads include the same
overlay, so an agent sees a person's pending change marked Confirming. The GitHub inbox
lists its own search results and updates on its next refresh.

Choice options may declare their own confirmation (`confirm: { prompt, note,
action, text? }`): picking one asks again in place, in the map submenu and in view
menus, with an optional text field whose non-blank value is sent as
`input[text.field]`. Unlike `irreversible`, it applies per option and does not
claim the change cannot be undone.

**PR-02 — Direct reviews.** Provide Codex review (latest Sol default, selectable) and
Claude review (Opus default, selectable). Resolve available native model IDs at
runtime and report unsupported choices. Each starts a one-off analysis session
with a captured complete comparison and produces a separate review item. Opening
an active request reuses it; an intentional later rerun creates a new one. Direct
reviews do not edit code, merge, approve, or publish review comments by default.
A finished review opens as structured findings (PR-02a); output that does not
match the findings schema, and reviews from before it, open as rendered Markdown
(Codex's last-message file, or Claude's print output without terminal control
sequences). The native run stays available as **Run log**.
The review item and its reference link from the PR appear on the map as soon as
the request is reserved (models, source freeze and deduplication done), before the
slow repository fetch/comparison. Until the session starts it shows its phase
(Fetching and comparing the PR… → Starting Claude/Codex…) with elapsed time, and
the launch attaches the session to that same item in the same commit. A repeated
trigger while it prepares reveals the same item. Recovery after a restart reuses
it; if it was archived, deleted or sent to the Undermap meanwhile, nothing launches.
A failed preparation keeps the item with attention error, the safe error message
and **Retry review**, which prepares a new request on the same item; the item is
archived and deleted like any other.
**PR-02a — Review findings.** Both direct reviews request one JSON object
(`hivemind/review-findings/v1`: summary, findings, checked, tests) through the
CLI's structured output when its help lists it (Claude `--output-format
stream-json --verbose --json-schema`, read from the final `result` event's
`structured_output`; Codex `--output-schema` beside `--output-last-message`),
otherwise as one fenced json block. Findings have an id (F1…), a kind (bug, hardening,
security, question), a severity for bugs (critical, high, medium, low), a separate
verification level (verified, partial, unverified) with note, repository-relative
locations with lines, and when/why/fix/details. The service validates, strips
control characters and clamps sizes (titles 300, verification notes 800, summary
600 characters), cutting at a word boundary with an ellipsis; anything else stays readable as Markdown with
the reason and **Retry as findings**, which reruns the review on the same item.
The full view is the triage desk (minimum width 750 px). Review items of every kind (code review,
workflow review) use the pixel magnifier icon, tinted by provider (Claude orange,
Codex blue, workflow neutral) on the map, the frame, pickers and the PR's
Connected reviews. Rollouts likewise show their own glyph, the pixel **rocket** tinted
in the rollout's blue, everywhere a type icon appears; only pull requests and review runs carry
the GitHub brand mark, so a rollout never looks like a PR. The expanded frame's title bar carries the model, the PR link,
a run-state chip (Reviewing / Completed / Ended with an error; time, duration and
base → reviewed head in its tooltip) and the Findings / Run log tabs; plugin views
render such controls through the generic `frameToolbar` slot. Below it the desk
keeps only a summary block (PR title and verdict/summary) with a disclosure
toggle; it collapses to one line on the first click or key in the list or detail
(not on hover or scroll), and the choice is kept per item for the session. Then
filter chips with counts; a list with severity meter or kind pictogram,
verification, first location and state (titles clamp to two lines there, never in
the detail); the focused finding's severity, qualifier, full title, verification,
Where/When/Why it matters/Suggested fix, history and actions in one scroll
container; and notes (checked, tests). The bottom help bar starts with “Select
findings to have an agent fix them” and the keys, plus finish time, duration and
revisions when there is room. Location chips open the file at the reviewed head on
GitHub. The Run log shows Claude's event stream as a readable transcript
(progress text, tool calls, errors, result summary) with the raw terminal one click
away; Codex and text runs show the native terminal.
A finding already sent or queued to an agent shows a copper send flag in place of its
checkbox (tooltip “Sent to <agent>” / “Queued for <agent>”) and a dimmed title;
select-all and ⌘A skip it. A sent one can still be picked again with Space or the
detail's **Select to send again**; a queued one cannot be selected until its send is
cancelled.
Keyboard: ↑/↓ focus, Space select, Shift+↑/↓ extend, ⌘A all in filter, Enter
opens the confirm step (and sends from it), 1–9 filter chips, Escape closes the
menu or confirm step then clears the selection. The selection count, breakdown and
Clear sit in the list header. Sending uses a floating split button in a strip
reserved below the detail (never covering content): the main part (“Send 2 to
Claude · impl”) is disabled with a tooltip until something is selected, and opens
the confirm step with the recipient, optional note, To fix / Context summary and
Preview message — sending is always two deliberate steps. The chevron opens a
keyboard-navigable menu: **Run in new agent** (starts a native agent of the
review's provider in the project's working directory, linked to the review, and
queues the findings until it is ready; disabled with the reason when the project
has no working directory) and the connected agents, choosing one sets the main
button's target. Existing recipients are only agents linked to the review or to
its PR (not through other items, not archived or in the Undermap), suggested
direct before via-PR and idle before working. A send result appears as a
dismissible notice above the button with View message, Open agent and, while
queued, Cancel send. The agent receives the full review as context
and the explicit list of findings to fix, with PR/branch/revision information and
the instruction to report fixes; it is told to push, open PRs or merge only when
that is already its workflow. An agent linked only through the PR gets a direct
context link. Idle agents receive it at once; working or stopped agents, and ones
held at a prompt in their terminal (shown as “Needs you”), get it
queued (durable in SQLite) and delivered when they become idle (AGENT-07c); queued sends can
be cancelled and fail visibly if the agent is archived, removed or sent to the
Undermap. Deliveries are journaled: an interrupted one is marked unconfirmed and
never pasted again. Finding states are open → queued → sent → fixed; the agent the
finding was sent to reports fixes with `workspace_report_review_fixes` (finding
ids, optional commit and note). The person can **Ignore** any finding and **Stop
ignoring** it, or **Reopen** one an agent reported fixed. An ignored finding is
stored as status `fixed` set by actor `user` (the stored value, the `mark`
operation's `status: "fixed"` argument and MCP names are unchanged); the latest
event's actor decides the wording. It reads “Ignored” in its row and detail,
“Ignored by you” / “No longer ignored by you” in its history and “N ignored” in
the roll-ups, and never as fixed or sent; `list` also returns the ignored finding
ids. Only an agent's report reads “Fixed” / “Fixed in <commit>” / “Fixed by
<agent>”. Sending, cancelling and overrides act for the person: MCP runs them only under MCP-ACT-01. Once
every finding that was delivered to an agent is fixed (reported by the agent, or
ignored by a person), the review item is marked done (`node.complete`, once; a person
may reopen it). Findings never sent do not hold it back, and a review with nothing sent
is never completed this way. The
map card (medium size) shows one pip per finding (solid open, hollow sent/queued,
striped fixed or ignored), counts by severity/kind and progress (queued · sent ·
fixed · ignored); critical or high bugs raise Needs me once
per run. With **Open findings on review cards** on (SETTINGS-REVIEW-OPEN-COUNTS), the card
also shows the open findings per severity as coloured numbers. A run that found nothing is a result, not a request: its card shows the
cue **No findings** (green check, stage done) in place of the summary and its
“Review ready” entry leaves Needs me; a later run with findings takes the cue away
again. A result that is only text (no output, an error) keeps the entry. The PR's
Connected reviews shows the same mix and progress. A text
review can be sent whole. A finished review's header has **Copy whole report**
(right of the title, also while the summary is collapsed): for findings it copies
one Markdown document — the PR title, repository/number/URL and reviewed head,
the summary, every finding most severe first regardless of the filter, each in
the per-finding Copy as Markdown format followed by its current state (Open,
Queued for / Sent to / Fixed by <agent>, Ignored), then the checked areas and the
tests note; for a text review it copies the saved Markdown unchanged. Like the
per-finding button it reads “Copied” for a moment, and a refused clipboard write
leaves it unchanged. A running review has no such button. The Needs me list and completion notices show no type
icons. There is no dismiss state, no split between agents and
no findings list on the PR view.

Freeze the initiating PR independently of the currently open view: request,
comparison, prompt, project and result link retain that source while navigating
or preparing simultaneous reviews. Desktop requests assert the clicked resource
identity; mismatched captures or source changes during revision retries fail
before launch instead of silently retargeting the review.

Each review or architecture request checks the PR out into
`comparisons/<requestId>/repository` (objects hardlinked from the shared
`git-cache`). Once an hour old, with no queued, running or uncertain job naming it
and no session running in that folder, the checkout and its `comparison.json` are
removed (checked every minute, at most every 30 minutes, only while background work
is allowed; never the cache). The request and result Markdown stay. A later request
on the same comparison captures the checkout again from the cache.

**PR-03 — Workflow review.** A third action posts exactly `/review` and watches the
repository's supported workflow. Persist trigger/run/job/result identities and
link the actual report. Reconcile uncertain POST outcomes before retrying. A green
job without a report is not completion; unrelated or ambiguous concurrent runs
must never be adopted. Watching retains its durable identity across closure and resumes reconciliation on
startup; closing the app does not cancel the remote workflow. The workflow file, its
review job and an optional failure text are settings, globally and per repository
(defaults `.github/workflows/review.yml`, job `review`, none); each request keeps
the values it started with. Tracking has two tiers, checked on the default-branch
workflow file before posting. **Exact**:
a top-level `run-name` carrying the trigger comment ID binds the run to that comment and
is preferred. **Timed**: without that run-name, the workflow must still run on new
`issue_comment` events and have exactly one review job with steps; the run is the
only `issue_comment` run whose review job started within ten seconds before to
three minutes after the trigger comment. Runs that skip the job do not count; runs still
deciding block adoption. A second started run, or another `/review` comment on the PR in
that window, fails as ambiguous with a link to the workflow runs; no candidate times out.
The report is the bot comment linking the adopted run, posted after the trigger, and is
accepted only once the window has closed. The review view labels timed tracking “matched
by time”. Any other workflow is unsupported with a specific reason and offers no post.

**Reports the workflow posts on its own (PR-03-ADOPT).** A review workflow also runs
without ACT asking: on a pull request event, or because someone typed `/review` on
GitHub. **Settings → Items → Workflow review → /review workflow → Show reviews the
workflow posts on its own** (`adoptReports`) shows such a review as the same Workflow review item, connected from
its pull request. It is on by default by the owner's decision, an exception to quiet
by default. The binding is the report itself, never time: a top-level comment by
`github-actions[bot]` on a mapped, open pull request that links exactly one workflow
run of that repository, its name in any letter case, names the run. When several bot comments link one run, the one
the report marker matches is the report; with none or several matching, nothing is
adopted. The run is adopted only when it is a run of the configured workflow file,
started by `pull_request`, `pull_request_target` or `issue_comment`, for this pull
request wherever GitHub names the run's pull requests, and its review job has started.
A finished run whose review job never ran is ignored for good; one still deciding is
read again later. Nothing is posted, and nothing about the job, the failure text or
the report marker differs from a requested review: a green job without a report is
still not completion. A run that a `/review` request tracks is never adopted a second
time, and no report is adopted while a request on that pull request is still looking
for its run. A pull request has one adopted item: a newer report replaces the older
one in that item, stops the older watch and raises “Workflow review ready” again (under
Earlier instead while **Keep automatic reviews out of Needs me** is on, SETTINGS-AUTO-REVIEW).
The newest report not yet dealt with is asked about first; when its run is not a
review of this pull request, the next older one is, and once one is shown or already
followed by a request, every older report is dealt with too. A report posted before
the review on the map never replaces it, even when it is first read later. Turning
the setting on, which includes the first start after an upgrade, records that moment
for every pull request mapped then: a report posted before it is never shown,
whenever it is read. A pull request added afterwards shows its newest report. The view says “posted by the workflow” where a requested review says
“requested with /review”, and has no review request link. Reports are found in the
pull request's own stored read (its 100 most recent comments), looked at once per
read in a pass every 15 seconds, so a report appears after the pull request is next
read; a report that cannot be decided yet, or whose provider cannot be asked, is
asked about again after a minute. A closed or merged pull request adopts nothing; a
reopened one shows its newest report. Running an adopted run again on GitHub is not a
new review: the watch follows the run while it is watched, and a finished one stays
as it was.

**PR-04 — Architecture explanation.** **Explain architecture** is one PR action
(context menu → Explain architecture → Claude, and Review → Explain architecture in
the PR view, beside the local reviews) on the shared
`pr.architecture` runtime action. It saves the isolated comparison (source account,
project, base tip, merge base and head) and then starts one read-only Claude session
next to the PR, connected from it, whose prompt asks for a components overview and
flow diagram published once as a private Claude artifact. Requests for the same
comparison reuse the saved capture and focus the live session instead of launching
again. Status distinguishes pending, prepared, launching, launched and failed;
reopening never restarts a launch. Agents may prepare and read status; launching is a
person's action. The resulting artifact is attached by CLAUDE-ARTIFACT, never by
parsing terminal or PR text, and never by labelling a local file as an artifact.
The first real publication is a supervised acceptance gate.

**CLAUDE-ARTIFACT — Claude artifacts on the map.** A `claude.artifact` item holds a
private claude.ai page: `https://claude.ai/code/artifact/<uuid>` or
`https://claude.ai/artifact/<id>` (exact host, https only, validated id; anything else
is a Web link). From URL, paste and drop create it; the same artifact URL always
resolves to the same item. When a table-managed Claude session publishes with its
Artifact tool, the session hook adds the card below that agent, linked from it and from
its source PR (an architecture run's PR, or the one PR the agent is connected to), with
the session and, for architecture runs, the head revision. The title is the publishing
call's title, else the published page's `<title>`, else `Claude artifact · <id prefix>`;
a person's rename is kept. The card is the host's to add: the agent guide tells agents not to add an artifact they published, an agent that adds it anyway is answered with the existing card (MAP-14) instead of a second one, and a publication seen after the agent added the artifact itself reuses that card. The service never fetches the page. Clicking opens the claude.ai page itself
inside the item view, in its own persistent session; the person signs in to claude.ai
inside the item once, kept apart from the app's session and across restarts. The page
is an embedded site page (`claude`, the only site the app embeds): it always starts on a
claude.ai page, without the app's preload or Node. It may move to other https pages, so a
sign-in through another provider comes back inside the item. A sign-in popup (Google's, or
claude.ai's own) opens in a small app window in the same session and reports back to the
page; other popups and anything that is not https go to the system browser. The page's
user agent leaves out the Electron and app tokens, since Google refuses embedded agents. The view keeps **Open in browser** in its header; the
menu offers **Open on claude.ai**. Both use
the system browser. Without a saved link the view is a small panel saying so.

**MAP-SELECT — Multiple items.** Shift-click toggles items in a selection;
Shift-left-drag on empty map selects a rectangle, also while a rail panel such as
Needs me or the Controls card stays open beside the map; a modal dialog blocks it. Drag any selected item to move
all selected items with their relative positions intact. Project moves include
members once; group movement retains membership. Escape or a plain background
click clears selection. Shared right-click actions apply atomically to the
selection; omit single-item settings. A plugin menu group may name a selection
form (`selection: { label, children }`): when every selected item has the group,
the selection menu offers it under that label with those children only, and a pick
runs the child once per item, each with its own toast and Open action. Pull requests
offer **Review selection ▸ Claude / Codex / Claude + Codex** this way (one review per
PR and provider with the provider's default model, the existing per-PR de-duplication;
`/review` is not offered for a selection because it posts to GitHub). A group child may
name other children of its group in `runs`: a pick then starts each of them as if it
had been picked, each with its own toast and Open action, for one item or once per
selected item. A pull request's **Trigger review** offers **Claude + Codex** this way
(`runs: ['review.claude', 'review.codex']`), between Codex and /review.

### Checkly On-call

The built-in item family `checkly-oncall` (my on call shift, the alerts that page me,
open incidents, acting on an alert, and an agent that investigates each alert) is
specified on its own page: [checkly-oncall.md](checkly-oncall.md). Its rules carry
the ids `ONCALL-…` and are part of this specification. That page also records which
of its build slices are live.

## 7. To-dos

**TODO-01:** Support to-do items on the map and a movable left overlay. Checklist
rows offer Archive instead of Remove. Keep text, completion and attachments when
archiving; restore/delete them only from Archive. Editing an archived checklist
must not implicitly restore it. Overlay
rows are one line with small linked-item indicators on the right. Attach existing
items/projects by drag-and-drop from the map. A compact link button in the
overlay header opens an on-demand keyboard-accessible item/project selector, then
lets you choose an existing to-do or create one. Hide the selector until requested;
omit the old “Attach any item or project” text and top “To-do 3” control. A single linked-item indicator takes you directly
to that item on the map, without opening its full view. Multiple links widen the
overlay into a separate linked-items area; keep to-do rows one line and never
insert a reference list into a row. Selecting a reference returns to the normal
overlay width and reveals it on the map. Keep detachment accessible for both
single and multiple references. Archived/unavailable references explain why
they cannot be revealed rather than silently opening nothing.

The overlay has a bottom-right pixel resize grip. Drag adjusts width and height;
arrow keys resize by 10 pixels (Shift: 40), Home restores defaults and Escape
cancels the active resize. Keep it within the viewport, retain scrolling, remember
preferred bounds across restart, and preserve its 40-pixel collapsed icon. Resizing
must not move graph items or trigger auto-hide. Linked-item areas still expand
beside the task rows.

**TODO-02 (TODO-12):** The list sorts by when, not where; a
to-do's project is a small chip on its row in the project's neighbourhood colour,
and a row without a project has none. A map to-do's project is its membership; a
free-standing checklist row has a project only if all its attached references
resolve to one unambiguous project. **Group by project** in the sheet header (off
by default, remembered per view like other view preferences) splits Next and Later
into project sub-groups again, No project last. Project moves, lifecycle changes
and completion update the same underlying records, not copied tasks.

**TODO-03:** The overlay title is a plain label; the list closes by the rail sheet's
shared X (MAP-21), not a control of its own. Row actions (detach, archive) form one cluster of
pixel icon buttons with tooltips, shown on row hover or focus; the attachment
chip shows the item on the map. The add button is a pixel control that lights up
when the draft is non-empty, and an empty list explains how to add a to-do. Auto-hide is on by default: pointer
exit collapses after a short grace period, and resting the pointer on its
persistent icon for about 250 ms reopens it; a pointer that keeps moving along the
rail opens nothing. Every rail slot uses the same click: click opens and pins
(auto-hide off, pinned plate shown), clicking the pinned open slot closes it and
turns auto-hide back on; keep the list open after pointer exit while pinned. The pin is not
remembered: after a reload or restart the list is closed and unpinned like every other rail tool,
and any way of closing it also unpins it (MAP-21).
Collapsed width is only the icon box, with a quick animation. Preserve position,
draft text and scroll. Do not collapse during an active drag or text/keyboard
interaction; pointer activity ends keyboard navigation protection without
interrupting an active editor. Reduced-motion preferences are respected.

**KEY-01 — Workspace shortcuts.** T toggles the to-do overlay open/closed. Use a
shared catalog/dispatcher so more shortcuts can be added without independent
ad-hoc key listeners. Ignore consumed/repeated/composing events and unmatched
modifier combinations. Text inputs, selects, editable content, terminals, dialogs,
menus and active drags retain their keys. Shortcuts are scoped to this app view,
not registered globally with macOS. Provide accessible shortcut labels and focus
navigation for keyboard-opened controls.

**TODO-04 — Click to edit text.** A single click on a to-do's title edits its
text directly in place, both on its map bubble and in the to-do overlay. Do not
open an expanded item view or separate editing panel for this action. Enter or
leaving the field commits the change; Escape cancels and restores the original
text. Apply normal title validation, retaining the draft with a visible error if
saving fails. Save through the shared commands so map and overlay show the same
value after reload, preserving identity, position, membership, links and completion.
Distinguish clicking text from holding/dragging the item: a drag must not start an
edit, and text selection/input during editing must not move the map or item.
Keep completion/link controls independent, provide keyboard access to editing, and
prevent overlay auto-collapse while its text editor is active.

**TODO-05 — Simple task rows.** To-dos contain task text only, with no Notes field
in creation, settings or agent-facing discovery/context. Keep historical saved
notes untouched for compatibility, but do not surface or inject them. Use an empty
checkbox for unfinished tasks and a checked box when done, including map bubbles
and linked-item indicators. Completed to-do bubbles retain visible, editable task
text in a shorter shaded row rather than becoming icon-only. Their connections
remain hidden until hover/focus; reopening restores the normal row. Other item
types retain their existing compact done appearance. On a map to-do card the
checkbox is a real control (`role="checkbox"`, `aria-checked`, named “Mark done” /
“Mark not done”, 29 world-px target over the 23 px glyph): clicking it or pressing
Space while it has focus marks the item done or reopens it with the same
`node.complete`/`node.reopen` command as the context menu, without selecting,
opening, editing or dragging the card. Types opt in with
`appearance.completionToggle`; at icon-only far zoom the glyph is not a control
(MAP-23 click-to-fly applies).

**TODO-06 — Existing items as tasks (TODO-12).** Linear offers
Turn into todo and Remove from to-dos. Keep the original ticket, provider identity,
view, links and project. One row per ticket under Linear's own name: the row shows
the ticket's title without its identifier, an identifier chip that shows the item
on the map, and its Linear state as a read-only chip from what the app already
reads. Ticking the row is the list's own (`todoDoneAt`): it moves the row to Done
and never writes to Linear, and the map card is not marked done. When Linear
reports the ticket done (RES-04) the row ticks itself and can only be reopened on
the map. The generated Haiku action title is no longer created or shown; labels
saved earlier stay stored, unused. Provider titles remain read-only in the
overlay. Archive hides it, restore returns it, and removing it from the list never
deletes or archives the ticket.

**TODO-07 — Manual order (TODO-12).** Drag a row by its grip
anywhere: within Next or Later, between Next, Later and Done, and from the From
Linear inbox into Next or Later. While dragging, the row already shows at its
prospective position (Done highlights as a whole); save only on drop; a cancelled
drag, or one that leaves the list, restores the saved order. On a focused row
Alt+↑/↓ (and plain ↑/↓ on its grip) move it within its group; with Group by
project on, past its neighbours of the same project. Order survives edits,
completion, archive/restore and restart; moving a task in this list never changes
its project. Project heading grips are gone; project groups keep the projects'
saved order and No project remains last.

**TODO-08 — Drag tasks onto the map.** A row's drag grip also places the task on
the map at the drop location, from any group. Existing map/provider items move
without duplication, as if dragged there on the map: while the row is over the map
the item itself follows the pointer with collision placement and the target
neighbourhood highlights (“Move to …”); a drop inside another project's
neighbourhood transfers it, and a drop in empty space or its own neighbourhood
keeps its project (a floating item near an outline attaches, as on the map).
List-only tasks show a dashed ghost of a to-do at the pointer (“Add to …” or
“Place on the map”) and become a single map to-do, retaining text, completion,
order and attached-item links; a neighbourhood drop assigns that project, an
outside drop makes it floating. Items under the pointer never take the drop as
text. The overlay continues showing that map task. An item that went to Undermap
meanwhile is refused with “This item is in Undermap. Bring it back to show it
here.” Invalid/cancelled drops preserve the original task.

**TODO-09 — From Linear inbox for assigned tickets (TODO-12).** Every open Linear ticket assigned to a connected account whose status
the settings select (state type triage, backlog, unstarted or started; most
recently updated first, at most 100) waits in the **From Linear** inbox at the top
of the to-do list instead of becoming a to-do. The inbox appears only while it has
tickets, is folded to its count by default (Show / Hide), and is not in any
project: nothing is placed on the map, Needs me is never raised, and the rail
badge does not count it. Each ticket shows Linear's title, an identifier chip that
opens the ticket in the browser, its Linear state chip and, if it has one, its
project chip, with **Next**, **Later** and **✕ (Not for me)** buttons; there is no
checkbox. Taking it (a button, N or L on the focused row, or dragging it into Next
or Later) makes it a to-do there. Ticking a ticket through a command takes it into
Next and completes it; a person's edit of one takes it into Next. **Not for me**
hides it, with Undo, until the ticket changes: a different title or Linear state,
or an assignment change (it leaves the list and returns). A settings change is not
a change of the ticket. The ticket travels with the taken to-do as a pending
attachment and becomes a Linear ticket item linked to the to-do when the to-do is
placed (TODO-10 or a TODO-08 map drop); that to-do then follows the ticket's Done
(RES-04).

The import reads on app start, about every two minutes, when its setting is turned
on, and on a manual provider refresh (Settings → Connections, `connections.refresh`).
It is one fixed read-only query through the Linear allowlist and uses the account's
request budget. The query asks for state types and priorities by name from two fixed
lists, never by exclusion, so completed, canceled and duplicate tickets and any
state type Linear adds later are not requested, and the client drops them again
when a page contains one; a rate limit or failed read is recorded silently, delays the next
read (a provider cooldown also holds back a manual refresh) and changes nothing.
One to-do per ticket, ever: a per-connection ledger remembers every ticket handled
in its current assignment. No to-do is created when the ticket already exists
anywhere as a Linear item (any project, done, archived, Undermap; by issue id under
any account, by identifier for the same or an unbound account) or as an imported
to-do, and none is created again after the to-do was sent to a project, archived or
deleted from the archive. A changed Linear title or state updates every ticket in
the inbox and the ticket a taken to-do still carries; a taken to-do keeps a title
the person changed. When a ticket leaves the list (unassigned, completed,
canceled, marked duplicate, or left out by a status or priority the settings no
longer select) and it still waits in the inbox untaken, it is removed without a
trace; a dismissed one goes too when the ticket itself left, and is held while
only the settings left it out. A taken or sent to-do stays as it is. Removal does
not distinguish completed from unassigned: it costs no extra read, so a taken
to-do that is still list-only does not tick itself; a ticket on the map mirrors
Done through RES-04 and the to-do placed with it follows. A ticket removed this
way comes back to the inbox when it returns to the list (reassigned, reopened, or
its status selected again). A to-do the person deleted from the archive stays
dismissed while its ticket is assigned and through any change of the settings; it
is forgotten only when the ticket itself leaves the list under unchanged settings.
Only a list cut off at the 100-ticket cap adds tickets but removes none; a
narrower selection is a complete list.

**GitHub issues** come into the same inbox the same way, from GitHub's assigned list
(the read assigned pull requests already make, keeping its issues: open, newest
update first, at most 100), once **Settings → Items → GitHub issue → Assigned
issues → “Show my assigned GitHub issues in the to-do inbox”** is on; it is off by
default, so connecting GitHub adds nothing to the inbox by itself. A ticket shows
the issue's title, a “repo#N” chip that opens it and the state chip Open; its key is
`owner/repo/issues/N`, and an issue already present as a GitHub issue item under any
account is not imported. Every other rule above holds unchanged; there is no status
or priority selection. The inbox is named after where its tickets came from: **From
Linear**, **From GitHub**, or **Assigned to you** when it holds both.

**Settings → Items → Linear ticket → Assigned tickets** has “Show my assigned
Linear tickets in the to-do inbox”, on by default. Turning it off stops the reads
and leaves every existing to-do and inbox ticket alone. Under it, unavailable while
the switch is off:
**Ticket statuses that go to the inbox** with the checkboxes Triage, Backlog, Todo and
In progress (Linear's state types triage, backlog, unstarted, started), all checked
by default, also for settings saved before the choice existed; completed, canceled
and duplicate are not offered and are refused when saved. With none checked nothing
is imported, existing to-dos stay, and the row says so. **Minimum priority** is Any
(default), “Urgent, High and Medium” or “Urgent and High”; tickets without a
priority are imported only with Any. Saving a changed selection reads at once. While no Linear account is connected the section
shows a “Linear is not connected” row pointing at Connections; nothing else reports
the missing connection.

**TODO-10 — Send to project.** Right-clicking any to-do row in the list offers
**Send to project ▸** with the map's projects in to-do-list order; the map menu of
a to-do card or of an item kept in the to-do list offers the same move as **Move to
project ▸** (MAP-26), its only such entry. Archived projects and
projects in Undermap are left out; the project a map to-do is already in is checked
and unavailable; with no project the submenu says so. Sending moves the to-do and
its attached items (linked items on the map; projects, archived items and items in
Undermap stay) into the project as one block: items that shared the to-do's project
keep their layout around it, the rest stack below it, and the block lands on the
first clear spot beside the project's items (right, below, left, above, stepping
outward) or on an empty project's anchor, never inside another neighbourhood and
without moving anything else. Links are kept. A list-only to-do becomes a map to-do
there; from the inbox this also creates the ticket item, read from Linear at once
(sending is a way of taking it). Dragging a row onto a project group in the list
no longer sends it: with Group by project on, a row stays in its own
project's group. From the list the camera does not move; from a card the view follows (MAP-26). The
shared `todo.send` command does the list's part for the app and for agents through
`workspace_apply`, with the same block placement as `nodes.send`.

**TODO-11 — Context.** Every to-do can carry context: plain text
an agent or the person writes for whoever picks the to-do up later. It belongs to
the to-do, not to its writer, and stays when the agent that wrote it is stopped,
archived or deleted, when the to-do is reordered, completed, archived or sent to a
project (TODO-10). Up to 8,000 characters; control characters are removed, line
breaks and tabs kept; Markdown is kept as text and never rendered; empty means
none. Checklist to-dos keep it on the to-do (`context`, `contextBy`, `contextAt`),
map to-dos on their node (`todoContext`, `todoContextBy`, `todoContextAt`), and a
list-only to-do that becomes a map to-do takes it along; data saved before this
reads as no context. The host records who last wrote it (user or agent, with the
agent's id and its title at that moment) and when; a caller cannot set either.

Agents write it through `workspace_apply`: `todo.save` takes `context` (a save
without it keeps what is there, an empty one clears it), and `todo.context`
`{ id, context, mode }` sets it on an existing to-do, where `id` is a to-do id or
`map:<nodeId>`, `replace` overwrites and `append` adds the text after a blank
line. An append that would pass the limit is refused and changes nothing.
`todo.context` needs no `expectedRevision`. Agents read it in `workspace_read`,
and `agent.context` lists, under `todoContext`, the context of every to-do
attached to the requesting node. The guide asks agents to leave the reasoning,
links and next steps there.

In the list the context is hidden. A row whose to-do has context shows one small
pixel glyph with the tooltip “Has context · written by <who> <when>”; clicking
it, or **Show context** in the row menu, opens the text under the row: plain,
wrapped, selectable, scrolling inside a fixed maximum height, with “written by
<who> · <when>” beneath. **Edit** turns it into a text field with Save and Cancel
(Escape cancels, Cmd/Ctrl+Enter saves); the list does not auto-hide while it is
open for editing (TODO-04). **Clear** asks once, in place, before removing it.
The row menu offers Show context / Hide context, Add context… when there is none,
and Clear context. Everything is reachable by keyboard and named for assistive
technology; reduced-motion preferences are respected. The text never appears in
the collapsed row, on the map card, in Needs me, in notifications, in search or
in logs.

**TODO-12 — Next and Later.**
The to-do sheet shows, top to bottom: **From Linear** (TODO-09; only while it has
tickets, folded to its count), **Next**, **Later** and **Done** (folded to its
count; Show / Fold). Each heading shows its count; the header says “N next · M
later”, and the rail badge counts only the tickets waiting in From Linear to be
taken (not Next; tickets marked Not for me do not count, and an empty inbox shows no
badge). A new to-do from the
list, the map or an agent goes last in Next. The project is a chip on the row
(TODO-02), in one fixed column at the row's right edge so projects line up down the
list (a row without a project keeps the column empty); links and attachments sit
just left of it, and the title takes the rest and truncates. Group by project
restores project groups inside Next and Later, whose rows drop the column.

Rows move freely (TODO-07). Keys on a focused row: **N** to Next, **L** to Later,
**Space** done / not done, **Alt+↑/↓** within its group; fields, editors, menus and
the context panel keep their keys (KEY-01), and the keys never reach the workspace
shortcuts (N is Needs me elsewhere). Moving between Next and Later never changes a
row's project; reopening a done row returns it to its horizon where it was.

Done gets out of the way: ticking moves the row into Done with an **Undo** toast.
Done rows go to Archive automatically, the same way Archive works from the list
(restorable; an item kept in the list only leaves the list), a number of days after
they were ticked or last touched, whichever is later. **Settings → Items → To-do →
To-do list** has “Move done to-dos to Archive after” with 1 day, 3 days (default),
7 days or Never. Done shows newest first and says when its rows go.

Next has a soft limit: above five open rows it says “Next is getting long.” with
**Move the oldest to Later**, which moves the row untouched longest (among rows
touched together, the lowest) to the top of Later. There is no hard stop.

Later ages: a row in Later that no person has edited, moved, ticked or given
context for 30 days shows its age as a small chip (“34d”). The Later heading's
menu offers **Archive rows untouched for 30 days**. Provider imports and the
service's own sweeps never count as a touch.

Agents file with `todo.save`'s optional `horizon` (`next`, the default for a new
to-do, or `later`); a save without it keeps where the to-do is. `todo.move { id,
horizon: next|later|done, index? }` moves or ticks a to-do and `workspace_read`
shows each to-do's horizon; tickets imported from Linear read as `inbox` until
taken. Existing identifiers and commands keep working; `todos.reorder` accepts the
rows of one group.

Schema 25 files a workspace saved before this once: every open to-do goes to Next
in the order the grouped list showed it (Triage first, then projects in list order,
then No project); a Triage to-do still exactly as imported waits in the inbox; a
touched one becomes a Next to-do; done rows go to Done, keep their completion time
and count their wait for Archive from the upgrade. Nothing is deleted.

**STANDUP-01 — Standup report.** On (`STANDUP_ENABLED` in `packages/core/standup.ts`; off
removes the Actions slot, the Settings section and background digests).
The rail's **Actions** slot (MAP-21, above Settings, key 6) opens the item menu with one
entry, **Standup report…**, which opens a floating panel like Settings. The report tells
what the person did, written in the first person, as stories: a short title, 1–4
one-sentence bullets (what was looked into, found, changed, where it stands) and evidence chips under them. A
chip shows its item on the map when it is there (also below), else opens its URL with
the app's external-link opening.

**Ranges.** Exactly three, in local whole days: **1 day** (yesterday and today so far),
**7 days** (the seven days before today and today so far) and **Last week** (default;
Monday 00:00 to Monday 00:00 of the previous calendar week). Midnights come from the
calendar, so a DST change keeps whole days.

**Background.** Closing the panel does not stop the report: the service finishes it, and
the panel says so while it runs ("You can close this panel: the report keeps going and is
here when you come back."). Reopening picks up the run still going, or the report finished
today, with its range and rewrite instruction, instead of asking again. Choosing another
range or rewriting starts a new report as before.

**Shape and detail.** Done · Blocked · This week (default) or By project, which groups
stories by project and keeps This week last. Brief shows a title and one bullet. **This
week** is an outlook of what is still open (ongoing stories, my open PRs waiting for
review, review requests, open to-dos, reminders due this week, items that need my
decision) and is left out entirely when nothing is open. Each story has a checkbox;
**Copy for Slack** (primary) and **Copy Markdown** copy only ticked stories in the shape
and detail shown: a heading, group headings, a blank line between stories, one bullet
per line and the evidence as Slack `<url|label>` or Markdown `[label](url)` links.

**Digests.** A digest is stored per (agent session, local day) and per (PR, local day it
changed) with its text, evidence, model, input fingerprint and time (schema 24). Claude
Haiku writes 3–4 lines (asked / found / changed / state; a longer answer keeps its first six
lines, each at most 300 characters, rather than being lost) from one day of a Claude
conversation on the table: my prompts, Claude's text replies, tool names and short tool
errors, never thinking or raw tool output; secrets are redacted before sending and again
before storing, and the input is capped at 24,000 characters (the day's first lines and
its latest). PRs I authored or reviewed in the range are read from GitHub with GETs only
(search, the PR, its commits and files), including PRs never on the map; merged-by comes
from the PR. Codex conversations are not read; the report says so when the table has
Codex items. Transcript text never reaches the renderer. Unchanged input is never
digested again; a failed attempt is retried after six hours at the earliest.

**When.** In the background every five minutes, one conversation day at a time for the
14 days before today, then yesterday's PRs once a day; background digests leave four
requests of the hourly and daily allowance to the other AI helpers. Opening the report
digests what is missing or changed in the range, today included, four at a time (pull
requests too), showing what it reads (“Reading 2 conversations…”). A first 7-day report
of about 80 digests takes about three minutes.

**Composition.** One Claude Sonnet call per open, range change or rewrite returns JSON
(`stories`, `outlook`; validated), at most 12 stories and 8 outlook entries; its input
holds up to 200,000 characters, so a full week's digests and facts fit, and only past that
are the oldest digests left out (the report says how many). A story longer than the panel
shows (title, bullets, evidence) is shortened, never the whole report lost. A story citing an evidence id that was not in the
input is dropped and the report says how many; no story is shown without evidence.
Reports are cached by range, digests, facts, instruction and model. A rewrite
instruction (at most 500 characters) composes again from the same inputs.

**Facts and AI off.** Stored facts go in as evidence without a model call: to-dos done in
the range (checklist to-dos record `doneAt` from now on; map to-dos use `completedAt`),
open to-dos, reminders due this week, finished rollout validations, review findings
fixed or reopened, Linear tickets on the table, my open PRs from the GitHub inbox cache
and items that need my decision. **Settings → AI features → Standup digests** (on by
default) governs every standup model call. Background digests count in the shared request
limits and leave headroom for titles and summaries; a report I ask for spends from its own
allowance, **Standup report requests** (default 150 per report: one digest per unread
conversation or PR day, plus the report). When it is off, the allowance is spent, or Claude fails, the report lists the facts in the same
groups without bullets and states why. MCP does not expose the report.

## 8. Extensibility and delivery criteria

**EXT-01:** A resource plugin provides versioned definition/schema, appearance,
creation/URL recognition, relationship capacity, optional context/actions,
backend connector and frontend views. A new plugin can use default views and
forms. No edits to graph, project, command or MCP transport logic are required.

**EXT-02:** Credentials stay in the backend/OS credential store. Missing or newer
plugins preserve their saved records with an unavailable placeholder. Migrations
must be explicit and tested. Run declared forward data migrations in the sole
workspace writer before serving commands, with a private backup and atomic batch
per plugin. Preserve resource/node IDs, account bindings, links, layout and jobs.
Invalid results or provider identity collisions leave the original records intact
and unavailable; missing migration paths and downgrades never rewrite data.
Plugins are trusted code with the same host services as built-in item types.
Load bundled packages and packages the user installed from git: each pinned to a
commit, approved by the user per package and commit, verified before loading, and
declaring its surface in `act-plugin.json` (item types, account types, runtime
operations, MCP tools, settings, contributions to other types, guide text, styles).
A package registers nothing it did not declare, and its identifiers stay in its
namespace unless listed as legacy ids. Agents can never install, update, enable or
remove plugins.

**EXT-03:** Settings → Plugins installs a package from a git URL and ref with the
user's own git. A release is `act-plugin.json`, a prebuilt `dist/` and
`act-plugin.integrity.json` (sha256 per file) committed on the tag; nothing runs
before approval. The review names the exact commit and lists what the package adds;
approval is "Trust and install" for that commit only, and every update shows the
replaced build and the change in contributions and asks again. Every released file
is verified at install and on every load; any mismatch, incompatible API range,
identifier clash, throwing or slow (over 5 s) activation turns only that package
off with its reason, and its items stay as placeholders. Repeated runtime failures
pause a package for a few minutes. Turn off, roll back to one of three kept
builds (offline), remove (code deleted; items, links and settings kept) and
reinstall apply by restarting the workspace service and reloading the window,
without stopping sessions. A development folder can be approved and loaded in place
without an integrity file, labelled Development. Trust is full: installed code has
the app's access, so consent and pinning are the only safeguards.

**EXT-04:** A package may ship settings presets: values for another package's
declared settings. Each preset (by id) applies once per workspace when its package
loads (the service start after install, turn on or update, or any later start that
has not applied it yet), to each target setting that is unset or still at its
declared default. A value the person changed is never overwritten, and a preset is
never applied twice, even if the person later sets a value back to its default. A
preset whose target package is not loaded waits for a start where it is; values its
target refuses are skipped and logged. Removing the package leaves the applied
values. Workspaces that got a preset under the earlier rule (settings saved before
package settings existed) do not get it again.

**EXT-05:** An install link `act://plugins/install?source=<git URL>&ref=<tag or
commit>` opens the app (bringing the window forward), Settings → Plugins with
the install-from-git form filled in, and starts the normal fetch and review. The
link never installs: the review (commit, integrity, what the package adds, the
trusted-code notice) still needs the person's explicit approval. Only
`plugins/install` is accepted, the source must be an `https://`, `ssh://` or
`git@host:path` repository the install form accepts (no local paths, no
credentials), the ref is optional and checked like the form's ref, and the link
may carry nothing else; anything else is refused with a visible notice. The link is
handled by the desktop app only; agents and MCP cannot trigger it.

**UPDATE-01 — Updates follow release tags.** A release is a tag `vX.Y.Z` of the public
repository; `package.json` carries the same version and the app reports it. The workspace
service looks up the app's newest release tag (the GitHub tags API, without credentials)
and, for every git-installed plugin pack, the newest tag of its source (`git ls-remote
--tags` with the person's git) once a day while **Settings → General → Check for updates
daily** is on (default on); **Check now** looks at once. A test run never reaches the
network: it reads the tags URL the test names, or nothing. The window shows a newer
release as an info notice in the notice corner, "<name> vX.Y.Z is available", until the
person opens it or closes it; a closed notice stays closed for that version only
(`view.dismissedUpdates`), a newer tag is offered again. For the app the notice opens
Settings → General, whose About section shows the running version, the newest release,
when it was checked or why it could not be, and the update command. A packaged macOS app
installed by the Homebrew cask (its executable inside `/Applications/Agentic Crafting Table.app`
and an `agentic-crafting-table` entry in `/opt/homebrew/Caskroom` or `/usr/local/Caskroom`,
decided by the main process) says “Quit the app and run `brew upgrade --cask
agentic-crafting-table`” and keeps **Check now**; the app never runs `brew` itself. A
packaged app that was installed neither from a checkout nor by the cask, such as one
downloaded from a GitHub release, offers **Download** instead, which opens that release's
page, and names the releases page while no newer release is known; for a pack it opens
Settings → Plugins with the pack's source and new tag filled in for the usual review.
Nothing is downloaded or installed by the check. `npm run update` in a checkout refuses
while the app runs or tracked files have local changes, fetches tags, checks out the
newest release (detached), then `npm ci`, `npm run package`, `npm run install:local`;
`--dry-run` prints the plan. It fetches from the remote that `git config act.updateRemote`
names, else from a remote whose URL points at the public repository in any spelling (https,
ssh, `git@github.com:`), `origin` first when several do; the remote's name does not matter.
Without one it refuses, listing the remotes with the command that adds the repository and the
setting that picks one of them (a mirror, say). A step that fails says which step, what is
known about why (git's own message for a failed fetch, the exit status otherwise), whether the
checkout moved, and what to do next; Settings → About shows that text, not a stack trace. Builds without a release version (`dev`) are never offered
an update.
When a newer release is available and the app runs from the checkout it was installed into
(`<checkout>/release/mac-arm64/Agentic Crafting Table.app`, with `.git` and this `package.json`),
**Check now** becomes **Update and restart**, and the notice reads “Update from Settings → General”.
It first asks the person's login shell for `node` and its PATH; without them it does not quit and
says why in About. Then it quits through the normal close path (the warning about active sessions,
Cancel leaves nothing running); only after both services have drained it starts
`scripts/update-restart.mjs` from the checkout with that node, detached, logging to
`logs/update-restart.log` in the app data folder; if it cannot start, the failure is noted and the
app relaunches. The script waits until nothing runs from the installed or staged app (2 minutes at
most), runs `npm run update` with its usual refusals, rebuilds and installs when an earlier run left
the checkout on the release without installing it, and succeeds only when the installed app carries
that version; then it opens the app. Every run, once the app has quit and before
`npm run update`, the script creates and verifies a workspace backup (`docs/workspace-backups.md`) in
`before-update-<UTC yyyymmdd-hhmmss>` inside the folder that **Backup folder before an update**
(`updates.backupDirectory`, a full path, shown only in a checkout install) names, or
`<app data folder>-backups` while it is empty, which About shows; the folder is created if missing. It retries for at most a
minute while the services or sessions are still stopping. It then keeps the newest three
`before-update-*` folders there, leaving any other folder alone; a failed removal is only logged.
A backup or verification that fails stops the run before anything is updated and is reported like
any other failure. A failure is written to
`update-failure.json` in the app data folder; Settings → About shows it as an alert until a later check
succeeds, which deletes the file.
While an update runs, from either entry, it keeps `release/update-running.json` in the checkout. An app
opened from that checkout in the meantime says it is updating and quits after a few seconds, and the
installer waits up to 15 seconds for running processes to leave before it refuses. A mark whose process
has ended, or older than 30 minutes, is ignored.

**QUALITY-01:** The same validation controls UI, MCP and provider-originated writes.
Persist before announcing success. No duplicated processes/comments on uncertain
retries. Test genuine pointer/keyboard flows, persistence and process boundaries,
not only helpers or screenshots. Offline operation retains local work and exposes
stale provider observations without fabricating current status.

Local installation preserves the installed app directory's identity and workspace
data. Record update intent before replacing Contents, refuse concurrent installers
and live app/service processes, and recover interrupted replacement on retry before
validating installed metadata. Retain the prior build; a completed activation stays
installed. Recovery must also work without a staged build and refuse unfamiliar
or redirected files instead of guessing which backup to restore.
An identical verified app must not create another installed copy or rollback build.
On macOS, `npm run install:local -- --applications` installs the staged build over
`/Applications/Agentic Crafting Table.app`, where the Homebrew cask installs it, with the same
guarantees; it also refuses while the app runs from the checkout's installed copy. Its journal,
private staging copy and rollback builds stay in the checkout's `release/mac-arm64`, never in
`/Applications`. Linux and Windows refuse the flag. A later `brew upgrade --cask` puts the
release back over it.
Compare contents, executable modes and symlink targets rather than version alone.
Capture that inventory before verifying the staged app and confirm verification
did not change it. Before activation, compare the private copied bundle with the
same inventory; a concurrent source rebuild or altered copy must abort before
replacing the installed app. Preserve earlier rollback copies and permit retry
after staging is stable. Recheck that the app is stopped after the copy comparison.
Before staging a changed build, require enough available destination-volume space
for its copy and filesystem overhead; refuse clearly without deleting backups.
Interrupted-install recovery runs before this capacity check.

Explicit offline backups preserve the graph, recordings, recovery checkpoints and
owned launch/review files together. Refuse live service/session owners; verify
committed SQLite data, versions, file hashes and paths before preparing a separate
recovery copy. Never overwrite the current profile or resume work during copy
preparation. Keep native conversations, credentials and IPC tokens outside the
bundle. Recovery activation at the original path is an explicit operator step;
normal startup recovery may resume saved sessions afterward. See
[workspace backups](workspace-backups.md) for scope and remaining acceptance.

**QUALITY-02 — Performance diagnostics and regression gates.** Keep bounded,
local timing/count measurements for foreground terminal frame intervals, renderer
stalls, output reads and xterm consumption, resize fitting, input delivery and
unnecessary rendering. Settings exposes current measurements, reset, slow-budget
indicators and a downloadable report with no terminal content, prompts, paths or
session identities. No remote telemetry is required.
Delivery diagnostics include the unread recording chunk count after consumption
and sequence gaps. A quiet or caught-up terminal is not proof that a provider has
finished its response; do not auto-submit, interrupt, retry or declare completion
because output stops. Preserve partial output for inspection and continuation.
Use repeatable synthetic workloads through the real desktop/PTY path to establish a baseline, fix measured
bottlenecks and gate regressions in normal CI. Cover sustained ANSI updates,
multi-megabyte bursts, input-to-visible-echo latency, history replay, idle/hidden
views, and terminal/session continuity. Track reports on successful and failed CI
runs; document budgets, fixture and hardware with the evidence. Measurements are
diagnostic evidence, not a claim that every native CLI workload is equally fast.

**QUALITY-03 — Unobtrusive automated checks.** Isolated Electron tests, including
packaged smoke tests and session restarts, run with hidden windows by default.
They must not steal desktop focus or add a macOS Dock entry. Preserve screenshot,
keyboard/pointer, terminal and performance coverage; provide an explicit visible
debugging mode. Normal app launches retain their window and Dock behavior.

A requirement is met by the production app, not by the HTML reference simulating
its outcome.
