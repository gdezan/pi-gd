# Persistent reasoning

Choose extra reasoning for a supported session without changing its helpers.

## Sub-features

- `picker`: Select Persistent before the first message.
- `roles`: Keep the conversation choice separate.
- `deadline`: Keep the turn budget across tools.

## How to get to it (user POV)

On the start screen or in the composer choose GPT-6.3 Astra with ChatGPT sign-in. Select Persistent after max in the thinking menu.

## Driving it with Pi Roam

Preconditions: The fixture provides a matching sign-in and model. Do not change the current session’s provider.

- **picker.** `"$v" ui persistent/page "offers Persistent last"` — Check the selected level on the start screen and in the session.
- **roles.** `"$v" ui persistent/page "in the pickers of its roles"` — Changing a helper level leaves Persistent on the session.
- **deadline.** `"$v" run persistent/agent "keeps one deadline"` — Check the tool call does not reset the deadline and the level survives a worker restart.

## Gotchas

An ordinary reasoning level switches Persistent off. Missing support is distinct from a failed settings read.
