# Names and prompt suggestions

Generate a title for a new session and offer a suggestion without replacing a draft.

## Sub-features

- `generate`: Generate the first title and suggestion.
- `draft`: Protect typed text and restore the hint.
- `model`: Exclude incompatible writers.

## How to get to it (user POV)

Open Settings → Text generator. Send a first message, then look at the session list and empty composer. The session menu can request another title.

## Driving it with Pi Roam

Preconditions: The harness supplies a writer and session model. Start with no typed session name.

- **generate.** `"$v" run text-generator/writer "names a new session"` — Check the saved name and next prompt after the reply.
- **draft.** `"$v" ui text-generator/page "keeps the next prompt suggestion"` — Type, clear and open a menu. Check draft contents and hint visibility separately.
- **model.** `"$v" ui text-generator/page "offers no model that only holds"` — Check the writer picker, not the conversation model list.

## Gotchas

A model usable for conversation may not be a writer. Check persisted state separately from the grey suggestion text.
