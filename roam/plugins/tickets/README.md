# Tickets

Project issue tracker for Pi Roam. Any session gets a focused Linear-style toolset to create, read, update, comment on,
attach proof to, and launch sessions from project tickets, with or without Chief enabled.

## Who works on a ticket

New tickets start in **Backlog**. To work in an ordinary session, choose **Start session**. It uses the project folder
unless you select a Git worktree. It opens an empty composer, links the session, and assigns the ticket to it. Linking
an existing session alone shares context without starting work or transferring ownership.

When Chief runs automatically, it can take **Todo** tickets that are unassigned or assigned to Chief. It waits for all
dependencies to be Done. It takes Urgent before High, Medium, Low and No priority. Your column order breaks ties.
Move a running ticket to Backlog or Todo to stop its thread. Moving it to Done or Cancelled also stops the thread.
The board works without Chief. The Git plugin is needed only to start a session in a new Git worktree.

## Views

- **Tickets page:** Switch between Board and List on desktop. Drag cards to reorder work. Open a ticket beside
  the queue, then use Previous and Next to read other tickets. Close the ticket to return to the board or list.
  On phones the grouped list fills the screen. Back returns to the row you last read. Unsent comments and edits
  stay with their ticket until you reload the page.
- **Search and filters:** Search the key, title or goal. Filter by priority, label or assignee. Turn on Show cancelled
  tickets to include Cancelled. Creating a ticket opens it and expands its group. If the search or filters would
  hide it, the queue clears them. Otherwise they stay in place.
- **Chief:** The same grouped list shows tickets beside Chief’s own run rows. A ticket with a run shows its state and Chief controls in the drawer.
- **Session side pane:** Browse, filter, create, and open project tickets while working inside any session, with linked
  tickets highlighted at the top.
- **Linked session prompt:** When a session is linked or assigned to an open ticket, the ticket brief, linked documents,
  and recent comments are injected into that session's system prompt automatically, and an empty session offers a
  one-click "Start working" action.

## Controls, values, and agent tools

Every control and value shown in the UI is backed by a matching tool under `gdezan__tickets__tracker__*`. Ticket references accept either a ticket's UUID or its readable key (such as `PI-12` or `#12`).

| UI control or value | Agent tool |
| --- | --- |
| Board, grouped rows, status and result counts, keys, titles, priorities, labels, assignees, blockers, comment counts, session links, search and filters (use `includeClosed` for Done and Cancelled) | `gdezan__tickets__tracker__list` |
| Ticket detail (brief, dependencies, earlier and recent comments, linked docs, proof, owner, sessions, activity) | `gdezan__tickets__tracker__get` |
| New ticket and column add buttons (title, goal, status, priority, labels) | `gdezan__tickets__tracker__create` |
| Save title/brief, change status, priority, labels or assignee, add or remove dependencies, docs and session links, reorder cards | `gdezan__tickets__tracker__update` |
| Post comment | `gdezan__tickets__tracker__comment` |
| Attach or inspect visual proof (screenshots/videos) | `gdezan__tickets__tracker__proof` |
| Start session (main folder or git worktree) | `gdezan__tickets__tracker__start_session` |
| Project key prefix and label catalog settings | `gdezan__tickets__tracker__configure` |
| Delete unstarted ticket | `gdezan__tickets__tracker__delete` |

In Code Mode, use `tools.gdezan.tickets.tracker`. For example:

```js
const tracker = tools.gdezan.tickets.tracker;
const { tickets: [created] } = await tracker.create({ tickets: [{ title: "Check export headers" }] });
await tracker.comment({ ticket: created.key, text: "Check UTC timestamps too." });
return tracker.get({ ticket: created.key });
```

Viewers can read the board. Participants can work on tickets. People need Editor to change the project prefix or label catalog.
Board/List, group expansion, filter chips, Previous, Next, Back, Close, Edit, Cancel and unsent drafts change only the view.
Start working fills the local composer without sending. The session banner uses the same ticket key and title as `list`.
Chief’s run controls use its [role tools](../chief/README.md), not the tracker tools.
