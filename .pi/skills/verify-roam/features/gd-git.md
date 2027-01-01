# Commit and worktrees

Review changes, split commits and keep each session’s checkout separate.

## Sub-features

- `split`: Choose files for each commit.
- `worktree`: Give one session a checkout.
- `cleanup`: Keep unmerged work.
- `ship`: Handle a lost push response.
- `blocked`: Say what keeps a local merge out of the base's checkout.

## How to get to it (user POV)

Open the commit control in the session header, or the worktree action on a project or session. Agents use `gdezan__git__commits` and `gdezan__git__worktrees` tools.

## Driving it with Pi Roam

Preconditions: Use local Git. The harness owns a disposable repository, origin and provider responses.

- **split.** `"$v" ui gd-git/page "splits the changes"` — Move a file between groups. Check the commits and resulting pull request.
- **worktree.** `"$v" ui gd-git/worktrees-page "takes a session through a worktree"` — Follow the session into its worktree and back; inspect the project’s record.
- **worktree.** `"$v" run gd-git/worktrees "checks one worktree locally"` — Check that presence and status skip GitHub. Read the pull request for one worktree, then list both. Check attached sessions, a broken checkout and a missing checkout.
- **worktree.** `"$v" run gd-git/migration "reads the worktrees version 1 wrote"` — Check that old worktrees still load and accept another writer.
- **cleanup.** `"$v" run gd-git/worktrees "leaves a worktree a session came to"` — Attach a session during the pull request lookup. Check that cleanup keeps its worktree.
- **cleanup.** `"$v" run gd-git/writers "keeps a clean but unmerged"` — Check cleanup retains a clean branch with unpublished changes.
- **blocked.** `"$v" run gd-git/ship "says which changes"` — Check that edited, untracked and ignored files stay, and that a hook's refusal is another one.
- **blocked.** `"$v" run gd-git/ship "merges around changes"` — Ship without a remote while other files in the base's checkout have staged, unstaged and untracked changes. Check that the files arrive and those changes stay. `"right before the merge"` covers the races, `"not finished in the base"` a merge, rebase, `am` or bisect there.
- **ship.** `"$v" run gd-git/ship "opens the pull request of a push"` — Check the remote ref and single push before opening the request.

## Gotchas

The fixture remote is not GitHub. Never use a real branch for this proof. A historical worktree import needs the version-specific migration journey.
