# Git

Commit, push and open a pull request from a Pi Roam session, with the words written by the
[text generator](../text-generator/README.md)'s small model. It also holds the settings and the records of git worktrees
of their own for sessions (`worktrees/contract.ts`).

The plugin is `gdezan.git`. Its folder is `gd-git`, because Pi Roam has a `git` folder of its own.

**Commit…** in the session's header opens a dialog with everything in it before anything runs: one line for each commit and
one for the pull request, with the files and descriptions folded under them. All of it can be changed.

- **One commit or several**: it opens with everything as one commit, which is quick. **Split** then has the model sort the
  changes into commits when they are about different things; the one commit stays there to use meanwhile.
  A file with changes for two commits is divided between them by its lines. Move a file to another commit or a new one with
  its ⋯. When one commit fits, the dialog says why.
- **Leave out what is still in flight**: uncheck a commit, or a file in it. It stays in your files, uncommitted, and the
  pull request's text and branch name no longer mention that commit.
- **On a phone** the button is an icon in the session's bar. **Push** keeps its word there: it runs at once.
- **In gd-ui's session card** the branch has a line of its own: not committed, commits to push or the pull request, with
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
| `changes` | Opens the dialog, and reads the header: the branch, the files, what isn't pushed, the pull request, the last run |
| `draft` | Reads the words drafted for one commit and the pull request; with `instead`, presses Write again |
| `split` | Presses Split; with `instead`, Write again over the split |
| `commit` | Edits, moves, unchecks (by not naming a commit or a change), chooses how far to go, and presses the main button, Push or Open PR… |
| `config` | Reads Settings → Commits |
| `configure` | Changes them |

Under `gdezan__git__worktrees__`:

| Tool | What a person does instead |
| --- | --- |
| `list` | Reads the managed worktrees: folder, branch, sessions, changes, pull request |
| `branches` | Opens the branch picker |
| `create` | Starts a session in a new worktree |
| `restore` | Presses Recreate worktree |
| `remove` | Removes a worktree; its branch stays |
| `cleanup` | Runs the cleanup rules now, or previews them with `dryRun` |
| `config` | Reads the worktree settings |
| `configure` | Changes the project's, or Pi's defaults with `global` |

The commit tools act in the repository the calling conversation works in, so a subagent in a worktree commits there. A
session's own agents can already run `git`; anyone who may write to a session may commit in it.

## Managed worktrees

Pi makes each one in `~/.pi/worktrees/<repository>/` on a temporary `pi/…` branch, with the main checkout's ignored
`.env` files linked into it. After a session's first message the text generator's model names the branch; when it takes
longer than 15 seconds or fails, the temporary name stays. A missing folder is made again before the session's next
request.

Every hour, cleanup removes worktrees by the rules in settings; it never removes one with uncommitted changes, one a
session is working in or one several sessions share. When a session is removed for good, its clean worktree that no other
session has goes too, whatever the rules. A branch is never deleted.

## Limits

- Pull requests need a GitHub remote, and `gh` signed in on the session's machine.
- The header's button needs `gd-ui`'s session header: Pi Roam's own Coding screen has no place for one. Without it, use
  Commit changes in the command menu.
- The dialog is about the main conversation's repository, not a subagent's.
- A run starts by unstaging, so what you had staged by hand and left out is back to unstaged.
- Lock files, generated files, renamed files and files with more than 30 separate changes go into a commit whole. More than
  2,000 changed files are refused.
- The model sees at most 16,000 characters of a file, and about 60,000 in all for one commit or 160,000 for a split, and only the names of lock files, generated
  files and binaries. The model calls are not counted in the session's cost.
- A run belongs to the session's worker: if Pi restarts during one, it stops where it was.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "plugins/gd-git/test/*.test.ts"
```

The look follows gd-ui's panels and affectUI's [Commit Trail](https://www.affectui.com/components/commit-trail) and
[Email Draft](https://www.affectui.com/components/email-draft); no code of theirs is used.

The tests use real repositories with a folder as the remote, and a stand-in for `gh`.
