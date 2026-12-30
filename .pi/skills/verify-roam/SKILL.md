---
name: verify-roam
description: Verify a Pi Roam plugin change in pi-gd. Choose local browser, agent or server journeys by changed behavior, including plugin handoffs and storage upgrades.
---

# Verify Pi Roam plugins

Read [the index](features/README.md), then only the maps for the behavior that changed. Name the
observable failure each selected journey would catch. A folder in the diff is not a reason to run
its suite. Include a caller when its contract changes, not every plugin it imports.

## Launch

From the checkout root on Linux, set `v=.pi/skills/verify-roam/verify`. Run `"$v" doctor`.
If dependencies are missing, use `node scripts/setup-worktree.mjs roam` once and repeat the doctor.
Use the checkout's pinned Node, Git and local Chrome. No production login, server or Apply is needed.

Each `ui` or `run` command below launches its own disposable instance through `roam/package.json`.
Pi's harness opens the project, runs migrations and seeds that journey's data. The first expected
screen or tool result in the map proves readiness. A listening socket does not. Never point a test
at the person's Pi. Check `free -h` before UI work.

## Doctor

`"$v" doctor` checks the installed Roam tools and prints Node, Chrome and the checkout revision.
Set `CHROMIUM_BIN` if local Chrome isn't at `/opt/google/chrome/chrome`. If the test opens the wrong
view, inspect the first failed wait and its screenshot before retrying. Check `git status -sb` for
local edits when comparing evidence from two revisions.

## Drive

For example, to verify the first write in Tickets:

```sh
v=.pi/skills/verify-roam/verify
"$v" ui tickets/page 'shows the first settings and tickets'
```

`ui` enables headless Chrome. `run` exercises a non-browser case. The second argument selects
`roam/plugins/<plugin>[/area]/test/<file>.test.ts`. The last is a literal, distinctive title fragment.
Check the printed test names. If nothing matches or a case skips, fix the selection or prerequisite.
When a map lacks the relevant case, find it in the plugin's tests and add the verified path. For a
new behavior, drive it through the actual UI or agent tool before documenting the result.

## Performance

Run `"$v" performance` for the full set or pass repository-relative paths to select affected
journeys. Pre-push passes the changed paths. Keep the measurements in each run log.

- Storage. Edit 60 tickets on a 150-ticket board. Count bytes and full copies in both Chief and
  Tickets. Check that unchanged saves write nothing and the boards survive a restart.
- Network. Reload conversations on desktop and phone and open a linked session. Each must
  receive less than 256 KiB of WebSocket data before requesting details. Check the markers too.
  Unrelated details must stay off the connection even when their text is short.
- Worker restart. Add entries after a checkpoint. Read the new lines without fetching saved
  history. Request an earlier report and verify the full text.
- Worktrees. Check one folder locally. Verify that no GitHub lookup runs for its status.

## Evidence

Both `npm test` and this skill print `Evidence:` followed by a new directory under `PI_ROAM_SHOTS`
(default `/tmp/pi-roam-shots/`). Keep `run.log` (revision, invocation, TAP
assertions and result) and the journey's screenshots there. Report the action, the state before and
after, and the independent read that proves any side effect. For UI changes inspect and show the
screenshots. If a journey lacks visual proof, capture the action and result with its browser's
`screenshot` helper before claiming visual verification. A fixture provider proves Pi's handling,
not a live provider call. Report any untested entry point and why.

## Cleanup

The harness closes its own pages, servers and workspaces. The launcher removes only its private
scratch directory on exit, including failure. Check the printed evidence directory after exit.
No shared server, global cache or other session's files need cleanup.
