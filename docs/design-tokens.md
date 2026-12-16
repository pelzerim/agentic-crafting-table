# Design tokens

`apps/desktop/renderer/tokens.css` is the single source for colour, type,
spacing, shape, elevation and stacking in the renderer and in resource plugin
stylesheets. It defines custom properties on `:root`, all prefixed `--act-`.
The dark values are the default. The light theme is one override rule,
`:root[data-theme="light"]`, at the end of `tokens.css`: main resolves
Settings → General → Appearance through Electron's nativeTheme (System follows
macOS, Light or Dark pin it) and sets `data-theme` on `<html>`. Every token whose
dark value contains a colour literal needs a light value in that rule, and the
rule declares nothing the dark `:root` lacks; `design-tokens.test.ts` enforces
both. A token that points at another token follows it. Stylesheets that draw
colours a token cannot carry (the pixel border data URIs in `pixel-theme.css`)
add their own `:root[data-theme="light"]` rule.

## Stylesheet layout

`apps/desktop/renderer/styles.css` only imports `tokens.css` and then one file
per surface from `apps/desktop/renderer/styles/` (base, map, overlays, picker,
attention, cards, item-view, terminal, resource-choice, todos, inline-title,
archive, rail, settings-editor, pr, provider-views, rollout, markdown,
paper, code-review, below, mute, command-menu, advent, advent-play). The import order is the cascade order: a later file wins
over an earlier one at equal specificity, so add rules to the file of the
surface they style and keep overrides of another surface out of earlier files.
Component stylesheets (`pixel-theme.css`, `settings.css`, `atlas.css`,
`project-dashboard.css`, `blocking.css`, `safety.css`) and plugin stylesheets
are imported by their modules and load after `styles.css`.

## Roles

| Group | Tokens |
| --- | --- |
| Surfaces (dark → light) | `--act-deep` `--act-bg` `--act-sunken` `--act-card` `--act-surface` `--act-panel` `--act-raised` `--act-control` `--act-hover` `--act-selected` `--act-control-hover` |
| Lines | `--act-line` `--act-line-control` `--act-line-strong` `--act-line-accent` |
| Ink | `--act-ink-bright` `--act-ink` `--act-ink-soft` `--act-ink-dim` `--act-ink-faint` (#8fa596) `--act-ink-on-selected` (#c8d8cc) `--act-ink-on-accent` `--act-ink-on-attention` |
| Accent and focus | `--act-accent` `--act-accent-bg` `--act-focus` (#b4dfbf) `--act-focus-ring` `--act-section` |
| Map links | `--act-link` (#9fb5a4, resting links at 2px) `--act-link-active` (hovered, selected or inspected links at 2.5px) `--act-selection` (solid 2px selection outline; never amber, never dashed) |
| Undermap | `--act-undermap` (#170d10, the Undermap field and its locator tile) `--act-undermap-panel` (Undermap locator and overview panels) `--act-undermap-line` `--act-undermap-surface` `--act-undermap-ink` (+`-dim`) `--act-undermap-accent` `--act-undermap-edge` |
| Muted project | `--act-mute-hull` (the field's tint, drawn at the field's own opacity) `--act-mute-veil` (the opaque cover; `-attach` while a drop is accepted) `--act-mute-card` and `--act-mute-note` (card and note silhouettes) `--act-mute-star` `--act-mute-atlas` (its Atlas blob) `--act-mute-ink` (moon and “Muted”). Night blue-grey: never amber or mint, and distinct from the Undermap red |
| Needs me | `--act-attention` (#e8bd72, the umbrella and My turn) `--act-attention-asking` (#ffd98a, Asking me) `--act-attention-finished` (#a88f5c, Finished) `--act-needs-me-fill` `--act-needs-me-edge` `--act-needs-row-bg`. One amber ramp, exclusive to Needs me; the shape carries the tier and brightness repeats it. An outcome (STATE-02) recolours a Needs me reason, its marks and a map card's Needs me frame (2 px Asking me, 1 px My turn and Finished, also as a far-zoom icon's ring): good in `--act-outcome-good` (dark follows `--act-tone-green`, light #1f6a3a), bad in `--act-outcome-bad` (dark follows `--act-tone-red`, light #a0302a); neutral keeps the tier's amber. A mark for several items (counts, group headings, the rail slot) takes the worst outcome among the items of its tier. The rail slot's fill and edge then use `--act-needs-me-fill-good` / `--act-needs-me-edge-good` (dark #233a2b / #5f9c70, light #e1f0e5 / #4f8a60) or `--act-needs-me-fill-bad` / `--act-needs-me-edge-bad` (dark #3f2624 / #cc7a72, light #f7e0dc / #b3625a), and its number sits in `--act-ink-on-outcome` (dark #1a1f1b, light #ffffff) on the outcome colour. Measured in the app: rail edge 3.6–5.4:1, rail mark on its fill 5.6–12.3:1, rail number 7.1–8.8:1, group marks, title numbers and row edges 5.7–10:1, both themes. Measured in the app on a resting and a hovered Needs me row and a card face: good 6.3–9.4:1 dark, 4.9–5.5:1 light; bad 4.8–7.1:1 dark, 5.3–5.9:1 light. A note's Needs me frame has a 1 px keyline just inside it in `--act-needs-me-keyline` (dark follows `--act-deep`, light follows `--act-raised`), so it reads on any paper: frame against keyline / map ground, good 13.3 / 12.3:1 dark, 6.6 / 5.8:1 light; bad 10.1 / 9.2:1 dark, 7.1 / 6.3:1 light; My turn 10.9 / 10.1:1 dark, 4.3 / 3.8:1 light; Finished 6.2 / 5.7:1 dark, 4.1 / 3.6:1 light; Asking me neutral 14.2 / 13.1:1 dark, 3.3 / 2.9:1 light (the known light amber gap against the map ground, left out of the e2e check). Card frames, against the card face and the map ground (`--act-raised` / `--act-bg`): good 9.3 / 12.3:1 dark, 6.6 / 5.8:1 light; bad 7.0 / 9.2:1 dark, 7.1 / 6.3:1 light |
| Status | `--act-ok` `--act-pending` (+`-bg`, `-line`; in-flight operations in settings and item views, never Needs me) `--act-cue-waiting` (provider cues toned `amber`, stale data and remote marks: neutral) `--act-error` (+`-bg`, `-line`) `--act-bad` `--act-danger-fill` (#a64d41) `--act-danger-ink` `--act-info` (+`-bg`, `-line`) `--act-neutral`. A snapshot's `cardFill` (`info` or `error`) tints a map card with the `-bg` and `-line` pair of that status: muted, under the usual inks, never at full strength, and a Needs me frame keeps its own edge |
| Blue family | `--act-blue-sunken` `--act-blue-surface` `--act-blue-raised` `--act-blue-hover` `--act-blue-line` `--act-blue-line-strong` `--act-blue-ink` (+`-dim`, `-faint`): surfaces, lines and ink of a view inside a blue item frame (the rollout view), so the body does not clash with its frame. Semantic colours (mint, amber, red, info blue) stay as they are |
| Indicator tones | `--act-tone-green` `--act-tone-violet` `--act-tone-red` `--act-tone-coral` |
| Card tones | `--act-card-teal` (+`-bg`) `--act-card-amber` `--act-card-blue` `--act-card-indigo` (+`-bg`): map card `--tone` values beyond the indicator tones |
| Cards | `--act-card-lift` (the face lift of a hovered or open card; its edge keeps its width, because a 2px edge means Asking me) |
| Dashboards and blocking | `--act-working-ink` `--act-working-sheep` `--act-working-sheep-head` `--act-working-coffee` (+`-edge`; the coffee a working agent is given, AGENT-COFFEE-01: the stain on its card, the tint in its grass and the pointer's cup; browns, never Needs me amber or the irreversible sand) `--act-todo-ink` `--act-needs-row-bg` `--act-strip-neutral` `--act-strip-violet` `--act-strip-blue` `--act-ink-on-coral` `--act-coral-bg` (+`-hover`) `--act-coral-ink` `--act-shadow-popover` |
| Agents and brands | `--act-agent-claude` `--act-agent-codex` `--act-brand-linear` `--act-brand-github` `--act-copper` (+`-bg`, `-line`, `-ink`, `-fill`) |
| Note papers | `--act-paper-mint` (default) `-moss` `-ice` `-sky` `-lilac` `-rose` `-peach` `-sand` `-fog` `-slate`, `--act-paper-ink` (`-slate-ink` on slate and dark custom papers; a custom paper is set inline as `--paper`), `--act-paper-tape`, `--act-paper-agent-tape` (copper, agent-written notes). Decoration only, never status; no yellow, because amber means Needs me |
| Advent calendar | `--act-advent-red` (+`-deep`, `-bg`) `--act-advent-green` (+`-deep`, `-bg`): the calendar, presents, garlands and hats. Tree and wreath: `--act-advent-needle-hi` `-needle` `-needle-lo` `--act-advent-bark-hi` `-bark` `-bark-lo`. Snow: `--act-advent-snow-hi` `-snow` `-snow-lo` `--act-advent-flake` (falling flakes). Snowman and outlines: `--act-advent-coal` (+`-hi`) `--act-advent-outline` (the one-pixel outline of map sprites). Star: `--act-advent-star` (+`-core`, `-glow`; on the map), `--act-advent-star-ink` (a silver star drawn as ink on a panel: the tic-tac-toe and memory stars). Sled: `--act-advent-skin` `--act-advent-sled` (+`-lo`) `--act-advent-runner` `--act-advent-deer` (+`-belly`) `--act-advent-antler`. Candles: `--act-advent-flame` (+`-core`) `--act-advent-wax` (+`-shade`). Fairy lights: `--act-advent-bulb-blue` `-bulb-white` `-bulb-cap` with red and green. Cocoa cup: `--act-advent-cup` (+`-rim`, `-ink`) `--act-advent-cheek` `--act-advent-mallow` (+`-shade`) `--act-advent-cocoa` `--act-advent-steam`. Fortune cookie: `--act-advent-cookie` (+`-light`, `-shade`). Mittens: `--act-advent-mitten` (+`-line`) `--act-advent-mitten-opp` (+`-line`; the Kit's) `--act-advent-cuff` (+`-line`). Decoration only, never status; no amber or yellow (`advent-tokens.test.ts`) |
| Pixel controls | `--act-bevel-hover` (top bevel of a hovered button) |
| Drop shadow tints | `--act-shade-soft` `--act-shade` `--act-shade-strong` (colours for one-off drop shadows; pale green-grey in the light theme) |
| Danger and invalid input | `--act-danger-bg` (+`-ink`; confirm strips) `--act-danger-fill-hover` `--act-danger-soft` (+`-hover`, `-line`, `-ink`; quiet destructive buttons) `--act-danger-ink-dim` `--act-danger-text` `--act-invalid-line` (+`-soft`) `--act-invalid-bg` `--act-invalid-mark` (+`-ink`) `--act-invalid-ink` (+`-soft`) `--act-error-strong-bg` |
| Irreversible actions | `--act-irreversible-bg` (+`-hover`, `-line`, `-ink`): merge, approve and stop; a warm sand caution, never Needs me amber |
| Error screen | `--act-error-screen-line` `--act-error-screen-code` `--act-tone-green-ink` `--act-tone-green-hover` (ink and hover of a `--act-tone-green` button) |
| Settings | `--act-switch-on` (+`-line`) `--act-switch-knob` `--act-settings-select-line` `--act-settings-quiet-hover` `--act-settings-muted` `--act-settings-chip-pending` `--act-settings-chip-error` `--act-settings-note-bg` (+`-ink`, `-strong`) `--act-settings-code` `--act-settings-clean` `--act-settings-check` `--act-settings-tree-selected-ink` (+`-bar`) `--act-settings-tree-hover-line` `--act-provider-github-bg` `--act-provider-notion-bg` (+`-ink`) `--act-provider-linear-bg` `--act-provider-slack-bg` (+`-ink`) |
| Undermap layer | `--act-portal-glow` (+`-bright`) `--act-portal-bg` `--act-portal-ring` `--act-portal-drop` `--act-portal-line` `--act-portal-return` (+`-bright`, `-line`; the way back up) `--act-undermap-card-drop` `--act-undermap-card-wash` `--act-undermap-bar` `--act-undermap-button-line` `--act-undermap-button-hover`; glow alphas come from `color-mix(… transparent)` |
| Tool rail | `--act-hotbar` (+`-edge`) `--act-hotbar-slot` (+`-edge`, `-shade`, `-light`, `-active`) `--act-rail-toggle-hover` `--act-rail-grip`: the Minecraft-style hotbar, dark glass in the dark theme, pale glass in the light one |
| Card tones (more) | `--act-card-violet` (+`-bg`) `--act-card-rose` (+`-bg`) `--act-card-neutral-bg` `--act-card-open-hover` |
| Picker | `--act-picker-hover-line` `--act-picker-pressed-line` `--act-picker-saved-line` (+`-bg`) `--act-picker-slot` (+`-line`, `-shade`; the dashed placement slot) `--act-picker-choice` `--act-picker-url` |
| Markdown and links | `--act-link-text` (+`-hover`) `--act-quote-ink` |
| Highlighted code | `--act-code-keyword` `--act-code-string` `--act-code-number` (numbers, booleans and other literals) `--act-code-type` (types, classes and namespaces) `--act-code-comment` (follows `--act-ink-faint`) `--act-code-heading` (follows `--act-ink-bright`): the colours of the `tok-*` classes that CodeMirror's `classHighlighter` puts on code, in the text file editor and in the code blocks of its Markdown preview. Everything else in code keeps the ink it sits in. |
| Pull request desk | `--act-pr-ink` `--act-pr-link` `--act-pr-meta-link` `--act-pr-merged-bg` `--act-pr-closed` (+`-bg`) `--act-pr-refs` (+`-bg`) `--act-pr-help` `--act-pr-candidate-line` `--act-pr-comment-line` `--act-pr-reply-line` `--act-pr-avatar-line` `--act-pr-control` (+`-hover`) `--act-pr-preview-hover` `--act-pr-dismissed` `--act-pr-thread-path` `--act-pr-seen` `--act-pr-linked-bg` (+`-line`, `-revision`) `--act-pr-stale` `--act-pr-status-bg` |
| Slack thread | `--act-slack-selected-line` `--act-slack-selected-tint` `--act-slack-selected-bg` |
| Rollout view | `--act-rollout-ink` `--act-rollout-gate` (+`-line`) `--act-rollout-job-line` |
| Terminal menus | `--act-terminal-focus-line` `--act-terminal-menu-ring` `--act-terminal-menu-hover` |
| Panels, map and to-dos | `--act-attention-summary` `--act-elapsed-ink` `--act-resize-grip` `--act-neighborhood-paint` (+`-preview`) `--act-neighborhood-title-focus` `--act-key-hint` `--act-drop-ink` `--act-drop-ghost` `--act-drop-target` `--act-todo-hover-line` `--act-todo-done-ink` `--act-todo-hint-bg` `--act-todo-group-wash` |
| Review findings | `--act-review-high` (+`-bg`) `--act-review-medium` `--act-review-low` `--act-review-hardening` `--act-review-security` (+`-bg`) `--act-review-question` (+`-bg`): severity and kind tones of the review desk, card pips and linked reviews |
| Type | `--act-font-ui` (system UI stack) `--act-font-mono` and the scale `--act-fs-caps` 10 · `--act-fs-meta` 11 · `--act-fs-ui` 12 · `--act-fs-body` 13 · `--act-fs-panel` 15 · `--act-fs-title` 18 · `--act-fs-display` 24; weights `--act-fw-regular/-medium/-strong` |
| Spacing | `--act-sp-0_5` 2 · `-1` 4 · `-1_5` 6 · `-2` 8 · `-3` 12 · `-4` 16 · `-6` 24 · `-8` 32 |
| Sizes | `--act-control-size` 26 (every control in an item view's frame bar: actions, ⋯, ↗, ↻, close) |
| Shape | `--act-shape-control`, `--act-shape-panel` (stepped pixel corners; no border radius) |
| Elevation | `--act-shadow-sm/-md/-lg`; `--act-z-map` 0 · `-card` 10 · `-edge` 20 · `-overlay` 100 · `-panel` 200 · `-menu` 300 · `-toast` 400 · `-modal` 500 |

Agent colours are identities, not status: Codex is `--act-agent-codex`, never
the info blue.

## Rules

- **Colour.** Use a token. If no role fits, add one to `tokens.css` with a role
  name (what it is for, not what it looks like). `design-tokens.test.ts` fails
  on any new hex literal outside `tokens.css`. The existing literals that are
  more than ΔE 3 from every role are recorded per file in
  `design-token-debt.json`; a file may not add to them. Remove entries as
  literals are replaced.
- **Contrast.** Faint ink is for meta text on card, panel or raised surfaces.
  It never sits on `--act-selected`; text there steps up to
  `--act-ink-on-selected`. Solid danger buttons use `--act-danger-fill` under
  `--act-danger-ink`.
- **Focus.** One colour, two mechanisms. Pixel-shaped controls draw the inset
  pixel border-image ring from `pixel-theme.css`. Everything else uses
  `outline: var(--act-focus-ring)` with `outline-offset: 2px`, or `-2px` for
  rows inside menus, lists and scroll containers that would clip an outer ring.
  `outline: none`/`0` is only allowed when the same control draws a
  replacement (outline, box-shadow or border-image in `--act-focus`); the guard
  test enforces it. A background change alone is not a focus state.
- **Shape.** Canvas surfaces (map cards, menus, the Atlas) clip to `--act-shape-panel`
  with no border radius. A card draws its 1px edge as a stepped ring masked by
  `--pixel-panel-border`, so the edge follows the notches instead of being cut
  off by them; the edge colour comes from `--card-edge`. A card that is Asking me
  masks with `--pixel-panel-border-thick` for a 2px edge (`--card-edge-width`).
- **Type.** Use the scale tokens; there are no half-pixel sizes. Sentences are
  at least 11px (`--act-fs-meta`); 10px (`--act-fs-caps`) is for uppercase
  labels, counts and chips only. Errors are never shrunk into a line: inline
  title errors appear as a popover below the field.
- **Fonts.** `--act-font-ui` is the system UI font (SF Pro on macOS); no
  webfont is requested or bundled. Code, IDs and counts use `--act-font-mono`.

## Shared components

`apps/desktop/renderer/ui/` holds the app-wide primitives; their CSS is
`styles/components.css` (imported right after `base.css`). Use them for new
chrome instead of styling a bare element.

| Component | Use |
| --- | --- |
| `Button` | `.btn[data-variant][data-size]`: primary, secondary, quiet, icon, danger, danger-solid, copper (irreversible triggers); md 30px, sm 26px. `aria-busy` shows the pixel spinner and the wait cursor; disabled is `not-allowed`. |
| `Chip` | `tone` ok · pending · error · info · neutral · agent, `variant` soft · outline · mono; 2px pixel corner, never a 999px pill. Map domain states onto a tone. |
| `Toast` / `Notice` / `ErrorNotice` | Toast: bottom-left map outcome, 300px, tone glyph, one action, pixel close; only `error` is `role=alert`. Notice: inline status next to its cause. ErrorNotice runs `humanError` so raw provider/IPC text sits behind Details. |
| `FloatingPanel` / `PanelHeader` | Movable panel with grip, 15px title, extras and pixel close. `modal` traps Tab and makes siblings inert without a scrim; `clear` opens it away from endpoints and chrome. |
| `RailPanel` | A rail tool: its slot toggle (icon, badge, key) and the sheet that opens beside the rail, with the shared header, resize grip and one-sheet-at-a-time state (`rail-state.ts`). Needs me, To-dos and the GitHub inbox use it; a new workspace menu starts as a rail slot, not as a floating button. |
| `useOverlayFocus` | Focus in on open, Escape closes, focus back to the opener (or `returnTo`). |
| `PixelCombobox` + `itemOptions` | Searchable choice list, grouped by project, item icons via `NodeIcon`; Escape closes only the list. Replaces native selects in pickers. |
| `DirectoryField` + `useDirectoryChoices` | Every working-directory input: a typed path with the project default, global default and recent launch folders as grouped suggestions (`<label> suggestions` listbox), plus **Choose folder…** for the native dialog. Escape closes only the list. |
| `Segmented` | Two or three exclusive choices with a help line for the selected one. |
| `PixelGlyph` / `ItemIcon` | One pixel icon set in `src/resource-plugins/pixel-glyphs.ts` (row strings, crispEdges): 8×8 for status and small controls (close, more, refresh, chevron, check, alert…), 12×12 for UI and item-type icons. The Needs me tier shapes (`asking`, `my-turn`, `finished`) live there too; `TierMark` and `TierCounts` (`ui/tier-mark.tsx`) draw tiers and their counts on every surface. `ItemIcon` draws types at 12×12 (`size={8}` for cues and 8px marks); plugin views use `pixelGlyphElement`. Brand paths are for provider logos only; no Unicode close/more/refresh/chevron in controls. |

Bare `<button>` elements inside `.live-workspace` still get the legacy chrome
(`.live-workspace button:where(:not(.btn))`); `.btn` is exempt, so there is no
`:not()` opt-out chain to extend.
