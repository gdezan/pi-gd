# Changelog

## [Unreleased]

- The dark look is now Charcoal: a neutral, nearly black page, darker slabs for the message box and menus, soft gray text
  and a light gray main button and focus ring. The light look stays as it was.

- Going back to one of your last two sessions or lead pages is faster for two minutes. A project heading in view also
  loads its lead's page ahead while something happens there.

- An unread answer from Chief puts a green dot on the project icon and a one-line preview under the project name.
  Both disappear when you see the answer in the conversation.

- On phones, a session's bar has one ⋯ in place of three buttons. It lists the open views, what you can add, a quick note
  to Chief, and the machine and work. A new view is marked by name, and the blue dot stays until you open that view.

- Project icon tools accept a workspace to act on another project the agent can access.

- On phones, the sessions list is a page that fills the screen, and the chat moves beside it, also under your finger.
  Its head is one line: "Sessions", how many need you, Search and a gear. The gear holds New session, Inbox, Usage,
  Settings, your account and Home, each with its name. The list has no foot.
- On touch screens, a session in the list has its question or the last thing its agent wrote under its name. **Question**
  or **Stopped** stands at the end of its row in place of the time.
- On touch screens, a project has a tile in a color of its own, with its first two letters until you choose an icon.
- On touch screens, rows and headings have no ⋯. A long press opens the menu, and ⋯ still shows for a keyboard.
- On touch screens, a chat has a lighter bar with a back arrow and a title of two lines, and a rounded message box with
  its other controls in a line under it. Commit, Push and Open PR are in the session's card, on the branch line.
- On touch screens, the page of a project's lead has the same bar, with the page's own ⋯ at its end (`LeadHeads`).
- On phones, Coding opens on the list, and Back from a new session returns to it. Back on the list leaves Coding instead
  of returning to the chat, and Back over a dialog of the list closes only the dialog.
- On phones, a project's heading stays at the top of the list while its sessions scroll by. Its name opens Chief,
  and the arrow folds the project. **+** offers a new session or a word to Chief. A folded heading says how many
  sessions and tickets need you, whether something works, and whether something is unread.
- On touch screens, running threads branch from the project as on desktop. Chief has no separate row.
- On phones, a session shows its machine only in a project whose sessions run on more than one.
- On an unfolded phone or a small tablet held upright, the projects of the sessions list are cards in two columns. A
  project stays in its column while you fold it or work in it.
- On a wide screen that a finger works, such as an unfolded phone on its side or a tablet, the sidebar is the phone's
  list beside the chat, 320 px wide until you drag its edge. The controls around it are as large as on a phone. With a
  mouse the sidebar is as before.
- On touch screens, swipe a session to the right to archive it, or to the left to snooze it until tomorrow. Both can be
  undone. A long press opens its menu.
- On touch screens, the menu of a session's name, and of the project's name over Chief's page, goes to Chief and to the
  project's other sessions, and starts a new one there.
- On touch screens, "2 need you" over the sessions list counts the tickets that wait for you too, and opens them in place.
- A tap on a session right after a swipe opened the list no longer leaves the list standing for a second.
- Folding or unfolding the phone keeps your place in the list, what is folded or open there, and what you are writing.

- Choose **Project icon…** in a project's ⋯ menu to put an icon or picture beside its name in the sidebar. The default
  is a folder. On a computer the project name still opens Chief.
- **From project…** searches the project folder for images, including on another machine. The icon stays visible
  when that machine is offline. Agents can search with `identity.images`, preview with `identity.preview` and save
  with `identity.set` by relative path.

- A project's heading in the sidebar no longer shows how its Chief stands, such as "Quiet" or "2 at work". A screen
  reader still hears it, and the header of the project's sessions still counts what waits for you.

- Agents choosing a subagent model prefer an available favorite when you leave the choice open or name a model family.

- Only the message box's own model picker offers **Persistent**. A role's picker in the Orchestrate or Chief menu showed
  the session's choice, and changed it.
- On phones, other plugins' header actions move into the list behind ⋯, where a plugin can add a hint to the view its
  button opens.
- Another plugin can lead a project from a page of its own (`ProjectLeadHooks`). The project's heading and its name in
  each session's header open that page, a phone's ⋯ has a quick note, and the lead's
  threads branch from the heading in single rows. Its own conversation stays hidden. This replaces `SessionTreeHooks`, which nested sessions under others.
- The session's card: one button at the end of the header names the machine and what is wrong or changed, with the next
  step joined to it. It opens one line per section: where the session works, the files changed, Commits' branch, and
  what other plugins add to `CardSections`. It replaces the changes button and the machine in the message box; on the
  start screen the machine is a word in the line under the box. The Machine switch moved to the header's group.
- New session and a project's + start on the machine in use, without asking: the open session's, else the project's last
  session's, else the default folder. The "Run on" menu on a project's + is gone; choose another machine on the start
  screen.
- Settings is a new screen, in sections: a navigation in groups beside the entry you opened, a Common page with the
  everyday settings and what differs from the default, search by "/", and what a project inherits apart from what is set
  there. The **Settings screen** switch gives Pi Roam's own back.
- Settings → gd-ui is shorter to read. Text size is one table with a preview. The switches fold into one row per group,
  which says how many are on and how many differ from the default. A changed switch or size can be reset, and **Reset
  all** sets everything back. Someone who may only look sees values instead of switched-off controls.
- Provider usage shows Antigravity's five-hour and weekly limits, read with `agy usage --json`.
- On a phone a session has one bar, not a bar and a header, which gives the conversation 52 px more. The ⋯ at its end
  opens the list of views, where you show, close, keep and add them. The project is first in the name's menu. In the bar
  shared with Radius the name is in the bar too.
- Text size: Settings sets the size of the interface, the conversation and code, each for a computer and for a phone,
  with a preview. Agents read and set them with `config` and `configure`. The defaults are the look as it was.
- gd-ui has a phone form: the session list, its ⋯ with Snooze and an Archive you can undo, a bar with the session's name
  and its menu, the card, the open views and how many other sessions need you,
  one message box and the command menu. Settings says where a piece differs there.
- On a phone, gd-ui and one more button fit beside Send. The offline notice with **Continue on** shows there, and also
  where the sidebar has no session list.
- No empty space is left under the message box.
- Without hover, as on a tablet or a phone on its side, a session's row shows Snooze or Wake, a project its +, and the
  quiet line its Archive. Archive in the row's ⋯ can be undone there.
- The comment editor stays on screen when the keyboard scrolls the quoted text away, and a citation's pencil and × work
  on the first tap on a phone.
- Run on: the message box names the machine a session runs on, and a press moves it to another, also before the session
  starts. The Machine switch turns it off.
- Add to another machine: from Run on or Folders, clone a project's repository to a machine that lacks it, with the
  Git-ignored files you choose. A notice, a row in the sidebar, its row in Run on and a card follow the clone, with
  Cancel, Retry and Try again.
- Folders: a dialog with every folder of a project by machine, which one new sessions start in, add and remove. Copies
  of the repository on a machine are found by their Git remote and offered. Agents get the `folders` tools.
- On a phone too: Run on in the message box, a clone's row in the drawer, its notice and card, and Folders and Add to another machine as sheets.
- Took over the Favorite models, Provider usage and Citations plugins, each with its own switch: Favorite models,
  Provider usage and Comment on a selection. Saved favorites, sent citations and the agent tools stay as they were.
  Deploying gd-ui removes the three old plugin folders.
- A working session's row says how many of its subagents work.
- A place beside the model for another plugin's button (`data-gd-beside-model`), which Orchestrate uses.
- Archive stands at the bottom of the sidebar, above its foot, and opens upwards.
- A press on a project's name folds it. Its + starts a session.
- Pinned sessions look and work like the others, with their project's name.
- Sessions by activity: what needs you first, quiet sessions folded, a sign and two lines for each session with its
  machine. Snooze and archive from the row, with Undo. Agents get `snoozed`, `snooze` and `wake`.
- For a project on several machines: its branch, the files two copies both changed, new sessions on a chosen machine, and
  going on elsewhere while one is offline.
- Ctrl+K opens a compact command menu: recent sessions first, commands in groups, one search over both. Two switches:
  Compact command menu, and Recent sessions first.
- The session header shows what other plugins add to one (`SessionParts`), such as Commits' button.
- Shared colors for panels and a neutral main button (`data-gd-solid`) for our other plugins, with a guide in
  `docs/look.md`.
- The switches you turned are kept by name, so a new version can add pieces without moving the stored ones.

## [0.1.0]

- Sheets on a ground, a sidebar that reads as a list, the session's name on its sheet, one message box and a quieter
  conversation with steps that unfold in place.
- A switch for every piece, in Settings and in the agents' `config` and `configure` tools.
