# Changelog

## [0.1.0]

- Agents reserve builds, browser tests, GPU jobs and emulators on a machine before they start them. They wait in one fair
  queue across all sessions, and a message wakes them at their turn.
- Emulator and device sessions take the slot of the machine's `heavy` command, so work outside Pi counts too. Android
  builds keep to `heavy` itself.
- What an archived session or an agent past its minutes left goes to the next.
