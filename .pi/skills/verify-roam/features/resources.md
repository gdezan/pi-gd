# Machine resources

Agents reserve limited machine resources. Waiting work gets a turn after release.

## Sub-features

- `turns`: Reserve, wait, cancel and release.
- `fairness`: Keep other resources free.
- `restart`: Recover emulator reservations.

## How to get to it (user POV)

From an agent use `gdezan__resources__machines__reserve`, `status` and `release`. The notification goes to the waiting conversation.

## Driving it with Pi Roam

Preconditions: Use the test queue and its fixture machines. For a slot check the fixture must support heavy.

- **turns.** `"$v" run resources/queue "lets threads share a limited browser pool"` — The waiting thread wakes on release; a cancelled request never gets the slot.
- **fairness.** `"$v" run resources/queue "lets nobody pass one that waits"` — Check queue order without blocking independent machines.
- **restart.** `"$v" run resources/queue "shows no grant as held after a restart"` — Check that the reservation waits for fresh confirmation.

## Gotchas

These are simulated reservations. Do not modify real capacity or claim a device. A skipped heavy fixture is not proof of recovery.
