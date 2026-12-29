# Web search

Agents search the web with your model provider's own search, and read web pages on the machine Pi runs on.

- `web_search` runs up to five queries at once through an OpenAI, OpenAI Codex or Anthropic login. It answers with a
  list of pages, or with a written answer that cites them. A second model takes over when the first fails.
- `web_fetch` reads a URL as text: a page's main content as Markdown, PDFs, JSON, public GitHub repositories, files,
  issues and pull requests, and YouTube transcripts. Long content comes in pages, and `find` finds a text in it,
  ignoring case (no patterns). Headless Chrome loads a page that a plain request cannot read.
- A page's main content is its `<main>` or `<article>`. A page without one gets Readability-style extraction: the block
  is chosen by its paragraphs, its share of link text, and class and id names like `content` or `sidebar`.
- Nothing over 10 MB is read: responses (also once unpacked), Chrome's page, PDF text and YouTube's files.
- Each session keeps its searches and pages for a while, so a repeated call costs nothing.
- Local, private and tailnet addresses are refused unless you allow their host. A connection goes to the address that
  was checked, so a name cannot change its answer in between (DNS rebinding). A cached page is checked again.

Both tools are given to the model directly, and scripts can call them too.

## Settings and their tools

In a session's scripts, the tools are under `gdezan__web_search__settings__`:

| What a person does in Settings → Web search | Tool |
| --- | --- |
| Reads the settings and the models the pickers offer | `config` (`settings`, `searchModels`) |
| Default mode: results or an answer with sources | `configure` (`defaultMode`) |
| Search depth | `configure` (`defaultDepth`) |
| Prefer the current model | `configure` (`preferCurrentModel`) |
| Search model, or none | `configure` (`pinnedModel`) |
| Fallback model, or none | `configure` (`fallbackModel`) |
| Results per search | `configure` (`maxResults`) |
| Keep search results (minutes) | `configure` (`searchCacheMinutes`) |
| Keep fetched pages (minutes) | `configure` (`fetchCacheMinutes`) |
| Request time limit, Browser time limit | `configure` (`httpTimeoutMs`, `browserTimeoutMs`) |
| Use headless Chrome when needed | `configure` (`browserFallback`) |
| Allowed private hosts | `configure` (`allowedHosts`) |

`config` also answers how many searches and pages the session has kept (`cache`), and `clear_cache` forgets them.

`configure` needs an agent that a person made Admin: the settings hold for every session, and say which private hosts
`web_fetch` may open. A session's own agent can only read them.

The two switches of Settings → Agent tools → Web search tools, and "Agents pick their own tools", are under
`gdezan__web_search__tools__`:

| What a person does | Tool |
| --- | --- |
| Reads which switches are off | `config` |
| Switches `web_search`, `web_fetch` or `manage` on or off | `switch` |
| Overrides the switches in one place | `make` |

`switch` and `make` need an agent that a person made Admin there.

A transcript's cards show what each call's result holds: the agent that made the call reads the same.

## Which model searches

In order: the session's own model (while "Prefer the current model" is on and its provider can search), the search
model, or else a small OpenAI model; then the fallback model, or else a small model of the other provider.

## What it needs on the machine

- PDFs: `pdftotext` (poppler).
- YouTube transcripts: `yt-dlp`.
- Headless Chrome: `agent-browser`.

A tool says so when one is missing.

## Limits

- A person signs in to OpenAI, OpenAI Codex and Anthropic in Pi Roam's provider settings. An agent cannot enter
  credentials.
- Antigravity models never search: Google's terms allow them only for conversations (`antigravity-acp`).
- Headless Chrome may only request the page's own host and its `www.` twin. A site that loads scripts it needs from
  another host, such as a CDN, may not fully render.
- Chrome is told the checked address of the page's host (`--host-resolver-rules`). If `agent-browser` is set up with a
  proxy, the proxy resolves names itself, so DNS rebinding can get past the guard there.
- At most two headless Chromes run at once per session's worker, not across the whole machine.
- With a Codex login, the search depth only changes how long the model thinks about an answer.

## Work on it

In `roam/`:

```sh
npm test -- "plugins/web-search/test/{fetch,agent}.test.ts"
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/opt/google/chrome/chrome npm test -- \
  --test-timeout=60000 plugins/web-search/test/page.test.ts
```

The browser test writes `web-search-*.png` to the directory printed after `Evidence:`.
