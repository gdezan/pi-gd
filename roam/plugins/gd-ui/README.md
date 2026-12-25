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
  the same file. While a machine is offline its sessions offer to continue on another one; so does the project's name in
  the session's header.
- **Run on**: with more than one machine, the message box names the one a session runs on. Press it to choose another,
  before the first message or later. A project's + offers the same for a new session. Each folder of the project is one
  press. On a machine without one, a copy of the repository found there is one press too, which also adds it; else the
  menu brings the project there. After T3 Code's "Run on".
- **Add to another machine**: clones the project's repository to a machine that lacks it, over SSH or HTTPS, and copies
  the Git-ignored files you choose; the `.env` files are chosen for you. A folder there that has the repository already is
  used as it is. After T3 Code.
- **Following a clone**: a notice over the message box of the session that asked, or under the start screen that asked,
  a row under the project in the sidebar, the machine's row in Run on, and a card when it ends where nothing else shows
  it. Cancel, Retry and, for files that were not copied, Try again. A folder can be worked in only once it is whole. A
  clone goes on while you do other things, also over a reload and a restart of Pi. When it is done, the start screen
  chooses the folder and the session offers "Continue on …".
- **Folders**: "Folders…" in a project's ⋯ menu, "Manage folders…" in Run on and "Folders of …" in the command menu show
  the project's folders by machine: which one new sessions start in, what each has checked out, add and remove. Removing
  deletes no files.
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
- **One bar** over a session, in place of a bar and a header:
  - How many other sessions need you, which opens the next one.
  - The session's name. Its menu starts with the project and branch, which open where the session works, then has Rename,
    Share, Settings and Archive. With another view open, that view's name stands first: "Files · Buffer readings".
  - The lines changed, which open the diff; a second press closes it.
  - What other plugins add, such as Commit.
  - The number of open views, with a dot for something new. It opens the list of views: show one, close one or all, or add
    one. **Keep** holds on to a file that the next one you open would replace. Back also returns to the chat.
  - Where the bar is narrow or its text large, the counts stand one over the other, then the name loses its arrow, and
    at last an icon stands for the counts. The bar shared with Radius keeps its height, so text in it grows less.
- **Your name** is at the drawer's foot.
- **One sheet** under the bar in place of several, and **one message box**, whose text is large enough that a phone
  doesn't zoom in on it.
- **Run on** stands in the message box, and its menu has rows for a finger. A long machine name is cut short, so that the
  model stays readable. A project's + in the drawer offers the same folders and machines.
- **Clones and folders**: a clone's notice over the message box, its row under the project in the drawer and its card.
  "Folders…" in a project's ⋯ and Add to another machine open as sheets from the bottom.

In the bar shared with Radius the same parts stand beside that bar's own menu, which keeps your profile and the Inbox.

Where nothing hovers, as on a tablet or a phone on its side, a session's row shows Snooze or Wake, and Archive is in its
⋯.

## Settings screen

The **Settings screen** piece draws Pi Roam's Settings in sections. It stands in for the Settings of every place and
entry, in Coding, in a session's tab and on a phone. Off, Pi Roam's own screen is back.

- **Navigation:** the column on the left stays while you open entries. Entries stand in groups that fold: Appearance,
  Sessions, Models, Prompt, Tools, System, People and access, and More. On a phone the navigation is a page of its own.
- **Common:** in Global, what shows beside the navigation before you open an entry. It has Theme, Language and Detail
  level, the model for new sessions, the conversation's text size on this screen, and, where those plugins are on, Suggest
  the next prompt, Name new sessions and what Commit's main button does. A model provider that needs a sign-in stands on
  top, and the folded Models group has a dot. **Changed from the default** lists what differs, each with Reset. Below are the screens kept elsewhere.
- **Search:** "/" goes to the box. It finds entries, groups, the pieces and text sizes of gd-ui, your preferences and the
  screens elsewhere. Arrows move, Enter opens, Escape clears.
- **A project or session:** what is set there stands first, then what it inherits. An inherited entry is read only, with
  **Override here**, **Disable here** and **Edit in** its own place. The place in the title switches to another one.
- **An entry:** its own settings, as its plugin draws them. Its ⋯ has Open, Rename, Move and Delete, and Share stands
  below. **This place** has the place's name, what it opens with, what it inherits, Move, Archive and Delete.

Commits and Text generator each serve their rows in a registry of their own, `common-settings`, which the screen reads
by name (`settings-screen/common-settings.ts`, `../commits/common.tsx`). Neither side imports the other, so each runs
without it.

If the screen fails, it says so and offers **Use Pi Roam's settings**, which turns the piece off. After T3 Code's
settings: its "/" search, what differs from the default with Reset, and what a project inherits.

## Settings

Settings → gd-ui has, under **What Coding shows**, a switch for every piece, and for what the design leaves out of Pi Roam: the ⋯ beside New session,
Archive, the things switch, the provider's name, the folder and share icons, the tour, message times and "Start of
conversation". A piece turned off is not contributed at all, so Pi Roam draws its own. With all of them off, Pi Roam looks
as it does without the plugin, apart from citations already sent, which still show and open. There is one set for the
whole Pi, and open pages follow at once.

What the design leaves out stays in reach: Ctrl+K has New project, Restore and the things; a new session's "Work…" menu
makes a project too.

The switches stand in one folded row for each group, with how many of its switches are on, and how many differ from the
default. The page remembers in this browser which rows are open. A piece that is part of another is indented under it,
and is off limits while that one is off.

A changed switch or size has ↺ beside it. **Reset all**, which shows only when something differs, sets every switch and
size back after you confirm; the question names what goes back. Someone who may only look sees each value without a control.

`pieces.ts` lists the pieces and their defaults, `piece-words.ts` what each is called.

## Text size

Settings → gd-ui → **Text size** is one table of three sizes, each with a value for a computer and one for a phone (a
screen under 48rem); "this screen" marks the one in use. Both can be changed from either, by − and +; ↺ brings back the
design's size and shows only while it differs. A preview under them shows the screen whose value you changed last. Open
pages follow at once, and a reload starts at the chosen size. Sizes are the whole Pi's, and a wide screen such as a
tablet counts as a computer.

| Size | What it covers | Computer | Phone | Limits |
| --- | --- | --- | --- | --- |
| Interface | Sidebar or drawer, headers, menus and dialogs | 14 | 15 | 12–20 |
| Conversation | Messages and the message box | 15 | 16 | 12–20 |
| Code | Code blocks and inline code in the conversation | 14 | 14 | 10–18 |

A value is the px of that part's main text; its other text, and the height of its rows, keep their proportion to it.
Inline code is never larger than its sentence. The sizes multiply with Pi Roam's Bigger text and Smaller text. On iPhone
and iPad the message box stays at 16 px or more, as iOS zooms in on a smaller field. After T3 Code's Typography
settings, for sizes only.

`sizes.ts` has the defaults and limits, `text.module.css` which part of the page takes which size.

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
| `config` | Reads the switches and text sizes in Settings → gd-ui |
| `configure` | Turns switches on or off and sets text sizes; with the defaults, presses ↺ or Reset all |
| `snoozed` | Reads which sessions are snoozed, and until when |
| `snooze` | Snoozes a session, for some minutes or until a time |
| `wake` | Ends a snooze |

Favorite models, provider usage and citations have their own tools, listed in their docs above:

| Tools | What a person does instead |
| --- | --- |
| `gdezan__favorite_models__favorites__` `list`, `add`, `remove` | Reads and stars models in the picker |
| `gdezan__provider_usage__usage__` `limits`, `refresh` | Reads the usage card, and presses Check again |
| `gdezan__citations__sent__` `read` | Reads a sent citation |

The Settings screen draws Pi Roam's own controls in another shape. Agents reach them with:

| Tools | What a person does in Settings |
| --- | --- |
| `gdezan__gd_ui__look__configure` | Turns the Settings screen piece off and on, and sets the conversation's text size |
| `gdezan__text_generator__settings__configure`, `gdezan__commits__git__configure` | Common's rows of those plugins, and their Reset |
| `pi__sessions__defaults__configure` | Picks the model for new sessions |
| `pi__things__workspace__things`, `workspaces` | Reads the list, what is set here and above, and what is disabled here |
| `pi__things__workspace__rename`, `move`, `remove`, `archive` | An entry's ⋯, and This place |
| `pi__things__workspace__hide`, `show_things` | Disable here, Enable, and whether a place inherits |
| `pi__things__workspace__set_role`, `unset_role`, `set_private`, `invite`, `invites`, `invite_link`, `revoke_invite`, `groups` | Share, people, groups and invite links |
| Each kind's own tools, and its `make` | An entry's settings, New here and Override here |
| `pi__control__plugins__list` and the rest | What the Plugins link opens |

A project's folders and clones have their own, under `gdezan__gd_ui__folders__`:

| Tool | What a person does instead |
| --- | --- |
| `list` | Reads Folders, Run on and how each clone stands. It has the saved folders, not those only a session works in |
| `add` | Adds a folder, or picks a found copy |
| `remove` | Presses "Remove from project" in Folders |
| `find` | Sees the copies found on a machine |
| `plan` | Reads what Add to another machine would use, and what is in the folder typed |
| `ignored` | Reads the ignored files to choose from |
| `clone` | Presses "Clone to …" |
| `cancel` | Presses Cancel |
| `retry` | Presses Retry, or Try again for files that were not copied |
| `dismiss` | Presses Dismiss or "Remove from project" on an ended clone |

A session's own folder, which Run on also offers, is read with `pi__sessions__session__config`.

`config` answers `sizes` beside the switches, and `configure` takes any part of it. A default resets a switch or a size;
both tools' descriptions give the defaults:

```js
await tools.gdezan.gd_ui.look.configure({ sizes: { conversation: { phone: 18 }, code: { computer: 13 } } });
```

All of these stay whatever the switches say, as `snooze` does: a switch only changes what people see.

Every session's agents may use them. What a session needs is in Pi Roam's own tools:
`pi__things__workspace__workspaces` says which are working or failed, `pi__things__workspace__requests` what they ask, and
`pi__things__workspace__archive` archives one. The other controls are ones Pi Roam already has, with its own tools: a session's
name, model, thinking level, machine, folder and archiving (`pi__sessions__session`). The machines are
`pi__things__workspace__things` of kind `pi__environments__machine`; `configure` moves a session to one, and `make` starts
one there. The command menu lists sessions, which
`pi__things__workspace` finds too, and Pi Roam's own commands. The lines changed are `git diff --numstat` in
the session's folder.

## Limits

- Settings still lists **Favorite models** and **Provider usage** as entries of their own: Pi Roam can't remove them, so
  each says that its switch is in gd-ui.
- Theme, Language and Detail level are each person's own preferences, which Pi Roam keeps from agents, as it does
  profiles, keyboard shortcuts and sign-ins.
- **Opens with** has no agent tool: Pi Roam has none, with this screen or without.
- A search finds an entry by its name, its group and a few words for its kind, not by what is inside it. Pi Roam doesn't
  say what a plugin's settings hold.
- An invite link's sheet has no QR code, and offers no way to make the Pi reachable from another device where a link
  works only on this one: Pi Roam keeps both to its own sheet.
- Text sizes are the whole Pi's, not one person's or one device's.
- Home, the Inbox, Settings, Files, Changes, terminals and other plugins' own cards keep their sizes.
- With Quieter conversation or One message box off, that part is Pi Roam's own, on a computer about 1 px larger than
  the Conversation value.
- Provider usage shows in the sidebar's foot, so it needs the Sidebar piece.
- Snoozes are the whole Pi's, not one person's: Pi Roam keeps personal marks out of agents' reach. Snooze for yourself
  only where you are the only one in a Pi.
- Continuing on another machine moves the conversation. Changed files stay where they are until you push them.
- A project's folders are its default folder, the ones added, and those its sessions that aren't archived work in.
  Sessions of a project inside it don't count.
- The default folder is the project's session default. A person sets it with one press in Folders. An agent needs Admin
  for `pi__sessions__defaults__configure`, which it asks for with `ask_elevation`.
- Only `https` and `ssh` remotes can be cloned. For a project without one, Run on asks for a folder that is there.
- At most 200 ignored files are copied, none over 1 MB, and folders Git ignores whole, like `node_modules`, are left
  out. A copied file keeps its permissions between Linux machines; one from Windows gets mode 600.
- Run on and Folders tell copies of a repository by their Git remote. The warning that two copies changed the same file
  still counts two copies as one repository when their folders have the same name.
- A notice you close stays closed in that browser only. A person with no role at Pi gets no card when a clone ends.
- The Machine switch turns off Run on, also on a project's +, "Folders…" and its command.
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
