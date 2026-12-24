# Subagent threads

Each subagent as one line in the transcript that follows its work, whoever started it and whatever for:

- **While it works**: what it does now in the tool's own words ("Running npm test"), and its time.
- **When it asks a person**: its question. Press its name to open its tab and answer.
- **When it ended**: the first line of its answer. The arrow opens the whole answer.
- **Below it**: the messages it got while it worked. They fold away once something newer ended.
- **Sent back to work**: a message to a subagent that had finished starts a new line where the message was sent.

A script's subagents take three lines, then "Show 2 more". One that failed or asks always shows. Point at a name for its
model. The report Pi Roam shows as a message of its own is hidden, since the line has it.

It knows nothing of orchestration. [`orchestrate`](../orchestrate/README.md) starts ordinary subagents, and works without
this plugin.

## Agent tools

In a session's scripts, under `gdezan__subagent_threads__lines__`:

| Tool | What a person does instead |
| --- | --- |
| `activity` | Reads the lines: state, activity, model, times, messages, first line of the answer. With `minutes` it first waits until a subagent ends or asks, or a message arrives |

The main agent alone has it. Pi Roam's own tools cover the rest: a whole answer (`pi__subagents__tools__answer`), and
messages, stops and archiving.

## From T3 Code

| Here | T3 Code (`apps/web/src/components/chat/`, unless named) |
| --- | --- |
| Name, one line of result or progress, time, state; a new line for each follow-up | `V2LifecycleRow.tsx` |
| Three lines, then "Show more"; failed and waiting ones always show | `MessagesTimeline.logic.ts` (`INLINE_AGENT_LIMIT`), `TimelineV2EventRow.tsx` |
| A preview without Markdown's marks (`plain-text.ts`) | `packages/client-runtime/src/state/subagentDisplay.ts` |
| Its model, for whoever points at it | `SubagentTooltipContent.tsx` |

Different, and why:

- The state stands before the name, the lines are tied together, and messages show below: the design gdezan chose.
- T3 Code cuts the whole answer to one line. Here it is the answer's first line, with the rest one press away.
- A subagent's tab always opens beside the chat. Pi Roam has no other place for it.
- Stop in the main chat leaves subagents running, as Pi Roam decides.

## Limits

- Pi Roam lets a plugin replace a tool's card only by coming first in name, and says so in the browser's console: two
  entries, `"pi__subagents__tools__spawn" is contributed twice` and the same for `send`.
- It has no way to leave out a message row. `threads.module.css` hides a report's row by Pi Roam's own attribute
  (`[data-row-key]`), and `sender.tsx` replaces its sender line. If an update renames the attribute, reports show twice.
- A message sent to a subagent finds its line by its words. Two that start with the same 80 letters share the first line.
- With `wait` or `once` Pi Roam shows the line only after the subagent answered.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "subagent-threads/test/*.test.ts"
```
