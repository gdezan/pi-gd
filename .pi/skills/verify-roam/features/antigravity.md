# Antigravity

Follow a Gemini turn and answer a command or file approval without losing the session.

## Sub-features

- `approve`: Handle a command and an edit.
- `remote`: Move a session to another machine and keep approvals and Pi tools.
- `display`: See requests and outcomes.
- `chief`: Answer from the lead session.

## How to get to it (user POV)

Choose Antigravity in the model picker. Requests appear above the composer and the results in the transcript. A Chief thread routes its question through Chief.

## Driving it with Pi Roam

Preconditions: The test CLI supplies approval requests. No Google sign-in or paid model is needed.

- **approve.** `"$v" run antigravity/turns "asks before a command and an edit"` — Check approval arrives before each effect and the transcript records the answer.
- **remote.** `"$v" run antigravity/turns "runs on Desk"` — Move to Desk at the same path. Check that agy gets a new session ID. The remote relay must answer concurrent calls and reject bad credentials, origins, hosts and oversized bodies. Check the command waits, an ordinary edit succeeds, a setup edit waits, and a refusal in the target log stops the turn. `"$v" run antigravity/turns "without a working environment"` must send no prompts. `npm test -- plugins/antigravity/test/windows.test.ts` from `roam/` checks Windows paths and hook proof without a Windows host.
- **display.** `"$v" ui antigravity/page "asks above the message box for a command"` — Allow both requests, then read the changed file.
- **chief.** `"$v" run antigravity/chief "takes agy"` — Check each answer reaches the CLI exactly once.

## Gotchas

These paths exercise Pi, not the live agy service. Avoid the real provider suite for UI or routing changes.
