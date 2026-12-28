# Changelog

## [Unreleased]

- Another plugin can take the questions of an agent's own question tool in place of the person (`contract.worker.ts`).
- Another plugin can hold what an agent of another program is about to do by itself, before anyone is asked.
- `ask_user_question` takes `approval`, for a yes that only the person may give.
- Other plugins' requests can stand above the message box too (`contract.web.ts`).
- The card uses gd-ui's shared colors, and its main button is neutral.
- The agent's context moved from the card to the transcript, where it stays with the answer.
- The card no longer has a "Needs you" badge.

## [0.1.0]

- The `ask_user_question` tool: one to eight questions with options, several picks, previews and own words, answered in
  a card above the message box, in the Inbox or in the transcript.
