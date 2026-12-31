# Look

How UI in our Pi Roam plugins looks, so a new card, dialog or menu belongs beside gd-ui's own. Elanor's defaults alone
don't: its main button is teal, its dialogs are roomier, and its text is larger.

The dark look is Charcoal: a neutral, nearly black page, with darker slabs on it for what you work with (the message
box, New session, every menu). Surfaces, text, edges, the main action and the focus ring are grays without chroma. Hue is
for meaning: status, links, diffs, code and icons that identify something.

## What to make obvious

| Before | Use instead | Why |
| --- | --- | --- |
| Idle sessions looked disabled. Fold arrows appeared on hover. | Use normal text for every available session. Keep the fold arrow visible. Give the current row a fill and a heavier name. | People can see what opens, what folds and where they are without moving the pointer. |
| Send stood apart from the desktop draft. The start screen repeated the Pi mark. | Put message actions in the draft frame, and the project and machine below it. Keep the mark in the sidebar. | The frame shows which controls affect the next message. The location applies to the session. |
| Search hid Close and gave group names little emphasis. | Keep Close in the search row. Align headings and results. Highlight the row Enter will open. | A pointer can dismiss the menu. A keyboard user can see what will happen before pressing Enter. |
| Settings shortcuts looked like another group of controls. | Group editable values with their labels. Underline the links under **Related settings**. | People can tell which actions leave the screen before they choose one. |

## Surfaces

| Surface | What it is | Background | Edge |
| --- | --- | --- | --- |
| Ground | Behind everything, and the sidebar | `--gd-ground` | none |
| Sheet | A view of a session | Pi Roam's canvas | `--gd-line` |
| Panel | What stands above a sheet: a dialog, card, menu or notice | `--gd-panel` | `--gd-line-strong`, `--gd-panel-shadow` |

Use a 1 px edge to separate surfaces. Reserve elevation for things that overlap or accept input:

| Layer | Treatment |
| --- | --- |
| In the page | Flat. Use a line between related rows, not a shadow on every row. |
| Sheet or desktop composer | `--gd-shadow-low`: light 0 4px 12px −4px, black at 12%. Dark 0 8px 20px −8px, black at 60%, and a faint lit top edge. |
| Menu, popover, floating card or dialog | `--gd-panel-shadow`: light adds 0 16px 48px −12px, black at 20%. Dark has 0 28px 64px −12px, black at 85%, and a brighter lit top edge. A dialog also dims the page. |

Use `--gd-radius-chip` (4 px) for tags and keys, `--gd-radius-control` (8 px) for buttons, inputs and selected
rows, `--gd-radius-card` (12 px) for sheets and grouped rows, and `--gd-radius-panel` (16 px) for floating
panels and the desktop composer. `--gd-radius-composer` (24 px) keeps a multiline phone draft rounded without
cutting into the text. Use `--gd-radius-pill` only for a short count or label. Use 50% for circles.

## Colors

`gd-ui/ground.module.css` defines every `--gd-` color once, for light and dark. `gd-ui/dark.module.css` gives Pi Roam's
own `--semantic-color-` tokens their Charcoal values, in the dark alone. Change both of its blocks together. Each
`--gd-` color needs Pi Roam's own color behind it,
for a Pi without gd-ui:

```css
--quiet: var(--gd-text-quiet, var(--semantic-color-text-secondary));
```

| For | gd-ui | Behind it: `--semantic-color-…` |
| --- | --- | --- |
| Text | `--gd-text` | `text-primary` |
| Facts beside it: counts, times, hints | `--gd-text-quiet` | `text-secondary` |
| Subordinate metadata at rest: timestamps, row details | `--gd-text-dim` | `text-secondary` |
| The main button and Send | `--gd-main` | `text-primary` |
| In-flight working spinner arc and track | `--gd-work`, `--gd-work-track` | `icon-secondary` |
| A line inside a surface | `--gd-line` | `border-secondary` |
| An edge or an outlined control | `--gd-line-strong` | `border-secondary` |
| A panel | `--gd-panel` | `background-canvas` |
| The shapes of messages still loading | `--gd-shape` | `background-fill-ghost-neutral-active` |
| Hovered, on a panel | `--gd-panel-hover` | `background-fill-ghost-neutral-hover` |
| Pressed, open, or a chip, on a panel | `--gd-panel-active` | `background-fill-ghost-neutral-active` |
| Selected navigation or highlighted command | `--gd-selected` | `background-fill-ghost-neutral-active` |
| Focused field edge | `--gd-field-edge` | `border-primary` |
| Unread update from a project’s lead | `--gd-update` | `icon-information` |
| Asks for care: a warning, a time that has come | `--gd-warm` | `icon-warning` |

On the ground and on sheets, hover and press use the host's `background-fill-ghost-neutral-` colors. On panels,
hover uses 4% black in light mode / 8% light gray in dark mode, press 8% / 14%, and selection 10% / 13%.
Use hover only where a pointer can hover. Keep a visible focus ring for keyboard actions. Add weight or a check
for selection and use the host's current, highlighted or selected state. Never use faded text for an available
session. Disabled controls keep the host's disabled behavior. Send stays in place when the draft is empty.

When a color is missing here, add it to `ground.module.css` and to this table. Prefix a plugin's own custom properties
with what they are for (`--kind-color`): Elanor registers short names such as `--tint` with a type of its own, and drops
any other value.

## Spacing

`gd-ui/ground.module.css` defines a 4-unit spacing scale (`0.25rem` = 4 px at the 16 px root) and semantic proximity
tokens. Spacing stays in `rem` rather than `--gd-u`, so increasing text size does not bloat layout chrome. Use the
semantic tokens so elements that belong together sit closer than distinct groups.

The only spacing steps are `--gd-space-1` (4 px), `-2` (8 px), `-3` (12 px), `-4` (16 px), `-6` (24 px),
`-8` (32 px) and `-12` (48 px). Use zero for adjoining lines. Do not add half steps. In gd-ui,
`node roam/check-spacing.mjs` checks gaps, padding and margins. Use the control's size and count for an overlay,
`1lh` for a preview line and the host inset for the keyboard or screen edge. These measure occupied space,
not extra breathing room. The scale does not set border widths, icons, type or hit target sizes.

Another plugin reads each semantic token with Elanor's space token behind it:

```css
gap: var(--gd-gap-related, var(--semantic-dimension-space-gap-small));
padding-inline: var(--gd-pad-dialog, var(--semantic-dimension-space-padding-x-large));
```

| For | gd-ui | Value (touch) | Behind it: `--semantic-dimension-space-…` |
| --- | --- | --- | --- |
| Atomic pair: icon + label in chip/button, heading + list, label + input | `--gd-gap-atomic` | 4 px | `gap-x-small` |
| Related siblings in one row or control group, heading + card | `--gd-gap-related` | 8 px | `gap-small` |
| Sub-groups inside a panel: stacked fields, footer status + actions | `--gd-gap-group` | 12 px | `padding-large` |
| Independent sections: project-to-project, card-to-card | `--gd-gap-section` | 16 px | `gap-medium` |
| Major layout regions: page sections, start screen blocks | `--gd-gap-region` | 24 px | `gap-large` |
| Chips, tags, branch badges | `--gd-pad-chip` | 4 px | `padding-x-small` |
| Compact buttons, tabs, pickers | `--gd-pad-control` | 8 px | `padding-medium` |
| List, menu, and navigation row inline inset | `--gd-pad-row` | 8 px | `padding-medium` |
| Outer shell of a list panel whose rows have their own padding | `--gd-pad-panel-shell` | 4 px | `padding-x-small` |
| Popovers, notices, composer box, inset sub-cards | `--gd-pad-panel` | 12 px | `padding-large` |
| Dialog header/footer inline edge, settings card rows | `--gd-pad-dialog` | 16 px | `padding-x-large` |
| Settings page canvas and standalone views | `--gd-pad-page` | 24 px (16 px) | `padding-xx-large` |

Nested spacing rules:
- Keep inner gap <= container padding <= outer gap.
- Give section headings at least 2x more space before them than after them (e.g., 16 px above, 4–8 px below).
- Add panel shell + row inset cleanly (`4px + 8px = 12px` optical edge in list panels; `12px + 4px = 16px` in dialog bodies).
- When a `1px` hairline already separates groups, use `4px` (`--gd-space-1`) block margin around the line rather than stacking section gaps.

## Typography and icons

`text.module.css` resolves these roles locally. Write `font: 500 var(--gd-type-control)` so the interface,
conversation and code size settings still work independently. The numbers are design sizes before scaling.

| Role | Size / line (px) | Weight and use |
| --- | --- | --- |
| `--gd-type-meta` | 12 / 16 | 400 for time, counts and hints; 600 for menu group headings |
| `--gd-type-code` | 12 / 16 | 400, code family for compact paths and branches, not prose |
| `--gd-type-control` | 13 / 20 | 400 for controls, 500 for actions, 600 for project labels |
| `--gd-type-body` | 14 / 20 | 400 for lists, 500 for highlighted commands, 600 for current or unread sessions |
| `--gd-type-message` | 15 / 24 | 400 for desktop conversation and search; 600 for touch project names |
| `--gd-type-title` | 16 / 24 | 400 for touch rows and conversation, 500–600 for titles |
| `--gd-type-page` | 20 / 28 | 500–600 for a page title or the start question |

Use Elanor's Material icons in `currentColor`. `--gd-icon-small` (16 px) is for compact actions and chevrons,
`--gd-icon` (20 px) for navigation and toolbars, `--gd-icon-touch` (24 px) for primary touch controls. Center
inside the button, not on the text baseline. A dot, branch glyph or progress arc is a status mark, not an
icon button. Keep each icon button's translated accessible name. Keep project art distinct from action icons.

## Parts

- **Main button:** one per panel, an Elanor `Button` with `data-gd-solid`. It has Send's color, `--gd-main`:
  near-black in light, light gray in dark.
- **Other buttons:** no fill until hovered, or a `--gd-line-strong` outline when they stand alone.
- **Color:** only for meaning, as a small tint: a kind of change, a warning, lines added and removed. Checks and chosen
  rows are neutral.
- **Text:** use tabular numbers for facts. Scale text and line heights with `--gd-u`. A control can grow with
  its text, for example `max(28px, calc(28 * var(--gd-u)))`, but must not shrink below its target size.
- **Composer:** group the draft, Attach, pickers and Send inside one frame on desktop. Put the project and
  machine under the start box: they apply to the session, not to the draft. Do not repeat the sidebar mark.
- **Command menu:** align search, group labels and row icons on a 16 px inset. Keep Close visible. Opening,
  filtering and keyboard navigation do not animate.
- **Rows:** one line each, 32 to 36 px high. What a person needs only sometimes folds under its row.
- **A card of lines** (`card.module.css`): a panel of 40 px lines, 48 px on a phone, every line in the same columns: a
  20 px icon, a name at weight 500, quiet facts, at most one outlined button, and a chevron where the line unfolds in
  place. One is unfolded at a time, a thin line stands between groups, and a line with nothing to say is left out. Add a
  line through `CardSections`; don't draw one.
- **Controls:** compact actions are 28 px high; stacked navigation and command rows are 32–36 px.
- **Motion:** 120 ms for a hover or a check, 200 ms to unfold, 220 to 240 ms to enter, on
  `cubic-bezier(0.23, 1, 0.32, 1)`. What a key opens many times a day appears at once. With reduced motion only fades stay.

A screen of settings (`settings-screen/`) is the sheet in two columns, a `--gd-line` between them from edge to edge. Its
navigation rows are 32 px, the chosen one `--gd-selected`. Rows that belong together stand in one card on
`--gd-panel` with 12 px corners, each 44 px or more, a line between them.

Examples to match: the command menu (`command-menu.module.css`), the Commit dialog (`../gd-git`) and the question card
(`../questions`).

## On a phone

Below 48rem, Pi Roam's phone width, and on a wider screen whose main pointer is a finger. `layout.ts` alone decides:
TypeScript asks `useTouch`, and styles follow `:root[data-gd-touch]`. Don't write the media query again.

- **Surfaces:** a chat is one surface, Pi Roam's canvas, up to the top of the screen. The sessions list is a page from edge
  to edge: its head and headings are ground, its rows are canvas.
- **Colors:** a finger's screen has its own `--gd-text-quiet` and `--gd-text-dim`, and two more:
  `--gd-ask-tint` behind what needs you, and `--gd-sheet` for a card of the two columns.
- **Two pages:** the list and the chat move as one, the chat's left edge on the list's right one, in the time of Pi Roam's
  drawer. A finger moves both. With reduced motion, or Motion off, one replaces the other at once.
- **The list's head:** one line, 52 px high. Its title is 20 px at weight 500. What needs you is a pill, 40 px high,
  in the information color on `--gd-ask-tint`. What a computer has at the sidebar's foot is behind the gear.
- **The bar:** one line, 52 px high, that holds everything over a session or a lead's page. The title is two lines, 16 px
  over 13 px. The buttons are 44 px with 24 px icons and 12 px corners.
- **The message box:** in a chat, 24 px corners with + and Send inside. The model and thinking level are below
  the draft. On the start screen those pickers stay inside the frame, above the location.
- **A project's heading:** 52 px high (64 px with an unread preview), on the ground, under the list's head while its project scrolls. Its name is
  15 px at weight 600, after a 24 px tile (`ProjectTile`). Fold is 36 by 44 px, + is 44 by 44 px. Folded, what needs you is a count on the pill's colors.
- **A project's lead:** the project name opens its conversation. Threads branch from the tile on 44 px rows.
  Tickets below them are 58 px high. They unfold in 200 ms and push only what is below them.
- **Two columns:** from 600 px to 48rem, each project is a card: the card color, a hairline, 16 px corners, 12 px
  between cards. Its heading sticks inside it.
- **Beside the chat:** the list is one column of 320 px on the ground, with no cards. The pill keeps its number alone
  where the sidebar is under 330 px.
- **A row's swipe** (`row-touch.tsx`): the words follow the finger over a strip in the panel's active color that says what
  letting go does. From 88 px, or with a flick, it acts, and its words turn from quiet to full. It settles in 120 to
  220 ms, at once with reduced motion or Motion off, and can be caught on its way back.
- **Rows:** a session's two lines have 12 px above and below. Names are 16/24, facts 14/20. A line stands between rows on a phone;
  beside the chat, rows have 12 px corners and no lines.
- **Controls:** 34 to 40 px, and never under 24 px. What a pointer reveals stays in sight, or goes in the row's
  menu, which a long press opens.
- **Fields:** text of 16 px or more, as a phone zooms in on less. On iOS gd-ui holds that at every chosen size.
- **A header's button:** Git's `data-gd-next` button is hidden in the bar, as its step is in the card, and shows only while
  it runs. Other `SessionParts` header controls go at the end of the list behind ⋯. For a button that opens a view, contribute to
  `ViewShortcuts` in `contract.web.ts` with its button and side part ids and a hint component. The view's row gets
  the hint instead of a second button, both before and after it opens.

## affectUI as a reference

[affectUI](https://www.affectui.com) is the reference for how a part is shaped, when gd-ui has none like it. Its colors stay
there; ours are above.

1. Find the closest parts by what they do in its [list of everything](https://www.affectui.com/llms.txt).
2. Open two or three of them in a browser and look at screenshots, in dark and in the Clean style. The list's one-line
   descriptions don't show the shape.
3. Take the shape: what is on a line, what folds, what carries color. Build it from Elanor's components and the parts above.

Components marked Free are open source (MIT), so their code may be read for sizes. Pro ones are a paid product: look at
their previews only.

| Ours | After |
| --- | --- |
| Commit dialog | [Commit Trail](https://www.affectui.com/components/commit-trail), [Email Draft](https://www.affectui.com/components/email-draft) |
| Question card | [Decision Card](https://www.affectui.com/components/decision-card) |
| Nothing yet | [Dialog](https://www.affectui.com/components/dialog), [Approval Card](https://www.affectui.com/components/approval-card), [Toaster](https://www.affectui.com/components/toaster), [Agent Plan](https://www.affectui.com/components/agent-plan) |

## Done

Take a screenshot in dark and in light with gd-ui on, with content as long as real content gets. Put it beside the command
menu: the edge, the corners, the text sizes and the main button match, and every color says something.
