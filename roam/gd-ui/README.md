# gd-ui

A calmer look for Pi Roam's Coding app on a desktop, made of pieces you turn on and off one by one.

- **Sheets on a ground**: each view of a session (the chat, Changes, Files, a terminal) is a rounded sheet on a darker
  ground. Drag the gap between two sheets to resize them.
- **Sidebar as a list**: New session, then projects as labels with their sessions under them, and you, the Inbox and
  Settings at the foot.
- **Session header**: the project and the session's name. The project opens where the session works and its branch; the
  name opens Rename, Share, Settings and Archive. Beside them, the lines changed, and what other
  plugins add to a session's header.
- **One message box**: the model, its thinking level and a ring for the context are inside the box.
- **Quieter conversation**: "Worked for 1m 36s" for a finished run, its steps unfolding under it.
- **Command menu**: Ctrl+K opens a compact panel with the sessions you last worked in, then the commands in groups.
  Typing searches sessions, projects and commands together.

A phone keeps Pi Roam's own layout.

## Settings

Settings → gd-ui has a switch for every piece, and for what the design leaves out of Pi Roam: the ⋯ beside New session,
Archive, the things switch, the provider's name, the folder and share icons, the tour, message times and "Start of
conversation". A piece turned off is not contributed at all, so Pi Roam draws its own. With all of them off, Pi Roam looks
as it does without the plugin. There is one set for the whole Pi, and open pages follow at once.

What the design leaves out stays in reach: Ctrl+K has New project, Restore and the things; a new session's "Work…" menu
makes a project too.

`pieces.ts` lists the pieces and their defaults, `piece-words.ts` what each is called.

## Motion

A view you open with the pointer slides in from the side it opens on (220 ms), and a run's steps unfold (200 ms), which a
second press reverses midway. With reduced motion both only fade. Nothing moves when you use a key, open the command menu, close a view or switch
sessions: people do those too often. The Motion switch turns all of it off.

## Agent tools

In a session's scripts, under `gdezan__gd_ui__look__`:

| Tool | What a person does instead |
| --- | --- |
| `config` | Reads the switches in Settings → gd-ui |
| `configure` | Turns switches on or off |

Every session's agents may change them. The other controls are ones Pi Roam already has, with its own tools: a session's
name, model, thinking level, folder and archiving (`pi__sessions__session`). The command menu lists sessions, which
`pi__things__workspace` finds too, and Pi Roam's own commands. The lines changed are `git diff --numstat` in
the session's folder.

## Limits

- Pi Roam names no API for most of its look, so the style sheets find its elements by their `data-…` attributes. After a
  Pi Roam update that renames one, that part falls back to Pi Roam's own look. The rest is replaced through Pi Roam's
  documented extension points.
- Steps in place take the press on a run's line before Pi Roam does, and draw its own steps view there. It needs the
  message box, so someone who may only read a session gets the steps in their own view.
- The lines changed are read when a session opens and when its agent starts or stops working. An edit made outside Pi
  Roam shows at the next of those.
- `menu-groups.ts` names Pi Roam's commands to put them in groups. One it doesn't know, such as another plugin's, is
  under More.
- The context ring needs a browser with typed `attr()` (Chrome 133 or newer); others show Pi Roam's own small bar.
- A profile is its person's own, so an agent has no way into the settings behind your name.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "gd-ui/test/*.test.ts"
```
