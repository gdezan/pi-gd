# Orchestrate

Toggle orchestration on or off per session, configure optional reader and reviewer overrides, isolate parallel builders in worktrees, track opt-in experiments, recover from provider limits, and guard against hung commands and loops.

## Sub-features

- `menu`: Toggle Orchestrate Off/On and choose optional Reader/Reviewer overrides on the start screen, composer popover, and Settings.
- `boundaries`: Hold `read-` and `review-` subagents to read-only access with `read_git`, isolate general builders in worktrees, cap concurrency at three, and refuse polling sleeps.
- `writers`: Give parallel builders prepared worktrees, warn on dirty lead checkouts, enforce best-commit ancestry on automatic and explicit checkouts, and integrate cleanly.
- `experiments`: Opt-in `start_experiment` / `record_attempt` / `read_experiment` / `end_experiment` handoffs for builders only.
- `guardrails`: Always-on 15-minute default shell timeout, loop warn/block (ignoring changing measurements), and zero-token silence/runtime watchdog.
- `pause`: Free a place during provider cooldown, including builders that inherit the session model.
- `instructions`: Inject nothing when Off and concise capability-boundary instructions when On.
- `upgrade`: Migrate stored v1/v2 defaults and session choices to binary Off/On and drop pre-upgrade relay records.

## How to get to it (user POV)

Use the icon beside the model or the Orchestrate command. Settings → Orchestrate controls default Reader and Reviewer overrides. Turn Orchestrate on to delegate independent pieces to subagents.

## Driving it with Pi Roam

Preconditions: The session fixture supplies models and subagents. Writer cases need local Git.

- **menu.** `"$v" ui orchestrate/page "takes the start screen's choice"` — Check the Off/On toggle, optional Reader/Reviewer overrides, and Settings on desktop and phone (`"fits a phone"`).
- **boundaries.** `"$v" run orchestrate/agent "gives each subagent the access"` and `"$v" run orchestrate/agent "gives one that reads only"` — Inspect resolved models, read-only access, concurrency cap, and polling refusal.
- **writers.** `"$v" run orchestrate/writers "gives parallel writers"`, `"$v" run orchestrate/writers "tells the lead that a builder"`, and `"$v" run orchestrate/writers "starts an experiment's next builder"` — Check merged worktrees, retained interrupted checkouts, dirty checkout warnings, and best-commit ancestry checks for automatic and explicit locations.
- **experiments.** `"$v" run orchestrate/agent "hands each builder the experiment's best result"` — Check opt-in handoff injection to builders only and clearing on `end_experiment`.
- **guardrails.** `"$v" run orchestrate/guard "limits a shell command"`, `"$v" run orchestrate/guard "warns at the third repeat"`, `"$v" run orchestrate/guard "does not flag changing measurements"`, `"$v" run orchestrate/guard "does not snapshot idle subagents"`, and `"$v" run orchestrate/guard "wakes once for a silent command"` — Verify default timeout, wrapper detection, loop warn/block, and zero-token watchdog behavior.
- **pause.** `"$v" run orchestrate/pauses "gives paused subagents no place"` and `"$v" run orchestrate/pauses "pauses a builder that inherits"` — Check active counts before and after cooldown reset, including builders inheriting the session model.
- **instructions.** `"$v" run orchestrate/agent "is off with nothing in its prompt"` — Confirm Off injects nothing and On injects delegation instructions. Scripted models can't show that a real one obeys.
- **upgrade.** `"$v" run orchestrate/migration "keeps who had it on"` — Migrate v1 four-role and v2 three-mode stores to binary Off/On while preserving the Reviewer override.

## Gotchas

The start-screen choice is consumed by a new session, not an existing one. Guardrails stay active even when Orchestrate is Off.
