# Orchestrate

Choose a mode and roles, run independent writers and recover from provider limits.

## Sub-features

- `menu`: Choose a team before starting.
- `preset`: Save a session or default preset.
- `roles`: Keep reviewers read-only.
- `writers`: Integrate parallel work safely.
- `pause`: Free a place during provider cooldown.
- `instructions`: Give each mode its own instructions.
- `delegation`: Tell a team and a relay when to start subagents.

## How to get to it (user POV)

Use the icon beside the model or the Orchestrate command. Settings → Orchestrate controls defaults and presets. Choose Team or Relay to delegate.

## Driving it with Pi Roam

Preconditions: The session fixture supplies models and subagents. Writer cases need local Git.

- **menu.** `"$v" ui orchestrate/page "starts a session with a team"` — Check the selected slot models in the new session.
- **preset.** `"$v" run orchestrate/agent "saves, uses and deletes a preset"` — Read the effective choices after applying and deleting the preset.
- **roles.** `"$v" run orchestrate/agent "gives one that reads only"` — Inspect available agent actions and the refusal of excess workers.
- **writers.** `"$v" run orchestrate/writers "gives parallel writers"` — Check both merged changes and the retained interrupted checkout.
- **pause.** `"$v" run orchestrate/pauses "gives paused subagents no place"` — Check active counts before and after reset.
- **instructions.** `"$v" run orchestrate/agent "delegates by role in a team"` — Switch modes and compare the instructions delivered to the agent. Solo gets the architecture standard without team delegation.
- **delegation.** `"$v" run chief/agent "has one designer prototype an open design"` — Read each mode's instructions in a ticket's thread. A team gives every independent piece to a subagent, a relay makes every stage a leg, and Solo names no subagent. Scripted models can't show that a real one obeys.

## Gotchas

The start-screen choice is consumed by a new session, not an existing one. Use [Resources](resources.md) for a machine queue, not a provider limit.
