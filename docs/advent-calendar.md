# Advent calendar

The full specification of the Advent calendar and its 24 gifts. `docs/specification.md` (ADVENT-01 … ADVENT-06) holds the
calendar's core rules: the door list, the season, what is kept, and how gifts are switched off. This document fixes the look
and the behaviour of the calendar on screen and of every gift. Where the two differ, this document is newer and the
specification is brought in line in the same change.

## 1. Rules for every gift

**ADVENT-G1 — Tame.** No gift moves, sounds or shows before its door is opened. Motion is slow, sparse and stepped
(`steps()`), in whole pixels. Nothing a gift draws covers text on a card, changes a hit area, a focus ring, a layout or the
meaning of a colour.

**ADVENT-G2 — Reduced motion.** While the system asks for reduced motion every gift is still: no falling, walking, trail,
flicker or twinkle. Each gift says below what it shows instead.

**ADVENT-G3 — Where gifts show.** Gifts that draw on the map draw nothing on the Undermap and nothing while an item is open,
unless the gift says otherwise. They stop while the window is hidden.

**ADVENT-G4 — In effect.** An appearance gift is in effect while the calendar is on and in season, its door is opened this
season and its switch is on (ADVENT-06). Out of effect it draws nothing and changes nothing; what the person made with it
(an item, a colour choice, a reminder) is kept and comes back when it is in effect again. An item a gift brought that is
not drawn takes no part in layout: it is no obstacle to a move, a drop or a new item, Clear overlaps neither moves it nor
moves anything away from it, map search and Recently opened do not find it, and it is never a plot member the map shows nor part of a selection, so Select items, Leave plot, Send to Undermap, Archive or Delete never act on it; it is kept in the data as it was (the
service leaves out the item types `adventUndrawnTypes` names, through the map layout's `undrawnTypes`). When such an item is drawn again, the first time each season and whenever its gift is switched on again, it moves itself to the nearest clear spot (`node.place`); the person's items that were put where it stood stay where they are. An item type a gift brings is
offered, and shown in Settings → Items (new item shortcuts, menu order, sizes, its own page), only while its gift is in
effect.

**ADVENT-G5 — Colour.** Every colour is a token with a light and a dark value. The Advent roles are one set,
`--act-advent-*`, listed in `docs/design-tokens.md`. No gift uses amber or yellow: amber is for Needs me. Stars are silver
and lights are red, green, blue, violet and warm white.

**ADVENT-G6 — Pixels.** Art is pixel art in the grid of its surroundings: 2 px a pixel beside the working animals and on
the map at 100 %, 12×12 glyphs for item types and window headers, 8×8 for small marks. Sprites are rows of letters with a
palette of tokens, like `grazing.ts`. No emoji, no Unicode symbols as icons.

**ADVENT-G7 — One gift window.** Small gifts (poem, games, stretch, fortune cookie) open in the gift window: the app's
floating panel, centred over the map, 320 px wide (340 for the poem), height by content, never resized. Header 40 px: the
gift's 12×12 glyph in the accent colour, its title, a `Day NN` chip, a pixel close button. Body padding 12 px; game surfaces
sit in sunken wells; one status line under them. Optional footer with 26 px buttons, quiet secondary and accent primary.
The header drags the window. One gift window at a time: opening another replaces it. Escape or the close button closes it
and focus returns to where it was opened from; when that is gone (a menu entry, the sheet's Start), to the sheet's selected door while the sheet is open, otherwise to the present. The sheet itself gives focus back to the present the same way. A gift window never takes the open-item view.

**ADVENT-G8 — Opening again.** Every opened door stays reachable from the calendar sheet (ADVENT-C3): an activity's Start
button starts it again, an appearance gift shows On with Turn off.

**ADVENT-G9 — Free when not in effect.** With the calendar off, out of season, or a gift not in effect, the calendar costs
nothing per card, per link or per frame and writes nothing. The map's Advent context keeps its value while nothing in it
changes, so cards and links do not render again for it; a card or link mounts a gift's part (a snow cap, fairy lights) only
while that gift may draw, and reads only one string, the ids of the gifts that may draw now: a settings write, an item opened or the window hidden renders cards and links again only when that string changes, and while no gift is in effect it never does. Reduced motion is one media query and one listener for the whole app. Whatever a gift works out from a shape (a garland along an outline) is worked out once per shape, not on every pan or zoom frame. The calendar notices a new day on its own: one timer to the next local midnight while it is on from 30 November to 31 December, and a recheck of the date when the window is shown or focused again or the system wakes or unlocks (a timer does not run during sleep and aims at the old zone's midnight after a time-zone change). Outside those days, or switched off, it sets no timer.

## 2. The calendar on screen

**ADVENT-C1 — The gift.** While the calendar is on and in season, the tool rail (MAP-21) has one more slot, its last,
after Settings: the calendar's slot. It is drawn like every other slot (size, frame, hover, focus ring, and the active state
while its sheet is open) and holds a present in the slot's icon box: a 16×16 pixel sprite at 1 px a pixel, red box and lid
with a green ribbon and bow, and the latest closed door's number in 3×5 pixel digits in white on the box. The present rests closed
while the sheet is closed; once every available door is open it carries no number. While any door up to today is closed, the slot shows
their count, today's door included, in a count mark shaped like the GitHub inbox's and the to-do slot's, in `--act-advent-red` (never amber). Its tooltip and accessible name
are `Advent Calendar · door 5`, `Advent Calendar · door 5, 2 earlier doors closed`, or `Advent Calendar` with every door
open. The slot has no number key, so every other slot keeps its place and its key. It is the app's chrome: it shows on the
Undermap and while an item is open, and docks away with the rail. Out of season or with the calendar switched off the rail
is exactly as without it. Only Settings → Advent Calendar (ADVENT-C4) switches the calendar off.

**ADVENT-C2 — Opening.** A click on the slot, or Enter or Space on it, while its sheet is closed marks the latest closed door
opened for the season and shows the calendar sheet on that door at once, or on the latest door when every door was open. A click
while the sheet shows closes it. Nothing waits for the lid, which is decoration and follows the sheet and nothing else: it lifts in four pixel steps over 0.7 s when the
sheet opens, by the slot or by **Open Advent Calendar** in the map menu, stays up while the sheet shows, and comes down the
same way when the sheet closes, however it closes; at once under reduced motion. The box keeps showing the latest closed
door's number under the lifted lid, or none.

**ADVENT-C3 — The calendar sheet.** A floating panel right of the rail, level with the calendar's slot and kept inside the window, 320 px wide, titled **Advent Calendar** with the gift
glyph in Advent red. It holds a grid of the 24 doors, eight to a row: an opened door shows its number on the accent
background; today's door on Advent red; an earlier closed door on the pale red with a red edge, and a click opens it; a door
not yet available shows the 8×8 lock and no number, title or hint of its gift, and is disabled. Under the grid, the selected
door: `Day n · title`, its description and
- for an appearance gift an **On** chip, **Turn off** / **Turn on**, and **Settings**;
- for an activity **Start** (accent) and **Later**;
- for a gift whose goodie is not built, "Arrives in a later build".
A line under it names the earlier doors still closed with **Open Day n** for the earliest. Escape or close shuts the sheet and
focus goes back to the slot. It is a panel, not an item: an open item stays open under it.

**ADVENT-C4 — Settings → Advent Calendar.** A description line, the **Advent Calendar** switch ("Today's gift and every
opened gift's effect"), then **Opened gifts**: one row per opened appearance gift, `DAY n` in Advent red, title, description
and its switch; one row "Activities" naming the opened activity days ("Start them again from their door"). A last line counts
the doors still closed and the doors still to come, without naming a gift. With the calendar off the gift rows are disabled.
Further switches a gift owns are listed with that gift below. From 1 January to 30 November, and in a test run without a
pinned date, Settings has no Advent Calendar entry at all; it comes back on 1 December.

**ADVENT-C5 — Map menu.** The map's right-click menu gets **Christmas** with a submenu while the calendar is on and in
season: one ticked row per opened appearance gift that the person may want to flip quickly (Candy cane cursor, Snow, Fairy
lights, Snow on cards, Christmas outfits), and **Open Advent Calendar**. A tick is the gift's switch.

**ADVENT-C6 — Christmas greeting.** On 24, 25 and 26 December, while the calendar is on, the first time the map shows that
day a greeting appears in the middle of the window, over the map: **Merry Christmas, have a nice time with your family!** in
large pixel lettering (two lines, about half the window wide: the first twice as large, in Advent red with a white pixel
edge so it reads on both themes; the second in the bright ink with no edge, which would run its small letters together), between two fir garlands, all on a quiet backdrop of the map's ground at 92 % with stepped corners and no border, so it
reads over cards. With it, for the same time, silver pixel stars and snowflakes drift down from the top of
the window, a few dozen, slowly, and stop coming before the greeting leaves. It stays ten seconds and fades in four steps;
a click anywhere, any key or Escape sends it away at once, and the click or key does nothing else. It takes no focus and
shows once a day; it does not show while an item is open, on the Undermap, while Settings is open or while the window is
hidden, and waits for the plain map instead. Nothing of the calendar writes settings or reminders on its own (the greeting
marked shown, the cocoa reminder kept) while Settings is open, so its save never fails for it (ADVENT-G9). Reduced motion: the lettering and garlands only, still, for the same time. Settings → Advent Calendar →
**Christmas greeting**, on by default, switches it off; the calendar sheet's Day 24 entry has **Show the greeting again**.
The first line is drawn at twice the pixel size of the second, which sets the width (at least 2 px a pixel); the garlands
are as wide as the second line. 36 stars and flakes start within the first six seconds and fall 18–34 px a second; the fade
takes four steps of 0.15 s. While it shows it covers the window, so the click that sends it away reaches nothing else; its
words are announced once as a status. Its switch and the day it last showed are kept in
`advent.giftOptions['christmas-greeting']` (`off`, `shownOn`).

## 3. The gifts

Days are places in `ADVENT_GIFTS`; the ids below are the list's ids.

### Day 1 — Santa hats (`santa-hats`, appearance)

Every sheep, raccoon and kit on a working card's edge wears a floppy Santa hat: three pixel rows on top of the sprite, red
with a white brim and a white pompom trailing back. The hat follows the animal's place, facing, stumble and bounce; sleeping
and posed sprites keep it on their head row: at the gate and while washing or being shorn as when standing (a row lower
while the sheep is shorn), asleep a row lower, facing out of the card a front view of the hat (`FRONT_HAT`: the brim across
the top of the head, between the raccoon's ears, the bobble to one side). On its back the hat has slipped off and lies upside
down on the grass beside it. An ended or idle mark has no animal and no hat. No change to layout, hit area or label.

### Day 2 — Snow (`snow`, appearance)

Square flakes of 2 or 4 px in `--act-advent-flake` fall behind the cards: over the ground and links, never across a card.
About one flake per 9,000 square pixels of map view, at most 200, falling 10–22 px a second with a slight sideways sway. One
canvas over the links and under the cards (and the project titles and plot signs), no layout, taking no pointer events, at most 30 frames a second. It pauses while an item is open and while the
window is hidden. Reduced motion: a few flakes lie still.

Over the ground and the links the flakes treat the pointer as an obstacle: one that would fall through the cursor that
shows there (the open hand over the ground, the arrow over a link, or the candy cane from Day 10) slides around it on its own side and falls on. When the pointer keeps still
(within 3 px for 0.6 s), small flakes that fall within a few dozen pixels of its top settle there into a small heap of at
most 6 flakes, rolling down a side that is too steep; at this density the first flake comes after about 10 s and the heap
is full after a minute or two, and the snow further away does not change. Moving the pointer, leaving the map or panning
lets the heap fall on as snow. Over a card nothing happens, because the snow is behind it. The numbers are in ADVENT-08.

### Day 3 — Christmas tree (`christmas-tree-item`, appearance)

A new item type, **Christmas tree**: a block-built pixel tree, front-facing bevelled blocks of needle green in tiers of
1, 3, 5, 3, 5, 7, 5, 7, 9 blocks, a two-block trunk, snow on every exposed block top and a mound of snow at its foot, with a
one-pixel outline so it reads on both themes. 2 px a pixel at 100 %. It selects, moves, links, aliases and archives like any
item, and never animates on the map. At icon zoom it is an icon tile with the 12×12 `tree` glyph.

**Decorating.** Opening the tree gives it the whole view, like any item: the tree drawn large (8 px a pixel, centred, on the
map's ground) with a tray of decorations beside it.
- **Tray.** Baubles in red, blue, violet, green and white; a light in each of the same colours; a candy cane; a bow; a bell
  in silver; a small present to set at its foot; a tuft of snow. From Day 24 also the silver star. Each is a small pixel
  sprite of at most 4×4 tree pixels (present and star up to 8×8).
- **Placing.** Pick a decoration in the tray, then click the tree: it snaps to the tree's pixel grid, centred on the
  pointer, and goes on wherever it touches a needle block; a present goes on the snow at the foot under the pointer, the
  star on the top block wherever the tree is clicked, and a tree has one star (placing it again moves it). The picked
  decoration stays picked, so several can be placed in a row; a click on it in the tray, or Escape, puts it down. A placed
  decoration can be dragged to another place. A click on a placed decoration with nothing picked, or Delete while it is
  focused, removes it. Where a decoration may not go, the tray's status line says where it may.
- **Keyboard.** The tray is a toolbar (arrow keys between its buttons); with a decoration picked, the arrow keys move a
  cursor over the tree's grid, one tree pixel at a time and four with Shift, and Enter places; Tab reaches each placed
  decoration.
- **Undo, clear.** **Undo** takes back the last change, **Clear** removes every decoration after a confirmation in the
  view. At most 80 decorations a tree; the tray says so when it is full.
- **Kept and shown.** Decorations are the item's own data (kind and grid place), saved as they are made, and drawn on the
  tree on the map at its size there. Each tree has its own. Nothing a decoration does moves or twinkles, except under Day 24.
The decorating view is 8 px a pixel on the map's dotted ground, the tray a 216 px column on its right with the decorations
as 40 px buttons, a status line, **Undo** and **Clear**; Clear's confirmation replaces those two buttons with **Clear all**
and **Keep them**. A tree made from the item picker asks for a name, like any item.
Opening the door places one tree beside the middle of the current view, unless the map has one kept from an earlier
season. While the gift is in effect the type is offered
wherever a new item is chosen; out of effect, tree items are not drawn and the type is not offered (ADVENT-G4). The type is
added through the item-type plugin interface with no branch in graph or MCP transport code.

### Day 4 — Santa's sled (`santa-sled`, appearance)

A new item type, **Santa's sled**: Santa in a red sled with brass runners behind one reindeer, about 62×22 px at 100 %, drawn
under the cards like the map's own furniture. Opening the door parks one sled at the lower left of the current view.
- **Drive.** A click on the sled, or Enter while it is focused, starts driving: a small bar at the bottom of the map shows
  the arrow keys and W A S D, a four-way pad and **Park**. Arrow keys and W A S D steer at 110 px a second (map pixels) and
  do not pan the map meanwhile; Q and E are taken too and do not zoom it; the reindeer's legs alternate; the sled faces the way it last moved sideways. The map pans
  to keep the sled 40 px inside the view.
- **Trail.** Two runner dots every 10 px, each fading in 1.5 s; none under reduced motion.
- **Park.** Escape, Park, a click on the map, opening an item, focus moving to a text field, menu, dialog or terminal (⌘K, say), or the window losing focus parks it where it is; its place is
  kept like any item's.
- **Remove.** Its right-click menu has **Remove sled** (archive). It can also be moved by dragging like any item.
Hovering or focusing a parked sled shows a small **Drive** sign. The bar sits at the bottom middle of the map; a click
anywhere outside it parks the sled. The sled keeps the way it faces in its data (`facing`). At icon zoom it is the usual
icon tile, and opening it (from there or from its menu) shows it large with a line on how to drive it. While the gift is in
effect the type is offered wherever a new item is chosen, like the tree; out of effect it is kept and not drawn.

### Day 5 — Christmas plot colour (`christmas-plot-colour`, appearance)

**Christmas** is added at the end of a plot's colour choices (the sign's menu → Color, a red swatch). A Christmas plot has an
Advent red tint (13 %: the patch's usual strength), a fir garland along its edge (2 px needles in two greens, 1 to 3 px
inside the edge, and a red bauble with a white glint hanging over it about every fourth edge cell, 96 px), a red sign mark,
and two small pixel presents (8 pixels wide at 2 px, red, green or white with a ribbon) standing on seeded corners of its
edge. Plots have no outline otherwise; the garland is this gift's own exception. The choice is kept by plot id in
`giftOptions['christmas-plot-colour'].ids`, beside the plot's own colour choice, which it does not change; picking another
colour or Automatic takes Christmas off. Out of effect, a Christmas plot is drawn in its own colour (its earlier choice, or
Automatic) and keeps its Christmas choice for when the gift is back. As a colour choice it also shows while an item is open;
not on the Undermap. Choosing Christmas is a settings write, so the map's ⌘Z does not undo it.

### Day 6 — Advent wreath (`advent-wreath`, appearance)

A fir branch with four candles in a row (an *Adventsgesteck*), 102×75 px (3 px a pixel), at the bottom left of the map, 8 px above the zoom bar
(84 px from the left, 46 px from the bottom). The branch is 34×4 pixels at 2 px: needles in two greens with red berries over
its wood (`--act-advent-bark`); the candles stand 6 px into it, 4 px wide, in wax white with a shaded right half and a 2 px
wick.
- **Candles.** The fourth Advent is the last Sunday on or before 24 December; the others are the three Sundays before it. On
  and after the *n*-th Advent Sunday, *n* candles can be lit. A candle not yet reached shows no match and cannot be lit.
  Candles that could be lit on earlier Sundays are shorter, one pixel row per Sunday passed.
- **Lighting.** Every local day starts with all candles unlit. Hovering or focusing a lightable candle shows a matchstick
  (8×8, red head); a click (or Enter) strikes it for 0.3 s and lights the candle (at once under reduced motion). A flame
  (3×4) flickers between two frames every 0.8 s; steady under reduced motion. What is lit is kept for that day only, in
  `giftOptions['advent-wreath']` as `{ day, lit }` (`litCandles`, `lightCandle`). A candle not yet reached and a lit candle
  are out of the tab order.
- **Hide.** Right click → **Hide wreath** switches the gift off and shows a toast, "Wreath hidden", "Settings → Advent
  Calendar brings it back.", with Undo.
The wreath moves up while a toast shows in that corner, to 8 px over the toasts. Like every map gift it is not drawn on the
Undermap or while an item is open. Before the first Advent Sunday the branch shows with four unlit candles. Only the candles and the branch's own painted pixels take the pointer; everything else, a clear pixel of the branch included, is the map's ground and still pans, opens and drops as before.

### Day 7 — Christmas project colour (`christmas-project-colour`, appearance)

**Christmas** is added at the end of a project's colour choices (the project form's Neighborhood color, a green swatch). A
Christmas project's field is Advent green (the field's usual strength, about 20 %; a biome ground gives way to the plain
field) with the same garland along its edge as Day 5, a red square in its title (the title plate's swatch), and three small
pixel presents on seeded corners of the edge. The choice is kept by project id in
`giftOptions['christmas-project-colour'].ids`; the project's own colour stays as it was and is what its dashboard, the
atlas, the projects column and the to-do chips show. Out of effect the field is drawn in that own colour and the project
keeps its Christmas choice. As a colour choice it also shows while an item is open; not on the Undermap.

### Day 8 — Christmas outfits (`christmas-critters`, appearance)

The working animals keep their rules (one lead animal, one per busy helper, 2 px pixels, 0.25 s steps); only what they wear
and carry changes, and the grass tufts get a one-pixel snow cap.
- a sheep wears the Santa hat, or pulls a small sled with a present (chosen by the item's seed);
- a raccoon carries a small tree on its back, and pushes a present while a command runs;
- a kit wears a red scarf.
With Day 1 in effect too, an animal that has no other outfit wears the hat. Settings → Advent Calendar lists the gift as
**Christmas outfits**, and the map menu's Christmas submenu ticks it.
The item's seed picks the hat or the sled of its own sheep, and the helper sheep alternate from there. A raccoon's helpers
that are not kits carry trees too. While a command runs the present takes the trash can's place in front of the raccoon,
which keeps its tree. Every animal has an outfit, so with Day 8 in effect the outfits take the hats' place; like the hats,
they show on walking animals only (grazing or running a command). The snow cap is the tufts' top row in
`--act-advent-snow-hi`.

### Day 9 — Christmas rail and toolbar (`christmas-chrome`, appearance)

A fir garland with red baubles is draped across the top of the tool rail and along the lower edge of an open item's frame
bar: 2 px needles in two greens, three rows thinned at random, sagging up to 2 px towards the middle of each swag, a 4 px red
bauble with a white glint every 34 px. Over the rail it is one swag 56 px wide above the first slot, so the calendar's slot at the other end does not move it; on the frame bar a
136 px swag repeats along the bar's bottom padding and over its edge line. It is static and drawn outside slots and controls,
so hit areas, focus rings and the active slot are unchanged; when the rail docks away the garland goes with it. It is the
app's chrome, not the map's: it shows while an item is open and on the Undermap too.

### Day 10 — Candy cane cursor (`candy-cane-cursor`, appearance)

Over the map the pointer is a candy cane: 16×16 pixels at 2×, red and white stripes with a deep red outline, hot spot at the
straight tip. It shows over the map's ground and its cards, not while either is dragged; text fields, terminals, item views,
menus and panels keep their own pointer, and none of it shows while an item is open. A fast move (faster than 300 px a
second) leaves sugar crumbs: one 2 px crumb just below the tip in red, white and green in turn every 28 px moved, at most
eight at once, each fading and dropping 6 px in four steps over 0.6 s; a slower move leaves none and starts the count again;
none under reduced motion. The map menu's Christmas → **Candy cane cursor** ticks and unticks it.

### Day 11 — Christmas video (`christmas-video`, activity)

Start creates a Video item with the gift's link beside the middle of the current view, or reuses the one it made before,
and opens it in the video view. The view's meta row shows a `Day 11` chip and "From the Advent calendar"; nothing else is
added. The item is the person's from then on. The link is the person's choice, `https://www.youtube.com/watch?v=aAkMkVFwAoo`,
one constant in the gift's module (`advent-videos.ts`). The item keeps its day as `adventDay` in its data; that is how the
view knows to show the chip and how Start finds the one it made before. An archived one is not reused: Start makes a new
one. A video gift without a chosen link stays not ready and has no Start.

### Day 12 — Fairy lights (`fairy-lights`, appearance)

Each link carries a string of lights: a 4 px square bulb hanging under a 2 px cap every 18 px along the link's curve (closer on a short link, so every link of 40 px or more carries at least three), the
first half that from its start, in red, green, blue and warm white in turn. A link's bulbs dim to 55 % and back in four
groups, neighbours in different groups, each group at its own pace (4.5–5.5 s); no bulb has an animation of its own. Steady
under reduced motion. A hovered or selected link keeps its brighter line; a concealed or muted link hides its lights with
it. The pace is seeded by the link, so it is the same each time the link is drawn. No bulbs at icon and board zoom. Only
links in view carry lights, in their order, until 300 bulbs are drawn; the other links keep their plain line. Which links
carry them is worked out again when the map stops moving or its links change, not during a pan (ADVENT-G9).

### Day 13 — A Christmas poem (`christmas-poem`, activity)

A gift window, 340 px, with the poem on a sand note paper with a strip of tape: Christina G. Rossetti, "A Christmas Carol"
("In the bleak mid-winter"), 1872, public domain, its first and its last verse, set as printed with every second line
indented, and the source under it. A pager steps between the two verses, also with the arrow keys; the footer says "First verse" or "Last verse". The text is quoted, never
written or altered by us; a verse is added only from a checked printed source. Both verses are set character for character
as printed in *Our American Holidays: Christmas*, ed. Robert Haven Schauffler, 1907, and the line under them reads
`Christina G. Rossetti, "A Christmas Carol", 1872 · public domain`.

### Day 14 — Cocoa break (`cocoa-break`, appearance)

Opening the door adds an ordinary reminder, **Cocoa break**, every day at 12:00. It comes due like any reminder. Its notice
shows a cocoa cup: a 16×15 sprite at 3 px a pixel, a blue mug with a face, cocoa, a marshmallow that bobs, two wisps of
steam, a blink every few seconds, and a saucer. In the reminders list its row carries the 12×12 `cup` glyph, whose steam
moves while the row is due. The cup moves only while its notice shows or its row is due. The reminder can be edited or
deleted like any other; out of effect it is paused, not deleted.
- **Kept.** The reminder's id, `advent:cocoa-break`, ties it to the gift; `advent.giftOptions['cocoa-break']` keeps `added`,
  the season it was added in, and `paused` while the gift has switched it off. The gift writes that note first, then
  adds or switches its one reminder through `reminders.change` at the newest list, never the whole list, so a reminder the
  person saves meanwhile is kept. Out of effect the gift reads the reminder itself each time: one that is on is switched
  off, so a pause whose reminder change failed is made again on the next pass, and the reminder never fires out of
  effect. It is added once a season, so one the person
  deleted stays deleted until next December; one they edited or switched off stays as they left it. Out of effect (the
  gift or the calendar switched off, or the season over) the gift switches it off and notes `paused`; in effect again it
  switches it back on, unless the person deleted it meanwhile.
- **Notice and row.** The notice with the cup is 300 px wide, the cup beside its text; other notices keep their layout. The
  cup and the row's glyph are drawn only while the gift is in effect; under reduced motion both are still.

### Day 15 — Tic-tac-toe (`tic-tac-toe`, activity)

A gift window with a 3×3 board of sunken 72 px tiles. The person is the star (silver, `--act-advent-star-ink`), the opponent Bauble a red
bauble. Bauble wins when it can, blocks when it must, and otherwise makes a weaker move about one time in five. Pieces pop
in three steps. A winning line is marked in accent. Who starts alternates; the score (Star, Bauble, Draws) lasts until the
window closes. **New round** in the footer. The status line says whose move it is and how a round ended. Bauble's other moves
are the centre while it is free, then a corner, then any cell; it takes 0.5 s to think. Both pieces are 12×12 at 4 px a
pixel: the star is the `star` glyph, the bauble red with a grey cap and a white band.

### Day 16 — Morning stretch (`morning-stretch`, activity)

A gift window where a raccoon in the working raccoon's tones, 18×21 pixels at 8 px a pixel on a mat, shows five stretches of
20 s each: Reach for the star, Side lean, Shoulder rolls, Look around, March in place. Each has two poses that alternate
every 0.7 s, a name, a one-line cue and a ten-segment progress bar; the next starts on its own. Footer: `Step n of 5`,
**Skip**, **Start** / **Pause** / **Resume**. At the end the raccoon lies down and the button says **Again**. Reduced
motion: both poses side by side, still. The window's glyph is the 12×12 `raccoon`.

### Day 17 — Cinnamon rolls (`cinnamon-rolls`, activity)

As Day 11, with a cinnamon rolls recipe video and a `Day 17` chip. The link is `https://www.youtube.com/watch?v=sfHT7r4XoJY`
(`CINNAMON_ROLLS_LINK`).

### Day 18 — Rock paper scissors (`rock-paper-scissors`, activity)

A gift window with two knitted mittens facing each other, the person's red, the Kit's blue, with striped cuffs, 14×13 pixels
at 6 px a pixel. Picking Rock, Paper or Scissors makes both mittens bob three times ("Rock…", "Rock, paper…", "Rock, paper,
scissors!") and then show; the Kit picks at random. First to three wins; the next pick starts over. Footer: "First to
three", **Start over**. Reduced motion: no bobbing, the result at once.

### Day 19 — Fireplace (`fireplace-video`, activity)

As Day 11, with hours of a burning fireplace, no music, and a `Day 19` chip. The link is
`https://www.youtube.com/watch?v=UgHKb_7884o` (`FIREPLACE_LINK`).

### Day 20 — Snow on cards (`snow-settles`, appearance)

Each card carries a thin, uneven cap of snow on its top edge, 2 to 6 px high, outside the card's face so it covers no title:
2 px columns along the straight top edge between the stepped corners, one to three rows high, neighbours differing by a row
at most, thinning to one row at each end; `--act-advent-snow-hi` with each column's top pixel in `--act-advent-snow-lo` as
its edge, so it reads on both themes. Its shape comes from a seed tied to the item, so it stays the same when the card moves.
Not drawn at icon and board zoom, on an open item's view, or while an item is open (ADVENT-G3). Nothing animates.

### Day 21 — Fortune cookie (`fortune-cookie`, activity)

A gift window with a pixel fortune cookie (18×11 at 6 px a pixel). Hover wobbles it; a click or Enter cracks it in two
halves and a slip slides out with one of twenty fortunes and `Fortune n of 20`. The day's fortune is fixed once drawn:
opening the door again that day shows the same slip. **Another cookie** draws again, never the same fortune twice until all
twenty were seen. The twenty fortunes are fixed text in the gift's module. `advent.giftOptions['fortune-cookie']` keeps `{ date, fortune,
seen }`: the local date of the day's fortune, its index and the fortunes drawn in this round. Once all twenty were seen a new
round starts, never with the fortune just shown. The footer says "Twenty fortunes inside" before the crack and "Today’s
fortune" after it.

### Day 22 — Memory (`memory-game`, activity)

A gift window with sixteen 64 px cards, eight pairs of 12×12 Christmas glyphs (star, bauble, tree, snowflake, present,
candle, mitten, bell), each in its own tone (the star silver, the rest existing tones). Two cards turn; a pair stays up on the accent background, a miss turns
back after 0.9 s. Arrow keys move between cards. The footer counts moves and has **Shuffle**. Cards flip in four steps; at
once under reduced motion. The tones: star `--act-advent-star-ink` (silver), bauble `--act-tone-coral`, tree `--act-tone-green`,
snowflake `--act-info`, present `--act-card-violet`, candle `--act-copper`, mitten `--act-card-rose`, bell `--act-card-teal`.
A card's back is the `star` glyph on a dotted control face.

### Day 23 — Snowman (`snowman-item`, appearance)

A new item type, **Snowman**, built like the tree: three tiers of bevelled snow blocks, a coal hat with a teal band, coal
eyes and buttons, a carrot nose, a red scarf, twig arms, with the same outline. Same behaviour as the tree on the map, 30×49
pixels (60×98 px at 100 %); it has nothing to decorate, so opening it shows it large on the map's ground with one line about
it. Opening the door places it beside the Christmas tree (their feet on one line), or, when there is none, beside the place
beside the middle of the view where Day 3 puts a tree, unless the map has a snowman. Glyph: 12×12 `snowman`.

### Day 24 — Star and Christmas card (`star-and-card`, appearance)

Every Christmas tree item gains a silver star on its top with a faint dotted halo, and a string of lights on its blocks in
red, blue, violet and white, unless the person has placed or removed them: both arrive as ordinary decorations of the tree
(Day 3), once, so they can be moved or taken off, and the star joins the tray. Star and lights are steady. Settings → Advent Calendar → **Tree lights twinkle**, off by
default, lets three lights dim for 1.4 s at a time. A click on the star opens the Christmas card: a floating panel beside
the tree, 300 px wide, titled **Christmas card**, with "Merry Christmas" and one line, and a 6×4 grid of the 24 gifts as
small pixel thumbnails with their day numbers. Escape closes it; the star opens it again. When there is no tree, opening the
door places one first: Day 24 opens Day 3 with it, whose step places a tree when the map has none.
The star and lights arrive on every tree, including one made later, the first time the map shows while the gift is in
effect; a tree keeps `christmasEve: true` once they arrived, so what the person moves or takes off stays so. A star the
person placed before is kept and no second one comes. The thumbnails are the sprites of the tree, the sled, a sheep in its
hat, the snowman and the star, and for the other days their 12×12 glyph (the present where a gift has none), alternately
Advent red and green; the card's line is "Twenty-four doors, one small thing behind each, together on one card." While the
gift is out of effect a click on the star opens the tree like the rest of it. Tree lights twinkle dims three lights picked
at random every 1.4 s on every tree on the map.

## 4. Glyphs and tokens

New 12×12 glyphs: `gift`, `tree`, `snowman`, `poem`, `cup`, `tic-tac-toe`, `mitten`, `fortune-cookie`, `memory-cards`,
`star`, `bauble`, `snowflake`, `candle`, `sled`, and for the play gifts `cup-steam` (the cup's second steam frame, Day 14)
and `raccoon` (the morning stretch's window, Day 16). New 8×8: `gift-small`, `snowflake-small`. Each follows the glyph rules
and has its tests.

Tokens, each with a light and a dark value: red, red-deep, red-bg; green, green-deep, green-bg; needle-hi, needle,
needle-lo; bark-hi, bark, bark-lo; snow-hi, snow, snow-lo, flake; coal, coal-hi; outline; star, star-core, star-glow;
skin; sled, sled-lo; runner; deer, deer-belly, antler; flame, flame-core; wax, wax-shade; bulb-blue, bulb-white, bulb-cap;
cup, cup-rim, cup-ink, cheek, mallow, mallow-shade, cocoa, steam; cookie, cookie-light, cookie-shade; mitten, mitten-line,
mitten-opp, mitten-opp-line, cuff, cuff-line. Existing tokens are used wherever one fits; a role that turns out unused is
not added.

## 5. Tests

- Core: season, Advent Sundays, which candles can be lit, each gift's in-effect rule, fortune drawing without repeats, the
  tic-tac-toe opponent's must-win and must-block moves, memory pairing, stretch timing, sled steering and parking.
- Glyphs and sprites: size, symmetry where the object is symmetric, every palette letter mapped to a token.
- Renderer: each gift draws nothing out of effect, on the Undermap and, unless it says otherwise, while an item is open;
  reduced motion.
- Item types: tree, snowman and sled are added without a branch in graph or MCP transport code.
- Tree decorating: where each kind may be placed, snapping, the limit, undo and clear, and that the map draws what was placed.
- The greeting: its three days, once a day, dismissal, not over an open item, reduced motion, its switch.
- e2e with a pinned date (`ACT_TEST_ADVENT_DATE`): the gift, opening a door, the sheet, Disable and Undo, Settings rows, one
  journey per gift. New screenshots only; no existing baseline is re-recorded.

## 6. Removing the calendar

The calendar sits in its own folders and touches the rest of the app through a short, fixed list of seams, so it can be
switched off at once and deleted in one step.

**Step 1: switch it off.** Set `ADVENT_CALENDAR_BUILT_IN` in `packages/core/advent/built-in.ts` to `false` and build. The
app then behaves as if the calendar did not exist: no season, no present, sheet, Christmas menu, greeting or gift on screen,
no Settings → Advent Calendar entry, the Advent item package is not registered (so its types are neither drawn as gifts nor
offered), no gift keeper runs and no reminder art is drawn. Its stylesheets stay loaded but style only Advent elements, of
which none are mounted. `packages/core/advent/built-in.test.ts` runs the seams with the switch off.

**Step 2: delete it.** Delete these folders and files:
`packages/core/advent/`, `apps/desktop/renderer/advent/`, `apps/desktop/renderer/styles/advent/`,
`src/resource-plugins/items/advent/`, `tests/e2e/advent-*.spec.ts` and this document. Then cut the seam lines.
`packages/core/advent/seams.test.ts` lists every file outside those folders that names the calendar, with how many of its
lines do, and fails when one is added; this is that list:

| File | Lines | What to cut |
| --- | --- | --- |
| `apps/desktop/main.ts` | 2 | the test pins (date and snow seed) |
| `apps/desktop/renderer/workspace-map.tsx` | 15 | `useAdventHost` and its uses (`wrap`, `offered`, `hidden`, `menu`, `run`, `railTip`, `railSlot`, `overlays`, `notices`, `underCards`), and `drawnIds` and `drawnPlots` |
| `apps/desktop/renderer/project-map.tsx` | 24 | under-card layer prop, hats and outfits (`useAdventWear`, `adventMarkStyle`), Christmas plot and project colours, snow caps, frame garland |
| `apps/desktop/renderer/inline-editor.tsx` | 12 | the Christmas project colour choice |
| `apps/desktop/renderer/direct-edge.tsx` | 3 | fairy lights on links |
| `apps/desktop/renderer/reminders-tool.tsx` | 4 | the reminder art hook |
| `apps/desktop/renderer/tool-rail.tsx` | 1 | the rail garland |
| `apps/desktop/renderer/settings.tsx` | 6 | the Settings entry and its draft value |
| `apps/desktop/renderer/settings-changes.ts` | 1 | the page of the `advent` key |
| `apps/desktop/renderer/styles.css` | 1 | the stylesheet import |
| `apps/desktop/renderer/tokens.css` | 112 | the two blocks between "The Advent calendar's colours" and "End of …" |
| `src/resource-plugins/pixel-glyphs.ts` | 4 | the two blocks between "The Advent calendar's …" and "End of …" (and the glyph names in `icons.tsx`) |
| `packages/core/context-menu.ts` | 6 | the `advent` menu ids and the Christmas plot colour choice |
| `packages/core/settings.ts` | 6 | keep these: see below |
| `packages/workspace-service/sqlite-store.ts` | 6 | the Advent types not drawn now in the map layout (`adventUndrawnTypes`, the calendar's clock) |
| `src/resource-plugins/bundled/plugins.json` | 1 | `"advent"`, then run `node scripts/bundled-plugins.mjs` |
| `src/resource-plugins/bundled/packages.ts` | 2 | `withAdventPackage` |
| `src/resource-plugins/types.ts`, `registry.ts` | 2, 1 | the `advent` field of an item type |
| `src/resource-plugins/items/video/views.ts` | 3 | the `Day n` chip of a gift video |
| `src/resource-plugins/contracts.test.ts`, `bundled.test.ts`, `packages/core/item-size.test.ts` | 9, 1, 1 | the Advent types in their tables |
| `packages/core/box-callers.test.ts` | 6 | the test that a box caller can neither add nor see an Advent item type |
| `tests/domains.json` | 7 | the calendar's folders, specs and seams test in the `notes` chunk, the `map` chunk and the always-run tests |

The list counts lines that name the calendar; the uses of what such a line imports follow it, and `npm run typecheck` names
each of them once the folders are gone.

**The documents.** Cut, in the same change:
- `docs/specification.md`: the section "Advent calendar" (ADVENT-01 … 09, ADVENT-D03, D04, D08, D23, D24 and ADVENT-C6).
  MAP-REMINDERS keeps `reminders.change` (see below).
- `docs/architecture.md`: the section "Advent calendar: adding a gift" and the paragraph on `ACT_TEST_ADVENT_DATE` under
  the test launch settings.
- `docs/design-tokens.md`: the "Advent calendar" row of the roles table and `advent, advent-play` in the stylesheet order.
- `docs/resource-plugins.md`: the `advent: { gift }` paragraph and "the Advent tree, snowman and sled" as the example of a
  sprite item (keep the sprite paragraph itself).
- `docs/testing.md`: the paragraph on test launches and `ACT_TEST_ADVENT_DATE`.
- `docs/todos.md`: the ADVENT entries.
`packages/core/advent/seams.test.ts` fails when another document starts to mention the calendar without being listed here.

**Generic abilities it added, kept.** These name nothing of the calendar, so the line count above does not see them. They
are ordinary abilities any item type or gift may use, cost nothing when unused, and stay; the seams test checks that each
is still where this list says:
- `sprite` on an item type's appearance (`src/resource-plugins/types.ts`), drawn by the sprite-card branch of the card
  (`data.sprite` in `project-map.tsx`, `sprite-card` in `styles/cards.css`): an item drawn as an object on the map.
- `archiveLabel` (`types.ts`, `registry.ts`) and `withArchiveEntry` (`packages/core/context-menu.ts`): a type names its
  archive entry in the item menu ("Remove sled").
- `faceIdentity` (`src/resource-plugins/views.ts`, `workspace-map.tsx`): a map face remounts when its data changes. Of the
  other types only the text file has a map face, and its data rarely changes.
- `MarkWear` (`working-mark.tsx`): what the working mark wears.
- `mirrored` (`grazing.ts`, exported): a sprite row read right to left.
- `data-zoom-level` on the map area and `EdgeLabelRenderer` for the under-card layer (`project-map.tsx`).
- `undrawnTypes` on the map layout (`src/graph/snap.ts`) with `hideUndrawnItems` and `showUndrawnItems`
  (`packages/core/control.ts`), and `drawnNodes` in `workspace-map.tsx`: item types the map does not draw now take no part
  in layout or search. Without the calendar nothing names such a type, so they do nothing.
- `node.place` (`packages/core/control.ts`): an item moves itself to the nearest clear spot.
- `reminders.change` with `changeReminder` and `reminderChangeSchema` (`packages/core/reminders.ts`): one reminder added or
  switched at the newest list.

**What happens to kept data.** Keep the `advent` key in `packages/core/settings.ts` (`adventSettingsSchema` and its line in
`settingsSchema`): the settings are parsed by that schema, so without it the saved calendar would be dropped on the next
write. With it, the saved `advent` value is read, ignored and kept. Items of the three Advent types (`advent.christmas-tree`,
`advent.sled`, `advent.snowman`) are handled like any item whose type is not installed: they stay on the map with their
title, the puzzle icon and their type id as the type name, their view says "Plugin is not installed", and their data is kept
as it was, so a later build with the calendar shows them again (`src/resource-plugins/items/advent/removal.test.ts`). The
cocoa reminder stays an ordinary reminder, paused if the calendar had paused it.
