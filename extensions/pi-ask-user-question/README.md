# Private ask-user-question extension

This package replaces `@juicesharp/rpiv-ask-user-question` in the local Pi installation. It is
included in the toolkit and can also be installed on its own with
`pi install ./extensions/pi-ask-user-question` from the repository root. Do not enable both copies
at the same time.

## Runtime behavior

- Registers the sequential `ask_user_question` tool.
- Prompts the agent to explain decision context and trade-offs before opening a questionnaire, and
  to make each question self-contained.
- Accepts an optional top-level `context` argument with the findings, recommendation, and
  trade-offs. The dialog shows it above the questions, the chat transcript shows it under the tool
  call, and RPC hosts such as T3 Code get it as a notification.
- Blocks an `ask_user_question` call that has neither `context` nor visible text in its assistant
  message. Claude models often draft their explanation inside thinking, which the user cannot see;
  the rejection tells the agent to retry with `context`.
- Supports one to eight questions, single-select, multi-select, freeform answers, explicit Skip,
  review/submit for multi-question prompts, and RPC dialogs.
- In RPC hosts, single-select questions use the dialog format of
  `@juicesharp/rpiv-ask-user-question`, so T3 Code shows them as native question cards with a
  custom-answer box. In RPC hosts, typing "Skip" skips a question. Multi-select questions are a text
  input where the user types option numbers, because Pi's RPC dialogs have no multi-select.
- Supports the optional fields Claude Code's AskUserQuestion has: `description` on a question
  (helper text under it) and `preview` on an option of a single-select question (a diagram, mockup,
  code snippet, or config example). The terminal dialog shows the highlighted option's preview in a
  box beside the options, or below them in narrow panes. RPC hosts get previews in the select title,
  the format T3 Code displays, and descriptions as a notification.
- Emits `herdr:blocked` while a questionnaire is waiting for input and clears it in `finally`.
- Escape cancels the entire questionnaire and returns a terminating tool result.
- Uses runtime validation with repairable field paths and generous safety limits rather than
  presentation-length schema limits.
- Registers `/answer`, which extracts questions from the latest eligible assistant message using the
  active session model at its lowest supported reasoning level, then immediately sends the collected
  answers as a user message.

## Optional configuration

Create `~/.pi/agent/ask-user-question.json`:

```json
{
  "collapseKey": "ctrl+]",
  "promptSnippet": "Ask the user structured questions when decisions are needed",
  "promptGuidelines": ["Use ask_user_question when requirements are ambiguous."]
}
```

Set `collapseKey` to `"off"` to disable the overlay toggle.
