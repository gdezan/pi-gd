# Chief

A project has one Chief: a lead agent you talk to. It splits your work into tickets and gives each ticket a thread, which
is a session of its own. It reviews what comes back, and Pi ships it by the rules you set. Chief asks you only what it
can't decide itself.

- Chief starts with your first message in a project. Until then nothing is made and nothing costs anything.
- Chief's conversation is an ordinary session. The tickets live in [Tickets](../tickets/README.md) (`gdezan.tickets`),
  and Chief keeps its rules and execution runs on the project, so they stay when you start a new conversation.
- Chief plans, answers threads and reviews. It never codes, merges or pushes.

With [gd-ui](../gd-ui/README.md), a green dot on the project icon and the first line of Chief's message below the
project name mean you have an unread answer. This includes the outcome of a ticket that shipped by itself. In a
phone chat, press the preview to open Chief. The dot and preview go away when you see the answer in the conversation.
Reading it does not answer any questions or accept work. A later tool step does not replace the preview. If the
answer has no line to show, only the dot appears.

## What Chief tells you

Each answer of Chief marks the project unread, so its instructions tell it to answer only when you gain something from it.
That is a rule for a model, not a guarantee: Chief can still answer when it should not.

- **At once:** a question only you can answer, work that waits for your approval, and a failure Chief can't solve.
- **Once:** a material delay. And, when the work shipped, its outcome with what is not verified or still open.
- **On the ticket only:** reviews, returned work, merge conflicts, retries, answers to threads and check-ins. Chief ends
  such a turn with `all_well`. The conversation shows nothing of it, and the session gets no unread mark.

**Activity** on a ticket lists these steps, the newest first. It keeps the last 60, each with up to 300 characters.

Pi itself checks the other side: Chief can't end a turn in silence when you wrote in it, when you were not told yet of
shipped work, or while a ticket of that turn waits for you or its thread stopped. `all_well` has to be the last call, and
Pi checks again as the turn ends.

An outcome stays with its ticket until Chief gave an answer after it heard of it. If you press **Start fresh** before that,
the new conversation gets it. If Pi restarts, Chief hears it once. Pi doesn't check the words of the answer. What is a
material delay is Chief's own judgment too.

## The page

The conversation is on the left and the tickets on the right. Drag the divider or focus it and press Left or Right to
move it by 16 pixels. Home makes the tickets as narrow as possible and End makes them as wide as possible. Chief remembers
the width and whether the column is open for this project on this device.

On a narrow screen, or when both columns cannot fit, use the **Conversation** and **Tickets** tabs. The number on **Tickets**
says how many wait for you, else how many are open.

The header has:

- **Start fresh**: ends the conversation and stops Chief's turn. It keeps the tickets, the threads at work and the rules.
  **Read the earlier conversation** opens the last one.
- **Rules**: a drawer with how Chief works. Beside the button stands how many rules are only this project's.
- **Back**, or Escape while Chief rests: the session you saw last.
- **Hide tickets** / **Show tickets**: the panel button at the far right gives the conversation and composer the whole
  width or brings the tickets back. It does not change the tabs on a narrow screen.

In the conversation, a card names the threads that started. **While you were away** has what finished and what needs you.
You can answer there or beside it: both show the same board.

**Chief's own subagents** stay in the conversation. They are not ticket threads. With
[Subagent threads](../subagent-threads/README.md), the pill above the message box shows their activity. Press it to
see the list, stop work or clear finished subagents. Expand a report in the conversation or press a name to open that
subagent in a drawer. A ticket's subagents stay in its thread.

On a touch screen with [gd-ui](../gd-ui/README.md), the page has the bar of a chat, and all its controls are in ⋯. It opens
on the conversation where both would be under 640 px wide. **Show tickets** in ⋯ brings the tickets beside it, or in its
place on a phone. It has no **Back**: the list is beside it, or one press away.

### Search earlier work

The field above the tickets searches the project's work, closed tickets too. A hit has all your words, each by its start.

- **Tickets** match by title, brief, questions, answers, report or review. **Open thread** leads to the conversation.
- **Messages** are what was said in the project's sessions. Each one opens its conversation at that message. Pi Roam looks
  for the best 100 in all your projects, and only those of this project show, so some can be missing.
- **Show more** adds the next ones.

You find only what you may read. A ticket is on the board for everyone who reads the project. Where its conversation is
not yours to read, the ticket says so and has no link. When you lose access while the hits are on the screen, the messages
and links go away. A closed ticket's conversation is archived, and Pi Roam lets nobody read it there. **Restore to read it**
brings it back, for those who may.

Ask Chief about earlier work, and it shows the messages it used as **Sources**. Each one leads to the original message.
Its name, words and link show only while you may read it.

Chief's own transcript keeps none of what it read. Its calls and their results hold only names such as `chief-page-…`, also
after a call that failed. The server gives what is behind a name to whoever may read that conversation at the time: the
text to Chief with each request to its model, and the words of a source to you. A session that moved to another project
does not count as this project's any more, also once it is archived there.

Chief reads another session only when you give its agent a role there. Without it, Chief finds tickets but can't open
their conversations. **Viewer** in the project's **Share** lets Chief's agent read every session of the project that is not
private, now and later. Pi Roam then makes Chief's own session private, so others no longer see it. Share it again only
with people you trust with all that Chief can read: Chief's own words may tell of it, and they stay in its conversation.

## In a phone's list of sessions

With [gd-ui](../gd-ui/README.md), press the project's name to open Chief's conversation. The arrow folds the project.

- Running threads branch from the project as on a computer. Press a thread to open it, including when it asks a question.
- Tickets that need you unfold in place, one at a time. Answer a question, **Accept** or **Return for fixes**, or
  handle a failure.
- The sidebar of a wide touch screen has the same, beside the page. What you write in a ticket stays when the phone folds.
- "2 need you" at the list's head counts these tickets, and opens them one after another.
- **Undo** stands there for eight seconds after an answer, as on the board.
- For **Next** and **Shipped**, open the project and choose **⋯ → Show tickets**.

These are the board's own controls, so the agent tools for the board cover them.

## The board

| Section | What it has |
| --- | --- |
| **For you** | Questions that Chief brings you, failures, work that waits for your yes, work that could not ship, and what Chief asks about a merge that waits for changes in the way. It shows only when it has something |
| **At work** | Threads that start or work, tickets that Chief reviews or whose question it settles, tickets that ship, and reviewed work that waits to merge |
| **Waits on: …**, on a ticket with a thread | The thread rests until that ticket has changed what both claim |
| **Queued for a free place**, on a ticket with a thread | It is its turn to change what it claimed, and it goes on once fewer threads work. While its provider's usage limit holds it up, that is named instead |
| **Next** | The queue, in the order in which it starts: by priority, and within one priority in the order you gave it |
| **Shipped** | Closed tickets. Each has a receipt: how it shipped, the checks, the review and who accepted it, with their words |

A queued ticket says where it stands: **Up next**, its place in line, what it waits on, **On hold**, or **Starts when you
say so**. Open it to change it:

- The sentence under the brief says how it will be done. Its words are the controls: the Default model or another one, Solo
  or Orchestrate, whether it starts with the design, what happens when it is done, and which tickets it waits on.
- **Waits on** takes any number of open tickets. What you tick is saved when you close the list. The ticket starts once
  all of them are resolved. See "When a ticket waits on others".
- Leaving a field saves it. If a save fails, your words stay until you **Save** them again or **Discard changes**.
- Move it with its arrows, with Alt and an arrow key, or by dragging it.
- **Expedite** puts it first, so that it starts at the next free slot. Where the first ticket has a higher priority, the
  expedited one gets that priority too. It interrupts no thread. A ticket on hold, one that waits on another, and one
  that you start by hand still wait. Of two expedited tickets, the last one goes first.
- **Hold** keeps it from starting by itself. **Start now** starts it whatever the rules say, and so does dragging it to
  **At work**.

Once a thread has a ticket, only its title, brief, design step and design rules can change, by asking Chief. Its
model, its choice of Solo or Orchestrate and its place in line are settled.

### Deployments

A deployment puts work live that is merged already. It takes minutes, so it doesn't wait for a place among **Threads at
once**, and takes none: with two places, two other tickets and one deployment can work. Chief marks such a ticket as it
queues it, or while it is queued, and names its target: the host name of the installation it changes, as in `artemis`.
Its row says **Deployment to artemis**. Nothing guesses it from a title.

- **One at a time.** The next deployment of the project waits, whatever each one deploys. Projects take turns too: while one
  deploys to a target, the deployments of all others to it wait, also through a restart of Pi. Deployments of two projects
  to two targets go on side by side. One is over when its review passed or you closed it, and its thread is put away. One
  that asks something or waits for its review still counts, because it may go on. One that failed is over when its thread
  rests. If the project's Chief is removed, Pi stops its deployment first.
- **Everything else holds as for any ticket**: **Hold**, **Waits on**, **When I say so**, a provider's limit, a machine that
  is out, the review and the report. **Start now** starts one at once too, but not while another one is in progress.
- Where another project has the target, the ticket says so, and not which project or ticket that is.
- **Only deployments.** One names under **Waits on** at least one ticket whose work it deploys, works alone in the project's
  folder, and has no design, worktree or branch. Anything else is refused, and so is a report with a commit: a change of
  the code is a ticket of its own.
- It starts while a worktree of other work is still being set up.
- Chief doesn't deploy by itself because of this. It does so when you ask, or a decision in force says so.
- Tickets from before the update stay as they are. Chief can mark one that is still queued. One that deploys already has no
  mark, so nothing waits for it, in this project or another: start the first marked one once it is done.

With Provider usage installed, Chief skips tickets whose provider is at its limit. They keep their place in line.
Chief checks the model you chose or the Default model, and tries again at reset. **Start now** still works.
A thread set to resume at reset keeps its place **At work**. Its clock shows when it will resume. Chief waits to check
on it. If Chief itself is waiting for a reset, reports stay on the board until it can read them.

### When a machine can't be reached

A computer that sleeps or loses its connection stops only the work that needs it. Its tickets say **Waits for** and the
machine's name. Tickets on other machines go on.

- Chief asks for the machine at most once every 30 seconds, for all projects and threads together. A restart of Pi doesn't
  shorten that. No thread is told to ask by itself.
- A thread at work there when the machine is lost is told once that it is out and once that it is back. A thread that is
  idle or waits for you is not told. Chief is told once that a machine is out, not that it is back.
- Queued tickets keep their place and start once the machine is back. Reported work is checked, and passed work ships. A
  ticket on hold stays on hold.
- Nothing that may have happened is done twice. A thread is told to look at what a command left behind before it repeats
  it. Shipping finds a merge or pull request that was already made. A pull request that somebody closed is not opened
  again, and a branch that somebody changed is not pushed over: the ticket says so and waits for you.
- If the machine was lost while a ticket's worktree was being made, the ticket fails and says so. Start it again once the
  machine is back: it takes that worktree if it is whole, and never makes a second one. After a restart of Pi in that
  moment Chief looks by itself. A worktree that was left unfinished is named on the ticket, for you to check and remove.
- You can still read and change the tickets and the rules. The rules only can't say which ways to ship work there. What needs the machine at
  once, such as **Take it back**, is refused and changes nothing.

Agent tools: `overview` gives `outages`, with what waits. `rules` gives `shipNotChecked` while the machine does not answer.

### When several tickets hit the same failing check

One thread finds the cause and repairs it for all of them. The others go on with the rest of their work. A thread with
nothing else left says **Waits on** and the title of the ticket that has it, as for any other ticket it waits on.

- A thread claims a failing check that its own change doesn't plainly explain, before it looks for the cause. Of threads
  that claim at the same moment, exactly one gets the failure.
- A failure is the same one if the test, the error and the base commit are the same. The folder of the ticket's own checkout
  is left out of the names, and any other path counts: `/users/profile` and `/orders/profile` are two failures. If only the test is the same, the
  thread compares the errors and says whether it is. A different failure of the same test gets its own owner.
- The thread that has it first checks whether the failure is there without its own changes. If not, the failure is its own
  to fix, and the next ticket that still has it goes on.
- If the owner is cancelled, fails, is archived, rests without a report or has to wait for a claim, the failure goes to
  another ticket that hit it, with what was found so far. If none can go on, the failure waits for the next one that hits
  it. The owner or Chief can also pass it on, and it then comes back to that thread only if no other one can take it.
- The other threads are told of the repair once, take it into their own branch and run the check there. A thread that
  waits for an answer gets the answer first. **A repair passes
  nobody's check:** each command that failed holds the ticket's review up until it passes on that ticket's own work, also
  where several fail for one cause, and from the first claim on, before it is clear which failure it is.
- If the failure is still there with the repair in, it opens again, and one thread has it again. A thread that tried an
  older repair gets the newer one instead.
- A thread that waits only for a repair takes no place among the threads at work, nor does one that stopped before the
  repair, so that can go on with a limit of one. It keeps its place while a subagent of it works or it waits for a machine, and goes on with the repair once there is
  room.
- Work that was reported goes on with a failure or a repair once there is room among the threads, and says so until then.
- A thread can't report its work as done while it still has a failure to repair.

This changes neither the number of threads at once nor any rule for review and shipping.

Agent tools: `overview` gives `failures`. `claim_failure` and `settle_failure` change them.

### Design first

Chief judges each ticket that changes what people see or do, apart from its model and Orchestrate, and says why:

- **Design first**: the layout or interaction is still open, as in a redesign of the mobile navigation. The list says so,
  and the open ticket gives the reason. The thread has working directions made before it changes production
  code, three unless the design rules say otherwise, and asks which one to build. See "Try the directions". Then it stops until you choose. See "While a design waits".
- **Straight to work**: the result is clear, as with a broken button, a label to remove or a mockup you approved.

What you say goes over Chief's view. Tell Chief "just build it" or "show me options first", or choose it on the queued
ticket. Agents can't change your choice without your word. The choice stays with the ticket, and its thread is told of it
with every request.

### Design rules

Three rules decide what follows from that view. **Rules** sets them for all projects or for this one, and the sentence under
a queued ticket's brief sets them for that ticket alone. The sentence shows what applies. **As the project does** drops the
ticket's own value.

| Rule | Values, the starting one first |
| --- | --- |
| **When to prototype** | **Automatic**: where Chief finds the design open. **Every UI change**: each ticket that Chief marks as changing what people see, also a clear one. **On request**: only where you ask for it. **Never** |
| **Alternatives** | 3, or 2, 4 or 5. A number you set is exact |
| **Who chooses the design** | **I choose**. **Chief chooses**. **I choose for major changes**: Chief chooses only for a change it marks as small, and one with no mark is yours |

- The nearest word counts: the ticket's own **When to prototype**, then what you said of its design step, then the project's
  rule. So "show me options first" gets a prototype also under **Never**, and "just build it" none under **Every UI change**.
- Where Chief chooses, the question goes to it with the pictures, and nothing is built until it chose. You can still choose on
  the ticket. If you ask for another round, there or through Chief, that round is yours too.
- A prototype with another number of alternatives than you set is refused, so its thread makes the right number first. Only
  another round that you ask for can have a different one. While nobody set a number, two do where a third would repeat one.
  A version that was shown can only be reported again with the same alternatives.
- A design is yours whatever the rule says when its thread marks it for your approval, and once it waits for you. If
  you make yourself the one who chooses, a design that waits for Chief comes to you. One that Chief chose before stays
  chosen: **Undo** or **Design first** opens it again, and then it is
  yours. The ticket's sentence says when a design is yours although Chief chooses by default.
- The rules of a ticket are fixed when its thread starts, so a later change of the project's rules doesn't touch it. One from
  before there were rules goes on with the starting values.
- They change nothing about Orchestrate, and nothing about shipping: whoever chose the design, **When done** still decides.

### Try the directions

A question about a design has the button **Try the directions**, on a desktop and on a phone. It opens a prototype over the
whole page: one working direction at a time, with its name, what it is best for and what it costs. Switch with the picker
at the bottom, or with the keys 1 to 5, Left and Right. The widget remembers the direction you left open. Close it with the
cross or a phone's Back, then choose a direction in the question, or press **Ask for other directions** and say what
should be different.

The ticket's thread makes the prototype itself, in a widget of its session. It writes its files into a temporary folder,
`/tmp/prototype-<session>/`, so your project doesn't change until you choose. It can have read-only subagents meanwhile,
and no other ones. See [Orchestrate](../orchestrate/README.md), "Prototypes".

### Another round

Tell Chief in its conversation what you think of the directions, or press **Ask for other directions** on the ticket. The
ticket and its thread stay the same, and the new round takes the question's place.

| You say | What the next round shows |
| --- | --- |
| "Riff on Dot" | Variations of that direction |
| "Combine Corner with Subtitle" | Directions that join them |
| "Show Subtitle only while unread" | The directions with that change |
| "None of these, start again" | New directions. What you asked before holds no more |

- What you asked before still holds in each round and in what is built, until you start over. The ticket lists it under
  **Asked for so far**.
- None of this chooses a direction, also not "I like Dot best". Nothing is built until you press one on the ticket.
- A wish about directions that a newer round replaced is refused, and Chief asks which of the new ones you mean. The
  thread can't show you the same version again.
- You can also ask for changes after you chose, until the work ships. That takes your choice back, and the thread stops
  and makes another round. Some work that was finished before this version no longer has its list of directions. Tell
  Chief to mark its design as settled and then open it again instead.
- Where a ticket has several prototypes, another round of one leaves the others as they are. A wish holds the build until
  you choose from the round it asked for.
- **Undo** takes back the last wish. The one before it holds again.

### Design rounds

A ticket keeps every round of its design under **Design rounds**, the newest first: the question, its options and what each
costs, the pictures, all that was said of it and by whom, and the working prototype as it was then. The round whose choice
counts now has the mark **Approved**, and **Open the chosen design** opens its prototype on the direction that was chosen.
Later reports, the end of the thread, its widget and its files, and a restart change nothing of it. Closed tickets have it too.

- Pi copies the page of a prototype when its question comes in. A copy that can't be made refuses the report.
- The approval ends with **Undo**, another round of that prototype or a design that is opened again. The round itself stays,
  with each choice and each wish, also after you start over. What counts no more has the mark **Taken back**.
- Whoever may read the board can open the copies. A page runs in a sandbox: it can't reach Pi or save anything, and neither
  it nor its address holds a sign-in. Your browser asks Pi for the page and hands it to an empty one. The page has no
  address of its own, so there is nothing to open or pass on.
- It opens on the direction that was chosen, not on the one you left open. Pi knows the directions only of a page that
  `make_prototype` made and nobody changed. For any other page the ticket says that it finds no such direction, and the
  button only opens the prototype.
- A round that still waits is listed too, so its page and pictures stay at hand after a later report, **Undo**, or when the
  widget is gone. You still choose only from the live prototype.
- The thread builds by the approved round and its reviewer compares the work with it. Both get it with `save_design`.
  See "Compared with the design".

### Compared with the design

Work with an approved design ships only once Chief compared it with that design. It is compared with the copy that Pi kept,
not with how the screen looked before.

- **The proof** shows views side by side as **Approved design** and **Built**. Below them are the size of the window, the
  state both show and, for an interaction, what was pressed in both. The thread takes both pictures.
- Chief and its reviewer compare **sizes**, **states** and **interactions**. The card and the ticket say under the design
  what came of it: it matches, what differs, or what nothing shows.
- What differs goes back to the thread. So does a side that no view shows: missing proof is never a match. The server
  refuses to pass work without a view beside each approved design, without a verdict on each side, or where a control was
  judged and no view shows it pressed. Also in a review that fails the work, it refuses the word that a side matches or is
  as agreed where nothing shows it.
- What a failed review found stays on the ticket under **What to fix**, and the thread gets it too.
- With several approved designs, each view and each result says which design it is about.
- Where the design itself has to change, the thread proposes one exact difference: for which design, which side of it, and
  what would be otherwise. You press **Agree to this change** or **Keep the approved design**. Only that yes lets the work
  differ, and only in that. Your words without the yes, any other answer, one of Chief, one for another design and one
  that was undone let nothing differ. Only you agree, also where the design rules let Chief choose the
  design. Undoing the choice of the design, or asking for another round, ends the
  proposal and the yes, also where you then choose the same direction again, and also a proposal whose pictures are still
  on their way. The ticket keeps such an answer as withdrawn, and its thread is told not to build on it. The card shows
  what you agreed to and still holds.
- Work that passed review before Pi compared designs goes back to Chief once, unless it shipped already. An **Accept** you
  gave stays.
- Both pictures of a view must have the same size in pixels. Pi checks that only between two PNG or GIF pictures. Of
  other formats, and of the size the thread writes below them, Chief's reviewer has to look.
- A match asks nothing more of you.
- The server can't see what is in a picture. That a verdict is right, and that the work differs only as you agreed, is up to
  Chief and its reviewer.
- For a design that was chosen before Pi kept copies, the thread shows you its prototype again.

### While a design waits

- The ticket stands under **For you** with its directions, for as long as you like. A reload or a restart of Pi changes
  nothing, and no other report of its thread takes the question away.
- It takes no place among **Threads at once**, so the next ticket starts.
- Nothing is built. The thread and its subagents can read, and write a prototype's files in this
  ticket's own folder, `prototype-<session>` in the machine's temporary folder. Another ticket's folder, a checkout and
  every link out of it are refused before anything is written.
  Every other tool call is refused, also from a script: a shell, an edit in the project, a new session. So are Gemini's own
  commands, moves, deletions and edits elsewhere, whatever its settings allow. What still ran when you were asked is stopped.
- Only you can choose, unless the design rules leave it to Chief. A finished report without that choice is refused, and
  once you were asked no agent can mark the design as settled, not even with your word for it: choose on the ticket.
- You choose what you saw. A choice is refused where the prototype has a newer version by then, or a newer question took its
  place, also with the same names. The thread then asks again.
- A question from before Pi kept that version is asked anew, about the version that is there now. An answer to the old
  one is refused.
- Your choice goes to the same thread once, also when Pi restarts right after it, and it builds that direction. It goes on
  at once, also when other threads fill all places by then.
- Words alone choose nothing: they ask for another round. **Undo** takes back the choice you see, never a
  newer one, and the thread stops again.
- The choice ships nothing. The finished work names the design you chose, and with **Ask me** it still waits for **Accept**.
  A design that is opened again also takes back an **Accept** of the earlier work.

## A ticket, from queue to shipped

| It is | When | What you can do |
| --- | --- | --- |
| Queued | Chief, you or another session added it | Change, move, expedite, hold, start or delete it |
| Starting | Its worktree and session are being made | Stop it |
| Working | Its thread has the brief | Write to the thread, or stop it |
| Asking | Its thread asks for a decision, or is blocked. Chief looks at it first | Wait, or open the ticket and answer it yourself |
| Needs you | Chief brought you the question, or you took back an answer | Answer. **Undo** stands there for eight seconds |
| Ready | Its thread says it is done. Chief reviews it first, and then your rule may ask for your yes | Accept it, or return it with what to fix |
| Shipping | Pi merges it or opens its pull request | Wait |
| Failed | It could not start, or its thread failed | Start it again, write to its thread, or close it |
| Resolved | It shipped, or it was closed with a reason | Take it back, if it shipped or closed without a commit |
| Cancelled | Someone stopped it, or deleted it while another ticket waits on it or it had a thread or worktree | |

1. **Queue.** A correction goes to the ticket that has the work. An independent request gets a ticket of its own, also when
   it touches the same file, and Chief expedites a small one that would wait behind larger work or cleanup.
   A ticket goes to the end of the queue, whoever adds it. It starts at once if there is room. Otherwise it
   starts when a thread reports or its ticket closes. A ticket on hold, or one that waits on others, is passed
   over, and what can start behind it starts.
2. **Start.** Chief follows your choices. Otherwise, it uses a separate worktree for code changes in a git repository
   and the project folder for read-only work. A ticket starts **Solo**, one agent, even with a worktree. Chief turns
   **Orchestrate** on only for two or more independent parts, and names them in the brief.
   Where the project declares a setup in its `t3.json`, that runs first in a new worktree that starts from origin's default branch (see
   [Git](../gd-git/README.md#a-projects-own-setup)). If it fails, no thread starts, the ticket shows the setup's last lines, and
   **Start again** makes a new worktree and tries again.
   A ticket that can't start fails, and Chief is told why. Its model is never replaced by another one.
3. **Work.** The thread has the brief and what the project knows. It asks Chief, not you. Chief answers what the brief or
   the project settles, and brings you real choices. Until then the question stands under **At work**. A thread that needs
   a yes to a destructive, costly or risky step marks its question as an approval, and that one is yours from the start:
   Chief can't answer it. The mark is the thread's to set. Without it the question goes to Chief, who is told to bring you
   such a step, and what Chief answers itself says that no person gave it and that it approves none.
   Two approvals are the same question only if their words, details, outcome and commit are.
   Each option of a question needs a label of its own; a report where two share one is refused. An answer to an older
   question like that approves neither unless your words say which, and the thread has to ask again.
   You answer what is yours on the ticket: an answer in the conversation does not count, because no agent can prove it.
   A thread that is only stuck, such as after a timeout, is Chief's to get going again. If Chief is out of safe tries and
   needs your help, it can bring you that as a technical blocker. Chief can still settle that one, so "try again now" in the
   conversation is enough, and its answer says that no person gave it. Such a blocker leaves **For you** by itself once
   the thread reports the work done. Only a `blocked` report without a question, options or the mark of an approval can be one, and
   only while neither Chief nor you made it yours alone: Chief does that when going on needs your yes, and you do by taking an
   answer to it back. It never goes back.
   The thread or subagent that asked gets each answer as one message in its conversation, also when Pi restarts meanwhile.
   It says which question it is about, with its target, prototype and what the chosen option said, and whether a person
   gave it. The word that takes an answer back says the same, once for each answer. A restart still ends the turn that ran:
   a Gemini turn isn't resumed, and the message starts a new one.
   Only the thread itself reports. A subagent has no `report`; it asks with its question tool.
   If a thread rests for two minutes without a report, it gets one reminder.
   A new report keeps the questions you were shown and the answers its thread did not hear yet. **Undo** stops an answer
   that was not sent yet. One that is on its way may still arrive; then a message that takes it back follows it.
   After that Chief is told.
   An answer counts on its ticket only. See "Answers and decisions".
4. **Report.** For a code change the thread commits, runs the checks on that commit and reports both. The commit
   is its full id: a name such as `HEAD` is refused, because it is another commit in another folder. It also writes a
   briefing for you and attaches pictures of the work. See "A report". Its own "done" ships nothing.
5. **Check the merge.** Before Chief hears of a commit, Pi fetches the base and tries the merge, without changing a branch or
   pushing. A conflict goes back to the thread, which resolves it and reports again, so no review is spent on it. If the
   base can't be read, **Activity** says **Could not check that it merges**, and Chief reviews the work knowing that. Work
   that still waits for its review is tried again when another ticket merges or is taken back.
   A message to Chief that could not be sent is brought up to date before the next try: work that was reported anew, or
   that conflicts by now, is no longer in it. Work that waited for its review since before Pi asked for full ids goes back
   to its thread once, to be reported again with one.
   **Before it reports**, each thread has its code change read by a reviewer of its own: a fresh subagent whose name
   starts with `review-`, on the Reviewer model, which only reads. It gets the ticket's brief, the worktree and the review
   rules from Pi, whatever the thread writes. With Orchestrate on, Orchestrate gives its model, tools and review rules.
   The thread fixes or declines each finding, and a new commit gets a new round. The reviewer stays in that worktree and
   without tools that write, also after an `update`. It shows among the thread's subagents, and a ticket keeps its place
   among the threads meanwhile. Read-only work and deployments change no code and need no reviewer.
6. **Review.** Chief judges what the thread's reviewer found and what became of it. It starts no code reviewer of its own,
   only one that compares work with an approved design. Chief alone gives the verdict, on one exact report and its commit. The server refuses a verdict once the thread sent a newer
   report, also one of the same commit or without a commit, so changed pictures or checks never pass unread. Chief then
   reads the new one and reviews that. The server also refuses a pass on another commit, or while a required check
   failed, was skipped or is missing. See "Checks". That counts for the thread's
   own review too: a missing, failed or older one keeps the work from passing.
   Beside the brief, Chief and the reviewers hold each code change to
   [Orchestrate's standard](../orchestrate/README.md#what-it-changes-for-the-agent) for the design of code, within what the change touches.
7. **Ship.** See "Shipping". Then the thread is archived, which also happens when a ticket is closed or stopped.

### A report

A finished ticket shows its report in this order:

1. **The briefing**: what the whole ticket changed for you, in a few plain sentences. A thread must write one for every
   finished report, also after fixes, and it never needs an earlier report to make sense.
2. **The proof**: screenshots, before and after pairs, GIFs and videos. Press one to see it large. Left and Right step
   through them, and a pair shows **Before**, **After** or **Both**. Work with an approved
   design is shown beside it: see "Compared with the design".
3. **Technical details**: closed at first. It has the outcome in the thread's words, the evidence, each check, the commit,
   what was not verified and the follow-ups. The closed line still says when a check failed or not everything was checked.

A report from before this has no briefing. Its outcome stands in that place, and the rest is under **Technical details**.

The thread attaches files of its machine by path, and Pi keeps a copy of its own when the report comes in. So the proof stays
when the worktree or a temporary folder goes. The next report of the ticket replaces it. What a design round showed stays: see
"Design rounds".

- Up to 12 entries, each with a caption and maybe the same view before the work or in the approved design.
- PNG, JPEG, GIF, WebP and AVIF up to 10 MB, MP4 and WebM up to 25 MB, and 60 MB in one report. Pi goes by what the file
  is, not by its name. SVG and HTML are refused, as they can hold code.
- Only the ticket's own thread can attach files, and only from a machine it may use. A link to a file is refused.
- If one file can't be kept, the whole report is refused and says why. The report before it stays, with its files.
- Each report gets the ticket's next number as it is sent. If a newer one is there once its files are copied, or the
  ticket started again, it changes nothing. A number is never used twice, also not after a new start or a refused report.
  Agents read it as `latestReport.revision` in `overview`, and Chief hears it with the news of a report.
- Whoever may read the board sees the proof. Its address works for one person and a day, and it says nothing of the machine.

### Checks

Each check has a result, **Passed**, **Failed** or **Skipped**, and a purpose:

- **Required** checks decide. Work passes review only once each of them passed, and a commit needs at least one that ran on it.
- **Optional** ones, such as a live check nobody asked for, and **Informational** ones, such as a comparison, are only shown.

A rerun takes the place of one run before it, in the same attempt. That run stays below it as **Superseded**, with its own result and commit. The
same command in a later report is a rerun by itself, and a thread links any other. The rerun of a required check is
required too. A required check that failed or was skipped still counts when a later report leaves it out.

A required check that passed on an earlier commit does not vanish either. For a new commit the thread runs it again, or
says why the changes since don't touch it. The check then shows as **Passed earlier, still applies**, with the commit it
ran on and the reason. Without either it shows as **Passed on another commit** and holds the work up. So does one that
was reported without a commit: it shows as **Passed without a commit** and has to run again. So a small change or a
trivial conflict needs only the focused checks. When a ticket starts again as a new attempt, the checks of the earlier
one stay visible and no longer count.

A thread of a code ticket reports its review as the required check `independent code review`, with the findings in
the evidence. Pi reads the answers of the thread's reviewers itself: it refuses a report of a pass unless one that
started in this attempt gave one verdict with that very commit on the line under it, not quoted. `stillApplies` is refused for it, and `rerunOf` between it and a check of the
project. An independent review does not count as a project check: at least one of those has to run on the reported commit too.

**Technical details** shows the checks that count first, then those of earlier reports that were not run again. A ticket
keeps the last 60 checks of earlier reports, and each required one of the current attempt. In a report from before this,
each check is required.

Agents give them with `report` and read them with `overview`: `latestReport.checks` and `earlierChecks`. `report` takes
`stillApplies` for earlier passes, which stand in the `applies` of a check.

### Why it waits

An open ticket says why its work goes on or doesn't, in its row and above **Activity**. The server works it out
(`condition.ts`) from what holds the work up itself, and Orchestrate does the same for each agent of a thread. The page and
the agents' tools read that one value. It is never stored, so it goes when its cause does.

| It says | When |
| --- | --- |
| **At work** | A turn runs, also in a command that takes long |
| **Queued for a free place** | All threads that the rules allow are at work |
| **Waits on** tickets | Those are not resolved yet, or one was cancelled. Or one of them repairs a failure that both hit |
| **Waits for** a provider **until** a time | Its usage limit was reached |
| **Waits for you**, **Waits for Chief**, **Waits to be started by hand** | A question, a review, a hold or your rule |
| **Waits for** a machine, **which can't be reached** | Pi tried it and failed. See "When a machine can't be reached" |
| **Stalled** | It stopped without a report and a reminder changed nothing, its turn failed, or it was stopped or archived |
| **Unknown** | Its session or the usage limits can't be read, or it rests and has not said why yet |

The same reason decides on reminders. A thread is reminded to report, and called stalled after that, only once all of this
could be read and nothing of it explains why it rests. When a wait ends, or can be read again, it first has the usual time.

### Check-ins

A thread that hangs reports nothing, so Chief looks at it before it ends. The server sets a check-in 12 minutes after
the thread goes to work, also when it goes on after an answer or a return. Chief can choose another time. If the ticket is
still at work then, a message wakes Chief with what the thread and its subagents do. If the thread reported first, no
message comes. The time stands on hover over the ticket's own time, as **Checks at**.

- All is well: Chief sets the next time and ends its turn with `all_well`. See "What Chief tells you".
- Something is wrong: Chief steers the thread, or adds the work to the queue again and stops the ticket. Its answer then
  shows. A steer waits for the end of the command that runs, so a hung command takes a stop.
- A check-in waits for the end of a turn that Chief is in.
- The times are kept with the board, so a restart forgets none.

## Rules

Every project follows the shared rules, and can have its own value for each. **Rules** changes either. **Use shared** drops
the project's own value. The shared rules are also in Settings.

| Rule | Values | At first |
| --- | --- | --- |
| **Finished work** | **Ask me**, **Open a pull request** or **Merge to main** | Ask me |
| **Default** | The model of tickets that name none | Opus |
| **Worker** | The model of build and edit subagents in orchestrated threads: a model or the session's own | Orchestrate's own setting |
| **Reader** | The model of read-only subagents, Chief's too: a model, a thinking level, or the session's own | Orchestrate's own setting |
| **Reviewer** | The model of the threads' code reviewers: a model or the session's own | Orchestrate's own setting |
| **When to prototype**, **Alternatives**, **Who chooses the design** | See "Design rules" | Automatic, 3, I choose |
| **Threads at once** | 1 to 6 | 3 |
| **Start tickets** | **By themselves**, or **When I say so** | By themselves |
| **Chief itself** | Chief's model | Opus |

- One deployment can work beside **Threads at once**. See "Deployments".
- Chief can't start more threads than the rule allows as it adds tickets, nor start them where you do. Only **Start now**
  passes over these two rules. Chief uses its tool for that only when you ask.
- The shared **Worker**, **Reader** and **Reviewer** are Orchestrate's own setting, so a change under **Every project**
  counts for every session that uses Orchestrate. A project can have its own of each.
- A new value counts for tickets that start from then on. **Finished work** counts for work that is reported from then on.
- A project's own model for Chief reaches the running conversation too. The one for every project counts from each
  project's next conversation.

## Shipping

- **Ask me**: after Chief's review the ticket stands under **For you**. It merges once you accept it. You can also say yes
  in the conversation, and the receipt then shows your words.
- **Open a pull request**: Chief's review opens it. You merge it on GitHub.
- **Merge to main**: Chief's review merges it into the project's base branch at once.

A ticket can have its own value. The Git plugin (`gdezan.git`) does the work on the project's machine: a merge is one
commit on the base, and no checkout is touched.

- **Conflict**: Pi looks for one before the review, and again when it merges, since the base can move after the review.
  The thread is told, fixes it and reports a new commit. Chief reviews that. Your yes stays. After a trivial
  conflict the thread runs only the checks of what it touched, not whole suites again.
- **The base moves while a thread works**: see "When the base moves".
- **Refused** for another reason: the ticket says why. **Try again** once the cause is gone, or choose the other way. **Rules** says beforehand
  which ways can't work in the project.
- **Changes in the way**: in a repository without a remote, a merge also updates the folder where the base is checked out. If
  files that the ticket changes have changes there that nobody committed, or a git command such as a merge is not finished
  there, the merge waits. Changes to other files don't hold it up, and Pi never touches either. The ticket stays under
  **At work** and says which folder and files it is, and which sessions use that folder. Git can't say whose changes they are. Chief is told once and looks for the owner. Pi looks once a minute without
  waking an agent or taking a thread's place, and merges once by itself when the way is clear, also after a restart. If the
  base changed meanwhile, a conflict goes to the thread as always. You are asked only when Chief has a concrete question; the
  ticket then stands under **For you** with it. Answer Chief in the conversation, or press **Keep waiting** to let the
  merge wait on. If three looks in a row fail, or the repository got a remote meanwhile, the wait
  ends and the ticket says why. So does one from before an update that a hook refused, or
  that was refused on another branch than it was reviewed for. Pi merges by itself only
  into the local branch that the work was held up on. Tickets that this had stopped before an update go on the same way.
- **Building on a pull request**: a ticket that waited on one which went out as a pull request starts from that branch, and
  goes out as a pull request too. A merge would bring the other one's work along. If it waited on several tickets, it
  starts from the first pull request, and its brief tells the thread to merge the others and the default branch first.
- **No commit**: the ticket closes with Chief's review. The server refuses that while its worktree has work the thread did
  not report.
- **The worktree goes after a merge.** Once the thread is archived, Pi removes the ticket's worktree with its installed
  packages, whatever the project's cleanup rules say. The branch, the ticket, its proof and the archived thread stay, and
  restoring the thread and writing to it makes the worktree again, without the packages. Only packages that the
  worktree's setup installed go: Pi records them when it makes the worktree. The receipt says that it was
  removed, or why it stays. It is never forced. It stays where:
  - it has uncommitted changes, another branch or a commit that did not ship
  - it has an ignored file other than those packages and links to the same file of the main checkout, also a note or a
    build beside or inside the packages
  - one of those packages was edited, updated or removed since, or there is no record of them, as in a worktree without a
    setup or from before this version
  - another git repository is in it, also inside `node_modules`
  - its session is in use again, or another session has it
  - the base no longer has the merge, or can't be asked
  - git refuses, such as for a locked worktree

  It also stays after a pull request, which someone else merges, and for work that merged before this version. A machine
  that is out is asked again once it is back. What stays, you remove in **Worktrees…**.
- **Take it back**: a new commit undoes the merge. A ticket without a commit goes back to review. A pull request is closed
  or reverted on GitHub.

### When a ticket waits on others

- It starts once every ticket it waits on is resolved, in whatever order they finish, and only as far as holds, the number
  of threads and your starts by hand allow. A ticket that was closed with a reason counts as resolved.
- A cancelled ticket brings no result, so what waits on it does not start, not even by hand. The ticket says so. Take the
  cancelled one off under **Waits on**, or delete the ticket.
- The same holds for a queued ticket that you delete: while another one waits on it, it stays under **Shipped** as cancelled.
  One that had a thread or a worktree also stays cancelled: Chief stops and archives the thread, and removes a worktree
  that no thread got.
- After the update to this version, a ticket that had not started waits on its cancelled one again, also where that had let
  it go before. One whose other ticket was deleted before the update waits on nothing, since that ticket is gone.
- Tickets can't wait on each other in a circle. Such a change is refused.

### When tickets change the same thing

Two tickets can work in one file side by side. Some things only one ticket should change at a time, such as a stored data
format with its migrations, or a function that both would rewrite. A ticket **claims** such a thing by name.

- **Chief claims** it when it queues a ticket and the brief already shows it. **A thread claims** it with `claim` when it turns up in
  its work. Names count as the same whatever their capitals and punctuation, and each thread sees what the others claim.
- **Order:** of two open tickets with one claim, the later waits for the earlier, as under **Waits on**. One that has a thread goes
  before one that has not. A queued ticket does not start until then.
- **A thread that has to wait** does the rest of its ticket and then rests. It gets no reminders and no check-ins, takes no
  place among the threads, and shows **Waits for** with the other ticket. `done` is refused until it is its turn.
- **Its turn** comes once the other ticket is resolved. A message names the commit to build on, so a second migration
  comes after the first. Where as many threads work as the rules allow, the message waits until there is room. Such a thread goes
  on before a queued ticket starts, and tickets that can use a free place meanwhile do.
- **A late claim** learns at once what landed since its thread started: the answer and its instructions name the commits of
  the tickets that claimed the same and shipped. Work that nobody claimed is not known.
- **When the other ticket is cancelled,** a queued ticket stays blocked, as with any other wait. For a thread at work Chief
  gets a question: does this ticket change it now, or does it give up its claim? It comes at once, also while the thread
  still waits for another ticket, and a thread that is being started is asked about once it runs. `done` is refused until
  the answer. Each claim is asked about by itself. "Give up the claim" takes that one off the ticket, and the next ticket in
  line that claims the same is asked. Undo gives it back.
- **Notices of the board** wait while a thread rests for a claim or for room: news of the base, a machine that is back, a claim
  that Chief adds. The thread hears them once it goes on, with its claims as they stand then. An answer and a message that
  someone sends still wake it.
- **When a claim is given up,** threads that waited only for it go on. A queued ticket still waits until its **Waits on** changes.
- Two threads never wait for each other: a claim that would do that is refused.

Tickets without a claim in common never wait for each other, also when they change the same file. Pi does not look for such changes by itself: it
goes by what Chief and the threads claim. The brief shows a ticket's claims as **Changes alone**.

### When the base moves

Other tickets ship while a thread works. Pi tells a thread of it only when something landed on its base in a file that the
thread changes too, committed or not. The message names the new base commit, the files and what landed, and goes to the
thread at its next step.

- **Once for each change.** The board keeps what a thread was told of, so a restart or another look repeats nothing. That
  also holds when the thread leaves a file and returns to it. A later change to the same files is news again. After a merge conflict, the message about the conflict stands for both.
- **Threads that work elsewhere** hear nothing. Neither does one whose work is reported, waits for an answer or a design,
  was stopped or failed. When it goes back to work, Pi looks again.
- **What the thread does:** it reads the difference when it suits it. If neither its lines nor behavior it relies on changed,
  its branch and its checks stay as they are. Otherwise it merges the base once and runs again only the checks that cover
  the change. It names the others in `stillApplies`.
- **When Pi looks:** at once when a ticket ships by a merge, when one is taken back, and when a thread goes to work. For what
  others push, and for pull requests merged on GitHub, every 5 minutes while a thread works.
- Prose, such as a changelog or a `.md` file, counts only for a ticket that changes nothing else.

**Activity** shows it as **Message to the thread by Chief**, with the base and the files. Agents read it in `history` of
`overview`.

## Moving over from the old Chief

Chief was a mode of a session, so a project could have several. Its board becomes the new one by itself:

- The Chief that was on leads the project. If several were on, it is the one that was woken last. The others stay ordinary
  sessions.
- All tickets come along. Running threads go on and report to the one Chief.
- A ticket that had Orchestrate has it on, and its model is Default. Priorities go, but the order of the queue stays.
- Auto-pull that was off becomes **When I say so**. The old child lead becomes the project's Default model.
- Old marks and cards in transcripts still show.

To go back, use the previous Chief with `board-data` version 4. It finds its board as it was when you moved over.
It does not see later changes. Threads that started since go on as ordinary sessions. Versions 1 to 6 upgrade to 7
when Pi reads them. A plugin that only knows version 6 cannot read the upgraded data.

### From older models and modes

| Before | Now |
| --- | --- |
| The Default model, or the model for standard work, else the specialist's, else the designer's | Default |
| The Simple model, or the model for light work, else the worker's | Gone |
| The Reviewer model | Reviewer |
| A Default or Simple ticket | A ticket that names no model. A heavy ticket keeps the old heavy model, the project's own or the shared one, until you change its model |
| Solo, or a ticket alone | Solo |
| Team, relay, or a ticket with a team | Orchestrate on |

A ticket that names no model, and has not started, gets the Default model. From levels, the old models are kept in the
board too, in `before`, so nothing that was chosen is lost.

For the Default and the Reviewer model, the first of these that has one applies:

1. The ticket's own model, for the Default model alone.
2. The project's own rule.
3. The shared rule from the old Chief, if one was chosen there. It moved over with the board, and it goes before the
   default, because it was chosen for Chief.
4. Opus for Default, and Orchestrate's default for Reviewer.

Choosing a shared Reviewer in Chief's rules, under **Every project**, removes the one of step 3 and sets Orchestrate's
default. From then on the two are one setting. The Worker and Reader models are always Orchestrate's, unless a project
has its own.

## Answers and decisions

- **An answer** to a thread's question, yours or Chief's, stays on its ticket. That ticket's thread keeps it in its
  instructions, also after a compaction. No other thread is told of it. **Activity** on the ticket shows it, and **Undo**
  removes it there.

Decisions and documents of the whole project are no longer kept on the board. Those of an older board are dropped when it
is read.

## Storage

Everything is in the project's Chief thing, on the server. Pi has one too, which holds only the shared rules.

- `project`: the board. It has Chief's conversation and the earlier ones, the rules of the project and its tickets.
  Version 2 added a report's briefing and proof, version 3 three models and three modes, version 4 the design step,
  version 5 a report's prototype, version 6 a ticket's activity and what the person was not told yet, version 7 a list
  of questions for each ticket and the messages its thread is still to get, and version 8 the design a person chose, with the
  version of the prototype they saw. A question that was open before version 7 stays yours. The version of a prototype that was
  shown before version 8 is not known, so its question is asked anew. Of an earlier choice only a person's own pick of a
  direction still counts, not the words of a decision nor an answer from before version 7: such a design is asked for again.
  Version 9 added a ticket's own answers, version 10 the result, the purpose and the reruns of checks, version 11 what you
  asked of its design, version 12 the rounds of a design, version 13 the number of a report, version 14 the design rules,
  version 15 the views and the verdict of work beside its design, and version 16 what a thread was told of its base.
  A report from before version 13 has none until the next one comes. A round from before version 12 is not known. One whose
  directions were still there then becomes a round once you answer it or ask for another one.
  Version 21 added shared failures, version 22 deployment targets. Version 23 moves tickets to Tickets and drops the
  project’s decisions and documents. Version 28 removes the Simple model and the slot of a ticket, and replaces the three
  modes with Orchestrate on or off. Version 29 adds the optional `worker` model rule.
  An older board upgrades when Pi reads it, and keeps the words of its tickets. See "From older models and modes".
- `proof-files` and `proof-pieces`: the copies of the pictures and videos of each ticket's latest report, and of the pictures and pages of its design rounds.
  Those of a report go with the next one, unless a round has them too, and those of a round with the project's Chief.
  Copies that no ticket names, such as those of a report that a restart cut off, go when the project's Chief starts and
  after each report. Those of a report that is still coming in stay.
- `proof-origins`: how Chief knows that the report a copy was made for is over. Chief before this table did not say so, and a
  report it was taking can go on past an update. So a copy of its that no ticket names stays until Pi itself has started
  again after Chief first saw it.
- `conversation-pages`: which messages an agent read, by session and number and never their words, with the `query` it
  looked for. They go with the project's Chief.
- `board-data`: the board of the old Chief. It keeps old notes and proposals private, even on an otherwise
  empty board. The first change writes `project` and leaves the old board intact.
- The shared Worker, Reader and Reviewer models are Orchestrate's own setting.
- Words you have not saved or sent stay in the page.

## What it changes for the agents

The project's board says what a session is to Chief, so nothing is switched on or off. A session's main agent gets its
instructions (`instructions.ts`) with every request, so a compaction doesn't lose them. Only a section that changed is sent
again.

- **Chief** (`board.chief.session`): the section `chief` says how it works, and `chief-context` has the rules and the open
  tickets, as they are then. Orchestrate goes off there, whoever turns it on.
- **A ticket's thread**: `chief-thread` has its ticket's and attempt's ids and how to report. It can't direct, accept or
  ship its own ticket. It starts with the ticket's choice of Orchestrate and the project's Worker, Reader and Reviewer models.
  Orchestrate and `chief-thread` both require
  the project’s standard for the design of code.
- **Every other session**: no instructions and no Chief tools.

Four rules hold whatever the instructions say. Chief's own subagents only read, whatever their name. Neither Chief nor a
thread, with Orchestrate on or off, may run a shell command that sleeps 20 seconds or longer to look again. And what a
ticket's thread or a subagent of it asks with `ask_user_question`, or a Gemini subagent with Antigravity's question tool,
goes to Chief. The call waits until the answer is there and then only points to it. The answer itself, with who gave it, has one way to
the thread or subagent that asked: a message from Chief. Its id is stored, so a restart at any point neither loses nor
repeats it, and an agent's yes never stands where yours would. Last, while a ticket's design waits, its thread and its
subagents build nothing (`held-to-design.ts`). Each call asks the board first, and is refused where the board can't be read.

## Agent tools

Chief and its threads call `gdezan__chief__board__` tools. A thread reads its own `taskId`, `attemptId` and
`childSession` with `status`, then its brief with `gdezan__tickets__tracker__get({ticket: taskId})`. Only Chief has
`overview`. Both roles can use `save_design` and `save_proof`.

| On the page | Tool | Who has it |
| --- | --- | --- |
| A message to Chief, the first one and its suggestions too | `tell` | Threads |
| Chief’s latest answer | `status` for its session, then `pi__agent_to_agent__messages__answer` | With access to that session |
| What Chief does, the number that wait for you, a hold and its reason | `status` | Chief and threads |
| Chief's subagent names, models, status, times and messages | `pi__subagents__tools__list`, `gdezan__subagent_threads__lines__activity` | Chief |
| Read a report or write to a subagent | `pi__subagents__tools__answer`, `pi__subagents__tools__send` | Chief |
| **Stop** or **Clear**, one or all | `pi__subagents__tools__stop` for each name, with `archive: true` to clear | Chief |
| **Start fresh** | `start_fresh` | Chief |
| **Read the earlier conversation** | `status` for its id, then `pi__things__workspace__open` | Chief and threads |
| The four sections and their order, and all that a ticket or its receipt shows | `overview` | Chief |
| The briefing, the captions of the proof and all of **Technical details** | `overview`, in `latestReport` | Chief |
| A picture or video of the proof | `save_proof` puts a copy on the agent's machine | Chief and threads |
| **Design rounds**, **Approved**, **Open the chosen design**, **Open the prototype** | `overview`, in `designRounds`. `save_design` answers a round, which ones are approved, and puts copies of its page and pictures on the agent's machine. `gdezan__orchestrate__mode__try_prototype` shows the page, on the `direction` that `save_design` answers. None: the page doesn't have the one that was chosen | Chief |
| **Approved design** and **Built**, the size, state and steps of a view, and what the comparison came to | `overview`, in `latestReport` and `review.designs`. `save_design` puts both pictures of each view on the agent's machine, in `compared` | Chief |
| **Try the directions** | `pi__things__workspace__open` with the question's `prototype` in `questions` of `overview`. `pi__html_widgets__widget__read` has its source, with the names and trade-offs | With access to the thread |
| Why a ticket's work goes on or doesn't | `overview`, in `condition`. `inspect_thread` has it for each subagent too | Chief |
| **Waits for** a machine that can't be reached | `overview`, in `outages` | Chief |
| Which failure a ticket shares, and who repairs it | Chief reads `overview`, in `failures`. A thread gets this from its instructions and `claim_failure`. A thread settles its own with `settle_failure`, and Chief passes one on with it | Chief and threads |
| Whether its commit merges into the base, or that this could not be checked | `overview`, in `mergeCheck` and `history` | Chief |
| Whether **Accept** also merges, a refusal and its reason, **Checks at**, how a ticket shipped, and what became of its worktree | `overview` | Chief |
| Each rule, whose it is, **Use shared** (`null`), and the ways to ship that can't work | `rules`, with `for: "project"` or `"every"` | Chief |
| **Default**, **Worker**, **Reader**, **Reviewer** and **Chief itself** | `rules` with `change`: `defaultModel`, `worker`, `reader`, `reviewer`, `chiefModel`. `"shared"` drops a project's own `worker`, `reader` or `reviewer` | Chief |
| The names of the models to choose from | `pi__providers__model_provider__models` | All |
| **When to prototype**, **Alternatives** and **Who chooses the design**, of the project or shared | `rules`, in `designRules` | Chief |
| The same of one ticket, and **As the project does** (`null`) | `set_ticket` or `queue`, in `designRules`, with your word (`asked: true`) | Chief |
| Which of them apply to a ticket, whether its design comes first, whom the rules name to choose, and who chooses now | `overview`, in `designs` (`byRules`, `chooser`) | Chief |
| A queued ticket's title, brief, model, `orchestrate`, design step and its reason, **When done**, **Waits on**, **Hold** and **Release** | `set_ticket` | Chief |
| **Deployment**, and the one it waits for | `overview`, in `deploy` and `condition`. `queue` and `set_ticket` take `deploy` | Chief |
| The title, brief, design step and design rules of a ticket that started | `set_ticket`. The page only shows them | Chief |
| **Move up**, **Move down** and dragging in **Next** | `reorder_queue`. A higher priority still starts first | Chief |
| **Expedite** | `expedite`, which also raises the priority where a ticket ahead has a higher one | Chief |
| **Start now**, **Start again** and dragging to **At work** | `start_queued` | Chief |
| **Delete ticket** | `delete_queued` | Chief |
| A ticket's questions, their answers and whom each waits for | `overview`, in `questions`. `answers` has all that are in force | Chief |
| **Agree to this change**, **Keep the approved design** | `overview`, in `change` of a question, and `change`, `agreed` and `withdrawn` of `answers`. Only you answer it | Chief |
| A choice, or **Answer in words** | `answer_decision`, for a question that waits for Chief. One that is yours only you answer | Chief |
| **Ask for other directions** | `refine_design`, from what you say. It never chooses a direction | Chief |
| **Asked for so far** | `overview`, in `designWishes` | Chief |
| Which direction was chosen, and by whom | `overview`, in `designChoice` | Chief |
| **Undo** | `undo_decision`, for an answer that an agent gave | Chief |
| **Accept**, **Accept and merge** | `accept`, with the person's own words | Chief |
| **Return for fixes** | `return_for_fixes` | Chief |
| What keeps a merge waiting: the folder, the files and the sessions that use it, and what Chief asks about it | `overview`, in `shipProblem` | Chief |
| Bring you that question, and **Keep waiting** (`question: null`) | `ask_about_merge` | Chief |
| **Try again**, **Merge it instead**, **Open a pull request instead** | `ship_as` | Chief |
| **Take it back** | `take_back` | Chief |
| **Stop thread**, **Close ticket** | `cancel` | Chief |
| **Tell the thread what to do** | `send_to_child`. It reaches a running turn at its next step; `steer: false` waits for the turn to end, as this control does | Chief |
| **Get updates now** | `hold_updates` with `minutes: null` | Chief |
| The search field, its tickets and **Show more** | `search`, with `next` as the next `cursor` | Chief |
| A message of a conversation, and its words | `read_conversation`, with a `query`, and `more` or `from` to read on. The text stands under the script's result, not in it | Chief and threads, with access to that session |
| **Restore to read it** | `pi__things__workspace__restore` | With the right to move it |
| **Open thread** | `pi__things__workspace__open` | Chief and threads |

Regular (non-Chief) sessions receive no `gdezan.chief` tools; they manage project issues through `gdezan.tickets`
(`gdezan__tickets__tracker__*`). Chief takes unassigned or Chief-assigned `todo` tickets in priority order (`urgent`
to `none`) and writes its status and proof back to Tickets. What you do in Tickets counts:

| In Tickets | Chief |
| --- | --- |
| A running ticket goes to `backlog` | Stops its thread and holds the ticket |
| A running ticket goes back to `todo` | Stops its thread. The ticket stays in `todo` until you assign it to Chief or start it |
| You give a ticket to a person, or start a session on it | Stops its own thread, if one runs, and leaves status and assignee alone. It takes the ticket again once it is unassigned in `todo` |
| A failed, resolved or cancelled ticket goes to `todo` | Queues it again. A closed one gets a new thread |
| A ticket is `done` or `cancelled` | Closes it. One that was never Chief's and is `done` no longer blocks what waits on it |
| You delete a ticket | Takes it off the queue, and never makes it again. One with a thread or worktree stays cancelled |

**Delete ticket** in Chief deletes it in Tickets too. Where another ticket depends on it there, it is cancelled instead.
A ticket that a person or a session has in Tickets can't be started until they are unassigned there.

These have no control on the page:

| Tool | What it does | Who has it |
| --- | --- | --- |
| `ask_person` | Brings a thread's question to you, as yours alone or, with `technical`, as a blocker that Chief can still settle | Chief |
| `cite` | Shows the person messages as **Sources**, each a link to the original | Chief and threads, with access to that session |
| `queue` | Adds tickets. A person asks Chief for them | Chief |
| `resolve` | Closes a ticket that needs no more work, with a reason | Chief |
| `review` with `revision`, `commit` and `designs` | Chief's verdict on the report with that revision, and what each approved design came to | Chief |
| `check_in`, `all_well` | See "Check-ins" | Chief |
| `claim_failure` | See "When several tickets hit the same failing check" | Threads |
| `settle_failure` | The same. Chief can only pass a failure on | Chief, threads |
| `inspect_thread` | What a thread and its subagents do now, with the whole answers of the thread's own reviewers. A person opens the thread | Chief |
| `hold_updates` with `minutes` | Collects finished tickets into one message. A question or a failure still comes at once | Chief |
| `claim` | Says what a ticket changes that no other may change meanwhile, and answers whose turn it is | A ticket's thread |
| `queue` and `set_ticket` with `claims` | The same, from outside the ticket. `overview` has them, and the page shows them as **Changes alone** | Chief |
| `report` | A thread reports on its own ticket, with a `briefing` for the person, `visuals`, also beside the approved `design`, and, for a design, its `prototype` or a `designChange` to agree to | A ticket's thread |

The ticket column's width and visibility, the tabs, the drawers, **Back**, **Show more** and an open ticket are the
person's own view, so they have no tool.

## Limits

- Pi Roam's search of messages is for people only, so `search` finds only tickets for an agent. It reads the likely
  conversations with `read_conversation` and a `query`.
- That search gives the 100 best messages of all your projects, with no next page, and Chief keeps the project's. The page
  says when there may be more. More words find the others.
- An archived conversation can't be read or searched until it is restored.
- What Chief writes itself stays in its transcript: its answers, its thinking, the briefs it makes and the `query` it looks
  for. Pi Roam shows these to everyone who reads the transcript, and no plugin can hold them back. Chief is told not to copy
  a conversation into them. Pi's own tools, such as `pi__agent_to_agent__messages__answer`, keep their results there too.
- A Gemini agent that runs through Antigravity gets only the names, as its requests don't go through Pi.
- Pi Roam keeps read marks private. An agent cannot read or set the person's unread dot.
- The server can't check that a person said yes when an agent accepts for them, or that they asked for a start. The
  receipt shows the words the agent gave.
- The proof and the design rounds of closed tickets stay in Pi's own data, and in its backup.
- Chief chooses a prototype's direction with `answer_decision` only where the design rules leave it to Chief. No tool chooses
  one that is the person's to approve. The server can't check that a person asked for a ticket's own design rules, nor that
  a change Chief marks as small is small.
- What holds a thread while its design waits refuses the tool calls of its agents. It is no sandbox: a program that was
  started before and left running outside its call is not stopped.
- A round from before Pi kept copies has no prototype to open.
- While the prototype itself has the keyboard, Escape does not close it. Pi Roam's frame keeps its keys from the page.
- A report that is on its way while a new version of Chief with another board goes in is refused. The board stays as it
  was, and the thread sends its report again.
- Pi checks that a thread's reviewer gave a verdict on the commit, not whether the thread dealt with each finding.
  Chief judges that: `inspect_thread` gives it each answer of these reviewers whole.
- A thread's checks and pictures are its own claim. Chief's review and **Take it back** make a false one less costly.
- Two tickets can merge without a conflict and still break each other. The checks don't run again after a merge.
- An outage is found when a step needs the machine, or at a look once a minute. A command that a thread runs before that
  waits for its own time limit. Pi Roam's own parts, such as the file view, still ask for the machine by themselves.
- Pi compares the names of targets. Two names for one installation, as in `artemis` and `artemis.local`, let two
  deployments run at once. So does another Pi, or a session that deploys without a ticket marked as a deployment.
- If two projects start one to the same target in the same moment, the second stands under **At work** while it waits.
- Pi can't see what a thread does in a shell. That a deployment only deploys is its brief's and Chief's review's to hold.
- Pi knows of a shared failure only once a thread claims it. It can't check that a thread compared two errors well, nor that
  a repair is right. The failed checks on each ticket keep a mistake from passing review.
- Pi compares files, not meaning. A thread is not told when a file changed that its own code only uses, nor once its work is
  reported.
- After a check-in woke Chief, the next one is Chief's to set. If it sets none, only a thread that rests is still noticed.
- Only a person can answer Pi Roam's own requests, such as a sign-in or a permission. A thread that meets one waits, and its
  ticket stands under **For you**.
- Chief judges which questions are yours, except those a thread marked as an approval or asked with a prototype. It can't end
  a turn in silence while one of that turn waits for it. One it still leaves without an answer stays under **At work**, where you can open the ticket and answer it.
- Pi can't check that a blocker which Chief calls technical needs no yes. A thread's marks and Chief's judgment decide that,
  and a question from before Pi kept this stays yours alone.
- Of the approvals, only a marked one is kept from Chief, and Antigravity's question tool can't set the mark. Chief is
  told to bring you one that needs your yes. Antigravity's permission cards are always yours.
- An agent can't save rules for a project where Chief was never used. `tell` and `queue`
  start its board.
- Chief works in a project. A session outside one has no board.
- Without `gdezan.git`, or in a folder that is no git repository, threads work in the project's folder. The folders
  `gd-git` and `questions` must still be beside `chief`, because Chief imports their contracts.
- Chief needs Orchestrate (`gdezan.orchestrate`) and Tickets (`gdezan.tickets`).
- A quiet check-in is hidden by attributes of Pi Roam's transcript (`quiet.ts`). If Pi Roam renames them, those turns show.
  The cards in the conversation rely on `data-transcript-user` and `data-transcript-drawn` for their look only.
- `all-well.ts` and `quiet.ts` are much like those of `gdezan.subagent-threads`, so that Chief works without that plugin. A
  fix in one may belong in the other.

## Tests

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/chief/test/*.test.ts"
```

- `migration.test.ts`: how the stored versions of the board upgrade.
- `one-chief.test.ts`: how an old board becomes the new one, and how rules apply.
- `board.test.ts`: the server, with real git, a real remote and restarts.
- `claims.test.ts`: tickets that change the same thing, with real git: their order, the turn of each, and cancellation.
- `agent.test.ts`: every tool, called from an agent's script. Chief and its threads are real sessions on models that follow
  a script. The test runner keeps scratch files on the checkout’s filesystem for the stand-in `gh`.
- `conditions.test.ts`: a wait on another ticket, a machine out of reach, a long command and a stall,
  each on the page and through the agents' tools, before and after it ends.
- `tickets-sync.test.ts`: normal-session tool isolation, priority-ordered pickup from Tickets, what each change in Tickets
  does to Chief's run, deletions, reopening, and migration of a version 20 board with its proof.
- `page.test.ts`: the page in a browser, in the untidy project of `roam/test/shop.ts`. It saves its screenshots in
  the directory printed after `Evidence:`.
