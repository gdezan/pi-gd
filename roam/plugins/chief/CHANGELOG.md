# Changelog

## [Unreleased]

- In a project without a remote, unsaved changes in the project's folder hold a merge up only where the ticket changes the
  same files. All other changes there stay as they are.
- Added the optional **Worker** model rule alongside **Reader** and **Reviewer** (shared through Orchestrate's defaults,
  with per-project overrides via `rules`).
- Tightened independent review instructions for ticket threads to enforce the 1/3/5-round cap per attempt (stop and report
  `failed` or `needs_decision` at the cap instead of running extra rounds) and keep round 2+ scoped to changes since the
  previous reviewed commit.
- On a Windows machine, a thread whose design is open can write its prototype's files again. Every write was refused, and
  the refusal named a folder in the ticket's worktree instead of the machine's temporary folder.
- A ticket is **Solo** or **Orchestrate**, which replaces Solo, Team and Relay. Tickets that had a team or a relay have
  Orchestrate on. Agent tools: `queue` and `set_ticket` take `orchestrate` instead of `mode`.
- The Simple model and the model slot of a ticket are gone: a ticket runs on the model named for it, or on **Default**.
  Queued Simple tickets get Default.
- **Rules** sets **Default**, **Reader**, **Reviewer** and **Chief itself**. Reader and Reviewer follow Orchestrate's
  shared settings until a project sets its own. Presets are gone. Agent tools: `rules` takes `defaultModel`, `reader`
  and `reviewer` instead of `models` and `preset`.
- Every code change now gets an independent review of its exact commit by a `review-…` subagent, also with Orchestrate on.
  Read-only tickets and deployments need none.
- While a design is open, the ticket's thread makes the prototype itself and starts only read-only subagents.
- A thread that goes in circles is replaced by a fresh ticket with a clean brief.

- Opening a conversation on a slow connection transfers less data. The project heading gets only Chief's status.
  Closed tickets show a short summary until you open a receipt. On a phone, the project list loads the first time
  you switch to Tickets.

- Chief writes far less to the server's store and its backup. A change stores only what changed, not the whole board, and a
  change that changes nothing stores nothing. What a thread does now is shown as before and is no longer stored: after a
  restart it shows once the thread is read again.

- Once a ticket's work merged and its thread is archived, its worktree goes by itself, with the packages installed in it. The
  branch, the ticket, its proof and the thread stay. A worktree with anything else in it, packages changed by hand included, or that another session has,
  stays, and the ticket's receipt says why. Tickets that merged before keep theirs. Agent tools: `shipped.worktree` in
  `overview`. Update Git first.

- Chief gets a stuck ticket going again by itself, such as after a timeout. If you tell it to try again in the conversation, that is
  enough, also when the ticket already stands under **For you**. Such a purely technical question goes away by itself once the
  work is reported done. Approvals, choices, permissions and your own limits still need your answer on the ticket, and so
  does each question you had before this update. Agent tools: `ask_person` takes `technical`, and a question in `overview` can be a `blocker`.

- Reviewed work no longer asks you to act when someone's uncommitted changes in the project folder keep it from merging. It
  says what is in the way, Chief looks into it, and Pi merges it by itself once the way is clear. The changes are never
  touched. You are asked only when Chief has a question for you. Tickets that were stopped by this already go on too. Agent
  tools: `ask_about_merge`, and `shipProblem` in `overview` has `blockedBy`, `sessions` and `decision`. Update Git first.

- Chief's page, the threads you are likely to open from it, and what you just left now open faster. They load before you
  tap them, without marking anything read or showing you as present.

- Chief’s messages now reach a thread at work at its next step, once the call it runs has ended, not after its turn.
  What you send from the ticket still waits for the turn to end. Agent tools: `send_to_child` takes `steer: false` to wait.
- A deployment of merged work no longer waits for a place among **Threads at once**, nor takes one from other work. One runs at
  a time, and the next one says which it waits for. Each names its target, and projects take turns on one target. Holds, **Waits on**, your start rule, review and reports work as before.
  Agent tools: `queue` and `set_ticket` take `deploy`, and `overview` gives it.
- When several tickets hit the same failing check, one thread repairs it and the others go on with their own work. A ticket
  with nothing else left says **Waits on** and the ticket that repairs it. If the owner stops or is cancelled, another ticket goes on with what
  was found. Each ticket still has to pass the check on its own work before its review, and a different failure of the same
  test gets its own owner. Agent tools: `claim_failure`, `settle_failure`, and `failures` in `overview`.
- Every code change is held to Orchestrate's standard for the design of code, also where the brief doesn't say so. Threads follow
  it in each mode, and their reviewers and Chief send back needless pass-through modules and bloated interfaces that the change
  brings in, but ask for no cleanup of other code.
- Solo work on the Default model is reviewed in its own thread, by a fresh reviewer that only reads, and no longer in Chief's
  conversation. Chief gets the findings with what became of each, and still decides alone. Work doesn't pass while that
  review is missing, failed or of an older commit. Work that was reported but not reviewed at the update goes back to its thread once
  for it. Pi refuses a report of a passed review unless a reviewer that started in this attempt gave a verdict on that very commit, and a
  review alone doesn't stand for the project's own checks. Agent tools: `report` and `overview` have it as the check
  `independent code review`, and `inspect_thread` gives the whole answers of these reviewers in `said`.
- Chief's tickets live in Tickets and stay in step with it. Moving a running ticket to Backlog or Todo stops its thread; in
  Todo it waits until you assign it to Chief or start it. A ticket that a person or a session takes is theirs: Chief stops
  and leaves its status and assignee alone. A failed or closed ticket moved to Todo is queued again. A ticket done in
  Tickets no longer blocks what waits on it, a deleted one does not come back, and **Delete ticket** deletes it in both
  (one with a thread stays cancelled, and the thread is archived). A taken ticket can't be started in Chief.
  Priority orders the queue, and **Expedite** raises the priority where it has to. Older boards move over with their proof
  and history. The project's decisions and documents are dropped.
- Each open ticket says why its work goes on or doesn't: at work, queued for a free place, waiting on other
  tickets, a usage limit, you or Chief, a machine Pi can't reach, or stalled. Where the evidence is missing it says **Unknown**.
  The words go as soon as the cause is gone. A long command is never called a stall, and a thread that waits, or whose
  reason can't be read, is not reminded to report. `inspect_thread` lists the subagents that wait first. The thread's words in the sidebar are
  the same reason, and `activityLine` is left out while it applies. Agent tools: `condition` in `overview` and `inspect_thread`.
- Tickets that would change the same thing, such as the board's stored format, now do so one after the other. Chief names
  it in the brief, or a thread claims it once it turns up, and Pi has the later ticket wait for the earlier. A thread that has to wait does
  the rest of its ticket, rests without reminders and is told when it is its turn, with what landed. If the ticket before is
  cancelled, Chief is asked for each claim who makes the change. No more threads go on at once than the rules allow, and a thread that claims
  late hears what landed since it started. Other work in the same files goes on as before. The brief shows it as **Changes alone**. Agent
  tools: `claim` for a thread, and `claims` in `queue`, `set_ticket` and `overview`.
- When a machine can't be reached, its tickets wait and say so, and tickets on other machines go on. Chief asks for the
  machine at most once every 30 seconds for all of them, also through a restart, and tells each thread at work there, and
  itself, once. When it is back,
  queued work starts, reported work ships and the threads go on, each once. What is on hold stays on hold, and nothing that
  may have happened is done again: no second worktree for a ticket, also when Pi restarts while one is made, no second push,
  and no new pull request for one that was closed. Agent tools: `overview` gives `outages`.
- Rules are read and saved while the project's machine does not answer. Agent tools: `rules` then says `shipNotChecked`
  in place of an error.
- A ticket can wait on several others, and starts once all of them are resolved, whichever is done first. Tick them under
  **Waits on**. Work that can start is never held up by work that waits. A ticket no longer starts when one it waits on is
  cancelled or deleted: it says so, until you take that one off. Agent tools: `dependsOn` in `queue` and `set_ticket` takes one
  id or a list, and `overview` and the tools that answer a ticket give a list.
- A Simple ticket with a mechanical change in more than three files is briefed in batches of one to three, so its edits come
  in step by step. Files that must change together stay in one batch. Smaller tickets keep their short brief.

- A ticket's worktree from origin's default branch is set up before its thread starts, where the project's `t3.json` declares a
  setup: dependencies are there, and a setup that fails is the reason on the failed ticket. Start it again once that is fixed.
- Pi checks that finished work merges into its base before Chief reviews it. A conflict goes back to the thread first, so no
  review is spent on work that has to change. If the base can't be read, the ticket says so and the review goes on. Work
  that waits for its review is checked again when another ticket merges. The merge itself is still checked when it ships.
  Agent tools: `overview` gives `mergeCheck`.
- When something lands on the base in files that a thread changes too, Pi tells that thread once: the new base, the files and
  what landed. It looks at the difference when it suits it, keeps the checks that still count and runs only those that the
  change touches. Threads that work elsewhere hear nothing. **Activity** on the ticket shows it. Agent tools:
  `overview` gives it in `history`.

- Choose when designs are prototyped (automatic, every UI change, on request, never), how many alternatives there are
  (2 to 5, exactly as many as you set) and who chooses: you, Chief, or you for major changes only. Set it for the project under **Rules**, or for one
  ticket in the sentence under its brief, which shows what applies. **As the project does** takes a ticket's own value
  back. Whoever chooses, the choice ships nothing. Agent tools: `designRules` in `rules`, `queue` and `set_ticket`, and
  `designs` in `overview`.
- Work with an approved design ships only once it was compared with that design. Its proof shows **Approved design** and
  **Built** side by side, at one size and in the same state, and the card says whether it matches. What differs or was not
  shown goes back to the thread, and only your **Agree to this change** on one exact difference lets the work differ in it.
  A match asks nothing more of you. A design that Chief chose is compared too, and still only you agree to a difference.
  With several approved designs, each view names its own. Open work that passed review before this goes back to Chief.
  Agent tools: a visual in `report` takes `design`, `report` takes `designChange`, `review` takes `designs`, and
  `save_design` gives `compared`.
- Tell Chief what you think of a prototype's directions, and the same ticket shows another round: riff on one, combine
  some, change anything, or start over. What you asked before still holds until you start over, and the ticket lists it. None
  of it chooses a direction, so nothing is built until you press one. A wish or a choice about directions that a newer round
  replaced is refused. Agent tools: `refine_design`, and `overview` gives `designWishes`.
- A ticket keeps each round of its design: the options, the pictures, all that was said of it, and the working prototype as you saw
  it. **Open the chosen design** opens the approved one, also after later reports, on closed tickets, and when the thread and
  its files are gone. Threads build by it, and reviewers compare the work with it. Agent tools: `overview` gives
  `designRounds`, and `save_design` gets a round with its page and pictures.

- When a thread sends two reports at once, the one sent last always stays, with its pictures, also when the first one's
  files take longer to copy or both come in the same millisecond. A report whose files can't be kept leaves the last one
  as it was. Agent tools: `overview` gives each report's number as `latestReport.revision`.
- Chief's review counts only for the exact report it read. When the thread sends another one meanwhile, also for the same
  commit or without one, the verdict is refused and nothing ships; Chief reads the new report and reviews that. Agent
  tools: `review` takes the report's `revision`.
- Pictures, videos and prototype pages of a report that was cut off, by a restart for example, no longer stay in Pi's data. Those
  that a ticket shows, and those of a report still coming in, stay.

- A ticket's checks say whether each passed, failed or was skipped, and whether it is required, optional or informational.
  Only required ones decide whether work passes review, and leaving out one that failed doesn't settle it. A rerun shows the
  run it replaced below it, also from an earlier report. Agent tools: a check in `report` takes `result` in place of
  `passed`, and `purpose` and `rerunOf`. A required pass on an
  earlier commit counts for a new one only if it runs again or the thread says why it still applies: `stillApplies`. `overview` gives `earlierChecks`.

- Search the project's earlier work above the tickets: tickets, closed ones too, and messages. A message opens its
  conversation at that place. You find only what you may read, and an archived conversation offers to be restored. Chief
  can search tickets, read the conversations its agent has a role in, and show you its **Sources**. Its tool calls and
  their results keep no words of those conversations. **Open thread** shows only while you may read the thread. Agent
  tools: `search`, `read_conversation`, `cite`.

- A **Design first** ticket now waits for you before it builds. It stays under **For you** with its directions, also after a
  restart, and frees its place for another ticket. Until you choose, its thread and subagents can only read and prototype:
  shells and edits in the project are refused. Only a person can choose, and only the version they saw. Choosing ships
  nothing: **Ask me** still asks. **Ask for other directions** gets another round, and **Undo** stops the work again. A
  question from before this version is asked anew, and an earlier choice counts only where you picked a direction. Agent
  tools: `overview` has `designChoice`, and `undo_decision` takes the `decisionId` of the answer.

- An answer to a thread's question now stays on its ticket, and other threads no longer get it. Only a decision that you
  or Chief records is shared with the project. The decisions you have stay as they are. Agent tools: `overview` gives each
  ticket's `answers`, and `decisions` records what is to last.

- Chief is told to keep reviews, returned work, merge conflicts and retries out of the conversation. **Activity** on each
  ticket lists these steps. Chief still asks at once what only you can decide, and says once what came of shipped work, also
  after **Start fresh** or a restart. Agent tools: `all_well` ends any routine turn, and `overview` gives each ticket's
  `history`.

- **Expedite** puts a queued ticket first, so that a small request doesn't wait behind larger work. It starts at the next
  free slot, interrupts nothing, and still keeps to holds, dependencies and your start rule. Chief gives an independent
  request its own ticket, also in a file that another ticket changes, and sends a correction to the ticket that has the
  work. Agent tool: `expedite`.

- A **Design first** ticket asks with a prototype: **Try the directions** opens three working directions over the whole
  page, one at a time, with their names and trade-offs. Switch by key, pointer or touch. Your project stays unchanged
  until you choose. Agent tool: `report` takes `prototype`, and then no `recommendedOption`.
- On a phone, a ticket's question in the conversation stays in view when you open it from the tickets. The conversation no
  longer pulls it back behind the header.

- Chief marks a ticket **Design first** when its layout or interaction is still open, and says why. Routine fixes and
  approved designs go straight to work. Your own word decides, in the conversation or on the queued ticket. Agent tools:
  `queue` and `set_ticket` take `design`.
- A question of a thread or its subagents goes to Chief first, also one asked with a question card. Chief settles what the
  brief and earlier decisions answer, and brings you real choices once. A thread marks a question that needs your approval,
  and it is yours from the start: only your own answer on the ticket counts. So is the choice between a prototype's
  directions, for which nothing is recommended. A report where two options share a label is refused.
- An answer comes as one message to the thread or subagent that asked, also when Pi restarts right after you gave it. It
  names the question, its target or prototype, and what the chosen option said. A new report no
  longer drops a question you were shown. **Undo** stops an answer that was not sent yet, and one on its way is followed by
  a message that takes it back.
- Agent tools: `ask_person` for Chief. `answer_decision` and `undo_decision` are Chief's alone and take a `questionId`.
  `report` takes `approval`.

- An unread answer from Chief puts a green dot on the project icon and a one-line preview under the project name.
  Both disappear when you see the answer in the conversation.

- On touch screens, the project opens Chief. Running threads and tickets that need you appear under the project.
  **Next** and **Shipped** stay on the board, out of the sessions list. Folding the phone keeps what you write in a ticket.
- On touch screens with gd-ui, Chief's page has one bar, as a chat has. **Show tickets**, **What it knows**, **Rules**
  and **Start fresh** are in its ⋯. It opens on the conversation where there is no room for both.
- A ticket that folds no longer drops its last part at once.
- The panel button at the top right hides the tickets so the conversation and composer have more room. Press it again
  to bring the tickets back at their previous width.
- Three models instead of seven: **Default**, **Simple** and **Reviewer**, for tickets and helpers alike. **Rules** has
  presets that set all three at once. Your old choices move over, and a queued heavy ticket keeps its model.
- A ticket is done **solo**, with a **team** or in **relay**, where a fresh agent takes over at each step.
- Chief's own subagents only read. Chief and its threads can't sleep in the shell to look again. After a trivial merge
  conflict, a thread runs only the checks of what it touched.
- Agent tools: `slot`, `slotWhy` and `mode` replace `level`, `levelWhy` and `team`, and `rules` takes `preset`.

- A finished ticket leads with a short briefing in plain words and with proof you can see: screenshots, before and after
  pairs, GIFs and videos, which open large and play. Checks, evidence and commits are folded under **Technical details**.
  Pi keeps its own copy of each file. Agent tools: `report` takes `briefing` and `visuals`, and `save_proof` gets a copy.
- Chief's conversation shows its own subagents above the message box and their reports in the transcript. Open a
  subagent in a drawer, stop it or clear it without leaving the board.

- Chief waits for provider limits to reset before starting more tickets on that provider. A clock marks threads that
  resume by themselves. A decision keeps the line breaks in its answer.

- Removed project Memory and thread proposals. The old notes and proposals stay in private storage. The keyboard reaches
  Decisions and Documents in **What it knows**.
- New tickets start with Orchestrate off, even for heavy work or in a worktree. Choose a team separately.

- A project has one Chief, with a page of its own: the conversation, and the tickets beside it. Chief picks a level and a
  model for each ticket, reviews the exact commit a thread reports, and Pi merges it, opens a pull request or asks you
  first, by rules you set for every project or for one. This replaces the mode, its button and menu, the Overview and the
  Board. Old boards move over by themselves.
- **Quick note to Chief** (Ctrl+J, or ⌘J on a Mac) writes to a project's Chief from any of its sessions, without leaving
  it, and shows the answer there briefly. The same key again opens Chief's page. A focused terminal keeps Ctrl+J.
- With gd-ui, the project's name in the sidebar leads to its Chief's page, and tells a screen reader how Chief stands.
  The conversation's own session has no row, and its address leads to that page too.
- Accepting, closing or cancelling a task archives its thread. Undoing an acceptance restores it.
- Checkpoints: a Chief looks at each long-running thread on a schedule, with what the thread and its subagents do then. It
  steers or stops one that hangs. A look where all is well leaves nothing in the transcript and no unread mark.
- Agent tools `check_in`, `inspect_thread` and `all_well`, and `steer` for `send_to_child`, which reaches a turn that still
  runs. A working thread's time says when its Chief checks next.
- A queue for each project: tasks with a priority, a dependency and a hold wait until someone starts them, or until
  auto-pull does. Agent tools for all of it.
- Auto-pull keeps up to three threads at work: it starts tasks as soon as a Chief queues them, and more as threads report
  or close. A task that waited on another starts from that one's branch.
- A Chief is told when there is room and its queued tasks could start, also those on hold.
- A Chief works side by side by default, and writes to you in a few plain sentences.
- A ticket's unsaved words stay when a save fails, when the ticket changed or started elsewhere, and behind another pane.
  **Start now** and closing wait for the save. Agent tools `set_queue_options` and `start_queued` take `expectedRevision`.
- Someone who loses the right to change a ticket still sees their unsaved words, and can discard them or leave.
- The board, the overview, the menu and the settings say that they load, failed or are not available, instead of an empty
  pane or models that never come.
- When you delete a ticket or detach a document, focus moves to the next row or the heading.
- In gd-ui's sidebar, each Chief's threads stand under it, with their state, and the Chief's row says what its folded
  threads need. A thread's header leads back to its Chief.
- With gd-ui on a phone, **Back to** its Chief, **Overview** and **Board** are in the sheet of views instead of the bar,
  and their rows say how many threads wait for you and how many tickets are queued.
- The project's Chief thing has no row in the sidebar any more.
- A board for each project, in a pane beside the chat: queued, working, needs you and ready, and resolved, side by side, or as tabs in a
  narrow pane and on a phone. Drag tickets to order or start them, paste a list to queue many, and open any card in a drawer to act on it.
- The worklist beside the chat has the queue. **Overview** and **Board** in the session's header show only where Chief is
  used. The worklist and the command menu open the board too.
- The counts of threads at work leave out queued tasks.
- A project gets its Chief thing when Chief is first used there, not when the server starts. Boards stay stored.
- Orchestrate and Chief no longer stay on together after a switch that failed, or one that started the session's worker.

## [0.1.0]

- One button in the message box and on the start screen for how a session works: Off, Orchestrate or Chief, never two at
  once. Its menu has the child lead's model and the roles' models, for a session or as the default.
- A Chief starts threads of their own from briefs, each with a worktree and branch in a git repository. A launch sent
  twice with one `requestId` starts one thread.
- Threads report that they are done, blocked, failed or need a decision, and that wakes their Chief. A hold collects
  completions, and a question or a failure comes at once.
- A thread that stops without a report is reminded once, then its Chief is told.
- A card in the transcript for each launch, and one of what happened while you were out, where you answer, review and
  undo.
- The Chief Overview, beside the chat and on a page of its own: every thread of the project, and the memory, decisions and
  documents its Chiefs share.
- Threads propose what they learned, and you or a Chief promote or dismiss it. Every new request of a thread has the
  curated memory, the decisions in force and the linked documents.
- Agent tools for all of it, under `gdezan__chief__board__`.
