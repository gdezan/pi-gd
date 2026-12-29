# Decision cards

Answer an agent with one choice, several choices or your own words. Dismissal is different from an answer.

## Sub-features

- `key`: Choose by number.
- `multiple`: Navigate a multi-question card.
- `dismiss`: Dismiss without selecting.
- `stop`: Stop the requesting turn.

## How to get to it (user POV)

Use the card above the composer. The command **Answer the agent’s question** focuses it. Pending requests also appear in Inbox.

## Driving it with Pi Roam

Preconditions: The fixture sends a model request to the signed-in test person. Agents cannot answer for a person.

- **key.** `"$v" ui questions/card "answers one question with its number key"` — Press the number and check focus returns after sending.
- **multiple.** `"$v" ui questions/card "asks several, takes several picks"` — Check the submitted selections and free text, not just the highlighted buttons.
- **dismiss.** `"$v" run questions/ask "when the person dismisses"` — Check the model receives a dismissal rather than a fabricated choice.
- **stop.** `"$v" run questions/ask "withdraws the questions"` — Confirm the request no longer waits for an answer.

## Gotchas

An Inbox or command-menu change needs its own route exercised. A keyboard answer only proves the card path.
