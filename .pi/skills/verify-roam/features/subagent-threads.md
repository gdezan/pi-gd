# Subagent activity

Watch delegated work in the transcript, open a question and inspect a reviewer’s findings.

## Sub-features

- `progress`: Follow the run from start to answer.
- `question`: Open the waiting conversation.
- `review`: Inspect findings and source.

## How to get to it (user POV)

Open the activity pill above the composer or a subagent’s line in the transcript. Select the asking agent or open the review result.

## Driving it with Pi Roam

Preconditions: The test session starts fixture subagents and produces their replies, questions or review records.

- **progress.** `"$v" ui subagent-threads/lines "follows each subagent"` — Compare the status on the starting line with the final answer.
- **question.** `"$v" ui subagent-threads/pill "opens the one that asks"` — Check the active conversation belongs to the asking subagent.
- **review.** `"$v" ui subagent-threads/review "review's findings"` — Check four findings and the source opened from one.

## Gotchas

A finished subagent can run again. Check the new run rather than reading the previous answer as its current state.
