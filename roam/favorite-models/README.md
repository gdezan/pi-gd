# Favorite models

Pi Roam's model picker with favorites:

- An open picker lists only the favorites. Typing in its search finds every model, as before.
- Each search result has a star. Click it to add or remove a favorite. The list before a search shows no stars.
- It starts with the favorites in `starting-favorites.ts`, named by one Pi's provider ids. The first star or unstar saves
  the list, and later edits to that file no longer reach it.
- With no favorite, or none offered in the place you are in, the list shows every model.

It applies wherever Pi Roam shows its picker: a new session, a session's composer, session defaults and other plugins'
settings. There is one list in Pi, on every device, for everyone in it.

## Agent tools

In a session's scripts, under `gdezan__favorite_models__favorites__`:

| Tool | What a person does instead |
| --- | --- |
| `list` | Opens the picker, which lists the favorites |
| `add` | Stars a model |
| `remove` | Removes a star |

Every session's agents may change the list. Pi Roam's own tools cover the rest of the picker: every model
(`pi__providers__model_provider__models`), and a session's model and thinking level
(`pi__sessions__session__configure`).

## Limits

- **Change model…** in the command menu is a separate list, and still shows every model.
- Pi Roam gives a plugin no built-in picker to wrap, so this one replaces it with a copy. `model-picker.tsx`,
  `model-picker.module.css`, `model-list.ts` and `return-focus.ts` come from Pi Roam 1.11.0's `plugins/providers/`.
  Changes Pi Roam makes there later don't show until they are copied here.

## Work on it

```sh
npm install --ignore-scripts
npm run format
npm run check
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test   # needs Node 26; PI_ROAM_SHOTS=<folder>/ for the screenshots
```

`npm run roam:deploy` in the repo root copies the plugin into the machine's Pi plugins folder; then press Apply on the
Plugins page.
