# Orchestrate

How a session's agent works, and which models do the work. One agent does most work best and cheapest, so that is where
every session starts.

| Mode | For | What the agent does |
| --- | --- | --- |
| **Solo** | Almost all work | Works as always. It gets no instructions and no limits |
| **Team** | Two or more parts that don't need each other | Splits the parts across subagents, works on, merges and reviews |
| **Relay** | Work that is stuck, long, or that improves one thing step by step | Hands it to a fresh subagent for each leg, one after another |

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

Solo, nothing but the brief of a prototype. In a team and in a relay:

- The main agent gets the mode's instructions (`instructions.ts`) with every request, a new session's first one included,
  so a compaction or handoff doesn't lose them.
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
- A shell command that sleeps 20 seconds or longer is refused, for the main agent and its subagents: each look sends the
  whole conversation again. The refusal says how to wait for something in one call.
- In a relay, a leg gets the goal, the commit, the files and what was measured, and not the tries before it. The Reviewer
  judges each leg's commit.
- Every brief says which role it is for, that questions go to the main agent, and that the first line of the answer is the
  result.
- A mechanical change in more than three files reaches a worker in batches of one to three (`batches.ts`), each with a check
  before the next one. Files that must change together stay in one batch. Chief briefs its Simple tickets the same way.
- Checks stay close to the change. After a trivial merge conflict on a branch that was verified, only the checks of the
  touched part run again.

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
| **Solo**, **Team**, **Relay** | `configure` with `mode` |
| Press a preset | `configure` with `preset` |
| Choose a model | `configure` with `models` |
| **Save as default**, and the same choices in Settings | `configure` with `for: "default"` |
| **Reset** | `configure` with `reset` |
| **Save as preset** | `save_preset` |
| Delete a preset | `remove_preset` |

`make_prototype` and `try_prototype` have no control: a person asks the agent for a prototype. In the prototype, the picker is each person's own
view.

`read_git` has no control: it runs git commands that only read, for subagents without a shell.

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
a subagent is blocked on a question. Here the brief tells the subagent to send it. T3 Code makes and prepares the worktree
itself. Pi Roam's subagents take a folder instead, so here the agent makes the worktree with git, and the brief has the
setup steps.

## Limits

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
- In a Gemini session, Antigravity asks you before each `read_git`.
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
