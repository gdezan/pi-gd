# gd-ui

A calmer look for Pi Roam's Coding app, on a computer and on a phone, made of pieces you turn on and off one by one.

- **Sheets on a ground**: each view of a session (the chat, Changes, Files, a terminal) is a rounded sheet on a darker
  ground. Drag the gap between two sheets to resize them.
- **Sidebar as a list**: New session, then projects as labels with their sessions under them, and you, the Inbox and
  Settings at the foot.
- **Sessions by activity**: in each project, what needs you comes first, then what is working, unread and recent. Sessions
  untouched for a day fold into "2 quiet". A sign says how a session stands; below its name are its machine, how many
  subagents work, its question or failure, and when it last did something. "2 need you" at the top opens those one after another. A press on a project's
  name folds it; its + starts a session there.
- **Pinned**: the sessions you pin, from every project, in the same rows with their project's name. They never go quiet;
  only a snooze folds one away. Pin and Unpin are in a row's ⋯ menu.
- **Snooze and archive**: buttons on a session's row, each with Undo for six seconds. A snoozed session comes back at its
  time, or sooner if it asks something or fails; a run that finishes doesn't bring it back. Right click has the rest,
  and Share says who may see it, in place of the lock.
- **One project on several machines**: a branch shows where it isn't the main one, a triangle says that two copies changed
  the same file, and the project's + asks which machine a new session starts on. While a machine is offline its sessions
  offer to continue on another one; so does the project's name in the session's header.
- **Session header**: the project and the session's name. The project opens where the session works and its branch; the
  name opens Rename, Share, Settings and Archive. Beside them, the lines changed, and what other
  plugins add to a session's header.
- **One message box**: the model, its thinking level and a ring for the context are inside the box.
- **Quieter conversation**: "Worked for 1m 36s" for a finished run, its steps unfolding under it.
- **Command menu**: Ctrl+K opens a compact panel with the sessions you last worked in, then the commands in groups.
  Typing searches sessions, projects and commands together.
- **[Favorite models](docs/favorite-models.md)**: the model picker lists your starred models until you search.
- **[Provider usage](docs/provider-usage.md)**: how much you have used of your providers' limits, beside Inbox.
- **[Comments on answers](docs/citations.md)**: select text in an agent's answer to quote it in your reply.

## On a phone

- **Drawer**: the same list. A row's ⋯ holds everything for that session: Snooze or Wake first, then Pi Roam's own
  items, with an Archive you can undo. Undo shows in the drawer, or under the bar once it is closed.
- **Bar**: how many other sessions need you, which opens the next one, and the session's name, which opens Rename, Share,
  Settings and Archive. You are at the drawer's foot.
- **Session header**: the project, the lines changed, what other plugins add, and +. With more views open it has their
  tabs, and the lines changed stand for the Changes tab. A second press closes it.
- **One sheet** under the bar in place of several, and **one message box**, whose text is large enough that a phone
  doesn't zoom in on it.

In the bar shared with Radius, that bar's own menu keeps your profile and the Inbox, and the session's name is in its
header.

Where nothing hovers, as on a tablet or a phone on its side, a session's row shows Snooze or Wake, and Archive is in its
⋯.

## Settings

Settings → gd-ui has a switch for every piece, and for what the design leaves out of Pi Roam: the ⋯ beside New session,
Archive, the things switch, the provider's name, the folder and share icons, the tour, message times and "Start of
conversation". A piece turned off is not contributed at all, so Pi Roam draws its own. With all of them off, Pi Roam looks
as it does without the plugin, apart from citations already sent, which still show and open. There is one set for the
whole Pi, and open pages follow at once.

What the design leaves out stays in reach: Ctrl+K has New project, Restore and the things; a new session's "Work…" menu
makes a project too.

`pieces.ts` lists the pieces and their defaults, `piece-words.ts` what each is called.

## Motion

Rows of the session list slide to wherever a change takes them (200 ms), and new ones fade in once there is room. A view
you open with the pointer slides in from the side it opens on (220 ms), and a run's steps unfold (200 ms), which a
second press reverses midway. The Undo bar rises (180 ms) and leaves the way it came (140 ms). With reduced motion only
the fades stay. Nothing moves when you use a key, open the command menu, close a view or point at a row: people do those
too often. The Motion switch turns all of it off.

## Agent tools

In a session's scripts, under `gdezan__gd_ui__look__`:

| Tool | What a person does instead |
| --- | --- |
| `config` | Reads the switches in Settings → gd-ui |
| `configure` | Turns switches on or off |
| `snoozed` | Reads which sessions are snoozed, and until when |
| `snooze` | Snoozes a session, for some minutes or until a time |
| `wake` | Ends a snooze |

Favorite models, provider usage and citations have their own tools, listed in their docs above:

| Tools | What a person does instead |
| --- | --- |
| `gdezan__favorite_models__favorites__` `list`, `add`, `remove` | Reads and stars models in the picker |
| `gdezan__provider_usage__usage__` `limits`, `refresh` | Reads the usage card, and presses Check again |
| `gdezan__citations__sent__` `read` | Reads a sent citation |

All of these stay whatever the switches say, as `snooze` does: a switch only changes what people see.

Every session's agents may use them. What a session needs is in Pi Roam's own tools:
`pi__things__workspace__workspaces` says which are working or failed, `pi__things__workspace__requests` what they ask, and
`pi__things__workspace__archive` archives one. The other controls are ones Pi Roam already has, with its own tools: a session's
name, model, thinking level, machine, folder and archiving (`pi__sessions__session`). The command menu lists sessions, which
`pi__things__workspace` finds too, and Pi Roam's own commands. The lines changed are `git diff --numstat` in
the session's folder.

## Limits

- Settings still lists **Favorite models** and **Provider usage** as rows of their own: Pi Roam can't remove them, so
  each says that its switch is in gd-ui.
- Provider usage shows in the sidebar's foot, so it needs the Sidebar piece.
- Snoozes are the whole Pi's, not one person's: Pi Roam keeps personal marks out of agents' reach. Snooze for yourself
  only where you are the only one in a Pi.
- Continuing on another machine moves the conversation. Changed files stay where they are until you push them.
- Two copies count as one repository when their folders have the same name.
- A new session with a machine picked from + is made at once, empty. Pi Roam's start screen takes no machine from a link.
- A failure says what Pi Roam keeps of it, which is a short reason. After a day it is quiet, with the others.
- With all things shown in the sidebar, Pi Roam draws its own list. Archive is always its own.
- A pin is a person's own mark, which Pi Roam keeps from agents, so they have no tool for it.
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

## Look

[`docs/look.md`](docs/look.md) says how UI in any of our plugins looks: the surfaces, the shared `--gd-` colors, the parts,
and affectUI as the reference for new shapes.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "plugins/gd-ui/**/*.test.ts"
```
