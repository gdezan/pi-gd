# Chief runs

Chief picks eligible work, coordinates threads and asks for decisions before shipping.

## Sub-features

- `roles`: Keep ordinary sessions on Tickets while Chief and threads get their own tools.
- `pickup`: Start eligible Todo tickets in priority order.
- `review`: Act on a run from the tracker.
- `handoff`: Stop a shared repair owner.
- `deploy`: Keep one target locked through a stop.
- `upgrade`: Preserve existing board state.
- `storage`: Check the active storage contract, and what a large board writes.
- `cooldown`: Show why a ready thread is waiting.
- `conflict`: Recover a merge after approval.
- `blocked`: Wait for others' uncommitted changes in the base's checkout, and merge once they are gone.
- `tidy`: Remove a merged ticket's worktree with its packages, and nothing else.
- `recover`: Get a stuck thread going again without the person, and clear their list when it is done.
- `prototype-folder`: Hold a thread's writes to its own temporary folder while its design is open, also on Windows.
- `steer`: Reach a thread at work inside its turn unless Chief asks to wait.
- `receipts` — Load closed tickets when shown and reports when receipts open.
- `preload`: Load Chief and likely threads before a tap, and keep what was just left.

## How to get to it (user POV)

Open the project heading, then the Tickets column or phone tab. A running ticket also exposes controls in its Tickets drawer. Chief can queue work through its own session.

## Driving it with Pi Roam

Preconditions: The fixtures create a Chief project with test workers. For historical Git upgrades use a local checkout containing the named commit.

- **roles.** `"$v" run chief/agent "starts one Chief for the project"` — List tickets before starting Chief. Check the session data for each role. An ordinary session gets no tasks, Chief gets current work and the thread gets its own task and can report. Check that on-demand queries still see other work.
- **pickup.** `"$v" run chief/tickets-sync "picks up todo tickets by priority"` — Check urgent work starts before low-priority work. Backlog and person-assigned tickets stay put. Returning the active ticket to Backlog frees its place.
- **review.** `"$v" ui chief/overlay "starts, tells, answers"` — Open a backlog ticket from Chief’s list. From Tickets, start work, answer the question, accept the report and take it back. Inspect the receipt and the reopened run.
- **handoff.** `"$v" run chief/failures "owner is moved to Backlog"` — The next claimant receives the repair instead of waiting for the stopped thread.
- **deploy.** `"$v" run chief/tickets-sync "keeps a deployment target"` — The second deployment is refused during the halt and starts once the old thread stops.
- **upgrade.** `"$v" run chief/migration "keeps a version 22 board"` — Reload the stored project and check deployment, claims and repair data.
- **storage.** `"$v" run chief/one-chief "keeps the exact schemas"` — Compare the saved schema fingerprints with the shipped versions. `"$v" run chief/storage "stores a large board's changes alone"` measures the store's outbox: what a thread does now shows and is not written, a change that changes nothing writes nothing, edits by people and by Tickets write only themselves, and all of it is there after a restart, also past a stored whole board. The figures are in `run.log`. `"$v" run chief/migration "keeps a version 26 board"` moves the board from the store before it.
- **cooldown.** `"$v" ui chief/conditions "says that a thread whose turn came"` — Check the provider and reset time in the sidebar and Chief tools. The wait clears after reset.
- **conflict.** `"$v" run chief/board "has a thread resolve a conflict"` — Change the base after review. Check the conflict stops shipping and the corrected work ships after a fresh review without a second approval.
- **blocked.** `"$v" run chief/board "merge that changes in the base"` — Leave uncommitted changes in a repository without a remote, to a file that the ticket changes and to another one. Check that only the first is named, that both stay, that nobody asks the person, and that the work lands once after a restart. A new conflict goes to the thread, and a ticket which the last Chief had stopped goes on after the update. `"$v" run chief/agent "tells Chief what is in the way"` covers the tools, `"$v" ui chief/page "others' changes hold up"` the phone, up to **Keep waiting**. For a picture of the landing, set `BLOCKED_MS` in `blocked.ts` to 1,500 for one run, and at the end of that case restore the shop's files, wait for `resolved` and take a shot.
- **tidy.** `"$v" run chief/board "removes the worktree of a merged"` — Merge a ticket with ignored packages while the cleanup rules are off. Its folder goes; its branch, report and archived thread stay. A ticket with an ignored note, one that waits for approval, one at work and a worktree made by hand keep theirs, also through a restart. Take the merge back. `"$v" run chief/outage "removes a merged worktree"` loses the machine during the removal and restarts. `"$v" run gd-git/worktrees "shipped worktree"` covers each reason to refuse, among them a note and an edit inside the installed packages, and gives the archived session its worktree again. `"$v" ui chief/page "removes a merged ticket"` shows the list of worktrees before and after, and the receipt.
- **recover.** `"$v" run chief/agent "gets a stuck thread going again"` — A thread reports two timeouts. Chief brings each to the person as technical, settles the first itself and sends word for the second. The thread hears that no person answered, and `done` empties `forYou`. `"$v" run chief/board "technical blocker that the person has"` adds an approval beside it, which stays through the report and a restart. `"$v" run chief/board "only the person may answer from Chief"` covers what is never technical. `"$v" ui chief/page "clears a technical blocker"` shows the column before and after.
- **prototype-folder.** `"$v" run chief/board "in its temporary folder alone"` — A thread and its subagent call `write` and `edit`, directly and from a script, on a machine that spells paths as Windows does. Files below the temporary folder arrive; the worktree stays clean and each refusal names the right folder. `"$v" run chief/held-to-design "holds a ticket's writes"` compares POSIX, a drive and a share: separators, `..`, links, other tickets and repositories. `"$v" run chief/board "refuses what a thread and its helper"` is the POSIX journey. The Windows machine is simulated over local files, so letter case and short names stay untested.
- **steer.** `"$v" run chief/agent "steers a thread inside its turn"` — Send one busy thread a message without `steer` and one with `steer: false`. The first is heard before the turn's next answer, the second after the turn.

- **history.** `"$v" ui chief/page "finds earlier tickets and messages"` — Also hold requests while pressing a found and a cited message of a thread not loaded ahead. Its name and the shapes replace Chief's page, and the first requests ask for its conversation.
- **receipts.** Run `"$v" ui chief/page "keeps unmentioned closed"`. Reload the phone conversation. Open a linked receipt and check the count in Start fresh. The other closed ticket title must arrive only when Tickets opens. Switch back to chat, close another ticket and check that its title stays off the connection until Tickets reopens. Run `"$v" ui chief/page "loads closed ticket details"`. Reload Chief with two closed tickets. Check that neither reason crosses the connection until a receipt opens. Only the selected reason arrives. Run `"$v" ui chief/page "shows the conversation or the tickets on a phone"` to check the first switch to Tickets.
- **preload.** `"$v" ui chief/note "loads Chief and two of its threads before a tap"` — Leave the Chief heading in view. Its conversation and two thread conversations load before a tap, the waiting thread among them, with no presence or thread read mark. `"$v" ui chief/note "keeps the last session and Chief's page held"` — Visit Chief and two sessions, wait past 30 seconds and return without asking for their conversations again. `"$v" ui chief/note "shows the held shape and asks"` — Hold requests while tapping Chief's heading, then a thread not loaded ahead. The destination's name and the shapes replace the page before, and the first requests ask for its conversation.

## Gotchas

Use the migration case for the actual source version. A fingerprint alone cannot prove data survived. A simulated deployment does not publish a build. Threads use `status`, not Chief’s `overview`.
