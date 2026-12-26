# Provider usage

How much you have used of your model providers' subscription limits, and what to do when a limit stops a conversation.
The plugin works with or without [gd-ui](../gd-ui/README.md).

## The usage button

A small button with one bar per provider, for its most used limit; a bar turns amber at 85% used. Point at it, or tap it
on a phone, for every limit: how much is used, when it resets, and a line where even spending would be now.

With gd-ui it stands beside Inbox in the sidebar's foot. Without gd-ui, or with its Sidebar piece off, it stands in the
title bar.

## When a limit stops a conversation

A shelf shows on the message box of a conversation whose run failed at a usage limit or a rate limit. It says when the
limit resets and counts down to it. Its button does the next step:

- **Resume at reset:** Pi sends "Continue where you left off." once the limit resets. The shelf then says **Resuming**.
- **Cancel:** takes that back.
- **Resume now** or **Retry now:** sends the message at once, when the reset has passed or none is named. It cancels
  what was set.

Press the line to unfold the shelf. It then shows the provider's limits and a few other models, with how much is left at
their providers. What is left counts only the limits that apply to that model: Antigravity keeps Gemini apart from
Claude and GPT, and Anthropic has weekly limits for single models. A press on a model switches the conversation to it
and continues there. While the models load, the shelf says so. If Pi cannot list them, it shows the error or the
reason they are unavailable. An empty list says no other model is offered. At its foot are the
**Auto-resume after limits** switch, **Resume now** and **Raw error**, the provider's own words.

**Resume after usage limits** in the plugin's Settings, the same switch, arms every conversation that a limit stops,
subagents too, for the whole Pi. Where no reset is known yet, it arms the conversation once a later reading tells it. It
is off at first. Resuming runs on the server, so no page must be open.

Pi tries a failed answer again several times, and the transcript keeps a red notice for each try. Where they are of a
limit, the plugin shows one calm notice instead, the last. Notices of other failures stay as they are.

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
| `recovery_status` | Whether auto-resume is on, what is set to resume, and each conversation of the agent's session that a limit stopped: the failure's words and model, its reset and where that comes from, and whether it can be set |
| `set_auto_resume_default` | Turns **Resume after usage limits** on or off |
| `arm_auto_resume` | Sets a conversation of the agent's session to resume at a reset |
| `cancel_auto_resume` | Cancels it, and keeps the default from setting it again for the same failure |
| `resume_now` | Continues a stopped conversation of the agent's session now, also on another model |

Each control and value on screen, and the tool that does or reads the same:

| What a person sees or does | Tool |
| --- | --- |
| The button's bars, and the card's providers, plans, limits, reset times, even pace, credits, notes, links, check time, stale marker and sample age | `limits`, `get_usage` |
| **Check again** in the card | `refresh` |
| The shelf's kind of limit, reset time and countdown, and **Raw error** | `recovery_status` |
| The shelf says **Resuming**, and the time it resumes | `recovery_status` |
| **Resume at reset** | `arm_auto_resume` with the reset time |
| **Cancel** | `cancel_auto_resume` |
| **Resume now**, **Retry now** | `resume_now` |
| The shelf's limits of the current provider, stale marker and sample age | `get_usage` |
| The other models, their availability and how much is left for them | `pi__providers__model_provider__models`, `limits` |
| A press on a model | `resume_now` with `model` |
| **Resume now** and a model press, in another session | `pi__sessions__session__configure` with `session`, then a message with `pi__agent_to_agent__messages__send` |
| **Auto-resume after limits**, **Resume after usage limits** | `set_auto_resume_default`, read with `recovery_status` |

Unfolding the shelf, **Raw error** and the calm notice change only what is on screen.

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
- The notice is one line on the message box that unfolds, not an item of a banner stack.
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
  that session only.
- The shelf's buttons need the right to change auto-resume (Editor of Pi) and Send in the session; a model press also
  needs Configure in the session.
- The shelf needs the message box, so someone who may only read a session has none, and sees the red notices.
- Only the provider's figures show that a plain "429" with no reset time was a limit. After you reopen a conversation
  that went on, such a notice is red again.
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
