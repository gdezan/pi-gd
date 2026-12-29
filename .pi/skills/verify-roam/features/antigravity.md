# Antigravity

Follow a Gemini turn and answer a command or file approval without losing the session.

## Sub-features

- `approve`: Handle a command and an edit.
- `display`: See requests and outcomes.
- `chief`: Answer from the lead session.

## How to get to it (user POV)

Choose Antigravity in the model picker. Requests appear above the composer and the results in the transcript. A Chief thread routes its question through Chief.

## Driving it with Pi Roam

Preconditions: The test CLI supplies approval requests. No Google sign-in or paid model is needed.

- **approve.** `"$v" run antigravity/turns "asks before a command and an edit"` — Check approval arrives before each effect and the transcript records the answer.
- **display.** `"$v" ui antigravity/page "asks above the message box for a command"` — Allow both requests, then read the changed file.
- **chief.** `"$v" run antigravity/chief "takes agy"` — Check each answer reaches the CLI exactly once.

## Gotchas

These paths exercise Pi, not the live agy service. Avoid the real provider suite for UI or routing changes.
