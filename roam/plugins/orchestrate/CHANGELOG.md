# Changelog

## [Unreleased]

- Added an optional **Worker** model override alongside **Reader** and **Reviewer** (defaulting to same as session), so
  the orchestrator can run on a different model from its build/edit subagents. Agent tools: `configure` also takes `worker`.
- When Orchestrate is **On**, the orchestrator delegates work to subagents by default (including single-piece and
  sequential work) and keeps direct work to coordination, simple small fixes and integration.
- Restored explicit review round tracking (`Review Round: X of Y`), scoped round 2+ diffs (`Read before:` and `Open
  findings:`), and the hard review round cap (1 round for small work, at most 3 for larger work, at most 5 only for
  security, permissions, auth, data loss, state/concurrency, or when asked).
- Orchestrate is now **Off** or **On**. **Team**, **Relay**, the three model roles and the presets are gone. Old choices move
  over by themselves: Team and Relay become On, Solo becomes Off, and the Reviewer's model stays as the Reviewer override.
- A subagent's name now only decides what it may do: `read-…` and `review-…` only read, any other name builds in its own
  worktree on the session's model. **Reader** and **Reviewer** are optional model overrides.
- The relay's handoff is now an opt-in experiment: `start_experiment`, `record_attempt`, `read_experiment` and
  `end_experiment` replace `start_relay`, `record_leg` and `read_handoff`.
- There is no designer role. Any agent makes and tries prototypes with `make_prototype` and `try_prototype`.
- The standard for the design of code is no longer part of this plugin; it is in the global instructions. Reviews still
  flag needless pass-through modules and bloated interfaces.
- New guardrails, Off and On: shell calls get a timeout, long sleeps are refused, repeated tool calls are warned and then
  blocked, and the main agent is woken when a subagent goes silent or runs long. Alerts show in the menu and in `status`.
- Agent tools: `configure` takes `on`, `reader` and `reviewer`. `save_preset` and `remove_preset` are gone.

- The Machine resources plugin is gone, and so are its queues: no agent, ticket or subagent waits for a build, browser, GPU or
  emulator any more. In `conditions`, `queued` is always for a free place and has no `for`, and `unknown` is never `of` a `queue`.
- Team and Relay now delegate as their names say. A team gives every independent part to a subagent, also a small one, and
  does a question or a single part itself. A relay splits the work into stages before it starts, and gives each stage to a
  fresh subagent, the first and the last too. Before, both were told to do small work alone.
- The main agent gets its mode's instructions once instead of again at the end of every request, and a new mode as one update.
  A session that starts in Team or Relay no longer hears Solo's instructions first.
- One standard for the design of code now holds in every mode: deep modules with simple interfaces, and no needless helpers, checks
  or nesting. Only a team's main agent had it before. Solo sessions, relays and the briefs of workers and designers have it
  too, and reviewers flag needless pass-through modules and bloated interfaces that a change brings in. A relay also has the
  repo's lint, format and type checks run before a review.
- The menu says what holds up a subagent beside a usage limit: a machine Pi can't reach, or your answer. Agent tools: `conditions` in `status`, for the main agent and each subagent that is not done.
- In a team and in a relay, a subagent whose provider has reached its usage limit waits for the reset instead of failing. It
  keeps its model, takes no place among the three at work, and goes on once by itself. Subagents on other providers go on.
  The menu says who waits, for which provider and until when. Agent tools: `status` gives it as `paused`.
- Subagents also wait for their provider's reset where Chief is installed. Chief and Orchestrate now read the same limits.
- A second start of a subagent's name is refused while the first one is under way.
- In a relay, the main agent records what each leg left, and each fresh subagent but a reviewer gets it as a short handoff
  with its brief: the goal, the best result and its commit, the measurements, verified facts apart from guesses, open
  questions and failed tries. A worse leg never replaces the best result. New agent tools: `start_relay`, `record_leg` and
  `read_handoff`.
- In a team, each `worker` and `designer` starts in a git worktree and branch of its own, with the project's setup, from the
  commit checked out in the main agent's folder. The new agent tool `integrate_writer` merges its work, checks that the merge
  has it and removes the worktree. Interrupted, changed or unmerged work stays. No writer can be started, resumed or moved into
  the main agent's checkout or another writer's.
- A worker on the Simple model gets a mechanical change in more than three files in batches of one to three: a first batch by
  name, a check for each batch and the way through the rest. Files that must change together stay in one batch. Smaller
  work keeps its short brief.

- An open design gets three working directions by default, in one widget with a picker. A designer whose name begins with
  `designer-prototyping` is told how, in every mode, and works outside the project. New agent tools: `make_prototype`,
  and `try_prototype`, which shows it a page in a browser without a window. With `alone` its picture has only the
  direction, to compare built work with.
  A team and a relay start this one designer also for a single small piece. Settled designs go straight to work.

- Three modes instead of a switch: **Solo**, **Team** and **Relay**, which hands stuck or long work to a fresh agent.
- On a tablet, the menu's fields and buttons are as large as on a phone.
- Three models instead of four roles: **Default**, **Simple** and **Reviewer**. Your old choices move over.
- Presets set all three models at once: **Tiered**, **DeepSeek** and those you save.
  A name that is taken is refused, so saving never replaces a preset.
- Subagents that research or review can't write, also those from before. The main agent has three subagents at work at
  most, and a long `sleep` in the shell is refused.
- Agent tools: `configure` takes `mode`, `preset` and `models` instead of `on` and `roles`. New: `save_preset`,
  `remove_preset` and `read_git`.

- The default model of each role is also under **Rules** on Chief's page, as the helpers of a team. A project can have its
  own there, for its tickets' threads.
- Another plugin can keep the button and its menu out of a message box whose agent never orchestrates, with
  `data-orchestrate-none` on an element around it. Chief's page does.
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
