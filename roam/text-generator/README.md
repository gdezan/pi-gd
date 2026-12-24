# Text generator

A small model for background writing in Pi Roam:

- **Session names**: a new session gets a short name written from its first message. Pi Roam's own name (the message's
  first words) shows until then. A name someone typed is never replaced.
- **Next prompt**: after each answer in a session's main conversation, a likely next message shows as grey text in the
  empty message box. Tab (or the button) uses it, Escape dismisses it, typing hides it.
- **Regenerate session name**: in the command menu and in a session's menu in the sidebar, names the session again from the whole conversation. This one does
  replace a typed name.

## Settings

Settings → Text generator: the model, a switch for each feature, and naming instructions. With no model chosen it uses
the first of `PREFERRED_MODELS` (`model-writer.ts`) a provider offers, else the session's own model.

## Limits

- A provider with custom connection settings (an address, a header, custom models) works only while the session itself
  runs on the chosen model: Pi Roam gives plugins no way to authorize any other request to it.
- The model calls are not counted in the session's cost.
- A suggestion lives in the session's worker: it is gone once the worker stops.
- Pi Roam has no supported place for text inside the message box. `next-prompt.tsx` and `next-prompt.module.css` mark
  the composer's own text element (`[data-message]`, `[data-empty]`). If an update renames those, suggestions stop
  showing and the composer is otherwise unaffected.

## Work on it

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test        # needs Node 26: real servers and session workers with a scripted model
```

`npm run roam:deploy` in the repo root copies the plugin into the machine's Pi plugins folder; then press Apply on the
Plugins page.
