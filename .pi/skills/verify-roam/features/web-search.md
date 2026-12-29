# Search and page reading

Find sources with a provider and read a page from the local machine under its access rules.

## Sub-features

- `settings`: Change the available tools.
- `sources`: Filter domains and reuse returned pages.
- `access`: Enforce page access after redirects.
- `fallback`: Recover after a provider error.

## How to get to it (user POV)

Use Settings → Web search or the session’s tool switches. Agents call `web_search` for results and `web_fetch` for page contents.

## Driving it with Pi Roam

Preconditions: The harness controls provider responses and fixture pages. Use the fixture administrator for saved policy changes.

- **settings.** `"$v" ui web-search/page "switches each tool off and on"` — Check each tool independently before and after switching.
- **sources.** `"$v" run web-search/agent "runs queries at once"` — Compare the URLs returned after filtering and the repeated search result.
- **access.** `"$v" run web-search/fetch "blocks private addresses"` — Check disallowed destinations are refused even through a redirect and only permitted hosts succeed.
- **fallback.** `"$v" run web-search/agent "counting what the failed try cost"` — Check the alternate answer and the cost of the failed attempt.

## Gotchas

Do not change the live private-host list. Fixture success does not prove external credentials or availability.
