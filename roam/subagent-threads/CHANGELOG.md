# Changelog

## [Unreleased]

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
