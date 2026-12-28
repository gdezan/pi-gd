# Ownership and change scope

Limit extension changes to local extension resources maintained in this project, such as
`extensions/pi-gd-ui/`. These are our source files, not externally installed extension packages. See
`package.json` and `manifest.json` for the resource declarations and external package list.

Pi Roam plugins in `roam/plugins/` are ours too. They run in Pi Roam, not in the terminal, and must
not be listed in `manifest.json` or `package.json`'s `pi.extensions`.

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

# Building Pi Roam plugins

Every plugin in `roam/plugins/` has agent parity: whatever a person can do or see in its UI, an
agent can do or read with a tool. If a person can click a star to favorite a model, an agent has a
tool that adds, removes and lists favorites. This applies to new plugins and to every control added
to an existing one.

A feature that only changes how Pi looks is a piece of `gd-ui`, not a plugin of its own. A merged
feature keeps the plugin name its data was saved under.

- **T3 Code:** Many features here also exist in T3 Code, and its source is public:
  <https://github.com/pingdotgg/t3code>. Before you design or fix a feature, clone that repository
  and search it for the feature. When T3 Code has it, port it: the same behavior, prompts and edge
  cases, and a design as close as Pi Roam allows. In your report, name the T3 Code files you
  followed, and each difference with its reason.
- **Storage:** Decide this first. Keep state that a person can change in a thing
  (`plugin.thing(...)`), with the ticks that let agents read and change it. Pi Roam preferences
  (`plugin.preference(...)`) refuse agents, so a feature stored there can never have a tool.
- **One implementation:** The UI and the tool call the same method, so they cannot drift apart.
- **Look:** Before you draw or restyle UI in any plugin, read `roam/plugins/gd-ui/docs/look.md`: the
  shared colors, the 4-unit spacing scale and Elanor fallbacks, touch rules, the panel, the neutral
  main button, and affectUI as the reference for new shapes. Check live `gd-ui` text sizes via
  `gdezan__gd_ui__look__config` when verifying touch or text-scaled layouts.
- **Host controls & design:** Use Pi Roam and Elanor controls (`TitleRow`, `RowList`/`CheckRow`/
  `PickRow`/`ValueRow`, `SearchField`, `SegmentedControl`, `Field`, `Button`/`IconButton`,
  `ConfirmPopover`/`ConfirmSheet`, `ErrorLine`/`NotAvailable`/`EmptyState`, Pi's `Menu`/`Popover`
  wrappers) and semantic host tokens (`--semantic-*` or `--gd-*`) before hand-rolling UI; omit a
  repeated pane heading when the tab or phone strip already names it. Consult
  <https://rcarmo.github.io/pi-roam-plugins/design/> when choosing controls or pane UX (its
  catalogue-website palette and Mosaic icons do not apply to plugin panes, and our Storage rule
  overrides preferences).
- **State, drafts & focus:** Keep pane opening side-effect-free. Separate local drafts from saved
  state, check `useAction` results before clearing drafts or advancing, and render distinct
  loading, empty, refused, and stale-sample states (preserve `useSessionModels` `failed` and
  `unavailable` instead of showing endless loading). Confirm destructive actions, return focus to
  the trigger or next row/heading after removal, give every icon button a translated `aria-label`,
  and mark read-only pane text `data-selectable`.
- **Facets & metadata:** Keep web, worker, and server import graphs separate, set a distinct
  non-`shapes` Material icon in `plugin.json`, and keep plugin `README.md` pure text Markdown (no
  raw `<svg>`, `data:`, or external image URLs).
- **Tools:** Declare them with `thingTools` in the plugin's `worker.ts`. Before you write one, read
  "I want an agent tool for my kind" and "I want to test an agent tool" in Pi Roam's recipes: doc
  `pi:recipes`, or `docs/recipes.md` in the installed `@earendil-works/pi-roam` package.
- **Shared checkout:** Several sessions edit `roam/` at once. Deploy and format only the plugins you
  changed, by name. Build a prototype in a folder of its own outside this repository, and delete
  only that folder.
- **Delivery:** Unless gdezan asks otherwise, finish requested plugin changes without another
  confirmation. After checks pass, commit the task's changes, push `main`, deploy the affected
  plugins, apply them in Pi Roam and verify that they loaded. Leave unrelated work untouched.
- **UI tests:** Open the shop of `roam/test/shop.ts`, a project as untidy as a real one, and call
  `assertButtonsReached` of `roam/test/pointer.ts` on every kind of row that has buttons.
- **Browser test runs:** While you work, run one test by name, in `roam/`. When the change is
  complete, run the files that cover it once, all in one `npm test` command. It runs three files at
  a time, which 4 GB of available memory is enough for. Never loop over files one by one, also where
  a general rule says to cap parallelism.

  ```sh
  mkdir -p ~/.cache/gd-test-tmp
  TMPDIR=~/.cache/gd-test-tmp PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/opt/google/chrome/chrome npm test -- \
    [--test-name-pattern="<title>"] <file> <file>...
  ```

  A test takes 10 to 35 seconds and is stopped after 60. Re-run only the failed tests, by name.
  `TMPDIR` is on the checkout's disk because the Git tests hard-link into it. Screenshots land in
  `/tmp/pi-roam-shots/` (override with `PI_ROAM_SHOTS`).
- **Show UI work first:** Send gdezan the screenshots as soon as the design is in place, before the
  final test run. If checks will take more than five minutes, say so and why before you start them.
- **Done:** List every control and every value the UI shows, and match each one to a tool. Each tool
  has a test that calls it as an agent does: through `testHarness`, or a real session on a
  `testServer` when the tool reaches a session's worker. The plugin's README lists its tools.

State of the view itself, such as an open menu or the scroll position, needs no tool. If Pi Roam
reserves an action for people, such as a sign-in, report it to gdezan and list it under Limits in
the plugin's README.
