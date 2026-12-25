# Changelog

## [Unreleased]

- A step in a chat reads as Pi's own does ("Ran npm test", "Read gaps.ts"), without "Antigravity" in front. The line of a
  folded run still says Antigravity, as do the approval cards.
- A search of Pi's tools says what it looked for.
- A refused or failed step reads "Tried to run", "Tried to edit" and so on; "refused" or "exit 1" at the row's end says
  which.
- A command no longer shows twice on its step's line.
- Gemini edits files itself in orchestration mode too, as `orchestrate` now lets every model do; the approval setting
  still decides.
- A refusal no longer ends the turn with "did this without asking" when agy had planned more actions in the same step.
  Those never ran, and their steps say so.

## [0.1.0]

- Gemini through Google's Antigravity CLI: its work as cards, its questions above the message box, Pi's tools over MCP,
  and switching to and from other models.
