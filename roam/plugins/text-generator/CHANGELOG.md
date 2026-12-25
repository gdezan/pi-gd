# Changelog

## [Unreleased]

- With gd-ui's Settings screen, Suggest the next prompt and Name new sessions are on its Common page.
- OpenCode's models can write names and other texts: a request now has the session ID OpenCode requires.
- Antigravity's models never write names, suggestions or commit words, as Google's terms require: the writer picker
  leaves them out, and another model writes. A session on one gets its suggestions from that model.
- On a phone with all plugins on, the suggested prompt shows again as grey text, and Regenerate session name is in
  the command menu.
- `TextWriter`: other plugins can have the text generator write a text.
- Next prompt suggestions come from the session's own model with the whole conversation, asked with T3 Code's
  instruction, not from the small model reading the last six messages. Their cost counts in the session.
- A suggestion is still there after the session's worker stopped.
- The server's log says for each answer whether a suggestion showed, and why not.

## [0.1.0]

- Session names, next prompt suggestions and Regenerate session name, with a model setting.
- Agent tools: read and change the settings, regenerate a session's name, read a suggested prompt.
