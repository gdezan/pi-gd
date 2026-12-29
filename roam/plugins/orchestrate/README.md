# Orchestrate

How a session's agent works, and which models do the work. One agent does most work best and cheapest, so that is where
every session starts.

| Mode | For | What the agent does |
| --- | --- | --- |
| **Solo** | Almost all work | Works as always, with one short standard for the design of code. No limits |
| **Team** | Two or more parts that don't need each other | Gives every part to a subagent, up to three at once, then merges and reviews. Does a question or a single part itself |
| **Relay** | Work that is stuck, long, or that improves one thing step by step | Splits the work into stages first. Every stage goes to a fresh subagent, one after another, the first and the last too. Does a question or a single stage itself |

| Model | Does | Subagent names |
| --- | --- | --- |
| **Default** (`lead`) | Normal tickets, leading a team, open questions and design | `specialist-`, `designer-` |
| **Simple** (`worker`) | Small tickets, lookups and settled steps | `researcher-`, `worker-` |
| **Reviewer** (`reviewer`) | Reviews. Best from another model family than Default | `reviewer-` |

- The icon beside the model in the message box opens the menu, as does **Orchestrate** in the command menu. It has the
  mode, the presets, the three models and, in a team or a relay, the subagents at work. The icon is lit in a team and in a relay.
- A **preset** sets all three models at once. **Tiered** has a strong Default, a cheap Simple and a Reviewer of another
  family. **DeepSeek** uses one cheap model for all. **Save as preset** names the models you have now. The cross deletes
  one you saved. A preset with a model that this Pi doesn't offer can't be pressed. Every session and project has the
  same presets, so a name that is taken is refused, in any case: delete the old one first.
- On the start screen, what you set in the menu is for the session you start next, in whatever window you start it.
- A model you choose there is for this session. **Save as default** keeps it for every session, **Reset** goes back.
- Settings → Orchestrate has the default models and the presets. They start as Tiered. The two presets in `presets.ts`
  name one Pi's provider ids: on another Pi, choose the models and save your own preset.

## What it changes for the agent

In every mode, the main agent gets one standard for the design of code (`architecture.ts`): deep modules with simple
interfaces, no needless helpers, checks or nesting, and the `codebase-design` and `simplify` skills where they are installed.

- A `worker` or `designer` of a team or a relay has it in its brief by itself. A prototype's designer doesn't.
- Reviewers flag a needless pass-through module, or a bloated or leaky interface, that a change brings in. They judge only
  the change and the interfaces it touches.
- [Chief](../chief/README.md) holds its tickets to the same standard.

Solo, nothing else changes but the brief of a prototype. In a team and in a relay:

- The main agent gets the mode's instructions (`instructions.ts`) as one section of its system prompt, from a new session's
  first request on. A new mode comes as one update of it, and a compaction or handoff doesn't lose it.
- A subagent's name begins with its role. Another name is refused. The role decides its model and its tools, whatever the
  call asks for, also when the call is `pi__subagents__tools__update`.
- `specialist`, `researcher` and `reviewer` only read. They get `read`, web search and this plugin's reading
  tools, and no shell, because a shell can write. `read_git` gives them the history and the changes. It takes only listed
  verbs and options, and turns off every program that a repository's own settings make git start, such as filters.
- That holds for every subagent with such a name, also one from before the mode came on, and whoever wakes it: the main
  agent, another subagent or a person. A message from an agent first takes its other tools away, for good. A call outside the list
  is refused.
- No subagent with a role can choose another model or thinking level for itself.
- A subagent starts with its brief alone, never with a copy of the conversation.
- The main agent can have three subagents at work at once. A fourth is refused until one ends, also when a message would
  wake it. One that is still starting counts, however long that takes.
- In a team, each `worker` and `designer` starts in a git worktree of its own, with a branch named after it, from the commit
  that is checked out in the main agent's folder. The project's setup runs there first, by
  [Git's rules](../gd-git/README.md#a-projects-own-setup). The brief says where it works and that it must commit. When the setup was
  not run, the brief says that this is no permission to run it, and to find the safe steps first.
- `integrate_writer` merges the commit that the main agent inspected, and checks that the main agent's branch then has it.
  Only then does it remove the worktree and its branch. What it can't remove safely stays and is reported as `kept`. A conflict
  changes nothing.
- A subagent whose worktree went after its work was integrated gets a new one, from the main agent's commit, with the next
  message. One whose worktree was `kept`, or that has work of its own left, goes on in the worktree it has.
- No writer is started, sent on or moved into the main agent's checkout or another writer's, by `location`, `update` or its
  own `configure`. An empty or untracked folder counts to the checkout it lies in, and a link to where it leads. `location: null` counts as left out at a start and is refused later. Another checkout that nobody writes in
  may be given. The main agent can't move into a writer's checkout either. A writer that is in such a place all the same, for example
  when a person wakes it, can only read.
- A subagent that only reads, a prototype's designer and a relay's leg get no worktree.
- Outside a git repository, before the first commit or without the Git plugin, no worktree can be made. Then the main
  agent can have one writer at a time at work in its folder, and a second is refused.
- A shell command that sleeps 20 seconds or longer is refused, for the main agent and its subagents: each look sends the
  whole conversation again. The refusal says how to wait for something in one call.
- In a relay, every subagent but a reviewer and a prototyping designer gets a handoff after its brief. See
  [Handoffs of a relay](#handoffs-of-a-relay).
  The Reviewer judges each leg's commit.
- Every brief says which role it is for, that questions go to the main agent, and that the first line of the answer is the
  result.
- A mechanical change in more than three files reaches a worker in batches of one to three (`batches.ts`), each with a check
  before the next one. Files that must change together stay in one batch. Chief briefs its Simple tickets the same way.
- Checks stay close to the change. After a trivial merge conflict on a branch that was verified, only the checks of the
  touched part run again.

## When a provider's usage limit is reached

In a team and in a relay, a subagent whose provider is on a known cooldown waits instead of failing (`pauses.ts`). The
[Provider usage](../provider-usage/README.md) plugin knows the cooldowns.

- A subagent that an agent starts or wakes is there at once, with its task and its model, but its provider gets no request
  until the reset. No other model takes its place. Subagents on other providers go on.
- The menu shows **Waits for** the provider and until when, and the subagent's line in the transcript shows the reset. The
  main agent is told the same with every request, and `status` gives it as `paused`.
- Five seconds after the reset it goes on by itself, once. Work that the limit stopped earlier is continued by Provider usage
  before that. When the provider then has a new cooldown, the subagent waits for that one.
- A paused subagent takes no place among the three at work. After the reset it takes one, or waits until one is free.
- Stop cancels it. A restart of Pi keeps it. What a role may do stays the same.
- A call with `wait` or `once` is refused while the provider is on cooldown: its caller could not be told of the wait.
- Solo, and for a message from a person, nothing waits.

## Why an agent waits

The server follows each session that somebody looks at (`conditions.server.ts`) and says why its agents go on or don't: at
work, queued, waiting, out of reach or unknown. It takes this from the reservations of the
[Machine resources](../resources/README.md) plugin, the usage limits, the machines that it tried (`machines.server.ts`, once a minute, or 30 seconds after a failure, for all
sessions and Chief together), and the
agents' own runs. How long a command takes is no reason. The menu, the subagents' lines, Chief and `status` read the same
value, and it goes when its cause does.

## Handoffs of a relay

A fresh agent has none of the conversation before it. So that it doesn't repeat what failed, the main agent is instructed to
start a record and to add each leg to it once it was judged (`relay.ts`). Nothing captures a leg by itself: one that the main
agent doesn't record is missing. The plugin then adds the record to the brief of each subagent started in relay mode, except
a reviewer, which must not be swayed by the main agent's guesses and verdicts, and a prototyping designer:

- the goal, the measure, the start, and the results of the newest six legs in order;
- the best result and its commit. The plugin works it out: a leg that was not accepted or measured worse never replaces it.
  Without a measure, it is the last accepted leg;
- the leg before: what it tried, and why it was accepted or not;
- verified facts with their proof, and apart from them guesses and open questions. They stay until a leg settles them;
- every failed try, with the reason.

Every text is one line of at most 300 characters, so logs and transcripts don't fit. The facts, guesses, open questions and
failed tries have 6,000 characters together. A leg that would pass that is refused, and nothing is dropped unasked: the main
agent settles what matters less, or says several entries as one. So the whole handoff stays under 11,000 characters, however
long the relay is. Text that looks like a password, token, key or login header is refused. The record is kept with the
session, through compactions and restarts, until the next relay starts. Only the newest leg can be corrected.

## Prototypes

When a layout or an interaction is still open, a designer makes three working directions of it, or as many as its brief asks for (2 to 5), before anything is built. A
[Chief](../chief/README.md) ticket marked **Design first** starts one by itself, whatever its mode.
A team and a relay start this one designer also where they would do a single piece themselves. A settled design gets none.

- A subagent whose name begins with `designer-prototyping` gets the instructions of `prototype.ts` with its brief, and the
  Default model. They follow the `prototype` skill: look at the project first, give each direction an axis of its own,
  real content and working controls, and try each one at desktop and phone size.
- It writes one HTML file for each direction in its session's own folder, `prototype-<session>` in the temporary folder. `make_prototype`
  refuses a file inside the project. In a Chief ticket whose design waits, it has no shell and can write nowhere else.
- `try_prototype` opens the page in a browser without a window. It answers a screenshot of the size asked for, the console and what a script found. `alone` leaves out the picker and the trade-offs, to compare built work with a direction.
  It needs Chrome or Chromium on the agent's machine.
- `make_prototype` puts them in one widget (`prototype-page.ts`): one direction over the whole frame, its name, strength and
  cost above it, and the skill's picker. 1 to 5, Left and Right switch, **R** plays an entrance again. Only the direction
  in sight is in the page, so its styles and scripts can't reach another one.
- The widget remembers for each person which direction was open. A correction is a new version of the same widget.

## Agent tools

In a session's scripts, under `gdezan__orchestrate__mode__`:

| In the menu and in Settings | Tool |
| --- | --- |
| The mode, the models, the defaults, the presets and which one is used | `status` |
| The subagents that wait for a provider, and until when | `status`, as `paused` |
| What holds up a subagent, such as a queue for a machine | `status`, as `conditions` |
| **Solo**, **Team**, **Relay** | `configure` with `mode` |
| Press a preset | `configure` with `preset` |
| Choose a model | `configure` with `models` |
| **Save as default**, and the same choices in Settings | `configure` with `for: "default"` |
| **Reset** | `configure` with `reset` |
| **Save as preset** | `save_preset` |
| Delete a preset | `remove_preset` |

`make_prototype` and `try_prototype` have no control: a person asks the agent for a prototype. In the prototype, the picker is each person's own
view.

`start_relay`, `record_leg` and `read_handoff` have no control: they are the main agent's notes for its next subagent, which
has them in its brief for you to read.

`read_git` has no control: it runs git commands that only read, for subagents without a shell.

`integrate_writer` has no control: only the main agent knows which commit it inspected. The worktrees are in the project's
**Worktrees…**, and in `gdezan__git__worktrees__list` with the subagent's name.

The menu's list of subagents is Pi Roam's own, with its tools (`pi__subagents__tools__list`).

## From T3 Code

T3 Code has no such mode. It gives agents delegation tools, and these parts follow it:

| Here | T3 Code (`apps/server/src/`) |
| --- | --- |
| "Act as the worker sub-agent for this task." before a brief, unless it starts with a command | `mcp/delegatedTaskModes.ts` (`taskPrompt`) |
| A subagent's question goes to the agent that started it, which answers or asks you | `orchestration-v2/DelegatedTaskQuestionReactor.ts` |
| A worktree from the parent's commit for each subagent that needs its own checkout | `mcp/OrchestratorMcpService.ts` (`isolation: "worktree"`) |
| No secrets in a brief; no polling | `mcp/toolkits/orchestrator/tools.ts` |

Different, and why: the modes, the roles, their models and the refusals are this plugin's own, from what sessions here
cost. T3 Code wakes the agent itself when
a subagent is blocked on a question. Here the brief tells the subagent to send it. T3 Code's agent
asks for a worktree with each start. Here every writer in a team gets one, so that nothing depends on the agent remembering
it. T3 Code leaves taking the work over to the agent. Here one tool merges it and removes only what it merged.

## Limits

- This plugin's folder needs `gd-git`'s beside it, whose contract it imports.
- Without the Machine resources plugin no queue is known, so nothing is said to queue for a resource.
- Without the Provider usage plugin no cooldown is known, and nothing waits. A limit that nobody has run into yet is not known
  either: the first request that is refused fails as before.
- A subagent that is at work when the limit comes is not paused here. Provider usage's own rules hold for it.
- A subagent's worktree has only committed work. What the main agent has not committed is not in it.
- Where no worktree can be made, only the main agent's calls are held to one writer at a time: a person can still wake two.
- These rules look at where a subagent works, not at the paths its shell commands name. The brief tells it to stay in its
  worktree.
- The main agent can still edit in its own checkout while writers work. They don't see those changes.
- When Pi stops between making a worktree and starting its subagent, the worktree stays until a subagent of that name starts.
- What a session chose is kept with the session, on its worker, and not in a thing: a thing in each session would show among
  that session's things. The tools read and change it all the same.
- What you choose on the start screen waits in the Orchestrate thing until your next session's first message takes it. It
  has no tool. Its tick, `start` ("Choose what your next session starts with"), is for people only, and the server takes
  the person from who calls. An agent calls as its session, which can have several people and stands for none of them, so
  Pi Roam gives it no safe way to act for one. An agent switches the session it is in, with `configure`.
- A subagent already started keeps its model, also one from before the mode came on.
- A subagent from before the mode came on whose name has no role keeps its tools.
- A Gemini model acts through Antigravity, whose own actions are not Pi's tools. One that only reads gets no such actions.
  If a person writes to one from before the mode came on, Antigravity's approval setting decides about them.
- `read` can open any file that the session may read. "Only reads" means that nothing is changed.
- A poll that hides its sleep, such as one in a script file, is not seen. Quoted text such as `echo "sleep 60"` is refused too.
- The limit of three holds for what the main agent starts or wakes. A subagent, or a person, can still wake one more.
- In a Gemini session, Antigravity asks you before each `read_git`, and each time the agent starts, adds to or reads a handoff.
- A handoff is as true as what the main agent records. The plugin keeps facts and guesses apart, but does not check a proof,
  and it knows only the common forms of a key.
- A prototype's scripts are inline, 2 MB with everything, and hold no frames: Pi Roam's widgets allow no more.

## Moving over from the four roles

A project's Chief can have models of its own, which go before these. See "From levels to three models" in Chief's README.

The models chosen before move by themselves, in Settings, on the start screen and in each session:

| Before | Now |
| --- | --- |
| Orchestrate off, on | Solo, Team |
| Specialist's model, else designer's | Default |
| Worker's model | Simple |
| Reviewer's model | Reviewer |

The four old choices are also kept as they were, in `before`, so nothing that was chosen is lost.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/orchestrate/test/*.test.ts"
```
