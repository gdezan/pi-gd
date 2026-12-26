# Favorite models

Pi Roam's model picker with favorites, a piece of [gd-ui](../README.md). Its switch is **Favorite models** in Settings →
gd-ui. Turn it off to list all models without stars. This switch does not affect the [Persistent reasoning](../../persistent/README.md)
option in the composer's Thinking menu.

- An open picker lists only the favorites. Typing in its search finds every model, as before.
- Each search result has a star. Click it to add or remove a favorite. The list before a search shows no stars.
- It starts with the favorites in `favorite-models/starting-favorites.ts`, named by one Pi's provider ids. The first star
  or unstar saves the list, and later edits to that file no longer reach it.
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

They stay while the switch is off. Every session's agents may change the list. Pi Roam's own tools cover the rest of
the picker: every model (`pi__providers__model_provider__models`), and a session's model and thinking level
(`pi__sessions__session__configure`).

## Limits

- **Change model…** in the command menu is a separate list, and still shows every model.
- Pi Roam gives a plugin no built-in picker to wrap, so this one replaces it with a copy. In `favorite-models/`,
  `model-picker.tsx`, `model-picker.module.css`, `model-list.ts` and `return-focus.ts` come from Pi Roam 1.11.0's
  `plugins/providers/`. Changes Pi Roam makes there later don't show until they are copied here.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run these tests alone, in
`roam/`:

```sh
npm test -- "plugins/gd-ui/favorite-models/test/*.test.ts"
```
