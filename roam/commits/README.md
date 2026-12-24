# Commits

Commit, push and open a pull request from a Pi Roam session, with the words written by the
[text generator](../text-generator/README.md)'s small model.

**Commit…** in the session's header opens a dialog with everything in it before anything runs: the message, the files, and
the pull request's text. All of it can be changed.

- **One commit or several**: when the changes are about different things, the dialog also offers them split into commits.
  A file with changes for two commits is divided between them by its lines. Move a file to another commit or a new one with
  its ⋯, or uncheck it to leave it uncommitted. When one commit fits, the dialog says why instead.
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

## Settings

Settings → Commits: what the main button does, and instructions for the model, such as "use Conventional Commits". The model
is the text generator's.

## Agent tools

In a session's scripts, under `gdezan__commits__git__`:

| Tool | What a person does instead |
| --- | --- |
| `changes` | Opens the dialog, and reads the header: the branch, the files, what isn't pushed, the pull request, the last run |
| `draft` | Reads the drafted words and the split; with `instead`, presses Write again |
| `commit` | Edits, moves, leaves out, chooses how far to go, and presses the main button, Push or Open PR… |
| `config` | Reads Settings → Commits |
| `configure` | Changes them |

They act in the repository the calling conversation works in, so a subagent in a worktree commits there. A session's own
agents can already run `git`; anyone who may write to a session may commit in it.

## Limits

- Pull requests need a GitHub remote, and `gh` signed in on the session's machine.
- The header's button needs `gd-ui`'s session header: Pi Roam's own Coding screen has no place for one. Without it, and on a
  phone, use Commit changes in the command menu.
- The dialog is about the main conversation's repository, not a subagent's.
- A run starts by unstaging, so what you had staged by hand and left out is back to unstaged.
- Lock files, generated files, renamed files and files with more than 30 separate changes go into a commit whole. More than
  2,000 changed files are refused.
- The model sees at most 16,000 characters of a file and about 160,000 in all, and only the names of lock files, generated
  files and binaries. The model calls are not counted in the session's cost.
- A run belongs to the session's worker: if Pi restarts during one, it stops where it was.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run this plugin's tests alone, in
`roam/`:

```sh
npm test -- "commits/test/*.test.ts"
```

They commit in real repositories with a folder as the remote, and a stand-in for `gh`.
