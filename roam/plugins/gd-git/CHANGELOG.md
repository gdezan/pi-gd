# Changelog

## [Unreleased]

- A merge without a remote no longer waits for changes to files that it doesn't touch. They stay as they are, staged or
  not. Only changes to the same files keep it out, or a git command that is not finished there.
- Chief can have the worktree of merged work removed with `removeShipped`, whatever the cleanup rules. It is never forced.
- A new worktree's setup now ends with a record of the packages it installed, so that `removeShipped` keeps a worktree in
  which any of them was changed or anything was added.

- A merge without a remote no longer writes over an ignored file in the base's checkout, and a hook that declines it is no
  longer taken for changes there. Chief can ask what is in the way with `blockedBase`.

- Shipping a pull request again after a lost answer finds the push and the pull request that were made. It opens no other
  one for work whose pull request was closed, whatever became of its commits and branch, and pushes nothing over a branch
  that changed. It takes a pull request only for the same repository, branch, base and commit, and says so where it can't
  tell whether a push or a pull request arrived.
- A pull request is shipped only once GitHub shows the work in it. A remote that pushes to another repository, such as a
  fork, and a worktree without a branch are refused before anything is pushed.
- Chief can ask for a worktree again without a second one being made.
- The plugin is now Git (`gdezan.git`), which took Commits over. Settings saved for Commits start over. Its agent tools
  are under `gdezan__git__commits__`.
- Managed git worktrees: a session can work in one of its own, on a branch the text generator names after the first
  message. Cleanup rules remove them; their branches stay. Its agent tools are under `gdezan__git__worktrees__`.
- A branch line in gd-ui's session card: the branch, how the work stands, and the header button's next step.
- The header's button and the branch line follow a move to another folder or machine, also one an agent makes.
- With gd-ui's Settings screen, what the main button does is on its Common page.
- Antigravity's models never draft. With no other model, the dialog and the tools say so.
- On touch screens with gd-ui, Commit, Open PR and Push are in the session's card, on the branch's line. Each has an icon.
- On a phone, the plugin no longer takes one of the two places for buttons beside Send.
- Titles follow Conventional Commits, unless your global, project or repository rules say otherwise.
- A calmer dialog in gd-ui's look: the commits on a trail to their pull request, with the kind of change as a tag, and
  files and descriptions folded under them.
- Uncheck a commit to leave it out. The pull request's text and the branch name leave it out too.
- The dialog opens sooner: it drafts one commit, and splits only when you press Split. The agents' `draft` no longer
  answers a split; the new `split` tool does, with what a pull request says about each commit.
- Chief can ship a worktree's work: merge it into the base as one commit without touching a checkout, open its pull
  request, or take a merge back.
- A new worktree can run the project's own setup, the `runOnWorktreeCreate` script of its `t3.json`. It runs
  only for work from origin's default branch, and before the `.env` files are linked. When it fails, no worktree is left. Agent tool: `setUp` in `create`.
- A worktree can belong to a subagent: Orchestrate makes one for each that writes, and integrates it. The
  cleanup rules never take one before it is integrated, and `list` names the subagent. Worktrees recorded before stay as they are.
- Chief can ask whether a worktree's work would merge into its base as it is now. Nothing is committed or pushed.

## [0.1.0]

- A dialog that drafts one commit or several, and commits, pushes and opens the pull request.
- Agent tools: read the changes, draft, commit, and the settings.
