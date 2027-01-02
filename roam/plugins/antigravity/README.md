# Antigravity

Gemini in Pi Roam through Google's own [Antigravity CLI](https://antigravity.google/docs/getting-started) (`agy`), with
your Google sign-in and your Google plan's quota.

- **Add it**: Add a model provider → Antigravity. Its form has one notice to accept: what it uses, that Google may
  suspend an account from Antigravity, and which data settings apply. Then pick a Gemini model as any other.
- **It works by itself**: agy keeps its own loop, tools and session. Pi shows what it says and does, in order: commands
  with their output, edits as diffs, reads, searches, its own subagents, and the Pi tools it uses. A step reads as Pi's
  own does ("Ran npm test"); the line of a folded run says Antigravity.
- **It asks you**: before a command, an edit, or a tool of an MCP server of its own, a card above the message box shows
  the whole command or the change. The same question is in the Inbox. A refusal ends its turn.
- **It has Pi's tools**: history, documents, subagents and the rest. Those that only read, or write only in Pi itself (a
  document, a board, a widget, a subagent's task), need no question. Every other one asks with the same card, also one
  that is new: terminals, commits, port forwards, settings, sharing, plugins. Pi's own `read`, `write`, `edit` and
  `bash` are left out: agy has its own.
- **Switching models**: another model sees which commands ran and which files changed. Gemini gets one line saying which
  entries it has not seen, and reads them when it needs them.
- **Starting afresh**: **Start a fresh Antigravity session** in the command menu, for when agy is stuck. Nothing already
  sent is sent again.

## How it is made

Each of agy's actions ends Pi's reply block with a record of it, because Pi stores a reply only when it ends and an entry
written meanwhile would stand above the text it follows. The record only writes down what agy does by itself: agy never
waits for it and never gets anything from it.

| Rule | How it is kept |
| --- | --- |
| One prompt for each message | What a message was sent as is stored before it goes. After a restart in the middle of a turn, the turn ends with that reason, unless a steering message waits that was never sent: Gemini goes on with that one alone. A queued follow-up stays queued. If Pi stops between storing and sending, the message stays in the conversation and Gemini does not get it. |
| agy asks before it acts | A folder of the plugin's own holds two hooks that answer `force_ask`, named anew for each turn. Right before each message the file and what the hooks answer are checked, else nothing is sent. An action that ended and did not ask ends the turn. |
| agy serves conversations only | A request without a ticket from its conversation is refused: names, suggestions, summaries, cache refreshes. |
| Nothing of agy's setup is touched | No login is read, no file of agy's is changed, and no flag that skips approvals is passed. |

## Machines

Pi reads the model list from `agy` on Pi's computer. A turn runs `agy` in the session's folder on the selected
machine. Install it and sign in there too. Pi uses that machine's instructions, files, logs and quota. If you move
to a different machine or folder, Pi starts a new Antigravity session. It does not copy the previous sign-in or
resume a session from another machine, even if the folders have the same path.

An SSH machine needs Node.js on the path that Pi's machine service sees. A small Node process listens only on that
machine's loopback address for the duration of the turn. It sends Pi tool requests over the existing connection.
No SSH port forwarding is needed. Pi checks both approval hooks on that machine before each prompt, including a
steering message. On Windows, one uses `cmd.exe` and the other uses Node.js. On POSIX, both use `sh`.

## Settings

Settings → Antigravity: whether commands and edits ask (Ask me; Allow edits, ask for commands; Allow everything), whether
Claude models from Antigravity show too, and the models. An edit outside the session's folder, or
of `.agents`, `.gemini` or `.git`, always asks, unless everything is allowed. A change too large to show whole can only be
refused. Another plugin can refuse an action first (`ActionHolds` of `questions`), as Chief does while a ticket's design waits.

## Agent tools

In a session's scripts, under `gdezan__antigravity__models__`:

| Tool | What a person does instead |
| --- | --- |
| `status` | Reads Settings → Antigravity: whether it is ready, its models, when they were read, why Google stopped it |
| `refresh` | Presses Refresh models |
| `config` | Reads the settings |
| `configure` | Changes them. An agent needs Admin, which a person gives, so that Gemini can't allow itself anything |
| `session` | Nothing: the conversation's session in agy, its folder, the last entry it was sent, whether a turn runs |
| `start_fresh` | Runs Start a fresh Antigravity session |

Pi Roam's own tools cover the rest: a session's model and thinking level (`pi__sessions__session`), and what waits for an
answer (`pi__things__workspace__requests`).

## From T3 Code

| Here | T3 Code (`apps/server/src/`) |
| --- | --- |
| Setup of a session, steering with a second prompt, the model set again after a resume | `provider/acp/AntigravityAcpSupport.ts`, `orchestration-v2/Adapters/AntigravityAdapter.ts` |
| The silence after which a turn ends | `orchestration-v2/Adapters/AntigravityAdapter.ts` (`promptInactivityTimeout`) |
| Commands in quoted text kept from running | `orchestration-v2/ContextHandoffDelivery.ts` |
| How much of a command's output another model gets | `packages/provider-core/src/server/handoffBudget.ts` |

Different, and why:

- T3 Code copies up to 16,000 tokens of the conversation into the next prompt after a switch. Here agy gets a pointer and
  reads what it needs through Pi's history tools, so no chat is resent that the question does not need.
- T3 Code keeps agy running for 30 minutes. Here it runs for one turn, so a command left in the background ends with it.
- T3 Code installs agy and signs it in. Here both are yours to do in a terminal.

The ACP framing, the MCP server and the way Pi's tools are called follow
[David Gasquez's Antigravity plugin](https://github.com/davidgasquez/dotfiles/tree/main/modules/agents/pi-roam/plugins/antigravity),
MIT License, Copyright (c) 2016 David Gasquez.

## Limits

- That agy asks first depends on its hooks, and agy goes ahead when a hook fails. Pi proves both hooks before each
  message. Should both fail after that, in the middle of a turn, one action can run without a question. Pi sees it when
  it ends, and stops the turn; what the action did stays done.
- Your own and the project's hooks run too. They can deny an action, or change it before you are asked, and you see the
  changed one. Whatever they answer, agy 1.6.4 still asks. A hook is a program that agy starts by itself, so a project
  with hooks runs them without a question.
- Use a Pi with one person. The session needs Work access to its machine. If Pi cannot open the environment,
  it sends no prompt and does not switch to Pi's computer.
- A message sent while it works reaches it after its current action.
- A question to a person stands between two actions, so Pi's transcript shows the actions before and after it as two
  lines of work.
- `ask_user_question` and other tools that only a model may call are not among the Pi tools it gets. It asks with its own
  question tool, which shows in the same card. In the thread of a Chief ticket, that question goes to Chief instead.
- A subagent on Gemini answers in plain text: a reply `schema` is refused. One whose `tools` leave out `antigravity` can
  only look, and shows its actions as lines of its thinking.
- `/compact` says that there is nothing to compact: agy compacts its own sessions.
- Only a person can add it and accept its notice, sign agy in, answer its questions, and use it again after Google
  stopped it. An agent's `status` says when that is needed.
- A session or subagent that Gemini starts on another model works under Pi's rules for that model, which don't ask
  before a command.
- Pi's list of tools for a subagent names `antigravity`, the record of agy's work. Other models are not offered it.
- Which of Pi's tools need no question is a list in `pi-tools.ts`. A test fails when Pi gets a tool that is not sorted yet.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". The tests run `test/fake-agy/fake-agy.mjs`
in place of agy. Five chats with the real one, 14 small prompts on Gemini Helium low:

```sh
ANTIGRAVITY_REAL=dark PI_ROAM_SHOTS=<folder>/ PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> \
  npm test -- plugins/antigravity/test/real.test.ts
```
