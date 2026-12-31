# Coding UI

People manage projects and sessions from the sidebar, phone drawer, composer and settings.

## Sub-features

- `sidebar`: Reach session and project actions.
- `composer`: Keep a draft, selection and message actions in reach.
- `menu`: Search for commands and sessions.
- `settings`: Navigate sections and follow links to separate screens.
- `phone`: Manage sessions by touch.
- `project`: Change an icon for one project.
- `type`: Preview text sizes.
- `favorites`: Filter the model picker.
- `citations`: Reply with a selected passage.
- `folders`: Attach an existing project copy.
- `git-card`: Read changed lines from the session header.

## How to get to it (user POV)

Open Coding. Use the session row, project heading or ⋯ menu. Settings contains appearance and text size. Other entry points are the model picker, message selection and project folder dialog.

## Driving it with Pi Roam

Preconditions: The shop seeds active, quiet and shared sessions. Phone and desktop cases use different viewports.

- **composer.** `"$v" ui gd-ui/gd-ui "keeps the focused draft"` — Switch light/dark with a backward selection. Check the desktop frame and the phone draft both change, and typing replaces only the selection.
- **composer.** `"$v" ui gd-ui/phone "keeps the composer controls"` — At 320 and 390 px, check the long draft scrolls independently, the model fits, and Attach, Stop and Send stay reachable over the keyboard.
- **settings.** `"$v" ui gd-ui/gd-ui "wears the same dark"` — Choose Light on a dark device, then Dark on a light one. Every Pi Roam color must equal the device's own light or dark.
- **menu.** `"$v" ui gd-ui/gd-ui "opens the command menu"` — Click the visible Close button. Reopen with Ctrl+K, change pages and open a recent session with Enter.
- **sidebar.** `"$v" ui gd-ui/sessions "tells which machine"` — Compare the shop in light and dark. Check the badges, shared file list and project-specific New action.
- **sidebar.** `"$v" ui gd-ui/phone "shows a finger the phone"` — Check touch targets with the sidebar beside the chat at default size and 14 px. Switch back to mouse.
- **settings.** `"$v" ui gd-ui/screen "opens on Common"` — Inspect the section labels and related links. Open two entries and return without losing the navigation or pinned sessions.
- **sidebar.** `"$v" ui gd-ui/sessions "keeps every row"` — Move across each row. Check hit targets, including More, beside Shared and New.
- **phone.** `"$v" ui gd-ui/phone "archives and snoozes a row"` — Swipe and long press; check list membership and the row menu.
- **phone.** `"$v" ui gd-ui/phone "opens a session from either line"` — Hold requests while tapping the preview or title. The new name and project replace the previous title, messages and message box. Message shapes wait 150 ms, "Still loading messages" 4 s, and the sweep stops with motion off or reduced motion. The first requests must fetch the conversation.
- **sidebar.** With the session list loaded, record outgoing WebSocket messages while switching between two sessions in the same project. The switch must reuse the existing `recent-sessions` and `project-folders` subscriptions. Check that neither name appears in a new subscription request.
- **project.** `"$v" ui gd-ui/identity "chooses project icons independently on desktop"` — Check the other project keeps its own icon.
- **type.** `"$v" ui gd-ui/settings "sets each text size"` — Change each screen size separately and inspect the preview.
- **favorites.** `"$v" ui gd-ui/favorite-models/picker "lists the favorites alone"` — Compare the initial favorites with typed search results.
- **citations.** `"$v" ui gd-ui/citations/page "keeps unsaved changes on click-away"` — Edit the selection and send with Ctrl+Enter. Inspect the sent draft.
- **folders.** `"$v" ui gd-ui/folders/clone "uses a copy it found"` — Choose the detected copy and check the selection survives reopening.
- **git-card.** `"$v" ui gd-ui/card "separates uncommitted lines"` — Check outgoing, incoming and uncommitted counts separately.

## Gotchas

The second machine is a local fixture, not a reason to offload a command. For actions supplied by another plugin also check its entry point. A screenshot cannot prove the intended button received a tap.
