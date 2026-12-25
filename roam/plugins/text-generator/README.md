# Text generator

Background writing in Pi Roam:

- **Session names**: a small model writes a short name for a new session from its first message. Pi Roam's own name (the message's
  first words) shows until then. A name someone typed is never replaced.
- **Next prompt**: after each answer in a session's main conversation, a likely next message shows as grey text in the
  empty message box. Tab, Right Arrow (or the button) uses it, Escape dismisses it while the box is empty and no popup
  menu is open, and typing hides it without dismissing it.
  The session's own model predicts it: the run's last request once more, with the answer and
  [T3 Code's instruction](https://github.com/pingdotgg/t3code/blob/main/packages/provider-core/src/server/promptSuggestion.ts)
  after it, so the provider's prompt cache serves the whole conversation. Its cost counts in the session. It is kept with
  the conversation across worker restarts and non-turn entries (such as chat-mode messages to people or mode switches)
  until the next run starts. There is none when the last message was from a subagent, another session's agent or a
  plugin.
  A session on an Antigravity model is the exception: the writer predicts from the latest messages instead, and without a
  writer there is no suggestion.
- **Regenerate session name**: in the command menu and in a session's menu in the sidebar, names the session again from the whole conversation. This one does
  replace a typed name.

Other plugins can have it write too: `contract.worker.ts` has `TextWriter`, for a plugin's code on a session's worker.
[`gd-git`](../gd-git/README.md) uses it.

## Models that only hold conversations

Google's terms allow `agy` as an agent you talk to, not as a backend for background requests. So a model with the API
`antigravity-acp` never writes a name, a suggestion, a commit or a pull request (`conversation-only.ts`):

- The settings don't list it, and `configure` refuses it.
- Where it is the chosen model or the session's own, the next one in the normal order writes.
- Where no other is left, Regenerate session name and Commits say so, automatic naming logs the same, and there is no
  suggestion.

## Settings

Settings → Text generator: the model for names, a switch for each feature, and naming instructions. With no model chosen
it uses the first of `PREFERRED_MODELS` (`model-writer.ts`) a provider offers, else the session's own model.

## Why there was no suggestion

The server's log (`server.log`) gets one line for each answer of a main conversation: `suggestion shown`, or
`no suggestion:` and why, with the request's time, tokens and cost when one was made. A failed request is reported there
as `text-generator: suggesting the next prompt (session …, answer …)`.

## Agent tools

In a session's scripts, under `gdezan__text_generator__settings__`:

| Tool | What a person does instead |
| --- | --- |
| `config` | Reads Settings → Text generator |
| `configure` | Changes the model, a switch or the naming instructions |
| `regenerate_name` | Runs Regenerate session name, in its own session or another |
| `suggestion` | Reads the next prompt suggested in a session's message box |

Every session's agents may change the settings, which apply to the whole Pi. In another session, `regenerate_name` needs
the Editor role there and `suggestion` the Viewer role; `session-text.ts` checks it.

## Limits

- An agent can't put a suggestion into a person's message box or dismiss it there: the draft and the dismissal belong to
  that person's page. An agent sends a prompt with Pi Roam's own agent to agent tools.

- A provider with custom connection settings (an address, a header, custom models) writes names only while the session
  itself runs on the chosen model: Pi Roam gives plugins no way to authorize any other request to it.
- The calls that write names and other texts are not counted in the session's cost. Suggestions are.
- Pi Roam has no supported place for text inside the message box. `next-prompt.tsx` and `next-prompt.module.css` mark
  the composer's own text element (`[data-message]`, `[data-empty]`) and put the button in its field
  (`[data-composer-field]`, found beside `[data-composer-below]`). If an update renames those, suggestions stop showing
  and the composer is otherwise unaffected.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "plugins/text-generator/test/*.test.ts"
```
