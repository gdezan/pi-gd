# Look

How UI in our Pi Roam plugins looks, so a new card, dialog or menu belongs beside gd-ui's own. Elanor's defaults alone
don't: its main button is teal, its dialogs are roomier, and its text is larger.

## Surfaces

| Surface | What it is | Background | Edge |
| --- | --- | --- | --- |
| Ground | Behind everything, and the sidebar | `--gd-ground` | none |
| Sheet | A view of a session | Pi Roam's canvas | `--gd-line` |
| Panel | What stands above a sheet: a dialog, card, menu or notice | `--gd-panel` | `--gd-line-strong`, `--gd-panel-shadow` |

A panel has 14 px corners, a one-pixel edge, and a plain dim behind it when it is a dialog.

## Colors

`gd-ui/ground.module.css` defines every `--gd-` color once, for light and dark. Each needs Pi Roam's own color behind it,
for a Pi without gd-ui:

```css
--quiet: var(--gd-text-quiet, var(--semantic-color-text-secondary));
```

| For | gd-ui | Behind it: `--semantic-color-…` |
| --- | --- | --- |
| Text | `--gd-text` | `text-primary` |
| Facts beside it: counts, times, hints | `--gd-text-quiet` | `text-secondary` |
| Subordinate metadata at rest: project labels, row details | `--gd-text-dim` | `text-secondary` |
| In-flight working spinner arc and track | `--gd-work`, `--gd-work-track` | `icon-secondary` |
| A line inside a surface | `--gd-line` | `border-secondary` |
| An edge or an outlined control | `--gd-line-strong` | `border-secondary` |
| A panel | `--gd-panel` | `background-canvas` |
| The shapes of messages still loading | `--gd-shape` | `background-fill-ghost-neutral-active` |
| Hovered, on a panel | `--gd-panel-hover` | `background-fill-ghost-neutral-hover` |
| Pressed, chosen, or a chip, on a panel | `--gd-panel-active` | `background-fill-ghost-neutral-active` |
| Unread update from a project’s lead | `--gd-update` | `icon-information` |
| Asks for care: a warning, a time that has come | `--gd-warm` | `icon-warning` |

On the ground and on sheets, hovered and pressed are the two `background-fill-ghost-neutral-` colors themselves.

When a color is missing here, add it to `ground.module.css` and to this table. Prefix a plugin's own custom properties
with what they are for (`--kind-color`): Elanor registers short names such as `--tint` with a type of its own, and drops
any other value.

## Spacing

`gd-ui/ground.module.css` defines a 4-unit spacing scale (`0.25rem` = 4 px at the 16 px root) and semantic proximity
tokens. Spacing stays in `rem` rather than `--gd-u`, so increasing text size does not bloat layout chrome. Use the
semantic tokens so elements that belong together sit closer than distinct groups.

Primitive scale: `--gd-space-0` (`0`), `--gd-space-half` (`0.125rem` / 2 px, only for fused title/subtitle lines,
tight icon clusters, and stacked hover-filled rows), `--gd-space-1` (4 px), `--gd-space-2` (8 px), `--gd-space-3`
(12 px), `--gd-space-4` (16 px), `--gd-space-5` (20 px), `--gd-space-6` (24 px), `--gd-space-8` (32 px),
`--gd-space-12` (48 px), `--gd-space-16` (64 px), `--gd-space-24` (96 px).

Another plugin reads each semantic token with Elanor's space token behind it:

```css
gap: var(--gd-gap-related, var(--semantic-dimension-space-gap-small));
padding-inline: var(--gd-pad-dialog, var(--semantic-dimension-space-padding-x-large));
```

| For | gd-ui | Value (touch) | Behind it: `--semantic-dimension-space-…` |
| --- | --- | --- | --- |
| Fused parts: title over subtitle, stacked hover rows, icon cluster | `--gd-gap-fused` | 2 px | `gap-xx-small` |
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

## Parts

- **Main button:** one per panel, an Elanor `Button` with `data-gd-solid`. It is neutral, light on dark, as Send is.
- **Other buttons:** no fill until hovered, or a `--gd-line-strong` outline when they stand alone.
- **Color:** only for meaning, as a small tint: a kind of change, a warning, lines added and removed. Checks and chosen
  rows are neutral.
- **Text:** 13 px on 20 px lines, titles at weight 500, facts at 12 px in the quiet color with tabular numbers. Paths and
  branch names are in the code font, a branch in a chip.
- **Sizes:** in gd-ui, write every text size and line as `calc(13 * var(--gd-u))`, never in px: `--gd-u` is a px of the
  design at the size chosen for that part of the page. A row's height that holds text is written the same way, a
  control's as `max(28px, calc(28 * var(--gd-u)))`, so that it only grows. Another plugin takes it as
  `var(--gd-u, 1px)`.
- **Rows:** one line each, 32 to 36 px high. What a person needs only sometimes folds under its row.
- **A card of lines** (`card.module.css`): a panel of 40 px lines, 48 px on a phone, every line in the same columns: an
  18 px icon, a name at weight 500, quiet facts, at most one outlined button, and a chevron where the line unfolds in
  place. One is unfolded at a time, a thin line stands between groups, and a line with nothing to say is left out. Add a
  line through `CardSections`; don't draw one.
- **Controls:** 26 to 28 px high with 6 to 8 px corners; tags and chips 5 px.
- **Motion:** 120 ms for a hover or a check, 200 ms to unfold, 220 to 240 ms to enter, on
  `cubic-bezier(0.23, 1, 0.32, 1)`. What a key opens many times a day appears at once. With reduced motion only fades stay.

A screen of settings (`settings-screen/`) is the sheet in two columns, a `--gd-line` between them from edge to edge. Its
navigation rows are 32 px, the chosen one `--gd-panel-active`. Rows that belong together stand in one card on
`--gd-panel` with 12 px corners, each 44 px or more, a line between them.

Examples to match: the command menu (`command-menu.module.css`), the Commit dialog (`../gd-git`) and the question card
(`../questions`).

## On a phone

Below 48rem, Pi Roam's phone width, and on a wider screen whose main pointer is a finger. `layout.ts` alone decides:
TypeScript asks `useTouch`, and styles follow `:root[data-gd-touch]`. Don't write the media query again.

- **Surfaces:** a chat is one surface, Pi Roam's canvas, up to the top of the screen. The sessions list is a page from edge
  to edge: its head and headings are ground, its rows are canvas.
- **Colors:** a finger's screen has its own `--gd-text-quiet`, `--gd-text-dim`, `--gd-panel` and `--gd-warm`, and two more:
  `--gd-ask-tint` behind what needs you, and `--gd-sheet` for a card of the two columns.
- **Two pages:** the list and the chat move as one, the chat's left edge on the list's right one, in the time of Pi Roam's
  drawer. A finger moves both. With reduced motion, or Motion off, one replaces the other at once.
- **The list's head:** one line, 52 px high. Its title is 22 px at weight 500. What needs you is a pill, 40 px high,
  in the information color on `--gd-ask-tint`. What a computer has at the sidebar's foot is behind the gear.
- **The bar:** one line, 52 px high, that holds everything over a session or a lead's page. The title is two lines, 16 px
  over 13 px. The buttons are 44 px with 22 px icons and 12 px corners.
- **The message box:** 24 px corners, with + and Send in it. Every other control is in a quiet line under it.
- **A project's heading:** 52 px high (64 px with an unread preview), on the ground, under the list's head while its project scrolls. Its name is
  15 px at weight 550, after a 22 px tile (`ProjectTile`). The fold and + are 40 by 44 px. Folded, what needs you is a count on the pill's colors.
- **A project's lead:** the project name opens its conversation. Threads branch from the tile on 44 px rows.
  Tickets below them are 58 px high. They unfold in 200 ms and push only what is below them.
- **Two columns:** from 600 px to 48rem, each project is a card: the card color, a hairline, 16 px corners, 12 px
  between cards. Its heading sticks inside it.
- **Beside the chat:** the list is one column of 320 px on the ground, with no cards. The pill keeps its number alone
  where the sidebar is under 330 px.
- **A row's swipe** (`row-touch.tsx`): the words follow the finger over a strip in the panel's active color that says what
  letting go does. From 88 px, or with a flick, it acts, and its words turn from quiet to full. It settles in 120 to
  220 ms, at once with reduced motion or Motion off, and can be caught on its way back.
- **Rows:** a session's two lines are 62 px high. Names are 16 px, facts 13.5 px. A line stands between rows on a phone;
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
