# Citations

Select text or code in a finished agent answer. Press **Comment** beside the selection. The editor shows the quote
above your comment. The passage stays highlighted while you write. Leave the comment empty to quote the passage alone.

This is a piece of [gd-ui](../README.md). Its switch is **Comment on a selection** in Settings → gd-ui; off, a selection
offers no Comment, and citations already in a draft or sent stay as they are.

| Control | Effect |
| --- | --- |
| Add to reply or Enter | Put one chip at the end of your draft. Keep reading to add more. |
| Shift+Enter | Start a new line in the comment. |
| Ctrl+Enter or ⌘+Enter | Add or update the chip and send **the whole draft** with Pi’s normal Send action. |
| Cancel or Escape | Discard the open edit. Clicking away does not discard changes. |
| Draft chip or pencil | Read the quote, edit its comment, then Save. |
| × on a draft chip | Remove that citation. |
| Sent chip | Read the quote and comment. Close with ×, Escape or a click outside. |

Closing an editor or preview returns focus to the chip that opened it, or to the message box if there is no longer a
visible chip. Adding a citation or saving an edit returns focus to the message box.

A chip shows the start of the comment, or the quote if there is no comment. The chip holds the complete pair in
Pi’s normal draft and then in the sent message. There is no separate comment history or link back to the source.

## Agent tools

Pi sends the quote as reference text and the comment as the person’s words, together in one mention per chip.
`gdezan__citations__sent__read({ entry })` reads all `{ quote, comment }` pairs in order from a sent entry of this
conversation, also while the switch is off. Get its number from `pi__context__tools__read` or
`pi__context__tools__search`. A missing entry, an entry from another conversation or one without citations returns `[]`. The context tools also read the original
answers. The agent can use the same words in its own replies.

## Limits

- The selection, editor and unsent draft belong to the person’s page. An agent cannot operate them or send as the
  person. The agent can read the full quote and comment after Send, not just the shortened label.
- Citations use the selected **rendered text**, not Markdown source. Select inside one finished answer. User messages,
  tool output and streaming answers do not offer Comment.
- Pi expands the first 20 mentions per message, including files. They share 200 KiB, at most 50 KiB each. The
  editor warns before adding a citation that would exceed those limits. A sent chip marked **!** did not reach the
  agent in full. Read its saved text with the tool above.
- Pi offers no hook for a passage selection. `citations/selection.tsx` relies on `data-attach-drop`,
  `data-transcript-answer` and `data-transcript-markdown`. `citations/chip.tsx` uses Elanor’s
  `data-chip-id` to distinguish identical copies in a draft and finds the message box via `data-attach-drop`,
  `data-composer` and `data-message` if the sent chip disappears.

## Test

In `roam/`, set `CHROMIUM_BIN` to the Chrome or Chromium executable, then run:

```sh
PI_ROAM_BROWSER_TESTS=1 PI_ROAM_SHOTS=/tmp/pi-roam-shots/ npm test -- "plugins/gd-ui/citations/test/*.test.ts"
```

The browser tests open the shop with gd-ui and a scripted model. The worker test checks the model input and calls
the read tool through Code Mode.
