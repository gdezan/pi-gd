# Provider usage

How much you have used of your model providers' subscription limits, in a small button beside Inbox, a piece of
[gd-ui](../README.md). Its switch is **Provider usage** in Settings → gd-ui. The button has one bar per
provider, for its most used limit; a bar turns amber at 85% used. Point at it, or tap it on a phone, for every limit: how much is
used, when it resets, and a line where even spending would be now.

It reads the limits as [T3 Code](https://github.com/pingdotgg/t3code) does, but never with Antigravity's credentials:

| Provider | Where its limits come from |
| --- | --- |
| Anthropic | `api.anthropic.com/api/oauth/usage`, with Pi's own Claude sign-in |
| OpenAI | The Codex CLI on the Pi's computer (`account/rateLimits/read`), with the CLI's sign-in |
| OpenCode Go | `opencode.ai/zen/go/v1/usage`, with Pi's own key |
| Antigravity | `agy usage --json` (agy 1.5.22 or newer) on the Pi's computer, with the CLI's sign-in: Gemini's limits, and Claude and GPT's |
| Any other, such as Radius | None: it is left out of the card |

It checks every 5 minutes while a page or an agent uses it, at once when a provider is added, and when you press the
button in the card. When a check fails, the last limits stay, with a note. It covers the providers that live in Pi, not
those of a single project.

## Agent tools

In a session's scripts, under `gdezan__provider_usage__usage__`:

| Tool | What a person does instead |
| --- | --- |
| `limits` | Points at the button and reads the card |
| `refresh` | Presses **Check again** in the card |

Both answer each provider's plan, limits (percent used, high or not, percent an even pace would have used, reset time), banked
reset credits, note and link, and when they were checked. They stay while the switch is off.

## Limits

- The button shows in gd-ui's sidebar, so with the Sidebar piece off there is no button either.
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
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chrome> npm test -- "plugins/gd-ui/provider-usage/test/*.test.ts"
```

The tests sign in through `roam/test/logins/`, a plugin of stand-in providers, and answer the usage addresses themselves. They
don't cover the Codex CLI, which would be the real one, and put a stand-in `agy` first on the PATH.
