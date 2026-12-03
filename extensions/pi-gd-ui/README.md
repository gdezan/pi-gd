# pi-gd-ui

Footer, transcript, and chat styling for Pi. The transcript and chat styling follow
[pi-polish](https://github.com/Pringled/pi-extensions/tree/main/packages/pi-polish) (MIT, © 2026
Thomas van Dongen).

## What it changes

- **Footer:** a powerline-style status bar with path, context, tokens, and model sections. Other
  extensions add sections through `Footer.registerSection()` in [`footer.ts`](footer.ts).
- **Tool rows:** consecutive reads, searches, shell commands, codemode scripts, MCP calls, and web
  calls fold into one line, such as `Read 2 files, searched 1 pattern · 1 failed`. A red `●` marks a
  failure. While calls run, a pulsing dot shows a timer and the current call. `Ctrl+O`, or a click
  on a group, opens a tree with each call and its output. Image reads and calls interrupted before
  they finished keep their own rows.
- **Edits and new files:** `● Update path` and `● Write path` rows show a diff preview with red and
  green bands, the changed words highlighted, and [Shiki](https://shiki.style) syntax colors (Dark+
  or Light+, following the Pi theme). Languages Shiki is not loaded for use Pi's own highlighter.
- **Other tools:** keep their own rendering, without Pi's colored box, behind a status dot.
- **Chat:** prompts show as one line starting with `❯`, replies start with `●`, and hidden thinking
  leaves no placeholder line. The editor shows a `❯` marker.
- **Working status:** an orange spinner and `Thinking… (12s · ↓ 1.2k tokens)` while Pi works, then
  `✻ Worked for 2s · done 1:05 AM` until the next turn.

## Commands

| Command            | Effect                                              |
| ------------------ | --------------------------------------------------- |
| `/footer`          | Toggle the custom footer; transcript styling stays. |
| `/footer-statuses` | Show or hide statuses from other extensions.        |
| `/footer-health`   | List recent footer section failures.                |

## Dependencies and compatibility

Shiki and `diff` are runtime dependencies pinned in [`package-lock.json`](package-lock.json). Setup
installs them with `npm ci`; for development, run `npm ci --prefix extensions/pi-gd-ui`.

The chat markers in [`chrome.ts`](chrome.ts) wrap methods of Pi's `AssistantMessageComponent` and
`UserMessageComponent` in memory, because Pi has no public hook for message rows. A Pi release that
changes those components can break the markers; everything else uses Pi's public extension API.

## Checks

```sh
npm run test:footer-render
npm run test:transcript-render
```
