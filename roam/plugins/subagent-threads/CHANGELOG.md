# Changelog

## [Unreleased]

- A subagent that queues for a machine's resource, or whose machine can't be reached, says so in the list above the message
  box, instead of "Done" or what it did last. While it works, its line says so too. Orchestrate finds the reason. A machine that can't be reached goes before
  a usage limit. Agent tools: `conditions` in Orchestrate's `status`.
- A subagent that Orchestrate paused for its provider's usage limit says when the limit resets, instead of "Thinking". Its Stop
  in the list cancels it.
- A subagent whose tool waits for a person while it works on, as Antigravity's do, says that it asks.
- Two entries for each subagent: where it started, and where its report came in, with what it came to.
- Its type, such as Reviewer, stands in a column of its own beside the name.
- A review shows its verdict and how many findings it has. Unfolded, each finding has a badge for its level, its reason and
  fix, and opens its file at the line. An answer in another form shows as before.
- A pill above the message box, in place of Pi Roam's summary: how many subagents work, what one came to, and which one
  needs you or failed. It grows into their list, with Stop, Clear, Stop all and Clear finished.
- `check_in`: the main agent sets a time to look at a subagent and ends its turn, instead of a script that waits. `activity`
  answers at once.
- A checkpoint where all is well leaves nothing in the transcript: the new `all_well` tool ends its turn without an answer.
- What a subagent does now takes one row, however long its command.

## [0.1.0]

- A line for each subagent: what it does, its question, its answer, its time and the messages it got.
- Three lines for a script's subagents, then "Show more".
- The `activity` tool.
