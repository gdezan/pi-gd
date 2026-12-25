# Changelog

## [0.1.0]

- `web_search` searches the web with your OpenAI or Anthropic login, as a list of pages or a cited answer.
- `web_fetch` reads web pages, PDFs, GitHub and YouTube from this machine, with headless Chrome when a page needs it.
- Settings → Web search, and a switch for each tool under Settings → Agent tools → Web search tools. An agent needs
  Admin to change either.
- Agent tools: `config`, `configure` and `clear_cache` for the settings; `make`, `config` and `switch` for the switches.
