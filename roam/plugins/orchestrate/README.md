# Orchestrate

An orchestration mode for a session: its agent briefs subagents and judges their work instead of doing it itself.

- The icon beside the model in the message box opens its menu, as does **Orchestrate** in the command menu. The switch in
  the menu turns the mode on and off. The icon is lit while it is on.
- The menu also has each role's model and, while the mode is on, the subagents at work.
- On the start screen, what you set in the menu is for the session you start next, in whatever window you start it.
- A model you choose there is for this session. **Save as default** keeps it for every session, **Reset** goes back.
- Settings → Orchestrate has the defaults. They start with the models in `starting-roles.ts`, named by one Pi's provider
  ids: on another Pi, choose them there.

## What it changes for the agent

Off, nothing. On, for the session's main agent alone:

- It gets the instructions in `instructions.ts` with every request, a new session's first one included, so a compaction or
  handoff doesn't lose them. They are gdezan's `orchestrate` skill, written for Pi Roam's subagents. Change both when you
  change one.
- A subagent's name begins with its role: `specialist-`, `designer-`, `worker-` or `reviewer-`. Another name is refused.
  The role's model is used, whatever model the call names.
- Every brief says which role it is for, that questions go to the main agent, and that the first line of the answer is the
  result.
- Subagents that edit code in parallel each get a git worktree and branch. The agent merges what it accepts, squashes the
  run into one local commit and removes the worktrees. Work that builds on uncommitted changes stays in the shared folder.
- Its own `write` and `edit` calls are refused. For something you ask it to do personally, it has the shell.

## Agent tools

In a session's scripts, under `gdezan__orchestrate__mode__`:

| Tool | What a person does instead |
| --- | --- |
| `status` | Reads the menu: on or off, the roles' models, the defaults |
| `configure` | Turns it on or off, chooses models for the session or as defaults, or resets them |

The menu's list of subagents is Pi Roam's own, with its tools (`pi__subagents__tools__list`).

## From T3 Code

T3 Code has no such mode. It gives agents delegation tools, and these parts follow it:

| Here | T3 Code (`apps/server/src/`) |
| --- | --- |
| "Act as the worker sub-agent for this task." before a brief, unless it starts with a command | `mcp/delegatedTaskModes.ts` (`taskPrompt`) |
| A subagent's question goes to the agent that started it, which answers or asks you | `orchestration-v2/DelegatedTaskQuestionReactor.ts` |
| A worktree from the parent's commit for each subagent that needs its own checkout | `mcp/OrchestratorMcpService.ts` (`isolation: "worktree"`) |
| No secrets in a brief; no polling | `mcp/toolkits/orchestrator/tools.ts` |

Different, and why: the four roles, their models and the refusals are the skill's rules. T3 Code wakes the agent itself when
a subagent is blocked on a question. Here the brief tells the subagent to send it. T3 Code makes and prepares the worktree
itself. Pi Roam's subagents take a folder instead, so here the agent makes the worktree with git, and the brief has the
setup steps.

## Limits

- What a session chose is kept with the session, on its worker, and not in a thing: a thing in each session would show among
  that session's things. The tools read and change it all the same.
- What you choose on the start screen waits in the Orchestrate thing until your next session's first message takes it. It
  has no tool: an agent switches the session it is in, with `configure`.
- The refusals of `write` and `edit` don't cover the shell, so the rule is a strong reminder and not a lock.
- A subagent already started keeps its model.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/orchestrate/test/*.test.ts"
```
