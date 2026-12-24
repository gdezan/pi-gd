# Text generator

A small model for background writing in Pi Roam:

- **Session names**: a new session gets a short name written from its first message. Pi Roam's own name (the message's
  first words) shows until then. A name someone typed is never replaced.
- **Next prompt**: after each answer in a session's main conversation, a likely next message shows as grey text in the
  empty message box. Tab (or the button) uses it, Escape dismisses it, typing hides it.
- **Regenerate session name**: in the command menu and in a session's menu in the sidebar, names the session again from the whole conversation. This one does
  replace a typed name.

Other plugins can have it write too: `contract.worker.ts` has `TextWriter`, for a plugin's code on a session's worker.
[`commits`](../commits/README.md) uses it.

## Settings

Settings → Text generator: the model, a switch for each feature, and naming instructions. With no model chosen it uses
the first of `PREFERRED_MODELS` (`model-writer.ts`) a provider offers, else the session's own model.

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

- A provider with custom connection settings (an address, a header, custom models) works only while the session itself
  runs on the chosen model: Pi Roam gives plugins no way to authorize any other request to it.
- The model calls are not counted in the session's cost.
- A suggestion lives in the session's worker: it is gone once the worker stops.
- Pi Roam has no supported place for text inside the message box. `next-prompt.tsx` and `next-prompt.module.css` mark
  the composer's own text element (`[data-message]`, `[data-empty]`). If an update renames those, suggestions stop
  showing and the composer is otherwise unaffected.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "text-generator/test/*.test.ts"
```
