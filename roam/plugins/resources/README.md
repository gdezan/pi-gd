# Machine resources

Sessions and their subagents take turns on what a machine has little of. An agent reserves it before it starts, and
releases it afterwards. The plugin adds this rule to the agents' prompt.

| Resource   | For                                                          | Held at once, at first |
| ---------- | ------------------------------------------------------------ | ---------------------- |
| `build`    | A build or a full test suite, Android builds excepted        | 1                      |
| `browser`  | A browser test run                                           | 3                      |
| `gpu`      | A GPU job                                                    | 1                      |
| `emulator` | An emulator or device session, with the Android builds in it | 1                      |

Each machine has its own queue and limits. A full queue on one leaves the others free.

## How it goes

- **In turn**: first come, first served, for each resource. One that waits for two resources keeps its place for both, so
  nobody passes it. Work that needs neither goes on.
- **Waiting**: `reserve` answers at once. An agent that has to wait does other work or ends its turn, and a message wakes
  it at its turn. No agent asks again and again.
- **One reservation**: a conversation has one at a time, for all it needs together. So two agents never each hold what
  the other waits for. A subagent has its own.
- **Taking back**: a reservation ends when its session is archived or removed, or its subagent is archived. One past its
  minutes ends once its agent no longer works. An agent that still works keeps it and is asked to renew or release. One
  that waits leaves the queue when a person stops its agent; an agent that only ended its turn stays in it. Pi looks at
  each agent right before its turn, and at least once a minute.
- **Promised messages**: an agent that was promised one, and whose minutes end before it comes, is told that its
  reservation is over. A stopped or archived agent is never woken.
- **Access**: a session that may no longer work on the machine loses its reservation there, held or waiting, and is told.
- **Restarts**: the queue is saved, and goes on when Pi is back.

## With `heavy`

`heavy` gives a machine one slot for an Android build or a device session. Where it is installed, in the PATH or in
`~/.local/bin`, its lock is the only one for that slot, and `emulator` takes it, whatever the limit says:

- A reservation gets the slot with `heavy hold`, so it waits for whoever has it outside Pi, and for enough memory. Whoever
  waits outside Pi with `heavy run --wait` waits for the reservation in the same way.
- Pi renews the slot while the reservation lasts, and gives it back at its end. The next one here gets its turn only once
  `heavy` confirmed that. Pi never ends a hold of someone else.
- After a restart, or while the machine can't be reached, a reservation reads `checking`: nothing is granted, renewed or
  announced until `heavy` confirms the slot. If someone else has it by then, the reservation ends and its agent is told to
  stop. If Pi stays away, `heavy` ends the slot by itself.
- Android builds outside a device session need no reservation: `heavy run` and `heavy auto` queue for the same slot, and
  stop and clean up a build that takes too long. Other builds never take that slot; they count as `build`.

## Which machine

The plugin never chooses one. An agent names the machine that its command runs on, or leaves it out for the one it works on:

- `heavy auto` chooses by itself: the remote builder when it answers, else this machine's queue.
- `heavy remote` runs an Android build on the builder (`HEAVY_REMOTE`, else `iss-wsl`) and queues in that machine's `heavy`.
- `heavy remote --no-slot` runs any other work there and queues nowhere, so the agent first reserves it on the builder.
  The builder has to be a machine of this Pi for that.

## Tools

In code mode, under `gdezan__resources__machines`. `machine` is a name or an id; left out, it is the one the agent works on.

| Tool         | What it does                                                                            |
| ------------ | --------------------------------------------------------------------------------------- |
| `reserve`    | Reserves `resources` for `minutes` (1 to 120), with a reason that every session can read |
| `renew`      | Gives the reservation more minutes, from now                                            |
| `release`    | Ends the reservation, or leaves the queue                                               |
| `status`     | Who holds and who waits, the limits, and what `heavy` says                              |
| `set_limits` | Changes how many of each may be held at once, 1 to 32                                   |

## Limits

- It asks agents to reserve. It does not stop a command that runs without a reservation.
- Apart from `heavy`'s slot, it knows only what was reserved here, not what another program uses.
- There is no page for people: ask an agent for the status, or to change a limit.
