# gd-ui

A calmer look for Pi Roam's Coding app, on a computer and on a phone, made of pieces you turn on and off one by one.
[Provider usage](../provider-usage/README.md), a plugin of its own, puts its button in gd-ui's sidebar.

- **Sheets on a ground**: each view of a session (the chat, Changes, Files, a terminal) is a rounded sheet on a darker
  ground. Drag the gap between two sheets to resize them.
- **Sidebar as a list**: 304 px on desktop until you resize it. New session comes first. Each project heads its list of sessions.
  Your account, Inbox and Settings stay at the foot.
- **Project icons**: open ⋯ beside a project and choose **Project icon…**. Pick a built-in icon, **From project…**
  or **Choose image…**. Check the preview and press **Save icon**. Select **Use folder** and save to clear the choice.
  Cancel or Close discards the preview.
  - **From project…** searches the project's own folder on its machine, not the current session's worktree. Search by
    file name or relative path. Select a row or use the arrow keys and Enter. **Back to icons** keeps the previous
    choice. If the machine is offline, reconnect it and press **Retry**.
  - The project keeps a copy of the chosen file, including its relative path and any embedded metadata. Everyone who
    can see the icon can read that copy, even offline. To refresh it after a file change, choose and save it again.
    Use a PNG, JPEG, WebP, GIF, ICO or self-contained static SVG up to 256 KiB. PNG, JPEG, WebP and GIF
    images can have up to 16 million pixels. Symbolic links are not followed.
  - **Choose image…** uploads from this device instead. The project keeps only a square thumbnail from the center
    of the PNG, JPEG or WebP image.
- **Sessions by activity**: in each project, what needs you comes first, then what is working, unread and recent. Sessions
  untouched for a day fold into "2 quiet". A sign and time tell you how a session stands. Its question, failure or number
  of working subagents appears below its name. "2 need you" at the top opens those one after another. A press on a
  project's name folds it; its + starts a session there.
- **Unread Chief updates**: a green dot on the project icon and Chief shortcut, with the first line of the message
  under the project name until you see the answer in Chief. On a phone, press the preview above the chat to open Chief.
  Chief and its threads can use `gdezan__chief__board__status` for Chief's session; other agents don't have that tool.
  Agents can use `pi__agent_to_agent__messages__answer` for the answer.
- **Pinned**: the sessions you pin, from every project, in the same rows with their project's name. They never go quiet;
  only a snooze folds one away. Pin and Unpin are in a row's ⋯ menu.
- **Snooze and archive**: buttons on a session's row, each with Undo for six seconds. A snoozed session comes back at its
  time, or sooner if it asks something or fails; a run that finishes doesn't bring it back. Right click has the rest,
  and Share says who may see it, in place of the lock.
- **Machine badges**: beside a session or thread name is the machine where it runs. A project's badge includes the machines
  of its folders and sessions. Matching initials get a number. Press the badge to read the full names, including any
  behind a + count. This does not change where a session runs. On a phone only sessions have one, and only in a project
  whose sessions run on more than one machine.
- **One project on several machines**: a branch shows where it isn't the main one, a triangle says that two copies changed
  the same file. While a machine is offline its sessions offer to continue on another one; so does the project's name in
  the session's header.
- **The session's card**: the button at the end of a session's header names the machine. `+` and `−` count only
  uncommitted lines. With Git, `↑` counts unpushed commits and `↓` counts incoming commits as of the last fetch.
  Zero counts stay hidden. An offline machine or a warning takes the place of the counts. Joined
  to it stands the next step, Commit…, Push or Open PR…, still one press. The button opens a card with one line per
  section: where the session works, the files changed, and what other plugins add, such as Commits' branch. A line
  unfolds in place, one at a time, and has at most one button. On a phone the card is a sheet from the bottom.
- **Where it works**: the card's first line. It unfolds to the project's other folders and machines, each "Continue on …"
  in one press. On a machine without the project, a copy of the repository found there is one press too, which also
  adds it; else the row brings the project there. After T3 Code's "Run on".
- **New sessions start where you are**: New session and a project's + never ask for a machine. The start screen takes
  the machine of the open session, else of the project's last session, else the project's default folder. With more than
  one machine, its line ends "on artemis": press the name to choose another. A machine that is offline or has no folder
  of the project is passed over. In the folder the open session works in, the new one works too. A message sent before
  the machine is known waits for it.
- **Add to another machine**: clones the project's repository to a machine that lacks it, over SSH or HTTPS, and copies
  the Git-ignored files you choose; the `.env` files are chosen for you. A folder there that has the repository already is
  used as it is. After T3 Code.
- **Following a clone**: a notice over the message box of the session that asked, or under the start screen that asked,
  a row under the project in the sidebar, the machine's row in the session's card, and a card when it ends where nothing else shows
  it. Cancel, Retry and, for files that were not copied, Try again. A folder can be worked in only once it is whole. A
  clone goes on while you do other things, also over a reload and a restart of Pi. When it is done, the start screen
  chooses the folder and the session offers "Continue on …".
- **Folders**: "Folders…" in a project's ⋯ menu, "Manage folders…" among the machines and "Folders of …" in the command menu show
  the project's folders by machine: which one new sessions start in, what each has checked out, add and remove. Removing
  deletes no files.
- **Session header**: the project and the session's name. The project opens where the session works and its branch; the
  name opens Rename, Share, Settings and Archive. At the header's end, the card's button, and what other plugins add to
  a session's header.
- **One message box**: on desktop, the draft, Attach, model, thinking level, context ring and Send share a frame.
  On the start screen the location sits below it. A chevron marks the picker when there is room.
  While Pi works, the empty draft says “Steer the agent…” and Stop shows its shortcut. Type to bring back Send.
- **Quieter conversation**: A finished run shows its step and failure totals and duration, with its steps unfolding under it.
- **Pictures in a step**: scroll sideways through one result in order. Press any picture to inspect it full screen.
  Previous and Next stay in this result. Close, Escape or Back returns to the strip. Single pictures work as before.
- **Command menu**: Ctrl+K opens a compact panel with the sessions you last worked in, then the commands in groups.
  Typing searches sessions, projects and commands together. Close or Escape returns to the page.
- **[Favorite models](docs/favorite-models.md)**: the model picker lists your starred models until you search.
  When choosing a subagent model, agents follow your explicit choice and keep defaults when no choice is needed.
  For an open choice or a model family, they prefer an available favorite from `gdezan__favorite_models__favorites__list`.
- **[Comments on answers](docs/citations.md)**: select text in an agent's answer to quote it in your reply.

## A line in the card, for other plugins

`contract.web.ts` has the registry `CardSections`. An entry is an id, a group (`"work"`, or `"runs"` for what runs for the
session) and a component. The component gets `{ session, Section }` and draws one `<Section>` with `icon`, `lead`,
`facts`, `action`, `attention` and `children`, or nothing while it has nothing to say. gd-ui draws every row. The
component stays mounted while the card is closed, so that its `attention` reaches the button. Commits' branch line is
`../gd-git/branch-section.tsx`: it declares the registry by its name, so that it needs no gd-ui to build.

## A project's lead, for another plugin

`contract.web.ts` has the registry `ProjectLeadHooks`. Its entry has `useLead(project)`, a React hook that describes the
page that leads the project (`ProjectLead`), or answers `undefined` where there is none. The first plugin's entry wins.
gd-ui asks it once for each project and for the page's life. Return the same object until something in it changes.

- **Heading**: the project's name opens the page, also in a new tab. The project icon stands before it. How
  the lead stands has no words here: `label` says it to a screen reader. A new session, the fold and ⋯ show at the line's
  end under the pointer or the keyboard's focus. On a touch screen the fold and a new session always show.
- **Unread answer**: pass `unread` with the session and the answer time from the session summary. The heading and
  phone chat quote only that final answer, not a tool step. If there is no matching line to show, only the dot appears.
- **Header**: over a session of the project, the project's name opens the page and `waiting` is counted beside it. Where
  the session works stays in the session's card.
- **Phone's list**: the same link opens the page. `Outline`, when supplied, groups the lead's work under it. Use
  the `threads` map in display order. Pass each branch a boolean that says if it waits. Use `Machine` for a ticket’s
  badge. Give other rows `data-gd-slides` to move with the list and `data-gd-waits` when they need the person.
  The heading's + has `noteTitle`, which calls
  `openNote`. Folded, the heading counts `waiting` and shows whether something is `working`. The list's "2 need you"
  counts `waiting` too. A press opens the next waiting row, including the project link when the lead itself `asks`.
- **Phone's bar**: behind ⋯, "Quick note to" the lead has the count and calls `openNote`. Over one of the lead's
  `threads`, a way back to the page stands before the name instead.
- **The page's own bar**: for a finger, put the page's controls in the component that the registry `LeadHeads` holds. It
  draws `name` over the project's name, with your controls at the end: on a phone in the window's bar, else over the page.
- **Sessions**: `hidden` ones have no row and count nowhere. `threads` branch from the heading, one line each, before
  documents and ordinary sessions. Hover for the activity you give. They stay out of the ordinary counts.
  Pi Roam's own lists, such as its search of messages, know neither.
- While the answer is `null`, the lead isn't known yet, and none of the project's sessions show.

`contract.web.ts` also has the registry `ProjectQuickLinks` for compact project-level quick links (such as Tickets)
shown in a project's sidebar header and phone project menu. Each entry's `useLink(project)` returns a `ProjectQuickLink`
(`id`, `target`, `icon`, `title`, optional `count` and `selected`) or `undefined`.

## On a phone

- **Sessions, a page of its own**: the same list, over the whole screen. The chat moves beside it: swipe right in a chat,
  or press the bar's menu button, and the list comes in as the chat leaves; choose a session, or swipe left beside the
  sessions' rows, and it goes back. Its head is one line: how many sessions and tickets need you, which shows the next
  one, Search and a gear. The gear holds New session, Inbox, Usage, Settings, your name and Home.
- **A session's row** has its question under its name, or else the first line of the newest text its agent wrote. Only
  people who may read the session get it. Agents read a session's answers with `pi__agent_to_agent__messages__answer`.
  At its end stands **Question**, **Stopped**, a sign while it works or is unread, or the time.
- **A project's tile** has a color made from the project's name, and its first two letters until you choose an icon.
- **A project's heading** stays at the top while its sessions scroll by. Press the arrow to fold it. The name
  opens Chief, or folds the project if there is no lead. **+** starts a session. With a Chief it first asks: a new session, or a word to Chief. Folded, the
  line says how many sessions and tickets need you, whether something works, and whether something is unread.
- **Running threads** branch from the heading, above [Chief’s tickets](../chief/README.md) and ordinary sessions.
- **Where it opens**: Coding without a session shows the list, and a link to a session shows that session.
- **Back** in a chat opens the list over that chat, also when you opened it from a link, and never returns to an earlier
  chat. Back from a new session, or from a screen you opened from the list, returns to the list. Back over a menu or a
  dialog of the list closes only that. Back on the list leaves Coding. Where nothing comes before Coding, as in the
  installed app, it shows the start screen first, and the next Back leaves: a page can't close its own app.
- **Swipe a session** to the right to archive it, or to the left to snooze it until tomorrow at 9, or to wake it. Both
  ways out can be undone.
- **A long press** on a row holds everything for that session: Snooze or Wake first, then Pi Roam's own items, with an
  Archive you can undo. On a project's heading it opens the project's menu. No ⋯ is drawn, but a keyboard's focus shows it. Undo shows at the list's foot, or under the bar once a chat is shown.
- **One bar** over a session, in place of a bar and a header:
  - A back arrow to the list, and how many other sessions need you, which opens the next one.
  - The session's name, with its project below it. The menu of both starts with the rest of the project: Chief, its threads and sessions but the quiet ones,
    and a new session there. Then come the project and branch, which open where the session works, Rename, Share,
    Settings and Archive. Over Chief's page, the menu has the first part alone. With another view open, that view's name stands over the session's.
  - ⋯, named More, holds everything else in one list. Its blue dot says that a view is new, and stays until you open that
    view. A Commit, Push or pull request that runs shows beside it.
    - **Views**: show one, close one or all. A new one is marked **New**, by its name. **Keep** holds on to a file that the
      next one you open would replace. Back also returns to the chat.
    - **Add a view**: Files, Terminals, Changes, what other plugins add, and **New…**. A plugin's shortcut to a view shows on
      its row here until you open it, then among the open views.
    - **Session**: a quick note to Chief with how many things there wait, but not over Chief's threads, which have a way back
      to it. **Machine and work** opens the card, which shows the lines changed, opens and closes the diff, and has the next
      step on the branch's line: Commit…, Push or Open PR…. Other plugins' header actions come last.
  - The bar shared with Radius keeps its height, so text in it grows less.
- **One sheet** under the bar in place of several, and **one message box**, whose text is large enough that a phone
  doesn't zoom in on it. The model, the thinking level and the cost stand in a line under the box.
- **The card** has rows for a finger, and scrolls where it is taller than the screen.
- **Clones and folders**: a clone's notice over the message box, its row under the project in the list and its card.
  "Folders…" in a project's ⋯ and Add to another machine open as sheets from the bottom.

In the bar shared with Radius the same parts stand beside that bar's own menu, which keeps your profile and the Inbox.

### Unfolded, and on a tablet

- **From 600 px wide**, the projects stand as cards in two columns. Each goes to the shorter column when the list opens,
  and stays there while you fold it or work in it. Pinned sessions go across both. One project keeps one column.
- **From 48rem wide, under a finger**, the sidebar is the same list in one column beside the chat, 320 px wide until you
  drag its edge. **Collapse** is behind the gear. The row of the open session, or of Chief's page, is marked.
- What decides is the screen's main pointer, not its size: with a mouse, a window as wide has the computer's sidebar.
- Folding and unfolding keep the open session, your place in the list, the folds, and the words in the message box and in
  a ticket. From side by side to a narrower screen, the chat shows and the list is one press away.

With the "Sidebar" or "Activity" piece off, a wide touch screen has the computer's sidebar.

## Settings screen

The **Settings screen** piece draws Pi Roam's Settings in sections. It stands in for the Settings of every place and
entry, in Coding, in a session's tab and on a phone. Off, Pi Roam's own screen is back.

- **Navigation:** the column on the left stays while you open entries. Entries stand in groups that fold: Appearance,
  Sessions, Models, Prompt, Tools, System, People and access, and More. On a phone the navigation is a page of its own.
- **Common:** in Global, what shows beside the navigation before you open an entry. It has Theme, Language and Detail
  level, the model for new sessions, the conversation's text size on this screen, and, where those plugins are on, Suggest
  the next prompt, Name new sessions and what Commit's main button does. A model provider that needs a sign-in stands on
  top, and the folded Models group has a dot. **Changed from the default** lists what differs, each with Reset.
  **Related settings** links to screens that open separately.
- **Search:** "/" goes to the box. It finds entries, groups, the pieces and text sizes of gd-ui, your preferences and the
  screens elsewhere. Arrows move, Enter opens, Escape clears.
- **A project or session:** what is set there stands first, then what it inherits. An inherited entry is read only, with
  **Override here**, **Disable here** and **Edit in** its own place. The place in the title switches to another one.
- **An entry:** its own settings, as its plugin draws them. Its ⋯ has Open, Rename, Move and Delete, and Share stands
  below. **This place** has the place's name, what it opens with, what it inherits, Move, Archive and Delete.

Commits and Text generator each serve their rows in a registry of their own, `common-settings`, which the screen reads
by name (`settings-screen/common-settings.ts`, `../gd-git/common.tsx`). Neither side imports the other, so each runs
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
screen under 48rem, or a wider one that a finger works with the "Activity" piece on); "this screen" marks the one in use. Both can be changed from either, by − and +; ↺ brings back the
design's size and shows only while it differs. A preview under them shows the screen whose value you changed last. Open
pages follow at once, and a reload starts at the chosen size. Sizes are the whole Pi's.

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

Favorite models and citations have their own tools, listed in their docs above:

| Tools | What a person does instead |
| --- | --- |
| `gdezan__favorite_models__favorites__` `list`, `add`, `remove` | Reads and stars models in the picker |
| `gdezan__citations__sent__` `read` | Reads a sent citation |

The Settings screen draws Pi Roam's own controls in another shape. Agents reach them with:

| Tools | What a person does in Settings |
| --- | --- |
| `gdezan__gd_ui__look__configure` | Turns the Settings screen piece off and on, and sets the conversation's text size |
| `gdezan__text_generator__settings__configure`, `gdezan__git__commits__configure` | Common's rows of those plugins, and their Reset |
| `pi__sessions__defaults__configure` | Picks the model for new sessions |
| `pi__things__workspace__things`, `workspaces` | Reads the list, what is set here and above, and what is disabled here |
| `pi__things__workspace__rename`, `move`, `remove`, `archive` | An entry's ⋯, and This place |
| `pi__things__workspace__hide`, `show_things` | Disable here, Enable, and whether a place inherits |
| `pi__things__workspace__set_role`, `unset_role`, `set_private`, `invite`, `invites`, `invite_link`, `revoke_invite`, `groups` | Share, people, groups and invite links |
| Each kind's own tools, and its `make` | An entry's settings, New here and Override here |
| `pi__control__plugins__list` and the rest | What the Plugins link opens |

A project's icon is shared by its members. Its tools under `gdezan__gd_ui__identity__` act on the session's project by default. Pass `workspace` from `pi__things__workspace__workspaces` to use another project. The agent needs the required role in that project:

| Tool | What a person does instead |
| --- | --- |
| `read` | Sees the current icon and the choices in Project icon. No choice (`null`) shows a folder |
| `images` | Opens **From project…**, retries or filters with `query`. Returns up to 200 relative `paths` and `truncated` if the scan or results were cut short |
| `preview` | Reads a candidate from `images` by `path`. Returns `path`, `mime`, base64 `data` and a `revision` for Save. `read` returns the first three fields for a saved file |
| `set` | Saves a project file (`icon: { path: "assets/logo.svg" }`), a built-in icon by name or an upload (`icon: { png: … }`, a base64-encoded 64 × 64 PNG, at most 24 KiB) |
| `reset` | Saves **Use folder** |

Browsing, previewing and saving a project file need permission to edit the icon and use the project's machine
(Use for a person, Work for an agent). Only a file inside the project can be chosen. Preview does not change the icon.
Pass the preview's revision to `set({ icon: { path, revision } })` to refuse a file that changed since you saw it.
Omit `revision` to save the current file. SVG logos must use static shapes and local references, without scripts,
stylesheets, external resources or animation.

A project's folders and clones have their own, under `gdezan__gd_ui__folders__`:

| Tool | What a person does instead |
| --- | --- |
| `list` | Reads Folders, the machines' rows and how each clone stands. It has the saved folders, not those only a session works in |
| `add` | Adds a folder, or picks a found copy |
| `remove` | Presses "Remove from project" in Folders |
| `find` | Sees the copies found on a machine |
| `plan` | Reads what Add to another machine would use, and what is in the folder typed |
| `ignored` | Reads the ignored files to choose from |
| `clone` | Presses "Clone to …" |
| `cancel` | Presses Cancel |
| `retry` | Presses Retry, or Try again for files that were not copied |
| `dismiss` | Presses Dismiss or "Remove from project" on an ended clone |

A session's own folder, which the card also offers, is read with `pi__sessions__session__config`.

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
one there. The badges use those machine names, the project's `gdezan__gd_ui__folders__list` and its sessions' locations.
The command menu lists sessions, which
`pi__things__workspace` finds too, and Pi Roam's own commands. `gdezan__git__commits__changes` reads the branch and the same Git counts:
`repository.ahead` (↑), `repository.behind` (↓) and each uncommitted file's `added` and `removed` lines (+/−).
The branch line's action is `gdezan__git__commits__commit`. Opening the card, unfolding a
line, the list of views, its count and new-view dot, and which view is open change only what is on screen.

## Limits

- Settings still lists **Favorite models** as an entry of its own: Pi Roam can't remove it, so it says that its switch
  is in gd-ui.
- Theme, Language and Detail level are each person's own preferences, which Pi Roam keeps from agents, as it does
  profiles, keyboard shortcuts and sign-ins.
- **Opens with** has no agent tool: Pi Roam has none, with this screen or without.
- A search finds an entry by its name, its group and a few words for its kind, not by what is inside it. Pi Roam doesn't
  say what a plugin's settings hold.
- An invite link's sheet has no QR code, and offers no way to make the Pi reachable from another device where a link
  works only on this one: Pi Roam keeps both to its own sheet.
- Text sizes are the whole Pi's, not one person's or one device's.
- Home, the Inbox, Files, Changes, terminals and other plugins' own cards keep their sizes.
- With Quieter conversation or One message box off, that part is Pi Roam's own, on a computer about 1 px larger than
  the Conversation value.
- Snoozes are the whole Pi's, not one person's: Pi Roam keeps personal marks out of agents' reach. Snooze for yourself
  only where you are the only one in a Pi.
- Continuing on another machine moves the conversation. Changed files stay where they are until you push them.
- A project's folders are its default folder, the ones added, and those its sessions that aren't archived work in.
  Sessions of a project inside it don't count.
- The default folder is the project's session default. A person sets it with one press in Folders. An agent needs Admin
  for `pi__sessions__defaults__configure`, which it asks for with `ask_elevation`.
- Only `https` and `ssh` remotes can be cloned. For a project without one, the machine's row asks for a folder that is
  there.
- At most 200 ignored files are copied, none over 1 MB, and folders Git ignores whole, like `node_modules`, are left
  out. A copied file keeps its permissions between Linux machines; one from Windows gets mode 600.
- The machines' rows and Folders tell copies of a repository by their Git remote. The warning that two copies changed the same file
  still counts two copies as one repository when their folders have the same name.
- A notice you close stays closed in that browser only. A person with no role at Pi gets no card when a clone ends.
- The Machine switch turns off the card's first line, the start screen's word, the machine in use for new sessions,
  "Folders…" and its command. It needs the Session header switch.
- With nothing changed and nothing to commit, the card has no changes line: open the diff from the header's +.
- On the start screen outside a project, Pi Roam's own words name another machine, so the word after them is its icon.
- The start screen's line leaves out the folder and Pi Roam's "Change folder": the word's menu has both.
- Which machine is in use is what this browser has on screen. A session an agent starts takes the location it is given.
- Outside a project, the machine in use gets a scratch folder; a default folder set there stays.
- A failure says what Pi Roam keeps of it, which is a short reason. After a day it is quiet, with the others.
- With all things shown in the sidebar, Pi Roam draws its own list. Archive is always its own.
- Pins and read marks are personal. Pi Roam keeps them from agents, so agents have no tool for either.
- Pi Roam names no API for most of its look, so the style sheets find its elements by their `data-…` attributes. After a
  Pi Roam update that renames one, that part falls back to Pi Roam's own look. The rest is replaced through Pi Roam's
  documented extension points.
- Steps in place take the press on a run's line before Pi Roam does, and draw its own steps view there. It needs the
  message box, so someone who may only read a session gets the steps in their own view.
- The strip is part of **Steps in place**. It covers Pi's standard Images section and Code Mode's Images section.
  Code Mode records a saved path or a save error immediately before each image. For tools that supply one
  `details.images` entry per picture, the strip reads `caption`, then `filename` or the last name of `path`, and
  marks an explicit `error`, `isError: true` or `status: "error"`. A missing entry stays blank. A failed step is not
  evidence that every image failed. The source is the tool result itself. Scrolling, inspection and Download are
  view actions, not new agent tools or saved settings.
- **Pi Roam limitation**: in 1.10 and 1.11, `ToolCard.detail` replaces a named tool's whole output, not the shared
  image grid. `ImageReference` has only the reference, type, MIME type and dimensions. Pi's grid draws at most four
  triggers and does not publish its viewer handle. gd-ui matches each open inline grid to its call in
  `AgentConversation` and uses the same Elanor `ImageViewer` and Pi sheet history. Pictures beyond the mounted cells
  need another read of their bytes. If the result or its bytes are unavailable, Pi's own grid stays. Separate Steps
  panes, message attachments and tools with their own picture layout are unchanged.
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
