# Provider usage

How much you have used of your model providers' subscription limits, and what to do when a limit stops a conversation.
The plugin works with or without [gd-ui](../gd-ui/README.md).

## The usage button

A small button with one bar per provider, for its most used limit; a bar turns amber at 85% used. Point at it, or tap it
on a phone, for every limit: how much is used, when it resets, and a line where even spending would be now.

With gd-ui it stands beside Inbox in the sidebar's foot. Without gd-ui, or with its Sidebar piece off, it stands in the
title bar.

When conversations wait to resume, the button carries a small dot (quiet, or warm when a wait is long or blocked) and
its accessible label adds the count, such as `1 paused`. The card opens with a **Paused for reset** section, grouped by
provider: the provider, how many conversations wait, the earliest reset time, and a warm note for a long wait or a
blocked wait. Each group has **Resume all** and **Cancel all** buttons; when more than one provider has paused
conversations, the section also offers them for all providers.

The plugin publishes these waits and the shared provider cooldowns on `UsageRecoverySlot`, so other plugins can read
them without holding the usage thing.

## When a limit stops a conversation

A shelf shows on the message box of a conversation whose run failed at a usage limit or a rate limit. It says when the
limit resets and counts down to it. Auto-resume is **on by default**, so the shelf arrives armed as **Resuming** and
counts down to the automatic continuation. Its button does the next step:

- **Cancel:** takes auto-resume back, and keeps the default from arming that failure again. The shelf then offers
  **Resume at reset**.
- **Resume at reset:** Pi sends "Continue where you left off." once the limit resets. The shelf then says **Resuming**.
- **Resume now** or **Retry now:** sends the message at once, when the reset has passed or none is named. It cancels
  what was set.

Two warm states stand out on the shelf:

- **Long wait** (`data-long-wait`): the wait is over six hours, such as a multi-day weekly limit. The shelf keeps
  **Resuming** and its reset time, and adds a gentle hint: **Long wait · switch model to continue now**.
- **Paused after retries** (`data-blocked`): Pi already tried to continue after the reset and hit a limit again through
  its backoff retries. The shelf says **Paused after retries**, its main button becomes **Retry now**, and the unfolded
  shelf offers **Cancel**.

Press the line to unfold the shelf. It then shows the provider's limits and a few other models, with how much is left at
their providers. What is left counts only the limits that apply to that model: Antigravity keeps Gemini apart from
Claude and GPT, and Anthropic has weekly limits for single models. A press on a model switches the conversation to it
and continues there. When two or more conversations are paused on that provider, a **Switch all N paused** checkbox
appears beside **Continue on another model**: with it checked, a model press switches every paused conversation on
that provider to that model and continues them. While the models load, the shelf says so. If Pi cannot list them, it
shows the error or the reason they are unavailable. An empty list says no other model is offered. At its foot are the
**Auto-resume after limits** switch, **Resume now** (or **Cancel** when blocked) and **Raw error**, the provider's own
words.

**Resume after usage limits** in the plugin's Settings, or **Auto-resume after limits** on the shelf, controls the
same switch. It is on at first and arms every conversation that a limit stops, subagents too, for the whole Pi. Where
no reset is known yet, it arms the conversation once a later reading tells it. Resuming runs on the server, so no page
must be open.

### Coordinated resumes and shared cooldowns

A confirmed limit sets a shared provider cooldown, so other conversations on the same provider try their failure against
it too. When several conversations wait for the same provider's reset, Pi resumes one as a probe first; once the probe
settles without hitting the limit again, the rest are released one second apart. A continuation that hits a limit again
is retried after 2, then 5, then 15 minutes, and then marked blocked for a person to retry.

### Calm transcript notices

Pi tries a failed answer again several times, and the transcript keeps a negative notice for each try. Where they are
retries of the same limit, the plugin treats the whole consecutive cluster of failure notices (`fail:` and `rf:` rows)
as one limit cluster. Cluster matching normalizes per-request ids, uses the real usage readings and shared cooldowns,
and propagates a confirmed limit to every retry in the cluster.

- While the composer shelf is open, every notice of that active cluster is hidden: the shelf above the composer says
  the same and holds **Raw error**.
- After the conversation resumes, in history, or for a read-only viewer with no shelf, the cluster collapses to one
  compact, muted row reading **Paused at usage limit**. Hover it, or press it, to see the raw error below the label.
  Earlier tries of the cluster are hidden.

Notices of other failures stay as they are.

## Where the limits come from

It reads them as [T3 Code](https://github.com/pingdotgg/t3code) does, but never with Antigravity's credentials:

| Provider | Where its limits come from |
| --- | --- |
| Anthropic | `api.anthropic.com/api/oauth/usage`, with Pi's own Claude sign-in |
| OpenAI | The Codex CLI on the Pi's computer (`account/rateLimits/read`), with the CLI's sign-in |
| OpenCode Go | `opencode.ai/zen/go/v1/usage`, with Pi's own key |
| Antigravity | `agy usage --json` (agy 1.5.22 or newer) on the Pi's computer, with the CLI's sign-in: Gemini's limits, and Claude and GPT's |
| Any other, such as Radius | None: it is left out of the card |

It checks every 5 minutes while a page or an agent uses it, at once when a provider is added, and when you press the
button in the card. A failed run that may be at a limit asks for one check, and so does unfolding the shelf. When a
check fails temporarily, the card and the shelf mark that provider's last limits **Stale** and show their age and the
reason. The card's footer gives the time of the last check, even if it failed. It covers the providers that live in Pi,
not those of a single project.

## Agent tools

In `get_usage`, `limits` and `refresh`, `checkedAt` is when the latest check finished. Each provider's `sampledAt` is
when its figures were last read successfully (ISO time, or `null` if there is no sample). `stale` is true when a
failed check left those figures in place. `note` says why.

In a session's scripts, under `gdezan__provider_usage__usage__`:

| Tool | What it does |
| --- | --- |
| `get_usage` | What is left of the calling agent's own allowance, and of every provider |
| `limits` | Every provider's plan, limits, reset times, banked reset credits, note and link, and when they were checked |
| `refresh` | Checks every provider now, then answers as `limits` |
| `recovery_status` | Whether auto-resume is on (on by default), active shared `cooldowns`, what is set to resume (with `longWait`, `blocked`, `attempts`, `isSubagent`), and each conversation of the agent's session that a limit stopped: the failure's words and model, its reset and where that comes from, and whether it can be set |
| `set_auto_resume_default` | Turns **Resume after usage limits** on or off |
| `arm_auto_resume` | Sets a conversation of the agent's session to resume at a reset |
| `cancel_auto_resume` | Cancels it, and keeps the default from setting it again for the same failure |
| `resume_now` | Continues a stopped conversation of the agent's session now, also on another model |
| `resume_all` | Continues all armed conversations the caller can reach now, optionally only one `provider`'s, optionally switching them to `model` |
| `cancel_all_auto_resume` | Cancels auto-resume for all armed conversations the caller can reach, optionally only one `provider`'s |

Each control and value on screen, and the tool that does or reads the same:

| What a person sees or does | Tool |
| --- | --- |
| The button's bars, and the card's providers, plans, limits, reset times, even pace, credits, notes, links, check time, stale marker and sample age | `limits`, `get_usage` |
| The button's paused dot and `N paused` label, and the card's **Paused for reset** summary (provider, count, earliest reset, long wait, blocked, shared cooldowns) | `recovery_status` |
| **Resume all** in the card, for one provider or all | `resume_all` with `provider` when one provider's |
| **Cancel all** in the card, for one provider or all | `cancel_all_auto_resume` with `provider` when one provider's |
| **Check again** in the card | `refresh` |
| The shelf's kind of limit, reset time and countdown, **Long wait**, **Paused after retries**, and **Raw error** | `recovery_status` |
| The shelf says **Resuming**, and the time it resumes | `recovery_status` |
| **Resume at reset** | `arm_auto_resume` with the reset time |
| **Cancel** | `cancel_auto_resume` |
| **Resume now**, **Retry now** | `resume_now` |
| The shelf's limits of the current provider, stale marker and sample age | `get_usage`, `limits` |
| The other models, their availability and how much is left for them | `pi__providers__model_provider__models`, `limits` |
| A press on a model | `resume_now` with `model` |
| **Switch all N paused** and a press on a model | `resume_all` with `provider` and `model` |
| **Resume now** and a model press, in another session | `pi__sessions__session__configure` with `session`, then a message with `pi__agent_to_agent__messages__send` |
| **Auto-resume after limits**, **Resume after usage limits** | `set_auto_resume_default`, read with `recovery_status` |

Unfolding the shelf, **Raw error**, the calm notice and its raw detail change only what is on screen.

## After T3 Code

| Part | T3 Code file |
| --- | --- |
| Sample time per provider | `packages/contracts/src/providerUsageLimits.ts` |
| The arithmetic of a limit and even pace | `packages/shared/src/usageLimits.ts` |
| Reading each provider | `cliproxyApi.ts`, `claudeUsageLimits.ts`, `claudeResetCredits.ts`, `antigravityUsageLimits.ts`, provider-opencode's `usageLimits.ts` |
| Telling a limit from another failure, and its reset | `AntigravityTurnOutcome.ts`, `codexUsageLimits.ts`, provider-opencode's `adapter.ts`, `usageLimitRecovery.ts` |
| Auto-resume on the server | `apps/server/src/orchestration-v2/usageLimitRecovery.ts`, `UsageLimitRecoveryWorker.ts` |
| The notice, its words and buttons | `apps/web/src/components/chat/UsageLimitRecoveryBanner.tsx` |
| The setting and its words | `apps/web/src/components/settings/SettingsPanels.tsx` |

Differences:

- Pi keeps the last reading on a temporary failure, so it shows its age separately from the time of the latest check.
- The notice is one line on the message box that unfolds, not an item of a banner stack. While the shelf is open,
  the transcript's own limit notices are hidden; after the conversation resumes they collapse to one muted row.
- Auto-resume is on by default, and the shelf adds a warm **Long wait** hint, a **Paused after retries** state, a
  **Switch all N paused** toggle, and the usage card's **Paused for reset** summary with **Resume all** and
  **Cancel all**.
- Resuming is coordinated per provider: a confirmed limit sets a shared cooldown, all conversations due on one provider
  resume one probe first and then the rest one second apart, and a refused continuation backs off (2, 5, 15 minutes)
  before it is marked blocked for a person to retry. T3 Code resumes each conversation by itself, without a shared
  cooldown or backoff.
- **Cancel** stands for T3 Code's **Cancel auto-resume**: the line has room for one short word.
- The unfolded shelf adds the limits, the other models, **Resume now** and the provider's error. They answer what to do
  meanwhile without a second screen.
- There is no **Snooze until reset**: snoozing is gd-ui's, and this plugin works without it.
- There is no separate notice for ChatGPT's own limit: Pi Roam hands on a failure as text alone.
- A failed change says so on the shelf, not in a toast.

## Limits

- Pi Roam's `ServerInput` can't say "only if the conversation is idle". The server checks that the run is still failed
  just before it sends; a message a person sends in that moment is answered first, then the continuation.
- The server can't arm a reset more than 24 hours in the past.
- With the default on, Pi looks at the sessions used in the last 32 days.
- A stopped conversation can't call a tool, so another agent does it. `arm_auto_resume`, `cancel_auto_resume` and
  `resume_now` reach only the conversations of the agent's own session, and `recovery_status` lists the stopped ones of
  that session only. `resume_all` and `cancel_all_auto_resume` skip conversations the caller may not resume or
  configure.
- The shelf's buttons need the right to change auto-resume (Editor of Pi) and Send in the session; a model press also
  needs Configure in the session. The usage card's **Resume all** and **Cancel all** need that same edit right and are
  disabled otherwise.
- The shelf needs the message box, so someone who may only read a session has no shelf; the transcript calmer still
  collapses the cluster to one muted **Paused at usage limit** row.
- A plain "429" with no words about a limit and no reset time is recognized while a real usage reading, a shared
  cooldown, or another retry in the same cluster confirms it. After a full page reload with none of those left, it shows
  as an ordinary failure notice.
- Pi's ChatGPT sign-in can't read limits, so OpenAI's are those of the account the Codex CLI is signed in to. If that is
  another account than Pi's, so are the limits. Without the CLI, the card links to ChatGPT's usage page.
- An Anthropic or OpenAI API key has no subscription limits to show.
- Antigravity's limits are those of the account `agy` is signed in to. When `agy` is missing or signed out, the card says
  so. Pi never reads or copies its login.
- Banked reset credits are shown, not spent: use them in Claude or ChatGPT.
- The addresses are the ones the providers' own apps use. They are not documented and may change.

## Work on it

The commands for every plugin are in the repo's `README.md`, under "Pi Roam plugins". To run these tests alone, in
`roam/`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/provider-usage/test/*.test.ts"
```

The tests sign in through `roam/test/logins/`, a plugin of stand-in providers, and answer the usage addresses themselves.
The shelf's tests use `roam/test/limited/`, a provider whose every answer fails at its usage limit. They don't cover the
Codex CLI, which would be the real one, and put a stand-in `agy` first on the PATH.
