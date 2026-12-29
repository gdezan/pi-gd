# Usage and recovery

See provider limits and decide what happens to a conversation after a rate limit.

## Sub-features

- `stale`: Distinguish old data from a fresh reading.
- `cancel`: Schedule and cancel an automatic resume.
- `switch`: Continue on another model.
- `account`: Separate provider accounts.

## How to get to it (user POV)

Hover or tap the usage bars. On a limited conversation open its recovery controls to wait, cancel or change models.

## Driving it with Pi Roam

Preconditions: The test provider supplies usage samples and a reset time. The recovery cases start with a limited conversation.

- **stale.** `"$v" ui provider-usage/page "shows the age of stale limits"` — After a failed refresh, check the old sample still shows its age.
- **cancel.** `"$v" ui provider-usage/recovery-page "arms a resume at the reset"` — Expand the options, arm the resume and verify the waiting state clears on cancel.
- **switch.** `"$v" ui provider-usage/recovery-page "continues on another model"` — Check the resumed conversation uses the new model.
- **account.** `"$v" run provider-usage/tools "with its own sign-in"` — Check the returned limits belong to the selected provider.

## Gotchas

The sample does not report actual subscription usage. For subagent capacity during cooldown see [Orchestrate](orchestrate.md).
