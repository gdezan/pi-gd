# Subagent threads

Each subagent in the transcript, whoever started it and whatever for, with two entries:

- **Where it started**: what it does now in the tool's own words ("Running npm test"), and its time. When it asks a
  person, its question. Press its name to open its tab and answer. Below it, the messages it got while it worked. Once its report
  is in the transcript it says "started".
- **Where it ended**: the row of its report, with the first line of its answer and how long it took. The arrow opens the
  whole answer.

A message to a subagent that had finished starts it again: two more entries. One whose answer a script waited for
(`wait`, `once`) sends no report, so its first entry has the answer.

A script's subagents take three lines where they started, then "Show 2 more". One that failed or asks always shows. Point
at a name for its model.

## Types and reviews

- **Its type**: a name that begins with `specialist-`, `designer-`, `worker-` or `reviewer-` has that word in a column of
  its own: "Reviewer  Csv export 1". On a phone it stands above the name. Any other name shows whole.
- **A review**: an answer that begins with `VERDICT: APPROVE` or `VERDICT: CHANGES` shows the verdict and how many
  blockers, shoulds and nits it has. Unfolded, each finding (`S1 [blocker] src/app.ts:12 What is wrong. Fix: What to do.`)
  has a badge, its reason and fix one press away, and its file, which opens at the line. What else it says stands below.
  Any other answer shows as it is written (`review.ts`).

## The pill

Above the message box while any subagent works, in place of Pi Roam's summary:

- **While they work**: how many, and for how long: "3 working 2:42". It has a dot for each.
- **When one ends**: the first line of its answer for a few seconds. Press it to open that subagent.
- **When one asks or fails**: its name and "needs you" or "failed". A failed one stays until you clear it or it works again.
- **Pressed**: it grows into the list of the subagents, with what each does. A name opens its tab. **Stop** ends its run, and
  **Clear** archives one that is over. **Stop all** and **Clear finished** do so for every one.

A lone subagent that asks opens at once, without the list. The pill leaves when all are done.

This plugin knows nothing of orchestration. [`orchestrate`](../orchestrate/README.md) starts ordinary subagents, and works without
this plugin.

## Agent tools

In a session's scripts, under `gdezan__subagent_threads__lines__`:

| Tool | What a person does instead |
| --- | --- |
| `activity` | Reads the lines: state, activity, model, times, messages, first line of the answer, a review's verdict, next checkpoint |
| `check_in` | Nothing: a person looks when they like. Wakes the main agent in some minutes if a subagent still works then |
| `all_well` | Nothing: only the agent has checkpoints. Ends a checkpoint's turn with nothing in the transcript |

The main agent alone has them. `activity` also has all the pill says, besides what holds up a subagent that
waits: Orchestrate finds that, and its `status` gives it as `conditions`. Pi Roam's own tools, under `pi__subagents__tools__`,
cover the rest: `answer` for a whole answer, and `stop` for the pill's Stop, with `archive: true` for its Clear.

## Waiting

A subagent's answer wakes the main agent, so it ends its turn instead of waiting. `check_in` is for a look before that: a
stored task (`check-in.ts`) that sleeps until its time. Nothing runs meanwhile. At its time it looks whether the subagent is
still at work, and only then sends the main agent a message with what it does. The transcript leaves that message out. A new
time for a subagent replaces the last. Point at a line's time to see when Pi checks on it.

Where all is well, the agent sets the next time and calls `all_well`. That ends its turn with no answer (`all-well.ts`), so
the session does not become unread, and the transcript shows nothing of the turn. Any other end shows the turn with its work:
an answer, a failure or a stop. `all_well` is refused once anyone else's message is in the turn.

While a checkpoint's turn runs, its work stays hidden (`quiet.ts`). A message to a subagent and an error show at once. Stop
and the session's mark in the sidebar show that the agent works. Its answer appears once it is whole.

## From T3 Code

| Here | T3 Code (`apps/web/src/components/chat/`, unless named) |
| --- | --- |
| Name, one line of result or progress, time, state; a new line for each follow-up | `V2LifecycleRow.tsx` |
| Three lines, then "Show more"; failed and waiting ones always show | `MessagesTimeline.logic.ts` (`INLINE_AGENT_LIMIT`), `TimelineV2EventRow.tsx` |
| A preview without Markdown's marks (`plain-text.ts`) | `packages/client-runtime/src/state/subagentDisplay.ts` |
| No waiting or polling: an answer wakes the agent, which ends its turn | `packages/contracts/src/orchestratorMcp.ts` (`ORCHESTRATOR_MCP_RUNNING_TASK_NEXT`) |
| Its model, for whoever points at it | `SubagentTooltipContent.tsx` |
| One quiet summary of the running ones by the message box | `ProviderSubagentBar.tsx`, `ThreadActivityBanners.tsx` |

Different, and why:

- T3 Code shows a subagent's end on the line of its start. gdezan wants it where the report came in, often far below.
- T3 Code has no types and no reviews. Orchestration has both.
- T3 Code has no checkpoints. gdezan's orchestration looks at long work before it ends.
- The state stands before the name, the lines are tied together, and messages show below: the design gdezan chose.
- The pill floats and grows into its list, and says what a subagent came to: the design gdezan chose of several.
- T3 Code cuts the whole answer to one line. Here it is the answer's first line, with the rest one press away.
- A subagent's tab always opens beside the chat. Pi Roam has no other place for it.
- Stop in the main chat leaves subagents running, as Pi Roam decides.

## Limits

- Pi Roam lets a plugin replace a tool's card only by coming first in name, and says so in the browser's console: two
  entries, `"pi__subagents__tools__spawn" is contributed twice` and the same for `send`.
- It has no way to replace a message row. `sender.tsx` draws the end entry into a report's row, which it finds by Pi Roam's
  own attribute (`[data-row-key]`), and `threads.module.css` hides the rest of it. If an update renames the attribute,
  reports are missing until it is changed here too.
  `quiet.ts` reads the same attribute's keys, so quiet checkpoints would show.
- A report finds the start it belongs to by its words and its time.
- Pi Roam draws at most 100 rows at the end of a conversation, and a quiet checkpoint takes three though it shows none, or
  more at a higher detail level. After about 32 in a row with nothing else said, the transcript looks empty until the next
  message.
- Pi Roam's rows do not say which run they are of. The work of a checkpoint's turn that a person stopped during a tool call
  shows, but goes once the next checkpoint ends well. When a person stops their own turn so, the next checkpoint's work
  shows while it runs, and goes once it ends well.
- A checkpoint's message counts as activity, so the session's time in the sidebar is new, and it moves up among its equals.
- A message sent to a subagent finds its line by its words. Two that start with the same 80 letters share the first line.
- Pi Roam's summary also lists archived subagents, with Restore. The pill does not. An archived one opens from its line in
  the transcript, and a message from the main agent restores it.
- Once all are done, **Open subagent…** in the command menu lists them.
- With `wait` or `once` Pi Roam shows the line only after the subagent answered.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/subagent-threads/test/*.test.ts"
```
