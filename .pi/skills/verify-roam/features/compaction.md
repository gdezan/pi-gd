# Compaction

Choose when a long session should summarize instead of waiting for the model’s own limit.

## Sub-features

- `limit`: Reject an invalid size and save a valid one.
- `automatic`: Start a summary at the chosen size.
- `off`: Restore normal context behavior.

## How to get to it (user POV)

Open Settings → Sessions → Compaction. Agents can read or set the same limit using the compaction settings tools.

## Driving it with Pi Roam

Preconditions: The settings page starts at 300,000 tokens. The agent fixture uses a model with a larger context window.

- **limit.** `"$v" ui compaction/page "changes the limit and refuses one that is too small"` — Enter 12, check the refusal, then submit 250000. Compare the error and saved 250,000 field with the summary text.
- **automatic.** `"$v" run compaction/agent "summarizes at the limit"` — Check the summary appears below the model’s own threshold.
- **off.** `"$v" run compaction/agent "leaves compaction to the model"` — Verify turning off the setting leaves the smaller threshold inactive.

## Gotchas

A changed label does not prove summarization. For scheduling changes also run the worker journey.
