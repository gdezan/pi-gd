# Orchestrate

Orchestrate is **Off** or **On** for each session. Off is the default, because one agent does most work best and
cheapest. When it is On, the main agent acts as the orchestrator: it delegates work to worker, read-only and review
subagents — even for a single piece of work — and keeps direct work to coordination, simple small fixes and integration.

## The menu and Settings

- The icon beside the model in the message box opens the menu. **Orchestrate** in the command menu opens it too. The icon
  is lit while Orchestrate is On.
- The menu has **Off** and **On**, the three optional overrides, the goal of the active experiment, the guard alerts and,
  while On, the subagents at work. A subagent in that list opens its conversation.
- **Worker** is the model of build and edit subagents (any name that does not start with `read-` or `review-`). It is
  **Same as session** or another model.
- **Reader** is the model of `read-…` subagents. It is **Same as session**, the session's model at another thinking level
  (**Session · low**), or another model (**Choose model…**).
- **Reviewer** is the model of `review-…` subagents. It is **Same as session** or another model. The menu gives a hint
  when it matches the worker (or session) model, because another model family finds different bugs.
- On the start screen, what you set is for the session that you start next, in whatever window you start it.
- A choice in a session is for that session. **Save as default** keeps its overrides for every session. **Reset** goes
  back to the defaults.
- Settings → Orchestrate has the default overrides.
- A line in the transcript marks each switch between Off and On.

## What a subagent may do

While Orchestrate is On, the name of a subagent decides what it may do:

| Name begins with | It may | Model | Gets |
| --- | --- | --- | --- |
| `read-` (also `researcher-`, `specialist-`) | Only read | Reader override | No worktree |
| `review-` (also `reviewer-`) | Only read, in a fresh context | Reviewer override | The review rules, no experiment handoff |
| Anything else | Build | Worker override | A git worktree of its own, and the experiment handoff |

- The boundary holds for every subagent with such a name, also one from before Orchestrate was On, and whoever wakes it.
  A message from an agent first takes its other tools away. A call outside the list is refused.
- A read-only subagent gets `read`, web search and this plugin's reading tools. It gets no shell, because a shell can
  write. `read_git` gives it the history and the changes. It takes only listed verbs and options, and turns off every
  program that a repository's own settings make git start.
- No subagent can choose another model or thinking level for itself.
- The main agent can have three subagents at work at once. A fourth is refused until one ends.
- Every brief says to do the work without more subagents, to tell the main agent early about a blocker, and to give the
  result in the first line of the answer. A builder's brief also says where it works and that it must commit.

While it is Off, no instructions, boundaries, limits or worktrees apply. The [guardrails](#guardrails) still apply.

## Worktrees

- Each builder starts in a git worktree with a branch named after it, from the commit that is checked out in the main
  agent's folder. The project's setup runs there first, by
  [Git's rules](../gd-git/README.md#a-projects-own-setup).
- A worktree has only committed work. When the main agent's checkout has uncommitted tracked changes at a start, the main
  agent is told that the builder does not see them.
- `integrate_writer` merges the commit that the main agent inspected, and checks that the main agent's branch then has it.
  Only then does it remove the worktree and its branch. What it cannot remove safely stays and is reported as `kept`. A
  conflict changes nothing.
- No builder is started, sent on or moved into the main agent's checkout or another builder's checkout. A builder that is
  in such a place all the same, for example when a person wakes it, can only read.
- Outside a git repository, before the first commit or without the Git plugin, no worktree can be made. Then the main
  agent can have one builder at a time at work in its folder.

## Experiments

An experiment is opt-in. The main agent starts one with `start_experiment` for a bug that is stuck, or for a metric that
it improves one change at a time. It adds each finished attempt with `record_attempt`, and ends it with `end_experiment`.

While an experiment is active, each new builder gets a short handoff with its brief (`relay.ts`). Readers and reviewers
get none, so that the main agent's guesses do not sway them. The handoff has:

- the goal, the measure and the start;
- the best result and its commit. The plugin works this out: a result that was not accepted or measured worse never
  replaces it;
- the previous attempt, and the results of the newest six attempts;
- verified facts with their proof, and apart from them guesses, open questions and failed tries.

The next builder starts only from a checkout that has the best commit, so integrate each accepted attempt first. Each text
is one line of at most 300 characters. The facts, guesses, open questions and failed tries have 6,000 characters
together. Text that looks like a password, token or key is refused. Only the newest attempt can be corrected. The record
stays with the session, through compactions and restarts, until the experiment ends.

## Guardrails

The guardrails (`guard.ts`) always apply, Off and On, to the main agent and to subagents:

- A `bash` or `powershell` call without `timeout` gets 900 seconds. A `timeout` in the call, `timeout N` in the command
  and `heavy run` keep their own time.
- A shell command that sleeps 20 seconds or longer is refused, because each look sends the whole conversation again.
- A loop detector looks at the last 20 tool calls of a run. The same call with the same result three times, without a
  successful edit in between, gives a warning. Five times blocks the call and wakes the main agent once. The same failure
  of a command four times also gives a warning.
- Every minute, a watchdog checks the subagents at work, but not those that are paused, parked or wait for a person. It
  wakes the main agent once for each incident: no output of the model or of a tool for 10 minutes, a shell command that
  prints nothing for 20 minutes or runs 2 minutes past its timeout, or a total run time past 30, 60 or 120 minutes. It
  never stops a subagent.

An active alert shows in the menu and in `status`. It goes when the run ends.

## When a provider's usage limit is reached

While On, a subagent whose provider is on a known cooldown waits instead of failing (`pauses.ts`). The
[Provider usage](../provider-usage/README.md) plugin knows the cooldowns.

- The subagent is there at once, with its task and its model, but its provider gets no request until the reset. Subagents
  on other providers go on.
- The menu shows **Waits for** the provider and until when. The main agent is told the same, and `status` gives it as
  `paused`.
- Five seconds after the reset it goes on by itself, once. It takes no place among the three at work while it waits.
- Stop cancels it. A restart of Pi keeps it.
- A spawn with `wait` or `once` is refused while the provider is on cooldown: its caller cannot be told of the wait.

## Why an agent waits

The server follows each session that somebody looks at (`conditions.server.ts`) and says why its agents go on or don't: at
work, queued for a free place, waiting, out of reach or unknown. It takes this from the usage limits, the machines that it
tried (`machines.server.ts`) and the agents' own runs. The menu, the subagents' lines, Chief and `status` read the same
value, and it goes when its cause does.

## Prototypes

Any agent can make working directions of one design, for a person to choose from. There is no special role for it.

- `make_prototype` puts 2 to 5 directions into one widget (`prototype-page.ts`): one direction over the whole frame, its
  name, strength and cost above it, and a picker. 1 to 5, Left and Right switch, **R** plays an entrance again. It refuses
  a file inside the project.
- `try_prototype` opens the page in a browser without a window. It answers a screenshot of the size asked for, the console
  and what a script found. `alone` leaves out the picker and the trade-offs, to compare built work with a direction. It
  needs Chrome or Chromium on the agent's machine.
- The widget remembers for each person which direction was open. A correction is a new version of the same widget.

## Agent tools

In a session's scripts, under `gdezan__orchestrate__mode__`:

| In the menu and in Settings | Tool |
| --- | --- |
| **Off** or **On**, the overrides and the defaults | `status` |
| The subagents that wait for a provider, and until when | `status`, as `paused` |
| The guard alerts | `status`, as `alerts` |
| The active experiment's goal | `status`, as `experiment`; `read_experiment` for the whole handoff |
| What holds up a subagent, such as a machine out of reach | `status`, as `conditions` |
| **Off**, **On** | `configure` with `on` |
| **Worker** | `configure` with `worker`: `null` or a model |
| **Reader** | `configure` with `reader`: `null`, `{ thinking }` or a model |
| **Reviewer** | `configure` with `reviewer`: `null` or a model |
| **Save as default**, and the same choices in Settings | `configure` with `for: "default"` |
| **Reset** | `configure` with `reset` |

The other tools have no control in the menu:

- `start_experiment`, `record_attempt`, `read_experiment` and `end_experiment` keep an experiment's record.
- `make_prototype` and `try_prototype`: a person asks the agent for a prototype. The picker is each person's own view.
- `read_git` runs git commands that only read, for subagents without a shell.
- `integrate_writer`: only the main agent knows which commit it inspected. The worktrees are in the project's
  **Worktrees…**, and in `gdezan__git__worktrees__list` with the subagent's name.

The menu's list of subagents is Pi Roam's own, with its tools (`pi__subagents__tools__list`).

## Limits

- This plugin's folder needs `gd-git`'s beside it, whose contract it imports.
- The boundaries look at names and at where a subagent works, not at the paths its shell commands name.
- The main agent can still edit in its own checkout while builders work. They don't see those changes.
- When Pi stops between making a worktree and starting its subagent, the worktree stays until a subagent of that name
  starts.
- Without the Provider usage plugin no cooldown is known, and nothing waits. A limit that nobody has run into yet is not
  known either.
- A subagent that is at work when the limit comes is not paused here. Provider usage's own rules hold for it.
- The limit of three holds for what the main agent starts or wakes. A subagent, or a person, can still wake one more.
- `read` can open any file that the session may read. "Only reads" means that nothing is changed.
- What a session chose is kept with the session, on its worker, and not in a thing. The tools read and change it all the
  same.
- What you choose on the start screen has no tool. Its tick, `start`, is for people only, because an agent calls as its
  session, which stands for none of its people. An agent switches its own session with `configure`.
- A subagent already started keeps its model.
- The guard's sleep check does not see a sleep that a script file hides. Quoted text such as `echo "sleep 60"` is refused
  too.
- A prototype's scripts are inline, 2 MB with everything, and hold no frames: Pi Roam's widgets allow no more.

## Moving over

The choices made before move by themselves, in Settings, on the start screen and in each session:

| Before | Now |
| --- | --- |
| Solo, or Orchestrate off | Off |
| Team, Relay, or Orchestrate on | On |
| Reviewer's model | Reviewer override |
| Default, Simple, and the four roles before them | Same as session |

Presets and the Relay's old record are gone.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/orchestrate/test/*.test.ts"
```
