# Changelog

## [Unreleased]

- Another plugin can draw the mode's button and menu in Orchestrate's place: it gives both to `OrchestrateModeHost`. On a
  phone this leaves no empty ⋯ in the message box.
- **Orchestrate** in the command menu opens the menu at once in a phone's chat too, not at the next Back.
- Allow the orchestrator to handle small or tightly sequential pieces directly (lifting the `write`/`edit` refusal),
  restore the concise opening blueprint framing, and inline the simplifying and refactoring rules before review.
- Hand settled implementation, merges, review fixes and test runs from `specialist` or `designer` to a `worker`, freeze
  shared contracts before fanning out parallel workers, scope whole-suite checks to affected packages, and space first
  checkpoints to 6 minutes (12 for heavy runs).
- On a phone with all plugins on, the icon stays in the message box, and **Orchestrate** is in the command menu and
  opens the menu. The menu also opens when another plugin's buttons push the icon behind Pi Roam's ⋯.
- The whole change is reviewed once all its code is merged, not each subagent's part.
- Small work gets one worker and one review round, and larger work gets research or design only for open questions.
- Dependent work starts once the part it needs is settled. Subagents run only the tests their edit can affect, with time
  limits, and whole test files run once on the merged result.
- Subagents that edit code in parallel each work in a git worktree of their own. The agent merges their branches, has the
  result reviewed, squashes it into one commit and removes the worktrees.
- A subagent's name says what it does: `worker-building-csv-export`.
- A session started with orchestration on has the instructions from its first request, not its second.
- The summary of the subagents stands above the message box as without the mode, no longer in the menu.
- The agent sets checkpoints and ends its turn while subagents work, instead of waiting in a script.
- A checkpoint where all is well ends with `all_well` and shows nothing.

## [0.1.0]

- An icon in the message box and on the start screen that opens a menu: the switch, and a model for each role, for a
  session or as the default.
- The orchestration instructions with every request, role names and models for subagents, and no file writes by the main
  agent while it is on.
- Agent tools: `status` and `configure`.
