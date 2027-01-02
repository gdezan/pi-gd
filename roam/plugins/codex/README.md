# Codex

Use Pi Roam's built-in OpenAI and OpenAI Codex connections. This plugin does not add a model provider. Choose GPT-6.3 Astra with ChatGPT sign-in to use Persistent in the composer's Thinking menu. Choosing an ordinary level turns it off. Fast and Persistent can use more quota.

## Controls and agent tools

Open Settings → More → Codex for Pi-wide defaults. In an OpenAI session, open the session header and unfold Codex to override them for that conversation. Changes apply to the next request.

The table uses short names for tools under `gdezan__codex__codex__`. For example, `gdezan__codex__codex__settings({})` returns `{ settings, connections }`. Use `configure_settings` with only the fields to change (Admin). `configure` changes only the supplied conversation fields.

| Control or displayed value | Agent tool and values |
| --- | --- |
| OpenAI (Sign in with ChatGPT), OpenAI Codex (ChatGPT Plus/Pro), OpenAI API key | `settings` → `connections.openaiOAuth`, `connections.codexOAuth`, `connections.openaiApiKey`. Each reports a signed-in provider visible to the caller. |
| Default speed: Off, Fast | `settings` / `configure_settings`: `defaultSpeed` = `default`, `priority` |
| Default verbosity | `settings` / `configure_settings`: `defaultVerbosity` = `default`, `low`, `medium`, `high` |
| Image billing: Codex subscription, OpenAI API | `settings` / `configure_settings`: `imageAccess` = `subscription`, `api` |
| API model: Flare, Sunburst | `settings` / `configure_settings`: `imageApiModel` = `gpt-image-2.6-flare`, `gpt-image-2.6-sunburst` |
| API quality | `settings` / `configure_settings`: `imageApiQuality` = `auto`, `low`, `medium`, `high`, `xhigh`, `max` |
| API complexity | `settings` / `configure_settings`: `imageApiComplexity` = `low`, `medium`, `high` |
| Decoder: Automatic, Codex hosted, Local ffmpeg | `settings` / `configure_settings`: `videoBackend` = `auto`, `hosted`, `local` |
| Media folder (Enter or leave the field to save) | `settings` / `configure_settings`: `mediaDir` |
| Session header facts and speed and verbosity selectors | `status` → `config`; `configure({speed:"priority",verbosity:"low"})`. Same values as the defaults. Inherit is `null`; `default` leaves the provider setting alone. Defaults means no active override. |
| Conversation model, ordinary thinking, Persistent in the header and Thinking menu | `status` → `model`, `available`, `persistent`; `configure({persistent:true})` or `false`. Use `pi__sessions__session__configure` for model and ordinary thinking. |
| Start screen Thinking → Persistent | `next({})` reads the pending choice for the person who started this turn in the parent workspace. `next({on:true})` selects it for the next session matching provider, model and thinking level. `on:false` clears it. |
| Settings → Tools → Codex tools: generate or edit images, generate sound, inspect video and audio | `gdezan__codex__tools__config` lists disabled tools. `gdezan__codex__tools__switch` changes `codex_image`, `codex_sound` or `codex_video`. `gdezan__codex__tools__make` creates switches in a workspace. The nearest switches apply. |
| Generated or edited image, thumbnail, size, format, billing and file | `codex_image` result and saved image path |
| Sound action, task ID, duration when known, player and recording, extension and state files | `codex_sound` result, WAV and DAT paths. Use `result` with the task ID to recover a recording. |
| Video decoder, frame count, duration when known, audio status and file | `codex_video` result and input path. `analysis.model` and `analysis.audioClips` identify separate analysis. “Audio analyzed by Astra” means it received at least one clip. |

`status` and `configure` include `lastRequest`, the last OpenAI request prepared on this worker. Its number, effort, deadline, speed, verbosity and audio counts describe the request before dispatch, not an acknowledgement from OpenAI. This summary has no prompt or answer.

## Media tools

These tools work independently of the conversation model. Use a session with a working folder. The default destination is `.pi/media`. Supply `output_path` to choose a different file.

- `codex_image` generates an image from `prompt`. Add up to five `references` to edit images. Use local paths or conversation image IDs from `list_conversation_images`. Subscription access uses GPT Image 2 with automatic size and PNG output. Describe the aspect ratio in the prompt. API access bills the connected OpenAI API key and supports Flare or Sunburst, size, quality, complexity and PNG, JPEG, WebP, GIF or SVG output. GIF and SVG are generation only. Transparency requires PNG or WebP. The tool never switches billing routes on failure.
- `codex_sound` uses ChatGPT. `generate` takes a caption and seconds. `extend` also needs a voice ID or a local `.dat` file. With a matching 48 kHz stereo 16-bit PCM WAV it saves both the raw extension and the joined recording. After a disconnect, use `list` and `result` to recover the task instead of paying twice. `voices` lists personal voices by default. Set `source: "voicecaster"` to search the full catalog. Pages default to 10 personal voices or 20 VoiceCaster voices. Larger personal limits are capped at 10. Pass `next_after` as `after` with the same source and query until `next_after` is null. `query` filters each server page for personal voices and the full catalog before paging for VoiceCaster. `voice` retrieves a voice and optional preview. `create_voice` requires explicit confirmation because saved voices cannot be deleted.
- `codex_video` inspects video or audio, including saved `codex_sound` WAVs. Supply a `question` (up to 4,000 characters) or get a timestamped summary. Use `start`, `end`, `fps`, `resolution` and `modalities` to narrow a view. Supply `nextCursor` as `cursor` to continue. Generating sound does not trigger analysis.

### Where media goes

- Hosted uploads MP4 and WebM (up to 512 MiB) to ChatGPT. Automatic does the same when connected and uses local ffprobe and ffmpeg otherwise. For WAV and other formats, omit `local`. Both settings then use ffprobe and ffmpeg and still allow separate Astra analysis. Explicit `local:false` requires MP4 or WebM unless the Local setting overrides it. The Local setting or `local:true` prevents both upload and separate analysis. The current conversation model still receives the tool result.
- GPT-6.3 Astra on OpenAI Codex receives samples directly. For other models, including Claude Opus and Astra on standard OpenAI, the tool asks the nearest usable OpenAI Codex OAuth Astra for timestamped findings. This uses subscription quota once per nonempty window, even when ffmpeg decoded a WAV locally. It sends the question and labelled samples, not the file path, conversation history or tools. The limit is 50 MB of encoded samples. The current model stays selected and gets text and, if supported, frames. It does not get inline audio.
- If no Codex sign-in is available, Automatic still decodes frames locally. A failed analysis returns a note and available frames. The tool does not retry the analysis or use an API key.

## Limits

Only ChatGPT sign-in on the two built-in Responses routes enables Persistent. Each turn has one 24-hour deadline across tool calls. It can finish sooner. It does not start another run after an answer or change permissions. Pi's separate model command bypasses the picker. Returning to the exact saved choice that way can reactivate Persistent.

Sound, hosted video and subscription images require OpenAI Codex OAuth, not the separate OpenAI ChatGPT login. The API route requires an OpenAI API key. A connection does not guarantee remaining quota or permission to use a provider. Previews read the saved files with the viewer’s access. If a file moves or becomes unreadable, its path remains in the card.

Only GPT-6.3 Astra on OpenAI Codex with ChatGPT sign-in receives inline audio. Hosted video requests frames and audio by default when Astra can listen directly or separately, and frames only otherwise. Explicit `modalities` override the default. The standard OpenAI connection supports Persistent with ChatGPT sign-in but does not accept inline audio. Switching to it leaves earlier clips out of new requests. Audio bytes stay in a private 256 MiB worker cache instead of the conversation store. Requests prefer recent clips and omit missing clips or clips beyond the 50 MB audio budget. Saved media files remain independent of cache eviction. Provider sign-in is a person-only action.

## Verification

Run from `roam/` with ffmpeg and ffprobe on the path and Chrome installed. Tests use synthetic provider sign-ins and fixture responses, not a paid account. The browser tests load real PNG and WAV files in a disposable project.

```sh
npm run check
npm test -- plugins/codex/test/codex.test.ts
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/opt/google/chrome/chrome npm test -- --test-timeout=120000 plugins/codex/test/page.test.ts
```
