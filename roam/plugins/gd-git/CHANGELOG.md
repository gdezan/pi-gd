# Changelog

## [Unreleased]

- The plugin is now Git (`gdezan.git`), which took Commits over. Settings saved for Commits start over. Its agent tools
  are under `gdezan__git__commits__`.
- Managed git worktrees: a session can work in one of its own, on a branch the text generator names after the first
  message. Cleanup rules remove them; their branches stay. Its agent tools are under `gdezan__git__worktrees__`.
- A branch line in gd-ui's session card: the branch, how the work stands, and the header button's next step.
- The header's button and the branch line follow a move to another folder or machine, also one an agent makes.
- With gd-ui's Settings screen, what the main button does is on its Common page.
- Antigravity's models never draft. With no other model, the dialog and the tools say so.
- The button is in gd-ui's bar on a phone too, and grows with the interface text size. Commit, Open PR and Push have an icon each.
- On a phone, the plugin no longer takes one of the two places for buttons beside Send.
- Titles follow Conventional Commits, unless your global, project or repository rules say otherwise.
- A calmer dialog in gd-ui's look: the commits on a trail to their pull request, with the kind of change as a tag, and
  files and descriptions folded under them.
- Uncheck a commit to leave it out. The pull request's text and the branch name leave it out too.
- The dialog opens sooner: it drafts one commit, and splits only when you press Split. The agents' `draft` no longer
  answers a split; the new `split` tool does, with what a pull request says about each commit.
- Chief can ship a worktree's work: merge it into the base as one commit without touching a checkout, open its pull
  request, or take a merge back.

## [0.1.0]

- A dialog that drafts one commit or several, and commits, pushes and opens the pull request.
- Agent tools: read the changes, draft, commit, and the settings.
