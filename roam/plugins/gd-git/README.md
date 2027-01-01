# Git

Commit, push and open a pull request from a Pi Roam session, with the words written by the
[text generator](../text-generator/README.md)'s small model. It also holds the settings and the records of git worktrees
of their own for sessions (`worktrees/contract.ts`).

The plugin is `gdezan.git`. Its folder is `gd-git`, because Pi Roam has a `git` folder of its own.

Opening **Commit…** in the session's header may send parts of the diff to the text generator's model to draft messages.
Before anything is committed, you can edit each commit and the pull request, with the files and descriptions folded
under them. If Git can't read the changes, **Retry** reads them again. For the same snapshot, your edits stay.

- **One commit or several**: it opens with everything as one commit, which is quick. **Split** then has the model sort the
  changes into commits when they are about different things; the one commit stays there to use meanwhile.
  A file with changes for two commits is divided between them by its lines. Move a file to another commit or a new one with
  its ⋯. When one commit fits, the dialog says why.
- **Leave out what is still in flight**: uncheck a commit, or a file in it. It stays in your files, uncommitted, and the
  pull request's text and branch name no longer mention that commit.
- **On a touch screen** the next step is in the session's card, on the branch's line. The bar shows it only while it runs.
- **In gd-ui's session card** the branch has a line of its own: uncommitted changes, commits ahead or behind, or the pull request, with
  the same next step as the header's button. A run that failed shows there too, until you close its notice.
- **How far to go**: the arrow beside the main button chooses between Commit, Commit & push, and Commit & open PR. The
  choice is kept. From the base branch, a pull request gets a new branch of its own.
- **Write again** asks for other words. Ctrl+Enter runs from any field.
- **While it runs** the header says how far it is, then links the pull request. When a hook or a push refuses, a notice
  shows what it said; the commits made before that stay, and the dialog keeps your words.

With nothing left to commit, the header offers Push or Open PR… for commits that aren't there yet.

## What is committed

The dialog commits what it showed. Opening it takes a snapshot of the changed files (a git tree, beside your index), and the
commits are made from that, so what an agent writes while you read stays uncommitted. Hooks and signing work as with
`git commit`.

## How commits are named

Titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), `type(scope): description`, and the
dialog draws the type and scope as a tag. Breaking changes get no `!` and no `BREAKING CHANGE` footer; the description says
so in plain words. Rules you wrote win over that, a nearer one over a wider one:

1. your global agents file, `~/.config/pi/AGENTS.md`
2. the instructions written in Pi for the session's agents
3. the agents files from the disk's root down to the folder the session works in (`AGENTS.md`, `CLAUDE.md`, …)
4. the repository's `CONTRIBUTING.md`, commit template and commitlint configuration
5. the commit instructions in this plugin's settings

The agents files are the ones Pi Roam gives the agents, and its AGENTS.md files setting turns them off here too. Of these
files and instructions, the model gets only what is about commits, branches and pull requests, at most 12,000 characters.
A repository's earlier commits show it the words used there, not the format.

## Motion

The dialog and the notice come and go (as Pi Roam's own dialogs do, and 240 ms), a line unfolds (200 ms), and the dialog
grows to a new draft or a split (220 ms). It hangs from the top, so what you press never moves. With reduced motion only
the fades stay.

## Settings

Settings → Commits: what the main button does, and instructions for the model, such as "write in Portuguese". The model is
the text generator's. An Antigravity model never writes ([why](../text-generator/README.md#models-that-only-hold-conversations)):
with no other model, the dialog says so and you write the messages yourself.

## Agent tools

In a session's scripts, under `gdezan__git__commits__`:

| Tool | What a person does instead |
| --- | --- |
| `changes` | Opens the dialog or presses Retry, and reads the header: the branch, uncommitted files and lines, commits ahead and behind, the pull request, the last run |
| `draft` | Reads the words drafted for one commit and the pull request; with `instead`, presses Write again |
| `split` | Presses Split; with `instead`, Write again over the split |
| `commit` | Edits, moves, unchecks (by not naming a commit or a change), chooses how far to go, and presses the main button, Push or Open PR… |
| `config` | Reads Settings → Commits |
| `configure` | Changes them |

The tools for git worktrees are under [Managed worktrees](#managed-worktrees).

The commit tools act in the repository the calling conversation works in, so a subagent in a worktree commits there. A
session's own agents can already run `git`; anyone who may write to a session may commit in it.

## Managed worktrees

A session can work in a git worktree of its own, so that sessions in one repository don't change each other's files.

Pi makes each one in `~/.pi/worktrees/<repository>/` on a temporary `pi/…` branch, with the main checkout's ignored
`.env` files linked into it. After a session's first message the text generator's model names the branch; when it takes
longer than 15 seconds or fails, the temporary name stays. A missing folder is made again before the session's next
request.

Every hour, cleanup removes worktrees by the rules in settings; it never removes one with uncommitted changes, one a
session is working in, one several sessions are attached to (archived ones too) or one it can't check, such as on a
machine that is off. When a session is removed for good, its clean worktree that no other session has goes too, whatever
the rules. A branch is never deleted.

### A project's own setup

A project can say how a new worktree gets its dependencies, in a checked-in `t3.json` as T3 Code reads it. The first of its
`scripts` with `runOnWorktreeCreate` is the setup:

```json
{ "scripts": [{ "name": "Setup", "command": "npm ci", "runOnWorktreeCreate": true, "async": false }] }
```

- Chief runs it for every ticket's worktree before the ticket's thread starts, and an agent's `create` does with `setUp`.
- It runs only where the worktree starts from a commit that is on origin's default branch, as `refs/remotes/origin/HEAD`
  names it. No local branch counts, whatever its name, because a ticket can make one from any work. So a repository without
  that ref never runs it by itself; `git remote set-head origin --auto` sets the ref where there is a remote. From any other start, the command, its scripts and the packages it installs could be code nobody accepted, also where `t3.json` is
  the same. Such a worktree is still made, `create` answers `ran: false`, and a ticket's thread is told to look first.
- It runs before the `.env` files are linked, so that it can't write through a link into the main checkout. An env file it
  makes itself stays.
- It runs in the worktree's folder, with `T3CODE_PROJECT_ROOT` (the main checkout) and
  `T3CODE_WORKTREE_PATH`. It has ten minutes.
- When it fails, the worktree and its new branch are taken back and its last lines are the error. A next try starts from
  the newest base.
- Pi always waits for it, also where `async` is not false: a thread must not start in a half-installed worktree.

A session is attached to the worktree it works in, and moving it elsewhere detaches it. A removed worktree stays listed
as missing while a session is attached, so that the session's next request makes it again.

### Where they show

- **The start screen** (with `gd-ui`): after the machine, a phrase says where the session works: **in checkout**, **in new
  worktree from origin/main** or **in** an existing worktree's branch. Outside a git repository there is no phrase.
  - The first word opens a menu: the current checkout (its folder, branch and whether it has changes), **New worktree**,
    and the repository's existing worktrees (missing or uncommitted or clean, a merged pull request, when last used).
  - **from** opens the base branch: a search over the branches (which is the default, and how each stands to origin)
    and **Start from remote**, which fetches the branch first.
  - Send makes the worktree, then sends. **Cancel** stops it. When it fails, the message stays in the box, with git's
    words, **Retry**, **Work locally** and × back to the choices.
- **The sidebar** (with `gd-ui`): a session in a worktree has a badge with its branch.
- **The session's card** (with `gd-ui`): the **Worktree** section has the branch, base, folder and state, with **New
  session in this worktree** and **Remove worktree**.
- **Over the message box**, when the worktree's folder is gone: **Recreate worktree** or **Move to main checkout**.
- **Worktrees…** in the project's menu (on a phone, in its sheet), or **Worktrees of {project}** in the command menu: each
  worktree's branch, state, pull request, last use, folder, base and sessions, with **New session** and **Remove**. Below,
  **New worktree** makes one with a session in it, and **Clean up now** previews what the rules would remove.
  Confirm to remove the listed worktrees that are still eligible.
- **Delete session and worktree…** in a session's ⋯ menu, while the session is the worktree's only one. It says what
  would be lost, and removes both.
- **Settings → Worktrees**, for Pi and for each project: **Default workspace mode**, the cleanup rules (**PR merged**,
  **Inactive for some days** with the number of days, **No active sessions**), in a project whether it follows Global,
  turns cleanup off or has its own rules, **Last cleanup** and **Clean up now**. gd-ui's **Common** page has **Default
  workspace mode** too, with its reset.

Removing a worktree first says what would be lost: uncommitted changes, and how many sessions are attached to it. When
there is more by the time you confirm, it asks again. A worktree that can't be checked stays.

### Shipping

Chief ships a finished ticket's worktree with `checkMerge`, `ship`, `removeShipped`, `revert`, `canShip`, `hasWork`, `baseNews` and `blockedBase` of the worktrees
thing (`worktrees/ship.ts`, `worktrees/upstream.ts`). They run on the machine that holds the repository. They have no control and no agent tool here:
Chief checks the work first, and its own page and tools are the way in.

- **Before the start**, `createOnce` makes the ticket's worktree under an ID that Chief saved first. Asked again, it answers
  the worktree that is there. One that an earlier call left unfinished is refused with its path and branch, and stays.
  `isBegun` says whether there is anything of that ID.
- **Before the review**, `checkMerge` fetches the base and tries the same merge on it. It makes no commit, changes no branch
  and pushes nothing. It answers `clean`, the files in `conflict`, or `refused` when that can't be found out, such as a
  base that can't be fetched. `ship` merges anew, whatever this said.
- **Merge** puts the work on the base as one commit with one parent, and pushes it without force. No checkout is touched,
  so your project folder stays where it was. When the base moved, it is merged again, up to 3 more times. Conflicts change
  nothing and answer the files.
- **One commit, not a merge commit**: history stays a line, and taking work back is the reverse of one commit. The same
  branch can also ship again afterwards; after a reverted merge commit, git would take its commits for merged and leave
  them out. The ticket's own commits stay on its branch.
- **Without a remote** the merge is local. Where the base is checked out, `git merge --ff-only` brings that checkout along,
  and changes to other files stay as they are, staged or not. Where the merge changes a file that has changes there, or
  would take the place of an untracked or ignored one, or where a git command such as a merge is not finished, nothing is
  touched and the answer is `base-in-use`. `blockedBase` says which files those are, and only reads. Git runs the
  `reference-transaction` and `post-merge` hooks then, and no push hooks. Where a `reference-transaction` hook refuses the
  branch, git has already staged the merge's files in that checkout, and they stay there.
- **Pull request** pushes the branch without force and opens one, or answers the one that is open. It opens no other one for
  work whose pull request was closed. New work after a merged one gets a new one.
- **An answer that was lost** is never taken for a no. Before each push and before a pull request is asked for, a note goes
  into the repository's config, as `pi-ship.<worktree ID>.pull`: the step, the repository's page on GitHub, the branch, the
  base, the commit, and the pull request's number once that is known. It holds no remote's address. A retry goes by it:
  - A pull request counts only in that repository, from that branch and not a fork's, into that base, and where it has the
    commit, also after others added to it or it was merged.
  - Nothing is pushed or opened where it was closed, where GitHub lists none or several that it could be, where it was merged
    and may lack the commit, or where the worktree is on another branch or ships into another base by then. The ticket says
    which one it is and how to go on.
  - A commit whose push may have failed is not pushed a second time.
- **The remote has to push to the pull request's repository.** Before a push, its address is compared with the repository `gh`
  works on. Names of your ssh config, `ssh.github.com`, `insteadOf` and a repository's older name all count. A fork, a
  mirror, a second push address or a folder is refused, and nothing is pushed. No message shows a sign-in in an address.
- **Work counts as shipped only once GitHub shows it** in the pull request. GitHub can take a moment, so it is looked at for a
  few seconds. After that the ticket says what GitHub shows, and **Try again** only looks again.
- **Only the branch that is checked out** in the worktree is pushed. Without one, or where git can't say, nothing is.
- **Your `pre-push` hook** decides on each push itself. Git doesn't tell its refusal from a lost connection for sure, so the
  same commit isn't pushed again: push it to its branch yourself and try again, or have the thread report a new commit. What the
  remote itself refused, such as by a protected branch, can be tried again.
- **After a merge**, `removeShipped` removes the worktree, whatever the cleanup rules, and never its branch. It refuses unless
  the base has the ticket's merge, the worktree is the one Pi made, clean and at the merged commit, and only the ticket's
  archived session has it. Ignored files also refuse it, other than links to the same file of the main checkout, such as
  `.env`, and packages exactly as the setup installed them. So does another git repository in it. Right after a trusted
  setup, Pi records the name and hash of each file in `node_modules`, in the worktree's git folder. It compares
  the exact bytes, whatever filters or line ends git is set to convert, and needs git 2.41 or newer for that. A file that
  was added, edited or removed since keeps the worktree, and so does a missing record. The worktree's own record stays while
  the session does, so its next request makes the worktree again.
- **Taking back** adds a commit to the base that undoes the merge, unless later work conflicts with it. A pull request
  isn't taken back here.
- **What landed on the base**: `baseNews` answers the files that a worktree and its base both changed, and the newest commits
  that changed them. It asks the remote and fetches what is missing, but moves no branch. A file that is the same on both
  sides doesn't count. A machine, remote or branch it can't reach is logged and left out, and the others are still answered.
- **Called again**, each finds what it already did. The commit says `Ticket:` and `Ticket-Commit:`, and one that takes it
  back says `This reverts commit …`, as `git revert` does.

### Subagents

[Orchestrate](../orchestrate/README.md) makes a worktree for each subagent that writes, with `createForWriter`, and takes the
work over with `integrateWriter` (`integrateWork` in `worktrees/ship.ts`). The record has the session, the subagent's name and
the commit it started from.

- It starts from the commit checked out in the main agent's folder, and fetches nothing.
- Only the session it was made for can integrate it, and only while it is clean and at the commit named. Git must still
  list the worktree at that path, in that repository and on that branch: another checkout in its place is refused.
- The merge goes into the branch checked out there. It is tried first, so a conflict changes no file. Uncommitted changes
  there stay, and those in files that the merge changes refuse it. It counts only once that branch has the commit in its
  history, whatever git's exit code or the person's merge options.
- Then, in the same turn of the repository, all of this is checked again, and that no session works there. Only then the worktree
  goes, and its branch while that is still at the commit. This is the one place where a branch is deleted.
- What can't go stays, with its record, and `kept` in the answer says why. Calling again finishes it.
- The cleanup rules never take such a worktree, also a clean one, before it is integrated. When its session is removed for good,
  only one in which nothing was done goes too. A person can still remove it by hand; its branch then stays.

### Agent tools

In a session's scripts, under `gdezan__git__worktrees__`, for the worktrees of the project the session works in:

| Tool | What it does for an agent | What a person sees or does instead |
| --- | --- | --- |
| `list` | Each worktree's branch, base, folder, last use, sessions, changes, pull request, and whether it is missing or couldn't be checked | The sidebar badge, the card, Worktrees…, the existing worktrees in the start menu |
| `branches` | The repository, its current and default branch, changes, and the branches with how each stands to origin | The start menu's current checkout and the base branch picker |
| `create` | Makes a worktree; `baseBranch`, `startFromOrigin`, `branch`, and `setUp` to run the project's setup | New worktree on the start screen and in Worktrees…, the base branch and Start from remote |
| `restore` | Makes a missing worktree again | Recreate worktree |
| `remove` | Removes a worktree; `force` with changes or attached sessions. Its branch stays | Remove, Remove worktree, the worktree half of Delete session and worktree… |
| `cleanup` | Runs the rules now, or previews them with `dryRun`; `worktreeIds` limits cleanup to the listed IDs; `global` for the worktrees of no project | Clean up now, its confirmation and result |
| `config` | The project's and Pi's settings, what applies, and when cleanup last ran | Settings → Worktrees, the Common page |
| `configure` | Changes the project's settings, or Pi's with `global`; `defaultMode: null` resets it | Changing them, and the Common page's reset |

The rest of what a person does here is Pi Roam's own session tools:

- A new session in a worktree (New session, or picking an existing one on the start screen):
  `pi__sessions__session__make` with the worktree's `path` as its folder. The session is recorded in the worktree at its
  first request.
- Move to main checkout, or Work locally: `pi__sessions__session__configure` with the main checkout's folder.
- Delete session and worktree…: `remove`, then `pi__things__workspace__remove` for the session.

## Limits

- Worktrees made on the start screen or in Worktrees…, and a missing one that is made again, don't run the project's setup.
- Pull requests need a GitHub remote, and `gh` signed in on the session's machine.
- Merging a ticket and taking it back need git 2.40 or newer on the project's machine. A `pre-push` hook runs, in the
  ticket's worktree. The commit isn't signed.
- The header's button needs `gd-ui`'s session header: Pi Roam's own Coding screen has no place for one. Without it, use
  Commit changes in the command menu.
- The dialog is about the main conversation's repository, not a subagent's.
- A run starts by unstaging, so what you had staged by hand and left out is back to unstaged.
- Lock files, generated files, renamed files and files with more than 30 separate changes go into a commit whole. More than
  2,000 changed files are refused.
- The model sees at most 16,000 characters of a file, and about 60,000 in all for one commit or 160,000 for a split, and only the names of lock files, generated
  files and binaries. The model calls are not counted in the session's cost.
- A run belongs to the session's worker: if Pi restarts during one, it stops where it was.
- The start screen's choice, the sidebar badge and the card's section need `gd-ui`. Without it, a new session starts in
  its folder.
- Pi Roam's own **Delete…** takes no checkbox from a plugin. Deleting a session with it still removes a worktree no other
  session has, unless it has uncommitted changes. To delete those too, use **Delete session and worktree…**, or
  **Worktrees…**.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "plugins/gd-git/test/*.test.ts"
```

The look follows gd-ui's panels and affectUI's [Commit Trail](https://www.affectui.com/components/commit-trail) and
[Email Draft](https://www.affectui.com/components/email-draft); no code of theirs is used.

The tests use real repositories with a folder as the remote, and a stand-in for `gh`.
