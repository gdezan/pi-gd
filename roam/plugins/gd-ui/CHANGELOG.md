# Changelog

## [Unreleased]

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
