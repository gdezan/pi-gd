# Coding UI

People manage projects and sessions from the sidebar, phone drawer, composer and settings.

## Sub-features

- `sidebar`: Reach session and project actions.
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

- **sidebar.** `"$v" ui gd-ui/sessions "keeps every row"` — Move across each row. Check hit targets, including More, beside Shared and New.
- **phone.** `"$v" ui gd-ui/phone "archives and snoozes a row"` — Swipe and long press; check list membership and the row menu.
- **phone.** `"$v" ui gd-ui/phone "opens a session from either line"` — Hold requests while tapping the preview or title. The new name and project replace the previous title, messages and message box. Message shapes wait 150 ms, "Still loading messages" 4 s, and the sweep stops with motion off or reduced motion. The first requests must fetch the conversation.
- **project.** `"$v" ui gd-ui/identity "chooses project icons independently on desktop"` — Check the other project keeps its own icon.
- **type.** `"$v" ui gd-ui/settings "sets each text size"` — Change each screen size separately and inspect the preview.
- **favorites.** `"$v" ui gd-ui/favorite-models/picker "lists the favorites alone"` — Compare the initial favorites with typed search results.
- **citations.** `"$v" ui gd-ui/citations/page "keeps unsaved changes on click-away"` — Edit the selection and send with Ctrl+Enter. Inspect the sent draft.
- **folders.** `"$v" ui gd-ui/folders/clone "uses a copy it found"` — Choose the detected copy and check the selection survives reopening.
- **git-card.** `"$v" ui gd-ui/card "separates uncommitted lines"` — Check outgoing, incoming and uncommitted counts separately.

## Gotchas

The second machine is a local fixture, not a reason to offload a command. For actions supplied by another plugin also check its entry point. A screenshot cannot prove the intended button received a tap.
