# pi-gd

Portable [Pi](https://pi.dev) extensions, shared system instructions, and an idempotent installer
that keeps credentials, model choices, and session history local.

## Quick start

Requires **Git** and **Node.js 22.19+** (tested with Pi 1.4.0 on Linux and 1.5.0 on Windows).

```sh
npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.5.0
git clone git@github.com:gdezan/pi-gd.git
cd pi-gd
node setup.mjs
```

Close Pi before running `setup.mjs`, then start `pi` and run `/login` to authenticate. On Windows,
run `node setup.mjs` from PowerShell (`bootstrap.sh` is Bash-only).

Setup inspects `~/.pi/agent` (or `PI_CODING_AGENT_DIR`), deploys custom resources to
`~/.pi/agent/pi-gd`, prompts for packages and bundled extensions, previews all writes, and applies
nothing on an unchanged rerun. Selected extensions with their own `package.json` dependencies, such
as `pi-gd-ui`, get them installed from the committed lockfile with `npm ci`.

> [!IMPORTANT]
> If `~/.pi` is an existing checkout of this repo, clone into a separate directory—do not pull this
> layout into `~/.pi`.

## Extensions

| Extension                                                           | What it does                                                                                                                                                         | Commands & shortcuts                                                                                             |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [`pi-gd-ui`](extensions/pi-gd-ui/README.md)                         | Powerline footer and a pi-polish-style chat: `❯` prompts, `●` replies, folded tool groups with status dots, Shiki-highlighted edit diffs, and an orange working line | `Ctrl+O` or a click expands tool groups; `/footer` toggles only the footer, `/footer-statuses`, `/footer-health` |
| [`pi-provider-usage`](extensions/pi-provider-usage/index.ts)        | Read-only quota meters (Cursor, Codex, OpenAI, Claude Code, OpenCode Go, xAI, Copilot, Antigravity, DeepSeek)                                                        | `/usage`, `/usage refresh`                                                                                       |
| [`pi-session-autoname`](extensions/pi-session-autoname/index.ts)    | Background session naming via shared utility model                                                                                                                   | `/autoname`, `/autoname model`                                                                                   |
| [`pi-next-prompt`](extensions/pi-next-prompt/index.ts)              | Next-prompt ghost text in the terminal editor (Pi 1.4.0+); T3 Code suggests prompts itself                                                                           | `/next-prompt` (`on`/`off`), `Tab` / `Right` to accept in editor                                                 |
| [`pi-ask-user-question`](extensions/pi-ask-user-question/README.md) | Sequential `ask_user_question` tool and reply extractor                                                                                                              | `/answer`                                                                                                        |

Curated third-party packages (`model-pick`, `plannotator`, `cursor`, `claude-code`, `fff`,
`web-search`, `browser`, `observational-memory`) live in [`manifest.json`](manifest.json)—run
`node setup.mjs --list-packages` to inspect sources.

## Setup & updates

```sh
git pull
node setup.mjs --reuse-selection        # Reapply saved choices
node setup.mjs --link                   # Symlink local extensions for live editing
node setup.mjs --dry-run                # Preview plan without writes or installs
```

Common flags (run `node setup.mjs --help` for the full CLI):

- `--update-packages` — update selected third-party packages (respects existing pins).
- `--repair` — reinstall missing or broken selected packages.
- `--replace-legacy` — back up and replace differing legacy resources listed in `manifest.json`.
- `--replace-config` — update the shared instruction block without prompting; keeps local text.
- `--apply-preferences` — overwrite shared keys from [`preferences.json`](preferences.json) and the
  `settings` of selected packages in [`manifest.json`](manifest.json).
- `--skip-packages` — update local resources and preferences only.
- `--json` — emit one JSON receipt (implies `--non-interactive`; pair with explicit flags or saved
  choices and `--conflicts keep` if needed).

Uninstalling packages uses `pi remove` (or checking them in the interactive permanent-delete step,
which is unchecked by default and skips `extensions/herdr-agent-state.ts`, `extensions/atuin.ts`,
and `extensions/scoutr-stream.ts`). Backups go to `<agent-dir>/toolkit-backups/`.

### Preview in an isolated directory

```sh
node setup.mjs --agent-dir "$HOME/.local/share/pi-gd-preview" --skip-packages
PI_CODING_AGENT_DIR="$HOME/.local/share/pi-gd-preview" pi
```

## Customization

| File                                   | Purpose                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| [`manifest.json`](manifest.json)       | Package checklist and default settings, bundled extensions, legacy migration paths |
| [`preferences.json`](preferences.json) | Default theme, compaction, and TUI settings (fills missing keys only)              |
| [`APPEND_SYSTEM.md`](APPEND_SYSTEM.md) | Shared system instructions                                                         |
| `~/.pi/agent/toolkit-keep.json`        | Optional `{"keep": ["extensions/..."]}` paths to hide from cleanup                 |

### System instructions (`APPEND_SYSTEM.md`)

Setup updates only the delimited block inside `<agent-dir>/APPEND_SYSTEM.md` and leaves everything
outside it untouched:

```markdown
<!-- BEGIN pi-gd:shared -->

...managed from APPEND_SYSTEM.md...
<!-- END pi-gd:shared -->

## Machine-specific instructions

...local rules preserved across runs...
```

### Shared utility model (`autoname` + `next-prompt`)

Both features share `utilityModel` in `<agent-dir>/settings.json` (default: `openai/gpt-6-luna`,
`low` thinking; Pi 1.4.0+ required) and never fall back to the active conversation model:

```json
{
  "utilityModel": { "model": "openai/gpt-6-luna", "thinkingLevel": "low" },
  "sessionAutoname": { "enabled": true },
  "nextPrompt": { "enabled": true }
}
```

Use `/autoname model <provider/id> [thinking]` to update both features at once.

Next Prompt shows ghost text in the terminal editor. `/next-prompt on` and `/next-prompt off` toggle
it. It does nothing in RPC mode. T3 Code generates its own suggestions for Pi threads: turn on
**Prompt suggestions** in T3 Code's settings. T3 Code forks the session into a short-lived `pi`
process with extensions loaded, so this extension must stay inactive in RPC mode to avoid a second
suggestion request.

### Provider usage notes

- **Claude Code (`claude-code/*`)**: select `claude-code` in setup, run `claude auth login`, then
  start Pi and check `/claude-code-status`. The quota meter uses the same CLI login. If migrating
  from `pi-claude-bridge`, reselect your Claude models under `claude-code/` before running
  `pi remove npm:pi-claude-bridge`. Setup does not uninstall other providers.
- **OpenAI shared plan (`openai/*`)**: pairs `/login openai` with Pi's `openai-codex` login (or
  `$CODEX_HOME/auth.json` / `~/.codex/auth.json`) for the same account; clears the meter if
  verification fails.
- **Antigravity**: install `agy` and sign in; `/usage` then runs `agy usage --json`. The extension
  never reads Antigravity's login.
- **Cursor (`cursor/*`)**: reads Cursor desktop's login read-only (separate from `pi-cursor-sdk`);
  macOS may prompt for Keychain access to **Cursor Safe Storage**.

## Pi Roam plugins

Plugins for Pi Roam, the desktop and web app, live in [`roam/`](roam). `setup.mjs` does not touch
them.

| Plugin                                                        | What it does                                                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [`text-generator`](roam/plugins/text-generator/README.md)     | Session naming and next-prompt ghost text, the Pi Roam counterpart of `autoname` and `next-prompt` |
| [`gd-ui`](roam/plugins/gd-ui/README.md)                       | Coding made calmer in pieces you switch, with favorite models and citations                        |
| [`provider-usage`](roam/plugins/provider-usage/README.md)     | What is left of your provider limits, and resuming after one stops a conversation                  |
| [`questions`](roam/plugins/questions/README.md)               | The agent's questions in a card above the message box: options, several picks, previews            |
| [`gd-git`](roam/plugins/gd-git/README.md)                     | Commit, push and open a pull request, as one commit or split, in the text generator's words        |
| [`image-sequence`](roam/plugins/image-sequence/README.md)     | Related images from several tool calls beside the answer: compare two, open each one's source      |
| [`subagent-threads`](roam/plugins/subagent-threads/README.md) | Each subagent where it started and ended, reviews with badges, and a pill above the message box    |
| [`tickets`](roam/plugins/tickets/README.md)                   | One project tracker for people, ordinary sessions and Chief                                       |
| [`chief`](roam/plugins/chief/README.md)                       | Optional lead agent that runs, reviews and ships tickets                                          |
| [`orchestrate`](roam/plugins/orchestrate/README.md)           | A mode in which the agent briefs subagents by role, each role on a model you choose                |
| [`antigravity`](roam/plugins/antigravity/README.md)           | Gemini through Google's own Antigravity CLI and your Google plan                                   |
| [`compaction`](roam/plugins/compaction/README.md)             | Summarizes long conversations at a context size you choose, on models with a larger window         |
| [`resources`](roam/plugins/resources/README.md)               | Builds, browser tests, GPU jobs and emulators of all sessions take turns on each machine           |

The plugins share one `package.json`, lockfile, TypeScript and Biome setup, all in `roam/`. Every
folder in `roam/plugins/` with a `plugin.json` is a plugin, so a new one needs no setup of its own.
Run these in `roam/`:

```sh
npm install --ignore-scripts   # Also installs the Node 26 that Pi Roam needs, for these scripts only
npm run format -- plugins/<plugin>  # Only yours: another session may be at work on the others
npm run check
npm test -- --test-name-pattern="starts a normal session" plugins/tickets/test/server.test.ts
npm run deploy -- <plugin>...  # Copy the named ones to ~/.config/pi/plugins, then press Apply on Pi's Plugins page
```

Set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN=<chrome>` for page tests. Pick a named check from
[the verification map](.pi/skills/verify-roam/features/README.md). `npm test` without arguments runs
all plugins. Each invocation gives its tests a private temporary directory on the checkout’s
filesystem and removes only that directory on exit. No `TMPDIR` setup is needed.

The `Evidence:` line names the directory that keeps `run.log` and screenshots, even on failure.
On Linux it defaults to `/tmp/pi-roam-shots/verify.<id>/`. Set `PI_ROAM_SHOTS` to choose a different
**parent** directory. Concurrent runs get separate subdirectories even with the same parent.

When a plugin has a `contract.ts`, list it under `exports` in `roam/package.json`.

## Development & tests

`node scripts/setup-worktree.mjs` installs all three lockfiles' dependencies where they don't match,
and checks that the tools of the `pre-push` hook start. Chief runs it in each ticket's new worktree,
because `t3.json` names it. The hook runs it with `--check` first, and says what to run when
something is missing. To install each folder by hand instead:

```sh
npm install
npm ci --prefix extensions/pi-gd-ui   # pi-gd-ui runtime dependencies (Shiki)
npm run lint
npm run format:check
npm test
npm run test:resources
npm run test:wizard             # Python 3, Unix PTY
npm run test:utility-tui        # Python 3 + tmux; requires pi-model-pick (local fixture, no API calls)
```

---

Inspired by [pi-agent-toolkit](https://github.com/danchamorro/pi-agent-toolkit).
