# Changelog

## [Unreleased]

- `check_in`: the main agent sets a time to look at a subagent and ends its turn, instead of a script that waits. `activity`
  answers at once.
- What a subagent does now takes one row, however long its command.

## [0.1.0]

- A line for each subagent: what it does, its question, its answer, its time and the messages it got.
- Three lines for a script's subagents, then "Show more".
- The `activity` tool.
