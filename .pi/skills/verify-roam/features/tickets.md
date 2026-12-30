# Project tickets

Plan work without starting a runner. Hand a ticket to a session or to Chief when ready.

## Sub-features

- `create`: Save the first ticket or project prefix.
- `queue`: Keep matching filters and reveal a new ticket outside them.
- `comment`: Edit the brief, post a comment and switch views.
- `pane`: Create and link a ticket inside a session.
- `order`: Reorder a column.
- `phone`: Read the grouped list and detail on a narrow screen.
- `banner` — Show linked work without transferring other tickets’ details.
- `link`: Link an existing session without assigning it.
- `start`: Launch a session with or without its own checkout.
- `agent`: Use the tracker without Chief.
- `proof`: Attach a screenshot to a ticket.
- `storage`: Keep edits small and preserve existing boards.

## How to get to it (user POV)

Open Tickets beside the project name or from the session pane. Select a card or list row to read it beside the queue or full-screen on a phone. Agents use `gdezan__tickets__tracker__list` and `get`.

## Driving it with Pi Roam

Preconditions: The first-write case starts with empty projects. Other board cases seed the shop; Chrome drives the project quick link and ticket details.

- **create.** `"$v" ui tickets/page "shows the first settings and tickets"` — Create **Add weather radar overlay**. Close the ticket and return: #1 stays in Backlog. Set NOTE in the other project and create NOTE-1.
- **create on phone.** `"$v" ui tickets/page "returns from the first phone ticket"` — Create the first ticket as Cancelled. Use Back and check that its row is visible and focused in the new project tracker.
- **queue.** `"$v" ui tickets/page "keeps matching searches"` — Combine Urgent, Bug and search. Clear no results. Create matching and nonmatching tickets. Check search and focus on return, including a folded Backlog.
- **pane.** `"$v" ui tickets/page "returns to a new ticket"` — Create from a filtered phone session pane. Back reveals SHOP-6. Link SHOP-1 and check the saved owner did not change.
- **comment.** `"$v" ui tickets/page "renders the desktop Kanban"` — Open SHOP-1, save the edited goal, then post and read a comment. Compare the board and list captures.
- **order.** `"$v" ui tickets/page "reorders cards by dragging"` — Drag a card and check its new place, not just the drag preview.
- **phone.** `"$v" ui tickets/page "renders the grouped list on phones"` — Check 16 px fields, Back, focus, restored search and comment draft, and enlarged text after Next.
- **banner.** Run `"$v" ui tickets/page "shows linked work"`. Open a linked session. Check that the banner shows SHOP-2 and the project shortcut works. Open Tickets and check that no comments arrived. Select SHOP-1 and check that its comment arrives, a remote comment appears, and unrelated comments stay off the wire.
- **link.** `"$v" ui tickets/page "links and assigns"` — Check links before assignment, then verify the chosen session owns the ticket.
- **start.** `"$v" run tickets/server "starts a normal session"` — Compare session folders, worktree and saved ticket links.
- **agent.** `"$v" run tickets/agent "exercises every Linear-style"` — Read the created ticket by key, then inspect the linked session prompt for its brief.
- **proof.** `"$v" run tickets/server "handles comments, raw proof uploads"` — Post a comment and attach a PNG. Read back its type and bytes, then delete the ticket and check the board.
- **storage.** Run `"$v" run tickets/server "stores small ticket edits"` and `"$v" run tickets/migration "keeps a version 1 ticket board"`. Check incremental writes, concurrent edits, checkpoint and restart, and the first edit to a board saved by the previous version.

## Gotchas

Linking, assigning and starting are different actions. A page test does not prove the session pane. For pickup, stop or a runner control also use [Chief](chief.md).
