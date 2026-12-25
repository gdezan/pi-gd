# Compaction

Starts to summarize a long conversation at a context size you choose, instead of when a model's window is almost full. A
model with a 1,000,000-token window otherwise starts at about 951,000 tokens.

- Settings → Compaction has a switch and the size, 300,000 tokens at first.
- At that size a summary is made in the background while the agent works on. If it is not finished about 33,000 tokens
  later, the agent stops and compacts first.
- It applies to every session, subagent and model provider, from the next request. A model whose own window ends sooner
  keeps Pi Roam's compaction.

## Don't limit a model's context window instead

A **Context window** set on a model of a provider has the same effect on compaction, but any such setting makes Pi Roam
refuse the provider's sign-in to requests outside a conversation (`pi.providers.needs-model`). Session names, commit
messages and provider usage then fail, and clearing the setting doesn't bring them back.

## Agent tools

In a session's scripts, under `gdezan__compaction__settings__`:

| Tool | What a person does instead |
| --- | --- |
| `config` | Reads Settings → Compaction |
| `configure` | Turns it on or off, or changes the size |

## How it works

Pi Roam sets compaction by the room kept free at the end of a model's window. `policy.ts` turns the size into that room
for each model a provider offers, and `worker.ts` gives it to Pi Roam's `HarnessSettings` registry.

T3 Code has no such setting. It only reads each agent's own compaction threshold.

## Limits

- Only one plugin may set compaction. Pi Roam reports a second one and uses the first by name.
- The room Pi Roam keeps by default is copied into `policy.ts`, because its plugin API doesn't give it.

## Work on it

In `roam/`:

```sh
npm test -- "plugins/compaction/test/*.test.ts"
```
