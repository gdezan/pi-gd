# Ownership and change scope

Limit extension changes to local extension resources maintained in this project, such as
`extensions/pi-gd-ui/`. These are our source files, not externally installed extension packages. See
`package.json` and `manifest.json` for the resource declarations and external package list.

Pi Roam plugins in `roam/` are ours too. They run in Pi Roam, not in the terminal, and must not be
listed in `manifest.json` or `package.json`'s `pi.extensions`.

Externally installed extension packages are outside this project's change scope, even when gdezan
owns them. Installing or configuring a package here does not make its source a local resource.

Treat Pi core and every external package listed under `packages` in `manifest.json` as read-only. Do
not patch, fork, vendor, or replace them, including their installed copies or separate checkouts. If
a fix requires an external change, report the evidence and the upstream dependency instead of
implementing it here.

One exception is approved: `extensions/pi-gd-ui/chrome.ts` wraps methods of Pi's
`AssistantMessageComponent` and `UserMessageComponent` in memory to draw chat markers, because Pi
has no public hook for message rows. Keep that wrapping confined to that file and never edit
installed Pi files.

When diagnosing terminal corruption, distinguish our extension code from external writers. Attribute
the problem to Pi core only with a matching GitHub issue and local evidence; a stack trace appearing
in Pi's input area alone is not enough.
