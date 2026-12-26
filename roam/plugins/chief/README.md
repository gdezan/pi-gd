# Chief

A Chief mode for a session: its agent gives whole tasks to threads of their own, watches them, and brings you what only
you can decide. The tasks, decisions, memory and documents belong to the project, so all its Chiefs share them. A project
gets its Chief thing when Chief is first switched on, or a task first queued, in one of its sessions. One that holds nothing goes
away when its last Chief is switched off, or when the server starts.

- One button beside the model in the message box chooses how the session works: **Off**, **Orchestrate** or **Chief**. It
  stands in for Orchestrate's own button. **Chief** and **Orchestrate** in the command menu open the same menu.
- With Chief on, the menu has the child lead (the model a new thread starts with), the roles' models for the threads'
  subagents, and the threads at work. **Save as default** keeps the models you chose, **Reset** goes back.
- On the start screen, what you set in the menu is for the session you start next.
- Turning Chief off, or choosing Orchestrate instead, stops no thread. The menu says how many go on.
- In the transcript, a card lists the threads one launch started, and **While you were out** has what needs you. That
  card stays true: answer, review or undo there, and the overview changes with it.
- **Overview** in the session's header opens the worklist beside the chat: every thread of the project, whichever Chief
  started it, by what waits for you, then the queue, and the project's memory, decisions and documents. The button is
  there once the project has a Chief thing, or while Chief is on in the session.
- **Board** in the session's header, **Board** in the worklist and **Open Chief Board** in the command menu open the board
  beside the chat. The header's button says how many tickets are queued.
- In gd-ui's sidebar, a Chief's session has Chief's sign, and its threads stand under it: what needs you first, then what
  is ready, at work and resolved. Folded, the Chief's row says how many there are of each. A Chief with open threads can't be
  archived there, and neither it nor its threads can be snoozed.
- A thread's header has **Back to** its Chief.
- With gd-ui on a phone, none of the three is in the bar. **Back to** is a row at the top of the sheet of views. The
  sheet's **Overview** and **Board** rows say what the header's buttons count, as `2 for you` and `3 queued`, both before
  a view is open and after.
- The project's Chief thing has no row in the sidebar and no page of its own. Its settings have the child lead of one
  project, or of every project for the thing in Pi.

## The board

Four columns that work flows through: **Queued**, **Working**, **Needs you & Ready** and **Resolved**. They stand side by
side in a pane 768 px wide or more. In a narrower one, and on a phone, they are tabs, one column at a time.

- **Add to queue** (or `N`) opens a drawer for a ticket: its title, brief, priority, what it waits on, whether it gets a
  worktree and Orchestrate, and whether auto-pull may start it. A list pasted as the title becomes one ticket a line. The
  drawer stays open for the next one. The new tickets go to the session's own Chief while that is on, else to
  the Chief of the project that was switched on last.
- A queued card says where it stands: **Up next**, its place in line, **Blocked** with what it waits on, or **On hold**.
  Drag it, or use its arrows, to change the order. **Start now** starts it, and so does dragging it to **Working**.
- Leaving a ticket's field saves it. **Start now**, Escape and closing the editor wait for the save. If it fails, your
  words stay, also while another pane covers the board: compare them with the ticket as it is, then **Save** them over it
  or **Discard changes**. If the ticket starts before they are saved, its thread's card shows them until you discard them. The
  ticket shows them too if you lose the right to change it.
- **Auto-pull** in the header starts the next tickets when a thread reports or closes, up to three threads at work. Beside
  it stands the ticket that would be next.
- A card opens in the drawer. There you change or delete a ticket, message or stop a thread, answer a question (`1`, `2`
  and `3` pick a choice), accept work or return it, and give a task to another Chief that is on. A ready card dragged to
  **Resolved** is accepted.
- **Undo** stands on a card for ten minutes after it was accepted.
- **Memory**, **Decisions** and **Docs** in the header open the same drawer. **Memory** says how many notes wait for you to
  promote or dismiss them.

## A task, from launch to end

| It is | When | What can happen |
| --- | --- | --- |
| Queued | A Chief or you kept it for later | Change it, move it, put it on hold, start it, or delete it |
| Starting | Its worktree and session are being made | It can fail, and its Chief is told why |
| Working | Its thread has the brief | Send it a message, or cancel it |
| Needs you | It reported a decision, or that it is blocked | Answer, and take the answer back |
| Failed | It could not start, or reported a failure | Send it a message, cancel it, or launch it again |
| Ready for review | It reported that it is done | Accept, or return it with what to fix |
| Resolved | You or its Chief accepted it, or closed it with a reason | Take the acceptance back |
| Cancelled | Someone stopped it | |

While auto-pull is on, queued tasks that are not on hold, and whose dependency is resolved, start until three threads are
at work. That happens when a Chief queues tasks, and when a thread reports or its task closes. Tickets a person adds may
be rough, so they start nothing by themselves until then. A Chief or a person can start more than three by hand. A task
that waited on another starts from that one's branch, merged or not. A Chief that is switched off starts no threads: its
queued task then goes to the Chief of the task that made room, or waits when that one is off too. High priority goes
before normal, and normal before low, until someone moves a task by hand. A pulled task that can't start fails, and its
Chief is told.

Accepting, closing or cancelling a task archives its thread, which leaves the sidebar and stops its worker. Taking an
acceptance back restores the thread, so you can return the work for fixes. A thread that waits for review stays.

A thread's own "done" never resolves its task. A thread that rests for two minutes without a report gets one reminder.
After that its Chief is told.

## Checkpoints

A thread that hangs reports nothing, so its Chief looks at it before it ends. The Chief sets a time for each thread at
work, 6 or 12 minutes ahead. If the task is still at work then, a message wakes the Chief with what the thread and its
subagents do. A thread that reported first, or a Chief that is off, gets none.

- All is well: the Chief sets the next time and ends its turn with `all_well`. The transcript shows nothing of that turn,
  and the session gets no unread mark.
- Something is wrong: the Chief steers the thread, or stops it and launches it again. Its work and its answer then show.
  A steer waits for the end of the command that runs, so a hung command takes a stop.
- A checkpoint waits for the end of a turn the Chief is in. `all_well` is refused in a turn that anything else began.
- The time of a working thread, in the worklist, on the board and in the cards, says **Checks at** on hover.
- The times are kept with the board, so a restart forgets none.

## What it changes for the agent

Off, nothing. On, for the session's main agent alone, the instructions in `instructions.ts` come with every request, so a
compaction or handoff doesn't lose them. They are sections of their own in the prompt, and only one that changed is sent
again: `chief` has a Chief's rules, `chief-child` a thread's, and `chief-context` the board as it is then, without what each
thread does at the moment.

- The Chief coordinates and does not implement. It launches threads with briefs that stand alone, answers routine
  questions, takes product and risky choices to you, and accepts work only with evidence.
- A thread's main agent gets instructions of its own: its task's and attempt's ids, how to report, and the project's
  curated memory, decisions in force and linked documents. It asks its Chief, not you.
- Reports wake the Chief, several at once in one message. A hold collects completions until it ends. A question or a
  failure never waits for that.
- In a git repository, each thread gets its own worktree and branch by default. Orchestrate starts off unless you or
  the Chief turn it on for that task. The thread inherits the models its Chief chose for each role.
- A thread can't accept its own work, answer its own question or direct its own task.

## Agent tools

In a session's scripts, under `gdezan__chief__board__`:

| Tool | What a person does or sees instead |
| --- | --- |
| `gdezan__chief__board__status` | The button and the menu: Chief on or off, the child lead and its defaults, the hold and its reason. Also the task the session is the thread of |
| `gdezan__chief__board__configure` | **Off** and **Chief** in the menu, the child lead's model, its **Save as default** (`for: "default"`) and **Reset**, and the settings of the thing in a project (`"default"`) or in Pi (`"global"`) |
| `gdezan__chief__board__overview` | The board, the worklist, both cards in the transcript and the counts: the queue in order, what blocks a ticket and auto-pull, each thread's state, brief, report, model, branch, attempts, times, subagents and Chief, each Chief's hold and last news, and the memory, decisions and documents |
| `gdezan__chief__board__launch` | Asks the Chief for work: only a Chief's agent starts threads |
| `gdezan__chief__board__queue` | **Add to queue** on the board and in the worklist, one ticket or a pasted list |
| `gdezan__chief__board__start_queued` | **Start now**, or a ticket dragged to **Working**. Pass `updatedAt` from `overview` as `expectedRevision` to start only that version |
| `gdezan__chief__board__reorder_queue` | A ticket's arrows, or dragging it within **Queued** |
| `gdezan__chief__board__set_queue_options` | A ticket's title, brief, **Priority**, **Waits on**, **Worktree**, **Orchestrate** and **Auto-pull** or **Hold**. Also its model, which the page doesn't show. Pass `updatedAt` from `overview` as `expectedRevision` to edit only that version |
| `gdezan__chief__board__delete_queued` | **Delete** in a ticket |
| `gdezan__chief__board__set_auto_pull` | The **Auto-pull** switch |
| `gdezan__chief__board__send_to_child` | **Send** in a working or failed thread's row. `steer: true` also reaches a turn that still runs, which the page doesn't do |
| `gdezan__chief__board__check_in` | Nothing: only a Chief's agent sets a checkpoint. A working thread's time says **Checks at** on hover, which `overview` has as `checkAt` |
| `gdezan__chief__board__inspect_thread` | Opens the thread and reads what it and its subagents do |
| `gdezan__chief__board__all_well` | Nothing: ends a checkpoint's turn without an answer |
| `gdezan__chief__board__report` | Nothing: a thread reports on its own task |
| `gdezan__chief__board__answer_decision` | A choice and **Submit**, or **Answer in words** |
| `gdezan__chief__board__undo_decision` | **Undo** after an answer |
| `gdezan__chief__board__accept` | **Accept**, or a ready card dragged to **Resolved**. It archives the thread |
| `gdezan__chief__board__undo_accept` | **Undo** after **Accept**. It restores the thread |
| `gdezan__chief__board__return_for_fixes` | **Return for fixes**, with what to fix |
| `gdezan__chief__board__resolve` | Nothing: closes a task without accepting a report, and archives its thread |
| `gdezan__chief__board__cancel` | **Stop thread**, which also archives it |
| `gdezan__chief__board__claim` | **Claim** in another Chief's row, and **Claim for another Chief** on the board |
| `gdezan__chief__board__update_task` | Nothing: changes a task's title or brief on the board |
| `gdezan__chief__board__hold_updates` | **Get updates now** ends a hold (`minutes: null`). Only a Chief's agent starts one |
| `gdezan__chief__board__memory` | Memory, on the board and in the worklist: the list, **Add to memory** (`save`), **Promote**, **Dismiss**, **Delete** |
| `gdezan__chief__board__decisions` | Decisions, as above: the list with the replaced ones, **Record a decision** (`record`), **Replace** (`supersede`) |
| `gdezan__chief__board__docs` | Documents, as above: the list, **Attach a document** (`attach`), **Detach** (`detach`) |

The rest of what the menu and the rows show has its tools elsewhere:

| Shown | Tool |
| --- | --- |
| **Orchestrate** in the menu, the roles' models, their **Save as default** and **Reset** | `gdezan__orchestrate__mode__status`, `gdezan__orchestrate__mode__configure` |
| The models to choose from | `pi__providers__model_provider__models` |
| The session's subagents at work | `pi__subagents__tools__list` |
| The threads under each Chief in the sidebar, with their signs and lines, and whose thread a session is | `gdezan__chief__board__overview`, `gdezan__chief__board__status` |
| **Open thread**, **Back to** a Chief, a thread by the name of what was learned in it, a linked document | `pi__things__workspace__open` |
| The documents to attach | `pi__things__workspace__things` |

**Overview** and **Board** only choose the pane beside the chat, which is the person's own view, so they have no tool.
`overview` reads what both show, and what their rows on a phone count. The phone's sheet has no action of its own.

## Limits

- The sidebar's tree is gd-ui's (`SessionTreeHooks`). Without gd-ui, Chief's sessions and threads are ordinary rows.
  They are too while the Chief is pinned.
- Chief has helpers of its own for quiet checkpoint turns (`all-well.ts`, `quiet.ts`), much like those of
  `gdezan.subagent-threads`, so that it works without that plugin. A fix in one may belong in the other.
- The start screen's choice is a person's: `setNext` has no tool. An agent switches the session it is in, with
  `configure`.
- An agent changes the mode, the hold and the Chief of a task for its own session only. `claim` takes a task to the
  caller. To give one to another Chief, a person uses **Claim for another Chief** on the board, or an agent asks that Chief to claim it.
- Only a person can answer Pi Roam's own requests for approval, such as a sign-in or a permission. A thread that meets one
  waits in its own session, and no Chief can answer for you.
- Worktrees come from `gdezan.git`. With that plugin off, or in a folder that is no git repository, threads work in the
  project's folder. Its folder `gd-git` must still be beside `chief`: the server code imports its contract, and Chief
  doesn't build without it.
- A checkpoint's turn is hidden by attributes of Pi Roam's transcript (`quiet.ts`). If Pi Roam renames them, those turns
  show, and nothing else changes.
- The live card's look relies on two attributes of Pi Roam's transcript, `data-transcript-user` and
  `data-transcript-drawn`. If Pi Roam renames them, the card still works but stands in a message bubble.
- In a project where Chief was never used, an agent can't save memory, decisions, documents or a default model for the
  project. It must switch Chief on first.
- Chief works in a project. A session outside one has no board to start threads from.
- A launch sent again with the same `requestId` starts nothing twice, but its card is written again.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/chief/test/*.test.ts"
```

`agent.test.ts` calls every tool from an agent's script, and its threads are real sessions on models that follow a script.
`page.test.ts` saves its screenshots in `PI_ROAM_SHOTS`, or else in `/tmp/pi-roam-shots/`. It runs in the untidy project
of `roam/test/shop.ts`.
