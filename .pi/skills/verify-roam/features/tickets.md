# Project tickets

Plan work without starting a runner. Hand a ticket to a session or to Chief when ready.

## Sub-features

- `create`: Save the first ticket or project prefix.
- `comment`: Post a comment and switch views.
- `order`: Reorder a column.
- `phone`: Read the grouped list and detail on a narrow screen.
- `link`: Link an existing session without assigning it.
- `start`: Launch a session with or without its own checkout.
- `agent`: Use the tracker without Chief.
- `proof`: Attach a screenshot to a ticket.

## How to get to it (user POV)

Open Tickets beside the project name or from the session pane. Select a card or list row to open its drawer. Agents use `gdezan__tickets__tracker__list` and `get`.

## Driving it with Pi Roam

Preconditions: The first-write case starts with empty projects. Other board cases seed the shop; Chrome drives the project quick link and drawer.

- **create.** `"$v" ui tickets/page "shows the first settings and tickets"` — Create **Add weather radar overlay**. Close the drawer and return: #1 stays in Backlog. Set NOTE in the other project and create NOTE-1.
- **comment.** `"$v" ui tickets/page "renders the desktop Kanban"` — Open SHOP-1, submit the comment and read it in the drawer. Compare the board and list captures.
- **order.** `"$v" ui tickets/page "reorders cards by dragging"` — Drag a card and check its new place, not just the drag preview.
- **phone.** `"$v" ui tickets/page "renders the grouped list on phones"` — Open a phone row and inspect the drawer without horizontal overflow.
- **link.** `"$v" ui tickets/page "links and assigns"` — Check links before assignment, then verify the chosen session owns the ticket.
- **start.** `"$v" run tickets/server "starts a normal session"` — Compare session folders, worktree and saved ticket links.
- **agent.** `"$v" run tickets/agent "exercises every Linear-style"` — Read the created ticket by key, then inspect the linked session prompt for its brief.
- **proof.** `"$v" run tickets/server "handles comments, raw proof uploads"` — Post a comment and attach a PNG. Read back its type and bytes, then delete the ticket and check the board.

## Gotchas

Linking, assigning and starting are different actions. A drawer test does not prove the session pane. For pickup, stop or a runner control also use [Chief](chief.md).
